// Run from a git archive of 5d42b59 after dependency install and Prisma generation.
// Copy this file to the archive root as reproduce.ts. It refuses a local .env or .data.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { createApiServer } from './apps/api/src/app.ts';
import { EnterpriseDataStore, createInitialSeedState } from './apps/api/src/store.ts';
import { PostgresRepository } from './apps/api/src/postgres-repository.ts';
import { createWebServer } from './apps/web/src/server.ts';
import { importJsonSnapshot } from './scripts/json-import.ts';
import { startOidcApplication } from './tests/support/oidc-application.ts';

assert.ok(!fs.existsSync('.env') && !fs.existsSync('.data'));
Object.assign(process.env, { NODE_ENV: 'test', AUTH_MODE: 'dev_oidc', MAIL_PROVIDER: 'mock' });
const root = fs.mkdtempSync('/tmp/aiit-codex-probe-');
const pg = (command: string, args: string[], env = process.env) =>
  execFileSync(command.includes('/') ? command : path.join(path.dirname(execFileSync('which', ['initdb'], { encoding: 'utf8' }).trim()), command), args, { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const record = (id: string, evidence: object) => console.log(JSON.stringify({ id, ...evidence }));
const loopback = async (server: net.Server) => {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as net.AddressInfo).port;
};
const close = (server: net.Server) => new Promise<void>(resolve => server.close(() => resolve()));
const cluster = path.join(root, 'pg');
const input = {
  title: 'Add user to Domain Admins',
  description: 'Synthetic privileged access. password=fixture-only',
  serviceCategoryId: 'cat-ad-account',
  severity: 'LOW',
  customFormPayload: {},
};
const lowRisk = {
  title: 'Wi-Fi connectivity issue',
  description: 'Synthetic Wi-Fi and DNS issue',
  serviceCategoryId: 'cat-internet',
};
let started = false;
try {
  const file = path.join(root, 'json-store');
  const json = createApiServer(file);
  const seed = json.store.getState();
  const employee = seed.users.find(u => u.roleName === 'EMPLOYEE')!;
  const it = seed.users.find(u => u.roleName === 'IT_ADMIN')!;
  const cto = seed.users.find(u => u.roleName === 'CTO')!;
  const login = async (email: string) => {
    const r = await json.inject({ method: 'POST', url: '/api/auth/login', body: { email } });
    assert.equal(r.status, 200);
    return r.data.token;
  };
  const token = await login(employee.email);
  const itToken = await login(it.email);
  const created = await json.inject({ method: 'POST', url: '/api/tickets', token, body: input });
  assert.equal(created.status, 201);
  assert.deepEqual(created.data.ticket.customFormPayload, {});
  const ticketId = created.data.ticket.id;
  const relevant = json.store.getState();
  const required = relevant.serviceCategories.find(c => c.id === input.serviceCategoryId)!.formSchema.filter(f => f.required);
  assert.ok(required.length > 0);
  record('DEF-006', { http: created.status, required: required.map(f => f.key), persistedKeys: Object.keys(created.data.ticket.customFormPayload) });
  const jsonSummary = {
    status: created.data.ticket.status, severity: created.data.ticket.severity,
    approvals: relevant.approvals.filter(a => a.ticketId === ticketId).length,
    aiLogs: relevant.aiActionLogs.filter(a => a.ticketId === ticketId).length,
    events: relevant.ticketEvents.filter(e => e.ticketId === ticketId).map(e => e.toStatus),
    descriptionRetained: created.data.ticket.description.includes('fixture-only'),
    promptRedacted: !created.data.aiDecision.redactedPrompt.includes('fixture-only'),
  };
  assert.equal(jsonSummary.status, 'ASSIGNED_TO_IT');
  assert.equal(jsonSummary.approvals, 1);
  const escalation = await json.inject({
    method: 'POST', url: '/api/tickets/' + ticketId + '/escalate-cto', token: itToken,
    body: { reason: 'Synthetic escalation comparison' },
  });
  assert.equal(escalation.status, 200);
  const jsonIntent = json.store.getState().notifications.find(n => n.ticketId === ticketId && n.subject.startsWith('[CTO ESCALATION]'))!;
  assert.equal(jsonIntent.recipientId, cto.id);
  const disabledCto = json.store.getState().users.find(u => u.id === cto.id)!;
  disabledCto.isActive = false;
  json.store.persist();
  const second = await json.inject({ method: 'POST', url: '/api/tickets', token, body: input });
  assert.equal(second.status, 201);
  const secondId = second.data.ticket.id;
  const disabledEscalation = await json.inject({
    method: 'POST', url: '/api/tickets/' + secondId + '/escalate-cto', token: itToken,
    body: { reason: 'Synthetic disabled CTO routing' },
  });
  assert.equal(disabledEscalation.status, 200);
  const disabledIntent = json.store.getState().notifications.find(n => n.ticketId === secondId && n.subject.startsWith('[CTO ESCALATION]'))!;
  assert.equal(disabledIntent.recipientId, cto.id);
  record('CODEX-AUDIT-001', { http: disabledEscalation.status, routedToDisabledCto: true, channel: disabledIntent.channel });
  const networkCategory = json.store.getState().serviceCategories.find(c => c.slug === 'internet-connectivity')!;
  const network = await json.inject({ method: 'POST', url: '/api/tickets', token, body: { ...lowRisk, serviceCategoryId: networkCategory.id } });
  assert.equal(network.status, 201);
  assert.match(network.data.aiDecision.suggestedResponse, /no live gateway health was measured/);
  record('DEF-013', {
    humanLabel: true, dryRun: network.data.aiDecision.dryRun,
    rawOutputHasSimulated: Object.hasOwn(network.data.aiDecision.toolOutput, 'simulated'),
    year: network.data.ticket.ticketNumber.split('-')[1],
  });

  const sparse = new EnterpriseDataStore(path.join(root, 'sparse-store'));
  const sparseState = sparse.getState();
  sparseState.tickets.find(t => t.ticketNumber === 'REQ-2026-1002')!.ticketNumber = 'REQ-2026-1004';
  sparse.persist();
  const sparseApi = createApiServer(path.join(root, 'sparse-store'));
  const sparseLogin = await sparseApi.inject({ method: 'POST', url: '/api/auth/login', body: { email: employee.email } });
  const collision = await sparseApi.inject({ method: 'POST', url: '/api/tickets', token: sparseLogin.data.token, body: input });
  assert.equal(collision.status, 500);
  assert.equal(new EnterpriseDataStore(path.join(root, 'sparse-store')).getState().tickets.length, 3);
  record('DEF-013', { sparseValidFixtureCollision: collision.status, committedTicketCount: 3 });

  const proxyApi = createApiServer(path.join(root, 'proxy-store'));
  const apiPort = await loopback(proxyApi.server);
  const web = createWebServer('http://127.0.0.1:' + apiPort);
  const webPort = await loopback(web);
  try {
    const base = 'http://127.0.0.1:' + webPort;
    let status = 0;
    for (let i = 1; i <= 251; i++) {
      const response = await fetch(base + '/api/health', { headers: { 'x-forwarded-for': '203.0.113.' + i } });
      await response.text();
      status = response.status;
      assert.equal(status, i === 251 ? 429 : 200);
    }
    record('DEF-007', { viaRealProxy: true, distinctForwardedAddresses: 251, finalStatus: status });
    const portal = await fetch(base + '/app');
    const html = await portal.text();
    assert.match(html, /<script>/);
    assert.equal(portal.headers.get('content-security-policy'), null);
    record('DEF-010', { inlineScript: true, csp: null, hsts: portal.headers.get('strict-transport-security'), frameOptions: portal.headers.get('x-frame-options'), nosniff: portal.headers.get('x-content-type-options') });
  } finally {
    await close(web);
    await close(proxyApi.server);
  }

  const oidc = await startOidcApplication();
  const realNow = Date.now;
  try {
    const baseline = realNow();
    for (let i = 0; i < 1025; i++) {
      Date.now = () => baseline + Math.floor(i / 250) * 60001;
      const response = await fetch(oidc.publicUrl + '/api/auth/oidc/login', { redirect: 'manual' });
      const body = await response.text();
      assert.equal(response.status, i < 1024 ? 302 : 503);
      if (i === 1024) assert.match(body, /OIDC_UNAVAILABLE/);
    }
    Date.now = () => baseline + 300001;
    const recovered = await fetch(oidc.publicUrl + '/api/auth/oidc/login', { redirect: 'manual' });
    await recovered.text();
    assert.equal(recovered.status, 302);
    record('DEF-008', { syntheticIssuer: true, simulatedRateWindows: 5, accepted: 1024, request1025: 503, afterFirstExpiry: recovered.status });
  } finally {
    Date.now = realNow;
    await oidc.close();
  }

  const listener = net.createServer();
  const port = await loopback(listener);
  await close(listener);
  pg('initdb', ['-D', cluster, '-U', 'aiit_test', '-A', 'trust', '--no-locale', '-E', 'UTF8']);
  pg('pg_ctl', ['-D', cluster, '-l', path.join(root, 'postgres.log'), '-o', '-h 127.0.0.1 -p ' + port + ' -k ' + root, '-w', 'start']);
  started = true;
  pg('createdb', ['-h', '127.0.0.1', '-p', String(port), '-U', 'aiit_test', 'aiit_probe']);
  const url = 'postgresql://aiit_test@127.0.0.1:' + port + '/aiit_probe';
  pg('node_modules/.bin/prisma', ['migrate', 'deploy', '--schema', 'apps/api/prisma/schema.prisma'], { ...process.env, DATABASE_URL: url });
  const client = new PrismaClient({ datasources: { db: { url } } });
  try {
    await importJsonSnapshot(client, createInitialSeedState());
    const repo = new PostgresRepository(client);
    const ticket = await repo.createTicket(employee.id, input);
    const pgSummary = {
      status: ticket.status, severity: ticket.severity,
      approvals: await client.approval.count({ where: { ticketId: ticket.id } }),
      aiLogs: await client.aIActionLog.count({ where: { ticketId: ticket.id } }),
      events: await client.ticketEvent.count({ where: { ticketId: ticket.id } }),
      descriptionRedacted: ticket.description.includes('[REDACTED_SECRET]'),
      auditIp: (await client.auditLog.findFirstOrThrow({ where: { resourceId: ticket.id } })).ipAddress,
      jobs: await client.notificationJob.count({ where: { notification: { ticketId: ticket.id } } }),
    };
    assert.equal(pgSummary.status, 'NEW');
    assert.equal(pgSummary.severity, 'LOW');
    assert.equal(pgSummary.approvals, 0);
    assert.equal(pgSummary.aiLogs, 0);
    assert.equal(pgSummary.jobs, 1);
    record('DEF-002', { json: jsonSummary, postgres: pgSummary });
    const result = await repo.transition(it.id, ticket.id, 0, 'ESCALATED_TO_CTO', 'Synthetic escalation comparison');
    const intent = await client.notification.findUniqueOrThrow({ where: { id: 'notification-' + ticket.id + '-v1' } });
    const job = await client.notificationJob.findUniqueOrThrow({ where: { notificationId: intent.id } });
    assert.equal(intent.recipientId, employee.id);
    assert.equal(intent.channel, 'IN_APP_ONLY');
    assert.equal(await client.notification.count({ where: { ticketId: ticket.id, recipientId: cto.id } }), 0);
    record('DEF-003', { status: result.status, severity: result.severity, jsonRecipient: 'CTO', jsonChannel: jsonIntent.channel, pgRecipient: 'REQUESTER', pgChannel: intent.channel, jobState: job.state, pgCtoIntents: 0 });
    const existing = await client.user.update({ where: { id: employee.id }, data: { oidcIssuer: 'https://issuer-a.example.test' } });
    await assert.rejects(client.user.create({ data: {
      id: 'synthetic-second-issuer', email: 'second@example.test', displayName: 'Fixture',
      roleId: existing.roleId, sbuId: existing.sbuId, oidcIssuer: 'https://issuer-b.example.test',
      oidcSubject: existing.oidcSubject,
    } }), { code: 'P2002' });
    record('DEF-004', { sameSubjectDistinctIssuers: 'P2002' });
    const eventCount = await client.ticketEvent.count({ where: { ticketId: ticket.id } });
    await assert.rejects(client.ticket.delete({ where: { id: ticket.id } }), /APPEND_ONLY_HISTORY/);
    assert.equal(await client.ticketEvent.count({ where: { ticketId: ticket.id } }), eventCount);
    assert.ok(await client.ticket.findUnique({ where: { id: ticket.id } }));
    const auditOnly = await client.user.create({ data: {
      id: 'synthetic-audit-only', email: 'audit-only@example.test', displayName: 'Fixture',
      roleId: existing.roleId, sbuId: existing.sbuId,
    } });
    await client.auditLog.create({ data: {
      id: 'synthetic-audit', actorId: auditOnly.id, action: 'FIXTURE', resource: 'Fixture',
    } });
    await assert.rejects(client.user.delete({ where: { id: auditOnly.id } }), /APPEND_ONLY_HISTORY/);
    assert.equal((await client.auditLog.findUniqueOrThrow({ where: { id: 'synthetic-audit' } })).actorId, auditOnly.id);
    record('DEF-005', { ticketCascade: 'blocked', ticketAndEventsPreserved: true, userSetNull: 'blocked', auditActorPreserved: true });
  } finally {
    await client.$disconnect();
  }
} catch (error) {
  if (!started && fs.existsSync(path.join(root, 'postgres.log'))) console.error(fs.readFileSync(path.join(root, 'postgres.log'), 'utf8'));
  throw error;
} finally {
  if (started) pg('pg_ctl', ['-D', cluster, '-m', 'immediate', '-w', 'stop']);
  fs.rmSync(root, { recursive: true, force: true });
}
