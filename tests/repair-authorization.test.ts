import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { advanceStorageInvestigation, allowInvestigationClaim } from '../apps/api/src/proactive-investigation.ts';
import { advanceIncidentRepair, classifyExecution } from '../apps/api/src/repair-lifecycle.ts';
import { TerminalExecutionService } from '../apps/api/src/terminal-service.ts';
import type { DatabaseState, RequestStore } from '../apps/api/src/store.ts';
import { runBoundedCleanup } from '../apps/worker/src/bounded-cleanup.ts';
import {
  checkApproverIndependence, evaluateRepairPolicy, getRegistryCommand, repairOrganizationPolicy,
  type ManagedDevice, type StorageInvestigation, type TerminalExecutionJob, type User,
} from '../packages/shared/src/index.ts';

/*
 * Automated fixture approvals only. The ids `it-requester`, `it-peer` and `cto` are disposable test principals;
 * nothing here represents a genuine independent human approval for the native repair trial.
 */
const BOUNDED = 'repair.system.cleanup_approved_temp@1.3.0';
const disk = (pct: number) => `Filesystem Size Used Available Capacity Mounted on\ntmpfs 4M 4M 4K ${pct}% /srv/cache\n`;
const scope = (free: number) => JSON.stringify({ scopePath: '/srv/cache/aiit-agent-cache', totalBytes: 4194304, freeBytes: free });

function env(t: TestContext, values: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(values)) {
    const prior = process.env[key];
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
    t.after(() => { if (prior === undefined) delete process.env[key]; else process.env[key] = prior; });
  }
}

function activateBoundedRunbookForFixture(_t: TestContext) {
  // Phase 2D.2B: no global activation. The fixture activates 1.3.0 for device 'endpoint' only through
  // AIIT_SCOPED_RUNBOOK_ACTIVATION; the registry default must stay disabled.
  assert.equal(getRegistryCommand('repair.system.cleanup_approved_temp', '1.3.0')!.enabled, false);
}

function fixture(t: TestContext, options: { allowlist?: boolean } = {}) {
  env(t, { AIIT_PROACTIVE_DIAGNOSTIC_SBUS: 'unit-a', AIIT_ENDPOINT_HEALTH: '1',
    AIIT_HIGH_SEVERITY_REPAIR_ALLOWLIST: options.allowlist === false ? undefined : BOUNDED, AIIT_CROSS_UNIT_REPAIR_APPROVERS: undefined,
    AIIT_SCOPED_RUNBOOK_ACTIVATION: 'repair.system.cleanup_approved_temp@1.3.0@endpoint' });
  const user = (id: string, roleName: User['roleName'], sbuId = 'unit-a') => ({ id, roleName, sbuId, isActive: true, email: id + '@example.test', displayName: id } as User);
  const incident: { id: string; openedAt: string; recoveredAt: string | null; investigation?: StorageInvestigation } =
    { id: 'incident-1', openedAt: new Date().toISOString(), recoveredAt: null };
  const device = { id: 'endpoint', hostname: 'endpoint', platform: 'linux', status: 'ONLINE', credentialHash: 'fixture',
    assignedUserId: 'employee', sbuId: 'unit-a', lastHeartbeatAt: new Date().toISOString(),
    capabilities: { storageDiagnosticVersion: '1.0.0', diagnosticCategories: ['SYSTEM'], repairCapable: true,
      storageHealth: { employeeId: 'employee', incident } } } as unknown as ManagedDevice;
  const state = { users: [user('employee', 'EMPLOYEE'), user('it-requester', 'IT_ADMIN'), user('it-peer', 'IT_ADMIN'),
    user('cto', 'CTO'), user('cto-other-unit', 'CTO', 'unit-b')],
    managedDevices: [device], terminalExecutionJobs: [], approvals: [], tickets: [], auditLogs: [], notifications: [],
    serviceCategories: [{ id: 'cat' }] } as unknown as DatabaseState;
  const terminal = new TerminalExecutionService({} as RequestStore);
  const jobs = () => state.terminalExecutionJobs!;
  const claim = () => terminal.claimNextJobForAgent(state, device, job => allowInvestigationClaim(state, device, job));
  const complete = (stdout: string, exitCode = 0) => {
    const envelope = claim();
    assert.ok(envelope, 'expected a dispatchable job');
    terminal.completeAgentJob(state, device, envelope.jobId, { attemptNumber: envelope.attemptNumber, nonce: envelope.nonce,
      stdout, stderr: '', durationMs: 5, exitCode });
    return jobs().find(job => job.id === envelope.jobId)!;
  };
  // Phase 2C.2 replay: automatic investigation routes the HIGH-severity incident as policy-restricted.
  advanceStorageInvestigation(state, terminal, device); complete(disk(100));
  advanceStorageInvestigation(state, terminal, device); complete(scope(4096));
  advanceStorageInvestigation(state, terminal, device);
  assert.equal(incident.investigation?.candidate?.version, '1.3.0');
  assert.equal(incident.investigation?.candidate?.eligibility, options.allowlist === false ? 'POLICY_RESTRICTED' : 'INDEPENDENT_APPROVAL_REQUIRED');

  // Disposable cache with two expired entries and a protected sentinel.
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-repair-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'aiit-agent-cache'), { mode: 0o700 });
  for (const name of ['entry-000.bin', 'entry-001.bin']) fs.writeFileSync(path.join(root, 'aiit-agent-cache', name), crypto.randomBytes(512));
  fs.writeFileSync(path.join(root, 'sentinel.txt'), 'protected');
  const agentNow = Date.now() + 2 * 86_400_000;

  const it = (id: string) => ({ ...state.users.find(u => u.id === id)!, displayName: id });
  const manifest = () => {
    terminal.createExecutionJob(state, it('it-requester'), { idempotencyKey: 'manifest-' + crypto.randomUUID(), deviceId: device.id,
      commandId: 'diag.system.cleanup_manifest', commandVersion: '1.1.0', parameters: { tempScope: 'aiit-agent-cache' },
      executionMode: 'MODE_B_IT_CONTROLLED' });
    const report = runBoundedCleanup({ scope: 'aiit-agent-cache', mode: 'dry_run', expectedDigest: 'none', tempRootDir: root, nowMs: agentNow }).report;
    const job = complete(JSON.stringify(report) + '\n');
    assert.equal(job.status, 'SUCCEEDED');
    return String(report.manifestDigest);
  };
  const request = (digest: string, overrides: Record<string, unknown> = {}) => terminal.createExecutionJob(state, it('it-requester'), {
    idempotencyKey: 'repair-' + crypto.randomUUID(), deviceId: device.id, commandId: 'repair.system.cleanup_approved_temp',
    commandVersion: '1.3.0', parameters: { tempScope: 'aiit-agent-cache', manifestDigest: digest }, executionMode: 'MODE_B_IT_CONTROLLED',
    incidentId: incident.id, justification: 'Fixture repair request', ...overrides });
  const record = (jobId: string, approvalId: string | null, digest: string) => {
    incident.investigation!.repair = { state: 'AWAITING_APPROVAL', jobId, approvalId, commandId: 'repair.system.cleanup_approved_temp',
      commandVersion: '1.3.0', manifestDigest: digest, manifestFiles: 2, manifestBytes: 1024, requestedById: 'it-requester',
      requestedAt: new Date().toISOString(), history: [], verificationJobIds: [], before: { freeBytes: 4096, totalBytes: 4194304 } };
    return incident.investigation!.repair;
  };
  const approve = (approvalId: string, approverId: string) => {
    const approval = state.approvals.find(a => a.id === approvalId)!;
    approval.status = 'APPROVED'; approval.approverId = approverId;
    approval.decidedAt = approval.consumedAt = new Date().toISOString();
    terminal.onApprovalDecided(state, approval);
    return approval;
  };
  return { state, device, incident, terminal, jobs, claim, complete, manifest, request, record, approve, root, agentNow, it };
}

test('policy separates incident severity from action risk and defaults to denial', () => {
  const entry = (id: string, version: string) => getRegistryCommand(id, version);
  const base = { policy: { aiAutoLowRiskEnabled: true }, organization: { highSeverityRepairAllowlist: [], crossUnitApprovers: [] } };
  const cleanup100 = { ...entry('repair.system.cleanup_approved_temp', '1.3.0')!, enabled: true };
  const restart = entry('repair.services.restart_approved', '1.0.0');
  assert.equal(evaluateRepairPolicy({ ...base, entry: cleanup100, executionMode: 'MODE_B_IT_CONTROLLED', severity: 'MEDIUM' }).decision, 'HUMAN_APPROVAL');
  assert.equal(evaluateRepairPolicy({ ...base, entry: cleanup100, executionMode: 'MODE_A_AI_AUTOMATIC', severity: 'MEDIUM' }).decision, 'HUMAN_APPROVAL');
  assert.equal(evaluateRepairPolicy({ ...base, entry: cleanup100, executionMode: 'MODE_A_AI_AUTOMATIC', severity: 'HIGH' }).code, 'HIGH_SEVERITY_AUTONOMOUS_REPAIR_DENIED');
  assert.equal(evaluateRepairPolicy({ ...base, entry: cleanup100, executionMode: 'MODE_B_IT_CONTROLLED', severity: 'HIGH' }).code, 'HIGH_SEVERITY_REPAIR_NOT_PERMITTED');
  const allow = { ...base, organization: { highSeverityRepairAllowlist: ['repair.services.restart_approved@1.0.0'], crossUnitApprovers: [] } };
  const permitted = evaluateRepairPolicy({ ...allow, entry: restart, executionMode: 'MODE_B_IT_CONTROLLED', severity: 'HIGH' });
  assert.deepEqual([permitted.decision, permitted.decision === 'HUMAN_APPROVAL' && permitted.requiredRole,
    permitted.decision === 'HUMAN_APPROVAL' && permitted.incidentBindingRequired], ['HUMAN_APPROVAL', 'CTO', true]);
  assert.equal(evaluateRepairPolicy({ ...allow, entry: restart, executionMode: 'MODE_A_AI_AUTOMATIC', severity: 'HIGH' }).decision, 'DENY');
  assert.equal(evaluateRepairPolicy({ ...allow, entry: restart, executionMode: 'MODE_B_IT_CONTROLLED', severity: 'CRITICAL' }).code, 'CRITICAL_INCIDENT_REPAIR_DENIED');
  // Absolute prohibitions and inactive runbooks cannot be allowlisted or approved.
  const prohibited = { ...restart!, riskLevel: 'PROHIBITED' as const };
  const noOverride = { ...base, organization: { highSeverityRepairAllowlist: ['repair.services.restart_approved@1.0.0'], crossUnitApprovers: [] } };
  for (const severity of [null, 'LOW', 'HIGH'] as const) {
    assert.equal(evaluateRepairPolicy({ ...noOverride, entry: prohibited, executionMode: 'MODE_B_IT_CONTROLLED', severity }).code, 'ACTION_PROHIBITED');
  }
  assert.equal(evaluateRepairPolicy({ ...base, entry: entry('repair.system.cleanup_approved_temp', '1.3.0'), executionMode: 'MODE_B_IT_CONTROLLED', severity: null }).code, 'ACTION_PROHIBITED');
  assert.deepEqual(repairOrganizationPolicy({}).highSeverityRepairAllowlist, []);
  assert.deepEqual(repairOrganizationPolicy({ AIIT_HIGH_SEVERITY_REPAIR_ALLOWLIST: 'bad entry,' + BOUNDED }).highSeverityRepairAllowlist, [BOUNDED]);
});

test('approver independence uses stable ids, role authority and unit scope', () => {
  const org = { highSeverityRepairAllowlist: [], crossUnitApprovers: [] as string[] };
  const check = (approver: { id: string; roleName: string; sbuId: string; isActive?: boolean } | undefined, requiredRole = 'IT_ADMIN', organization = org) =>
    checkApproverIndependence({ approver, requesterIds: ['requester', null], requiredRole, targetSbuId: 'unit-a', organization });
  assert.deepEqual(check({ id: 'requester', roleName: 'IT_ADMIN', sbuId: 'unit-a' }), { ok: false, code: 'SELF_APPROVAL_PROHIBITED', reason: 'The requester of a repair cannot approve it.' });
  assert.equal((check({ id: 'peer', roleName: 'EMPLOYEE', sbuId: 'unit-a' }) as { code: string }).code, 'APPROVER_NOT_AUTHORIZED');
  assert.equal((check({ id: 'peer', roleName: 'IT_ADMIN', sbuId: 'unit-a', isActive: false }) as { code: string }).code, 'APPROVER_NOT_AUTHORIZED');
  assert.equal((check({ id: 'peer', roleName: 'IT_ADMIN', sbuId: 'unit-a' }, 'CTO') as { code: string }).code, 'APPROVER_AUTHORITY_EXCEEDED');
  assert.equal((check({ id: 'peer', roleName: 'IT_ADMIN', sbuId: 'unit-b' }) as { code: string }).code, 'CROSS_UNIT_APPROVAL_DENIED');
  assert.deepEqual(check({ id: 'peer', roleName: 'IT_ADMIN', sbuId: 'unit-b' }, 'IT_ADMIN', { ...org, crossUnitApprovers: ['peer'] }), { ok: true });
  assert.deepEqual(check({ id: 'peer', roleName: 'IT_ADMIN', sbuId: 'unit-a' }), { ok: true });
});

test('HIGH-severity incident repair needs organization permission, incident binding, a fresh manifest and CTO approval', t => {
  const f = fixture(t, { allowlist: false });
  activateBoundedRunbookForFixture(t);
  const digest = f.manifest();
  assert.throws(() => f.request(digest), (e: { errorCode?: string }) => e.errorCode === 'HIGH_SEVERITY_REPAIR_NOT_PERMITTED');
  process.env.AIIT_HIGH_SEVERITY_REPAIR_ALLOWLIST = BOUNDED;
  assert.throws(() => f.request(digest, { incidentId: undefined }), (e: { errorCode?: string }) => e.errorCode === 'INCIDENT_BINDING_REQUIRED');
  assert.throws(() => f.request(digest, { incidentId: 'incident-other' }), (e: { errorCode?: string }) => e.errorCode === 'INCIDENT_BINDING_MISMATCH');
  assert.throws(() => f.request('b'.repeat(64)), (e: { errorCode?: string }) => e.errorCode === 'MANIFEST_MISMATCH');
  assert.throws(() => f.request(digest, { executionMode: 'MODE_A_AI_AUTOMATIC' }), (e: { errorCode?: string }) => e.errorCode === 'HIGH_SEVERITY_AUTONOMOUS_REPAIR_DENIED');
  const created = f.request(digest);
  assert.equal(created.job.status, 'AWAITING_APPROVAL');
  assert.equal(created.approval?.requiredRole, 'CTO');
  assert.equal(created.job.ticketId, null, 'incident repairs never attach to an unrelated request');
  assert.equal((created.approval?.actionParams as Record<string, unknown>).incidentId, 'incident-1');
  assert.equal(f.incident.investigation?.candidate?.eligibility, 'POLICY_RESTRICTED', 'the retained classification is unchanged');
  assert.equal(f.claim(), null, 'nothing dispatches while awaiting approval');
});

test('dispatch-time checks refuse self, under-authorized, expired, tampered and stale approvals', t => {
  const scenarios: [string, (f: ReturnType<typeof fixture>, jobId: string, approvalId: string) => void, string][] = [
    ['self approval written directly to the record', (f, _j, a) => f.approve(a, 'it-requester'), 'SELF_APPROVAL_PROHIBITED'],
    ['IT approval where CTO is required', (f, _j, a) => f.approve(a, 'it-peer'), 'APPROVER_AUTHORITY_EXCEEDED'],
    ['CTO from another unit', (f, _j, a) => f.approve(a, 'cto-other-unit'), 'CROSS_UNIT_APPROVAL_DENIED'],
    ['approval expired before dispatch', (f, _j, a) => { f.approve(a, 'cto').expiresAt = new Date(Date.now() - 1).toISOString(); }, 'APPROVAL_EXPIRED'],
    ['parameters changed after approval', (f, j, a) => { f.approve(a, 'cto'); f.jobs().find(x => x.id === j)!.parameters.manifestDigest = 'c'.repeat(64); }, 'APPROVAL_BINDING_MISMATCH'],
    ['runbook version changed after approval', (f, j, a) => { f.approve(a, 'cto'); f.jobs().find(x => x.id === j)!.commandVersion = '1.0.0'; }, 'disabled prior to dispatch'],
    ['device changed after approval', (f, j, a) => {
      f.approve(a, 'cto');
      const approval = f.state.approvals.find(x => x.id === a)!;
      (approval.actionParams as Record<string, unknown>).deviceId = 'other-device';
    }, 'APPROVAL_BINDING_MISMATCH'],
    ['manifest expired before dispatch', (f, _j, a) => {
      f.approve(a, 'cto');
      const manifestJob = f.jobs().find(x => x.commandId === 'diag.system.cleanup_manifest')!;
      manifestJob.finishedAt = new Date(Date.now() - 16 * 60_000).toISOString();
    }, 'MANIFEST_'],
    ['incident recovered before dispatch', (f, _j, a) => { f.approve(a, 'cto'); f.incident.recoveredAt = new Date().toISOString(); }, 'INCIDENT_CHANGED'],
    ['revoked before dispatch', (f, j, a) => { f.approve(a, 'cto'); f.jobs().find(x => x.id === j)!.cancelRequestedAt = new Date().toISOString(); }, 'REPAIR_REVOKED'],
  ];
  for (const [name, mutate, code] of scenarios) {
    const f = fixture(t);
    activateBoundedRunbookForFixture(t);
    const created = f.request(f.manifest());
    mutate(f, created.job.id, created.approval!.id);
    assert.equal(f.claim(), null, name);
    const job = f.jobs().find(x => x.id === created.job.id)!;
    assert.equal(job.status, 'BLOCKED', name);
    assert.match(job.policyReason, new RegExp(code), name);
    assert.equal(job.dispatchedEnvelope, null, `${name}: no signed command was issued`);
  }
});

test('legacy jobs and re-used approvals cannot bypass the new rules', t => {
  const f = fixture(t);
  activateBoundedRunbookForFixture(t);
  const created = f.request(f.manifest());
  f.approve(created.approval!.id, 'cto');
  // A job inserted directly into the queue that reuses the same approval is blocked (binding hash differs).
  const replay = { ...f.jobs().find(x => x.id === created.job.id)!, id: 'replayed', idempotencyKey: 'replayed', createdAt: new Date(0).toISOString(),
    parameters: { tempScope: 'aiit-agent-cache', manifestDigest: 'd'.repeat(64) } } as TerminalExecutionJob;
  f.jobs().push(replay);
  assert.equal(f.claim(), null);
  assert.equal(replay.status, 'BLOCKED');
  // The genuine job is still dispatchable exactly once.
  const envelope = f.claim();
  assert.equal(envelope?.jobId, created.job.id);
  assert.equal(f.claim(), null);
  assert.throws(() => f.terminal.createExecutionJob(f.state, f.it('it-requester'), { idempotencyKey: 'reuse-' + crypto.randomUUID(),
    deviceId: f.device.id, commandId: 'repair.system.cleanup_approved_temp', commandVersion: '1.3.0', approvalId: created.approval!.id,
    parameters: { tempScope: 'aiit-agent-cache', manifestDigest: created.job.parameters.manifestDigest }, executionMode: 'MODE_B_IT_CONTROLLED',
    incidentId: 'incident-1' }), (e: { errorCode?: string }) => ['APPROVAL_ALREADY_CONSUMED', 'DEVICE_CONCURRENCY_LIMIT', 'APPROVAL_BINDING_MISMATCH'].includes(e.errorCode ?? ''));
});

test('fixture lifecycle: approved bounded cleanup, independent verification, one notification per outcome', t => {
  const f = fixture(t);
  activateBoundedRunbookForFixture(t);
  const digest = f.manifest();
  const created = f.request(digest);
  const repair = f.record(created.job.id, created.approval!.id, digest);
  f.approve(created.approval!.id, 'cto');
  advanceIncidentRepair(f.state, f.terminal, f.device);
  assert.equal(repair.state, 'QUEUED');
  const envelope = f.claim()!;
  advanceIncidentRepair(f.state, f.terminal, f.device);
  assert.equal(repair.state, 'EXECUTING');
  // The agent-side bounded cleanup runs on the disposable fixture (fixture recovery, not native endpoint recovery).
  const result = runBoundedCleanup({ scope: 'aiit-agent-cache', mode: 'execute', expectedDigest: digest, tempRootDir: f.root, nowMs: f.agentNow });
  assert.equal(result.report.outcome, 'COMPLETED');
  assert.equal(fs.readFileSync(path.join(f.root, 'sentinel.txt'), 'utf8'), 'protected');
  f.terminal.completeAgentJob(f.state, f.device, envelope.jobId, { attemptNumber: envelope.attemptNumber, nonce: envelope.nonce,
    stdout: JSON.stringify(result.report) + '\n', stderr: '', durationMs: 4, exitCode: result.exitCode });
  advanceIncidentRepair(f.state, f.terminal, f.device);
  assert.equal(repair.state, 'AWAITING_VERIFICATION', 'command success is not recovery');
  assert.equal(repair.verificationJobIds.length, 1);
  f.complete(disk(60));
  advanceIncidentRepair(f.state, f.terminal, f.device);
  assert.equal(repair.verificationJobIds.length, 2);
  f.complete(scope(1_500_000));
  advanceIncidentRepair(f.state, f.terminal, f.device);
  assert.equal(repair.state, 'RECOVERY_VERIFIED');
  assert.deepEqual(repair.after, { freeBytes: 1_500_000, totalBytes: 4194304, mountUsedPercent: 60 });
  const notices = () => f.state.notifications.filter(n => n.id.startsWith('repair-'));
  assert.deepEqual(notices().map(n => n.recipientId).sort(), ['employee', f.incident.investigation!.recipientId!].sort());
  assert.match(notices().find(n => n.recipientId === 'employee')!.body, /4096 bytes before, 1500000 bytes after/);
  advanceIncidentRepair(f.state, f.terminal, f.device);
  assert.equal(notices().length, 2, 'no duplicate notification');
  assert.equal(f.jobs().filter(j => j.commandId === 'repair.system.cleanup_approved_temp').length, 1, 'exactly one repair job');
  assert.deepEqual(repair.history.map(h => h.state), ['APPROVED', 'QUEUED', 'EXECUTING', 'AWAITING_VERIFICATION', 'RECOVERY_VERIFIED']);
});

test('fixture lifecycle: success without recovery, partial and uncertain outcomes route to IT without retry', t => {
  const cases: [string, Record<string, unknown> | null, string, number, string[]][] = [
    ['command succeeded but storage still low', { adapter: 'bounded-cleanup@1.3.0', mode: 'execute', outcome: 'COMPLETED', removed: ['entry-000.bin'], removedCount: 1, freedBytes: 512 }, 'SUCCEEDED', 4096, ['VERIFICATION_FAILED', 'IT_REQUIRED']],
    ['partial cleanup', { adapter: 'bounded-cleanup@1.3.0', mode: 'execute', outcome: 'PARTIAL', removed: ['entry-000.bin'], removedCount: 1, freedBytes: 512, stopCode: 'PERMISSION_DENIED' }, 'FAILED', 1_500_000, ['PARTIAL_EXECUTION', 'RECOVERY_VERIFIED']],
    ['nothing removed', { adapter: 'bounded-cleanup@1.3.0', mode: 'execute', outcome: 'ELIGIBILITY_CHANGED', removed: [] }, 'FAILED', 4096, ['REPAIR_FAILED', 'IT_REQUIRED']],
    ['unparseable report', null, 'SUCCEEDED', 4096, ['OUTCOME_UNCERTAIN', 'VERIFICATION_FAILED', 'IT_REQUIRED']],
  ];
  for (const [name, report, status, free, expected] of cases) {
    const f = fixture(t);
    activateBoundedRunbookForFixture(t);
    const digest = f.manifest();
    const created = f.request(digest);
    const repair = f.record(created.job.id, created.approval!.id, digest);
    f.approve(created.approval!.id, 'cto');
    const envelope = f.claim()!;
    advanceIncidentRepair(f.state, f.terminal, f.device);
    f.terminal.completeAgentJob(f.state, f.device, envelope.jobId, { attemptNumber: envelope.attemptNumber, nonce: envelope.nonce,
      stdout: report ? JSON.stringify(report) + '\n' : 'ok\n', stderr: '', durationMs: 4, exitCode: status === 'SUCCEEDED' ? 0 : 1 });
    advanceIncidentRepair(f.state, f.terminal, f.device);
    if (!expected.includes('REPAIR_FAILED')) {
      f.complete(disk(free > 100_000 ? 60 : 100)); advanceIncidentRepair(f.state, f.terminal, f.device);
      f.complete(scope(free)); advanceIncidentRepair(f.state, f.terminal, f.device);
    }
    assert.deepEqual(repair.history.map(h => h.state).slice(-expected.length), expected, name);
    assert.equal(f.jobs().filter(j => j.commandId === 'repair.system.cleanup_approved_temp').length, 1, `${name}: never retried`);
  }
  assert.equal(classifyExecution({ status: 'INTERRUPTED_NEEDS_REVIEW', stdoutPreview: '' } as TerminalExecutionJob), 'OUTCOME_UNCERTAIN');
  assert.equal(classifyExecution({ status: 'TIMED_OUT', stdoutPreview: '' } as TerminalExecutionJob), 'OUTCOME_UNCERTAIN');
});

test('fixture lifecycle: endpoint offline during verification becomes inconclusive, then IT', t => {
  const f = fixture(t);
  activateBoundedRunbookForFixture(t);
  const digest = f.manifest();
  const created = f.request(digest);
  const repair = f.record(created.job.id, created.approval!.id, digest);
  f.approve(created.approval!.id, 'cto');
  const envelope = f.claim()!;
  advanceIncidentRepair(f.state, f.terminal, f.device);
  f.terminal.completeAgentJob(f.state, f.device, envelope.jobId, { attemptNumber: envelope.attemptNumber, nonce: envelope.nonce,
    stdout: JSON.stringify({ adapter: 'bounded-cleanup@1.3.0', mode: 'execute', outcome: 'COMPLETED', removed: ['a'], removedCount: 1 }) + '\n',
    stderr: '', durationMs: 4, exitCode: 0 });
  f.device.status = 'OFFLINE';
  f.device.lastHeartbeatAt = new Date(0).toISOString();
  advanceIncidentRepair(f.state, f.terminal, f.device);
  assert.equal(repair.state, 'AWAITING_VERIFICATION');
  assert.equal(repair.verificationJobIds.length, 0);
  advanceIncidentRepair(f.state, f.terminal, f.device, Date.now() + 11 * 60_000);
  assert.deepEqual(repair.history.map(h => h.state).slice(-2), ['RECOVERY_INCONCLUSIVE', 'IT_REQUIRED']);
});

test('awaiting approval: rejection cancels and an undecided approval expires', t => {
  const f = fixture(t);
  activateBoundedRunbookForFixture(t);
  const digest = f.manifest();
  const created = f.request(digest);
  const repair = f.record(created.job.id, created.approval!.id, digest);
  advanceIncidentRepair(f.state, f.terminal, f.device, Date.now() + 31 * 60_000);
  assert.equal(repair.state, 'APPROVAL_EXPIRED');
  const g = fixture(t);
  const second = g.request(g.manifest());
  const record = g.record(second.job.id, second.approval!.id, String(second.job.parameters.manifestDigest));
  const approval = g.state.approvals.find(a => a.id === second.approval!.id)!;
  approval.status = 'REJECTED'; approval.decisionNotes = 'Not now';
  g.terminal.onApprovalDecided(g.state, approval);
  advanceIncidentRepair(g.state, g.terminal, g.device);
  assert.equal(record.state, 'CANCELLED');
});

// Non-destructive interruption fixtures: no repair is ever re-dispatched after an uncertain outcome.
function approvedRepair(t: TestContext) {
  const f = fixture(t);
  activateBoundedRunbookForFixture(t);
  const digest = f.manifest();
  const created = f.request(digest);
  const repair = f.record(created.job.id, created.approval!.id, digest);
  f.approve(created.approval!.id, 'cto');
  return { f, created, repair, repairJobs: () => f.jobs().filter(j => j.commandId === 'repair.system.cleanup_approved_temp') };
}

test('interruption: API restart during a dispatched repair yields an uncertain outcome, read-only reconciliation and no retry', t => {
  const { f, repair, repairJobs } = approvedRepair(t);
  const envelope = f.claim()!;
  advanceIncidentRepair(f.state, f.terminal, f.device);
  assert.equal(repair.state, 'EXECUTING');
  const restarted = new TerminalExecutionService({ getState: () => f.state, persist: () => undefined } as unknown as RequestStore);
  assert.equal(restarted.reconcileInterruptedJobsOnStartup(), 1);
  assert.equal(repairJobs()[0].status, 'INTERRUPTED_NEEDS_REVIEW');
  advanceIncidentRepair(f.state, restarted, f.device);
  assert.equal(repair.state, 'OUTCOME_UNCERTAIN');
  // A late completion from the agent for the interrupted attempt is not accepted as a new result.
  assert.doesNotThrow(() => restarted.completeAgentJob(f.state, f.device, envelope.jobId, { attemptNumber: envelope.attemptNumber,
    nonce: envelope.nonce, stdout: '{}', stderr: '', durationMs: 1, exitCode: 0 }));
  assert.equal(repairJobs()[0].status, 'INTERRUPTED_NEEDS_REVIEW', 'interrupted status is not overwritten by a late delivery');
  // Only read-only verification is ever queued; the repair is never re-queued or re-claimed.
  for (let i = 0; i < 3; i++) {
    const next = restarted.claimNextJobForAgent(f.state, f.device, job => allowInvestigationClaim(f.state, f.device, job));
    if (next) assert.notEqual(next.commandId, 'repair.system.cleanup_approved_temp');
    if (next) restarted.completeAgentJob(f.state, f.device, next.jobId, { attemptNumber: next.attemptNumber, nonce: next.nonce,
      stdout: next.commandId === 'diag.system.disk_storage' ? disk(60) : scope(1_500_000), stderr: '', durationMs: 1, exitCode: 0 });
    advanceIncidentRepair(f.state, restarted, f.device);
  }
  assert.equal(repairJobs().length, 1);
  assert.equal(repair.state, 'RECOVERY_VERIFIED', 'actual state is reconciled from independent evidence, not assumed');
});

test('interruption: duplicate and replayed result deliveries change nothing', t => {
  const { f, repair } = approvedRepair(t);
  const envelope = f.claim()!;
  advanceIncidentRepair(f.state, f.terminal, f.device);
  const result = { attemptNumber: envelope.attemptNumber, nonce: envelope.nonce, stderr: '', durationMs: 2, exitCode: 0,
    stdout: JSON.stringify({ adapter: 'bounded-cleanup@1.3.0', mode: 'execute', outcome: 'COMPLETED', removed: ['entry-000.bin'], removedCount: 1, freedBytes: 512 }) + '\n' };
  f.terminal.completeAgentJob(f.state, f.device, envelope.jobId, result);
  f.terminal.completeAgentJob(f.state, f.device, envelope.jobId, result);
  const before = JSON.stringify(f.jobs().find(j => j.id === envelope.jobId));
  f.terminal.completeAgentJob(f.state, f.device, envelope.jobId, { ...result, nonce: 'forged', stdout: 'tampered' });
  assert.equal(JSON.stringify(f.jobs().find(j => j.id === envelope.jobId)), before, 'a replayed or forged delivery after completion changes nothing');
  advanceIncidentRepair(f.state, f.terminal, f.device);
  advanceIncidentRepair(f.state, f.terminal, f.device);
  assert.equal(repair.history.filter(h => h.state === 'AWAITING_VERIFICATION').length, 1);
  assert.equal(repair.verificationJobIds.length, 1, 'one verification step at a time, not duplicated');
});

test('interruption: revocation while queued stops dispatch; a stalled verification result becomes inconclusive', t => {
  const { f, created, repair } = approvedRepair(t);
  const job = f.jobs().find(j => j.id === created.job.id)!;
  job.cancelRequestedAt = new Date().toISOString(); // revoked between queueing and the agent's next claim
  assert.equal(f.claim(), null);
  assert.match(job.policyReason, /REPAIR_REVOKED/);
  advanceIncidentRepair(f.state, f.terminal, f.device);
  assert.equal(repair.state, 'IT_REQUIRED');
  assert.equal(job.dispatchedEnvelope, null);

  const second = approvedRepair(t);
  const envelope = second.f.claim()!;
  second.f.terminal.completeAgentJob(second.f.state, second.f.device, envelope.jobId, { attemptNumber: envelope.attemptNumber, nonce: envelope.nonce,
    stdout: JSON.stringify({ adapter: 'bounded-cleanup@1.3.0', mode: 'execute', outcome: 'COMPLETED', removed: ['x'], removedCount: 1 }) + '\n',
    stderr: '', durationMs: 1, exitCode: 0 });
  advanceIncidentRepair(second.f.state, second.f.terminal, second.f.device);
  assert.ok(second.f.claim(), 'verification diagnostic dispatched'); // and then the result never arrives
  advanceIncidentRepair(second.f.state, second.f.terminal, second.f.device, Date.now() + 11 * 60_000);
  assert.deepEqual(second.repair.history.map(h => h.state).slice(-2), ['RECOVERY_INCONCLUSIVE', 'IT_REQUIRED']);
  assert.equal(second.repairJobs().length, 1);
});

test('scoped activation: only 1.3.0, only the named device, never approval, never earlier versions', async t => {
  const { isScopedActive, isAgentScopedActive } = await import('../packages/shared/src/index.ts');
  const v = (version: string) => getRegistryCommand('repair.system.cleanup_approved_temp', version)!;
  const env = { AIIT_SCOPED_RUNBOOK_ACTIVATION: ['1.0.0', '1.1.0', '1.2.0', '1.3.0'].map(x => `repair.system.cleanup_approved_temp@${x}@endpoint`).join(',') };
  assert.deepEqual(['1.0.0', '1.1.0', '1.2.0', '1.3.0'].map(x => isScopedActive(v(x), 'endpoint', env)), [false, false, false, true]);
  assert.equal(isScopedActive(v('1.3.0'), 'other-device', env), false);
  assert.equal(isScopedActive(v('1.3.0'), 'endpoint', { AIIT_SCOPED_RUNBOOK_ACTIVATION: 'repair.system.cleanup_approved_temp@1.3.0@*' }), false);
  assert.deepEqual(['1.0.0', '1.1.0', '1.3.0'].map(x => isAgentScopedActive(v(x), { AIIT_AGENT_SCOPED_ACTIVATION: `repair.system.cleanup_approved_temp@${x}` })), [false, false, true]);
  assert.equal(v('1.3.0').enabled, false, 'the registry default stays disabled');

  const f = fixture(t); // the fixture activates 1.3.0 for device 'endpoint' only, through the scoped mechanism
  // A legacy queued job for an earlier version is still blocked, and activation dispatches nothing by itself.
  const legacy = { ...f.jobs()[0], id: 'legacy', idempotencyKey: 'legacy', commandId: 'repair.system.cleanup_approved_temp', commandVersion: '1.1.0',
    executionMode: 'MODE_B_IT_CONTROLLED' as const, status: 'QUEUED' as const, approvalId: null, requestedByRole: 'IT_ADMIN' as const,
    createdAt: new Date(0).toISOString() };
  f.jobs().push(legacy);
  assert.equal(f.claim(), null);
  assert.equal(legacy.status, 'BLOCKED');
  const created = f.request(f.manifest());
  assert.equal(created.job.status, 'AWAITING_APPROVAL', 'activation is not approval');
  assert.equal(created.approval?.requiredRole, 'CTO');
  assert.equal(f.claim(), null);
  assert.throws(() => f.request(String(created.job.parameters.manifestDigest), { executionMode: 'MODE_A_AI_AUTOMATIC' }),
    (e: { errorCode?: string }) => e.errorCode === 'HIGH_SEVERITY_AUTONOMOUS_REPAIR_DENIED');
  f.approve(created.approval!.id, 'cto');
  assert.equal(f.claim()?.commandVersion, '1.3.0', 'dispatchable only after independent approval, for this device');
});

function env_(t: TestContext, values: Record<string, string | undefined>) { env(t, values); }

test('operator policy file: re-read per evaluation, ignored unless owned and not group/other-writable', async t => {
  const { isScopedActive, repairOrganizationPolicy } = await import('../packages/shared/src/index.ts');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-policy-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'repair-policy.json');
  const entry = getRegistryCommand('repair.system.cleanup_approved_temp', '1.3.0')!;
  const env = { AIIT_REPAIR_POLICY_FILE: file };
  assert.equal(isScopedActive(entry, 'dev-1', env), false, 'missing file denies');
  fs.writeFileSync(file, JSON.stringify({ scopedActivations: ['repair.system.cleanup_approved_temp@1.3.0@dev-1'],
    highSeverityRepairAllowlist: ['repair.system.cleanup_approved_temp@1.3.0'] }), { mode: 0o600 });
  assert.equal(isScopedActive(entry, 'dev-1', env), true);
  assert.equal(isScopedActive(entry, 'dev-2', env), false);
  assert.deepEqual(repairOrganizationPolicy(env).highSeverityRepairAllowlist, ['repair.system.cleanup_approved_temp@1.3.0']);
  fs.chmodSync(file, 0o666);
  assert.equal(isScopedActive(entry, 'dev-1', env), false, 'a writable-by-others file is ignored');
  assert.deepEqual(repairOrganizationPolicy(env).highSeverityRepairAllowlist, []);
});
