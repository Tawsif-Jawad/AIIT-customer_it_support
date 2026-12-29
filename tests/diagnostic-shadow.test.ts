import assert from 'node:assert/strict';
import { test } from 'node:test';
import { projectDiagnosticSession } from '../apps/api/src/diagnostic-shadow.ts';
import type { ManagedDevice, TerminalExecutionJob, Ticket } from '../packages/shared/src/index.ts';

const ticket = {id:'t',sbuId:'u',requesterId:'e',severity:'MEDIUM',title:'ল্যাপটপ স্লো, Wi-Fi disconnects',description:''} as Ticket;
const device = {id:'d',assignedUserId:'e',sbuId:'u',status:'ONLINE',platform:'windows'} as ManagedDevice;
const now = Date.UTC(2026,11,3);
const job = {id:'j',deviceId:'d',sbuId:'u',ticketId:'t',commandId:'diag.windows.dns_resolution',commandVersion:'1.0.0',
  status:'SUCCEEDED',finishedAt:new Date(now).toISOString(),stdoutPreview:'{}'} as TerminalExecutionJob;
const evaluate = (jobs:TerminalExecutionJob[], incident=ticket) => projectDiagnosticSession(incident,device,jobs,()=> 'SEALED',now);

test('mixed-language symptoms select reviewed diagnostics and abstain on ambiguous input', () => {
  const initial = evaluate([]);
  assert.deepEqual(initial.reported,['connectivity','performance']);
  assert.equal(initial.next,'SUGGEST_DIAGNOSTIC');
  assert.equal(initial.authorization,'NOT_GRANTED');
  assert.equal(evaluate([],{...ticket,title:'It happened again'}).next,'CLARIFY');
  assert.equal(evaluate([],{...ticket,severity:'CRITICAL'}).next,'ESCALATE');
});

test('shadow session enforces ownership, provenance, freshness and a finite job budget', () => {
  assert.equal(evaluate([job],{...ticket,sbuId:'other'}).next,'ESCALATE');
  const state = evaluate([job,{...job,ticketId:'another'},{...job,id:'stale',finishedAt:new Date(now-3600000).toISOString()}]);
  assert.deepEqual(state.evidence,[{jobId:'j',tool:job.commandId,finishedAt:job.finishedAt}]);
  assert.deepEqual(projectDiagnosticSession(ticket,device,[job],()=> 'LEGACY',now).evidence,[]);
  assert.equal(evaluate([{...job,status:'RUNNING'}]).next,'WAIT');
  assert.equal(evaluate(Array.from({length:8},(_,i)=>({...job,id:String(i)}))).reason,'STEP_LIMIT');
});
