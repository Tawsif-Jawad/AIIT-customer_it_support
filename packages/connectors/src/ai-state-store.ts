/**
 * Shared runtime state for AI advisory providers: evidence-bound cache, circuit breaker and daily budget.
 *
 * Every method is one short, standalone call. Callers must never invoke these inside a database
 * transaction and never hold anything open across an external model HTTP call. The in-memory store is the
 * default (JSON mode, unit tests, single process); apps/api/src/postgres-ai-state.ts shares the same state
 * across API replicas through PostgreSQL.
 *
 * Times are epoch milliseconds supplied by the caller's clock, so tests can drive both stores identically.
 */
import { createHash } from 'node:crypto';

export type BreakerState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';
export interface BreakerPolicy { threshold: number; cooldownMs: number; /** How long one half-open probe may hold its claim. */ probeLeaseMs: number }
export interface BudgetReservation { day: string; microUsd: number }

export interface AIRuntimeStateStore {
  /**
   * Cache, namespaced by provider; values are JSON. Returns the hit (if any) and the knowledge epoch it was read
   * under. Entries written before the last invalidation are never returned.
   */
  cacheGet<T>(namespace: string, key: string, now: number): Promise<{ value: T | undefined; epoch: string }>;
  /** Stores only if no invalidation happened since `epoch` was read, so an answer computed from old knowledge is never cached as new. */
  cacheSet<T>(namespace: string, key: string, value: T, expiresAt: number, maxEntries: number, epoch: string): Promise<void>;
  /** Invalidates every cached advisory in every namespace on every replica (knowledge changed). */
  invalidateKnowledge(): Promise<void>;

  /** True when a call may proceed. When the breaker is half-open exactly one caller across all replicas wins the probe. */
  breakerTryAcquire(provider: string, policy: BreakerPolicy, now: number): Promise<boolean>;
  breakerSuccess(provider: string): Promise<void>;
  breakerFailure(provider: string, policy: BreakerPolicy, now: number): Promise<void>;
  /** A non-upstream outcome (schema rejection) frees the probe claim without changing health. */
  breakerRelease(provider: string): Promise<void>;
  breakerState(provider: string, policy: BreakerPolicy, now: number): Promise<BreakerState>;

  /** Atomically reserves spend for the UTC day of `now`; false when it would pass the cap. */
  budgetReserve(microUsd: number, limitMicroUsd: number, now: number): Promise<BudgetReservation | null>;
  budgetSettle(reservation: BudgetReservation, actualMicroUsd: number): Promise<void>;
  budgetSpent(now: number): Promise<number>;
}

export const utcDay = (now: number) => new Date(now).toISOString().slice(0, 10);

export function cacheKey(parts: { kind: string; sbuCode: string; evidenceHash: string; knowledgeVersion: string; promptVersion: string; model: string; modelVersion: string }) {
  return createHash('sha256').update(JSON.stringify([parts.kind, parts.sbuCode, parts.evidenceHash, parts.knowledgeVersion,
    parts.promptVersion, parts.model, parts.modelVersion])).digest('hex');
}

type Breaker = { failures: number; state: 'CLOSED' | 'OPEN'; openedAt: number; probeUntil: number };

/** Single-process store. Same semantics as the PostgreSQL store, so one test suite covers both. */
export class InMemoryAIStateStore implements AIRuntimeStateStore {
  private readonly caches = new Map<string, Map<string, { value: string; expires: number }>>();
  private epoch = 0;
  private readonly breakers = new Map<string, Breaker>();
  /** Per UTC day, so a call that settles after midnight is charged to the day it reserved. */
  private readonly budgets = new Map<string, { spent: number; reserved: number }>();

  private cache(namespace: string) {
    let entries = this.caches.get(namespace);
    if (!entries) this.caches.set(namespace, entries = new Map());
    return entries;
  }

  async cacheGet<T>(namespace: string, key: string, now: number): Promise<{ value: T | undefined; epoch: string }> {
    const epoch = String(this.epoch);
    const entries = this.cache(namespace);
    const hit = entries.get(key);
    if (!hit) return { value: undefined, epoch };
    if (hit.expires <= now) { entries.delete(key); return { value: undefined, epoch }; }
    entries.delete(key);
    entries.set(key, hit);
    return { value: JSON.parse(hit.value) as T, epoch };
  }

  async cacheSet<T>(namespace: string, key: string, value: T, expiresAt: number, maxEntries: number, epoch: string) {
    if (maxEntries <= 0 || epoch !== String(this.epoch)) return;
    const entries = this.cache(namespace);
    entries.delete(key);
    entries.set(key, { value: JSON.stringify(value), expires: expiresAt });
    while (entries.size > maxEntries) entries.delete(entries.keys().next().value!);
  }

  async invalidateKnowledge() { this.epoch++; this.caches.clear(); }
  cacheSize(namespace: string) { return this.caches.get(namespace)?.size ?? 0; }

  private breaker(provider: string) {
    let breaker = this.breakers.get(provider);
    if (!breaker) this.breakers.set(provider, breaker = { failures: 0, state: 'CLOSED', openedAt: 0, probeUntil: 0 });
    return breaker;
  }

  async breakerState(provider: string, policy: BreakerPolicy, now: number): Promise<BreakerState> {
    const breaker = this.breaker(provider);
    return breaker.state === 'OPEN' && now - breaker.openedAt >= policy.cooldownMs ? 'HALF_OPEN' : breaker.state;
  }

  async breakerTryAcquire(provider: string, policy: BreakerPolicy, now: number) {
    const breaker = this.breaker(provider);
    if (breaker.state === 'CLOSED') return true;
    if (now - breaker.openedAt >= policy.cooldownMs && breaker.probeUntil <= now) { breaker.probeUntil = now + policy.probeLeaseMs; return true; }
    return false;
  }

  async breakerSuccess(provider: string) { Object.assign(this.breaker(provider), { failures: 0, state: 'CLOSED', openedAt: 0, probeUntil: 0 }); }

  async breakerFailure(provider: string, policy: BreakerPolicy, now: number) {
    const breaker = this.breaker(provider);
    if (breaker.state === 'OPEN') { Object.assign(breaker, { openedAt: now, probeUntil: 0 }); return; }
    breaker.failures++;
    if (breaker.failures >= policy.threshold) Object.assign(breaker, { state: 'OPEN', openedAt: now, probeUntil: 0 });
  }

  async breakerRelease(provider: string) { this.breaker(provider).probeUntil = 0; }

  private day(day: string) {
    let budget = this.budgets.get(day);
    if (!budget) {
      this.budgets.set(day, budget = { spent: 0, reserved: 0 });
      for (const old of this.budgets.keys()) if (old < day && this.budgets.size > 2) this.budgets.delete(old);
    }
    return budget;
  }

  async budgetReserve(microUsd: number, limitMicroUsd: number, now: number) {
    const day = utcDay(now);
    const budget = this.day(day);
    if (budget.spent + budget.reserved + microUsd > limitMicroUsd) return null;
    budget.reserved += microUsd;
    return { day, microUsd };
  }

  async budgetSettle(reservation: BudgetReservation, actualMicroUsd: number) {
    const budget = this.day(reservation.day);
    budget.reserved = Math.max(0, budget.reserved - reservation.microUsd);
    budget.spent += actualMicroUsd;
  }

  async budgetSpent(now: number) { return this.budgets.get(utcDay(now))?.spent ?? 0; }
}
