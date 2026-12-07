/**
 * PostgreSQL-backed AI runtime state shared by every API replica: advisory cache with a global knowledge
 * epoch, per-provider circuit breaker with a single half-open probe claim, and an atomic daily budget.
 *
 * Every method is ONE standalone SQL statement on the root client (never `$transaction`, never a
 * transaction client), each atomic on its own under READ COMMITTED row locking. The runtime calls them
 * before or after a model HTTP call, never during one, so no database work is held open across inference.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { utcDay, type AIRuntimeStateStore, type BreakerPolicy, type BreakerState, type BudgetReservation } from '../../../packages/connectors/src/ai-state-store.ts';

const big = (value: number) => BigInt(Math.trunc(value));
const sweepEveryMs = 60_000;

export class PostgresAIStateStore implements AIRuntimeStateStore {
  private readonly client: PrismaClient;
  private sweepAt = 0;
  constructor(client: PrismaClient) { this.client = client; }

  async cacheGet<T>(namespace: string, key: string, now: number) {
    const rows = await this.client.$queryRaw<{ epoch: bigint; value: Prisma.JsonValue | null }[]>`
      SELECT e.epoch, c.value FROM "AIStateEpoch" e
      LEFT JOIN "AIAdvisoryCache" c ON c.namespace = ${namespace} AND c.key = ${key} AND c.epoch = e.epoch AND c."expiresAt" > ${big(now)}
      WHERE e.id = 'knowledge'`;
    const row = rows[0];
    if (!row) throw new Error('AI_STATE_NOT_MIGRATED');
    return { value: (row.value ?? undefined) as T | undefined, epoch: String(row.epoch) };
  }

  async cacheSet<T>(namespace: string, key: string, value: T, expiresAt: number, maxEntries: number, epoch: string) {
    if (maxEntries <= 0) return;
    // Written only if the knowledge epoch has not moved since the read that preceded inference.
    await this.client.$executeRaw`
      INSERT INTO "AIAdvisoryCache" (namespace, key, epoch, value, "expiresAt")
      SELECT ${namespace}, ${key}, e.epoch, ${JSON.stringify(value)}::jsonb, ${big(expiresAt)}
      FROM "AIStateEpoch" e WHERE e.id = 'knowledge' AND e.epoch = ${BigInt(epoch)}
      ON CONFLICT (namespace, key) DO UPDATE SET epoch = EXCLUDED.epoch, value = EXCLUDED.value,
        "expiresAt" = EXCLUDED."expiresAt", "createdAt" = CURRENT_TIMESTAMP`;
    if (Date.now() < this.sweepAt) return;
    this.sweepAt = Date.now() + sweepEveryMs;
    // Bounded cleanup: expired rows, then the oldest rows past the namespace cap. SKIP LOCKED never blocks a replica.
    await this.client.$executeRaw`
      DELETE FROM "AIAdvisoryCache" WHERE (namespace, key) IN (
        SELECT namespace, key FROM "AIAdvisoryCache" WHERE "expiresAt" <= ${big(Date.now())}
        ORDER BY "expiresAt" LIMIT 2048 FOR UPDATE SKIP LOCKED)`;
    await this.client.$executeRaw`
      DELETE FROM "AIAdvisoryCache" WHERE (namespace, key) IN (
        SELECT namespace, key FROM "AIAdvisoryCache" WHERE namespace = ${namespace}
        ORDER BY "createdAt" DESC OFFSET ${maxEntries} LIMIT 2048 FOR UPDATE SKIP LOCKED)`;
  }

  /** Bumps the shared epoch (every replica's next read misses) and drops the now-unreachable rows. */
  async invalidateKnowledge() {
    await this.client.$executeRaw`
      WITH bumped AS (UPDATE "AIStateEpoch" SET epoch = epoch + 1 WHERE id = 'knowledge' RETURNING epoch)
      DELETE FROM "AIAdvisoryCache" WHERE epoch < (SELECT epoch FROM bumped)`;
  }

  async breakerState(provider: string, policy: BreakerPolicy, now: number): Promise<BreakerState> {
    const [row] = await this.client.$queryRaw<{ state: string; openedAt: bigint }[]>`
      SELECT state, "openedAt" FROM "AICircuitBreaker" WHERE provider = ${provider}`;
    if (!row || row.state !== 'OPEN') return 'CLOSED';
    return now - Number(row.openedAt) >= policy.cooldownMs ? 'HALF_OPEN' : 'OPEN';
  }

  /** CLOSED admits everyone. After the cooldown exactly one replica wins the probe lease (row lock + re-check). */
  async breakerTryAcquire(provider: string, policy: BreakerPolicy, now: number) {
    const [row] = await this.client.$queryRaw<{ allowed: boolean }[]>`
      WITH claim AS (
        UPDATE "AICircuitBreaker" SET "probeUntil" = ${big(now + policy.probeLeaseMs)}
        WHERE provider = ${provider} AND state = 'OPEN' AND "openedAt" <= ${big(now - policy.cooldownMs)} AND "probeUntil" <= ${big(now)}
        RETURNING 1)
      SELECT EXISTS (SELECT 1 FROM claim)
        OR NOT EXISTS (SELECT 1 FROM "AICircuitBreaker" WHERE provider = ${provider} AND state = 'OPEN') AS allowed`;
    return row?.allowed === true;
  }

  async breakerSuccess(provider: string) {
    await this.client.$executeRaw`
      INSERT INTO "AICircuitBreaker" (provider, failures, state, "openedAt", "probeUntil") VALUES (${provider}, 0, 'CLOSED', 0, 0)
      ON CONFLICT (provider) DO UPDATE SET failures = 0, state = 'CLOSED', "openedAt" = 0, "probeUntil" = 0
      WHERE "AICircuitBreaker".state <> 'CLOSED' OR "AICircuitBreaker".failures <> 0`;
  }

  async breakerFailure(provider: string, policy: BreakerPolicy, now: number) {
    const opensNow = policy.threshold <= 1;
    await this.client.$executeRaw`
      INSERT INTO "AICircuitBreaker" (provider, failures, state, "openedAt", "probeUntil")
      VALUES (${provider}, 1, ${opensNow ? 'OPEN' : 'CLOSED'}, ${opensNow ? big(now) : 0n}, 0)
      ON CONFLICT (provider) DO UPDATE SET
        failures = CASE WHEN "AICircuitBreaker".state = 'OPEN' THEN "AICircuitBreaker".failures ELSE "AICircuitBreaker".failures + 1 END,
        state = CASE WHEN "AICircuitBreaker".state = 'OPEN' OR "AICircuitBreaker".failures + 1 >= ${policy.threshold} THEN 'OPEN' ELSE 'CLOSED' END,
        "openedAt" = CASE WHEN "AICircuitBreaker".state = 'OPEN' OR "AICircuitBreaker".failures + 1 >= ${policy.threshold} THEN ${big(now)} ELSE "AICircuitBreaker"."openedAt" END,
        "probeUntil" = 0`;
  }

  async breakerRelease(provider: string) {
    await this.client.$executeRaw`UPDATE "AICircuitBreaker" SET "probeUntil" = 0 WHERE provider = ${provider} AND "probeUntil" <> 0`;
  }

  /** One atomic statement: the row lock serialises replicas, and the cap is re-checked under it. */
  async budgetReserve(microUsd: number, limitMicroUsd: number, now: number): Promise<BudgetReservation | null> {
    const day = utcDay(now);
    const rows = await this.client.$queryRaw<{ ok: number }[]>`
      INSERT INTO "AIDailyBudget" (day, spent, reserved)
      SELECT ${day}, 0, ${big(microUsd)} WHERE ${big(microUsd)} <= ${big(limitMicroUsd)}
      ON CONFLICT (day) DO UPDATE SET reserved = "AIDailyBudget".reserved + ${big(microUsd)}
      WHERE "AIDailyBudget".spent + "AIDailyBudget".reserved + ${big(microUsd)} <= ${big(limitMicroUsd)}
      RETURNING 1 AS ok`;
    return rows.length ? { day, microUsd } : null;
  }

  async budgetSettle(reservation: BudgetReservation, actualMicroUsd: number) {
    await this.client.$executeRaw`
      UPDATE "AIDailyBudget" SET reserved = GREATEST(0, reserved - ${big(reservation.microUsd)}), spent = spent + ${big(actualMicroUsd)}
      WHERE day = ${reservation.day}`;
  }

  async budgetSpent(now: number) {
    const [row] = await this.client.$queryRaw<{ spent: bigint }[]>`SELECT spent FROM "AIDailyBudget" WHERE day = ${utcDay(now)}`;
    return row ? Number(row.spent) : 0;
  }
}
