/**
 * Milestone 9B: managed-device agent transport under enterprise OIDC.
 * Machine agents (enrollment token or device credentials, no cookie, no Origin) reach the terminal
 * service; browser-shaped requests to the same paths keep the same-origin and CSRF checks.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startOidcApplication, oidcLogin } from './support/oidc-application.ts';
import { pinPilotClock } from './support/pilot-clock.ts';

test('OIDC mode admits cookie-less machine agent calls but keeps browser origin checks', async () => {
  const f = await startOidcApplication();
  try {
    const post = (path: string, headers: Record<string, string> = {}) =>
      fetch(f.publicUrl + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: '{}' });

    const enroll = await post('/api/terminal/devices/enroll');
    assert.equal(enroll.status, 400, 'reaches enrollment validation instead of the browser origin gate');
    assert.notEqual((await enroll.json()).error?.code, 'ORIGIN_DENIED');

    const heartbeat = await post('/api/terminal/agent/heartbeat');
    assert.equal(heartbeat.status, 401, 'unauthenticated agent is refused by device authentication');
    assert.equal((await heartbeat.json()).error?.code, 'AGENT_UNAUTHORIZED');

    const auth = await oidcLogin(f);
    const withCookie = await post('/api/terminal/devices/enroll', { cookie: auth.cookie });
    assert.equal(withCookie.status, 403, 'cookie-bearing write without Origin is still denied');
    const foreign = await post('/api/terminal/agent/heartbeat', { origin: 'https://attacker.example' });
    assert.equal(foreign.status, 403, 'foreign Origin is still denied');
    const other = await post('/api/terminal/devices/enrollment-tokens');
    assert.equal(other.status, 403, 'non-agent terminal writes keep the origin requirement');
  } finally {
    await f.close();
  }
});

// ---------------------------------------------------------------------------------------------
// Cleanup pilot adapter (repair.system.cleanup_approved_temp@1.1.0)
// ---------------------------------------------------------------------------------------------
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mock } from 'node:test';
import { createApiServer, type AppInstance } from '../apps/api/src/app.ts';
import { DeviceAgentClient, runCleanupPilot, type AgentTransport } from '../apps/worker/src/device-agent.ts';
import { cleanupPilotManifestDigest } from '../packages/shared/src/cleanup-pilot-manifest.ts';
import { getRegistryCommand, resolvePlatformExecutionArgs, validateCommandParameters } from '../packages/shared/src/index.ts';

// Integration fixture: 1.1.0 ships DISABLED in the integrated candidate (its path-based unlink is superseded by the
// 1.3.0 quarantine design). These tests exercise the autonomous engine with the entry activated in this process only,
// and the seeded CTO (SBU-CORP) is explicitly authorized as a cross-unit approver for this fixture organization.
const pilotEntry = getRegistryCommand('repair.system.cleanup_approved_temp', '1.1.0')!;
const PILOT_SHIPPED_ENABLED = pilotEntry.enabled;
pilotEntry.enabled = true;
process.env.AIIT_CROSS_UNIT_REPAIR_APPROVERS = 'user-cto-farhana';


function cacheFixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-pilot-')));
  const dir = path.join(root, 'aiit-agent-cache');
  fs.mkdirSync(dir, { mode: 0o700 });
  const write = (name: string, bytes: number) => fs.writeFileSync(path.join(dir, name), crypto.randomBytes(bytes));
  return { root, dir, write, close: () => fs.rmSync(root, { recursive: true, force: true }) };
}
const args = (mode: string, digest = 'none', maxFiles = 10, maxBytes = 1_048_576, minAge = 120, requiredFree = 0) =>
  ['aiit-agent-cache', mode, digest, String(maxFiles), String(maxBytes), String(minAge), String(requiredFree)];

test('Registry: pilot 1.1.0 is Linux-only, manifest-bound, and enforces parameter formats; process summary resolves to /bin/ps', () => {
  const pilot = getRegistryCommand('repair.system.cleanup_approved_temp', '1.1.0')!;
  assert.equal(PILOT_SHIPPED_ENABLED, false, 'shipped disabled in the integrated candidate');
  assert.equal(pilot.allowAiAutoSelection, false, 'AI selection alone can never dispatch the pilot');
  assert.equal(pilot.requiresHumanApproval, true);
  assert.deepEqual(pilot.supportedPlatforms, ['linux']);
  const ok = { tempScope: 'aiit-agent-cache', mode: 'dry_run', manifestDigest: 'none', maxFiles: 10, maxBytes: 1_048_576, minAgeSeconds: 120, requiredFreeBytes: 0 };
  assert.deepEqual(validateCommandParameters(pilot, 'linux', ok), ok);
  for (const bad of [
    { ...ok, manifestDigest: 'ABC' }, { ...ok, manifestDigest: '0'.repeat(63) }, { ...ok, tempScope: 'aiit-diag-temp' },
    { ...ok, tempScope: '../etc' }, { ...ok, maxFiles: 11 }, { ...ok, maxBytes: 2_000_000 }, { ...ok, minAgeSeconds: 5 },
    { ...ok, mode: 'delete_all' }, { ...ok, extra: 'x' },
  ]) assert.throws(() => validateCommandParameters(pilot, 'linux', bad), /Validation failed/);
  assert.throws(() => resolvePlatformExecutionArgs(pilot, 'macos', ok), /not supported on platform/);
  assert.equal(resolvePlatformExecutionArgs(pilot, 'linux', ok).executable, 'builtin:cleanup-pilot-v1');
  const ps = getRegistryCommand('diag.system.process_summary')!;
  assert.equal(ps.riskLevel, 'LOW');
  assert.deepEqual(resolvePlatformExecutionArgs(ps, 'linux', {}), { executable: '/bin/ps', args: ['-o', 'pid,user,stat,comm'], shellFamily: 'bash', requiresElevation: false });
});

test('Pilot adapter: dry run selects only expired single-link entries; execute requires the exact manifest and never leaves the directory', () => {
  const f = cacheFixture();
  try {
    for (let i = 0; i < 4; i++) f.write(`entry-00${i}.bin`, 300_000);
    f.write('notes.txt', 10);
    fs.writeFileSync(path.join(f.root, 'outside.bin'), 'keep');
    fs.symlinkSync(path.join(f.root, 'outside.bin'), path.join(f.dir, 'entry-900.bin'));
    fs.linkSync(path.join(f.dir, 'entry-003.bin'), path.join(f.root, 'hardlink.bin'));

    // Young entries are never eligible.
    const young = runCleanupPilot(args('dry_run'), f.root);
    assert.equal(young.exitCode, 4);
    assert.equal(young.report.outcome, 'NOTHING_ELIGIBLE');

    mock.timers.enable({ apis: ['Date'], now: Date.now() + 600_000 });
    try {
      const dry = runCleanupPilot(args('dry_run', 'none', 10, 700_000), f.root);
      assert.equal(dry.exitCode, 0);
      const m = dry.report.manifest as { candidates: Array<{ name: string }>; directory: { dev: number; ino: number } };
      assert.deepEqual(m.candidates.map(c => c.name), ['entry-000.bin', 'entry-001.bin'], 'byte ceiling caps the manifest, oldest first');
      const skipped = dry.report.skipped as Record<string, number>;
      assert.equal(skipped.notRegular, 1, 'symlink skipped');
      assert.equal(skipped.multiLink, 1, 'hard-linked entry skipped');
      assert.equal(skipped.otherNames, 1);
      assert.equal(dry.report.manifestDigest, cleanupPilotManifestDigest(m.directory, m.candidates as never));

      // A different digest, or a change after the dry run, removes nothing.
      const wrong = runCleanupPilot(args('execute', 'f'.repeat(64), 10, 700_000), f.root);
      assert.equal(wrong.exitCode, 5);
      assert.ok(fs.existsSync(path.join(f.dir, 'entry-000.bin')));
      fs.writeFileSync(path.join(f.dir, '.writer-lease'), '');
      const leased = runCleanupPilot(args('execute', String(dry.report.manifestDigest), 10, 700_000), f.root);
      assert.equal(leased.exitCode, 6, 'active writer lease blocks eviction');
      fs.unlinkSync(path.join(f.dir, '.writer-lease'));

      const run = runCleanupPilot(args('execute', String(dry.report.manifestDigest), 10, 700_000), f.root);
      assert.equal(run.exitCode, 0, JSON.stringify(run.report));
      assert.deepEqual(run.report.removed, ['entry-000.bin', 'entry-001.bin']);
      assert.ok(fs.existsSync(path.join(f.dir, 'entry-002.bin')));
      assert.ok(fs.existsSync(path.join(f.root, 'outside.bin')), 'symlink target untouched');
      assert.ok(fs.existsSync(path.join(f.dir, 'notes.txt')));
      assert.ok(fs.existsSync(path.join(f.root, 'hardlink.bin')));
      assert.equal(runCleanupPilot(args('execute', String(dry.report.manifestDigest), 10, 700_000), f.root).exitCode, 5, 'replaying a consumed manifest refuses');
    } finally {
      mock.timers.reset();
    }
    // Parameter contract is re-checked by the agent itself.
    assert.equal(runCleanupPilot(['aiit-diag-temp', 'dry_run', 'none', '1', '1', '120', '0'], f.root).exitCode, 2);
    assert.equal(runCleanupPilot(args('execute', 'none'), f.root).exitCode, 2);
    fs.rmSync(f.dir, { recursive: true });
    fs.symlinkSync(f.root, f.dir);
    assert.equal(runCleanupPilot(args('dry_run'), f.root).exitCode, 3, 'symlinked scope directory refused');
  } finally {
    f.close();
  }
});

// ---------------------------------------------------------------------------------------------
// Owner-approved autonomous authorization engine
// ---------------------------------------------------------------------------------------------
class InProcess implements AgentTransport {
  private readonly app: AppInstance;
  constructor(app: AppInstance) { this.app = app; }
  async request(method: string, url: string, body?: unknown, headers?: Record<string, string>) {
    const res = await this.app.inject({ method, url, body, headers });
    return { status: res.status, data: res.data };
  }
}
const login = async (app: AppInstance, email: string) => (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email } })).data.token as string;

test('Autonomous authorization: CTO-approved terms dispatch dry run then manifest-bound eviction, with budgets, separation of duties and revocation', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-auto-'));
  const f = cacheFixture();
  const env = { NODE_ENV: process.env.NODE_ENV, AUTH_MODE: process.env.AUTH_MODE, MAIL_PROVIDER: process.env.MAIL_PROVIDER };
  Object.assign(process.env, { NODE_ENV: 'test', AUTH_MODE: 'dev_oidc', MAIL_PROVIDER: 'mock' });
  const clock = pinPilotClock();
  const app = createApiServer(path.join(dir, 'db.json'));
  try {
    const it = await login(app, 'it@example.test');
    const cto = await login(app, 'cto@example.test');
    const emp = await login(app, 'employee@example.test');
    const tok = await app.inject({ method: 'POST', url: '/api/terminal/devices/enrollment-tokens', token: it,
      body: { expectedHostname: 'workstation-001', platform: 'linux', sbuId: 'sbu-tech-001', assignedUserId: 'user-emp-tawsif' } });
    const agent = await DeviceAgentClient.enroll({ apiBaseUrl: 'http://127.0.0.1:4000', enrollmentToken: tok.data.enrollmentToken,
      hostname: 'workstation-001', platform: 'linux', transport: new InProcess(app), tempRootDir: f.root });
    const deviceId = agent.getIdentity().deviceId;
    const start = new Date(Date.now() - 60_000).toISOString();
    const end = new Date(Date.now() + 3_600_000).toISOString();
    const att = { bootId: 'a'.repeat(32), initramfsSha256: 'b'.repeat(64), certFingerprint: 'c'.repeat(64) };
    const propose = (extra: Record<string, unknown> = {}) => app.inject({ method: 'POST', url: '/api/terminal/autonomous-authorizations', token: it,
      body: { deviceId, windowStartsAt: start, windowEndsAt: end, minAgeSeconds: 120, requiredFreeBytes: 0, bootAttestation: att,
        justification: 'Synthetic cache quota pilot for Milestone 9B.', ...extra } });

    for (const bad of [{ maxExecutions: 4 }, { maxBytesPerExecution: 2_000_000 }, { minAgeSeconds: 10 },
      { windowEndsAt: new Date(Date.now() + 30 * 3_600_000).toISOString() }, { bootAttestation: {} }]) {
      assert.equal((await propose(bad)).status, 400, JSON.stringify(bad));
    }
    const pastDeadline = await propose({ windowEndsAt: '2026-12-10T12:00:00.001Z' });
    assert.equal(pastDeadline.status, 400, 'the pilot deadline is a fixed safety limit');
    assert.match(JSON.stringify(pastDeadline.data), /must end by 10 December 2026, 18:00 Asia\/Dhaka/);
    assert.equal((await app.inject({ method: 'POST', url: '/api/terminal/autonomous-authorizations', token: emp, body: {} })).status, 403);
    const proposed = await propose();
    assert.equal(proposed.status, 201, JSON.stringify(proposed.data));
    const authId = proposed.data.authorization.id as string;
    const approvalId = proposed.data.approval.id as string;
    assert.equal(proposed.data.approval.requiredRole, 'CTO');
    assert.equal((await propose()).status, 400, 'one pending or active authorization per device');

    // Employee ticket; the engine refuses until the CTO approves.
    const ticket = await app.inject({ method: 'POST', url: '/api/tickets', token: emp, body: {
      serviceCategoryId: 'cat-internet-conn', title: 'Workstation cache is full', description: 'The workstation cannot save new cache files.',
      severity: 'LOW', customFormPayload: { connectionType: 'Corporate Wi-Fi', floorLocation: 'Floor 4' } } });
    const ticketId = ticket.data.ticket.id as string;
    const run = () => app.inject({ method: 'POST', url: `/api/terminal/autonomous-authorizations/${authId}/run`, token: it, body: { ticketId } });
    assert.equal((await run()).status, 403, 'pending authorization cannot run');
    assert.equal((await app.inject({ method: 'POST', url: `/api/approvals/${approvalId}/decide`, token: it,
      body: { decision: 'APPROVED', decisionNotes: 'self approval attempt' } })).status, 403, 'IT cannot decide a CTO approval');
    const decided = await app.inject({ method: 'POST', url: `/api/approvals/${approvalId}/decide`, token: cto,
      body: { decision: 'APPROVED', decisionNotes: 'Approved for the synthetic pilot window.' } });
    assert.equal(decided.status, 200, JSON.stringify(decided.data));

    // Direct HTTP dispatch of the pilot still needs a human approval; only the engine path bypasses it.
    const direct = await app.inject({ method: 'POST', url: '/api/terminal/executions', token: it, body: {
      idempotencyKey: 'direct-pilot', deviceId, commandId: 'repair.system.cleanup_approved_temp', commandVersion: '1.1.0',
      parameters: { tempScope: 'aiit-agent-cache', mode: 'execute', manifestDigest: 'f'.repeat(64), maxFiles: 10, maxBytes: 1000, minAgeSeconds: 120, requiredFreeBytes: 0 },
      executionMode: 'MODE_A_AI_AUTOMATIC', autonomousAuthorizationId: authId } });
    assert.equal(direct.status, 403, 'AI-mode HTTP dispatch is refused (allowAiAutoSelection=false); authorization id is not accepted over HTTP');

    for (let i = 0; i < 3; i++) f.write(`entry-00${i}.bin`, 200_000);
    clock.set(300_000);
    try {
      await agent.pollOnce(); // heartbeat at the advanced clock
      const started = await run();
      assert.equal(started.status, 201, JSON.stringify(started.data));
      assert.equal(started.data.job.approvalId, null);
      assert.equal(started.data.job.policyDecision, 'ALLOWED_AUTOMATIC');
      assert.equal((await run()).status, 409, 'one run in flight');
      await agent.pollOnce(); // dry run
      let auth = (await app.inject({ method: 'GET', url: '/api/terminal/autonomous-authorizations', token: it })).data.items[0];
      assert.equal(auth.usedDryRuns, 1);
      assert.equal(auth.usedExecutions, 1, 'execute reserved before dispatch');
      assert.equal(auth.reservedFiles, 3);
      await agent.pollOnce(); // execute
      auth = (await app.inject({ method: 'GET', url: '/api/terminal/autonomous-authorizations', token: it })).data.items[0];
      assert.deepEqual(auth.reservations.map((r: { mode: string; state: string }) => [r.mode, r.state]), [['dry_run', 'CONSUMED'], ['execute', 'CONSUMED']]);
      assert.deepEqual(fs.readdirSync(f.dir), []);
      const after = await app.inject({ method: 'GET', url: `/api/tickets/${ticketId}`, token: it });
      assert.equal(after.data.ticket.status, 'RESOLVED_PENDING_CONFIRMATION');

      // Nothing eligible -> engine escalates to IT and keeps the cache untouched.
      clock.set(0); // back to the start: the new entry is genuinely young
      f.write('entry-010.bin', 1000);
      const second = await run();
      assert.equal(second.status, 201, JSON.stringify(second.data));
      await agent.pollOnce();
      const escalated = await app.inject({ method: 'GET', url: `/api/tickets/${ticketId}`, token: it });
      assert.equal(escalated.data.ticket.status, 'ASSIGNED_TO_IT');
      assert.match(escalated.data.ticket.escalationReason, /no cache entries were old enough/);
      assert.ok(fs.existsSync(path.join(f.dir, 'entry-010.bin')));

      // Revocation blocks further runs immediately.
      const revoked = await app.inject({ method: 'POST', url: `/api/terminal/autonomous-authorizations/${authId}/revoke`, token: it, body: { reason: 'Pilot window closed early.' } });
      assert.equal(revoked.data.authorization.status, 'REVOKED');
      assert.equal((await run()).status, 403);
    } finally {
      clock.restore();
    }
  } finally {
    clock.restore();
    await new Promise<void>(r => app.server.close(() => r()));
    for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    f.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Autonomous failures stay safe: a stalled writer refuses eviction and escalates; emergency stop releases the reservation and escalates', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-auto-fail-'));
  const f = cacheFixture();
  const env = { NODE_ENV: process.env.NODE_ENV, AUTH_MODE: process.env.AUTH_MODE, MAIL_PROVIDER: process.env.MAIL_PROVIDER };
  Object.assign(process.env, { NODE_ENV: 'test', AUTH_MODE: 'dev_oidc', MAIL_PROVIDER: 'mock' });
  const clock = pinPilotClock();
  const app = createApiServer(path.join(dir, 'db.json'));
  try {
    const it = await login(app, 'it@example.test');
    const cto = await login(app, 'cto@example.test');
    const emp = await login(app, 'employee@example.test');
    const tok = await app.inject({ method: 'POST', url: '/api/terminal/devices/enrollment-tokens', token: it,
      body: { expectedHostname: 'workstation-001', platform: 'linux', sbuId: 'sbu-tech-001', assignedUserId: 'user-emp-tawsif' } });
    const agent = await DeviceAgentClient.enroll({ apiBaseUrl: 'http://127.0.0.1:4000', enrollmentToken: tok.data.enrollmentToken,
      hostname: 'workstation-001', platform: 'linux', transport: new InProcess(app), tempRootDir: f.root });
    const deviceId = agent.getIdentity().deviceId;
    const proposed = await app.inject({ method: 'POST', url: '/api/terminal/autonomous-authorizations', token: it, body: {
      deviceId, windowStartsAt: new Date(Date.now() - 60_000).toISOString(), windowEndsAt: new Date(Date.now() + 3_600_000).toISOString(),
      minAgeSeconds: 120, requiredFreeBytes: 0, bootAttestation: { bootId: 'a'.repeat(32), initramfsSha256: 'b'.repeat(64), certFingerprint: 'c'.repeat(64) },
      justification: 'Failure-path test for the Milestone 9B pilot.' } });
    const authId = proposed.data.authorization.id as string;
    await app.inject({ method: 'POST', url: `/api/approvals/${proposed.data.approval.id}/decide`, token: cto, body: { decision: 'APPROVED', decisionNotes: 'ok for test' } });
    const newTicket = async () => (await app.inject({ method: 'POST', url: '/api/tickets', token: emp, body: {
      serviceCategoryId: 'cat-internet-conn', title: 'Workstation cache is full', description: 'Cannot save new cache files on the workstation.',
      severity: 'LOW', customFormPayload: { connectionType: 'Corporate Wi-Fi', floorLocation: 'Floor 4' } } })).data.ticket.id as string;
    const authNow = async () => (await app.inject({ method: 'GET', url: '/api/terminal/autonomous-authorizations', token: it })).data.items[0];
    const ticketStatus = async (id: string) => (await app.inject({ method: 'GET', url: `/api/tickets/${id}`, token: it })).data.ticket;
    for (let i = 0; i < 2; i++) f.write(`entry-00${i}.bin`, 100_000);
    clock.set(300_000);
    try {
      await agent.pollOnce();
      // 1. Writer stalls between dry run and eviction: the agent refuses before mutating; AIIT escalates.
      const t1 = await newTicket();
      await agent.pollOnce(); // drain the intake diagnostic AIIT queues for new tickets
      const r1 = await app.inject({ method: 'POST', url: `/api/terminal/autonomous-authorizations/${authId}/run`, token: it, body: { ticketId: t1 } });
      assert.equal(r1.status, 201, JSON.stringify(r1.data));
      await agent.pollOnce(); // dry run -> execute reserved
      fs.writeFileSync(path.join(f.dir, '.writer-lease'), '');
      await agent.pollOnce(); // execute refused under the lease
      fs.unlinkSync(path.join(f.dir, '.writer-lease'));
      let auth = await authNow();
      assert.deepEqual(auth.reservations.map((r: { mode: string; state: string }) => [r.mode, r.state]), [['dry_run', 'CONSUMED'], ['execute', 'RELEASED']]);
      assert.equal(auth.reservedBytes, 0, 'refused-before-mutation budget returned');
      assert.match(auth.reservations[1].note, /Refused before mutation: A cache writer holds the lease/);
      const failed = await app.inject({ method: 'GET', url: `/api/tickets/${t1}`, token: it });
      assert.equal(failed.data.ticket.status, 'ASSIGNED_TO_IT');
      // The intake diagnostic may already have assigned the ticket to IT. Its
      // handoff reason is retained, while the repair failure has its own event.
      assert.ok(failed.data.events.some((event: { eventType: string; metadata?: { jobId?: string } }) =>
        event.eventType === 'TERMINAL_EXECUTION_FAILED' && event.metadata?.jobId === auth.reservations[1].jobId));
      assert.equal(fs.readdirSync(f.dir).length, 2, 'nothing removed');

      // 2. Emergency stop after the dry run cancels the queued eviction, releases its reservation, escalates.
      const t2 = await newTicket();
      await agent.pollOnce();
      assert.equal((await app.inject({ method: 'POST', url: `/api/terminal/autonomous-authorizations/${authId}/run`, token: it, body: { ticketId: t2 } })).status, 201);
      await agent.pollOnce();
      const stop = await app.inject({ method: 'POST', url: '/api/terminal/emergency-stop', token: it, body: { active: true, reason: 'Operator halt during pilot', deviceId } });
      assert.equal(stop.status, 200);
      auth = await authNow();
      const last = auth.reservations.at(-1);
      assert.equal(last.mode, 'execute');
      assert.equal(last.state, 'RELEASED');
      assert.equal(auth.reservedBytes, 0);
      assert.equal((await ticketStatus(t2)).status, 'ASSIGNED_TO_IT');
      assert.equal(fs.readdirSync(f.dir).length, 2);
    } finally {
      clock.restore();
    }
  } finally {
    clock.restore();
    await new Promise<void>(r => app.server.close(() => r()));
    for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    f.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
