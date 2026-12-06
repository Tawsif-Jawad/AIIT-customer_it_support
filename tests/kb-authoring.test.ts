/**
 * Help-guide authoring and governance: roles, business units, DRAFT -> APPROVED -> ARCHIVED,
 * content-hash versions, audit log, and immediate Ask AIIT visibility. Same scenario on the JSON
 * store and on a disposable PostgreSQL cluster.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../apps/api/src/app.ts';
import { EnterpriseDataStore } from '../apps/api/src/store.ts';
import { DeterministicMockAIOrchestrator } from '../packages/connectors/src/index.ts';
import { connectPostgres, createPostgresApiServer } from '../apps/api/src/postgres-runtime.ts';
import { importJsonSnapshot } from '../scripts/json-import.ts';
import { disposablePostgres, postgresBinaries, runtimeFixture } from './support/disposable-postgres.ts';

type App = { inject(o: { method: string; url: string; token?: string; body?: unknown }): Promise<{ status: number; data: any }> };

function countingRuntime() {
  const runtime = Object.assign(new DeterministicMockAIOrchestrator(), { invalidations: 0, invalidateKnowledge() { runtime.invalidations++; } });
  return runtime;
}

async function scenario(app: App, runtime: ReturnType<typeof countingRuntime>) {
  const login = async (email: string) => (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email } })).data.token as string;
  const tokens: string[] = [];
  for (const email of ['employee@example.test', 'second-employee@example.test', 'customer@example.test', 'it@example.test', 'cto@example.test']) tokens.push(await login(email));
  const [employee, finance, customer, it, cto] = tokens;
  const guide = { title: 'Reset the quantum badge printer', content: 'Quantum badge printer: open the side door, press the blue reset key for five seconds, then close the door and print a test badge.' };

  // Roles: employees and customers are read-only.
  for (const token of [employee, customer]) {
    assert.equal((await app.inject({ method: 'GET', url: '/api/kb/manage', token })).status, 403);
    assert.equal((await app.inject({ method: 'POST', url: '/api/kb', token, body: guide })).status, 403);
    assert.equal((await app.inject({ method: 'PATCH', url: '/api/kb/kb-001', token, body: { status: 'ARCHIVED' } })).status, 403);
  }
  // IT_ADMIN: own business unit only; organisation-wide and other units are CTO-only.
  assert.equal((await app.inject({ method: 'POST', url: '/api/kb', token: it, body: { ...guide, sbuScope: ['SBU-FIN'] } })).status, 403);
  assert.equal((await app.inject({ method: 'POST', url: '/api/kb', token: it, body: { ...guide, sbuScope: [] } })).status, 403);
  assert.equal((await app.inject({ method: 'POST', url: '/api/kb', token: it, body: { ...guide, sbuScope: ['NOPE'] } })).status, 400);
  const itDraft = await app.inject({ method: 'POST', url: '/api/kb', token: it, body: { title: 'Corp scanner tips', content: 'Use the corporate scanner profile.' } });
  assert.equal(itDraft.status, 201);
  assert.deepEqual([itDraft.data.item.sbuScope, itDraft.data.item.status], [['SBU-CORP'], 'DRAFT']);
  assert.equal((await app.inject({ method: 'PATCH', url: '/api/kb/kb-001', token: it, body: { status: 'ARCHIVED' } })).status, 403, 'org-wide seed is CTO-managed');

  // CTO: organisation-wide guide, approved, immediately cited by Ask AIIT.
  const before = runtime.invalidations;
  const created = await app.inject({ method: 'POST', url: '/api/kb', token: cto, body: { ...guide, status: 'APPROVED' } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const id = created.data.item.id as string;
  assert.deepEqual([created.data.item.sbuScope, created.data.item.status], [[], 'APPROVED']);
  assert.match(created.data.item.version, /^sha256:[0-9a-f]{16}$/);
  assert.ok(runtime.invalidations > before, 'AI cache invalidated on approve');
  const ask = async (token: string) => (await app.inject({ method: 'POST', url: '/api/ai/ask', token, body: { message: 'How do I reset the quantum badge printer?' } })).data;
  const cited = await ask(employee);
  assert.ok(cited.citations.some((c: { articleId: string }) => c.articleId === id), JSON.stringify(cited.citations));
  assert.ok((await app.inject({ method: 'GET', url: '/api/kb?q=quantum', token: employee })).data.items.some((a: { id: string }) => a.id === id));

  // Edit: version recomputed; a stale version is refused.
  const edited = await app.inject({ method: 'PATCH', url: `/api/kb/${id}`, token: cto, body: { content: guide.content + ' Ask IT if it still jams.', expectedVersion: created.data.item.version } });
  assert.equal(edited.status, 200);
  assert.notEqual(edited.data.item.version, created.data.item.version);
  assert.equal((await app.inject({ method: 'PATCH', url: `/api/kb/${id}`, token: cto, body: { title: 'x', expectedVersion: created.data.item.version } })).status, 409);
  assert.equal((await app.inject({ method: 'PATCH', url: `/api/kb/${id}`, token: cto, body: { status: 'DRAFT' } })).status, 200);
  assert.equal((await app.inject({ method: 'PATCH', url: `/api/kb/${id}`, token: cto, body: { status: 'APPROVED' } })).status, 200);

  // Archive: gone from employees and from Ask AIIT on the next question.
  const archived = await app.inject({ method: 'PATCH', url: `/api/kb/${id}`, token: cto, body: { status: 'ARCHIVED' } });
  assert.equal(archived.data.item.status, 'ARCHIVED');
  assert.equal((await app.inject({ method: 'PATCH', url: `/api/kb/${id}`, token: cto, body: { status: 'APPROVED' } })).status, 409, 'archived must return to draft first');
  assert.ok(!(await ask(employee)).citations.some((c: { articleId: string }) => c.articleId === id));
  assert.ok(!(await app.inject({ method: 'GET', url: '/api/kb?q=quantum', token: employee })).data.items.some((a: { id: string }) => a.id === id));

  // Business-unit scope: a Finance-only guide is invisible to Technology staff.
  const fin = await app.inject({ method: 'POST', url: '/api/kb', token: cto, body: { title: 'Finance ledger token', content: 'Finance ledger hardware token steps.', sbuScope: ['sbu-fin-002'], status: 'APPROVED' } });
  assert.deepEqual(fin.data.item.sbuScope, ['SBU-FIN']);
  assert.equal((await app.inject({ method: 'GET', url: '/api/kb?q=ledger', token: employee })).data.items.length, 0);
  assert.equal((await app.inject({ method: 'GET', url: '/api/kb?q=ledger', token: finance })).data.items.length, 1);
  const itList = (await app.inject({ method: 'GET', url: '/api/kb/manage', token: it })).data;
  assert.ok(!itList.items.some((a: { id: string }) => a.id === fin.data.item.id), 'IT sees own unit and org-wide only');
  assert.equal(itList.canPublishOrganisationWide, false);
  const ctoList = (await app.inject({ method: 'GET', url: '/api/kb/manage', token: cto })).data;
  assert.ok(ctoList.items.some((a: { id: string; status: string }) => a.id === id && a.status === 'ARCHIVED'));

  // Immutable audit trail.
  const actions = (await app.inject({ method: 'GET', url: '/api/audit-logs', token: cto })).data.items
    .filter((row: { resource: string }) => row.resource === 'KnowledgeArticle').map((row: { action: string }) => row.action);
  for (const action of ['KB_ARTICLE_CREATED', 'KB_ARTICLE_APPROVED', 'KB_ARTICLE_UPDATED', 'KB_ARTICLE_RETURNED_TO_DRAFT', 'KB_ARTICLE_ARCHIVED']) assert.ok(actions.includes(action), action);
  return { id };
}

test('help-guide authoring on the JSON store', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-kb-'));
  const runtime = countingRuntime();
  const app = createServer(() => new EnterpriseDataStore(path.join(dir, 'db.json')), undefined, undefined, undefined, undefined, { aiRuntime: runtime });
  try {
    await scenario(app, runtime);
    // Persisted: a fresh server on the same file still has the archived guide with its status.
    const again = createServer(() => new EnterpriseDataStore(path.join(dir, 'db.json')));
    const cto = (await again.inject({ method: 'POST', url: '/api/auth/login', body: { email: 'cto@example.test' } })).data.token;
    assert.ok((await again.inject({ method: 'GET', url: '/api/kb/manage', token: cto })).data.items.some((a: { status: string }) => a.status === 'ARCHIVED'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const skip = process.env.DB_REQUIRED !== 'true' && !postgresBinaries() ? 'PostgreSQL initdb unavailable' : false;
test('help-guide authoring on PostgreSQL (parity, persisted status and scope)', { skip, timeout: 180000 }, async t => {
  const cluster = await disposablePostgres();
  const client = await connectPostgres({ NODE_ENV: 'test', AUTH_MODE: 'dev_oidc', MAIL_PROVIDER: 'mock', STORAGE_MODE: 'postgres', DATABASE_URL: cluster.url });
  t.after(async () => { await client.$disconnect(); cluster.close(); });
  await importJsonSnapshot(client, runtimeFixture());
  const runtime = countingRuntime();
  const app = await createPostgresApiServer(client, undefined, undefined, undefined, false, { aiRuntime: runtime });
  const { id } = await scenario(app, runtime);
  const row = await client.knowledgeArticle.findUniqueOrThrow({ where: { id } });
  assert.deepEqual([row.status, row.isApproved, row.sbuScope], ['ARCHIVED', false, []]);
  const fin = await client.knowledgeArticle.findFirstOrThrow({ where: { title: 'Finance ledger token' } });
  assert.deepEqual([fin.status, fin.isApproved, fin.sbuScope], ['APPROVED', true, ['SBU-FIN']]);
});
