import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApiServer } from '../apps/api/src/app.ts';
import { model } from '../scripts/ai/evidence-advisory.ts';
import { createEvidenceRuntime } from '../apps/api/src/evidence-runtime.ts';
import { summarizeCorporateEvidence } from '../apps/api/src/corporate-evidence.ts';
import { WINDOWS_APPLICATION_ERRORS } from '../packages/shared/src/windows-diagnostics.ts';
import type { ManagedDevice, TerminalExecutionJob } from '../packages/shared/src/index.ts';

const disk = 'Filesystem Size Used Available Capacity Mounted on\ntmpfs 4M 4M 4K 100% /srv/cache\n';
const response = () => new Response(JSON.stringify({
  modelVersion:model, usageMetadata:{promptTokenCount:120,candidatesTokenCount:20,thoughtsTokenCount:0},
  candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify({cause:'LOW_STORAGE',confidence:'HIGH',evidence:['E1'],candidate:'NONE'})}]}}],
}));

test('Ask AIIT ticket and proactive incident APIs invoke Gemini fixture only for authorized sealed evidence', async t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(),'aiit-runtime-'));
  t.after(() => fs.rmSync(temp,{recursive:true,force:true}));
  const env = { AI_PROVIDER:'gemini',AIIT_GEMINI_ENABLED:'1',AIIT_GEMINI_PROCESS_BUDGET:'2',GEMINI_API_KEY:'no-network-fixture',
    AIIT_GEMINI_SBUS:'sbu-tech-001' };
  const old = Object.fromEntries(Object.keys(env).map(key=>[key,process.env[key]]));
  Object.assign(process.env,env);
  t.after(() => {for (const [key,value] of Object.entries(old)) {
    if (value === undefined) delete process.env[key]; else process.env[key]=value;
  }});
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const payloads: string[]=[];
  const app=createApiServer(path.join(temp,'db.json'),async (_,init)=>{
    payloads.push(String(init?.body));
    return response();
  });
  const auth=await app.inject({method:'POST',url:'/api/auth/login',body:{email:'employee@example.test'}});
  assert.equal(auth.status,200);
  const employee=auth.data.user;
  const state=app.store.getState();
  const anchor=state.tickets.find(ticket=>ticket.requesterId===employee.id)!;
  const ticketId=anchor.id;
  anchor.title='Cannot save files to disk';
  anchor.description='private internal employee description';
  const stamp=new Date().toISOString();
  const device={id:'test-advisory-device',sbuId:employee.sbuId,assignedUserId:employee.id,hostname:'private-host',
    status:'ONLINE',lastHeartbeatAt:stamp,platform:'linux',credentialHash:'0'.repeat(64),
    displayName:'Fixture',osVersion:'Linux',arch:'arm64',assetId:null,agentVersion:'1.0.0',credentialId:'fixture',
    signingKeyId:'fixture',lastIpAddress:null,enrolledById:employee.id,enrolledAt:stamp,createdAt:stamp,updatedAt:stamp,
    revokedAt:null,revokedReason:null,emergencyStopped:false,
    capabilities:{diagnosticCategories:['SYSTEM'],storageHealth:{employeeId:employee.id,incident:{
      id:'test-incident',openedAt:stamp,recoveredAt:null,investigation:{assessment:'FILESYSTEM_PRESSURE_CONFIRMED_AFFECTED_PATH_UNCONFIRMED',jobIds:[]},
    }}}} as unknown as ManagedDevice;
  state.managedDevices=[device];
  const actor={id:employee.id,roleName:'SYSTEM_SERVICE' as const,sbuId:employee.sbuId,displayName:'fixture'};
  for(const linked of [ticketId,undefined]) {
    const {job}=app.terminalService.createExecutionJob(state,actor,{
      deviceId:device.id,commandId:'diag.system.disk_storage',commandVersion:'1.0.0',parameters:{},
      ticketId:linked,executionMode:'MODE_B_IT_CONTROLLED',idempotencyKey:'fixture-'+String(linked),justification:'Read-only fixture',
    });
    const claim=app.terminalService.claimNextJobForAgent(state,device)!;
    app.terminalService.completeAgentJob(state,device,job.id,{attemptNumber:claim.attemptNumber,nonce:claim.nonce,
      durationMs:1,stdout:disk,stderr:'',exitCode:0});
    if (!linked) device.capabilities.storageHealth!.incident!.investigation!.jobIds.push(job.id);
  }
  app.store.persist();
  now = new Date().getTime();
  const ask=(url:string, token=auth.data.token)=>app.inject({method:'POST',url,token,body:{}});
  const url='/api/tickets/'+ticketId+'/evidence-advisory';
  const first=await ask(url);
  assert.equal(first.status,200);
  assert.equal(first.data.advisory.mode,'GEMINI_VALIDATED');
  assert.equal(first.data.advisory.authorization,'NOT_GRANTED');
  assert.deepEqual((await ask(url)).data,first.data);
  now+=6100;
  const proactive=await ask('/api/device-health/test-incident/evidence-advisory');
  assert.equal(proactive.status,200);
  assert.equal(proactive.data.advisory.mode,'GEMINI_VALIDATED');
  assert.equal((await ask('/api/device-health/foreign/evidence-advisory')).status,404);
  now += 16 * 60_000;
  const stale = await ask('/api/device-health/test-incident/evidence-advisory');
  assert.equal(stale.data.advisory.mode,'DETERMINISTIC');
  assert.doesNotMatch(stale.data.advisory.explanation,/indicate low storage/i);
  assert.equal(payloads.length,2);
  for(const payload of payloads) assert.doesNotMatch(payload,/private|srv\/cache|test-incident/);
  assert.ok(!app.store.getState().terminalExecutionJobs?.some(job=>job.commandId.startsWith('repair.')));
});

test('Gemini stays disabled by default and a configured runtime opens the circuit on quota refusal', async () => {
  const evidence = {platform:'linux',symptom:'UNKNOWN',observations:['VOLUME_LOW']} as const;
  let attempts=0, now=0;
  const transport: typeof fetch=async()=>{attempts++;return new Response('{}',{status:429});};
  const off=createEvidenceRuntime({},transport);
  assert.equal((await off.advise('approved','test',evidence)).mode,'DETERMINISTIC');
  const on=createEvidenceRuntime({AI_PROVIDER:'gemini',AIIT_GEMINI_ENABLED:'1',AIIT_GEMINI_PROCESS_BUDGET:'2',GEMINI_API_KEY:'fixture',AIIT_GEMINI_SBUS:'approved'},transport,()=>now);
  assert.equal(on.allows('other'),false);
  assert.equal(on.allows('approved'),true);
  assert.equal((await on.advise('approved','test',evidence)).mode,'DETERMINISTIC_FALLBACK');
  now+=7000;
  assert.equal((await on.advise('approved','other',evidence)).mode,'DETERMINISTIC_BUDGET');
  assert.equal(attempts,1);
});

test('corporate event findings use count-only bounded data', () => {
  const job=(stdoutPreview:string)=>({commandId:WINDOWS_APPLICATION_ERRORS,stdoutPreview} as TerminalExecutionJob);
  assert.match(summarizeCorporateEvidence([job('{"count":2,"windowMinutes":60}')])!,/crash/);
  assert.equal(summarizeCorporateEvidence([job('{"count":2,"windowMinutes":60,"Message":"private"}')]),null);
});

test('corporate diagnostics select bounded registry entries and separate DNS from general reachability', async () => {
  const { planCorporateDiagnostics }=await import('../apps/api/src/corporate-diagnostic-plan.ts');
  assert.ok(planCorporateDiagnostics('Cannot sign in to the office app','windows').some(item=>item.id==='diag.windows.dns_resolution'));
  assert.ok(planCorporateDiagnostics('Printer spooler stopped','windows').some(item=>item.id==='diag.windows.service_status'));
  assert.ok(!planCorporateDiagnostics('Printer spooler stopped','linux').some(item=>item.id.startsWith('diag.windows.')));
  const make=(commandId:string, value:object, finishedAt='2026-12-02T08:00:00.000Z')=>
    ({commandId,stdoutPreview:JSON.stringify(value),finishedAt} as TerminalExecutionJob);
  const dns=make('diag.windows.dns_resolution',{QueryHost:'localhost',Resolved:false,RecordCount:0,ConfiguredIpv4Resolvers:1});
  const network=make('diag.windows.connectivity_check',{Destination:'localhost',Port:443,TcpReachable:true,IcmpReachable:true,LatencyMs:3});
  assert.match(summarizeCorporateEvidence([dns,network])!,/Basic connectivity was available/);
  network.finishedAt='2026-12-02T08:10:00.000Z';
  assert.match(summarizeCorporateEvidence([dns,network])!,/comparable direct connection/);
});

test('separated CPU samples support a repeat observation without equating one sample to sustained pressure', () => {
  const make=(when:string)=>({commandId:'diag.windows.cpu_memory',finishedAt:when,stdoutPreview:JSON.stringify({
    CpuLoadPercent:92,LogicalProcessors:4,TotalMemoryMiB:8192,FreeMemoryMiB:4096,TotalCommitMiB:8192,FreeCommitMiB:4096,
  })} as TerminalExecutionJob);
  const latest=make('2026-12-02T08:05:00.000Z');
  assert.match(summarizeCorporateEvidence([latest])!,/another separated/i);
  assert.match(summarizeCorporateEvidence([latest,make('2026-12-02T08:03:00.000Z')])!,/Two separated/);
});

test('advisory dispatch enforces the unit allowlist and re-evaluates changed evidence', async () => {
  let calls = 0;
  let now = 0;
  const runtime = createEvidenceRuntime({AI_PROVIDER:'gemini',AIIT_GEMINI_ENABLED:'1',AIIT_GEMINI_PROCESS_BUDGET:'3',
    GEMINI_API_KEY:'fixture',AIIT_GEMINI_SBUS:'allowed'}, async () => { calls++; return response(); }, () => now);
  const initial = {platform:'linux',symptom:'UNKNOWN',observations:['VOLUME_LOW']} as const;
  assert.equal((await runtime.advise('denied','ticket',initial)).mode, 'DETERMINISTIC');
  assert.equal(calls, 0);
  const result = await runtime.advise('allowed','ticket',initial);
  assert.equal(result.mode, 'GEMINI_VALIDATED');
  assert.deepEqual(await runtime.advise('allowed','ticket',initial),result);
  now += 7000;
  const changed = await runtime.advise('allowed','ticket',{...initial,observations:['VOLUME_LOW','VOLUME_HEALTHY']});
  assert.equal(changed.mode,'DETERMINISTIC_FALLBACK');
  assert.equal(changed.authorization,'NOT_GRANTED');
  assert.equal(calls,2);
  assert.equal(runtime.usageFor('denied').requests,0);
  const usage = runtime.usageFor('allowed');
  assert.equal(usage.requests,2);
  assert.equal(usage.validated,1);
  assert.equal(usage.fallbacks,1);
  assert.equal(usage.inputTokens,240);
  assert.equal(usage.outputTokens,40);
  assert.equal(usage.meteredRequests,2);
});
