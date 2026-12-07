/**
 * Step 3 backend cutover: sign-in diagnostics, offline integration diagnostics, cited-article titles,
 * the knowledge `sbuScope` column, all-time AI reliability totals and the owner live-check script
 * (mocked fetch only: zero live Gemini calls, zero network).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../apps/api/src/app.ts';
import { EnterpriseDataStore } from '../apps/api/src/store.ts';
import { authDiagnostic, integrationDiagnostics } from '../apps/api/src/integration-diagnostics.ts';
import { aiReliabilityTotals, citedArticleTitles } from '../apps/api/src/ai-analytics.ts';
import { articleVersion, isVisibleTo } from '../apps/api/src/knowledge-rag.ts';
import { redactReport, verifyLiveRuntime } from '../scripts/ai/verify-live-runtime.ts';
import type { AuditLog, KnowledgeArticle, ManagedDevice } from '../packages/shared/src/index.ts';

const article = (id: string, extra: Partial<KnowledgeArticle> = {}): KnowledgeArticle => ({
  id, slug: id, title: 'Title ' + id, category: 'general', tags: [], content: 'Body ' + id, isApproved: true,
  createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', ...extra,
});

test('auth diagnostics explain why sign-in is unavailable without echoing configuration values', () => {
  assert.equal(authDiagnostic({}).code, 'AUTH_MODE_UNSET');
  assert.match(authDiagnostic({}).hint, /--env-file=\.env/);
  assert.equal(authDiagnostic({ AUTH_MODE: 'dev_oidc' }).code, 'DEV_AUTH_REQUIRES_DEVELOPMENT_NODE_ENV');
  assert.equal(authDiagnostic({ AUTH_MODE: 'dev_oidc', NODE_ENV: 'development' }).level, 'ok');
  assert.equal(authDiagnostic({ AUTH_MODE: 'oidc' }).code, 'OIDC_NOT_CONFIGURED');
  const corporate = authDiagnostic({ AUTH_MODE: 'oidc', OIDC_ISSUER_URL: 'https://login.corp.example', OIDC_CLIENT_ID: 'c', APP_PUBLIC_URL: 'https://it.corp.example' });
  assert.equal(corporate.code, 'OIDC_DESTINATION_DENIED');
  assert.doesNotMatch(JSON.stringify(corporate), /corp\.example/);
  assert.equal(authDiagnostic({ AUTH_MODE: 'saml' }).code, 'AUTH_MODE_UNKNOWN');
});

test('LDAPS and SMTP diagnostics are offline, non-blocking and never leak secrets or hosts', () => {
  const secret = 'bind-password-should-never-appear';
  const findings = integrationDiagnostics({
    NODE_ENV: 'development', AUTH_MODE: 'dev_oidc', AD_ENABLED: 'true', AD_LDAPS_URL: 'ldap://dc01.corp.example:389', AD_BIND_PASSWORD: secret,
    MAIL_ENABLED: 'true', SMTP_HOST: 'smtp.corp.example', SMTP_PASSWORD: secret,
  });
  const codes = findings.map(item => item.code);
  assert.deepEqual(codes, ['DEV_AUTH_READY', 'LDAPS_REQUIRES_TLS', 'MAIL_ENABLED_WITH_MOCK_PROVIDER', 'SMTP_HOST_IGNORED', 'LOCAL_LLM_CONFIGURED']);
  assert.doesNotMatch(JSON.stringify(findings), /corp\.example|bind-password/);
  assert.equal(integrationDiagnostics({ AD_PROVIDER: 'ldaps', AD_LDAPS_URL: 'ldaps://dc.example:636' })[1].code, 'LDAPS_BRIDGE_NOT_ENABLED');
  assert.equal(integrationDiagnostics({ MAIL_PROVIDER: 'smtp' })[2].code, 'SMTP_PROVIDER_DENIED');
  assert.deepEqual(integrationDiagnostics({ NODE_ENV: 'test', AUTH_MODE: 'dev_oidc' }).map(item => item.level), ['ok', 'info', 'info']);
});

test('sbuScope column and sbu: tags combine; empty scope stays organisation-wide', () => {
  const fin = { sbuId: 'sbu-fin', sbuCode: 'SBU-FIN' }, tech = { sbuId: 'sbu-tech', sbuCode: 'SBU-TECH' };
  assert.equal(isVisibleTo(article('a', { sbuScope: [] }), tech), true);
  assert.equal(isVisibleTo(article('b', { sbuScope: ['SBU-FIN'] }), tech), false);
  assert.equal(isVisibleTo(article('b', { sbuScope: ['SBU-FIN'] }), fin), true);
  assert.equal(isVisibleTo(article('c', { sbuScope: ['sbu-tech'], tags: ['sbu:SBU-FIN'] }), fin), true);
  assert.equal(isVisibleTo(article('c', { sbuScope: ['sbu-tech'], tags: ['sbu:SBU-FIN'] }), tech), true);
  assert.equal(isVisibleTo(article('d', { sbuScope: ['SBU-FIN'], isApproved: false }), fin), false);
  const migration = fs.readFileSync('apps/api/prisma/migrations/20261206100000_knowledge_article_sbu_scope/migration.sql', 'utf8');
  assert.match(migration, /ADD COLUMN "sbuScope" TEXT\[\] NOT NULL DEFAULT ARRAY\[\]::TEXT\[\]/);
  assert.doesNotMatch(migration, /DROP|ALTER COLUMN|UPDATE /i);
  assert.match(fs.readFileSync('apps/api/prisma/schema.prisma', 'utf8'), /sbuScope\s+String\[\] @default\(\[\]\)/);
});

test('cited article titles honour business-unit scope and report whether the cited version is current', () => {
  const open = article('kb-open'), fin = article('kb-fin', { sbuScope: ['SBU-FIN'] });
  const events = [{ eventType: 'AI_HANDLING_STARTED', metadata: { ai: { citedArticleVersions: [
    { articleId: 'kb-open', version: articleVersion(open) }, { articleId: 'kb-open', version: articleVersion(open) },
    { articleId: 'kb-open', version: 'sha256:old' }, { articleId: 'kb-fin', version: articleVersion(fin) },
    { articleId: 'kb-gone', version: 'v1' }, { articleId: 7, version: null },
  ] } } }, { eventType: 'TICKET_CREATED', metadata: { ai: { citedArticleVersions: [{ articleId: 'kb-open', version: 'x' }] } } }];
  const titles = citedArticleTitles(events, [open, fin], { sbuId: 'sbu-tech', sbuCode: 'SBU-TECH' });
  assert.deepEqual(titles, [
    { articleId: 'kb-open', version: articleVersion(open), title: 'Title kb-open', current: true },
    { articleId: 'kb-open', version: 'sha256:old', title: 'Title kb-open', current: false },
    { articleId: 'kb-fin', version: articleVersion(fin), title: null, current: false },
    { articleId: 'kb-gone', version: 'v1', title: null, current: false },
  ]);
});

test('AI reliability totals count every audited run, not the latest 100', () => {
  const row = (i: number, action: string, ai: Record<string, unknown>, sbuId = 'sbu-tech'): AuditLog => ({
    id: 'a' + i, actorId: null, actorEmail: null, actorRole: null, sbuId, action, resource: 'x', resourceId: null, ipAddress: '127.0.0.1',
    createdAt: '2026-12-01T00:00:00Z', details: action === 'AI_ASSIST_CONVERSATION' ? { ai } : { aiRuntime: ai },
  });
  const logs: AuditLog[] = [];
  for (let i = 0; i < 150; i++) logs.push(row(i, 'AI_ASSIST_CONVERSATION', { provider: 'gemini', fallback: false, grounded: i % 2 === 0, latencyMs: 100, usage: { input: 10, output: 2 } }));
  for (let i = 0; i < 50; i++) logs.push(row(200 + i, 'TICKET_CREATED', { provider: 'deterministic-mock-ai-provider', fallback: true, grounded: false, latencyMs: 300 }, 'sbu-fin'));
  logs.push(row(999, 'AUTH_LOGIN', {}), { ...row(998, 'TICKET_CREATED', {}), details: { ticketNumber: 'T-1' } });
  const result = aiReliabilityTotals(logs, 'sbu-tech');
  assert.equal(result.window, 'all-time');
  assert.equal(result.totals.auditedRuns, 200);
  assert.equal(result.totals.conversations, 150);
  assert.equal(result.totals.triagedRequests, 50);
  assert.equal(result.totals.grounded, 75);
  assert.equal(result.totals.fallback, 50);
  assert.equal(result.totals.liveModel, 150);
  assert.equal(result.ownBusinessUnit.auditedRuns, 150);
  assert.equal(result.ownBusinessUnit.liveModelShare, 1);
  assert.equal(result.bySbu['sbu-fin'].fallbackShare, 1);
  assert.equal(result.totals.usage.input, 1500);
  assert.doesNotMatch(JSON.stringify(result), /actorEmail|ipAddress/);
});

test('HTTP: auth config diagnostic, staff-only analytics and diagnostics, ticket citedArticles stay compatible', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-step3-'));
  const dbPath = path.join(dir, 'db.json');
  const app = createServer(() => new EnterpriseDataStore(dbPath));
  try {
    const config = await app.inject({ method: 'GET', url: '/api/auth/config' });
    assert.equal(config.status, 200);
    assert.equal(config.data.ready, true);
    assert.equal(config.data.diagnostic, undefined);

    const login = async (email: string) => (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email } })).data.token as string;
    const employee = await login('employee@example.test');
    const it = await login('it@example.test');
    const cto = await login('cto@example.test');

    for (const url of ['/api/analytics/ai', '/api/integrations/diagnostics']) {
      assert.equal((await app.inject({ method: 'GET', url, token: employee })).status, 403);
      assert.equal((await app.inject({ method: 'GET', url, token: it })).status, 200);
    }
    await app.inject({ method: 'POST', url: '/api/ai/ask', token: employee, body: { message: 'Outlook keeps asking for my password' } });
    const totals = await app.inject({ method: 'GET', url: '/api/analytics/ai', token: cto });
    assert.equal(totals.data.source, 'audit-log');
    assert.ok(totals.data.totals.conversations >= 1);
    const diagnostics = await app.inject({ method: 'GET', url: '/api/integrations/diagnostics', token: cto });
    assert.equal(diagnostics.data.network, 'not-contacted');
    assert.equal(diagnostics.data.findings[0].integration, 'auth');

    const created = await app.inject({ method: 'POST', url: '/api/tickets', token: employee, body: {
      title: 'Outlook cannot connect', description: 'Outlook says it cannot connect to the mail server since this morning.',
      serviceCategoryId: 'cat-outlook-config', customFormPayload: { osPlatform: 'macOS' },
    } });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const detail = await app.inject({ method: 'GET', url: '/api/tickets/' + created.data.ticket.id, token: employee });
    assert.equal(detail.status, 200);
    assert.ok(Array.isArray(detail.data.citedArticles));
    assert.ok(Array.isArray(detail.data.aiLogs) && Array.isArray(detail.data.events), 'existing fields unchanged');
    for (const entry of detail.data.citedArticles) assert.ok(typeof entry.articleId === 'string' && 'title' in entry);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  const saved = { NODE_ENV: process.env.NODE_ENV, AUTH_MODE: process.env.AUTH_MODE };
  const unconfigured = createServer(() => new EnterpriseDataStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-step3-')), 'db.json')));
  try {
    delete process.env.AUTH_MODE;
    const config = await unconfigured.inject({ method: 'GET', url: '/api/auth/config' });
    assert.equal(config.data.mode, 'unconfigured');
    assert.equal(config.data.ready, false);
    assert.equal(config.data.diagnostic.code, 'AUTH_MODE_UNSET');
  } finally {
    for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});

test('owner live check: one request, pinned version verified, key never printed (mocked fetch)', async () => {
  const key = 'test-key-not-real-0000';
  const env = { GEMINI_API_KEY: key, AIIT_GEMINI_MODEL: 'gemini-3.5-flash-lite', AIIT_GEMINI_MODEL_VERSION: 'gemini-3.5-flash-lite-001' };
  const body = (modelVersion: string) => JSON.stringify({
    modelVersion, usageMetadata: { promptTokenCount: 400, candidatesTokenCount: 80 },
    candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({
      category: 'outlook-configuration', severity: 'LOW', disposition: 'SELF_HELP', language: 'en',
      answer: 'Your Outlook profile likely needs the secure mail settings from the approved guide.',
      confirmedFacts: ['Outlook cannot connect'], hypotheses: [{ statement: 'Incoming server TLS setting is wrong', likelihood: 'MEDIUM' }],
      clarifyingQuestion: null, readOnlyChecks: ['CHECK_OUTLOOK_PROFILE'], citedEvidence: [], confidence: 0.6,
    }) }] } }],
  });
  let calls = 0;
  const fetcher = (version: string) => (async () => { calls++; return new Response(body(version), { status: 200 }); }) as unknown as typeof fetch;

  const pass = await verifyLiveRuntime(env, { fetch: fetcher('gemini-3.5-flash-lite-001') });
  assert.equal(pass.result, 'PASS', JSON.stringify(pass));
  assert.equal(pass.fetchCalls, 1);
  assert.equal(pass.versionMatch, true);
  assert.deepEqual(pass.usage, { inputTokens: 400, outputTokens: 80 });
  assert.equal(pass.repairAuthorized, false);
  assert.doesNotMatch(JSON.stringify(pass), new RegExp(key));

  calls = 0;
  const mismatch = await verifyLiveRuntime(env, { fetch: fetcher('gemini-other-002') });
  assert.equal(mismatch.result, 'FAIL');
  assert.ok(calls <= 1, 'never retries');

  const missing = await verifyLiveRuntime({}, { fetch: fetcher('x') });
  assert.equal(missing.result, 'FAIL');
  assert.match(String(missing.reason), /^NOT_CONFIGURED/);
  assert.equal(redactReport('key=' + key, key), 'key=[REDACTED]');
});

test('runtime rule: local Ollama by default outside tests, with opt-in pinned Gemini', async () => {
  const { aiProviderStatus, defaultAIProvider, readAIRuntimeConfig } = await import('../packages/connectors/src/ai-runtime.ts');
  const { loadDotEnv } = await import('../apps/api/src/load-env.ts');
  assert.equal(defaultAIProvider({ NODE_ENV: 'development' }), 'local-with-fallback');
  assert.equal(defaultAIProvider({ NODE_ENV: 'production' }), 'local-with-fallback');
  assert.equal(defaultAIProvider({ NODE_ENV: 'test' }), 'deterministic');
  const live = { NODE_ENV: 'development', AIIT_AI_PROVIDER: 'gemini-with-fallback', GEMINI_API_KEY: 'test-key-not-real-0000', AIIT_GEMINI_MODEL_VERSION: 'gemini-3.5-flash-lite-001' };
  assert.equal(readAIRuntimeConfig(live).mode, 'gemini-with-fallback');
  assert.equal(aiProviderStatus(readAIRuntimeConfig(live), live), 'live-gemini');
  const noKey = { ...live, GEMINI_API_KEY: '' };
  assert.equal(aiProviderStatus(readAIRuntimeConfig(noKey), noKey), 'fallback-missing-key');
  const noPin = { ...live, AIIT_GEMINI_MODEL_VERSION: '' };
  assert.equal(aiProviderStatus(readAIRuntimeConfig(noPin), noPin), 'fallback-misconfigured');
  const local = { NODE_ENV: 'development' };
  assert.equal(aiProviderStatus(readAIRuntimeConfig(local), local, true), 'live-local-llm');
  assert.equal(aiProviderStatus(readAIRuntimeConfig(local), local, false), 'fallback-local-unavailable');
  const tests = { NODE_ENV: 'test' };
  assert.equal(aiProviderStatus(readAIRuntimeConfig(tests), tests), 'deterministic-test');
  const explicit = { NODE_ENV: 'development', AIIT_AI_PROVIDER: 'deterministic' };
  assert.equal(aiProviderStatus(readAIRuntimeConfig(explicit), explicit), 'deterministic-explicit');
  // Test processes never load .env (so a real key cannot reach the suite).
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-env-'));
  fs.writeFileSync(path.join(dir, '.env'), 'AIIT_STEP3_PROBE=loaded\n');
  assert.equal(loadDotEnv({ NODE_ENV: 'test' }, path.join(dir, '.env')), false);
  assert.equal(loadDotEnv({ NODE_ENV: 'development', AIIT_SKIP_DOTENV: '1' }, path.join(dir, '.env')), false);
  assert.equal(loadDotEnv({ NODE_ENV: 'development' }, path.join(dir, '.env')), true);
  assert.equal(process.env.AIIT_STEP3_PROBE, 'loaded');
  delete process.env.AIIT_STEP3_PROBE;
  fs.rmSync(dir, { recursive: true, force: true });
  // Health reports the mode; the suite itself runs deterministic.
  const app = createServer(() => new EnterpriseDataStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-step3-')), 'db.json')));
  assert.equal((await app.inject({ method: 'GET', url: '/api/health' })).data.aiProviderMode, 'deterministic-test');
});

test('device-status intent: English, Bangla and Banglish; faults are not status questions', async () => {
  const { isDeviceStatusIntent, composeDeviceStatusAnswer } = await import('../apps/api/src/device-status-intent.ts');
  for (const text of ['Please check my device status', 'is my computer healthy?', 'Check my laptop health', 'device status',
    'আমার ডিভাইসের অবস্থা দেখুন', 'আমার কম্পিউটার ঠিক আছে?', 'amar laptop ta thik ache kina check koro', 'computer er obostha ki'])
    assert.equal(isDeviceStatusIntent(text), true, text);
  for (const text of ['My laptop won\'t turn on', 'Outlook is not connecting to mail on my laptop', 'printer error 42', 'How do I reset my password'])
    assert.equal(isDeviceStatusIntent(text), false, text);
  assert.match(composeDeviceStatusAnswer('check my device status', []).answer, /No device is enrolled/);
  assert.match(composeDeviceStatusAnswer('আমার ডিভাইসের অবস্থা দেখুন', []).answer, /ডিভাইস/);
  const busy = composeDeviceStatusAnswer('is my computer healthy', [{ displayName: 'Lab PC', status: 'ACTIONABLE', healthPosture: 'UNHEALTHY',
    connectivity: 'ONLINE', lastObservedAt: null, openIncidents: [{ title: 'Disk almost full', summary: 'Free space is low', severity: 'HIGH' }] }]);
  assert.match(busy.answer, /Lab PC: in need of attention[\s\S]*Disk almost full/);
});

test('POST /api/ai/ask answers device status from telemetry without the model, abstention or escalation', async () => {
  let modelCalls = 0;
  const fallback = new (await import('../packages/connectors/src/index.ts')).DeterministicMockAIOrchestrator();
  const runtime = Object.assign(Object.create(fallback), { external: true, converse: async () => { modelCalls++; throw new Error('model must not run'); },
    evaluateTicket: fallback.evaluateTicket.bind(fallback) });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-step3-'));
  const app = createServer(() => new EnterpriseDataStore(path.join(dir, 'db.json')), undefined, undefined, undefined, undefined, { aiRuntime: runtime });
  try {
    const token = (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email: 'employee@example.test' } })).data.token as string;
    const reply = await app.inject({ method: 'POST', url: '/api/ai/ask', token, body: { message: 'Please check my device status' } });
    assert.equal(reply.status, 200);
    assert.equal(reply.data.intent, 'DEVICE_STATUS');
    assert.equal(reply.data.abstained, false);
    assert.equal(reply.data.escalate, false);
    assert.equal(reply.data.repairAuthorized, false);
    assert.equal(reply.data.disposition, 'READ_ONLY_CHECKS');
    assert.match(reply.data.answer, /No device is enrolled/);
    assert.deepEqual(reply.data.deviceStatus, []);
    assert.equal(modelCalls, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('POST /api/ai/ask excludes a device in another business unit even when assigned to the requester', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-step3-device-scope-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const app = createServer(() => new EnterpriseDataStore(path.join(dir, 'db.json')));
  const state = app.store.getState();
  const employee = state.users.find(user => user.email === 'employee@example.test')!;
  const otherUnit = state.sbus.find(unit => unit.id !== employee.sbuId)!;
  const now = new Date().toISOString();
  const ownDevice: ManagedDevice = {
    id: 'own-unit-device-id', hostname: 'own-unit-device', displayName: 'My work laptop',
    platform: 'linux', osVersion: 'Linux', arch: 'x64',
    sbuId: employee.sbuId, assignedUserId: employee.id, assetId: null, status: 'ONLINE',
    capabilities: {
      shells: [], diagnosticCategories: [], repairCapable: false, elevatedHelperConfigured: false,
      agentVersion: '1.0.0', arch: 'x64', osRelease: 'Linux',
    },
    agentVersion: '1.0.0', credentialId: 'fixture-own-device', credentialHash: '0'.repeat(64),
    signingKeyId: 'fixture-unused', lastHeartbeatAt: now, lastIpAddress: null,
    enrolledById: employee.id, enrolledAt: now, revokedAt: null, revokedReason: null,
    emergencyStopped: false, createdAt: now, updatedAt: now,
  };
  // Keep the assignee the same so this exercises the business-unit check independently.
  const otherDevice: ManagedDevice = {
    ...ownDevice, id: 'restricted-device-id', hostname: 'restricted-unit-host',
    displayName: 'Restricted unit laptop', sbuId: otherUnit.id, credentialId: 'fixture-restricted-device',
  };
  (state.managedDevices ??= []).push(ownDevice, otherDevice);
  app.store.persist();

  const login = await app.inject({ method: 'POST', url: '/api/auth/login', body: { email: employee.email } });
  assert.equal(login.status, 200);
  const reply = await app.inject({
    method: 'POST', url: '/api/ai/ask', token: login.data.token,
    body: { message: 'Please check my device status' },
  });
  assert.equal(reply.status, 200);
  assert.equal(reply.data.intent, 'DEVICE_STATUS');
  assert.equal(reply.data.repairAuthorized, false);
  assert.deepEqual(reply.data.deviceStatus.map((device: { displayName: string }) => device.displayName), [ownDevice.displayName]);
  assert.match(reply.data.answer, /My work laptop/);
  const serialized = JSON.stringify(reply.data);
  for (const marker of [otherDevice.displayName, otherDevice.id, otherDevice.hostname, otherDevice.sbuId]) {
    assert.ok(!serialized.includes(marker), 'The response exposes data from another business unit');
  }
});
