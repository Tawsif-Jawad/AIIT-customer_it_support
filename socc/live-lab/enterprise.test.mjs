import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diagnoseEnterprise, healthyEnterprise } from './enterprise.mjs';
import { evaluateLiveEvidence } from './evidence-model.mjs';

const mail = {source:'guest-enterprise-probe',service:'mail',employeeId:'employee-003',
  segment:'Business unit 2',departmentId:'dept-2-1',measuredAt:'2026-11-27T12:00:00Z',
  data:{dns:true,network:true,smtp:false,imap:true,smtpAuth:null,imapAuth:true,received:null,
    secret:'do not send',hiddenFault:'smtp-down'}};

test('mail proposals require actual dependencies and a receipt to verify restorative writes',async ()=>{
  assert.equal(diagnoseEnterprise(mail),'live-smtp');
  assert.equal(diagnoseEnterprise({...mail,data:{...mail.data,dns:false}}),null);
  assert.equal(diagnoseEnterprise({...mail,data:{...mail.data,smtp:true,smtpAuth:false}}),null);
  const up={...mail,data:{...mail.data,smtp:true,smtpAuth:true}};
  assert.equal(healthyEnterprise(up,true),false);
  assert.equal(healthyEnterprise({...up,data:{...up.data,received:true}},true),true);
  const valid=await evaluateLiveEvidence([mail],null,async input=>{
    assert.equal(input.measurements.secret,undefined);
    assert.equal(input.measurements.hiddenFault,undefined);
    assert.equal(input.employeeId,undefined);
    return {kind:'live-smtp',operation:'restore-live-smtp',runbook:'live-smtp'};
  });
  assert.deepEqual(valid,{kind:'live-smtp',source:'local-fixture'});
  assert.equal((await evaluateLiveEvidence([mail],null,async()=>({
    kind:'live-smtp',operation:'restart-live-dns',runbook:'live-smtp',
  }))).source,'deterministic-baseline');
});
