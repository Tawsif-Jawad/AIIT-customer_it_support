import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { setImmediate, setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { lifecycleBroker } from './lifecycle.mjs';

test('committed scope fences repeats, wrong accounts, expired approval and uncertain re-execution',async t=>{
  const previous=process.env.SOCC_ENABLE_LIFECYCLE;
  process.env.SOCC_ENABLE_LIFECYCLE='1';
  t.after(()=>{if(previous===undefined)delete process.env.SOCC_ENABLE_LIFECYCLE;else process.env.SOCC_ENABLE_LIFECYCLE=previous;});
  let state={};
  let dispatched=0;
  let busyReplies=0;
  const key='c'.repeat(64);
  const broker=lifecycleBroker({key,getState:()=>state,change(fn){const snapshot=structuredClone(state);fn(snapshot);state=snapshot;},
    fail(status,message){throw Object.assign(Error(message),{status});},lab:{
      async lifecycle(action,employee,attemptId){
        if(employee==='employee-009'&&busyReplies++<2) return {status:409,value:{status:'busy'}};
        dispatched++;
        return {status:200,value:{action,employee,attemptId,state:'partial',steps:['directory-created']}};
      },
      async lifecycleStatus(){return {status:503,value:{}};},
    }});
  const command={operation:'run',employee:'employee-010',action:'onboard',attemptId:randomUUID(),ticketId:'ticket-'+randomUUID()};
  const sign=(parameters,expiresAt=Date.now()+40000)=>{
    const payload=Buffer.from(JSON.stringify({...parameters,expiresAt})).toString('base64url');
    return payload+'.'+createHmac('sha256',key).update('lifecycle-v1.'+payload).digest('hex');
  };
  await assert.rejects(broker({...command,grant:sign({...command,employee:'employee-009'})}),{status:403});
  await assert.rejects(broker({...command,grant:sign(command,Date.now()-1)}),{status:403});
  await broker({...command,grant:sign(command)});
  await setImmediate();
  assert.equal((await broker({...command,operation:'read'})).state,'partial');
  await broker({...command,grant:sign(command)});
  assert.equal(dispatched,1);
  const followup={...command,action:'offboard',attemptId:randomUUID()};
  await assert.rejects(broker({...followup,grant:sign(followup)}),{status:409});
  const independent={...command,employee:'employee-009',attemptId:randomUUID(),ticketId:'ticket-'+randomUUID()};
  await broker({...independent,grant:sign(independent)});
  for(let retry=0;retry<20&&state.lifecycleRuns[independent.attemptId].state==='running';retry++) await delay(250);
  assert.equal(state.lifecycleRuns[independent.attemptId].state,'partial');
  assert.equal(dispatched,2);
  const software={...command,action:'software-install',employee:'employee-003',attemptId:randomUUID(),ticketId:'ticket-'+randomUUID()};
  await assert.rejects(broker({...software,grant:sign({...software,employee:'employee-004'})}),{status:403});
  await assert.rejects(broker({...software,grant:sign({...software,action:'software-remove'})}),{status:403});
  await assert.rejects(broker({...software,grant:sign(software,Date.now()-1)}),{status:403});
  await assert.rejects(broker({...software,grant:sign(software),args:['--force']}),{status:400});
  await broker({...software,grant:sign(software)});
  await setImmediate();
  await broker({...software,grant:sign(software)});
  assert.equal(dispatched,3);

});
