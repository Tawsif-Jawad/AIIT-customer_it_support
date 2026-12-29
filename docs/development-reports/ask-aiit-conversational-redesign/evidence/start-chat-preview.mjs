import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

// Test entry point for a new disposable fixture. The operator bridge's review gate stays in run.mjs.
const aiitRoot = process.cwd();
const soccRoot = resolve(aiitRoot, '../synthetic-office-control-center');
const at = (root, file) => pathToFileURL(resolve(root, file)).href;
const {startCleanManualOffice} = await import(at(soccRoot, 'bridge/clean-aiit.mjs'));
const {officeLogin} = await import(at(aiitRoot, 'scripts/synthetic/scenarios.ts'));
const {createBridge} = await import(at(soccRoot, 'bridge/bridge.mjs'));
const {createAiitSession} = await import(at(soccRoot, 'bridge/aiit-session.mjs'));
const {createSoccClient} = await import(at(soccRoot, 'scripts/integration-client.mjs'));

const port = 17370;
const base = 'http://127.0.0.1:' + port;
const directory = mkdtempSync(resolve(tmpdir(), 'aiit-socc-preview-'));
const child = spawn(process.execPath, ['server.mjs'], {
  cwd:soccRoot, env:{...process.env,PORT:String(port),SOCC_DATA_DIR:directory}, stdio:['ignore','pipe','inherit'],
});
const stop = new AbortController();
for (const signal of ['SIGINT','SIGTERM']) process.on(signal, () => stop.abort());
let office;
try {
  const startup = await Promise.race([once(child.stdout,'data'),once(child,'exit'),delay(5000).then(()=>null)]);
  if(!startup || child.exitCode!==null) throw Error('Disposable SOCC failed to start');
  const token = readFileSync(resolve(directory,'integration-token'),'utf8').trim();
  process.env.AIIT_SOCC_RECOVERY_PORT = String(port);
  process.env.AIIT_SOCC_RECOVERY_TOKEN = token;
  office = await startCleanManualOffice({aiitRoot,aiitPort:13420});
  const socc = createSoccClient({base,token});
  const aiit = await createAiitSession(office,officeLogin,token);
  const bridge = createBridge({socc,aiit,runId:'working-tree-preview',enableAutonomousRepair:true,report(record){
    const target = resolve(directory,'aiit-bridge-report.json');
    writeFileSync(target+'.tmp',JSON.stringify({...record,startupMode:'clean-manual',autonomousRepair:true}),{mode:0o600});
    renameSync(target+'.tmp',target);
  }});
  await bridge.tick();
  console.log('AIIT: '+office.publicUrl+'/app\nSOCC: '+base+'\nSOCC scratch state: '+directory);
  while (!stop.signal.aborted && !bridge.stopped) {
    await delay(3000,undefined,{signal:stop.signal}).catch(()=>{});
    if(!stop.signal.aborted) await bridge.tick();
  }
  if(!bridge.stopped) bridge.stop();
} finally {
  try { if(office) await office.close(); }
  finally {
    if(child.exitCode===null){const exited=once(child,'exit');child.kill();await exited;}
  }
}
