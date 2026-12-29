/*
 * Phase 2D.2A native preparation on a NEW disposable endpoint (never the retained 2C.2 lab).
 * Read-only diagnostics only. Optionally stages a cache-exhaustion fault on this disposable endpoint so the
 * 24-hour age rule can run its real course before a separately authorized trial. Never dispatches a repair.
 *
 * Usage (from the integration worktree root):
 *   AIIT_2D2A_LAB=/tmp/aiit-2d2a.XXXXXX node docs/development-reports/9d-phase-2d2a/evidence/run-native-readonly.mjs [--stage-fault]
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash, verify } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const lab = process.env.AIIT_2D2A_LAB;
assert.match(lab ?? '', /^\/tmp\/aiit-2d2a\.[A-Za-z0-9]+$/);
const stageFault = process.argv.includes('--stage-fault');
const { login, sleep } = await import(pathToFileURL(resolve('../m9d-reviewer-workspace/socc/live-lab/endpoint/aiit-client.mjs')));
const info = JSON.parse(fs.readFileSync(resolve(lab, 'aiit-instance.json')));
assert.equal(info.publicUrl, 'http://127.0.0.1:13970');
const control = (route, body) => JSON.parse(execFileSync('curl', ['-fsS', '--max-time', '90', '--unix-socket', resolve(lab, 'control.sock'),
  ...(body ? ['-H', 'content-type: application/json', '-d', '@-'] : ['-X', route === '/status' ? 'GET' : 'POST']), 'http://localhost' + route],
  { input: body ? JSON.stringify(body) : '', encoding: 'utf8' }));
const out = [];
const log = value => { out.push({ at: new Date().toISOString(), ...value }); console.log(JSON.stringify(value).slice(0, 400)); };
const until = async (check, seconds = 120) => {
  for (const deadline = Date.now() + seconds * 1000; Date.now() < deadline;) { const v = await check(); if (v) return v; await sleep(1000); }
  throw new Error('Timed out');
};
const hash = input => createHash('sha256').update(input).digest('hex');

try {
  let status = control('/status');
  if (!status.bootId) { control('/boot'); }
  status = await until(() => { const s = control('/status'); return s.guestReady && s.attestation && s; }, 180);
  const manifest = JSON.parse(fs.readFileSync(resolve(lab, 'image/image-manifest.json')));
  const att = JSON.parse(fs.readFileSync(resolve(lab, 'boot-' + status.bootId, 'attestation.json')));
  assert.ok(verify(null, Buffer.from(JSON.stringify(att.attestation)), fs.readFileSync(resolve(lab, 'pki/launcher-ed25519.pub.pem')),
    Buffer.from(att.signature, 'base64')));
  assert.equal(att.attestation.kernelSha256, manifest.kernelSha256);
  assert.equal(att.attestation.initramfsSha256, manifest.initramfsSha256);
  assert.equal(att.attestation.devices.network, 'none');
  for (const [name, expected] of Object.entries(manifest.agentBundle.files)) {
    assert.equal(hash(execFileSync('git', ['show', manifest.agentBundle.aiitCommit + ':' + name])), expected, name);
  }
  const guest = control('/guest/status', {});
  log({ stage: 'image', bootId: status.bootId, aiitCommit: manifest.agentBundle.aiitCommit, treeSha256: manifest.agentBundle.treeSha256,
    kernelSha256: manifest.kernelSha256, initramfsSha256: manifest.initramfsSha256, network: att.attestation.devices.network,
    guestNode: guest.node, cacheMount: guest.cacheMount, bundleInGuest: guest.bundle });
  assert.equal(guest.bundle, manifest.agentBundle.treeSha256);

  const emp = await login(info, 'employee1@example.test');
  const it = await login(info, 'it1@example.test');
  if (!status.binding?.deviceId) {
    const issued = await it.post('/api/terminal/devices/enrollment-tokens', {
      expectedHostname: 'workstation-001', platform: 'linux', sbuId: emp.user.sbuId, assignedUserId: emp.user.id });
    assert.equal(issued.status, 201);
    const enrolled = control('/enroll', { enrollmentToken: issued.data.enrollmentToken });
    assert.equal(enrolled.provision.ok, true);
  }
  const deviceId = (await until(() => { const b = control('/status').binding; return b?.deviceId && b; }, 30)).deviceId;
  log({ stage: 'enrolled', deviceId, sbuId: emp.user.sbuId, assignedUserId: emp.user.id, certUri: control('/status').binding.uri });

  const runManifest = async label => {
    const created = await it.post('/api/terminal/executions', { idempotencyKey: `2d2a-manifest-${label}-${Date.now()}`, deviceId,
      commandId: 'diag.system.cleanup_manifest', commandVersion: '1.1.0', parameters: { tempScope: 'aiit-agent-cache' },
      executionMode: 'MODE_B_IT_CONTROLLED', justification: 'Phase 2D.2A read-only manifest' });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    assert.equal(created.data.job.status, 'QUEUED', 'read-only diagnostic needs no approval');
    const job = await until(async () => { const j = (await it.get('/api/terminal/executions/' + created.data.job.id)).data.job;
      return ['SUCCEEDED', 'FAILED', 'BLOCKED', 'TIMED_OUT', 'CANCELLED'].includes(j.status) && j; }, 90);
    const report = JSON.parse(job.stdoutPreview.trim().split('\n').at(-1));
    log({ stage: 'manifest-' + label, jobId: job.id, status: job.status, exitCode: job.exitCode, verified: job.verification?.verified,
      outcome: report.outcome, files: report.files, bytes: report.bytes, excluded: report.excluded, scope: report.scope,
      before: report.before, projection: report.projection, limits: report.limits, manifestDigest: report.manifestDigest });
    return { job, report };
  };
  const first = await runManifest('empty');
  assert.equal(first.job.status, 'SUCCEEDED');
  assert.equal(first.report.outcome, 'NO_ELIGIBLE_FILES');

  const blocked = await it.post('/api/terminal/executions', { idempotencyKey: `2d2a-repair-${Date.now()}`, deviceId,
    commandId: 'repair.system.cleanup_approved_temp', commandVersion: '1.3.0',
    parameters: { tempScope: 'aiit-agent-cache', manifestDigest: first.report.manifestDigest }, executionMode: 'MODE_B_IT_CONTROLLED' });
  log({ stage: 'repair-refused-while-disabled', status: blocked.status, code: blocked.data.error?.code });
  assert.equal(blocked.status, 403);

  if (stageFault) {
    const empty = control('/guest/cache-observe', {});
    const size = empty.freeBytes - 4096;
    for (let remaining = size, i = 1; remaining > 0; i++) {
      const bytes = Math.min(524288, remaining);
      const receipt = control('/guest/cache-write', { name: 'entry-' + String(i).padStart(3, '0') + '.bin', bytes });
      assert.equal(receipt.result, 'written');
      remaining -= bytes;
    }
    const staged = control('/guest/cache-observe', {});
    log({ stage: 'fault-staged', quotaBytes: staged.quotaBytes, freeBytes: staged.freeBytes, probe: staged.probe.result,
      entries: staged.entries.map(e => ({ name: e.name, bytes: e.bytes, uid: e.uid, nlink: e.nlink })), directory: staged.directory });
    const incident = await until(async () => { const item = (await it.get('/api/device-health')).data.items?.find(d => d.deviceId === deviceId);
      return item?.incident?.investigation === 'IT_REQUIRED' && item; }, 240);
    log({ stage: 'incident', incidentId: incident.incident.id, status: incident.status, candidate: incident.incident.candidate,
      findings: incident.incident.findings, routing: incident.incident.routing });
    const second = await runManifest('fault');
    assert.equal(second.report.outcome, 'NO_ELIGIBLE_FILES', 'freshly written entries are not eligible for 24 hours');
    const request = await it.post(`/api/terminal/incidents/${incident.incident.id}/repair-request`,
      { manifestDigest: second.report.manifestDigest, justification: 'Readiness probe: must be refused' });
    log({ stage: 'incident-repair-request-refused', status: request.status, code: request.data.error?.code });
    assert.ok(request.status >= 400);
  }
  const counts = (await it.get('/api/terminal/executions')).data.items;
  log({ stage: 'boundary', repairJobs: counts.filter(j => j.commandId.startsWith('repair.')).length,
    repairDispatched: counts.filter(j => j.commandId.startsWith('repair.') && j.startedAt).length });
} finally {
  fs.writeFileSync(resolve(lab, 'native-readonly.json'), JSON.stringify(out, null, 1) + '\n');
}
