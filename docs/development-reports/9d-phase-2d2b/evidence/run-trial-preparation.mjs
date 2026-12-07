/*
 * Phase 2D.2B native trial preparation on the isolated trial lab. Read-only diagnostics, scoped activation for the
 * enrolled trial device only, bounded fault staging and read-only agent-restart interruption. Never dispatches a repair.
 *
 * Usage (from the integration worktree root):
 *   AIIT_2D2B_LAB=/tmp/aiit-2d2b.XXXXXX node <repo>/docs/development-reports/9d-phase-2d2b/evidence/run-trial-preparation.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash, verify } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const lab = process.env.AIIT_2D2B_LAB;
assert.match(lab ?? '', /^\/tmp\/aiit-2d2b\.[A-Za-z0-9]+$/);
const { login, sleep } = await import(pathToFileURL(resolve('../m9d-reviewer-workspace/socc/live-lab/endpoint/aiit-client.mjs')));
const info = JSON.parse(fs.readFileSync(resolve(lab, 'aiit-instance.json')));
assert.equal(info.publicUrl, 'http://127.0.0.1:13971');
const policyFile = resolve(lab, 'repair-policy.json');
const control = (route, body) => JSON.parse(execFileSync('curl', ['-fsS', '--max-time', '90', '--unix-socket', resolve(lab, 'control.sock'),
  ...(body ? ['-H', 'content-type: application/json', '-d', '@-'] : ['-X', route === '/status' ? 'GET' : 'POST']), 'http://localhost' + route],
  { input: body ? JSON.stringify(body) : '', encoding: 'utf8' }));
const out = [];
const log = value => { out.push({ at: new Date().toISOString(), ...value }); console.log(JSON.stringify(value).slice(0, 300)); };
const until = async (check, seconds = 120) => {
  for (const deadline = Date.now() + seconds * 1000; Date.now() < deadline;) { const v = await check(); if (v) return v; await sleep(1000); }
  throw new Error('Timed out');
};
const hash = input => createHash('sha256').update(input).digest('hex');
const terminal = ['SUCCEEDED', 'FAILED', 'BLOCKED', 'TIMED_OUT', 'CANCELLED', 'INTERRUPTED_NEEDS_REVIEW'];

try {
  if (!control('/status').bootId) control('/boot');
  const status = await until(() => { const s = control('/status'); return s.guestReady && s.attestation && s; }, 180);
  const manifest = JSON.parse(fs.readFileSync(resolve(lab, 'image/image-manifest.json')));
  const att = JSON.parse(fs.readFileSync(resolve(lab, 'boot-' + status.bootId, 'attestation.json')));
  assert.ok(verify(null, Buffer.from(JSON.stringify(att.attestation)), fs.readFileSync(resolve(lab, 'pki/launcher-ed25519.pub.pem')),
    Buffer.from(att.signature, 'base64')));
  assert.equal(att.attestation.initramfsSha256, manifest.initramfsSha256);
  assert.equal(att.attestation.kernelSha256, manifest.kernelSha256);
  assert.equal(att.attestation.devices.network, 'none');
  for (const [name, expected] of Object.entries(manifest.agentBundle.files)) {
    assert.equal(hash(execFileSync('git', ['show', manifest.agentBundle.aiitCommit + ':' + name])), expected, name);
  }
  const guest = control('/guest/status', {});
  assert.equal(guest.bundle, manifest.agentBundle.treeSha256);
  log({ stage: 'image', bootId: status.bootId, aiitCommit: manifest.agentBundle.aiitCommit, treeSha256: manifest.agentBundle.treeSha256,
    kernelSha256: manifest.kernelSha256, initramfsSha256: manifest.initramfsSha256, supervisorSha256: manifest.supervisorSha256,
    network: att.attestation.devices.network, guestNode: guest.node, cacheMount: guest.cacheMount });

  const emp = await login(info, 'employee1@example.test');
  const it = await login(info, 'it1@example.test');
  if (!status.binding?.deviceId) {
    const issued = await it.post('/api/terminal/devices/enrollment-tokens', {
      expectedHostname: 'workstation-001', platform: 'linux', sbuId: emp.user.sbuId, assignedUserId: emp.user.id });
    assert.equal(issued.status, 201);
    assert.equal(control('/enroll', { enrollmentToken: issued.data.enrollmentToken }).provision.ok, true);
  }
  const binding = await until(() => { const b = control('/status').binding; return b?.deviceId && b; }, 30);
  const deviceId = binding.deviceId;
  log({ stage: 'enrolled', deviceId, hostname: 'workstation-001', sbuId: emp.user.sbuId, assignedUserId: emp.user.id, certUri: binding.uri });

  // Scoped activation: this device only, through the owner-held policy file. No allowlist yet.
  fs.writeFileSync(policyFile, JSON.stringify({ scopedActivations: [`repair.system.cleanup_approved_temp@1.3.0@${deviceId}`],
    highSeverityRepairAllowlist: [] }, null, 1) + '\n', { mode: 0o600 });
  log({ stage: 'scoped-activation', policyFile, scopedActivations: [`repair.system.cleanup_approved_temp@1.3.0@${deviceId}`], highSeverityRepairAllowlist: [] });

  const runManifest = async label => {
    const created = await it.post('/api/terminal/executions', { idempotencyKey: `2d2b-manifest-${label}-${Date.now()}`, deviceId,
      commandId: 'diag.system.cleanup_manifest', commandVersion: '1.1.0', parameters: { tempScope: 'aiit-agent-cache' },
      executionMode: 'MODE_B_IT_CONTROLLED', justification: 'Phase 2D.2B read-only manifest' });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const job = await until(async () => { const j = (await it.get('/api/terminal/executions/' + created.data.job.id)).data.job;
      return terminal.includes(j.status) && j; }, 90);
    const report = JSON.parse(job.stdoutPreview.trim().split('\n').at(-1));
    log({ stage: 'manifest-' + label, jobId: job.id, status: job.status, verified: job.verification?.verified, outcome: report.outcome,
      files: report.files, bytes: report.bytes, excluded: report.excluded, scope: report.scope, before: report.before,
      projection: report.projection, limits: report.limits, manifestDigest: report.manifestDigest });
    return { job, report };
  };
  assert.equal((await runManifest('healthy')).report.outcome, 'NO_ELIGIBLE_FILES');

  // Read-only interruption: stop and restart the native agent; monitoring and claims must resume with no side effects.
  control('/guest/agent-stop', {});
  const stoppedAt = Date.now();
  await sleep(15_000);
  control('/guest/agent-start', {});
  await until(async () => (await it.get('/api/terminal/devices')).data.items.find(d => d.id === deviceId && d.status === 'ONLINE'), 60);
  const afterRestart = await runManifest('after-agent-restart');
  log({ stage: 'interruption-agent-restart', offlineSeconds: Math.round((Date.now() - stoppedAt) / 1000), manifestAfter: afterRestart.job.status });

  // Genuine bounded fault on the disposable cache tmpfs, written by the cache consumer account.
  const empty = control('/guest/cache-observe', {});
  const size = empty.freeBytes - 4096;
  const writes = [];
  for (let remaining = size, i = 1; remaining > 0; i++) {
    const bytes = Math.min(524288, remaining);
    const receipt = control('/guest/cache-write', { name: 'entry-' + String(i).padStart(3, '0') + '.bin', bytes });
    assert.equal(receipt.result, 'written');
    writes.push({ name: 'entry-' + String(i).padStart(3, '0') + '.bin', bytes, writtenAt: new Date().toISOString() });
    remaining -= bytes;
  }
  const staged = control('/guest/cache-observe', {});
  const createdAt = Math.max(...writes.map(w => Date.parse(w.writtenAt)));
  log({ stage: 'fault-staged', quotaBytes: staged.quotaBytes, freeBytes: staged.freeBytes, probe: staged.probe.result,
    controlSha256Before: empty.control.sha256, controlSha256After: staged.control.sha256, mount: staged.mount, directory: staged.directory,
    entries: staged.entries.map(e => ({ name: e.name, bytes: e.bytes, uid: e.uid, nlink: e.nlink, ageSeconds: e.ageSeconds, sha256: e.sha256 })),
    lastEntryWrittenAt: new Date(createdAt).toISOString(), earliestEligibleAt: new Date(createdAt + 86_400_000 + 60_000).toISOString() });
  assert.equal(staged.control.sha256, empty.control.sha256, 'protected control file unchanged');

  const incident = await until(async () => { const item = (await it.get('/api/device-health')).data.items?.find(d => d.deviceId === deviceId);
    return item?.incident?.investigation === 'IT_REQUIRED' && item; }, 240);
  const empNotices = (await emp.get('/api/notifications')).data.items.filter(n => n.id === incident.incident.id || n.id.includes(incident.incident.id));
  const itNotices = (await it.get('/api/notifications')).data.items.filter(n => n.id === 'health-it-' + incident.incident.id);
  const jobs = (await it.get('/api/terminal/executions')).data.items.filter(j => incident.incident.jobIds?.includes(j.id));
  const empView = (await emp.get('/api/device-health')).data.items.find(d => d.deviceId === deviceId);
  log({ stage: 'proactive-investigation', incidentId: incident.incident.id, deviceStatus: incident.status, openedAt: incident.incident.openedAt,
    investigation: incident.incident.investigation, findings: incident.incident.findings, candidate: incident.incident.candidate,
    routing: incident.incident.routing, employeeNotices: empNotices.map(n => n.subject), itNotices: itNotices.map(n => n.subject),
    signedDiagnostics: jobs.map(j => ({ id: j.id, commandId: j.commandId, mode: j.executionMode, requestedByRole: j.requestedByRole, status: j.status })),
    employeeSees: { investigation: empView.incident.investigation, candidateHidden: !('candidate' in empView.incident) } });

  const fault = await runManifest('fault');
  assert.equal(fault.report.outcome, 'NO_ELIGIBLE_FILES');
  const viaIncident = await it.post(`/api/terminal/incidents/${incident.incident.id}/repair-request`,
    { manifestDigest: fault.report.manifestDigest, justification: 'Readiness probe: must be refused' });
  const viaGeneric = await it.post('/api/terminal/executions', { idempotencyKey: `2d2b-generic-${Date.now()}`, deviceId,
    commandId: 'repair.system.cleanup_approved_temp', commandVersion: '1.3.0',
    parameters: { tempScope: 'aiit-agent-cache', manifestDigest: fault.report.manifestDigest }, executionMode: 'MODE_B_IT_CONTROLLED' });
  const legacy = await it.post('/api/terminal/executions', { idempotencyKey: `2d2b-legacy-${Date.now()}`, deviceId,
    commandId: 'repair.system.cleanup_approved_temp', commandVersion: '1.0.0', parameters: { tempScope: 'aiit-agent-cache' },
    executionMode: 'MODE_B_IT_CONTROLLED' });
  log({ stage: 'repair-blocked', incidentRoute: [viaIncident.status, viaIncident.data.error?.code], genericRoute: [viaGeneric.status, viaGeneric.data.error?.code],
    legacyVersion: [legacy.status, legacy.data.error?.code] });
  for (const r of [viaIncident, viaGeneric, legacy]) assert.ok(r.status >= 400);
  const all = (await it.get('/api/terminal/executions')).data.items;
  const approvals = (await it.get('/api/approvals')).data.items ?? [];
  log({ stage: 'boundary', repairJobs: all.filter(j => j.commandId.startsWith('repair.')).length,
    repairDispatched: all.filter(j => j.commandId.startsWith('repair.') && j.startedAt).length,
    terminalApprovals: approvals.filter(a => String(a.actionType).startsWith('TERMINAL_EXEC:')).length });
} finally {
  fs.writeFileSync(resolve(lab, 'trial-preparation.json'), JSON.stringify(out, null, 1) + '\n');
}
