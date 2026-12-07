import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { Resolver } from 'node:dns/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const aiitRoot = process.cwd();
const soccRoot = resolve(aiitRoot, '../synthetic-office-control-center');
const at = (root, file) => pathToFileURL(resolve(root, file)).href;
const {startOffice} = await import(at(aiitRoot, 'scripts/synthetic/office.ts'));
const {officeLogin} = await import(at(aiitRoot, 'scripts/synthetic/scenarios.ts'));
const {createBridge, ticketInput} = await import(at(soccRoot, 'bridge/bridge.mjs'));
const {createAiitSession} = await import(at(soccRoot, 'bridge/aiit-session.mjs'));
const {createSoccClient} = await import(at(soccRoot, 'scripts/integration-client.mjs'));

const socket = createServer().listen(0, '127.0.0.1');
await once(socket, 'listening');
const port = socket.address().port;
await new Promise(resolveClose => socket.close(resolveClose));
const base = 'http://127.0.0.1:' + port;
const directory = mkdtempSync(resolve(tmpdir(), 'aiit-socc-reconciliation-'));
const token = randomBytes(32).toString('hex');
const operatorToken = randomBytes(32).toString('hex');
const startSocc = () => spawn(process.execPath, ['server.mjs'], {
  cwd: soccRoot,
  env: {...process.env, PORT:String(port), SOCC_DATA_DIR:directory, SOCC_TOKEN:token, SOCC_OPERATOR_TOKEN:operatorToken},
  stdio:['ignore','pipe','inherit'],
});
let child = startSocc();
let office;
try {
  const startup = await Promise.race([once(child.stdout,'data'), once(child,'exit'), delay(5000).then(()=>null)]);
  assert.ok(startup && child.exitCode === null, 'SOCC readiness');
  process.env.AIIT_SOCC_RECOVERY_PORT = String(port);
  process.env.AIIT_SOCC_RECOVERY_TOKEN = token;
  office = await startOffice(0, true, false, undefined, true);
  const socc = createSoccClient({base, token});
  const aiit = await createAiitSession(office, officeLogin, token);

  async function operator(route, body) {
    const response = await fetch(base + '/api/' + route, {
      method: body ? 'POST' : 'GET',
      headers: {origin:base,'x-socc-operator':'1','x-socc-operator-token':operatorToken,'content-type':'application/json'},
      body: body ? JSON.stringify(body) : undefined,
    });
    assert.ok(response.ok, 'SOCC operator ' + response.status);
    return response.json();
  }
  const employee = 'employee1@example.test';
  const login = await officeLogin(office, employee);
  const profile = await (await fetch(office.publicUrl + '/api/auth/me',{headers:{cookie:login.cookie}})).json();
  async function employeeCall(route, body, header = {}) {
    return fetch(office.publicUrl + '/api/' + route, {
      method:'POST',
      headers:{cookie:login.cookie,origin:office.publicUrl,'x-csrf-token':profile.csrfToken,'content-type':'application/json',...header},
      body:JSON.stringify(body),
    });
  }
  async function checkOutbox(ticketId, subject, eventCount = 1) {
    const rows = await office.client.notification.findMany({where:{ticketId,subject:{contains:subject}}, include:{job:true}});
    assert.equal(rows.length,1);
    assert.ok(rows[0].job);
    const events = await office.client.ticketEvent.count({where:{ticketId,eventType:'SOCC_DNS_RECONCILED'}});
    assert.equal(events,eventCount);
    const audits = await office.client.auditLog.count({where:{resourceId:ticketId,action:'SOCC_DNS_RECONCILED'}});
    assert.equal(audits,eventCount);
    for(let tries=0;tries<30;tries++){
      if((await office.client.notification.findUnique({where:{id:rows[0].id}})).status==='SENT') return;
      await delay(100);
    }
    assert.fail('Notification transport did not mark intent SENT');
  }
  const {ports} = await socc.probes();
  const resolver = new Resolver({timeout:300,tries:1});
  resolver.setServers(['127.0.0.1:'+ports.dns]);
  const lookup = () => resolver.resolve4('office.test');
  assert.deepEqual(await lookup(),['127.0.0.1']);
  assert.equal((await operator('state')).automation.enabled,false);

  const fault = await operator('faults',{key:'dns-fail',impact:'office'});
  await assert.rejects(lookup());
  const markers = n => '[SOCC:'+n.id+']';
  // Drop the receipt response after SOCC has committed it, then recreate the bridge.
  let executions = 0;
  const interrupted = createBridge({socc:{...socc, async dnsRecovery(...args){
    executions++;
    await socc.dnsRecovery(...args);
    throw Error('Simulated connection loss after SOCC commit');
  }}, aiit, report(){}, runId:'interrupted', enableAutonomousRepair:true});
  await interrupted.tick();
  interrupted.stop();
  assert.equal(executions,1);
  const [ticket] = await aiit.find(markers(fault),employee);
  assert.equal((await aiit.detail(ticket.id,employee)).ticket.status,'AI_HANDLING');
  assert.deepEqual(await lookup(),['127.0.0.1']);
  const ended = once(child,'exit');
  child.kill();
  await ended;
  child = startSocc();
  await once(child.stdout,'data');
  resolver.setServers(['127.0.0.1:'+(await socc.probes()).ports.dns]);
  assert.deepEqual(await lookup(),['127.0.0.1']);
  const recovery = 'tickets/'+ticket.id+'/socc-recovery';
  const bridgeHeader = {'x-aiit-socc-token':token};
  assert.equal((await employeeCall(recovery,{incidentId:fault.id})).status,403);
  assert.equal((await employeeCall(recovery,{incidentId:fault.id,verified:true},bridgeHeader)).status,409);
  assert.equal((await employeeCall(recovery,{incidentId:'00000000-0000-0000-0000-000000000001'},bridgeHeader)).status,409);
  await assert.rejects(socc.dnsRecovery(fault.id,'execute','ticket-00000000-0000-0000-0000-000000000001'),{status:409});
  const storedAttempt = await socc.dnsRecovery(fault.id,'inspect');
  assert.equal((await socc.dnsRecovery(fault.id,'execute',ticket.id)).attemptId,storedAttempt.attemptId);
  let resumedReport;
  const resumed = createBridge({socc, aiit, report(value){resumedReport=value;}, runId:'resumed', enableAutonomousRepair:true});
  await Promise.all([resumed.tick(),aiit.reconcileDns(ticket.id,fault.id,employee).catch(error=>{
    assert.equal(error.status,409);
  })]);
  await resumed.tick();
  assert.equal((await aiit.detail(ticket.id,employee)).ticket.status,'RESOLVED_PENDING_CONFIRMATION');
  assert.equal((await aiit.reconcileDns(ticket.id,fault.id,employee)).changed,false);
  await checkOutbox(ticket.id,'Your internet problem has been fixed');
  assert.equal((await operator('state')).events.filter(e=>e.incidentId===fault.id&&e.type==='action_accepted').length,1);
  await aiit.confirmClose(ticket.id,employee);
  await resumed.tick();
  assert.equal(resumedReport.records.find(r=>r.ticketId===ticket.id).outcome,'verified-closed');
  assert.equal((await aiit.reconcileDns(ticket.id,fault.id,employee)).status,'CLOSED');

  assert.equal((await employeeCall('auth/language',{language:'bn'})).status,200);
  const second = await operator('faults',{key:'dns-fail',impact:'office'});
  await resumed.tick();
  const [verifiedBangla] = await aiit.find(markers(second),employee);
  assert.equal((await aiit.detail(verifiedBangla.id,employee)).ticket.status,'RESOLVED_PENDING_CONFIRMATION');
  await checkOutbox(verifiedBangla.id,'আপনার ইন্টারনেটের সমস্যাটি ঠিক হয়েছে');
  await aiit.reopen(verifiedBangla.id,employee);
  await resumed.tick();
  assert.equal((await aiit.detail(verifiedBangla.id,employee)).ticket.status,'ASSIGNED_TO_IT');
  assert.equal((await aiit.reconcileDns(verifiedBangla.id,second.id,employee)).changed,false);
  assert.equal((await aiit.detail(verifiedBangla.id,employee)).ticket.status,'ASSIGNED_TO_IT');

  const third = await operator('faults',{key:'dns-fail',impact:'office'});
  const [priorClosed] = await aiit.find(markers(fault),employee);
  assert.equal((await employeeCall('tickets/'+priorClosed.id+'/socc-recovery',{incidentId:third.id},bridgeHeader)).status,409);
  const {payload}=ticketInput((await socc.observations()).incidents.find(item=>item.id===third.id));
  const failed = await aiit.admitDns(third.id,payload,employee);
  assert.equal((await employeeCall('tickets/'+failed.id+'/socc-recovery',{incidentId:third.id},bridgeHeader)).status,409);
  const power = await operator('faults',{key:'power',impact:'office'});
  await resumed.tick();
  assert.equal((await aiit.detail(failed.id,employee)).ticket.status,'ASSIGNED_TO_IT');
  await checkOutbox(failed.id,'আইটি সাপোর্ট আপনার অনুরোধটি দেখবে');
  const [human] = await aiit.find(markers(power),employee);
  await aiit.escalateToCto(human.id, 'Synthetic office power is affecting several services and needs a CTO decision.');
  assert.equal((await aiit.detail(human.id,'cto@example.test')).ticket.status,'ESCALATED_TO_CTO');
  await operator('restore',{id:power.id});
  assert.deepEqual(await lookup(),['127.0.0.1']);
  assert.equal((await aiit.reconcileDns(failed.id,third.id,employee)).changed,false);
  assert.equal((await aiit.detail(failed.id,employee)).ticket.status,'ASSIGNED_TO_IT');

  assert.equal((await employeeCall('auth/language',{language:'en'})).status,200);
  const englishFailure = await operator('faults',{key:'dns-fail',impact:'office'});
  const interferingPower = await operator('faults',{key:'power',impact:'office'});
  await resumed.tick();
  const [failedEnglish] = await aiit.find(markers(englishFailure),employee);
  assert.equal((await aiit.detail(failedEnglish.id,employee)).ticket.status,'ASSIGNED_TO_IT');
  await checkOutbox(failedEnglish.id,'IT Support will help with your request');
  await operator('restore',{id:interferingPower.id});

  const privileged = await operator('faults',{key:'directory',impact:'office'});
  await assert.rejects(socc.dnsRecovery(privileged.id,'execute',failed.id),{status:409});
  assert.equal((await socc.verify(privileged.id)).verified,false);
  const stale = await operator('faults',{key:'dns-fail',impact:'office'});
  const oldPayload = ticketInput((await socc.observations()).incidents.find(item=>item.id===stale.id)).payload;
  const superseded = await aiit.admitDns(stale.id,oldPayload,employee);
  await socc.dnsRecovery(stale.id,'execute',superseded.id);
  await office.client.ticket.update({where:{id:superseded.id},data:{version:{increment:1}}});
  const late = await employeeCall('tickets/'+superseded.id+'/socc-recovery',{incidentId:stale.id},bridgeHeader);
  assert.equal(late.status,409);
  assert.equal((await late.json()).error.code,'SOCC_REQUEST_CHANGED');
  assert.equal(await office.client.ticketEvent.count({where:{ticketId:superseded.id,eventType:'SOCC_DNS_RECONCILED'}}),0);
  assert.equal(await office.client.notification.count({where:{ticketId:superseded.id,subject:{contains:'ঠিক হয়েছে'}}}),0);
  console.log(JSON.stringify({commit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),automaticDns:true,
    pendingRequesterConfirmation:true,employeeClosed:true,duplicateReceiptSuppressed:true,unauthorizedSourceRejected:true,
    unrelatedRequestRejected:true,unverifiedResultRejected:true,bridgeRestartedWithPersistedReceipt:true,soccRestartedWithPersistedReceipt:true,repairCount:1,humanEscalationToCto:true,supersededVersionRejected:true,
    englishSuccessNotice:true,englishFailureNotice:true,banglaSuccessNotice:true,banglaFailureNotice:true,employeeRejectionRoutedToIT:true,privilegedDnsPathRejected:true},null,2));
} finally {
  if (office) await office.close();
  if(child.exitCode===null){const stopped=once(child,'exit');child.kill();await stopped;}
  rmSync(directory,{recursive:true,force:true});
}
