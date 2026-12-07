import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { verifyStorageEvidence } from '../../../../apps/api/src/terminal-service.ts';
import { evaluateStorageAdvisory, DISK_CAPACITY } from '../../../../apps/api/src/storage-advisory.ts';

const lab = resolve(process.env.M9D_LAB || '');
const { login, psql, sleep } = await import(pathToFileURL(resolve(lab, '../m9d-reviewer-workspace/socc/live-lab/endpoint/aiit-client.mjs')));
const info = JSON.parse(fs.readFileSync(resolve(lab, 'aiit-instance.json')));
assert.equal(info.publicUrl, 'http://127.0.0.1:13962');
assert.equal(new URL(info.databaseUrl).host, '127.0.0.1:59570');
const call = (route, post = false) => JSON.parse(execFileSync('curl', [
  '-fsS', '--max-time', '10', '--unix-socket', resolve(lab, 'control.sock'),
  ...(post ? ['-H', 'content-type: application/json', '-d', '{}'] : []), 'http://localhost' + route,
], { encoding: 'utf8' }));
const status = call('/status');
assert.equal(status.bootId, '7e1074ee58660d58598e3356ede4770e');
assert.equal(status.guestReady, true);
const deviceId = status.binding.deviceId;
assert.match(deviceId, /^device-[a-f0-9-]{36}$/);
const ticketId = 'ticket-26271afb-ed71-4f9a-a6ba-0f77078c4823';
const read = sql => JSON.parse(psql(info, 'BEGIN READ ONLY; ' + sql + '; COMMIT;').split('\n').find(line => line.startsWith('{')));
const boundary = () => read(`SELECT json_build_object(
  'authorizations',(SELECT count(*) FROM "TerminalAutonomousAuthorization"),
  'repairs',(SELECT count(*) FROM "TerminalExecutionJob" WHERE "commandId" LIKE 'repair.%' AND "dispatchedEnvelope" IS NOT NULL))`);
const before = boundary();
assert.deepEqual(before, { authorizations: 0, repairs: 0 });
const snapshot = call('/guest/cache-observe', true);
assert.equal(snapshot.freeBytes, 4096);
assert.equal(snapshot.probe.result, 'ENOSPC');

const it = await login(info, 'it1@example.test');
const priorPlanner = await it.post('/api/terminal/ai/troubleshoot', {ticketId, autoExecute: false});
assert.equal(priorPlanner.status, 200);
const { selectionMechanism, aiProvider, aiClassification, recommendedRepair, canAutoExecuteDiagnostic } = priorPlanner.data.plan;
assert.equal(recommendedRepair, null);
assert.equal(canAutoExecuteDiagnostic, false);
const key = 'm9d-2c-retained-' + ticketId;
const existing = read(`SELECT json_build_object('id',(SELECT id FROM "TerminalExecutionJob" WHERE "idempotencyKey"='${key}'))`);
let { id } = existing;
if (!id) {
  const response = await it.post('/api/terminal/executions', {
    ticketId, deviceId, commandId: DISK_CAPACITY, commandVersion: '1.0.0',
    parameters: {}, idempotencyKey: key, executionMode: 'MODE_B_IT_CONTROLLED',
    justification: 'Recheck the existing employee storage complaint with read-only disk capacity.',
  });
  assert.equal(response.status, 201);
  id = response.data.job.id;
}
assert.match(id, /^exec-[a-f0-9-]{36}$/);
let job;
for (let attempt = 0; attempt < 40; attempt++) {
  job = read(`SELECT to_jsonb(j) FROM "TerminalExecutionJob" j WHERE id='${id}'`);
  if (job.finishedAt) break;
  await sleep(500);
}
const { ticket, device } = read(`SELECT json_build_object(
  'ticket',(SELECT to_jsonb(t) FROM "Ticket" t WHERE id='${ticketId}'),
  'device',(SELECT to_jsonb(d) FROM "ManagedDevice" d WHERE id='${deviceId}' AND now()-"lastHeartbeatAt"<interval '30 seconds'))`);
assert.equal(ticket.severity, 'HIGH');
assert.equal(device?.status, 'ONLINE');
assert.equal(verifyStorageEvidence(job, device, true), 'LEGACY');
const evaluate = () => evaluateStorageAdvisory(ticket, device, [job],
  (item, endpoint) => verifyStorageEvidence(item, endpoint, true), false, Date.parse(job.finishedAt));
const advisory = evaluate();
assert.deepEqual(advisory, evaluate());
assert.equal(advisory.assessment, 'FILESYSTEM_PRESSURE_CONFIRMED_AFFECTED_PATH_UNCONFIRMED');
assert.equal(advisory.candidate, null);
assert.deepEqual(boundary(), before);
console.log(JSON.stringify({ bootId: status.bootId, freeBytes: snapshot.freeBytes, probe: snapshot.probe.result,
  duplicateDiagnosticReused: Boolean(existing.id), boundaryBefore: before, boundaryAfter: boundary(),
  priorPlanner: {selectionMechanism, aiProvider, aiClassification, recommendedRepair, canAutoExecuteDiagnostic}, advisory }, null, 2));
