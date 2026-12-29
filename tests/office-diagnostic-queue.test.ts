import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startOffice } from '../scripts/synthetic/office.ts';
import { officeLogin } from '../scripts/synthetic/scenarios.ts';
import { OfficeDiagnosticWorker } from '../apps/worker/src/office-diagnostic-worker.ts';
import { disposablePostgres, postgresBinaries } from './support/disposable-postgres.ts';

test('authenticated intake commits a diagnostic intent and a restarted worker fences a stale claim',
  {timeout:45_000, skip:!postgresBinaries()}, async () => {
  const settings={AIIT_SOCC_DIAGNOSTICS:'1',AIIT_SOCC_ASYNC_DIAGNOSTICS:'1'};
  const previous=new Map(Object.keys(settings).map(key=>[key,process.env[key]]));
  Object.assign(process.env,settings);
  const cluster=await disposablePostgres();
  let office: Awaited<ReturnType<typeof startOffice>> | undefined;
  try {
    office=await startOffice(0,false,false,undefined,true,true,{cluster});
    const {cookie}=await officeLogin(office,'employee3@example.test');
    assert.ok(cookie);
    const base=office.publicUrl;
    const me=await (await fetch(base+'/api/auth/me',{headers:{cookie}})).json();
    const submit=async ()=>{
      const res=await fetch(base+'/api/tickets',{method:'POST',headers:{cookie,origin:base,
      'x-csrf-token':me.csrfToken,'content-type':'application/json'},
      body:JSON.stringify({title:'My network feels slow',description:'Office pages take a long time to load',
        serviceCategoryId:'cat-internet-conn',customFormPayload:{connectionType:'Wired Ethernet',floorLocation:'Office'}})});
      assert.equal(res.status,201);
      return (await res.json()).ticket;
    };
    const ticket=await submit();
    assert.match(ticket.aiSuggestedFix,/will run the checks/);
    const job=await office.client.officeDiagnosticJob.findUniqueOrThrow({where:{ticketId:ticket.id}});
    assert.equal(job.state,'PENDING');
    assert.equal(await office.client.ticketEvent.count({where:{ticketId:ticket.id,eventType:'SOCC_OFFICE_DIAGNOSTIC_JOB'}}),1);
    await office.client.$disconnect();
    cluster.stop();
    cluster.start();
    assert.equal((await office.client.officeDiagnosticJob.findUniqueOrThrow({where:{id:job.id}})).state,'PENDING');
    let release!: () => void;
    let started!: () => void;
    const gate=new Promise<void>(resolve=>{release=resolve;});
    const claimed=new Promise<void>(resolve=>{started=resolve;});
    const interrupted=new OfficeDiagnosticWorker(office.client,async operation=>{
      assert.equal(operation,'network-probe');
      started();
      await gate;
      return {operation,state:'unavailable'};
    });
    const pending=interrupted.runOnce();
    await Promise.race([claimed,pending.then(()=>{throw Error('worker did not claim');})]);
    try {
      const recovered=new OfficeDiagnosticWorker(office.client,async (operation,employee)=>{
        assert.equal(employee,'employee-003');
        return {operation,state:'measured',evidence:{dns:false},measuredAt:new Date().toISOString(),
          findings:['NAME_LOOKUP_FAILED']};
      });
      assert.equal(await recovered.runOnce(),false);
      await office.client.officeDiagnosticJob.update({where:{id:job.id},data:{leaseUntil:new Date(0)}});
      assert.equal(await recovered.runOnce(),true);
    } finally { release(); await pending; }
    assert.equal(await office.client.ticketEvent.count({where:{ticketId:ticket.id,eventType:'SOCC_OFFICE_DIAGNOSTICS'}}),1);
    const completed=await office.client.officeDiagnosticJob.findUniqueOrThrow({where:{id:job.id}});
    assert.equal(completed.state,'COMPLETED');
    assert.equal(completed.attempts,2);
    const final=await office.client.ticket.findUniqueOrThrow({where:{id:ticket.id}});
    assert.equal(final.status,'ASSIGNED_TO_IT');
    assert.match(final.aiSuggestedFix ?? '',/sent the diagnostic results/);

    const transient=await submit();
    const permanent=await submit();
    const client=office.client;
    let probes=0;
    const worker=new OfficeDiagnosticWorker(client,async operation=>{
      probes++;
      return {operation,state:'measured',evidence:{dns:true},findings:[],
        measuredAt:new Date(Date.now()-(probes===3 ? 0 : 31_000)).toISOString()};
    });
    assert.equal(await worker.runOnce(),true);
    assert.equal(await worker.runOnce(),true);
    assert.equal(await worker.runOnce(),false);
    for(const row of [transient,permanent]){
      await client.officeDiagnosticJob.update({where:{ticketId:row.id},data:{nextAt:new Date(0)}});
    }
    assert.equal(await worker.runOnce(),true);
    assert.equal(await worker.runOnce(),true);
    await client.officeDiagnosticJob.update({where:{ticketId:permanent.id},data:{nextAt:new Date(0)}});
    assert.equal(await worker.runOnce(),true);
    assert.equal((await client.officeDiagnosticJob.findUniqueOrThrow({where:{ticketId:transient.id}})).state,'COMPLETED');
    assert.equal((await client.officeDiagnosticJob.findUniqueOrThrow({where:{ticketId:permanent.id}})).state,'FAILED');
    const referred=await client.ticket.findUniqueOrThrow({where:{id:permanent.id}});
    assert.equal(referred.status,'ASSIGNED_TO_IT');
    assert.match(referred.aiSuggestedFix ?? '',/could not complete the checks/);
    assert.equal(await client.ticketEvent.count({where:{ticketId:permanent.id,eventType:'SOCC_OFFICE_DIAGNOSTICS'}}),1);

  } finally {
    try { await office?.close(); }
    finally {
      try { cluster.close(); }
      finally { for(const [key,value] of previous) value === undefined ? delete process.env[key] : process.env[key]=value; }
    }
  }
});
