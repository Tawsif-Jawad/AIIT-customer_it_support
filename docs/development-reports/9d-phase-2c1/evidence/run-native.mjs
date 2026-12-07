import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash, verify } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const lab = process.env.AIIT_2C1_LAB;
assert.match(lab ?? '', /^\/tmp\/aiit-2c1\.[A-Za-z0-9]+$/);
const helper = resolve('../m9d-reviewer-workspace/socc/live-lab/endpoint/aiit-client.mjs');
const { login, psql, sleep } = await import(pathToFileURL(helper));
const info = JSON.parse(fs.readFileSync(resolve(lab, 'aiit-instance.json')));
assert.equal(info.publicUrl, 'http://127.0.0.1:13963');
const db = new URL(info.databaseUrl);
assert.equal(db.hostname, '127.0.0.1');
assert.notEqual(db.port, '59570');
const control = (route, body) => JSON.parse(execFileSync('curl', [
  '-fsS', '--max-time', '60', '--unix-socket', resolve(lab, 'control.sock'),
  ...(body ? ['-H', 'content-type: application/json', '-d', '@-'] : []), 'http://localhost' + route,
], { input: body ? JSON.stringify(body) : '', encoding: 'utf8' }));
const read = sql => JSON.parse(psql(info, 'BEGIN READ ONLY; ' + sql + '; COMMIT;').split('\n').find(line => line.startsWith('{')));
const log = value => console.log(JSON.stringify(value));
async function until(check, seconds = 70) {
  for (const deadline = Date.now() + seconds * 1000; Date.now() < deadline;) {
    const value = await check();
    if (value) return value;
    await sleep(750);
  }
  throw new Error('Timed out waiting for native validation condition');
}
const status = await until(() => { const s = control('/status'); return s.guestReady && s; });
const {bootId} = status;
const manifest = JSON.parse(fs.readFileSync(resolve(lab, 'image/image-manifest.json')));
const hash = input => createHash('sha256').update(input).digest('hex');
const attestation = JSON.parse(fs.readFileSync(resolve(lab, 'boot-' + bootId, 'attestation.json')));
assert.ok(verify(null, Buffer.from(JSON.stringify(attestation.attestation)), fs.readFileSync(resolve(lab, 'pki/launcher-ed25519.pub.pem')),
  Buffer.from(attestation.signature, 'base64')));
assert.equal(attestation.attestation.devices.network, 'none');
assert.equal(attestation.attestation.sealedImmutable, true);
assert.equal(attestation.attestation.remeasuredAfterStart, true);
assert.equal(attestation.attestation.kernelSha256, manifest.kernelSha256);
assert.equal(attestation.attestation.initramfsSha256, manifest.initramfsSha256);
for (const [name, expected] of Object.entries({ kernel: manifest.kernelSha256, 'initramfs.gz': manifest.initramfsSha256 })) {
  assert.equal(hash(fs.readFileSync(resolve(lab, 'boot-' + bootId, 'sealed', name))), expected);
}
for (const [name, expected] of Object.entries(manifest.agentBundle.files)) {
  assert.equal(hash(execFileSync('git', ['show', manifest.agentBundle.aiitCommit + ':' + name])), expected);
}
log({ stage: 'image', bootId, ...attestation.attestation.devices, commit: manifest.agentBundle.aiitCommit,
  kernelSha256: manifest.kernelSha256, initramfsSha256: manifest.initramfsSha256, treeSha256: manifest.agentBundle.treeSha256 });
const emp = await login(info, 'employee1@example.test');
const it = await login(info, 'it1@example.test');
if (!status.binding) {
  const issued = await it.post('/api/terminal/devices/enrollment-tokens', {
    expectedHostname: 'workstation-001', platform: 'linux', sbuId: emp.user.sbuId, assignedUserId: emp.user.id,
  });
  assert.equal(issued.status, 201);
  const enrolled = control('/enroll', {enrollmentToken: issued.data.enrollmentToken});
  assert.equal(enrolled.provision.ok, true);
}
const binding = await until(() => { const b = control('/status').binding; return b?.deviceId && b; }, 15);
const deviceId = binding.deviceId;
assert.match(deviceId, /^device-[a-f0-9-]{36}$/);
const enrolledDevice = read(`SELECT json_build_object('assignedUserId',"assignedUserId",'sbuId',"sbuId",'status',status)
  FROM "ManagedDevice" WHERE id='${deviceId}'`);
assert.deepEqual(enrolledDevice, {assignedUserId:emp.user.id,sbuId:emp.user.sbuId,status:'ONLINE'});
execFileSync('openssl', ['verify','-purpose','sslclient','-CAfile',resolve(lab,'pki/terminal-ca.pem'),
  resolve(lab,'boot-'+bootId,'device.pem')], {stdio:'pipe'});
const edge = () => read(`SELECT json_build_object('repairJobs',(SELECT count(*) FROM "TerminalExecutionJob" WHERE "commandId" LIKE 'repair.%'),
  'repairDispatches',(SELECT count(*) FROM "TerminalExecutionJob" WHERE "commandId" LIKE 'repair.%' AND "dispatchedEnvelope" IS NOT NULL),
  'terminalApprovals',(SELECT count(*) FROM "Approval" WHERE "actionType" LIKE '%TERMINAL%'))`);
const boundary = edge();
assert.deepEqual(boundary, {repairJobs:0, repairDispatches:0, terminalApprovals:0});
const view = async () => (await emp.get('/api/device-health')).data.items?.find(item => item.deviceId === deviceId);
const resume = process.env.AIIT_2C1_RESUME === '1';
if (resume) {
  const item = await view();
  assert.equal(item?.status, 'ACTIONABLE');
  assert.equal(control('/guest/cache-observe', {}).probe.result, 'ENOSPC');
} else {
  const healthy = await until(async () => { const item = await view(); return item?.status === 'HEALTHY' && item; });
  const empty = control('/guest/cache-observe', {});
  assert.equal(empty.quotaBytes, 4194304);
  assert.equal(empty.entries.length, 0);
  const complaints = () => read(`SELECT json_build_object('tickets',count(*)) FROM "Ticket" WHERE "requesterId"='FIC-001'`).tickets;
  const ticketsBefore = complaints();
  log({stage:'healthy', deviceId, status: healthy.status, lastObservedAt: healthy.lastObservedAt, freeBytes: empty.freeBytes, ticketsBefore});
  const size = empty.freeBytes - 4096;
  for (let remaining = size, i = 1; remaining > 0; i++) {
    const bytes = Math.min(524288, remaining);
    const receipt = control('/guest/cache-write', {name:'entry-' + String(i).padStart(3, '0') + '.bin', bytes});
    assert.equal(receipt.result, 'written');
    remaining -= bytes;
  }
  const staged = control('/guest/cache-observe', {});
  assert.equal(staged.freeBytes, 4096);
  assert.equal(staged.probe.result, 'ENOSPC');
  assert.equal(staged.entries.reduce((sum, e) => sum + e.bytes, 0), size);
  assert.equal(staged.control.sha256, empty.control.sha256);
  assert.equal(staged.mount.mountId, empty.mount.mountId);
  log({stage:'fault', quotaBytes: staged.quotaBytes, freeBytes:staged.freeBytes, probe:staged.probe.result, filledBytes:size});

  const incident = await until(async () => { const item = await view(); return item?.status === 'ACTIONABLE' && item; });
  assert.match(incident.incident.id, /^[a-f0-9-]{36}$/);
  const notices = async () => (await emp.get('/api/notifications')).data.items.filter(item => item.id === incident.incident.id);
  const messages = await notices();
  assert.equal(messages.length, 1);
  assert.equal(messages[0].channel, 'IN_APP_ONLY');
  assert.equal(messages[0].ticketId, null);
  assert.equal(complaints(), ticketsBefore);
  const repeated = await until(async () => {
    const item = await view();
    return Date.parse(item?.lastObservedAt) - Date.parse(incident.lastObservedAt) >= 17_000 && item;
  }, 45);
  assert.equal(repeated.incident.id, incident.incident.id);
  assert.equal((await notices()).length, 1);
  const durable = read(`SELECT json_build_object('incidents',(SELECT count(*) FROM "AuditLog"
    WHERE action='ENDPOINT_STORAGE_INCIDENT_OPENED' AND "resourceId"='${deviceId}'),
    'notificationJobs',(SELECT count(*) FROM "NotificationJob" WHERE "notificationId"='${incident.incident.id}'))`);
  assert.deepEqual(durable, {incidents:1,notificationJobs:0});
  assert.equal(complaints(), ticketsBefore);
  log({stage:'automatic', initial:incident, later:repeated, notificationCount:messages.length,
    notificationChannel:messages[0].channel, ticketsBefore, ticketsAfter:complaints(), ...durable});

}

const catalog = (await emp.get('/api/catalog')).data;
const category = (catalog.items || catalog.categories || catalog).find(item => item.id === 'cat-hardware-incident');
assert.ok(category);
const form = {};
for (const field of category.formSchema || []) {
  if (field.required) form[field.key] = field.options?.[0] ?? (field.type === 'boolean' ? false : 'Office');
}
let opened;
if (!resume) {
  opened = await emp.post('/api/tickets', {title:'My app cannot save files to its local cache',
    description:'I cannot save new items and the app says its local cache is full.',
    serviceCategoryId:category.id, severity:'HIGH', customFormPayload:form});
  assert.equal(opened.status,201,JSON.stringify(opened.data.error));
}
const ticket = opened?.data.ticket || read(`SELECT json_build_object('id',id,'severity',severity) FROM "Ticket"
  WHERE title='My app cannot save files to its local cache' AND "requesterId"='FIC-001'`);
const ticketId = ticket.id;
assert.equal(ticket.severity,'HIGH');
assert.match(ticketId,/^ticket-[a-f0-9-]{36}$/);
const runKey = Date.now();
const evidence = [];
for (const commandId of ['diag.system.disk_storage', 'diag.system.approved_cache_capacity']) {
  const queued = await it.post('/api/terminal/executions', {ticketId,deviceId,commandId,commandVersion:'1.0.0',
    executionMode:'MODE_B_IT_CONTROLLED', parameters:{}, idempotencyKey:'2c1-' + runKey + '-' + commandId,
    justification:'Collect read-only native storage evidence.'});
  assert.equal(queued.status,201,JSON.stringify(queued.data.error));
  const id = queued.data.job.id;
  assert.match(id,/^exec-[a-f0-9-]{36}$/);
  const persisted = await until(() => {
    const state = read(`SELECT json_build_object('job',(SELECT to_jsonb(j) FROM "TerminalExecutionJob" j WHERE id='${id}'),
      'device',(SELECT to_jsonb(d) FROM "ManagedDevice" d WHERE id='${deviceId}'))`);
    return state.job?.finishedAt && state;
  });
  assert.equal(persisted.job.status,'SUCCEEDED');
  assert.equal(persisted.device.id,deviceId);
  assert.equal(persisted.job.dispatchedEnvelope.deviceId,deviceId);
  assert.equal(persisted.job.dispatchedEnvelope.commandId,commandId);
  assert.match(persisted.job.dispatchedEnvelope.signature,/^[a-f0-9]{64}$/);
  assert.match(persisted.job.verification.details.storageEvidenceSeal,/^[a-f0-9]{64}$/);
  const ageMs = Date.now() - Date.parse(persisted.job.finishedAt);
  assert.ok(ageMs >= 0 && ageMs < 30_000);
  const audit = read(`SELECT json_build_object('events',json_agg(action ORDER BY "createdAt")) FROM "AuditLog" WHERE "resourceId"='${id}'`);
  assert.ok(audit.events.includes('TERMINAL_EXECUTION_SUCCEEDED'));
  evidence.push({jobId:id,commandId,ageMs,output: commandId.endsWith('disk_storage')
    ? persisted.job.stdoutPreview.split('\n').find(row=>row.endsWith(' /var/lib/aiit-agent/tmp'))
    : JSON.parse(persisted.job.stdoutPreview), audit:audit.events});
}
const response = await it.post('/api/terminal/ai/troubleshoot', {ticketId,autoExecute:false});
assert.equal(response.status,200);
const {plan,storageAdvisory,job,approval} = response.data;
assert.equal(plan.canAutoExecuteDiagnostic,false);
assert.equal(plan.recommendedRepair,null);
assert.equal(storageAdvisory.assessment,'MANAGED_CACHE_FILESYSTEM_LOW_SPACE');
assert.equal(storageAdvisory.candidate.runbookId,'repair.system.cleanup_approved_temp');
assert.equal(storageAdvisory.candidate.version,'1.0.0');
assert.equal(storageAdvisory.candidate.eligibility,'POLICY_RESTRICTED');
assert.equal(storageAdvisory.dispatchAllowed,false);
for (const result of evidence) {
  assert.equal(storageAdvisory.evidence.find(item => item.jobId === result.jobId)?.trust,'SEALED');
}
assert.equal(job,null);
assert.equal(approval,null);
assert.deepEqual(edge(),boundary);
log({stage:'advisory', ticketId, severity:'HIGH', evidence, storageAdvisory, boundary});
