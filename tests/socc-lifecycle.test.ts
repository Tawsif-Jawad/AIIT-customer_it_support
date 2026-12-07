import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lifecycleFailurePhase, lifecycleScope, validReadback } from '../apps/api/src/socc-lifecycle.ts';

test('lifecycle targets are pinned to the signed-in employee or a staff-managed slot',()=>{
  const employee={id:'FIC-007',email:'employee7@example.test',roleName:'EMPLOYEE'};
  assert.deepEqual(lifecycleScope(employee,{lifecycleAction:'password-reset'}),{
    action:'password-reset',employee:'employee-007',targetId:'FIC-007',
  });
  assert.equal(lifecycleScope(employee,{lifecycleAction:'password-reset',lifecycleTarget:'FIC-008'}),null);
  assert.equal(lifecycleScope(employee,{lifecycleAction:'offboard',lifecycleTarget:'FIC-009'}),null);
  assert.equal(lifecycleScope({...employee,id:'FIC-008'},{lifecycleAction:'password-reset'}),null);
  const staff={id:'IT',email:'it1@example.test',roleName:'IT_ADMIN'};
  assert.equal(lifecycleScope(staff,{lifecycleAction:'onboard',lifecycleTarget:'FIC-008'}),null);
  assert.equal(lifecycleScope(staff,{lifecycleAction:'onboard',lifecycleTarget:'__proto__'}),null);
  assert.equal(lifecycleScope(staff,{lifecycleAction:'onboard',lifecycleTarget:'FIC-010'})?.employee,'employee-010');
});
test('reset cannot settle without independent current and previous authentication plus must-change',()=>{
  const scope={action:'password-reset' as const,employee:'employee-007',targetId:'FIC-007'};
  const verified: Parameters<typeof validReadback>[0]={
    attemptId:'434b394d-5ab9-4ba8-842a-171334c3989f',employee:'employee-007',action:'password-reset',
    state:'verified',steps:['directory-password-verified'],evidence:{
      newSecretAuthenticated:true,previousSecretRejected:true,mustChangeAtNextSignIn:true,credentialHandoff:'authorized-it-required',
    },
  };
  assert.equal(validReadback(verified,scope),true);
  assert.equal(validReadback({...verified,state:'partial'},scope),false);
  assert.equal(validReadback({...verified,employee:'employee-008'},scope),false);
  assert.equal(validReadback({...verified,evidence:undefined},scope),false);
  assert.equal(lifecycleFailurePhase('mail-availability [RuntimeError]'),'mail service availability');
  assert.equal(lifecycleFailurePhase('toString'),null);
  assert.equal(lifecycleFailurePhase('unrecognized native message'),null);
});
