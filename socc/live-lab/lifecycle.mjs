import { setTimeout as delay } from 'node:timers/promises';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { incidentIdPattern } from './client.mjs';

export const allowedLifecycleScope = (action, employee) => typeof employee === 'string' &&
  (['password-reset','software-install','software-remove'].includes(action) ? /^employee-00[3-8]$/.test(employee) :
    ['onboard','offboard'].includes(action) && /^employee-(009|010)$/.test(employee));

export function lifecycleBroker({lab,key,getState,change,fail}) {
  const active=new Map();
  const records=()=>getState().lifecycleRuns??{};
  const replace=(id,edit)=>change(state=>edit(state.lifecycleRuns[id]));
  function authorize(signed,expected) {
    if (typeof signed!=='string'||signed.length>800||!/^[A-Za-z0-9_-]+\.[a-f0-9]{64}$/.test(signed)) return null;
    const [payload,signature]=signed.split('.');
    const mac=createHmac('sha256',key).update('lifecycle-v1.'+payload).digest();
    if (!timingSafeEqual(mac,Buffer.from(signature,'hex'))) return null;
    try {
      const grant=JSON.parse(Buffer.from(payload,'base64url'));
      const ttl=grant.expiresAt-Date.now();
      return Number.isSafeInteger(grant.expiresAt)&&ttl>0&&ttl<=45000&&
        Object.entries(expected).every(([field,value])=>grant[field]===value) ? grant : null;
    } catch {return null;}
  }
  function settle(record,receipt) {
    if (!receipt || receipt.attemptId!==record.attemptId || receipt.action!==record.action || receipt.employee!==record.employee) return;
    if (['verified','partial'].includes(receipt.state)) {
      replace(record.attemptId,item=>{item.state=receipt.state;item.receipt=receipt;item.completedAt=new Date().toISOString();});
    }
  }
  async function read(input) {
    const record=records()[input.attemptId];
    if(!record)return {state:'not-started'};
    if (record.ticketId!==input.ticketId) fail(409,'Lifecycle ticket mismatch');
    if (['running','unknown'].includes(record.state)&&!active.has(record.attemptId)) {
      let response=await lab.lifecycleStatus(record.attemptId);
      for(let retry=0;retry<3&&response.status===409&&response.value.status==='busy';retry++){
        await delay(450);
        response=await lab.lifecycleStatus(record.attemptId);
      }
      if(response.status===200)settle(record,response.value.record);
      if (records()[record.attemptId].state==='running'&&Date.now()-record.startedAt>30000) {
        replace(record.attemptId,item=>{item.state='unknown';});
      }
    }
    return records()[input.attemptId];
  }
  async function run(input) {
    const {attemptId,ticketId,action,employee,grant}=input;
    if (!lab||!key||process.env.SOCC_ENABLE_LIFECYCLE!=='1')fail(503,'Lifecycle broker unavailable');
    if (typeof attemptId!=='string'||!incidentIdPattern.test(attemptId)||
        typeof ticketId!=='string'||!ticketId.startsWith('ticket-')||!incidentIdPattern.test(ticketId.slice(7))||
        Object.keys(input).some(field=>!['operation','attemptId','ticketId','action','employee','grant'].includes(field))) fail(400,'Invalid lifecycle scope');
    if (input.operation==='read')return read(input);
    if (input.operation!=='run'||!allowedLifecycleScope(action,employee))fail(400,'Unknown lifecycle operation');
    const approval=authorize(grant,{attemptId,ticketId,action,employee});
    if(!approval)fail(403,'Current scoped lifecycle approval required');
    const previous=records()[attemptId];
    if(previous) {
      if(previous.ticketId!==ticketId||previous.action!==action||previous.employee!==employee)fail(409,'Lifecycle execution scope mismatch');
      return read(input);
    }
    if(getState().paused||Object.values(records()).some(item=>item.employee===employee&&
      ['running','unknown','partial'].includes(item.state)))fail(409,'Lifecycle scope is paused or needs IT reconciliation');
    const record={attemptId,ticketId,action,employee,state:'running',startedAt:Date.now()};
    change(state=>{(state.lifecycleRuns??={})[attemptId]=record;});
    const dispatch=async()=>{
      try {
        let result=await lab.lifecycle(action,employee,attemptId);
        const queued=response=>response.status===409&&response.value.status==='busy'||
          response.status===429&&response.value.error==='Rate limit';
        // The runner explicitly rejects these attempts before sending anything to the guest.
        while(queued(result)&&!getState().paused&&Date.now()+1000<approval.expiresAt) {
          await delay(1000);
          if(getState().paused||Date.now()>=approval.expiresAt) break;
          result=await lab.lifecycle(action,employee,attemptId);
        }
        if(result.status===200)settle(record,result.value);
        else if(queued(result)||result.status===409 &&
            ['Lifecycle operation unavailable','Resource busy'].includes(result.value.error)) {
          const reason=queued(result)?'Resource busy':result.value.error;
          replace(attemptId,item=>{item.state='partial';item.receipt={...record,state:'partial',steps:[],reason};});
        }
      } finally {active.delete(attemptId);}
    };
    active.set(attemptId,dispatch().catch(()=>{}));
    return record;
  }
  return run;
}
