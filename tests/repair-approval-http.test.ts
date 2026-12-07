import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { createApiServer, type AppInstance } from '../apps/api/src/app.ts';
import { DeviceAgentClient, type AgentTransport } from '../apps/worker/src/device-agent.ts';
import { getRegistryCommand } from '../packages/shared/src/index.ts';

// HTTP-level separation-of-duties tests with disposable seeded principals. These are automated fixture
// decisions, never genuine independent human approval.

class InProcess implements AgentTransport {
  private readonly app: AppInstance;
  constructor(app: AppInstance) { this.app = app; }
  async request(method: string, url: string, body?: unknown, headers?: Record<string, string>) {
    const res = await this.app.inject({ method, url, body, headers });
    return { status: res.status, data: res.data };
  }
}

async function setup(t: TestContext, sbuId: string, platform: 'linux' | 'macos' = 'macos') {
  for (const key of ['AIIT_CROSS_UNIT_REPAIR_APPROVERS', 'AIIT_HIGH_SEVERITY_REPAIR_ALLOWLIST']) {
    const prior = process.env[key];
    delete process.env[key];
    t.after(() => { if (prior === undefined) delete process.env[key]; else process.env[key] = prior; });
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-sod-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'tmp');
  fs.mkdirSync(path.join(root, 'aiit-agent-cache'), { recursive: true, mode: 0o700 });
  const app = createApiServer(path.join(dir, 'db.json'));
  const login = async (email: string) => (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email } })).data.token as string;
  const it = await login('it@example.test');
  const cto = await login('cto@example.test');
  const token = await app.inject({ method: 'POST', url: '/api/terminal/devices/enrollment-tokens', token: it,
    body: { expectedHostname: `sod-${sbuId}.local`, platform, sbuId, assignedUserId: sbuId === 'sbu-tech-001' ? 'user-emp-tawsif' : null } });
  assert.equal(token.status, 201);
  const agent = await DeviceAgentClient.enroll({ apiBaseUrl: 'http://127.0.0.1:4000', enrollmentToken: token.data.enrollmentToken,
    hostname: `sod-${sbuId}.local`, platform, transport: new InProcess(app), tempRootDir: root });
  const deviceId = agent.getIdentity().deviceId;
  const requestRestart = async (key: string) => app.inject({ method: 'POST', url: '/api/terminal/executions', token: it, body: {
    idempotencyKey: key, deviceId, commandId: 'repair.services.restart_approved', parameters: { serviceName: 'aiit.local.test-worker' },
    executionMode: 'MODE_B_IT_CONTROLLED' } });
  const decide = (approval: { id: string; actionParams: unknown }, by: string, decision = 'APPROVED') => app.inject({
    method: 'POST', url: `/api/approvals/${approval.id}/decide`, token: by,
    body: { decision, decisionNotes: 'Fixture decision', actionParams: approval.actionParams, expectedVersion: 0 } });
  return { app, it, cto, agent, deviceId, root, requestRestart, decide };
}

test('the requester cannot approve their own repair through any approval route', async t => {
  const f = await setup(t, 'sbu-corp-003');
  const created = await f.requestRestart('sod-self');
  assert.equal(created.data.job.status, 'AWAITING_APPROVAL');
  const self = await f.decide(created.data.approval, f.it);
  assert.equal(self.status, 403);
  assert.equal(self.data.error?.code ?? self.data.code ?? self.data.errorCode, 'SELF_APPROVAL_PROHIBITED');
  const audits = f.app.store.getState().auditLogs.filter(row => row.action === 'APPROVAL_DENIED_BY_POLICY');
  assert.equal(audits.length, 1);
  assert.equal((await f.agent.pollOnce()).executedJobId, null);
  const independent = await f.decide(created.data.approval, f.cto);
  assert.equal(independent.status, 200);
  assert.equal((await f.agent.pollOnce()).executedJobId, created.data.job.id);
  // Reuse of the consumed approval is refused.
  const replay = await f.decide(created.data.approval, f.cto);
  assert.equal(replay.status, 409);
});

test('cross-unit approval is denied unless the organization explicitly authorizes the approver', async t => {
  const f = await setup(t, 'sbu-tech-001');
  const created = await f.requestRestart('sod-cross');
  const denied = await f.decide(created.data.approval, f.cto);
  assert.equal(denied.status, 403);
  process.env.AIIT_CROSS_UNIT_REPAIR_APPROVERS = 'user-cto-farhana';
  assert.equal((await f.decide(created.data.approval, f.cto)).status, 200);
});

test('approvals are revocable before dispatch and not after', async t => {
  const f = await setup(t, 'sbu-corp-003');
  const pending = await f.requestRestart('revoke-pending');
  const revokePending = await f.app.inject({ method: 'POST', url: `/api/approvals/${pending.data.approval.id}/revoke`, token: f.it, body: { reason: 'Wrong service' } });
  assert.equal(revokePending.status, 200);
  assert.equal(revokePending.data.jobStatus, 'BLOCKED');

  const approved = await f.requestRestart('revoke-queued');
  assert.equal((await f.decide(approved.data.approval, f.cto)).status, 200);
  const noReason = await f.app.inject({ method: 'POST', url: `/api/approvals/${approved.data.approval.id}/revoke`, token: f.cto, body: {} });
  assert.equal(noReason.status, 400);
  const revokeQueued = await f.app.inject({ method: 'POST', url: `/api/approvals/${approved.data.approval.id}/revoke`, token: f.cto, body: { reason: 'Change freeze' } });
  assert.equal(revokeQueued.data.jobStatus, 'CANCELLED');
  assert.equal((await f.agent.pollOnce()).executedJobId, null);

  const dispatched = await f.requestRestart('revoke-late');
  await f.decide(dispatched.data.approval, f.cto);
  await f.agent.pollOnce();
  const late = await f.app.inject({ method: 'POST', url: `/api/approvals/${dispatched.data.approval.id}/revoke`, token: f.cto, body: { reason: 'Too late' } });
  assert.equal(late.status, 409);
  assert.equal(f.app.store.getState().auditLogs.filter(row => row.action === 'APPROVAL_REVOKED').length, 2);
});

test('incident repair routes: read-only manifest runs, inactive runbook and recent files block any repair request', async t => {
  const f = await setup(t, 'sbu-corp-003', 'linux');
  fs.writeFileSync(path.join(f.root, 'aiit-agent-cache', 'entry-000.bin'), Buffer.alloc(256));
  const state = f.app.store.getState();
  const device = state.managedDevices!.find(d => d.id === f.deviceId)!;
  // Fixture: plant a diagnosed HIGH-severity proactive incident (as produced in Phase 2C.2) on this disposable device.
  device.capabilities.storageHealth = { employeeId: 'unassigned', incident: { id: 'incident-http', openedAt: new Date().toISOString(),
    recoveredAt: null, investigation: { state: 'IT_REQUIRED', jobIds: [],
      candidate: { runbookId: 'repair.system.cleanup_approved_temp', version: '1.0.0', eligibility: 'POLICY_RESTRICTED' } } } } as never;
  f.app.store.persist();
  const missing = await f.app.inject({ method: 'POST', url: '/api/terminal/incidents/incident-none/cleanup-manifest', token: f.it, body: {} });
  assert.equal(missing.status, 404);
  const manifest = await f.app.inject({ method: 'POST', url: '/api/terminal/incidents/incident-http/cleanup-manifest', token: f.it, body: {} });
  assert.equal(manifest.status, 201, JSON.stringify(manifest.data));
  assert.equal((await f.agent.pollOnce()).executedJobId, manifest.data.jobId);
  const job = f.app.store.getState().terminalExecutionJobs!.find(j => j.id === manifest.data.jobId)!;
  const report = JSON.parse(job.stdoutPreview);
  assert.equal(report.outcome, 'NO_ELIGIBLE_FILES', 'a file written seconds ago is never eligible');
  assert.ok(fs.existsSync(path.join(f.root, 'aiit-agent-cache', 'entry-000.bin')));

  const disabled = await f.app.inject({ method: 'POST', url: '/api/terminal/incidents/incident-http/repair-request', token: f.it,
    body: { manifestDigest: report.manifestDigest, justification: 'Fixture' } });
  assert.equal(disabled.status, 403, 'the bounded runbook is not activated');
  const entry = getRegistryCommand('repair.system.cleanup_approved_temp', '1.3.0')!;
  entry.enabled = true;
  t.after(() => { entry.enabled = false; });
  process.env.AIIT_HIGH_SEVERITY_REPAIR_ALLOWLIST = 'repair.system.cleanup_approved_temp@1.3.0';
  const empty = await f.app.inject({ method: 'POST', url: '/api/terminal/incidents/incident-http/repair-request', token: f.it,
    body: { manifestDigest: report.manifestDigest, justification: 'Fixture' } });
  assert.equal(empty.status, 409);
  assert.equal(f.app.store.getState().auditLogs.filter(row => row.action === 'REPAIR_REQUEST_DENIED').length, 2);
  assert.equal(f.app.store.getState().terminalExecutionJobs!.filter(j => j.commandId === 'repair.system.cleanup_approved_temp').length, 0);
  const generic = await f.app.inject({ method: 'POST', url: '/api/terminal/executions', token: f.it, body: { idempotencyKey: 'generic-bypass',
    deviceId: f.deviceId, commandId: 'repair.system.cleanup_approved_temp', commandVersion: '1.0.0', parameters: { tempScope: 'aiit-agent-cache' },
    executionMode: 'MODE_B_IT_CONTROLLED' } });
  assert.equal(generic.status, 403, 'the generic route cannot repair under the HIGH-severity incident');
});

test('corporate cache requires a scoped activation, sealed manifest and independent HTTP approval', { skip: process.platform === 'win32' }, async t => {
  const platform = process.platform === 'darwin' ? 'macos' : 'linux';
  const f = await setup(t, 'sbu-corp-003', platform);
  const scope = 'aiit-corporate-app-cache';
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-corporate-approval-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, scope), { mode: 0o700 });
  const filename = 'cache-' + 'b'.repeat(32) + '.bin';
  fs.writeFileSync(path.join(root, scope, filename), 'disposable cache entry');
  const repair = 'repair.app.clear_safe_cache';
  const keys = {
    AIIT_AGENT_CORPORATE_CACHE_ROOT: root,
    AIIT_AGENT_SCOPED_ACTIVATION: repair + '@1.0.0',
    AIIT_SCOPED_RUNBOOK_ACTIVATION: undefined,
  };
  for (const [key, value] of Object.entries(keys)) {
    const before = process.env[key];
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  const request = (idempotencyKey: string, commandId: string, parameters: Record<string, unknown>) =>
    f.app.inject({ method: 'POST', url: '/api/terminal/executions', token: f.it, body: {
      idempotencyKey, deviceId: f.deviceId, commandId, commandVersion: '1.0.0',
      executionMode: 'MODE_B_IT_CONTROLLED', parameters,
    } });
  const disabled = await request('corp-disabled', repair, { cacheScope: scope, manifestDigest: '0'.repeat(64) });
  assert.equal(disabled.status, 403);
  process.env.AIIT_SCOPED_RUNBOOK_ACTIVATION = repair + '@1.0.0@' + f.deviceId;
  const missing = await request('corp-no-manifest', repair, { cacheScope: scope, manifestDigest: '0'.repeat(64) });
  assert.equal(missing.status, 409);
  const preview = await request('corp-dry-run', 'diag.corporate.cache_manifest', { cacheScope: scope });
  assert.equal(preview.status, 201, JSON.stringify(preview.data));
  await f.agent.pollOnce();
  const read = (id: string) => f.app.store.getState().terminalExecutionJobs!.find(job => job.id === id)!;
  const dryJob = read(preview.data.job.id);
  const manifest = JSON.parse(dryJob.stdoutPreview);
  assert.equal(manifest.outcome, 'MANIFEST_READY');
  assert.equal(dryJob.status, 'SUCCEEDED');
  const pending = await request('corp-approval', repair, { cacheScope: scope, manifestDigest: manifest.manifestDigest });
  assert.equal(pending.data.job.status, 'AWAITING_APPROVAL', JSON.stringify(pending.data));
  assert.equal((await f.agent.pollOnce()).executedJobId, null);
  assert.equal((await f.decide(pending.data.approval, f.it)).status, 403);
  assert.equal((await f.decide(pending.data.approval, f.cto)).status, 200);
  assert.equal((await f.agent.pollOnce()).executedJobId, pending.data.job.id);
  const repaired = read(pending.data.job.id);
  assert.equal(repaired.status, 'SUCCEEDED', JSON.stringify(repaired.verification));
  assert.equal(repaired.verification?.verified, true);
  assert.equal(repaired.verification?.verificationCommandId, 'diag.corporate.cache_verify');
  assert.deepEqual(fs.readdirSync(path.join(root, scope + '.quarantine')), [filename]);
  assert.equal((await f.decide(pending.data.approval, f.cto)).status, 409);
  assert.ok(f.app.store.getState().auditLogs.some(row => row.action === 'APPROVAL_DENIED_BY_POLICY'));
});
