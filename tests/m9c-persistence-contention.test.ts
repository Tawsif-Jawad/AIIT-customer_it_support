/**
 * Milestone 9C: PostgreSQL serialization contention between agent heartbeats and autonomous repair.
 *
 * Milestone 9B observed one PERSISTENCE_FAILURE (409) when an autonomous run started while the device
 * agent was heartbeating. Every API request runs in one Serializable transaction, so a heartbeat that
 * updates the ManagedDevice row can abort a concurrent request that read it. These tests drive that
 * overlap on disposable PostgreSQL and check that bounded retry hides it without duplicating jobs,
 * approvals, reservations or executions.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { AppInstance } from '../apps/api/src/app.ts';
import { connectPostgres, createPostgresApiServer } from '../apps/api/src/postgres-runtime.ts';
import { getRegistryCommand } from '../packages/shared/src/index.ts';
import { DeviceAgentClient, type AgentTransport } from '../apps/worker/src/device-agent.ts';
import { PostgresRequestStore } from '../apps/api/src/postgres-store.ts';
import { importJsonSnapshot } from '../scripts/json-import.ts';
import { disposablePostgres, postgresBinaries, runtimeFixture } from './support/disposable-postgres.ts';
import { pinPilotClock } from './support/pilot-clock.ts';

// Integration fixture: 1.1.0 ships DISABLED in the integrated candidate (its path-based unlink is superseded by the
// 1.3.0 quarantine design). These tests exercise the autonomous engine with the entry activated in this process only,
// and the seeded CTO (SBU-CORP) is explicitly authorized as a cross-unit approver for this fixture organization.
const pilotEntry = getRegistryCommand('repair.system.cleanup_approved_temp', '1.1.0')!;
pilotEntry.enabled = true;
process.env.AIIT_CROSS_UNIT_REPAIR_APPROVERS = 'user-cto-farhana';


class InProcess implements AgentTransport {
  private readonly app: AppInstance<any>;
  constructor(app: AppInstance<any>) { this.app = app; }
  async request(method: string, url: string, body?: unknown, headers?: Record<string, string>) {
    const res = await this.app.inject({ method, url, body, headers });
    return { status: res.status, data: res.data };
  }
}
const login = async (app: AppInstance<any>, email: string) =>
  (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email } })).data.token as string;

const skip = process.env.DB_REQUIRED !== 'true' && !postgresBinaries() ? 'Disposable PostgreSQL unavailable' : false;

test('PostgreSQL: autonomous runs overlapping agent heartbeats commit exactly once, with no persistence 409', { timeout: 180_000, skip }, async t => {
  const cluster = await disposablePostgres('/tmp');
  t.after(() => cluster.close());
  const env = { NODE_ENV: 'test', STORAGE_MODE: 'postgres', DATABASE_URL: cluster.url, MAIL_PROVIDER: 'mock', AUTH_MODE: 'dev_oidc' };
  const prevEnv = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  Object.assign(process.env, env);
  t.after(() => { for (const [k, v] of Object.entries(prevEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });

  const client = await connectPostgres(env);
  t.after(() => client.$disconnect());
  await importJsonSnapshot(client, runtimeFixture());
  // Count attempts PostgreSQL aborted with a serialization failure, to prove the overlap is real.
  let serializationAborts = 0;
  const original = PostgresRequestStore.prototype.transaction;
  PostgresRequestStore.prototype.transaction = async function (this: PostgresRequestStore, ...args: Parameters<typeof original>) {
    try { return await original.apply(this, args); }
    catch (error) { if (/PERSISTENCE_CONFLICT_RETRYABLE/.test(String(error))) serializationAborts++; throw error; }
  };
  t.after(() => { PostgresRequestStore.prototype.transaction = original; });
  const app = await createPostgresApiServer(client);
  t.after(() => new Promise<void>(r => app.server.close(() => r())));

  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-m9c-')));
  const cache = path.join(root, 'aiit-agent-cache');
  fs.mkdirSync(cache, { mode: 0o700 });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const clock = pinPilotClock();
  t.after(() => clock.restore());
  const it = await login(app, 'it@example.test');
  const cto = await login(app, 'cto@example.test');
  const emp = await login(app, 'employee@example.test');
  const tok = await app.inject({ method: 'POST', url: '/api/terminal/devices/enrollment-tokens', token: it,
    body: { expectedHostname: 'workstation-001', platform: 'linux', sbuId: 'sbu-tech-001', assignedUserId: 'user-emp-tawsif' } });
  assert.equal(tok.status, 201, JSON.stringify(tok.data));
  const agent = await DeviceAgentClient.enroll({ apiBaseUrl: 'http://127.0.0.1:4000', enrollmentToken: tok.data.enrollmentToken,
    hostname: 'workstation-001', platform: 'linux', transport: new InProcess(app), tempRootDir: root });
  const deviceId = agent.getIdentity().deviceId;
  const agentHeaders = {
    'x-agent-device-id': deviceId,
    'x-agent-credential-id': agent.getIdentity().credentialId,
    'x-agent-secret': (agent as any).credentials.credentialSecret as string,
  };

  const proposed = await app.inject({ method: 'POST', url: '/api/terminal/autonomous-authorizations', token: it, body: {
    deviceId, windowStartsAt: new Date(Date.now() - 60_000).toISOString(), windowEndsAt: new Date(Date.now() + 3_600_000).toISOString(),
    minAgeSeconds: 120, requiredFreeBytes: 0, bootAttestation: { bootId: 'a'.repeat(32), initramfsSha256: 'b'.repeat(64), certFingerprint: 'c'.repeat(64) },
    justification: 'Milestone 9C contention regression on disposable PostgreSQL.' } });
  assert.equal(proposed.status, 201, JSON.stringify(proposed.data));
  const authId = proposed.data.authorization.id as string;
  const decided = await app.inject({ method: 'POST', url: `/api/approvals/${proposed.data.approval.id}/decide`, token: cto,
    body: { decision: 'APPROVED', decisionNotes: 'Approved for the disposable contention test.' } });
  assert.equal(decided.status, 200, JSON.stringify(decided.data));

  const persistenceFailures: { route: string; status: number }[] = [];
  const note = (route: string, res: { status: number; data: any }) => {
    if (res.data?.error?.code === 'PERSISTENCE_FAILURE') persistenceFailures.push({ route, status: res.status });
    return res;
  };
  const heartbeat = async () => note('heartbeat', await app.inject({ method: 'POST', url: '/api/terminal/agent/heartbeat', headers: agentHeaders,
    body: { osVersion: 'Alpine 3.23', capabilities: { builtins: ['cleanup-pilot-v1'] } } }));

  clock.set(300_000);
  await agent.pollOnce();

  const started: string[] = [];
  for (let round = 0; round < 3; round++) {
    for (let i = 0; i < 2; i++) fs.writeFileSync(path.join(cache, `entry-${round}${i}0.bin`), crypto.randomBytes(50_000));
    const ticket = await app.inject({ method: 'POST', url: '/api/tickets', token: emp, body: {
      serviceCategoryId: 'cat-internet-conn', title: 'Workstation cache is full', description: 'The workstation cannot save new cache files.',
      severity: 'LOW', customFormPayload: { connectionType: 'Corporate Wi-Fi', floorLocation: 'Floor 4' } } });
    assert.equal(ticket.status, 201, JSON.stringify(ticket.data));
    await agent.pollOnce(); // drain the intake diagnostic AIIT queues for new tickets

    const runPromise = app.inject({ method: 'POST', url: `/api/terminal/autonomous-authorizations/${authId}/run`, token: it,
      body: { ticketId: ticket.data.ticket.id } });
    const results = await Promise.all([runPromise, ...Array.from({ length: 8 }, heartbeat)]);
    const run = note('run', results[0]);
    assert.equal(run.status, 201, `round ${round}: ${JSON.stringify(run.data)}`);
    started.push(run.data.job.id);
    await Promise.all([agent.pollOnce(), heartbeat(), heartbeat()]); // dry run while heartbeats overlap
    await Promise.all([agent.pollOnce(), heartbeat(), heartbeat()]); // bound eviction
  }

  assert.deepEqual(persistenceFailures, [], 'bounded retry absorbs serialization contention');
  t.diagnostic(`M9C_CONTENTION ${JSON.stringify({ serializationAborts, persistenceFailures: persistenceFailures.length })}`);
  assert.ok(serializationAborts > 0, 'the test must actually provoke serialization aborts');
  assert.deepEqual(fs.readdirSync(cache), [], 'each round evicted exactly its expired entries');

  const auth = await client.terminalAutonomousAuthorization.findUniqueOrThrow({ where: { id: authId } });
  assert.equal(auth.usedExecutions, 3);
  assert.equal(auth.usedDryRuns, 3);
  const reservations = auth.reservations as { mode: string; state: string; jobId: string }[];
  assert.deepEqual(reservations.map(r => [r.mode, r.state]), Array.from({ length: 3 }, () => [['dry_run', 'CONSUMED'], ['execute', 'CONSUMED']]).flat());
  assert.equal(new Set(reservations.map(r => r.jobId)).size, reservations.length, 'one reservation per job');

  const pilotJobs = await client.terminalExecutionJob.findMany({ where: { commandId: 'repair.system.cleanup_approved_temp' }, orderBy: { createdAt: 'asc' } });
  assert.equal(pilotJobs.length, 6, 'one dry run and one eviction per round, no duplicates');
  assert.ok(pilotJobs.every(j => j.status === 'SUCCEEDED'), JSON.stringify(pilotJobs.map(j => j.status)));
  assert.ok(pilotJobs.every(j => j.approvalId === null && j.executionMode === 'MODE_A_AI_AUTOMATIC'));
  // Date is frozen by mock.timers, so every job shares one createdAt and ORDER BY createdAt cannot rank them.
  // Compare as sets: exactly the three dry runs this test started, each once.
  assert.deepEqual(pilotJobs.filter(j => (j.parameters as { mode: string }).mode === 'dry_run').map(j => j.id).sort(), [...started].sort());
  assert.equal(await client.terminalAutonomousAuthorization.count(), 1);
  assert.equal(await client.approval.count({ where: { id: proposed.data.approval.id } }), 1);
  const startAudits = await client.auditLog.count({ where: { action: 'AUTONOMOUS_REPAIR_STARTED' } });
  assert.equal(startAudits, 3, 'one start audit per committed run');
});

test('PostgreSQL: retry is bounded, terminal-only, serialization-only, and leaves no trace of aborted attempts', { timeout: 180_000, skip }, async t => {
  const { Prisma } = await import('@prisma/client');
  const { PERSISTENCE_RETRY_ATTEMPTS } = await import('../apps/api/src/app.ts');
  const cluster = await disposablePostgres('/tmp');
  t.after(() => cluster.close());
  const env = { NODE_ENV: 'test', STORAGE_MODE: 'postgres', DATABASE_URL: cluster.url, MAIL_PROVIDER: 'mock', AUTH_MODE: 'dev_oidc' };
  const prevEnv = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  Object.assign(process.env, env);
  t.after(() => { for (const [k, v] of Object.entries(prevEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  const client = await connectPostgres(env);
  t.after(() => client.$disconnect());
  await importJsonSnapshot(client, runtimeFixture());

  // Fault injection: run the real route, then abort its transaction with a Prisma error, as
  // PostgreSQL would on a serialization failure at commit. Everything the route wrote rolls back.
  let fault: { path: string; remaining: number; code: 'P2034' | 'P2002' } | null = null;
  const attempts = new Map<string, number>();
  const original = PostgresRequestStore.prototype.transaction;
  PostgresRequestStore.prototype.transaction = async function (this: PostgresRequestStore, operation, scope) {
    const key = scope ? `${scope.method} ${scope.pathname}` : '?';
    if (scope && scope.method !== 'GET') attempts.set(key, (attempts.get(key) ?? 0) + 1);
    return original.call(this, async () => {
      const keep = await operation();
      if (fault && scope?.pathname === fault.path && fault.remaining > 0) {
        fault.remaining--;
        throw new Prisma.PrismaClientKnownRequestError('injected', { code: fault.code, clientVersion: Prisma.prismaVersion.client });
      }
      return keep;
    }, scope);
  };
  t.after(() => { PostgresRequestStore.prototype.transaction = original; });
  const app = await createPostgresApiServer(client);
  t.after(() => new Promise<void>(r => app.server.close(() => r())));

  const it = await login(app, 'it@example.test');
  const emp = await login(app, 'employee@example.test');
  const tok = await app.inject({ method: 'POST', url: '/api/terminal/devices/enrollment-tokens', token: it,
    body: { expectedHostname: 'workstation-002', platform: process.platform === 'darwin' ? 'macos' : 'linux', sbuId: 'sbu-tech-001', assignedUserId: 'user-emp-tawsif' } });
  const agent = await DeviceAgentClient.enroll({ apiBaseUrl: 'http://127.0.0.1:4000', enrollmentToken: tok.data.enrollmentToken,
    hostname: 'workstation-002', transport: new InProcess(app) });
  const deviceId = agent.getIdentity().deviceId;
  const agentHeaders = {
    'x-agent-device-id': deviceId,
    'x-agent-credential-id': agent.getIdentity().credentialId,
    'x-agent-secret': (agent as any).credentials.credentialSecret as string,
  };
  const execute = (idempotencyKey: string) => app.inject({ method: 'POST', url: '/api/terminal/executions', token: it,
    body: { idempotencyKey, deviceId, commandId: 'diag.system.hostname_uptime', executionMode: 'MODE_B_IT_CONTROLLED' } });
  const arm = (path: string, remaining: number, code: 'P2034' | 'P2002' = 'P2034') => { fault = { path, remaining, code }; attempts.clear(); };

  // 1. Two aborted attempts, then success: one job, one audit, live output only from the committed attempt.
  arm('/api/terminal/executions', PERSISTENCE_RETRY_ATTEMPTS - 1);
  const ok = await execute('m9c-retry-ok');
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  assert.equal(attempts.get('POST /api/terminal/executions'), PERSISTENCE_RETRY_ATTEMPTS);
  assert.equal(await client.terminalExecutionJob.count({ where: { idempotencyKey: 'm9c-retry-ok' } }), 1);
  const jobId = ok.data.job.id as string;
  assert.equal(await client.auditLog.count({ where: { action: 'TERMINAL_EXECUTION_CREATED', resourceId: jobId } }), 1);
  assert.equal(await client.auditLog.count({ where: { action: 'TERMINAL_EXECUTION_CREATED' } }), 1, 'aborted attempts left no audit rows');
  const chunks = app.terminalService.getBufferedChunks(jobId);
  assert.equal(chunks.filter(c => /created for/.test(c.data)).length, 1, 'aborted attempts published no live output');
  assert.equal(chunks[0].sequence, 1);

  // 2. Persistent contention: exactly PERSISTENCE_RETRY_ATTEMPTS attempts, then 409 with nothing written.
  arm('/api/terminal/executions', 99);
  const exhausted = await execute('m9c-retry-exhausted');
  assert.equal(exhausted.status, 409);
  assert.equal(exhausted.data.error.code, 'PERSISTENCE_FAILURE');
  assert.equal(attempts.get('POST /api/terminal/executions'), PERSISTENCE_RETRY_ATTEMPTS);
  assert.equal(await client.terminalExecutionJob.count({ where: { idempotencyKey: 'm9c-retry-exhausted' } }), 0);

  // 3. Unique violations are never replayed.
  arm('/api/terminal/executions', 1, 'P2002');
  const unique = await execute('m9c-retry-unique');
  assert.equal(unique.status, 409);
  assert.equal(attempts.get('POST /api/terminal/executions'), 1);
  assert.equal(await client.terminalExecutionJob.count({ where: { idempotencyKey: 'm9c-retry-unique' } }), 0);

  // 4. Non-terminal routes keep the existing single-attempt contract.
  arm('/api/tickets', 1);
  const before = await client.ticket.count();
  const ticket = await app.inject({ method: 'POST', url: '/api/tickets', token: emp, body: {
    serviceCategoryId: 'cat-internet-conn', title: 'Retry scope check', description: 'Ticket creation must not be replayed by the server.',
    severity: 'LOW', customFormPayload: { connectionType: 'Corporate Wi-Fi', floorLocation: 'Floor 4' } } });
  assert.equal(ticket.status, 409);
  assert.equal(attempts.get('POST /api/tickets'), 1);
  assert.equal(await client.ticket.count(), before);

  // 5. Agent claim aborted after signing an envelope: the agent only ever sees the committed envelope,
  //    the job records one attempt, and that envelope verifies and executes exactly once.
  fault = null;
  arm('/api/terminal/agent/claim', 1);
  const claim = await app.inject({ method: 'POST', url: '/api/terminal/agent/claim', headers: agentHeaders, body: {} });
  assert.equal(claim.status, 200, JSON.stringify(claim.data));
  assert.equal(attempts.get('POST /api/terminal/agent/claim'), 2);
  assert.equal(claim.data.envelope.jobId, jobId, 'the queued job from step 1 is the one dispatched');
  const claimed = await client.terminalExecutionJob.findUniqueOrThrow({ where: { id: jobId } });
  assert.equal((claimed.attempts as unknown[]).length, 1, 'aborted claim left no dispatch attempt');
  fault = null;
  const outcome = await agent.executeSignedEnvelope(claim.data.envelope);
  assert.equal(outcome.executedJobId, claimed.id);
  const done = await client.terminalExecutionJob.findUniqueOrThrow({ where: { id: claimed.id } });
  assert.equal(done.status, 'SUCCEEDED');
  const replay = await app.inject({ method: 'POST', url: '/api/terminal/agent/claim', headers: agentHeaders, body: {} });
  assert.ok(!replay.data?.envelope || replay.data.envelope.jobId !== claimed.id, 'a settled job is never re-dispatched');
});
