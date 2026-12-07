/* Dedicated loopback SOCC and AIIT preview with retained synthetic records. */
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { createBridge } from '../bridge/bridge.mjs';
import { createAiitSession } from '../bridge/aiit-session.mjs';
import { startCleanManualOffice } from '../bridge/clean-aiit.mjs';
import { createSoccClient } from '../scripts/integration-client.mjs';

const soccRoot=fileURLToPath(new URL('../',import.meta.url));
const aiitRoot=resolve(process.env.SOCC_AIIT_ROOT || resolve(soccRoot,'..'));
const {officeLogin,seedFullSyntheticRoles}=await import(pathToFileURL(resolve(aiitRoot,'scripts/synthetic/scenarios.ts')).href);
const runnerPort=Number(process.env.SOCC_LAB_PORT??17481);
const soccPort=Number(process.env.SOCC_LIVE_PREVIEW_PORT??17480);
const aiitPort=Number(process.env.AIIT_LIVE_PREVIEW_PORT??13520);
if([runnerPort,soccPort,aiitPort].some(port=>!Number.isInteger(port)||port<1024||port>65535)||
   new Set([runnerPort,soccPort,aiitPort]).size!==3)throw Error('Choose three distinct loopback ports');
const soccBase='http://127.0.0.1:'+soccPort;
if(!process.env.SOCC_LAB_DIR) throw Error('Set SOCC_LAB_DIR to the private runner directory');
const liveRepairToken=process.env.SOCC_ENABLE_LIVE_REPAIR==='1' ? randomBytes(32).toString('hex') : undefined;
const grantKey=liveRepairToken ? randomBytes(32).toString('hex') : undefined;
const diagnosticKey=randomBytes(32).toString('hex');
const mailToken=process.env.SOCC_ENABLE_ENTERPRISE_MAIL==='1' ? randomBytes(32).toString('hex') : undefined;
const runnerCredential=resolve(process.env.SOCC_LAB_DIR,'runner-token');
const socket=await fetch('http://127.0.0.1:'+runnerPort+'/status',{
  headers:{authorization:'Bearer '+readFileSync(runnerCredential,'utf8').trim()},signal:AbortSignal.timeout(12_000),
});
const snapshot=socket.ok?await socket.json():null;
if(snapshot?.source!=='guest-probes')throw Error('Measured Live Lab is not ready');
const enableLifecycle=process.env.SOCC_ENABLE_LIFECYCLE==='1';
if(enableLifecycle && (!liveRepairToken||snapshot.storage?.mode!=='persistent'||
    !snapshot.directoryProcessRunning||!snapshot.mailProcessRunning))throw Error('Lifecycle requires verified persistent directory and mail services');
const requestedDirectory=process.env.SOCC_PREVIEW_DIR;
if (requestedDirectory) mkdirSync(requestedDirectory,{recursive:true,mode:0o700});
const directory=realpathSync(requestedDirectory || mkdtempSync(resolve(tmpdir(),'socc20-connected-')));
if ((statSync(directory).mode & 0o777) !== 0o700) throw Error('Preview directory must have mode 0700');
const previous=resolve(directory,'state.json');
if (existsSync(previous) && !existsSync(resolve(directory,'aiit-pg.json'))) {
  const state=JSON.parse(readFileSync(previous,'utf8'));
  if (Object.keys(state.liveIncidents || {}).length || Object.keys(state.liveLatency || {}).length) {
    throw Error('Existing incident history requires its retained PostgreSQL fixture');
  }
}
const child=spawn(process.execPath,['server.mjs'],{
  cwd:soccRoot,
  env:{...process.env,PORT:String(soccPort),SOCC_DATA_DIR:directory,
    SOCC_LIVE_LAB_PORT:String(runnerPort),SOCC_LIVE_LAB_TOKEN_FILE:runnerCredential,SOCC_LIVE_REPAIR_TOKEN:liveRepairToken,SOCC_LIVE_REPAIR_GRANT_TOKEN:grantKey,SOCC_LIVE_MAIL_TOKEN:mailToken,SOCC_DIAGNOSTIC_KEY:diagnosticKey},
  stdio:['ignore','pipe','inherit'],
});
const stop=new AbortController();
let reloadBridge = false;
process.on('SIGHUP',()=>{reloadBridge = true;});
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>stop.abort());
let office;
try{
 const started=await Promise.race([once(child.stdout,'data'),once(child,'exit'),delay(5000).then(()=>null)]);
 if(!started||child.exitCode!==null)throw Error('SOCC preview failed to start');
 const token=readFileSync(resolve(directory,'integration-token'),'utf8').trim();
 const socc=createSoccClient({base:soccBase,token});
 process.chdir(aiitRoot);
 process.env.AIIT_SOCC_RECOVERY_PORT=String(soccPort);
 process.env.AIIT_SOCC_RECOVERY_TOKEN=token;
 if(grantKey)process.env.AIIT_SOCC_REPAIR_GRANT_TOKEN=grantKey;
 if(process.env.AIIT_SOCC_SCOPED_MAIL_REPAIR==='1'){
   process.env.AIIT_SOCC_DIAGNOSTICS='1';
   process.env.AIIT_SOCC_DIAGNOSTICS_PORT=String(soccPort);
   process.env.AIIT_SOCC_DIAGNOSTICS_KEY=diagnosticKey;
   process.env.AIIT_SOCC_ASYNC_DIAGNOSTICS='1';
 }
 if(enableLifecycle)process.env.AIIT_SOCC_LIFECYCLE='1';
 async function nativeMail(message,path) {
   const scope=/^employee([13-8])@example\.test$/.exec(message.to);
   if(!scope||!message.deliveryId)return false;
   const response=await fetch(soccBase+'/api/integration/live-lab/'+path,{
     method:'POST', headers:{authorization:'Bearer '+token,'content-type':'application/json','x-socc-mail-token':mailToken},
     body:JSON.stringify({employeeId:'employee-00'+scope[1],deliveryId:message.deliveryId}),
     redirect:'error',signal:AbortSignal.timeout(14_000),
   });
   return response.ok&&(await response.json()).delivered===true;
 }
 const liveMailTransport=mailToken ? {
   async sendEmail(message){
     if(!/^employee[13-8]@example\.test$/.test(message.to))
       return {delivered:false,outcome:'permanent_rejection',transport:'native-synthetic-mail',messageId:''};
     const verified=await nativeMail(message,'delivery');
     return {delivered:verified,outcome:verified?'verified':'unknown',transport:'native-synthetic-mail',messageId:message.deliveryId??''};
   },
   reconcileEmail:message=>nativeMail(message,'mail-receipt'),
 } : undefined;
 office=await startCleanManualOffice({aiitRoot,aiitPort,retainedRoot:directory,liveMailTransport,enableLifecycle});
 if(process.env.SOCC_ENABLE_SYNTHETIC_CUSTOMER==='1') await seedFullSyntheticRoles(office);
 const aiit=await createAiitSession(office,officeLogin,token,'employee3@example.test');
 const newBridge=()=>createBridge({socc,aiit,runId:randomBytes(8).toString('hex'),enableAutonomousRepair:false,observeLiveLab:true,requireEmployeeIntake:process.env.AIIT_SOCC_REASONING_MODE==='fixture'||process.env.AIIT_SOCC_SCOPED_MAIL_REPAIR==='1',liveRepairToken,report(record){
   const target=resolve(directory,'aiit-bridge-report.json');
   writeFileSync(target+'.tmp',JSON.stringify({pid:process.pid,...record}),{mode:0o600});
   renameSync(target+'.tmp',target);
 }});
 let bridge=newBridge();
 await bridge.tick();
 console.log('AIIT: '+office.publicUrl+'/app\nSOCC: '+soccBase+'\nSOCC scratch directory: '+directory);
 while(!stop.signal.aborted&&!bridge.stopped){
   await delay(4000,undefined,{signal:stop.signal}).catch(()=>{});
   if (reloadBridge && !stop.signal.aborted) {
     bridge.stop();
     bridge=newBridge();
     reloadBridge=false;
   }
   if(!stop.signal.aborted)await bridge.tick();
 }
 if(!bridge.stopped)bridge.stop();
}finally{
 try{if(office)await office.close();}
 finally{if(child.exitCode===null){const ended=once(child,'exit');child.kill();await ended;}}
}
