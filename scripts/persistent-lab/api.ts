import fs from 'node:fs';
import path from 'node:path';
import { startOffice } from '../synthetic/office.ts';
import { disposablePostgres, localPostgres } from '../../tests/support/disposable-postgres.ts';

const fixturePath = /^\/(?:private\/)?tmp\/aiit-persistent\.[A-Za-z0-9]+$/;
const requestedLab = path.resolve(process.argv[2] ?? '');
if (!fixturePath.test(requestedLab)) throw new Error('Dedicated fixture path required');
const lab = fs.realpathSync(requestedLab);
if (!fixturePath.test(lab) || !fs.existsSync(path.join(lab,'cache.raw'))) {
  throw new Error('Dedicated fixture path required');
}
const file = path.join(lab,'database-owner.json');
const policyPath = path.join(lab,'repair-policy.json');
const saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file,'utf8')) : null;
if (saved && (path.dirname(saved.dir) !== lab || !/^aiit-day5-/.test(path.basename(saved.dir)))) throw new Error('Unexpected database owner path');
const cluster = saved ? localPostgres(saved.dir,saved.port) : await disposablePostgres(lab);
const id = cluster.systemId();
if (saved && id !== saved.id) throw new Error('Unexpected retained database identity');
if (!saved) fs.writeFileSync(file,JSON.stringify({dir:cluster.dir,port:cluster.port,id}),{mode:0o600,flag:'wx'});
if (!cluster.isRunning()) cluster.start();
if (!fs.existsSync(policyPath)) fs.writeFileSync(policyPath,JSON.stringify({scopedActivations:[],highSeverityRepairAllowlist:[]}),{mode:0o600,flag:'wx'});
Object.assign(process.env,{AI_PROVIDER:'mock',AIIT_GEMINI_ENABLED:'0',AIIT_ENDPOINT_HEALTH:'1',
  AIIT_ENDPOINT_HEALTH_INTERVAL_SECONDS:'10',AIIT_PROACTIVE_DIAGNOSTIC_SBUS:'office-sbu-0',AIIT_REPAIR_POLICY_FILE:policyPath});
const office = await startOffice(13972,false,false,undefined,false,false,
  { cluster,persistentDiagnosticFixture:true,expectedSystemId:id,resume:Boolean(saved) });
fs.writeFileSync(path.join(lab,'aiit-instance.json'),JSON.stringify({publicUrl:office.publicUrl,issuer:office.issuer.issuer,
  databaseUrl:cluster.url,pid:process.pid}),{mode:0o600});
console.log(JSON.stringify({event:'PERSISTENT_LAB_READY',port:13972,databaseSystemId:id,resumed:Boolean(saved)}));
let closing=false;
async function shutdown(signal: string) {
  if (closing) return;
  closing=true;
  console.log(JSON.stringify({event:'CONTROLLED_API_STOP',signal}));
  try {
    await office.close();
    cluster.pg('pg_ctl',['-D',path.join(cluster.dir,'pg'),'-m','fast','-w','stop']);
  } finally { process.exit(0); }
}
process.once('SIGINT',()=>void shutdown('SIGINT'));
process.once('SIGTERM',()=>void shutdown('SIGTERM'));
