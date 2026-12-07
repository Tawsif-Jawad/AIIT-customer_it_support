import { lifecycleBroker } from './live-lab/lifecycle.mjs';
import { modelEvidence } from './live-lab/model-evidence.mjs';
import { enterpriseEvidence } from './live-lab/enterprise.mjs';
import { createLiveRecovery } from './live-lab/recovery.mjs';
import http from 'node:http';
import {createHash,createHmac,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync,renameSync,mkdirSync,unlinkSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {catalog,actions} from './scenarios.mjs';
import {buildOffice,migrate,createFault,randomStep,metrics,check,MAX_EVENTS} from './office.mjs';
import {startLab} from './lab.mjs';
import {configuredLiveLab,endpointIds,enterpriseEmployeeIds,incidentIdPattern} from './live-lab/client.mjs';
import {createDockerServiceAdapter,createLinuxRouterAdapter,createNativeVirtualizationAdapter} from './v3/adapters.mjs';
import {createFaultEngine} from './v3/fault-engine.mjs';
const liveLab=configuredLiveLab();
const diagnosticKey=process.env.SOCC_DIAGNOSTIC_KEY;
if(diagnosticKey&&!/^[a-f0-9]{64}$/.test(diagnosticKey))throw Error('Invalid diagnostic signing key');
const liveRepairToken=process.env.SOCC_LIVE_REPAIR_TOKEN;
const liveGrantKey=process.env.SOCC_LIVE_REPAIR_GRANT_TOKEN;
if(liveRepairToken&&(!/^[a-f0-9]{64}$/.test(liveRepairToken)||!/^[a-f0-9]{64}$/.test(liveGrantKey)||liveGrantKey===liveRepairToken))throw Error('Distinct Live Lab repair credentials are required');
const root=path.dirname(fileURLToPath(import.meta.url));
const port=Number(process.env.PORT||7070);
const host='127.0.0.1';
const dataDir=process.env.SOCC_DATA_DIR||path.join(root,'data');
mkdirSync(dataDir,{recursive:true,mode:0o700});
const stateFile=path.join(dataDir,'state.json');
const tokenFile=path.join(dataDir,'integration-token');
const token=process.env.SOCC_TOKEN||(existsSync(tokenFile)?readFileSync(tokenFile,'utf8').trim():randomBytes(32).toString('hex'));
if(diagnosticKey&&[token,liveRepairToken,liveGrantKey,process.env.SOCC_LIVE_MAIL_TOKEN].includes(diagnosticKey))throw Error('Diagnostic signing key must be separate');
if(token.length<32) throw Error('SOCC_TOKEN must be at least 32 characters');
if(!process.env.SOCC_TOKEN&&!existsSync(tokenFile))writeFileSync(tokenFile,token,{mode:0o600,flag:'wx'});
const operatorFile=path.join(dataDir,'operator-token');
const operatorToken=process.env.SOCC_OPERATOR_TOKEN||(existsSync(operatorFile)?readFileSync(operatorFile,'utf8').trim():randomBytes(32).toString('hex'));
if(operatorToken.length<32||operatorToken===token||operatorToken===diagnosticKey)throw Error('Operator token must be distinct and at least 32 characters');
if(!process.env.SOCC_OPERATOR_TOKEN&&!existsSync(operatorFile))writeFileSync(operatorFile,operatorToken,{mode:0o600,flag:'wx'});
function isActiveSoccLockHolder(pid){if(!Number.isInteger(pid)||pid<=1||pid===process.pid)return false;try{process.kill(pid,0);}catch(e){return e.code==='EPERM';}try{const args=execFileSync('ps',['-p',String(pid),'-o','args='],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();return args.length>0&&args.includes('server.mjs');}catch{return true;}}
const lockFile=path.join(dataDir,'writer.lock');try{writeFileSync(lockFile,String(process.pid),{mode:0o600,flag:'wx'});}catch(e){if(e.code==='EEXIST'){const raw=existsSync(lockFile)?readFileSync(lockFile,'utf8').trim():'';const holder=Number(raw);if(isActiveSoccLockHolder(holder))throw Error(`Data directory already locked by active SOCC process (PID ${holder}). Stop the other SOCC instance; see README for stale-lock recovery.`);try{unlinkSync(lockFile);}catch{}writeFileSync(lockFile,String(process.pid),{mode:0o600,flag:'wx'});console.warn(`Recovered stale writer.lock from inactive PID ${raw||'unknown'}`);}else throw e;}
process.on('exit',()=>{try{if(existsSync(lockFile)&&readFileSync(lockFile,'utf8').trim()===String(process.pid))unlinkSync(lockFile);}catch{}});
let state=migrate(existsSync(stateFile)?JSON.parse(readFileSync(stateFile,'utf8')):{faults:[],events:[]});
function commit(next){const tmp=stateFile+'.tmp';writeFileSync(tmp,JSON.stringify(next,null,2),{mode:0o600,flush:true});renameSync(tmp,stateFile);state=next;}
function change(fn){const next=structuredClone(state);const result=fn(next);commit(next);return result;}
function event(s,type,f,detail=''){if(s.events.length>=MAX_EVENTS&&!['resolved','reset','emergency_stop','resumed','archived'].includes(type))fail(409,'Audit capacity reached; restore and archive history');s.events.push({sequence:(s.events.at(-1)?.sequence||0)+1,at:new Date().toISOString(),type,incidentId:f?.id||null,detail});}
const view=f=>({hasDnsReceipt:!!f.dnsReceipt,id:f.id,category:f.category,target:f.target,symptom:f.symptom,signal:f.signal,status:f.status,impact:f.impact,createdAt:f.createdAt,resolvedAt:f.resolvedAt||null,affectedEmployees:f.affectedEmployees||[],complaint:f.complaint||{message:f.symptom},escalation:f.escalation||null});
function fail(status,message){throw Object.assign(new Error(message),{status});}
function auth(req){const supplied=Buffer.from(req.headers.authorization||'');const expected=Buffer.from('Bearer '+token);if(supplied.length!==expected.length||!timingSafeEqual(supplied,expected))fail(401,'Invalid integration token');}
function operatorRead(req){const raw=String(req.headers['x-socc-operator-token']??'').trim();if(!raw)fail(401,'Operator access code required');const supplied=Buffer.from(raw);const expected=Buffer.from(operatorToken);const padded=supplied.length===expected.length?supplied:expected;const valid=timingSafeEqual(padded,expected)&&supplied.length===expected.length;if(!valid)fail(401,'Invalid operator access code for this SOCC instance');}
function operator(req){if(req.headers['x-socc-operator']!=='1'||req.headers.origin!==`http://${req.headers.host}`)fail(403,'Same-origin operator request required');operatorRead(req);}
async function body(req){if(!req.headers['content-type']?.startsWith('application/json'))fail(415,'JSON required');let chunks=[],len=0;for await(const c of req){len+=c.length;if(len>131072)fail(413,'Request too large');chunks.push(c);}try{const b=JSON.parse(Buffer.concat(chunks).toString());if(!b||typeof b!=='object'||Array.isArray(b))throw Error();return b;}catch{fail(400,'Invalid JSON object');}}
function getFault(s,id){const f=s.faults.find(f=>f.id===id);if(!f)fail(404,'Incident not found');return f;}
function close(s,f,actor){if(f.status!=='active')fail(409,'Incident is already resolved');f.status='resolved';f.resolvedAt=new Date().toISOString();f.resolvedBy=actor;event(s,'resolved',f,actor);return f;}
const lab=await startLab(()=>state);
async function verify(f){const cleared=f.status==='resolved';let probe=null;if(['dns-fail','internet-off'].includes(f.key))probe=await lab.probeDNS();if(f.key==='mail-send')probe=await lab.probeSMTP();return {incidentCleared:cleared,serviceReachable:probe,verified:cleared&&probe!==false,evidence:probe===null?'virtual-state':'loopback-protocol'};}
const vzAdapter=createNativeVirtualizationAdapter({port:Number(process.env.SOCC_LIVE_LAB_PORT),tokenFile:process.env.SOCC_LIVE_LAB_TOKEN_FILE});
const routerAdapter=createLinuxRouterAdapter(vzAdapter);
const dockerAdapter=createDockerServiceAdapter({composeFile:path.resolve(root,'../infra/virtual-office/docker-compose.office.yml')});
const v3Engine=createFaultEngine({vzAdapter,routerAdapter,dockerAdapter,dataDir,getState:()=>state,change,fail});
const live = createLiveRecovery({lab:liveLab,repairToken:liveRepairToken,grantKey:liveGrantKey,getState:()=>state,change,fail,onV3Repaired(id,{verified,ticketId,after}){
 const cur=state.v3Faults?.[id];
 if(!cur||['RESOLVED','EXPIRED'].includes(cur.state))return;
 const at=new Date().toISOString();
 change(s=>{
  const f=s.v3Faults?.[id];
  if(!f)return;
  f.state=verified?'RESOLVED':'ROLLBACK_FAILED';
  f.updatedAt=at;
  if(verified)f.resolvedAt=at;
  f.recoveryAttribution=verified?'AIIT_APPROVAL_ASSISTED_REPAIR':'AIIT_REPAIR_UNVERIFIED_ESCALATED';
  f.aiitTicketId=ticketId||f.aiitTicketId;
  f.recoveryVerificationEvidence=after||null;
  f.history.push({state:f.state,at,detail:verified?'Verified recovery via AIIT IT-approved runbook':'AIIT repair attempt unverified; referred to IT'});
 });
}});
const lifecycle=lifecycleBroker({lab:liveLab,key:liveGrantKey,getState:()=>state,change,fail});
void v3Engine.reconcileOnStartup().catch(()=>{});
const server=http.createServer(async(req,res)=>{res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Content-Security-Policy',"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");const json=(code,x)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(x));};try{
 if(![`127.0.0.1:${port}`,`localhost:${port}`].includes(req.headers.host))fail(403,'Loopback host required');
 const u=new URL(req.url,'http://localhost');const p=u.pathname;const m=req.method;
 if(m==='GET'&&['/','/workstation','/app.js','/style.css','/i18n.js','/workspace.js','/live-lab.js','/v3-office.js','/workstation.js','/simple.js','/simple-text.js','/simple-model.js'].includes(p)){const file=p==='/'?'index.html':p==='/workstation'?'workstation.html':p.slice(1);const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css'}[path.extname(file)];res.writeHead(200,{'Content-Type':mime+'; charset=utf-8'});return res.end(readFileSync(path.join(root,'public',file)));}
 if(m==='GET'&&p==='/health'){const relTok=path.relative(root,operatorFile);const operatorTokenFile=process.env.SOCC_OPERATOR_TOKEN_FILE_HINT||(process.env.SOCC_OPERATOR_TOKEN?'SOCC_OPERATOR_TOKEN (environment)':relTok.startsWith('..')?operatorFile:relTok);return json(200,{ok:true,port,simulationOnly:!liveLab,v3Enabled:vzAdapter.configured,v3Release:'3.0.0',operatorTokenFile,version:'1.0.0-rc.1'});}
 if(m==='GET'&&p==='/api/employee-workstation/config'){
  return json(200,{employeeId:'employee-001',aiitEmail:'employee1@example.test',deviceId:'workstation-001',sbu:'Business unit 1 (OFFICE-ALDER)',aiitPortalUrl:process.env.SOCC_AIIT_PUBLIC_URL||'http://127.0.0.1:3120/app'});
 }
 if(m==='POST'&&p==='/api/employee-workstation'){
  if(req.headers.origin!==`http://${req.headers.host}`)fail(403,'Same-origin workstation request required');
  const b=await body(req);
  if(!['status','mail-sync','mail-send','web-browse','files-probe','files-list','files-read'].includes(b.action))fail(403,'Operation not permitted on employee workstation');
  if(b.action==='files-read'&&(!['dept-1-1','dept-2-1'].includes(b.share)||typeof b.name!=='string'||!/^[a-z0-9][a-z0-9._-]{0,63}\.(txt|csv)$/.test(b.name)))fail(400,'File not allowed');
  if(!vzAdapter.configured)return json(503,{ok:false,error:'Virtual office VM runner is offline'});
  const r=await vzAdapter.workstationAction(b);
  if(b.action==='status'&&r.data&&typeof r.data==='object'){
   const sanitized={...r.data};
   delete sanitized.activeEndpointFaults;
   return json(r.status,sanitized);
  }
  return json(r.status,r.data);
 }
 if(p.startsWith('/api/v3/')){
  if(m==='GET'&&p==='/api/v3/overview'){
   operatorRead(req);
   let bridge=null;try{const raw=readFileSync(path.join(dataDir,'aiit-bridge-report.json'),'utf8');if(raw.length<=2_000_000)bridge=JSON.parse(raw);}catch{}
   const ov=await v3Engine.overview();
   return json(200,{...ov,bridge,aiitPortalUrl:process.env.SOCC_AIIT_PUBLIC_URL||'http://127.0.0.1:3120/app'});
  }
  operator(req);
  const b=await body(req);
  if(m==='POST'&&p==='/api/v3/faults'){
   const resV3=await v3Engine.injectFault({faultId:b.faultId,target:b.target,durationSeconds:b.durationSeconds,param:b.param,idempotencyKey:b.idempotencyKey,actor:'operator'});
   if(resV3.fault?.state==='ACTIVE'&&!resV3.idempotentReplay&&['mail-incoming-block','mail-outgoing-block'].includes(resV3.fault.key)){
    const f=resV3.fault;
    const emp=f.target;
    const seg=emp==='employee-001'?'Business unit 1':emp==='employee-005'||emp==='employee-006'?'Business unit 3':'Business unit 2';
    const dept=({'employee-001':'dept-1-1','employee-003':'dept-2-1','employee-004':'dept-2-2','employee-005':'dept-3-1','employee-006':'dept-3-2','employee-007':'dept-1-1','employee-008':'dept-1-2'})[emp]||'dept-1-1';
    const baseMail=f.baselineEvidence?.mail;
    const obsMail=f.activeVerificationEvidence?.affected?.mail;
    if(baseMail&&obsMail){
     await live.registerV3Incident({
      id:f.instanceId,
      kind:f.key==='mail-incoming-block'?'live-emp-imap':'live-emp-smtp',
      employeeId:emp,
      expiresAt:f.expiresAt,
      baselineProbe:{source:'guest-enterprise-probe',service:'mail',employeeId:emp,segment:seg,departmentId:dept,measuredAt:f.createdAt,data:baseMail},
      observedProbe:{source:'guest-enterprise-probe',service:'mail',employeeId:emp,segment:seg,departmentId:dept,measuredAt:f.activatedAt,data:obsMail},
     });
    }
   }
   change(s=>event(s,'v3_fault_'+resV3.fault.state.toLowerCase(),null,`${resV3.fault.faultId} on ${resV3.fault.target}`));
   return json(resV3.status,resV3);
  }
  if(m==='POST'&&p==='/api/v3/faults/rollback'){
   check(typeof b.instanceId==='string'&&incidentIdPattern.test(b.instanceId),'Valid fault instanceId required');
   const resRb=await v3Engine.rollbackFault(b.instanceId,{actor:'operator',attribution:'SOCC_OPERATOR_RECOVERY'});
   change(s=>{if(s.liveIncidents?.[b.instanceId])s.liveIncidents[b.instanceId].lifecycle='ended';event(s,'v3_fault_rollback',null,`${resRb.fault.faultId} (${resRb.fault.state})`);});
   return json(resRb.status,resRb);
  }
  if(m==='POST'&&p==='/api/v3/scenarios/run'){
   check(typeof b.scenarioId==='string'&&b.scenarioId.length>0,'Scenario ID required');
   const runRes=await v3Engine.runScenario(b.scenarioId,{actor:'operator'});
   change(s=>event(s,'v3_scenario_run',null,`${runRes.scenarioId} (${runRes.faults.length} step)`));
   return json(201,runRes);
  }
  if(m==='POST'&&p==='/api/v3/emergency-restore'){
   check(b.confirm==='EMERGENCY_RESTORE','Emergency restore confirmation required');
   const emRes=await v3Engine.emergencyRestore({actor:'operator'});
   change(s=>{s.automation.enabled=false;for(const f of s.faults.filter(x=>x.status==='active'))close(s,f,'emergency-restore');for(const rec of Object.values(s.liveIncidents??{}))if(rec.lifecycle==='active')rec.lifecycle='ended';event(s,'emergency_stop',null,'SOCC 3.0 Emergency Restore executed');});
   return json(emRes.ok?200:503,emRes);
  }
  if(m==='POST'&&p==='/api/v3/test-mail'){
   if(!vzAdapter.configured)fail(503,'Live VM runner unavailable');
   const r=await vzAdapter.routerAction({action:'send-mail',sender:b.sender||'employee-003',recipient:b.recipient||'employee-001',messageId:b.messageId||`msg-${Date.now()}`,subject:b.subject||'Test Office Email',body:b.body||'Diagnostic test message.'});
   return json(r.status,r.data);
  }
  if(m==='POST'&&p==='/api/v3/server-mailbox'){
   if(!vzAdapter.configured)fail(503,'Live VM runner unavailable');
   const r=await vzAdapter.routerAction({action:'server-mailbox',recipient:b.recipient||'employee-001',messageId:b.messageId});
   return json(r.status,r.data);
  }
  fail(404,'Unknown V3 endpoint');
 }
 if(p==='/api/live-lab'){
  if(m==='GET'){
   operatorRead(req);
   const result=await live.snapshot();
   if(result.status!==200)return json(result.status,result.value);
   const lifecycleRuns=Object.values(state.lifecycleRuns??{}).slice(-12).reverse().map(run=>({
    employee:run.employee, action:run.action, state:run.state, steps:run.receipt?.steps??[],
   }));
   return json(200,{...result.value,recovery:live.history(result.value),
    lifecycleEnabled:process.env.SOCC_ENABLE_LIFECYCLE==='1',lifecycleRuns});
  }
  if(m==='POST'){
   operator(req);
   const result=await live.operator(await body(req));
   return json(result.status,result.value);
  }
 }
 const enterpriseRead=/^\/api\/(integration\/)?live-lab\/enterprise\/(directory|mail|files)\/(employee-00[13-8])$/.exec(p);
 if(m==='GET'&&enterpriseRead){
  if(enterpriseRead[1])auth(req);else operatorRead(req);
  const result=liveLab&&await liveLab.enterprise(enterpriseRead[2],enterpriseRead[3]);
  const evidence=enterpriseEvidence(result?.value);
  if(!evidence)return json(result?.status===409?409:503,{status:'unavailable'});
  return json(200,evidence);
 }
 if(p.startsWith('/api/integration/')){
  const scopedEvidenceRoute=m==='POST'&&p==='/api/integration/live-lab/model-evidence';
  if(!scopedEvidenceRoute)auth(req);
  if(m==='GET'&&p==='/api/integration/live-lab/vpn'){
   const result=liveLab&&await liveLab.vpn();
   if(result?.status!==200||!result.value.vpn)return json(503,{status:'unavailable'});
   return json(200,{...result.value.vpn,measuredAt:new Date().toISOString()});
  }
  if(m==='GET'&&p==='/api/integration/live-lab/system-health'){
   const snapshot=liveLab&&await liveLab(undefined,undefined,true);
   if(snapshot?.status!==200||snapshot.value.source!=='guest-probes'||!snapshot.value.systemHealth)return json(503,{status:'unavailable'});
   return json(200,{...snapshot.value.systemHealth,measuredAt:snapshot.value.measuredAt});
  }
  if(m==='POST'&&p==='/api/integration/live-lab/model-evidence'){
   const {operation,employeeId,correlationId}=await body(req);
   const workstation=operation==='workstation-status';
   const services={'directory-probe':'directory','mail-probe':'mail','share-probe':'files'};
   if(!enterpriseEmployeeIds.has(employeeId)||typeof correlationId!=='string'||!incidentIdPattern.test(correlationId)||
      (workstation ? employeeId!=='employee-001' : operation!=='network-probe'&&!Object.hasOwn(services,operation)))fail(400,'Unregistered evidence scope');
   if(workstation&&!diagnosticKey)fail(401,'Scoped workstation diagnostics are required');
   if(diagnosticKey){
    const expected=Buffer.from('Bearer '+createHmac('sha256',diagnosticKey)
      .update('office-diagnostics:v1:'+employeeId+':'+operation).digest('hex'));
    const supplied=Buffer.from(req.headers.authorization||'');
    if(supplied.length!==expected.length||!timingSafeEqual(supplied,expected)){
     if(workstation)fail(401,'Invalid workstation diagnostic scope');
     auth(req);
    }
   }else auth(req);
   if(!liveLab||state.paused)return json(503,{status:'unavailable'});
   if(workstation){
    const result=await vzAdapter.workstationAction({action:'status'});
    const row=result.data;
    if(!result.ok||!row?.ok||row.employeeId!==employeeId||row.deviceId!=='workstation-001'||
       row.vmRole!=='employee-linux-vm'||row.aiitUserId!=='FIC-001')return json(503,{status:'unavailable'});
    const age=Date.now()-Date.parse(row.measuredAt);
    if(!Number.isFinite(age)||age < -2000||age > 30000)return json(503,{status:'unavailable'});
    const pick=(value,keys)=>Object.fromEntries(keys.map(key=>[key,value?.[key]]));
    return json(200,{operation,correlationId,ok:true,employeeId,deviceId:row.deviceId,
      vmRole:row.vmRole,aiitUserId:row.aiitUserId,measuredAt:row.measuredAt,
      network:pick(row.network,['linkUp','gatewayReachable','dnsResolvedWeb','intranetHttpReachable','intranetHttpMs','packetLossPercent']),
      metrics:pick(row.metrics,['cpuBusyPercent','memoryTotalKiB','memoryAvailableKiB','testDiskTotalBytes','testDiskFreeBytes','companionAppRunning'])});
   }
   let reading;
   if(operation==='network-probe'){
    const r=await liveLab(undefined,undefined,true);
    if(r.status===200&&r.value.source==='guest-probes'){
     const data=r.value.endpoints.find(item=>item.employeeId===employeeId);
     if(data)reading={data,measuredAt:r.value.measuredAt};
    }
   }else{
    const r=await liveLab.enterprise(services[operation],employeeId);
    const result=r.status===200&&enterpriseEvidence(r.value);
    if(result&&result.employeeId===employeeId&&result.service===services[operation])reading=result;
   }
   const evidence=modelEvidence(operation,reading);
   return json(evidence.status==='measured'?200:503,{...evidence,employeeId,correlationId,
    measuredAt:reading?.measuredAt,source:'native-guest'});
  }
  const match=/^\/api\/integration\/live-lab\/match\/(directory|mail|files|network)\/(employee-00[13-8])$/.exec(p);
  if(m==='GET'&&match){
   const result=await live.match(match[1],match[2],u.searchParams.get('kind'));
   return json(200,{incident:result});
  }
  if(m==='POST'&&['/api/integration/live-lab/delivery','/api/integration/live-lab/mail-receipt'].includes(p)){
   const supplied=Buffer.from(req.headers['x-socc-mail-token']||'');
   const expected=Buffer.from(process.env.SOCC_LIVE_MAIL_TOKEN||'');
   if(!expected.length||supplied.length!==expected.length||!timingSafeEqual(supplied,expected))fail(403,'Mail delivery authorization required');
   const {employeeId,deliveryId}=await body(req);
   if(!enterpriseEmployeeIds.has(employeeId)||!incidentIdPattern.test(deliveryId))fail(400,'Unknown synthetic delivery scope');
   if(!liveLab||state.paused)fail(503,'Mail delivery unavailable');
   const result=p.endsWith('/mail-receipt') ? await liveLab.mailReceipt(employeeId,deliveryId) : await liveLab.deliver(employeeId,deliveryId);
   return json(result.status,{delivered:result.status===200&&result.value.data?.received===true});
  }
  if(m==='POST'&&p==='/api/integration/live-lab/enrollment'){
   if(!liveLab||!liveGrantKey||state.paused||process.env.SOCC_ENABLE_LIFECYCLE!=='1')fail(503,'Enrollment unavailable');
   const {employee,attempt,expiresAt,password,signature}=await body(req);
   if(typeof employee!=='string'||!/^employee-(?:00[3-9]|010)$/.test(employee)||
      typeof attempt!=='string'||!incidentIdPattern.test(attempt)||
      !Number.isSafeInteger(expiresAt)||expiresAt<=Date.now()||expiresAt-Date.now()>30000||
      typeof password!=='string'||!/^[-a-zA-Z0-9!@#$%^&*_=+.?]{12,100}$/.test(password)||
      typeof signature!=='string'||!/^[-a-f0-9]{64}$/.test(signature))fail(400,'Invalid enrollment request');
   const hash=createHash('sha256').update(password).digest('hex');
   const expected=createHmac('sha256',liveGrantKey).update(JSON.stringify(['enrollment-v1',employee,attempt,expiresAt,hash])).digest();
   const received=Buffer.from(signature,'hex');
   if(received.length!==expected.length||!timingSafeEqual(received,expected))fail(403,'Enrollment scope denied');
   if(Object.values(state.lifecycleRuns??{}).some(item=>item.employee===employee&&['running','unknown','partial'].includes(item.state)))
    fail(409,'Account needs IT reconciliation');
   const result=await liveLab.enroll(employee,attempt,password);
   return json(result.status,result.value);
  }
  if(m==='POST'&&p==='/api/integration/live-lab/lifecycle')return json(200,await lifecycle(await body(req)));
  if(m==='POST'&&p==='/api/integration/live-lab/recovery')return json(200,await live.recovery(req,await body(req)));
  if(m==='GET'&&p==='/api/integration/live-lab/measurements'){
   const result=await live.measurements();
   return json(result.status,result.value);
  }

  if(m==='GET'&&p==='/api/integration/observations')return json(200,{incidents:state.faults.map(view),paused:state.paused});
  if(m==='GET'&&p==='/api/integration/inventory')return json(200,{office:state.office});
  if(m==='POST'&&p==='/api/integration/directory-check'){const b=await body(req);const e=state.office.employees.find(e=>e.id===b.employeeId);if(!e)fail(404,'Unknown synthetic identity');const active=state.faults.filter(f=>f.status==='active'&&(f.affectedEmployees||[]).includes(e.id));const reason=active.some(f=>['directory','power'].includes(f.key))?'unavailable':active.some(f=>f.key==='locked')?'locked':active.some(f=>f.key==='password')?'password-expired':'available';return json(200,{employeeId:e.id,status:reason,fixture:'virtual-directory-state; no password authentication'});}
  if(m==='POST'&&p==='/api/integration/mail-check'){const b=await body(req);const e=state.office.employees.find(e=>e.id===b.employeeId);if(!e)fail(404,'Unknown synthetic identity');const active=state.faults.filter(f=>f.status==='active'&&(f.affectedEmployees||[]).includes(e.id));return json(200,{employeeId:e.id,canSend:!active.some(f=>['mail-send','mail-full','outlook','power'].includes(f.key)),canReceive:!active.some(f=>['mail-receive','mail-full','outlook','power'].includes(f.key)),fixture:'virtual-mailbox-state'});}
  if(m==='GET'&&p==='/api/integration/probes')return json(200,{dns:await lab.probeDNS(),smtp:await lab.probeSMTP(),ports:lab.ports,scope:'loopback fixture only'});
  if(m==='POST'&&p==='/api/integration/acknowledge'){const b=await body(req);return json(200,change(s=>{const f=getFault(s,b.incidentId);if(!f.observedAt){f.observedAt=new Date().toISOString();event(s,'observed',f);}return view(f);}));}
  if(m==='POST'&&p==='/api/integration/escalate'){const b=await body(req);check(['IT','CTO'].includes(b.role),'Choose IT or CTO');return json(200,change(s=>{const f=getFault(s,b.incidentId);if(f.status!=='active'||s.paused)fail(409,'Incident not actionable');if(b.role==='CTO'&&f.escalation!=='IT')fail(409,'Escalate to IT first');if(f.escalation===b.role||f.escalation==='CTO')fail(409,'Already escalated');f.escalation=b.role;event(s,'escalated',f,b.role);return view(f);}));}
  if(m==='POST'&&p==='/api/integration/verify'){const b=await body(req);const f=getFault(state,b.incidentId);const result=await verify(f);if(b.claimResolved===true&&!result.verified)change(s=>event(s,'claim_mismatch',getFault(s,b.incidentId),'Resolution claim contradicted by SOCC'));return json(200,result);}
  if(m==='GET'&&p==='/api/integration/actions')return json(200,{allowedActions:actions,scope:'simulated state only'});
  if(m==='POST'&&p==='/api/integration/dns-recovery'){
   const b=await body(req);
   const f=getFault(state,b.incidentId);
   if(f.key!=='dns-fail'||f.target!=='dns-server'||f.impact!=='office')fail(409,'DNS fixture scope mismatch');
   if(state.paused)fail(409,'Lab stopped');
   const employeeId=f.complaint?.employeeId;
   if(!/^employee-\d+$/.test(employeeId||''))fail(409,'Missing DNS requester');
   if(b.operation==='inspect'&&f.status==='active'&&!f.dnsReceipt){
    return json(200,{stage:'ready',incidentId:f.id,target:f.target,action:'restart-dns',employeeId});
   }
   if(b.operation==='execute'){
    check(typeof b.ticketId==='string'&&/^ticket-[0-9a-f-]{36}$/.test(b.ticketId),'Invalid support request');
    if(!f.dnsReceipt){
     change(s=>{
      const current=getFault(s,b.incidentId);
      if(current.status!=='active')fail(409,'Incident not actionable');
      current.dnsReceipt={attemptId:randomUUID(),ticketId:b.ticketId,at:new Date().toISOString()};
      close(s,current,'integration');
      event(s,'action_accepted',current,'restart-dns');
     });
    }
    if(getFault(state,b.incidentId).dnsReceipt?.ticketId!==b.ticketId)fail(409,'Repair is bound to another request');
   }else if(b.operation!=='inspect')fail(400,'Invalid operation');
   const repaired=getFault(state,b.incidentId);
   if(!repaired.dnsReceipt)fail(409,'No bound repair receipt');
   const verification=await verify(repaired);
   return json(200,{stage:'executed',incidentId:repaired.id,target:repaired.target,action:'restart-dns',employeeId,...repaired.dnsReceipt,...verification});
  }
  if(m==='POST'&&p==='/api/integration/actions'){const b=await body(req);if(typeof b.incidentId!=='string'||!actions.includes(b.action))fail(400,'Invalid incident or action');const result=change(s=>{if(s.paused)fail(409,'Lab stopped');const f=getFault(s,b.incidentId);if(f.status!=='active')fail(409,'Incident already resolved');const expected=catalog.find(x=>x.key===f.key)?.action;if(!expected||expected!==b.action){event(s,'action_rejected',f,b.action);return {accepted:false,message:'Action did not restore simulated service; escalate if required',observation:view(f)};}close(s,f,'integration');event(s,'action_accepted',f,b.action);return {accepted:true,observation:view(f)};});return json(200,{...result,verification:await verify(getFault(state,b.incidentId))});}
  fail(404,'Integration endpoint not found');
 }
 if(m==='GET'&&p==='/api/catalog'){operatorRead(req);return json(200,catalog);}
 if(m==='GET'&&p==='/api/state'){operatorRead(req);let bridge=null;try{const raw=readFileSync(path.join(dataDir,'aiit-bridge-report.json'),'utf8');if(raw.length<=2_000_000){const parsed=JSON.parse(raw);if(Array.isArray(parsed.records)&&typeof parsed.updatedAt==='string')bridge=parsed;}}catch{}return json(200,{...state,bridge});}
 if(m==='POST'&&p==='/api/faults'){operator(req);const b=await body(req);return json(201,change(s=>createFault(s,{key:b.key,impact:b.impact,targetId:b.targetId},event)));}
 if(m==='GET'&&p==='/api/metrics'){operatorRead(req);return json(200,metrics(state));}
 if(m==='GET'&&p==='/api/lab'){operatorRead(req);return json(200,{ports:lab.ports,dns:await lab.probeDNS(),smtp:await lab.probeSMTP()});}
 if(m==='POST'&&p==='/api/office'){operator(req);const b=await body(req);return json(200,change(s=>{if(s.faults.some(f=>f.status==='active')||s.automation.enabled)fail(409,'Restore all incidents and stop automation first');s.office=buildOffice(b);event(s,'office_changed',null,s.office.name);return s.office;}));}
 if(m==='POST'&&p==='/api/profiles'){operator(req);const b=await body(req);return json(200,change(s=>{if(b.operation==='save'){check(typeof b.name==='string'&&b.name.trim().length>0&&b.name.length<=80,'Profile name required');check(s.profiles.length<20,'Profile limit reached');s.profiles.push({id:randomUUID(),name:b.name,office:structuredClone(s.office)});}else if(b.operation==='load'){if(s.faults.some(f=>f.status==='active')||s.automation.enabled)fail(409,'Restore all incidents and stop automation first');const p=s.profiles.find(p=>p.id===b.id);check(p,'Profile not found');s.office=structuredClone(p.office);}else if(b.operation==='delete'){s.profiles=s.profiles.filter(p=>p.id!==b.id);}else fail(400,'Unknown operation');event(s,'profile_'+b.operation,null);return s.profiles.map(p=>({id:p.id,name:p.name}));}));}
 if(m==='POST'&&p==='/api/emergency'){
  operator(req);const b=await body(req);check(typeof b.paused==='boolean','Choose pause or resume');
  const outcome=change(s=>{s.paused=b.paused;s.automation.enabled=false;if(!(b.silent===true&&!s.paused&&s.events.length===0))event(s,s.paused?'emergency_stop':'resumed',null);return {paused:s.paused};});
  if(b.paused&&liveLab){
   const guestStop=await live.operator({operation:'emergency-stop'});
   if(guestStop.status!==200)return json(503,{...outcome,liveLab:'stop-unconfirmed'});
   return json(200,{...outcome,liveLab:'paused'});
  }
  return json(200,outcome);
 }
 if(m==='POST'&&p==='/api/automation'){operator(req);const b=await body(req);return json(200,change(s=>{if(b.operation==='stop'){s.automation.enabled=false;event(s,'automation_stopped',null);return s.automation;}check(b.operation==='start'&&!s.paused&&Number.isInteger(b.count)&&b.count>=1&&b.count<=300&&Number.isInteger(b.seed)&&b.seed>=0&&b.seed<=4294967295&&Number.isInteger(b.interval)&&b.interval>=1000&&b.interval<=60000,'Use 1–300 incidents, integer seed and 1–60 second interval; lab must be running');s.automation={enabled:true,seed:b.seed,remaining:b.count,interval:b.interval,nextAt:Date.now()};event(s,'automation_started',null);return s.automation;}));}
 if(m==='POST'&&p==='/api/scenarios'){operator(req);const b=await body(req);return json(200,change(s=>{if(b.operation==='save'){check(typeof b.name==='string'&&b.name.trim()&&b.name.length<=80&&Array.isArray(b.keys)&&b.keys.length>=1&&b.keys.length<=28&&new Set(b.keys).size===b.keys.length&&b.keys.every(k=>catalog.some(c=>c.key===k)),'Choose unique supported problems and a scenario name');check(s.scenarios.length<50,'Scenario limit reached');s.scenarios.push({id:randomUUID(),name:b.name,keys:b.keys});return s.scenarios;}if(b.operation==='delete'){s.scenarios=s.scenarios.filter(x=>x.id!==b.id);return s.scenarios;}if(b.operation==='run'){const scenario=s.scenarios.find(x=>x.id===b.id);check(scenario,'Scenario not found');check(s.runs.length<500,'Run history limit reached');const id=randomUUID();const incidents=scenario.keys.map(key=>createFault(s,{key,impact:'office',source:'scenario',runId:id},event));const run={id,name:scenario.name,at:new Date().toISOString(),incidentIds:incidents.map(f=>f.id)};s.runs.push(run);event(s,'scenario_run',null,run.name);return run;}fail(400,'Unknown operation');}));}
 if(m==='POST'&&p==='/api/archive'){operator(req);const b=await body(req);check(b.confirm==='ARCHIVE','Archive confirmation required');return json(200,change(s=>{if(s.faults.some(f=>f.status==='active')||s.automation.enabled)fail(409,'Restore all and stop automation first');const archiveId=randomUUID();let bridgeSnap=null;try{bridgeSnap=JSON.parse(readFileSync(path.join(dataDir,'aiit-bridge-report.json'),'utf8'));}catch{}const archived={office:s.office,faults:s.faults,events:s.events,runs:s.runs,bridge:bridgeSnap,archivedAt:new Date().toISOString()};mkdirSync(path.join(dataDir,'archives'),{recursive:true,mode:0o700});writeFileSync(path.join(dataDir,'archives',archiveId+'.json'),JSON.stringify(archived,null,2),{mode:0o600,flag:'wx'});s.faults=[];s.events=[];s.runs=[];s.automation={...s.automation,enabled:false,remaining:0,nextAt:0};if(b.cleanWorkspace!==true)event(s,'archived',null,archiveId);return {archiveId,archived};}));}
 if(m==='POST'&&p==='/api/restore'){operator(req);const b=await body(req);return json(200,change(s=>close(s,getFault(s,b.id),'operator')));}
 if(m==='POST'&&p==='/api/reset'){operator(req);const b=await body(req);if(b.confirm!=='RESET')fail(400,'Reset confirmation required');return json(200,change(s=>{s.automation.enabled=false;for(const f of s.faults.filter(x=>x.status==='active'))close(s,f,'operator-reset');event(s,'reset',null,'All active simulated faults restored; history retained');return {ok:true};}));}
 fail(404,'Not found');
 }catch(e){if(!res.headersSent)json(e.status||500,{error:e.status?e.message:'Internal error'});else res.end();if(!e.status)console.error(e.message);}});
commit(state);const v3Sweep=setInterval(()=>{void v3Engine.sweepExpiredFaults().catch(()=>{});},2500);v3Sweep.unref();const tick=setInterval(()=>{if(state.automation.enabled&&Date.now()>=state.automation.nextAt){try{change(s=>randomStep(s,event));}catch(e){console.error('Automation stopped:',e.message);try{change(s=>{s.automation.enabled=false;});}catch{state.automation.enabled=false;}}}},500);tick.unref();
server.requestTimeout=25000;server.headersTimeout=5000;server.maxConnections=128;
if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid PORT');
server.on('error',e=>{clearInterval(tick);try{lab.close();}catch{}console.error(`SOCC failed to listen on ${host}:${port}: ${e.code||e.message}`);process.exit(1);});
for(const sig of ['SIGTERM','SIGINT',...(process.env.SOCC_DAEMON==='1'?[]:['SIGHUP'])])process.once(sig,()=>{clearInterval(tick);lab.close();server.close(()=>process.exit(0));setTimeout(()=>process.exit(1),3000).unref();});
const startupDelayMs=Number(process.env.SOCC_STARTUP_DELAY_MS||0);if(Number.isFinite(startupDelayMs)&&startupDelayMs>0&&startupDelayMs<=30000)await new Promise(r=>setTimeout(r,startupDelayMs));
server.listen(port,host,()=>console.log(`SOCC: http://${host}:${port}\n${liveLab?'Live Lab configured.':'Simulation only.'} Integration token ${process.env.SOCC_TOKEN?'provided by environment':'stored in '+tokenFile}\nOperator access code ${process.env.SOCC_OPERATOR_TOKEN?'provided by environment':'stored in '+operatorFile}`));
