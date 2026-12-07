/**
 * PostgreSQL transaction boundary for runtime AI: Gemini (mocked fetch) is never awaited while a
 * Serializable transaction is open, on both the HTTP runtime and the repository path.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PrismaClient } from '@prisma/client';
import { DeterministicMockAIOrchestrator } from '../packages/connectors/src/index.ts';
import { GeminiRuntimeOrchestrator, LocalLlmRuntimeOrchestrator, readAIRuntimeConfig } from '../packages/connectors/src/ai-runtime.ts';
import { connectPostgres, createPostgresApiServer } from '../apps/api/src/postgres-runtime.ts';
import { PostgresRepository } from '../apps/api/src/postgres-repository.ts';
import { importJsonSnapshot } from '../scripts/json-import.ts';
import { disposablePostgres, fixtureIdentities, postgresBinaries, runtimeFixture } from './support/disposable-postgres.ts';

const skip = process.env.DB_REQUIRED !== 'true' && !postgresBinaries()
  ? 'PostgreSQL initdb unavailable; use DB_REQUIRED=true to require this gate' : false;
const PINNED = 'gemini-3.5-flash-lite-001';
const advisory = {
  category: 'outlook-configuration', severity: 'LOW', disposition: 'SELF_HELP', language: 'en',
  answer: 'Use the secure mail settings from the approved Outlook guide.', confirmedFacts: [], hypotheses: [],
  clarifyingQuestion: null, readOnlyChecks: ['CHECK_OUTLOOK_PROFILE'], citedEvidence: ['K1'], confidence: 0.8,
};

function instrument(client: PrismaClient, local = false) {
  let open = 0;
  const original = client.$transaction.bind(client) as (...args: unknown[]) => Promise<unknown>;
  (client as unknown as { $transaction: unknown }).$transaction = async (...args: unknown[]) => {
    open++;
    try { return await original(...args); } finally { open--; }
  };
  const seen: number[] = [];
  const fetcher = (async () => {
    seen.push(open);
    if (local) return Response.json({ model: 'qwen2.5:3b', done: true, message: { role: 'assistant', content: JSON.stringify(advisory) } });
    return new Response(JSON.stringify({
      modelVersion: PINNED, usageMetadata: { promptTokenCount: 800, candidatesTokenCount: 90 },
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(advisory) }] } }],
    }), { status: 200 });
  }) as unknown as typeof fetch;
  const Runtime = local ? LocalLlmRuntimeOrchestrator : GeminiRuntimeOrchestrator;
  const runtime = new Runtime(readAIRuntimeConfig({
    AIIT_AI_PROVIDER: local ? 'local-with-fallback' : 'gemini-with-fallback', GEMINI_API_KEY: 'test-key-not-real', AIIT_GEMINI_MODEL_VERSION: PINNED,
  }), new DeterministicMockAIOrchestrator(), { fetch: fetcher, sleep: async () => {} });
  return { runtime, seen, open: () => open };
}

test('PostgreSQL: Gemini inference runs with no Serializable transaction open, then persists atomically', { skip, timeout: 180000 }, async t => {
  const cluster = await disposablePostgres();
  const env = { NODE_ENV: 'test', AUTH_MODE: 'dev_oidc', MAIL_PROVIDER: 'mock', STORAGE_MODE: 'postgres', DATABASE_URL: cluster.url };
  const client = await connectPostgres(env);
  t.after(async () => { await client.$disconnect(); cluster.close(); });
  await importJsonSnapshot(client, runtimeFixture());
  const { runtime, seen, open } = instrument(client);
  // The probe really observes open transactions (guards against a vacuous pass).
  await client.$transaction(async () => { assert.equal(open(), 1); });
  assert.equal(open(), 0);
  const input = {
    title: 'Outlook not connecting', description: 'Outlook keeps asking for settings and does not connect to mail.',
    serviceCategoryId: 'cat-outlook-config', customFormPayload: { osPlatform: 'macOS' },
  };

  await t.test('HTTP runtime: ticket intake and Ask AIIT', async () => {
    const app = await createPostgresApiServer(client, undefined, undefined, undefined, false, { aiRuntime: runtime });
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', body: { email: fixtureIdentities[0].email } });
    const token = login.data.token as string;
    const created = await app.inject({ method: 'POST', url: '/api/tickets', token, body: input });
    assert.equal(created.status, 201);
    assert.equal(created.data.aiRuntime.provider, 'gemini-runtime');
    assert.equal(created.data.aiRuntime.fallback, false);
    const ask = await app.inject({ method: 'POST', url: '/api/ai/ask', token, body: { message: 'Outlook is not connecting to mail' } });
    assert.equal(ask.status, 200);
    assert.equal(ask.data.aiRuntime.provider, 'gemini-runtime');
    assert.deepEqual(seen, [0, 0], 'no transaction open during either external call');
    const events = await client.ticketEvent.findMany({ where: { ticketId: created.data.ticket.id, eventType: 'AI_HANDLING_STARTED' } });
    assert.equal((events[0].metadata as { ai: { modelVersion: string } }).ai.modelVersion, PINNED);
    const log = await client.aIActionLog.findFirstOrThrow({ where: { ticketId: created.data.ticket.id } });
    assert.equal(log.provider, 'gemini-runtime');
  });

  await t.test('repository path: inference before the write transaction, bounded retry on write', async () => {
    const repo = new PostgresRepository(client, runtime);
    const before = seen.length;
    const ticket = await repo.createTicket('user-emp-tawsif', { ...input, title: 'Outlook still not connecting' });
    assert.equal(seen.length, before + 1);
    assert.equal(seen.at(-1), 0);
    const started = await client.ticketEvent.findFirstOrThrow({ where: { ticketId: ticket.id, eventType: 'AI_HANDLING_STARTED' } });
    assert.equal(started.actorName, 'AIIT AI Orchestrator (gemini-runtime)');
  });
});

test('PostgreSQL: local Ollama fetch runs outside transactions for both ticket intake and Ask AIIT', { skip, timeout: 180000 }, async t => {
  const cluster = await disposablePostgres();
  const client = await connectPostgres({ NODE_ENV: 'test', STORAGE_MODE: 'postgres', DATABASE_URL: cluster.url });
  t.after(async () => { await client.$disconnect(); cluster.close(); });
  await importJsonSnapshot(client, runtimeFixture());
  const { runtime, seen } = instrument(client, true);
  const app = await createPostgresApiServer(client, undefined, undefined, undefined, false, { aiRuntime: runtime });
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', body: { email: fixtureIdentities[0].email } });
  assert.equal(login.status, 200);
  const token = login.data.token as string;
  const ticket = await app.inject({ method: 'POST', url: '/api/tickets', token, body: {
    title: 'Outlook not connecting', description: 'Outlook keeps asking for settings and does not connect to mail.',
    serviceCategoryId: 'cat-outlook-config', customFormPayload: { osPlatform: 'macOS' },
  } });
  assert.equal(ticket.status, 201);
  assert.equal(ticket.data.aiRuntime.provider, 'local-llm-runtime');
  const reply = await app.inject({ method: 'POST', url: '/api/ai/ask', token, body: { message: 'Outlook is not connecting to mail' } });
  assert.equal(reply.status, 200);
  assert.equal(reply.data.aiRuntime.provider, 'local-llm-runtime');
  assert.equal(reply.data.repairAuthorized, false);
  assert.deepEqual(seen, [0, 0]);
});
