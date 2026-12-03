import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash, verify } from 'node:crypto';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const lab=process.argv[2];
assert.match(lab??'', /^\/(?:private\/)?tmp\/aiit-persistent\.[A-Za-z0-9]+$/);
const command=process.argv[3];
assert.ok(['stage','capture','resume'].includes(command));
const {login,psql,sleep}=await import(pathToFileURL(resolve(process.argv[4],'aiit-client.mjs')));
const info=JSON.parse(fs.readFileSync(resolve(lab,'aiit-instance.json')));
assert.equal(info.publicUrl,'http://127.0.0.1:13972');
const control=(route,body)=>JSON.parse(execFileSync('curl',['-fsS','--max-time','70','--unix-socket',resolve(lab,'control.sock'),
  ...(body?['-H','content-type: application/json','-d','@-']:[]),'http://localhost'+route],{input:body?JSON.stringify(body):'',encoding:'utf8'}));
async function until(fn,seconds=85) {
  for(const end=Date.now()+seconds*1000;Date.now()<end;){
    const result=await fn();
    if(result) return result;
    await sleep(750);
  }
  throw Error('Readiness deadline exceeded');
}
const read=sql=>JSON.parse(psql(info,'BEGIN READ ONLY; '+sql+'; COMMIT;').split('\n').find(line=>line.startsWith('{')));
const emp=await login(info,'employee1@example.test');
const it=await login(info,'it1@example.test');
const status=await until(()=>{const s=control('/status');return s.guestReady&&s.attestation&&s;});
const bootId=status.bootId;
const boot=JSON.parse(fs.readFileSync(resolve(lab,'boot-'+bootId,'attestation.json')));
assert.ok(verify(null,Buffer.from(JSON.stringify(boot.attestation)),fs.readFileSync(resolve(lab,'pki/launcher-ed25519.pub.pem')),Buffer.from(boot.signature,'base64')));
assert.equal(boot.attestation.devices.network,'none');
for(const [name,pin] of [['kernel',boot.attestation.kernelSha256],['initramfs.gz',boot.attestation.initramfsSha256]]) {
  assert.equal(createHash('sha256').update(fs.readFileSync(resolve(lab,'boot-'+bootId,'sealed',name))).digest('hex'),pin);
}
if(!status.binding) {
  if(command==='stage') {
    const enrollment=await it.post('/api/terminal/devices/enrollment-tokens',{expectedHostname:'workstation-001',platform:'linux',
      sbuId:emp.user.sbuId,assignedUserId:emp.user.id});
    assert.equal(enrollment.status,201);
    assert.equal(control('/enroll',{enrollmentToken:enrollment.data.enrollmentToken}).provision.ok,true);
  } else {
    assert.equal(control('/resume',{}).ok,true);
  }
}
const binding=await until(()=>{const s=control('/status');return s.binding?.deviceId&&s.binding;});
const deviceId=binding.deviceId;
assert.match(deviceId,/^device-[a-f0-9-]{36}$/);
const db=()=>read(`SELECT json_build_object('system',(SELECT system_identifier::text FROM pg_control_system()),
  'device',(SELECT json_build_object('assigned',"assignedUserId",'sbu',"sbuId",'incident',capabilities #>> '{storageHealth,incident,id}') FROM "ManagedDevice" WHERE id='${deviceId}'),
  'incidentAudits',(SELECT count(*) FROM "AuditLog" WHERE action='ENDPOINT_STORAGE_INCIDENT_OPENED' AND "resourceId"='${deviceId}'),
  'repairs',(SELECT count(*) FROM "TerminalExecutionJob" WHERE "commandId" LIKE 'repair.%'),
  'dispatched',(SELECT count(*) FROM "TerminalExecutionJob" WHERE "commandId" LIKE 'repair.%' AND "dispatchedEnvelope" IS NOT NULL),
  'approvals',(SELECT count(*) FROM "Approval" WHERE "actionType" LIKE '%TERMINAL%'))`);
const readback=()=>control('/guest/cache-observe',{});
const trace=async()=>{
  const created=await until(async()=>{
    const result=await it.post('/api/terminal/executions',{deviceId,commandId:'diag.system.cleanup_manifest',commandVersion:'1.1.0',
    parameters:{tempScope:'aiit-agent-cache'},executionMode:'MODE_B_IT_CONTROLLED',idempotencyKey:'m9e4-manifest-'+bootId,
    justification:'Read-only persistent lab manifest.'});
    if (result.status===409 && ['DEVICE_CONCURRENCY_LIMIT','DEVICE_OFFLINE'].includes(result.data.error?.code)) return null;
    return result;
  });
  assert.equal(created.status,201,JSON.stringify(created.data.error));
  const job=await until(async()=>{const x=(await it.get('/api/terminal/executions/'+created.data.job.id)).data.job;return x?.finishedAt&&x;});
  assert.equal(job.status,'SUCCEEDED',job.stderrPreview);
  assert.equal(job.verification.verified,true);
  const r=JSON.parse(job.stdoutPreview.trim().split('\n').at(-1));
  return {jobId:job.id,status:job.status,verified:job.verification.verified,outcome:r.outcome,limits:r.limits,
    excluded:r.excluded,before:r.before,projection:r.projection,manifestDigest:r.manifestDigest};
};
const dbBaseline=db();
assert.equal(dbBaseline.device.assigned,emp.user.id);
assert.equal(dbBaseline.device.sbu,emp.user.sbuId);
const stagedPath=resolve(lab,'staged-readback.json');
const idPath=resolve(lab,'database-owner.json');
const owned=JSON.parse(fs.readFileSync(idPath));
assert.equal(dbBaseline.system,owned.id);
const stageBaseline=()=>{
  const result=readback();
  assert.equal(result.mount.fstype,'ext4');
  return result;
};
if(command!=='resume') {
  let bytes, fault;
  if (command==='stage') {
  const empty=stageBaseline();
  assert.equal(empty.entries.length,0);
  await until(async()=> (await emp.get('/api/device-health')).data.items.some(x=>x.deviceId===deviceId&&x.status==='HEALTHY'));
  fs.writeFileSync(resolve(lab,'repair-policy.json'),JSON.stringify({
    scopedActivations:['repair.system.cleanup_approved_temp@1.3.0@'+deviceId],highSeverityRepairAllowlist:[],
  }),{mode:0o600});
  assert.equal(control('/guest/ballast',{}).ok,true);
  const room=readback();
  bytes=room.freeBytes-12*1024;
  assert.ok(bytes>512*1024&&bytes<=1024*1024);
  for(let remaining=bytes,i=1;remaining>0;i++){
    const count=Math.min(remaining,512*1024);
    assert.equal(control('/guest/cache-write',{name:'entry-00'+i+'.bin',bytes:count}).result,'written');
    remaining-=count;
  }
  fault=readback();
  assert.equal(fault.probe.result,'ENOSPC');
  assert.equal(fault.control.sha256,empty.control.sha256);
  assert.equal(fault.entries.reduce((n,e)=>n+e.bytes,0),bytes);

  } else {
    fault=stageBaseline();
    assert.equal(fault.entries.length,2);
    assert.equal(fault.probe.result,'ENOSPC');
    const seed=createHash('sha256').update('control:'+bootId).digest();
    assert.equal(fault.control.sha256,createHash('sha256').update(Buffer.concat(Array(512).fill(seed))).digest('hex'));
    bytes=fault.entries.reduce((n,e)=>n+e.bytes,0);
    assert.equal(bytes,773120);
  }
  assert.ok((fault.freeBytes+bytes)/fault.quotaBytes>0.01);
  await until(async()=> (await emp.get('/api/device-health')).data.items.some(x=>x.deviceId===deviceId&&x.status==='ACTIONABLE'));
  const manifest=await trace();
  assert.equal(manifest.excluded.tooRecent,fault.entries.length);
  const state=db();
  assert.equal(state.incidentAudits,1);
  assert.deepEqual([state.repairs,state.dispatched,state.approvals],[0,0,0]);
  const eligible=new Date(Math.ceil(Math.max(...fault.entries.map(e=>Number(e.ctimeNs)/1e6)))+86400000).toISOString();
  const output={bootId,deviceId,fault,state,eligible,manifest,projectedFreeRatio:(fault.freeBytes+bytes)/fault.quotaBytes};
  fs.writeFileSync(stagedPath,JSON.stringify(output,null,2),{flag:'wx',mode:0o600});
  console.log(JSON.stringify(output));
  assert.equal(control('/halt',{}).halted,true);
} else {
  const before=JSON.parse(fs.readFileSync(stagedPath));
  assert.equal(deviceId,before.deviceId);
  assert.notEqual(bootId,before.bootId);
  const persisted=readback();
  assert.equal(persisted.mount.fstype,'ext4');
  assert.equal(persisted.probe.result,'ENOSPC');
  assert.equal(persisted.freeBytes,before.fault.freeBytes);
  assert.equal(persisted.control.sha256,before.fault.control.sha256);
  const identity=f=>f.entries.map(({name,ino,bytes,sha256,ctimeNs,mtimeNs})=>({name,ino,bytes,sha256,ctimeNs,mtimeNs}));
  assert.deepEqual(identity(persisted),identity(before.fault));
  const manifest=await trace();
  assert.equal(manifest.excluded.tooRecent,persisted.entries.length);
  const after=db();
  assert.deepEqual(after,before.state);
  console.log(JSON.stringify({bootId,deviceId,persisted:true,files:identity(persisted),eligible:before.eligible,manifest,after}));
}
