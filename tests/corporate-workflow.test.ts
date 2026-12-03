import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { test } from 'node:test';
import { createApiServer } from '../apps/api/src/app.ts';
import type { ManagedDevice } from '../packages/shared/src/index.ts';

const cases = [
  {title:'Cannot sign in to a corporate app',check:'diag.windows.dns_resolution',
    result:{QueryHost:'localhost',Resolved:false,RecordCount:0,ConfiguredIpv4Resolvers:1},finding:/DNS lookup failed/},
  {title:'Internet connectivity keeps failing',check:'diag.windows.connectivity_check',
    result:{Destination:'localhost',Port:443,TcpReachable:false,IcmpReachable:false,LatencyMs:null},finding:/could not reach the approved test service/},
  {title:'Computer is slow and freezes',check:'diag.windows.cpu_memory',
    result:{CpuLoadPercent:92,LogicalProcessors:4,TotalMemoryMiB:8192,FreeMemoryMiB:4096,TotalCommitMiB:8192,FreeCommitMiB:4096},finding:/another separated measurement/i},
  {title:'Printer spooler service has stopped',check:'diag.windows.service_status',
    result:{Name:'Spooler',Status:'Stopped',StartType:'Automatic'},finding:/approved Windows service was stopped/},
  {title:'Application crashes repeatedly',check:'diag.windows.application_errors',
    result:{count:2,windowMinutes:60},finding:/recent application crash events/},
];
for (const item of cases) test('employee ticket and IT diagnostics: '+item.title, async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'aiit-workflow-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const app=createApiServer(path.join(dir,'db.json'));
  const employee=await app.inject({method:'POST',url:'/api/auth/login',body:{email:'employee@example.test'}});
  const staffRecord=app.store.getState().users.find(user=>user.email==='it@example.test')!;
  staffRecord.sbuId=employee.data.user.sbuId;
  staffRecord.sbuCode='SBU-TECH';
  app.store.persist();
  const staff=await app.inject({method:'POST',url:'/api/auth/login',body:{email:'it@example.test'}});
  assert.equal(employee.status,200);
  assert.equal(staff.status,200);
  assert.equal(employee.data.user.sbuId,staff.data.user.sbuId);
  const stamp=new Date().toISOString();
  const actor=employee.data.user;
  const device={id:'workflow-device',sbuId:actor.sbuId,assignedUserId:actor.id,hostname:'fixture-host',status:'ONLINE',
    lastHeartbeatAt:stamp,platform:'windows',credentialHash:'0'.repeat(64),displayName:'Fixture',osVersion:'Windows',
    arch:'x64',assetId:null,agentVersion:'1.0.0',credentialId:'fixture',signingKeyId:'fixture',lastIpAddress:null,
    enrolledById:actor.id,enrolledAt:stamp,createdAt:stamp,updatedAt:stamp,revokedAt:null,revokedReason:null,emergencyStopped:false,
    capabilities:{diagnosticCategories:['SYSTEM','NETWORK','SERVICES']}} as unknown as ManagedDevice;
  app.store.getState().managedDevices=[device];
  app.store.persist();
  const created=await app.inject({method:'POST',url:'/api/tickets',token:employee.data.token,
    body:{title:item.title,description:'Please investigate this problem on my assigned computer.',
      serviceCategoryId:'cat-hardware-incident',severity:'MEDIUM',
      customFormPayload:{impactedSystems:'Assigned workstation',sbuWideImpact:false}}});
  assert.equal(created.status,201,JSON.stringify(created.data.error));
  const url='/api/tickets/'+created.data.ticket.id;
  const review=(token:string)=>app.inject({method:'POST',url:url+'/evidence-advisory',token,body:{}});
  const send=(token:string,check:string)=>app.inject({method:'POST',url:url+'/diagnostic-check',token,body:{check}});
  assert.ok((await review(staff.data.token)).data.advisory.suggestedDiagnostics.some((check:{id:string})=>check.id===item.check));
  assert.equal((await send(employee.data.token,item.check)).status,404);
  assert.equal((await send(staff.data.token,'repair.services.restart_approved')).status,400);
  const queued=await send(staff.data.token,item.check);
  assert.equal(queued.status,201,JSON.stringify(queued.data.error));
  assert.equal((await send(staff.data.token,item.check)).data.jobId,queued.data.jobId);
  const state=app.store.getState();
  const assigned=state.managedDevices!.find(entry=>entry.id===device.id)!;
  const envelope=app.terminalService.claimNextJobForAgent(state,assigned)!;
  assert.equal(envelope.jobId,queued.data.jobId);
  assert.equal(envelope.commandId,item.check);
  assert.ok(envelope.signature);
  app.terminalService.completeAgentJob(state,assigned,envelope.jobId,{attemptNumber:envelope.attemptNumber,nonce:envelope.nonce,
    durationMs:1,stdout:JSON.stringify(item.result),stderr:'',exitCode:0});
  app.store.persist();
  const result=await review(employee.data.token);
  assert.equal(result.status,200);
  assert.match(result.data.advisory.explanation,item.finding);
  assert.equal(result.data.advisory.suggestedDiagnostics,undefined);
  assert.equal(result.data.advisory.authorization,'NOT_GRANTED');
  assert.ok(!app.store.getState().terminalExecutionJobs?.some(job=>job.commandId.startsWith('repair.')));
});
