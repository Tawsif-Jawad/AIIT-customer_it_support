import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {once} from 'node:events';
import {createHmac,randomUUID} from 'node:crypto';
const dir=mkdtempSync(path.join(tmpdir(),'socc-test-'));const token='test-only-token-'.repeat(4),operatorToken='operator-only-token-'.repeat(4);let port,base,child,id,manual;
const diagnosticKey='a'.repeat(64);
async function start(){child=spawn(process.execPath,['server.mjs'],{env:{...process.env,PORT:String(port),SOCC_DATA_DIR:dir,SOCC_TOKEN:token,SOCC_OPERATOR_TOKEN:operatorToken,SOCC_DIAGNOSTIC_KEY:diagnosticKey,SOCC_LIVE_LAB_PORT:''},stdio:['ignore','pipe','pipe']});await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('startup timeout')),5000);child.stdout.on('data',()=>{clearTimeout(timeout);resolve();});child.on('exit',()=>{clearTimeout(timeout);reject(Error('server exited'));});});}
async function stop(){if(child&&child.exitCode===null){child.kill();await once(child,'exit');}}
before(async()=>{const s=net.createServer();s.listen(0,'127.0.0.1');await once(s,'listening');port=s.address().port;await new Promise(r=>s.close(r));base=`http://127.0.0.1:${port}`;await start();});
after(async()=>{await stop();rmSync(dir,{recursive:true,force:true});});
async function call(p,b,mode='operator'){const headers=mode==='integration'?{Authorization:'Bearer '+token}:mode==='operator'?{Origin:base,'X-SOCC-Operator':'1','X-SOCC-Operator-Token':operatorToken}:{};const r=await fetch(base+p,{headers:{...headers,...(b===undefined?{}:{'Content-Type':'application/json'})},...(b===undefined?{}:{method:'POST',body:JSON.stringify(b)})});return [r.status,await r.json()];}
test('health, dashboard assets, 28 scenarios',async()=>{assert.equal((await call('/health'))[1].simulationOnly,true);assert.equal((await call('/health'))[1].version,'1.0.0-rc.1');for(const p of ['/','/app.js','/style.css','/i18n.js'])assert.equal((await fetch(base+p)).status,200);assert.equal((await call('/api/catalog'))[1].length,28);});
test('integration authorization and operator origin checks',async()=>{assert.equal((await call('/api/integration/observations',undefined,'none'))[0],401);assert.equal((await call('/api/catalog',undefined,'integration'))[0],401);assert.equal((await call('/api/state',undefined,'integration'))[0],401);assert.equal((await call('/api/faults',{key:'dns-fail',impact:'office'},'none'))[0],403);});
test('inject and reject duplicate and invalid fault',async()=>{const [status,f]=await call('/api/faults',{key:'dns-fail',impact:'office'});assert.equal(status,201);id=f.id;assert.equal((await call('/api/faults',{key:'dns-fail',impact:'office'}))[0],409);assert.equal((await call('/api/faults',{key:'unknown',impact:'office'}))[0],400);});
test('integration observations hide answer key',async()=>{const [status,b]=await call('/api/integration/observations',undefined,'integration');assert.equal(status,200);const f=b.incidents[0];assert.equal(f.id,id);for(const k of ['key','action','title'])assert.equal(Object.hasOwn(f,k),false);});
test('incorrect action rejected; correct action restores; repeated action rejected',async()=>{let [code,b]=await call('/api/integration/actions',{incidentId:id,action:'restart-mail'},'integration');assert.equal(code,200);assert.equal(b.accepted,false);assert.equal(b.observation.status,'active');[code,b]=await call('/api/integration/actions',{incidentId:id,action:'restart-dns'},'integration');assert.equal(b.accepted,true);assert.equal(b.observation.status,'resolved');assert.equal((await call('/api/integration/actions',{incidentId:id,action:'restart-dns'},'integration'))[0],409);});
test('manual-only security incident cannot be restored by API action',async()=>{manual=(await call('/api/faults',{key:'malware',impact:'individual'}))[1].id;const [,b]=await call('/api/integration/actions',{incidentId:manual,action:'restart-application'},'integration');assert.equal(b.accepted,false);assert.equal(b.observation.status,'active');});
test('state persists across restart; reset preserves history',async()=>{await stop();await start();const [,s]=await call('/api/state');assert.equal(s.faults.length,2);assert.equal(s.faults.find(f=>f.id===manual).status,'active');assert.equal((await call('/api/reset',{confirm:'no'}))[0],400);assert.equal((await call('/api/reset',{confirm:'RESET'}))[0],200);const [,t]=await call('/api/state');assert.ok(t.faults.every(f=>f.status==='resolved'));assert.ok(t.events.some(e=>e.type==='action_rejected'));assert.ok(t.events.some(e=>e.type==='reset'));});
test('office configuration, profiles, scoped directory and mailbox checks',async()=>{const [code,o]=await call('/api/office',{name:'Test office',units:3,departments:2,employees:300});assert.equal(code,200);assert.equal(o.employees.length,300);assert.equal(o.departments.length,6);assert.equal((await call('/api/office',{name:'bad',units:2,departments:2,employees:1}))[0],400);const [,ps]=await call('/api/profiles',{operation:'save',name:'Large office'});assert.equal(ps.length,1);const [,f]=await call('/api/faults',{key:'locked',impact:'individual',targetId:'employee-005'});assert.deepEqual(f.affectedEmployees,['employee-005']);assert.equal((await call('/api/integration/directory-check',{employeeId:'employee-005'},'integration'))[1].status,'locked');assert.equal((await call('/api/integration/directory-check',{employeeId:'employee-006'},'integration'))[1].status,'available');assert.equal((await call('/api/office',{name:'blocked',units:1,departments:1,employees:2}))[0],409);assert.equal((await call('/api/faults',{key:'mail-full',impact:'individual',targetId:'employee-005'}))[0],201);assert.equal((await call('/api/integration/mail-check',{employeeId:'employee-005'},'integration'))[1].canReceive,false);await call('/api/reset',{confirm:'RESET'});assert.equal((await call('/api/profiles',{operation:'load',id:ps[0].id}))[0],200);});
test('real DNS and SMTP fixture outage and repair; mismatched resolution claims',async()=>{const [,baseline]=await call('/api/lab');assert.equal(baseline.dns,true);assert.equal(baseline.smtp,true);const [,d]=await call('/api/faults',{key:'dns-fail',impact:'office'});const [,m]=await call('/api/faults',{key:'mail-send',impact:'office'});const [,down]=await call('/api/integration/probes',undefined,'integration');assert.equal(down.dns,false);assert.equal(down.smtp,false);assert.equal((await call('/api/integration/verify',{incidentId:d.id,claimResolved:true},'integration'))[1].verified,false);for(const [f,action] of [[d,'restart-dns'],[m,'restart-mail']]){const [,r]=await call('/api/integration/actions',{incidentId:f.id,action},'integration');assert.equal(r.verification.verified,true);assert.equal(r.verification.evidence,'loopback-protocol');}assert.equal((await call('/api/metrics'))[1].claimMismatches,1);});
test('scenario transaction, escalation ordering, stop and resume',async()=>{const [,sc]=await call('/api/scenarios',{operation:'save',name:'Outage drill',keys:['dns-fail','malware']});const key=sc[0].id;const [,run]=await call('/api/scenarios',{operation:'run',id:key});assert.equal(run.incidentIds.length,2);const before=(await call('/api/state'))[1].faults.length;assert.equal((await call('/api/scenarios',{operation:'run',id:key}))[0],409);assert.equal((await call('/api/state'))[1].faults.length,before);const m=run.incidentIds[1];assert.equal((await call('/api/integration/acknowledge',{incidentId:m},'integration'))[0],200);assert.equal((await call('/api/integration/escalate',{incidentId:m,role:'CTO'},'integration'))[0],409);for(const role of ['IT','CTO'])assert.equal((await call('/api/integration/escalate',{incidentId:m,role},'integration'))[0],200);await call('/api/emergency',{paused:true});assert.equal((await call('/api/faults',{key:'disk',impact:'office'}))[0],409);assert.equal((await call('/api/integration/actions',{incidentId:run.incidentIds[0],action:'restart-dns'},'integration'))[0],409);await call('/api/reset',{confirm:'RESET'});await call('/api/emergency',{paused:false});});
test('bounded automation stops and remains stopped after restart',async()=>{await call('/api/automation',{operation:'start',count:2,seed:13,interval:1000});let s;for(let i=0;i<30;i++){s=(await call('/api/state'))[1];if(!s.automation.enabled)break;await new Promise(r=>setTimeout(r,150));}assert.equal(s.automation.enabled,false);assert.equal(s.faults.filter(f=>f.source==='automation').length,2);await call('/api/reset',{confirm:'RESET'});await call('/api/automation',{operation:'start',count:10,seed:4,interval:60000});await stop();await start();assert.equal((await call('/api/state'))[1].automation.enabled,false);await call('/api/reset',{confirm:'RESET'});});
test('stress: 300 concurrent active incidents, bounded cap, reset and durable archive',async()=>{const t=performance.now();const requests=Array.from({length:300},(_,i)=>({key:'disk',impact:'individual',targetId:`workstation-${String(i+1).padStart(3,'0')}`}));for(let i=0;i<requests.length;i+=15){const r=await Promise.all(requests.slice(i,i+15).map(b=>call('/api/faults',b)));assert.ok(r.every(x=>x[0]===201));}const [,m]=await call('/api/metrics');assert.equal(m.active,300);assert.equal(m.affectedEmployees,300);assert.equal((await call('/api/faults',{key:'locked',impact:'office'}))[0],409);assert.equal((await call('/api/archive',{confirm:'ARCHIVE'}))[0],409);await call('/api/reset',{confirm:'RESET'});const [,arch]=await call('/api/archive',{confirm:'ARCHIVE'});assert.ok(arch.archived.faults.length>=300);assert.ok((await import('node:fs')).existsSync(path.join(dir,'archives',arch.archiveId+'.json')));assert.equal((await call('/api/metrics'))[1].active,0);console.log(`Stress evidence: 300 active faults created/reset/archived in ${Math.round(performance.now()-t)} ms`);});
test('invalid targets, origin, integration isolation and no arbitrary commands',async()=>{assert.equal((await call('/api/faults',{key:'locked',impact:'individual',targetId:'unknown'}))[0],400);assert.equal((await call('/api/faults',{key:'dns-fail',impact:'department'}))[0],400);assert.equal((await call('/api/integration/actions',{incidentId:'unknown',action:'shell-command'},'integration'))[0],400);assert.equal((await call('/api/metrics',undefined,'integration'))[0],401);assert.equal((await call('/api/integration/inventory',undefined,'operator'))[0],401);assert.equal((await call('/api/emergency',{paused:true},'integration'))[0],403);const r=await fetch(base+'/api/reset',{method:'POST',headers:{'Content-Type':'application/json','X-SOCC-Operator':'1','X-SOCC-Operator-Token':operatorToken,Origin:'https://example.test'},body:'{"confirm":"RESET"}'});assert.equal(r.status,403);});
test('reference client connectivity and non-loopback rejection',async()=>{const {createSoccClient}=await import('./scripts/integration-client.mjs');assert.throws(()=>createSoccClient({base:'https://example.test',token}));const c=createSoccClient({base,token});assert.ok(Array.isArray((await c.observations()).incidents));assert.equal((await c.probes()).dns,true);});

test('unconfigured Live Lab reports unavailable and rejects integration and arbitrary operations', async () => {
  assert.equal((await call('/api/live-lab', undefined, 'integration'))[0], 401);
  const [status, health] = await call('/api/live-lab');
  assert.equal(status, 503);
  assert.deepEqual(health, {mode:'live-lab',status:'unavailable'});
  assert.equal((await call('/api/live-lab', {operation:'shell'}))[0], 400);
  assert.equal((await call('/api/live-lab', {operation:'latency'}, 'integration'))[0], 403);
  assert.equal((await fetch(base+'/live-lab.js')).status, 200);
});

test('operator authentication distinguishes missing vs invalid access codes and never leaks token in /health', async () => {
  const missingRes = await fetch(base + '/api/catalog');
  assert.equal(missingRes.status, 401);
  assert.deepEqual(await missingRes.json(), { error: 'Operator access code required' });

  const blankRes = await fetch(base + '/api/catalog', { headers: { 'X-SOCC-Operator-Token': '   ' } });
  assert.equal(blankRes.status, 401);
  assert.deepEqual(await blankRes.json(), { error: 'Operator access code required' });

  const wrongLenRes = await fetch(base + '/api/catalog', { headers: { 'X-SOCC-Operator-Token': 'wrong-short-token' } });
  assert.equal(wrongLenRes.status, 401);
  assert.deepEqual(await wrongLenRes.json(), { error: 'Invalid operator access code for this SOCC instance' });

  const wrong64Res = await fetch(base + '/api/catalog', { headers: { 'X-SOCC-Operator-Token': 'f'.repeat(operatorToken.length) } });
  assert.equal(wrong64Res.status, 401);
  assert.deepEqual(await wrong64Res.json(), { error: 'Invalid operator access code for this SOCC instance' });

  const validRes = await fetch(base + '/api/catalog', { headers: { 'X-SOCC-Operator-Token': `  ${operatorToken}  ` } });
  assert.equal(validRes.status, 200);

  const healthBody = await (await fetch(base + '/health')).json();
  assert.equal(typeof healthBody.operatorTokenFile, 'string');
  assert.equal(JSON.stringify(healthBody).includes(operatorToken), false);
});


test('diagnostic bearer is restricted to one employee, operation and read route',async()=>{
  const employeeId='employee-003',operation='mail-probe';
  const bearer=createHmac('sha256',diagnosticKey).update('office-diagnostics:v1:'+employeeId+':'+operation).digest('hex');
  const headers={Authorization:'Bearer '+bearer,'Content-Type':'application/json',Origin:base,'X-SOCC-Operator':'1'};
  const post=(route,input,alternate=headers)=>fetch(base+route,{method:'POST',headers:alternate,body:JSON.stringify(input)});
  const route='/api/integration/live-lab/model-evidence';
  const request={employeeId,operation,correlationId:randomUUID()};
  const workstation={...request,employeeId:'employee-001',operation:'workstation-status'};
  const scoped=createHmac('sha256',diagnosticKey).update('office-diagnostics:v1:employee-001:workstation-status').digest('hex');
  assert.equal((await post(route,workstation)).status,401);
  assert.equal((await post(route,workstation,{...headers,Authorization:'Bearer '+token})).status,401);
  assert.equal((await post(route,{...workstation,employeeId}, {...headers,Authorization:'Bearer '+scoped})).status,400);
  assert.equal((await post(route,workstation,{...headers,Authorization:'Bearer '+scoped})).status,503);
  assert.equal((await post(route,request)).status,503); // Authorized, native runner deliberately absent.
  assert.equal((await post(route,{...request,employeeId:'employee-005'})).status,401);
  assert.equal((await post(route,{...request,operation:'network-probe'})).status,401);
  for(const candidate of ['/api/integration/live-lab/recovery','/api/integration/actions',
    '/api/v3/faults','/api/v3/faults/rollback','/api/v3/emergency-restore']){
    assert.equal((await post(candidate,{})).status,401);
  }
  for(const candidate of ['/api/v3/overview','/api/catalog','/api/integration/live-lab/enterprise/mail/employee-005']){
    assert.equal((await fetch(base+candidate,{headers})).status,401);
  }
});
