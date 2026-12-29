import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash, verify } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const lab = process.env.AIIT_2C2_LAB;
assert.match(lab ?? '', /^\/tmp\/aiit-2c2\.[A-Za-z0-9]+$/);
const helper = resolve('../m9d-reviewer-workspace/socc/live-lab/endpoint/aiit-client.mjs');
const { login, psql, sleep } = await import(pathToFileURL(helper));
const info = JSON.parse(fs.readFileSync(resolve(lab, 'aiit-instance.json')));
assert.equal(info.publicUrl, 'http://127.0.0.1:13964');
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
const manifest = JSON.parse(fs.readFileSync(resolve(fs.readFileSync(resolve(lab,'source-image'),'utf8').trim(), 'image-manifest.json')));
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


const final = await until(async () => {
  const item = (await it.get('/api/device-health')).data.items?.find(row => row.deviceId === deviceId);
  return item?.incident?.investigation === 'IT_REQUIRED' && item;
});
assert.equal(final.incident.routing,'IT_ADMIN');
assert.deepEqual(final.incident.candidate,{runbookId:'repair.system.cleanup_approved_temp',version:'1.0.0',eligibility:'POLICY_RESTRICTED'});
assert.ok(final.incident.findings.some(row => row.usedPercent === 100));
assert.equal(final.incident.jobIds.length,2);
const result = [];
for (const [index,id] of final.incident.jobIds.entries()) {
  assert.match(id,/^exec-[a-f0-9-]{36}$/);
  const item = read(`SELECT json_build_object('job',(SELECT to_jsonb(j) FROM "TerminalExecutionJob" j WHERE id='${id}'),
    'events',(SELECT json_agg(action ORDER BY "createdAt") FROM "AuditLog" WHERE "resourceId"='${id}'))`);
  const j = item.job;
  assert.equal(j.deviceId,deviceId);
  assert.equal(j.commandId,['diag.system.disk_storage','diag.system.approved_cache_capacity'][index]);
  assert.equal(j.status,'SUCCEEDED');
  assert.equal(j.ticketId,null);
  assert.equal(j.approvalId,null);
  assert.equal(j.requestedByRole,'SYSTEM_SERVICE');
  assert.equal(j.executionMode,'MODE_A_AI_AUTOMATIC');
  assert.match(j.dispatchedEnvelope.signature,/^[a-f0-9]{64}$/);
  assert.match(j.verification.details.storageEvidenceSeal,/^[a-f0-9]{64}$/);
  assert.ok(item.events.includes('TERMINAL_JOB_DISPATCHED_TO_AGENT') && item.events.includes('TERMINAL_EXECUTION_SUCCEEDED'));
  result.push({jobId:id,commandId:j.commandId,finishedAt:j.finishedAt,signed:true,sealed:true,events:item.events,
    output:index===0?j.stdoutPreview.split('\n').find(row=>row.endsWith(' /var/lib/aiit-agent/tmp')):JSON.parse(j.stdoutPreview)});
}
const routed = (await it.get('/api/notifications')).data.items.filter(row=>row.id==='health-it-'+final.incident.id);
assert.equal(routed.length,1);
assert.equal(routed[0].recipientId,it.user.id);
assert.equal((await emp.get('/api/device-health')).data.items[0].incident.jobIds,undefined);
assert.equal(complaints(),ticketsBefore);
assert.deepEqual(edge(),boundary);
const aggregate = read(`SELECT json_build_object('jobs',(SELECT count(*) FROM "TerminalExecutionJob"),
  'routes',(SELECT count(*) FROM "AuditLog" WHERE action='PROACTIVE_STORAGE_ROUTED'),
  'notices',(SELECT count(*) FROM "Notification" WHERE id IN ('${final.incident.id}','health-it-${final.incident.id}')))`);
assert.deepEqual(aggregate,{jobs:2,routes:1,notices:2});
log({stage:'investigated',incident:final.incident,mode:'DETERMINISTIC_EVIDENCE',result,
  recipient:{id:it.user.id,sbuId:it.user.sbuId},aggregate,boundary:edge(),employeeTickets:complaints()});
