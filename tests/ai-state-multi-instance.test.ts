/**
 * Two independent API instances (separate PrismaClients, separate orchestrators) sharing one disposable
 * PostgreSQL database share the advisory cache, knowledge invalidation, circuit breaker and daily budget.
 * Model calls are mocked fetches; no live provider is contacted. Every mocked model call also checks that
 * no database session is idle inside a transaction, so nothing is held open across inference.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import type { PrismaClient } from '@prisma/client';
import { DeterministicMockAIOrchestrator } from '../packages/connectors/src/index.ts';
import { GeminiRuntimeOrchestrator, InMemoryAIStateStore, readAIRuntimeConfig, type AIRuntimeStateStore } from '../packages/connectors/src/ai-runtime.ts';
import { connectPostgres, createPostgresApiServer } from '../apps/api/src/postgres-runtime.ts';
import { PostgresAIStateStore } from '../apps/api/src/postgres-ai-state.ts';
import { importJsonSnapshot } from '../scripts/json-import.ts';
import { disposablePostgres, postgresBinaries, runtimeFixture } from './support/disposable-postgres.ts';

const skip = process.env.DB_REQUIRED !== 'true' && !postgresBinaries()
  ? 'PostgreSQL initdb unavailable; use DB_REQUIRED=true to require this gate' : false;
const PINNED = 'gemini-3.5-flash-lite-001';
const advisory = {
  category: 'outlook-configuration', severity: 'LOW', disposition: 'READ_ONLY_CHECKS', language: 'en',
  answer: 'Check whether Outlook shows Work Offline.', confirmedFacts: [], hypotheses: [],
  clarifyingQuestion: null, readOnlyChecks: ['CHECK_OUTLOOK_PROFILE'], citedEvidence: [], confidence: 0.8,
};
const geminiOk = () => new Response(JSON.stringify({
  modelVersion: PINNED, usageMetadata: { promptTokenCount: 800, candidatesTokenCount: 90 },
  candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(advisory) }] } }],
}), { status: 200 });
const unavailable = () => new Response(JSON.stringify({ error: { code: 503, status: 'UNAVAILABLE', message: 'overloaded' } }), { status: 503 });
const env = (overrides: Record<string, string> = {}) => readAIRuntimeConfig({
  AIIT_AI_PROVIDER: 'gemini-with-fallback', GEMINI_API_KEY: 'test-key-not-real', AIIT_GEMINI_MODEL: 'gemini-3.5-flash-lite',
  AIIT_GEMINI_MODEL_VERSION: PINNED, AIIT_AI_MAX_RETRIES: '0', ...overrides,
});
const ask = (message: string) => ({ requestId: `r-${message}`, sbuCode: 'SBU-TECH', message, history: [], evidence: [] });

/** Counts transactions opened through a client's $transaction, so the probe below cannot pass vacuously. */
function countTransactions(client: PrismaClient) {
  let open = 0;
  const original = client.$transaction.bind(client) as (...args: unknown[]) => Promise<unknown>;
  (client as unknown as { $transaction: unknown }).$transaction = async (...args: unknown[]) => {
    open++;
    try { return await original(...args); } finally { open--; }
  };
  return () => open;
}

async function sharedDatabase(t: { after(fn: () => Promise<void>): void }) {
  const cluster = await disposablePostgres();
  const settings = { NODE_ENV: 'test', AUTH_MODE: 'dev_oidc', MAIL_PROVIDER: 'mock', STORAGE_MODE: 'postgres', DATABASE_URL: cluster.url };
  const [a, b, observer] = [await connectPostgres(settings), await connectPostgres(settings), await connectPostgres(settings)];
  t.after(async () => { await Promise.all([a.$disconnect(), b.$disconnect(), observer.$disconnect()]); cluster.close(); });
  await importJsonSnapshot(a, runtimeFixture());
  const openA = countTransactions(a);
  const openB = countTransactions(b);
  /** Any session idle or active inside an explicit transaction block, observed from a third connection. */
  const transactionsInFlight = async () => {
    const [row] = await observer.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE datname = current_database() AND pid <> pg_backend_pid() AND state LIKE 'idle in transaction%'`;
    return row.n + openA() + openB();
  };
  return { a, b, transactionsInFlight };
}

function instance(state: AIRuntimeStateStore, fetcher: typeof fetch, overrides: Record<string, string> = {}, now?: () => number) {
  return new GeminiRuntimeOrchestrator(env(overrides), new DeterministicMockAIOrchestrator(), { fetch: fetcher, sleep: async () => {}, state, now });
}

test('PostgreSQL multi-instance AI state: shared cache, invalidation, breaker and budget', { skip, timeout: 240000 }, async t => {
  const { a, b, transactionsInFlight } = await sharedDatabase(t);
  const stateA = new PostgresAIStateStore(a);
  const stateB = new PostgresAIStateStore(b);
  const inFlight: number[] = [];

  await t.test('cache is shared, and a KB change on one instance invalidates it on the other at once', async () => {
    let calls = 0;
    const fetcher = (async () => { calls++; inFlight.push(await transactionsInFlight()); return geminiOk(); }) as unknown as typeof fetch;
    const runtimeA = instance(stateA, fetcher);
    const runtimeB = instance(stateB, fetcher);
    const first = await runtimeA.converse(ask('Outlook is not connecting'));
    assert.equal(first.runtime.fallback, false);
    assert.equal(first.runtime.cached, false);
    const second = await runtimeB.converse(ask('Outlook is not connecting'));
    assert.equal(second.runtime.cached, true, 'instance B is served from the cache instance A filled');
    assert.equal(calls, 1, 'zero model calls on instance B');

    // Approving a guide through instance A's HTTP API bumps the shared epoch before the response.
    const appA = await createPostgresApiServer(a, undefined, undefined, undefined, false, { aiRuntime: runtimeA });
    const cto = (await appA.inject({ method: 'POST', url: '/api/auth/login', body: { email: 'cto@example.test' } })).data.token as string;
    const created = await appA.inject({ method: 'POST', url: '/api/kb', token: cto, body: {
      title: 'Outlook offline banner', content: 'If Outlook shows Work Offline, open the Send/Receive tab and turn Work Offline off.', status: 'APPROVED' } });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const third = await runtimeB.converse(ask('Outlook is not connecting'));
    assert.equal(third.runtime.cached, false, 'instance B misses immediately after A changed knowledge');
    assert.equal(calls, 2);
    assert.equal((await runtimeA.converse(ask('Outlook is not connecting'))).runtime.cached, true, 'and the refreshed answer is shared again');

    // PATCH (archive) invalidates as well.
    const archived = await appA.inject({ method: 'PATCH', url: `/api/kb/${created.data.item.id}`, token: cto, body: { status: 'ARCHIVED' } });
    assert.equal(archived.status, 200, JSON.stringify(archived.data));
    assert.equal((await runtimeB.converse(ask('Outlook is not connecting'))).runtime.cached, false);
    assert.equal(calls, 3);
  });

  await t.test('an answer computed before an invalidation is never cached as current', async () => {
    const [{ epoch }] = [await stateA.cacheGet('race', 'k', Date.now())];
    await stateB.invalidateKnowledge();
    await stateA.cacheSet('race', 'k', { stale: true }, Date.now() + 60000, 100, epoch);
    assert.equal((await stateB.cacheGet('race', 'k', Date.now())).value, undefined);
  });

  await t.test('breaker opens for both instances and admits exactly one half-open probe across them', async () => {
    let clock = 10_000_000;
    let calls = 0;
    let healthy = false;
    const fetcher = (async () => {
      calls++;
      inFlight.push(await transactionsInFlight());
      await delay(150);
      return healthy ? geminiOk() : unavailable();
    }) as unknown as typeof fetch;
    const settings = { AIIT_AI_BREAKER_THRESHOLD: '1', AIIT_AI_BREAKER_COOLDOWN_MS: '1000', AIIT_AI_CACHE_TTL_MS: '0' };
    const runtimeA = instance(stateA, fetcher, settings, () => clock);
    const runtimeB = instance(stateB, fetcher, settings, () => clock);
    assert.equal((await runtimeA.converse(ask('Outlook breaker one'))).runtime.fallbackReason, 'PROVIDER_ERROR');
    assert.equal(await runtimeB.breakerState(), 'OPEN', 'instance B sees the circuit instance A opened');
    assert.equal((await runtimeB.converse(ask('Outlook breaker two'))).runtime.fallbackReason, 'CIRCUIT_OPEN');
    assert.equal(calls, 1, 'no provider call while open');

    clock += 1500;
    healthy = true;
    assert.equal(await runtimeA.breakerState(), 'HALF_OPEN');
    const outcomes = await Promise.all([
      runtimeA.converse(ask('Outlook probe a1')), runtimeB.converse(ask('Outlook probe b1')),
      runtimeA.converse(ask('Outlook probe a2')), runtimeB.converse(ask('Outlook probe b2')),
    ]);
    assert.equal(calls, 2, 'exactly one probe reached the provider across both instances');
    assert.equal(outcomes.filter(outcome => !outcome.runtime.fallback).length, 1);
    assert.equal(outcomes.filter(outcome => outcome.runtime.fallbackReason === 'CIRCUIT_OPEN').length, 3);
    assert.equal(await runtimeB.breakerState(), 'CLOSED', 'the successful probe closes it for everyone');
  });

  await t.test('daily budget is enforced atomically across both instances without overspend', async () => {
    let calls = 0;
    const fetcher = (async () => {
      calls++;
      inFlight.push(await transactionsInFlight());
      await delay(100);
      return geminiOk();
    }) as unknown as typeof fetch;
    const probe = env();
    const reservation = Math.ceil((probe.maxInputTokens * probe.priceInput + probe.maxOutputTokens * probe.priceOutput) / 100);
    const limitMicroUsd = reservation * 3 + Math.floor(reservation / 2);
    const settings = { AIIT_AI_DAILY_BUDGET_USD: String(limitMicroUsd / 1_000_000), AIIT_AI_CACHE_TTL_MS: '0' };
    const fixed = () => Date.parse('2026-12-08T10:00:00Z');
    const runtimeA = instance(stateA, fetcher, settings, fixed);
    const runtimeB = instance(stateB, fetcher, settings, fixed);
    const outcomes = await Promise.all(Array.from({ length: 10 }, (_, index) =>
      (index % 2 ? runtimeB : runtimeA).converse(ask(`Outlook budget ${index}`))));
    assert.equal(calls, 3, 'only three reservations fit the shared cap');
    assert.equal(outcomes.filter(outcome => outcome.runtime.fallbackReason === 'BUDGET_EXHAUSTED').length, 7);
    const spent = await stateA.budgetSpent(fixed());
    assert.ok(spent > 0 && spent <= limitMicroUsd, `spent ${spent} within ${limitMicroUsd}`);
    const [row] = await a.$queryRaw<{ reserved: bigint }[]>`SELECT reserved FROM "AIDailyBudget" WHERE day = '2026-12-08'`;
    assert.equal(Number(row.reserved), 0, 'every reservation was settled');
    for (const outcome of outcomes) assert.equal(outcome.repairAuthorized, false);
  });

  await t.test('no transaction was open during any mocked model call, and the probe is real', async () => {
    assert.ok(inFlight.length >= 7);
    assert.deepEqual([...new Set(inFlight)], [0]);
    await a.$transaction(async () => { assert.ok(await transactionsInFlight() >= 1); });
  });
});

test('in-memory store keeps the same semantics (JSON mode and unit tests)', async () => {
  const state = new InMemoryAIStateStore();
  const { epoch } = await state.cacheGet('n', 'k', 0);
  await state.cacheSet('n', 'k', { v: 1 }, 100, 10, epoch);
  assert.deepEqual((await state.cacheGet('n', 'k', 50)).value, { v: 1 });
  assert.equal((await state.cacheGet('n', 'k', 100)).value, undefined, 'expired');
  await state.invalidateKnowledge();
  await state.cacheSet('n', 'k', { v: 2 }, 100, 10, epoch);
  assert.equal((await state.cacheGet('n', 'k', 0)).value, undefined, 'stale epoch write refused');
  const now = Date.parse('2026-12-08T23:59:59Z');
  const held = await state.budgetReserve(60, 100, now);
  assert.ok(held);
  assert.equal(await state.budgetReserve(60, 100, now), null);
  await state.budgetSettle(held!, 40);
  assert.equal(await state.budgetSpent(now), 40, 'a call settling after midnight is charged to the day it reserved');
  assert.equal(await state.budgetSpent(now + 2000), 0);
});
