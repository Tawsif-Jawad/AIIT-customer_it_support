import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { test } from 'node:test';
import { cleanupPilot, reviewCleanupPilot } from '../packages/shared/src/cleanup-pilot-review.ts';
import { getRegistryCommand, listRegistryCommands } from '../packages/shared/src/command-registry.ts';

const keys=generateKeyPairSync('ed25519');
const observer=generateKeyPairSync('ed25519');
const now=Date.now();
const sha='a'.repeat(64);
const identity={device:cleanupPilot.device,employee:cleanupPilot.employee,image:cleanupPilot.image,
  enrollment:'fixture-enrollment',boot:'fixture-boot',os:'alpine-linux',arch:'aarch64'};
const mount={directory:cleanupPilot.directory,type:'tmpfs',target:'/tmp',mountId:'41',deviceNumber:'0:40',
  directoryInode:'11',uid:1000,mode:448,nested:false,bind:false};
const file={name:'aiit-synthetic-disposable-1',inode:'21',uid:1000,bytes:1024,sha256:sha};
const m={generator:'aiit-synthetic-cache-fixture@1.0.0',identity,mount,files:[{...file,createdAt:now-86_400_000}]};
const snapshot={identity,mount,measuredAt:now,controlDigest:sha,freeBytes:0,requiredFreeBytes:1024,
  files:[{...file,kind:'regular',links:1}]};
const seal=(value:unknown,key=keys.privateKey)=>{
  const payload=JSON.stringify(value);
  return {payload,signature:sign(null,Buffer.from(payload),key).toString('hex')};
};
function inputs(manifest=m, evidence=snapshot) {
  const signed=seal(manifest);
  return {manifest:signed,evidence:seal({...evidence,
    manifestDigest:createHash('sha256').update(signed.payload).digest('hex')},observer.privateKey),
  manifestKey:keys.publicKey,evidenceKey:observer.publicKey,enrollment:identity.enrollment,boot:identity.boot,now};
}
// Milestone 9B superseded the 9A reservation: 1.1.0 now has a reviewed Linux adapter, but it is still
// approval-gated, never AI-selectable, and only dispatchable without per-job approval through an
// owner-approved autonomous authorization (tests/terminal-native-endpoint.test.ts).
test('legacy version still requires approval and the pilot stays approval-gated and Linux-only',()=>{
  assert.equal(getRegistryCommand(cleanupPilot.commandId)?.version,'1.0.0');
  assert.equal(getRegistryCommand(cleanupPilot.commandId)?.requiresHumanApproval,true);
  const entry=getRegistryCommand(cleanupPilot.commandId,cleanupPilot.commandVersion);
  assert.equal(entry?.enabled,false,'superseded by the 1.3.0 quarantine design; shipped disabled');
  assert.equal(entry?.requiresHumanApproval,true);
  assert.equal(entry?.allowAiAutoSelection,false);
  assert.deepEqual(Object.keys(entry?.adapters??{}),['linux']);
  assert.equal(entry?.adapters.linux?.executable,'builtin:cleanup-pilot-v1');
  assert.ok(listRegistryCommands(true).some(row=>row.id===cleanupPilot.commandId&&row.version==='1.1.0'));
  assert.ok(!listRegistryCommands().some(row=>row.id===cleanupPilot.commandId&&row.version==='1.1.0'),'not offered while disabled');
});
test('a signed synthetic match produces a disabled proposal only',()=>{
  const result=reviewCleanupPilot(inputs());
  assert.equal(result.status,'BLOCKED');
  if(result.status==='BLOCKED') {
    assert.equal(result.eligibleFiles,1);
    assert.equal(result.eligibleBytes,1024);
    assert.equal(result.proposal.commandVersion,'1.1.0');
  }
});
test('mismatched or unsafe signed snapshots fail closed',()=>{
  for(const change of [
    {links:2},{kind:'symlink'},{kind:'socket'},{uid:0},{sha256:'b'.repeat(64)},
    {bytes:1025},{inode:'different'},{name:'../escape'},
  ]) {
    assert.equal(reviewCleanupPilot(inputs(m,{...snapshot,files:[{...snapshot.files[0],...change}]})).status,'REJECTED');
  }
  for(const change of [{mountId:'42'},{nested:true},{bind:true},{deviceNumber:'0:41'}]) {
    assert.equal(reviewCleanupPilot(inputs(m,{...snapshot,mount:{...mount,...change}})).status,'REJECTED');
  }
  for(const change of [{enrollment:'other'},{boot:'other'},{employee:'FIC-003'},{image:'b'.repeat(64)}]) {
    assert.equal(reviewCleanupPilot(inputs(m,{...snapshot,identity:{...identity,...change} as typeof identity})).status,'REJECTED');
  }
  assert.equal(reviewCleanupPilot(inputs({...m,files:[{...m.files[0],createdAt:now-1}]})).status,'REJECTED');
  assert.equal(reviewCleanupPilot(inputs({...m,files:Array(11).fill(m.files[0])})).status,'REJECTED');
  const oversized={...m.files[0],bytes:1048577};
  assert.equal(reviewCleanupPilot(inputs({...m,files:[oversized]},
    {...snapshot,files:[{...snapshot.files[0],bytes:oversized.bytes}]})).status,'REJECTED');
  assert.equal(reviewCleanupPilot({...inputs(),now:now+30_001}).status,'REJECTED');
  const signed=inputs();
  signed.manifest.payload=signed.manifest.payload.replace('1024','1000');
  assert.equal(reviewCleanupPilot(signed).status,'REJECTED');
});

test('agent refuses unknown pilot versions and a defaulted 1.1.0 call is a read-only dry run',async()=>{
  const {executeStructuredRegistryCommand}=await import('../apps/worker/src/device-agent.ts');
  const {mkdtemp,readFile,rm,writeFile}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const directory=await mkdtemp(join(tmpdir(),'aiit-9a-'));
  try {
    const control=join(directory,'control');
    await writeFile(control,'protected');
    const unknown=await executeStructuredRegistryCommand(cleanupPilot.commandId,'1.1.1','linux',
      {tempScope:'aiit-agent-cache'},{tempRootDir:directory,timeoutMs:12000,maxOutputBytes:4096});
    assert.equal(unknown.exitCode,126);
    const shipped=await executeStructuredRegistryCommand(cleanupPilot.commandId,cleanupPilot.commandVersion,'linux',
      {tempScope:'aiit-agent-cache'},{tempRootDir:directory,timeoutMs:12000,maxOutputBytes:4096});
    assert.equal(shipped.exitCode,126,'the shipped (disabled) pilot is refused by the agent');
    const entry=getRegistryCommand(cleanupPilot.commandId,cleanupPilot.commandVersion)!;
    entry.enabled=true; // fixture-only activation to keep the adapter's own refusal covered
    try {
      const defaulted=await executeStructuredRegistryCommand(cleanupPilot.commandId,cleanupPilot.commandVersion,'linux',
        {tempScope:'aiit-agent-cache'},{tempRootDir:directory,timeoutMs:12000,maxOutputBytes:4096});
      assert.equal(defaulted.exitCode,3,'no approved cache directory: refused without creating or removing anything');
    } finally { entry.enabled=false; }
    assert.equal(await readFile(control,'utf8'),'protected');
  } finally { await rm(directory,{recursive:true,force:true}); }
});
