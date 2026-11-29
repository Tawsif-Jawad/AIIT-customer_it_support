/**
 * TC-3R.1 PostgreSQL notification acceptance and durable session recovery.
 * Mocked Gemini decisions, genuine native execution on this host, disposable PostgreSQL, mock mail worker.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { AppInstance } from '../apps/api/src/app.ts';
import type { RequestStore } from '../apps/api/src/store.ts';
import { connectPostgres, createPostgresApiServer } from '../apps/api/src/postgres-runtime.ts';
import { NotificationWorker } from '../apps/worker/src/notification-worker.ts';
import { DeviceAgentClient, detectHostPlatform, type AgentTransport } from '../apps/worker/src/device-agent.ts';
import { DevelopmentEmailTransport } from '../packages/connectors/src/index.ts';
import { importJsonSnapshot } from '../scripts/json-import.ts';
import {
  createGeminiDecisionProvider, decisionFixture, mockGeminiFetcher, type DecisionRequest, type MockReply,
} from '../apps/api/src/troubleshooting-provider.ts';
import { disposablePostgres, postgresBinaries, runtimeFixture } from './support/disposable-postgres.ts';

const skipDatabase = process.env.DB_REQUIRED !== 'true' && !postgresBinaries()
  ? 'PostgreSQL initdb unavailable; use DB_REQUIRED=true to require this gate' : false;
const model = 'gemini-3.5-flash-lite';
type App = AppInstance<RequestStore>;

class InProcess implements AgentTransport {
  private readonly app: App;
  constructor(app: App) { this.app = app; }
  async request(method: string, url: string, body?: unknown, headers?: Record<string, string>) {
    const res = await this.app.inject({ method, url, body, headers });
    return { status: res.status, data: res.data };
  }
}

const diagnose = (runbookRef: string, parameters: { name: string; value: string }[] = []): MockReply => ({ decision: decisionFixture('INTAKE', {
  action: 'RUN_DIAGNOSTIC', runbookRef, parameters, escalationReason: null }) });
const repair = (): MockReply => ({ decision: decisionFixture('INTERPRET', {
  action: 'PROPOSE_REPAIR', runbookRef: 'repair.system.cleanup_approved_temp@1.0.0', parameters: [{ name: 'tempScope', value: 'aiit-agent-cache' }],
  verificationRequired: true, escalationReason: null, employeeExplanation: 'AIIT can clear the AIIT cache after IT approval.',
  interpretation: { outcome: 'FAULT_CONFIRMED', evidenceSummary: 'Storage pressure; approved cache cleanup target.' } }) });
const escalate = (): MockReply => ({ decision: decisionFixture('INTERPRET', {
  interpretation: { outcome: 'INCONCLUSIVE', evidenceSummary: 'Evidence does not justify a repair.' } }) });

let refusedPort = 0;
function script(request: DecisionRequest): MockReply {
  const title = request.ticket.title;
  if (request.stage === 'INTAKE') {
    if (/refused/i.test(title)) return diagnose('diag.network.approved_destination_check@1.0.0', [{ name: 'port', value: String(refusedPort) }]);
    if (/disk/i.test(title)) return diagnose('diag.system.disk_storage@1.0.0');
    return diagnose('diag.network.dns_resolution@1.0.0');
  }
  return /disk/i.test(title) && request.history.length === 1 ? repair() : escalate();
}

test('TC-3R.1 PostgreSQL notification acceptance, competing approvals and durable recovery', { timeout: 180000, skip: skipDatabase }, async t => {
  Object.assign(process.env, { NODE_ENV: 'test', AUTH_MODE: 'dev_oidc', MAIL_PROVIDER: 'mock' });
  const cluster = await disposablePostgres();
  const client = await connectPostgres({ NODE_ENV: 'test', AUTH_MODE: 'dev_oidc', MAIL_PROVIDER: 'mock', STORAGE_MODE: 'postgres', DATABASE_URL: cluster.url });
  t.after(async () => { await client.$disconnect(); cluster.close(); });
  await importJsonSnapshot(client, runtimeFixture());
  const probe = net.createServer();
  await new Promise<void>(resolve => probe.listen(0, '127.0.0.1', resolve));
  refusedPort = (probe.address() as net.AddressInfo).port;
  await new Promise<void>(resolve => probe.close(() => resolve()));

  const provider = createGeminiDecisionProvider({ mode: 'MOCKED_GEMINI', model, apiKey: 'fixture', maxRequests: 100, fictionalFixtures: true,
    fetcher: mockGeminiFetcher(model, script) });
  const app = await createPostgresApiServer(client, undefined, undefined, undefined, false, provider) as App;
  const login = async (email: string) => (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email } })).data.token as string;
  const employee = await login('employee@example.test');
  const it = await login('it@example.test');
  const employeeUser = await client.user.findFirstOrThrow({ where: { email: 'employee@example.test' } });

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-tc3r1-pg-'));
  const cache = path.join(tempRoot, 'aiit-agent-cache');
  const resetCache = () => { fs.rmSync(cache, { recursive: true, force: true }); fs.mkdirSync(cache, { recursive: true }); fs.writeFileSync(path.join(cache, 'disposable.tmp'), 'fixture'); };
  resetCache();
  const enrollment = await app.inject({ method: 'POST', url: '/api/terminal/devices/enrollment-tokens', token: it,
    body: { expectedHostname: 'tc3r1-pg-mac.local', platform: detectHostPlatform(), sbuId: employeeUser.sbuId, assignedUserId: employeeUser.id } });
  assert.equal(enrollment.status, 201);
  const agent = await DeviceAgentClient.enroll({ apiBaseUrl: 'http://127.0.0.1:4000', enrollmentToken: enrollment.data.enrollmentToken,
    hostname: 'tc3r1-pg-mac.local', platform: detectHostPlatform(), transport: new InProcess(app), tempRootDir: tempRoot });

  const create = async (title: string, description: string) => {
    const res = await app.inject({ method: 'POST', url: '/api/tickets', token: employee, body: {
      serviceCategoryId: 'cat-internet-conn', title, description, severity: 'LOW', customFormPayload: { connectionType: 'Corporate Wi-Fi', floorLocation: 'Fixture' } } });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    return res.data.ticket.id as string;
  };
  const sessionOf = async (ticketId: string) => (await app.inject({ method: 'GET', url: `/api/terminal/ai/sessions/${ticketId}`, token: it })).data.session;
  const drainAgent = async () => { for (let i = 0; i < 6; i++) if (!(await agent.pollOnce()).executedJobId) return; };
  const approvalFor = async (ticketId: string) => client.approval.findFirstOrThrow({ where: { ticketId, actionType: 'TERMINAL_EXEC:repair.system.cleanup_approved_temp' } });
  const decide = (approval: { id: string; actionParams: unknown; version?: number }, decision: string, expectedVersion: number | null) =>
    app.inject({ method: 'POST', url: `/api/approvals/${approval.id}/decide`, token: it,
      body: { decision, decisionNotes: 'TC-3R.1 disposable fixture decision', actionParams: approval.actionParams, ...(expectedVersion === null ? {} : { expectedVersion }) } });

  // DNS diagnostic -> IT escalation -> CTO escalation.
  const dns = await create('Websites fail to load by name', 'DNS lookups fail on my laptop.');
  await drainAgent();
  assert.equal((await sessionOf(dns)).state, 'ESCALATED');
  const cto = await app.inject({ method: 'POST', url: `/api/tickets/${dns}/escalate-cto`, token: it, body: { reason: 'Unresolved fixture DNS issue after diagnostics' } });
  assert.equal(cto.status, 200);

  // Refused connection -> diagnostic failed.
  const refused = await create('Local service connection refused', 'The approved local service refuses connections.');
  await drainAgent();
  assert.equal((await sessionOf(refused)).state, 'ESCALATED');

  // Approved cleanup with competing approvals -> repair -> independent verification -> employee confirmation.
  const approved = await create('Low disk warning after import', 'Scratch storage warning after the import rehearsal.');
  await drainAgent();
  assert.equal((await sessionOf(approved)).state, 'APPROVAL_REQUIRED');
  assert.ok(fs.existsSync(path.join(cache, 'disposable.tmp')));
  const pending = await approvalFor(approved);
  const competing = await Promise.all([decide(pending as never, 'APPROVED', null), decide(pending as never, 'APPROVED', null)]);
  assert.deepEqual(competing.map(row => row.status).sort(), [200, 409], 'exactly one competing approval wins');
  await drainAgent();
  assert.ok(!fs.existsSync(path.join(cache, 'disposable.tmp')), 'fixture removed after approval');
  assert.equal((await sessionOf(approved)).state, 'EMPLOYEE_CONFIRMATION_PENDING');
  const confirm = await app.inject({ method: 'POST', url: `/api/tickets/${approved}/transition`, token: employee, body: { status: 'CLOSED', notes: 'Fixed' } });
  assert.equal(confirm.status, 200);
  assert.equal((await sessionOf(approved)).state, 'RESOLVED');

  // Rejected approval.
  resetCache();
  const rejected = await create('Disk warning again after import', 'Scratch storage warning after another rehearsal.');
  await drainAgent();
  const rejection = await approvalFor(rejected);
  assert.equal((await decide(rejection as never, 'REJECTED', null)).status, 200);
  assert.equal((await sessionOf(rejected)).failureReason, 'APPROVAL_REJECTED');
  assert.ok(fs.existsSync(path.join(cache, 'disposable.tmp')), 'rejected repair never ran');

  // Repair failure: the approved cache path is a symlink to a private file.
  fs.rmSync(cache, { recursive: true, force: true });
  const privateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-tc3r1-private-'));
  fs.writeFileSync(path.join(privateDir, 'keep.txt'), 'private');
  fs.symlinkSync(privateDir, cache);
  const failing = await create('Disk warning with odd cache folder', 'Scratch storage warning, cache folder looks unusual.');
  await drainAgent();
  assert.equal((await decide(await approvalFor(failing) as never, 'APPROVED', null)).status, 200);
  await drainAgent();
  assert.ok(fs.existsSync(path.join(privateDir, 'keep.txt')), 'private file survives');
  const failedSession = await sessionOf(failing);
  assert.equal(failedSession.state, 'ESCALATED');
  assert.match(failedSession.failureReason, /^REPAIR_FAILED/);

  // Deliver every intent through the mock mail worker.
  const mock = new DevelopmentEmailTransport({ mode: 'mock', smtpHost: 'localhost', smtpPort: 1025, fromAddress: 'fixture@example.test' });
  const worker = new NotificationWorker(client, mock);
  for (let i = 0; i < 400 && await worker.runOnce(); i++) { /* drain */ }
  const tickets = [dns, refused, approved, rejected, failing];
  const notices = await client.notification.findMany({ where: { ticketId: { in: tickets } }, orderBy: { createdAt: 'asc' } });
  assert.ok(notices.length > 0);
  assert.deepEqual([...new Set(notices.map(row => row.status))], ['SENT'], 'all intents delivered through the mock mail worker');
  const has = (ticketId: string, pattern: RegExp, email: string) => {
    const rows = notices.filter(row => row.ticketId === ticketId && pattern.test(row.subject) && row.recipientEmail === email);
    assert.equal(rows.length, 1, `${pattern} to ${email} on ${ticketId}: ${rows.length}`);
    return rows[0];
  };
  const intents = {
    deviceCheckQueued: has(dns, /Device check queued/, 'employee@example.test'),
    diagnosticCompleted: has(dns, /Diagnostic \/ Repair Update Ready/, 'employee@example.test'),
    itEscalationRequester: has(dns, /IT Support will help you/, 'employee@example.test'),
    itEscalationAssignee: has(dns, /Request assigned to IT Support/, 'it@example.test'),
    ctoEscalation: has(dns, /Sent to the CTO for review/, 'cto@example.test'),
    diagnosticFailed: has(refused, /IT Support is reviewing your device check/, 'employee@example.test'),
    approvalRequest: has(approved, /Approval needed/, 'it@example.test'),
    approvalGranted: has(approved, /has been approved/, 'employee@example.test'),
    employeeConfirmationRequest: has(approved, /please confirm/, 'employee@example.test'),
    employeeConfirmed: has(approved, /support request is complete/, 'employee@example.test'),
    approvalRejected: has(rejected, /was not approved/, 'employee@example.test'),
    repairFailed: notices.filter(row => row.ticketId === failing && /IT Support is reviewing your device check/.test(row.subject)).length === 1,
  };
  assert.equal(notices.filter(row => row.ticketId === approved && /Diagnostic \/ Repair Update Ready/.test(row.subject)).length, 3, 'diagnostic, repair and verification completed once each');
  assert.equal(intents.repairFailed, true);
  const keys = notices.map(row => `${row.ticketId}|${row.recipientEmail}|${row.subject}`);
  const allowedRepeats = new Set(keys.filter(key => /Diagnostic \/ Repair Update Ready/.test(key)));
  assert.deepEqual(keys.filter((key, index) => keys.indexOf(key) !== index && !allowedRepeats.has(key)), [], 'no duplicate intents');
  const audits = await client.auditLog.findMany({ where: { OR: [{ resourceId: { in: tickets } }, { action: { startsWith: 'APPROVAL_' } }] } });
  for (const action of ['APPROVAL_APPROVED', 'APPROVAL_REJECTED', 'TICKET_ESCALATED_TO_CTO', 'AI_TROUBLESHOOT_ESCALATED', 'TICKET_STATUS_TRANSITION']) {
    assert.ok(audits.some(row => row.action === action), `audit ${action}`);
  }
  assert.equal(audits.filter(row => row.action === 'APPROVAL_APPROVED' && (row.details as { ticketId?: string }).ticketId === approved).length, 1, 'one audit for the winning approval');
  t.diagnostic('TC3R1_PG_NOTIFICATIONS ' + JSON.stringify({ delivered: notices.length, intents: Object.keys(intents) }));

  // Durable recovery: the server stops while a provider request is outstanding.
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const slow = createGeminiDecisionProvider({ mode: 'MOCKED_GEMINI', model, apiKey: 'fixture', maxRequests: 5, deadlineMs: 20000,
    fetcher: (async (url: string, init: RequestInit) => { await gate; return mockGeminiFetcher(model, script)(url, init); }) as unknown as typeof fetch });
  const crashing = await createPostgresApiServer(client, undefined, undefined, undefined, false, slow) as App;
  const crashToken = (await crashing.inject({ method: 'POST', url: '/api/auth/login', body: { email: 'employee@example.test' } })).data.token;
  const inFlight = crashing.inject({ method: 'POST', url: '/api/tickets', token: crashToken, body: {
    serviceCategoryId: 'cat-internet-conn', title: 'Websites fail after restart', description: 'DNS lookups fail.', severity: 'LOW',
    customFormPayload: { connectionType: 'Corporate Wi-Fi', floorLocation: 'Fixture' } } });
  let pendingTicket: { ticketId: string } | null = null;
  for (let i = 0; i < 50 && !pendingTicket; i++) {
    await new Promise(resolve => setTimeout(resolve, 50));
    pendingTicket = await client.ticketEvent.findFirst({ where: { eventType: 'AI_TROUBLESHOOT_PLANNING', ticket: { title: 'Websites fail after restart' } }, select: { ticketId: true } });
  }
  assert.ok(pendingTicket, 'intent committed before the provider call');
  let restartedCalls = 0;
  const restarted = await createPostgresApiServer(client, undefined, undefined, undefined, false, createGeminiDecisionProvider({
    mode: 'MOCKED_GEMINI', model, apiKey: 'fixture', maxRequests: 5, fetcher: mockGeminiFetcher(model, request => { restartedCalls += 1; return script(request); }) })) as App;
  const itRestart = (await restarted.inject({ method: 'POST', url: '/api/auth/login', body: { email: 'it@example.test' } })).data.token;
  const recovered = (await restarted.inject({ method: 'GET', url: `/api/terminal/ai/sessions/${pendingTicket.ticketId}`, token: itRestart })).data.session;
  assert.equal(recovered.state, 'REVIEW_REQUIRED');
  assert.equal(recovered.failureReason, 'MODEL_RESULT_LOST');
  release();
  await inFlight;
  const after = (await restarted.inject({ method: 'GET', url: `/api/terminal/ai/sessions/${pendingTicket.ticketId}`, token: itRestart })).data.session;
  assert.equal(after.state, 'REVIEW_REQUIRED', 'the late result from the stopped instance is not applied');
  assert.equal(await client.terminalExecutionJob.count({ where: { ticketId: pendingTicket.ticketId } }), 0);
  assert.equal(restartedCalls, 0, 'recovery never repeats the provider request');
});
