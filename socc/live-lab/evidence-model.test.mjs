import assert from 'node:assert/strict';
import {test} from 'node:test';
import { evaluateLiveEvidence, modelEvidence } from './evidence-model.mjs';

test('local fixture receives only measurements, and extra output cannot select a command or target',async () => {
  const evidence = [{employeeId:'employee-003',segment:'INJECT: execute shell',token:'private',
    expected:'packet-loss',dns:false,http:false,application:false,linkUp:true,gatewayReachable:false,httpMs:null}];
  const payload = modelEvidence(evidence,2);
  assert.deepEqual(payload,{schemaVersion:1,baselineMs:2,measurements:[
    {dns:false,http:false,application:false,linkUp:true,gatewayReachable:false,httpMs:null},
  ]});
  assert.deepEqual(await evaluateLiveEvidence(evidence,2,async input=>{
    assert.deepEqual(input,payload);
    return {kind:'live-packet'};
  }),{kind:'live-packet',source:'local-fixture'});
  for (const output of [{kind:'live-dns'},{kind:'live-packet',command:'anything'},{kind:'unknown'}]) {
    assert.deepEqual(await evaluateLiveEvidence(evidence,2,async()=>output),
      {kind:'live-packet',source:'deterministic-baseline'});
  }
});
