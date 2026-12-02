import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash, verify } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const root = process.env.M9D_LAB;
assert.ok(root);
const work = resolve(root, '../m9d-reviewer-workspace');
const {login, psql} = await import(pathToFileURL(resolve(work,'socc/live-lab/endpoint/aiit-client.mjs')));
const info = JSON.parse(fs.readFileSync(resolve(root,'aiit-instance.json')));
assert.equal(info.publicUrl,'http://127.0.0.1:13962');
assert.equal(new URL(info.databaseUrl).host,'127.0.0.1:59570');
const call = (route, body) => JSON.parse(execFileSync('curl',[
  '-fsS','--max-time','15','--unix-socket',resolve(root,'control.sock'),
  ...(body ? ['-H','content-type: application/json','-d',JSON.stringify(body)] : []),
  'http://localhost'+route,
],{encoding:'utf8'}));
const read = sql => JSON.parse(psql(info,'BEGIN READ ONLY; '+sql+'; COMMIT;').split('\n').find(line=>line.startsWith('{')));
const status = call('/status');
assert.equal(status.guestReady,true);
const bootId=status.bootId;
assert.equal(bootId,'7e1074ee58660d58598e3356ede4770e');
const deviceId=status.binding.deviceId;
assert.match(deviceId,/^device-[a-f0-9-]{36}$/);
const a=JSON.parse(fs.readFileSync(resolve(root,'boot-'+bootId,'attestation.json')));
assert.ok(verify(null,Buffer.from(JSON.stringify(a.attestation)),fs.readFileSync(resolve(root,'pki/launcher-ed25519.pub.pem')),Buffer.from(a.signature,'base64')));
const digest=createHash('sha256').update(fs.readFileSync(resolve(root,'boot-'+bootId,'sealed/initramfs.gz'))).digest('hex');
assert.equal(digest,a.attestation.initramfsSha256);
assert.equal(a.attestation.devices.network,'none');
assert.equal(a.attestation.sealedImmutable,true);
assert.equal(a.attestation.remeasuredAfterStart,true);
const boundary=()=>read(`SELECT json_build_object('authorizations',(SELECT count(*) FROM "TerminalAutonomousAuthorization"),'repairs',(SELECT count(*) FROM "TerminalExecutionJob" WHERE "commandId" LIKE 'repair.%' AND "dispatchedEnvelope" IS NOT NULL),'online',(SELECT status='ONLINE' AND now()-"lastHeartbeatAt"<interval '30 seconds' AND "assignedUserId"='FIC-001' FROM "ManagedDevice" WHERE id='${deviceId}'))`);
const before=boundary();
assert.deepEqual(before,{authorizations:0,repairs:0,online:true});
const prior=call('/guest/cache-observe',{});
assert.equal(prior.quotaBytes,4194304);
if (prior.freeBytes===200704) {
  assert.equal(prior.entries.length,8);
  assert.equal(prior.healthy,true);
  const receipt=call('/guest/cache-write',{name:'entry-009.bin',bytes:196608});
  assert.equal(receipt.result,'written');
} else {
  assert.equal(prior.freeBytes,4096);
  assert.equal(prior.probe.result,'ENOSPC');
}
assert.equal(prior.bootId,bootId);
const staged=call('/guest/cache-observe',{});
assert.equal(staged.mount.mountId,prior.mount.mountId);
assert.equal(staged.control.sha256,prior.control.sha256);
assert.equal(staged.freeBytes,4096);
assert.equal(staged.entries.length,9);
assert.equal(staged.entries.find(x=>x.name==='entry-009.bin')?.bytes,196608);
assert.equal(staged.probe.result,'ENOSPC');
assert.equal(staged.healthy,false);
console.log(JSON.stringify({stage:'native-fault',bootId,deviceId,initramfsSha256:digest,
  freeBefore:prior.freeBytes,freeAfter:staged.freeBytes,quota:staged.quotaBytes,probe:staged.probe.result,controlUnchanged:true,boundary:before}));

const emp=await login(info,'employee1@example.test');
const it=await login(info,'it1@example.test');
assert.equal(emp.user.id,'FIC-001');
assert.equal(it.user.roleName,'IT_ADMIN');
const catalog=(await emp.get('/api/catalog')).data;
const categories=catalog.items||catalog.categories||catalog;
const cat=categories.find(c=>c.id==='cat-socc-endpoint-health') ??
  categories.find(c=>/hardware|device|computer/i.test(c.name||c.slug));
assert.ok(cat);
const form={};
for(const field of cat.formSchema||[]) {
  if(field.required) form[field.key]=field.options?.find(v=>/disk|storage/i.test(v)) ?? field.options?.[0] ?? (field.type==='boolean' ? false : 'Office');
}
const existing=read(`SELECT json_build_object('id',max(id),'count',count(*)) FROM "Ticket"
  WHERE title='My app cannot save files to its local cache' AND "requesterId"='FIC-001'`);
assert.ok(existing.count<=1);
let ticketId=existing.id;
if (!ticketId) {
  const opened=await emp.post('/api/tickets',{title:'My app cannot save files to its local cache',
    description:'The app says its local cache is full when I try to save a new item.',serviceCategoryId:cat.id,severity:'MEDIUM',customFormPayload:form});
  assert.equal(opened.status,201,JSON.stringify(opened.data.error));
  ticketId=opened.data.ticket.id;
}
assert.match(ticketId,/^ticket-[a-f0-9-]{36}$/);
const proposed=await it.post('/api/terminal/ai/troubleshoot',{ticketId,autoExecute:false});
assert.equal(proposed.status,200);
const plan=proposed.data.plan;
assert.equal(plan.matchedDevice.id,deviceId);
if (plan.recommendedDiagnostic) assert.equal(plan.recommendedDiagnostic.commandId,'diag.system.disk_storage');
else assert.equal(plan.escalationRecommended,true);
console.log(JSON.stringify({stage:'plan',ticketId,diagnostic:plan.recommendedDiagnostic,repair:plan.recommendedRepair,
  classification:plan.aiClassification,escalation:plan.escalationRecommended,explanation:plan.explanation}));

const key='m9d-2b-read-'+ticketId;
let {id}=read(`SELECT json_build_object('id',(SELECT id FROM "TerminalExecutionJob" WHERE "idempotencyKey"='${key}'))`);
if (!id) {
  const jobRequest=await it.post('/api/terminal/executions',{ticketId,deviceId,commandId:'diag.system.disk_storage',
    commandVersion:'1.0.0',parameters:{},idempotencyKey:key,
    executionMode:'MODE_B_IT_CONTROLLED',justification:'Read disk capacity for the employee cache space report.'});
  assert.equal(jobRequest.status,201,JSON.stringify(jobRequest.data.error));
  id=jobRequest.data.job.id;
}
assert.match(id,/^exec-[a-f0-9-]{36}$/);
let job;
for(let attempt=0;attempt<40;attempt++){
  job=(await it.get('/api/terminal/executions/'+id)).data.job;
  if(job?.finishedAt) break;
  await delay(500);
}
assert.equal(job?.status,'SUCCEEDED');
assert.equal(job.exitCode,0);
const mountRow=job.stdoutPreview.split('\n').find(l=>l.endsWith(' /var/lib/aiit-agent/tmp'));
assert.ok(mountRow);
assert.match(mountRow,/(?:99|100)%/);
const wire=read(`SELECT json_build_object('signed',("dispatchedEnvelope"->>'signature') IS NOT NULL,'device',"dispatchedEnvelope"->>'deviceId','command',"dispatchedEnvelope"->>'commandId') FROM "TerminalExecutionJob" WHERE id='${id}'`);
assert.deepEqual(wire,{signed:true,device:deviceId,command:'diag.system.disk_storage'});
const after=boundary();
assert.deepEqual(after,before);
if (plan.recommendedRepair) assert.equal(plan.recommendedRepair.requiresApproval,true);
console.log(JSON.stringify({stage:'diagnosis',ticketId,jobId:id,status:job.status,mountRow,wire,
  recommendation:plan.recommendedRepair,stop:'BEFORE_REPAIR_AUTHORIZATION',boundary:after}));
