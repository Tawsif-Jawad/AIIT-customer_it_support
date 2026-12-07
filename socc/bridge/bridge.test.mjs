import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import net from 'node:net';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {createSoccClient} from '../scripts/integration-client.mjs';
import {createBridge,ticketInput} from './bridge.mjs';
const dir=mkdtempSync(join(tmpdir(),'socc-bridge-'));const token='a'.repeat(64),operator='b'.repeat(64);let child,base,socc;
before(async()=>{const p=net.createServer();p.listen(0,'127.0.0.1');await once(p,'listening');const port=p.address().port;await new Promise(r=>p.close(r));base=`http://127.0.0.1:${port}`;child=spawn(process.execPath,['server.mjs'],{env:{...process.env,PORT:String(port),SOCC_DATA_DIR:dir,SOCC_TOKEN:token,SOCC_OPERATOR_TOKEN:operator},stdio:['ignore','pipe','pipe']});await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('startup timeout')),5000);child.stdout.once('data',()=>{clearTimeout(t);resolve()});child.once('exit',()=>{clearTimeout(t);reject(Error('server exited'))});});socc=createSoccClient({base,token});});
after(async()=>{if(child&&child.exitCode===null){child.kill();await once(child,'exit');}rmSync(dir,{recursive:true,force:true});});
async function op(route,body){const r=await fetch(base+'/api/'+route,{method:body?'POST':'GET',headers:{origin:base,'x-socc-operator':'1','x-socc-operator-token':operator,'content-type':'application/json'},body:body?JSON.stringify(body):undefined});assert.ok(r.ok,route+' '+r.status);return r.json();}
function fakeAiit(initial='RESOLVED_PENDING_CONFIRMATION'){const tickets=[];let creates=0,reopens=0;return {tickets,get creates(){return creates},get reopens(){return reopens},async find(marker){return tickets.filter(t=>t.title.startsWith(marker+' '))},async create(p){creates++;const t={...p,id:'fake-'+creates,ticketNumber:'FAKE-'+creates,status:initial};tickets.push(t);return t},async detail(id){return {ticket:tickets.find(t=>t.id===id)}},async reopen(id){reopens++;tickets.find(t=>t.id===id).status='ASSIGNED_TO_IT'}};}
test('blinded ticket mapping excludes hidden remedy and private key',()=>{const {payload}=ticketInput({id:randomUUID(),category:'Network',symptom:'Sites fail',signal:'Lookup error',key:'secret-key',action:'secret-remedy',title:'secret-title'});const s=JSON.stringify(payload);for(const v of ['secret-key','secret-remedy','secret-title'])assert.ok(!s.includes(v));assert.equal(payload.serviceCategoryId,'cat-internet-conn');assert.throws(()=>createSoccClient({base:'http://localhost:7070',token}));});
test('actual SOCC fault -> AIIT contract double -> dedup, acknowledgement, false proposal rejection, escalation, recovery',async()=>{const f=await op('faults',{key:'dns-fail',impact:'office'});const aiit=fakeAiit();let report;const bridge=createBridge({socc,aiit,runId:'run1',report:r=>{report=r}});await bridge.tick();assert.equal(aiit.creates,1);assert.equal(aiit.reopens,1);assert.equal(report.records[0].verification,false);assert.equal(report.records[0].ticketStatus,'ASSIGNED_TO_IT');assert.equal((await op('metrics')).observed,1);assert.equal((await socc.observations()).incidents.find(x=>x.id===f.id).escalation,'IT');await bridge.tick();assert.equal(aiit.creates,1);assert.equal(aiit.reopens,1);aiit.tickets[0].status='ESCALATED_TO_CTO';await bridge.tick();assert.equal((await socc.observations()).incidents.find(x=>x.id===f.id).escalation,'CTO');await op('restore',{id:f.id});await bridge.tick();assert.equal(report.records[0].verification,true);assert.equal(report.records[0].evidence,'loopback-protocol');assert.equal(aiit.tickets[0].status,'ESCALATED_TO_CTO');bridge.stop();});
test('paused SOCC prevents new ticket processing',async()=>{await op('faults',{key:'mail-send',impact:'office'});await op('emergency',{paused:true});const aiit=fakeAiit();let report;const bridge=createBridge({socc,aiit,runId:'run2',report:r=>{report=r}});await bridge.tick();assert.equal(aiit.creates,0);assert.equal(report.state,'paused');await op('emergency',{paused:false});});
test('ambiguous creation stops without retry or acknowledgement',async()=>{const before=(await op('metrics')).observed;const aiit=fakeAiit();let calls=0,report;aiit.create=async()=>{calls++;throw Error('lost response')};const bridge=createBridge({socc,aiit,runId:'run3',report:r=>{report=r}});await assert.rejects(bridge.tick(),/lost response/);await bridge.tick();assert.equal(calls,1);assert.equal(report.state,'halted');assert.equal((await op('metrics')).observed,before);await op('reset',{confirm:'RESET'});});
test('Phase 4 autonomous low-risk repair executes and verifies while a generic approval cannot authorize privileged repair',async()=>{
  const dnsFault=await op('faults',{key:'dns-fail',impact:'office'});
  const dirFault=await op('faults',{key:'directory',impact:'office'});
  const aiit=fakeAiit();
  const approvals=new Map();
  aiit.detail=async id=>{
    const ticket=aiit.tickets.find(t=>t.id===id);
    return {ticket,approvals:approvals.get(id)||[]};
  };
  aiit.comment=async()=>{};
  let report;
  const bridge=createBridge({socc,aiit,runId:'run4',enableAutonomousRepair:true,report:r=>{report=r}});
  await bridge.tick();
  const dnsRec=report.records.find(r=>r.incidentId===dnsFault.id);
  const dirRec=report.records.find(r=>r.incidentId===dirFault.id);
  assert.equal(dnsRec.executedAction,'restart-dns');
  assert.equal(dnsRec.actionAccepted,true);
  assert.equal(dnsRec.verification,true);
  assert.equal(dirRec.executedAction,null);
  assert.equal(dirRec.verification,false);
  approvals.set(dirRec.ticketId,[{id:'app-1',status:'APPROVED'}]);
  await bridge.tick();
  const dirRecAfter=report.records.find(r=>r.incidentId===dirFault.id);
  assert.equal(dirRecAfter.executedAction,null);
  assert.equal(dirRecAfter.verification,false);
  await op('reset',{confirm:'RESET'});
});

test('a rejected repair stays unverified and is not attempted again', async () => {
  const fault = await op('faults', {key:'dns-fail', impact:'office'});
  const aiit = fakeAiit();
  const comments = [];
  aiit.comment = async (_id, text) => { comments.push(text); };
  let attempts = 0;
  let report;
  const bridge = createBridge({
    socc: {
      ...socc,
      async repair(id) {
        attempts++;
        return socc.repair(id, 'restart-directory');
      },
    },
    aiit,
    runId: 'rejected-repair',
    enableAutonomousRepair: true,
    report(result) { report = result; },
  });
  await bridge.tick();
  await bridge.tick();
  const row = report.records.find(record => record.incidentId === fault.id);
  assert.equal(attempts, 1);
  assert.equal(row.actionAccepted, false);
  assert.equal(row.verification, false);
  assert.equal(row.ticketStatus, 'ASSIGNED_TO_IT');
  assert.equal(row.outcome, 'not independently restored');
  assert.equal(comments.length, 1);
  assert.match(comments[0], /could not confirm/);
  assert.equal((await socc.observations()).incidents.find(incident => incident.id === fault.id).status, 'active');
  await op('restore', {id:fault.id});
});
