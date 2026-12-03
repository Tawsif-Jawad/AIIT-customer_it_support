import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const load = file => import(pathToFileURL(resolve(file)));
const { startOidcApplication, oidcLogin } = await load('tests/support/oidc-application.ts');
const { EnterpriseDataStore } = await load('apps/api/src/store.ts');
const dir = process.env.SOCC_V3_PREVIEW_DIR ?? '/private/tmp/socc3-preview-' + process.getuid();
const token = name => readFileSync(resolve(dir, name + '-token'), 'utf8').trim();
const port = Number(process.env.SOCC_PREVIEW_PORT ?? 17651);
assert.ok(Number.isInteger(port) && port >= 1024 && port <= 65535);
const base = 'http://127.0.0.1:' + port;
const integration = token('integration');
const operator = {'x-socc-operator-token':token('operator'), 'x-socc-operator':'1', origin:base};
const post = (url, body, headers = {}) => fetch(url, {method:'POST', headers:{'content-type':'application/json', ...headers},
  body:JSON.stringify(body), signal:AbortSignal.timeout(28000)});
const activeFaults = async () => {
  const r = await fetch(base + '/api/v3/overview', {headers:operator});
  assert.equal(r.status, 200);
  return (await r.json()).activeFaults;
};
const read = async (operation, employeeId) => {
  for(let attempt = 0; attempt < 4; attempt++){
    const expertise = {'directory-probe':'directory','mail-probe':'mail','share-probe':'files'}[operation];
    const r = expertise
      ? await fetch(base + '/api/live-lab/enterprise/' + expertise + '/' + employeeId,{headers:operator})
      : await post(base + '/api/employee-workstation', {action:'status'}, {origin:base});
    if(r.ok){
      const x=await r.json();
      if(operation === 'workstation-status') return {companionAppRunning:x.metrics.companionAppRunning};
      if(operation === 'network-probe') return {dns:x.network.dnsResolvedWeb};
      return x.data;
    }
    if(![409,503].includes(r.status)) throw Error('probe HTTP ' + r.status);
    await delay(400);
  }
  throw Error('probe unavailable');
};
assert.equal((await activeFaults()).length, 0);
Object.assign(process.env, {AIIT_SOCC_DIAGNOSTICS:'1', AIIT_SOCC_DIAGNOSTICS_PORT:String(port), AIIT_SOCC_DIAGNOSTICS_TOKEN:integration});
const { disposablePostgres } = await load('tests/support/disposable-postgres.ts');
const cluster = process.env.AIIT_NATIVE_POSTGRES === '1' ? await disposablePostgres() : null;
const client = cluster && new PrismaClient({datasourceUrl:cluster.url});
let app, browser, page;
const cases = [
  ['email','FAULT-MAIL-INCOMING-001','employee-001','cat-socc-mail','mail-probe','New emails are not showing up in my inbox.', 'INCOMING_MAIL_UNREACHABLE','imap',true],
  ['network','FAULT-NET-DNS-DEV-001','employee-001','cat-internet-conn','network-probe','অফিসের website খুলছে না।', 'NAME_LOOKUP_FAILED','dns',true],
  ['directory','FAULT-SVC-ACCT-LOCK-004','employee-001','cat-socc-directory','directory-probe','I cannot sign in to my office account.', 'ACCOUNT_LOCK_OBSERVED','locked',false],
  ['files','FAULT-SVC-FILESERVER-001','office-files','cat-socc-files','share-probe','I cannot open our shared folder.', 'SHARED_FOLDER_UNREACHABLE','ownAccess','readable'],
  ['endpoint','FAULT-ENDP-APP-003','employee-001','cat-socc-endpoint-health','workstation-status','The office app is not responding.', 'COMPANION_APPLICATION_UNAVAILABLE','companionAppRunning',true],
];
try {
  app = client ? await startOidcApplication(client) : await startOidcApplication();
  const ordinaryEmployee = app.chooseRole('EMPLOYEE');
  const subject = ordinaryEmployee.oidcSubject;
  const scopedIdentity = {id:'FIC-001', email:'employee1@example.test', oidcSubject:'native-test-employee'};
  const categoryIds = cases.map(row => row[3]).filter(id => id !== 'cat-internet-conn');
  if(client){
    const { displayName, roleId, sbuId } = ordinaryEmployee;
    await client.user.create({data:{...scopedIdentity, displayName, roleId, sbuId, oidcIssuer:app.issuer.issuer}});
    const template = await client.serviceCategory.findUniqueOrThrow({where:{id:'cat-internet-conn'}});
    await client.serviceCategory.createMany({data:categoryIds.map(id => ({
      ...template,id,slug:id.slice(4),name:id,formSchema:[],
    }))});
  } else {
    const store = new EnterpriseDataStore(app.file);
    const state = store.getState();
    state.users.push({...ordinaryEmployee,...scopedIdentity,oidcIssuer:app.issuer.issuer});
    const template = state.serviceCategories.find(c => c.id === 'cat-internet-conn');
    state.serviceCategories.push(...categoryIds.map(id => ({...template,id,slug:id.slice(4),name:id,formSchema:[]})));
    store.persist();
  }
  const login = async (who) => {
    app.issuer.setSubject(who);
    const {cookie, response}=await oidcLogin(app);
    assert.ok(cookie,'OIDC login HTTP ' + response.status);
    const r=await fetch(app.publicUrl + '/api/auth/me',{headers:{cookie}});
    assert.equal(r.status,200);
    return {cookie, origin:app.publicUrl, 'x-csrf-token':(await r.json()).csrfToken};
  };
  const empHeaders = await login('native-test-employee');
  const unrelated = await login(subject);
  const staff = await login(app.chooseRole('IT_ADMIN').oidcSubject);
  if (process.env.AIIT_NATIVE_BROWSER === '1') {
    const { chromium } = await import('@playwright/test');
    browser = await chromium.launch();
    const context = await browser.newContext();
    await context.addCookies([{name:'itsupport_session',value:empHeaders.cookie.split('=')[1],url:app.publicUrl,
      httpOnly:true,sameSite:'Lax'}]);
    page = await context.newPage();
    await page.goto(app.publicUrl + '/app');
    await page.locator('#workspace-section').waitFor();
    await page.locator('button[data-tab="assistant"]').click();
  }
  let failed = 0;
  for(const [label,faultId,target,category,operation,description,finding,key,healthy] of cases){
    const result={label,faultId,outcome:'FAILED'};
    let instance;
    try {
      assert.equal((await activeFaults()).length,0);
      const baseline=await read(operation,'employee-001');
      assert.equal(baseline[key],healthy);
      const injected=await post(base+'/api/v3/faults',{faultId,target,durationSeconds:70,idempotencyKey:randomUUID()},operator);
      const injection=await injected.json();
      if(injection.fault?.state==='ACTIVE') instance=injection.fault.instanceId;
      assert.equal(injected.status,201,'injection HTTP ' + injected.status + ' ' + injection.fault?.state);
      assert.ok(instance);
      result.injection='ACTIVE';
      const observed=await read(operation,'employee-001');
      assert.notEqual(observed[key],healthy);
      assert.notEqual(observed[key],undefined);
      const t0=performance.now();
      let r;
      if (page && label === 'email') {
        const response = page.waitForResponse(res => res.url() === app.publicUrl + '/api/tickets' &&
          res.request().method() === 'POST');
        await page.locator('#assistant-input').fill(description);
        await page.locator('#assistant-input').press('Enter');
        r = await response;
        await page.getByText('AIIT ran checks and sent the results to IT Support.', {exact:true}).waitFor();
        assert.equal(await page.getByText(finding,{exact:true}).count(),0);
        result.intake='Ask AIIT browser';
      } else {
        r=await post(app.publicUrl+'/api/tickets',{title:description,description,serviceCategoryId:category,severity:'LOW',
          ...(label==='network'?{customFormPayload:{connectionType:'Wired Ethernet',floorLocation:'My desk'}}:{})},
          {...empHeaders,'accept-language':label==='network'?'bn':'en'});
      }
      const payload=await r.json();
      assert.equal(typeof r.status === 'function' ? r.status() : r.status,201,JSON.stringify(payload));
      assert.equal(payload.diagnosticMode,'office-diagnostics');
      const ticket=payload.ticket;
      result.diagnosisMs=Math.round(performance.now()-t0);
      assert.equal(ticket.status,'ASSIGNED_TO_IT');
      assert.equal(ticket.resolvedAt,null);
      assert.equal(payload.aiDecision.canAutoResolve,false);
      assert.equal(payload.aiDecision.proposedTool,null);
      const detailPath=app.publicUrl+'/api/tickets/'+ticket.id;
      const detail=async headers=>fetch(detailPath,{headers});
      const staffRes=await detail(staff);
      assert.equal(staffRes.status,200);
      const staffEvents=(await staffRes.json()).events;
      const recorded=staffEvents.find(e=>e.eventType==='SOCC_OFFICE_DIAGNOSTICS')?.metadata;
      result.diagnosis=recorded;
      assert.equal(recorded?.state,'measured');
      assert.ok(recorded.findings.includes(finding),JSON.stringify(recorded));
      assert.equal(recorded.evidence[key],observed[key]);
      assert.ok(!staffEvents.some(e=>e.eventType.endsWith('_ADMITTED')));
      const employeeDetail=await (await detail(empHeaders)).json();
      assert.deepEqual(employeeDetail.events.find(e=>e.eventType==='SOCC_OFFICE_DIAGNOSTICS').metadata,{});
      assert.ok([403,404].includes((await detail(unrelated)).status));
      result.nativeWitness={baseline:baseline[key],fault:observed[key]};
      result.ticketStatus=ticket.status;
      result.outcome='DIAGNOSED_ESCALATED_TO_IT';
    } catch(e) {
      result.error=e.message;
    } finally {
      if(instance){
        const started=performance.now();
        try {
          const rollback=await post(base+'/api/v3/faults/rollback',{instanceId:instance},operator);
          const body=await rollback.json();
          assert.equal(rollback.status,200);
          assert.equal(body.fault.state,'RESOLVED');
          assert.equal(body.fault.recoveryAttribution,'SOCC_OPERATOR_RECOVERY');
          const restored=await read(operation,'employee-001');
          assert.equal(restored[key],healthy);
          result.recovery='OPERATOR_RECOVERY';
          result.recoveryMs=Math.round(performance.now()-started);
          if(result.nativeWitness)result.nativeWitness.restored=restored[key];
        }catch(e){result.recoveryError=e.message;}
      }
      if(result.outcome==='FAILED'||result.recovery!=='OPERATOR_RECOVERY') failed++;
      console.log(JSON.stringify(result));
    }
  }
  assert.equal((await activeFaults()).length,0,'no faults left active');
  assert.equal(failed,0,'all diagnostic and operator recovery checks passed');
} finally {
  try {
    await browser?.close();
    await app?.close();
  } finally {
    await client?.$disconnect();
    cluster?.close();
  }
}
