import { createHmac, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLiveRecovery } from './recovery.mjs';

const repairToken = 'a'.repeat(64);
const request = {headers:{'x-socc-live-repair-token':repairToken}};
const employeeId = 'employee-003';

function fixture(reconcileMs = 0, grantKey) {
  let state = {};
  let epoch = randomUUID();
  let reachable = true;
  let active = null;
  let acknowledged = null;
  let behavior = 'normal';
  let repairCalls = 0;
  const at = () => new Date().toISOString();
  const ok = value => ({status:200,value});
  const cached = () => ok({source:'guest-probes',epoch,paused:false,measuredAt:at(),faults:active?[active]:[],
    endpoints:[{employeeId,segment:'Business unit 2',address:'10.220.11.2',
      dns:true,http:true,application:true,linkUp:true,gatewayReachable:true,httpMs:active?365:3}]});
  const lab = async (op, id, fresh, {attemptId} = {}) => {
    if (!reachable) return {status:503,value:{}};
    if (!op) return cached();
    if (op === 'latency') {
      active = {id,expiresAt:new Date(Date.now()+120_000).toISOString()};
      return cached();
    }
    assert.equal(op,'restore-latency');
    assert.equal(id,active.id);
    repairCalls++;
    if (behavior === 'runner-lost') {
      reachable = false;
      return {status:503,value:{}};
    }
    acknowledged = {epoch,status:'acknowledged',attemptId,incidentId:id,action:op,
      resolution:behavior==='manual'?'operator':'repair'};
    active = null;
    return behavior==='normal'?ok(acknowledged):{status:503,value:{}};
  };
  lab.execution = async () => !reachable ? {status:503,value:{}} :
    acknowledged ? ok(acknowledged) : {status:404,value:{epoch}};
  function server() {
    return createLiveRecovery({lab,repairToken,grantKey,getState:()=>state,reconcileMs, change(fn) {
      const next = structuredClone(state); fn(next); state=next;
    },fail(status,message) {throw Object.assign(Error(message),{status});}});
  }
  const first = server();
  async function inject() {
    const result = await first.operator({operation:'latency',employeeId});
    await first.measurements();
    const incidentId = result.value.faults[0].id;
    return {operation:'execute',incidentId,ticketId:'ticket-'+randomUUID()};
  }
  return {first,inject,server,record:id=>state.liveIncidents[id],repairCalls:()=>repairCalls,
    setBehavior:value=>{behavior=value;}, disconnect() {reachable=false;}, reboot() {epoch=randomUUID(); active=null; reachable=true;}};
}

test('lost reply reconciles with a matching guest witness and independent readback exactly once',async () => {
  const lab = fixture();
  const input = await lab.inject();
  lab.setBehavior('lost-response');
  const proof = await lab.first.recovery(request,input);
  assert.equal(proof.verified,true);
  assert.equal(proof.scopedProbes.before[0].httpMs,365);
  assert.equal(proof.scopedProbes.after[0].httpMs,3);
  assert.deepEqual(await lab.server().recovery(request,input),proof);
  assert.equal(lab.repairCalls(),1);
  await assert.rejects(lab.server().recovery(request,{...input,ticketId:'ticket-'+randomUUID()}),{status:409});
  await assert.rejects(lab.server().recovery({headers:{}},input),{status:403});
});

test('runner loss is durable and a clean reboot is insufficient to prove repair',async () => {
  const lab = fixture();
  const input = await lab.inject();
  lab.setBehavior('runner-lost');
  const result = await lab.first.recovery(request,input);
  assert.equal(result.verified,false);
  assert.equal(result.executionOutcome,'outcome-unknown');
  assert.equal(result.scopedProbes.after,null);
  assert.deepEqual(lab.record(input.incidentId).execution.history.map(x=>x.status),
    ['requested','authorized','running','outcome-unknown','timed-out','reconciliation-required','referred-to-it']);
  lab.reboot();
  assert.deepEqual(await lab.server().recovery(request,input), result);
  assert.equal(lab.repairCalls(),1);
});

test('operator restoration cannot validate an acknowledged but unverified repair',async () => {
  const lab = fixture();
  const input = await lab.inject();
  lab.setBehavior('manual');
  assert.equal((await lab.first.recovery(request,input)).executionOutcome,'outcome-unknown');
});


test('authorization is short-lived and bound to the admitted incident, ticket, target and runbook', async () => {
  const key = 'b'.repeat(64);
  const lab = fixture(0,key);
  const input = await lab.inject();
  function grant(changes = {}) {
    const payload = {incidentId:input.incidentId,ticketId:input.ticketId,target:'employee-003-network',
      action:'restore-latency',runbookVersion:'1.0.0',expiresAt:Date.now()+40_000,...changes};
    const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return encoded+'.'+createHmac('sha256',key).update(encoded).digest('hex');
  }
  for (const changes of [{incidentId:randomUUID()},{ticketId:'ticket-'+randomUUID()},
    {target:'employee-005-network'},{action:'restart-live-dns'},{runbookVersion:'2.0.0'},{expiresAt:Date.now()-1}]) {
    await assert.rejects(lab.first.recovery(request,{...input,grant:grant(changes)}),{status:403});
  }
  assert.equal(lab.repairCalls(),0);
  assert.equal((await lab.first.recovery(request,{...input,grant:grant()})).verified,true);
  assert.equal((await lab.server().recovery(request,input)).verified,true);
  assert.equal(lab.repairCalls(),1);
});


test('runner unavailable before dispatch is a timeout with no accepted repair',async () => {
  const lab = fixture();
  const input = await lab.inject();
  lab.disconnect();
  const proof = await lab.first.recovery(request,input);
  assert.equal(proof.executionOutcome,'timed-out');
  assert.equal(proof.accepted,false);
  assert.equal(proof.verified,false);
  assert.equal(lab.repairCalls(),0);
});
