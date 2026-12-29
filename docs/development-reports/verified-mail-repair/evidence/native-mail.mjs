import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from '@playwright/test';

const PREVIEW_DIR = process.env.SOCC_V3_PREVIEW_DIR;
assert.ok(PREVIEW_DIR, 'Use a disposable preview workspace');
const port = Number(process.env.SOCC_PREVIEW_PORT);
const aiitPort = Number(process.env.SOCC_AIIT_PORT);
assert.ok([port, aiitPort].every(value => Number.isInteger(value) && value >= 1024 && value <= 65535));
const SOCC_BASE = 'http://127.0.0.1:' + port;
const AIIT_BASE = 'http://127.0.0.1:' + aiitPort;

const operatorToken = () => readFileSync(join(PREVIEW_DIR, 'operator-token'), 'utf8').trim();

async function soccGet(route) {
  const res = await fetch(SOCC_BASE + route, {
    headers: { 'X-SOCC-Operator-Token': operatorToken() },
    signal: AbortSignal.timeout(20_000),
  });
  return { status: res.status, data: await res.json() };
}

async function soccPost(route, body, mode = 'operator') {
  const headers = { 'Content-Type': 'application/json' };
  if (mode === 'operator') {
    headers.Origin = SOCC_BASE;
    headers['X-SOCC-Operator'] = '1';
    headers['X-SOCC-Operator-Token'] = operatorToken();
  } else if (mode === 'integration') {
    const intTok = readFileSync(join(PREVIEW_DIR, 'integration-token'), 'utf8').trim();
    headers.Authorization = `Bearer ${intTok}`;
  } else if (mode === 'workstation') {
    headers.Origin = SOCC_BASE;
  }
  const res = await fetch(SOCC_BASE + route, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(45_000),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function oidcLoginBrowser(page, email, password = 'fictional-office-demo') {
  await page.goto(`${AIIT_BASE}/app`, { waitUntil: 'domcontentloaded' });
  const entBtn = page.locator('#enterprise-login-btn');
  await entBtn.waitFor({ state: 'visible', timeout: 10_000 });
  await entBtn.click();
  await page.waitForSelector('input[name="email"]', { timeout: 12_000 });
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', password);
  await Promise.all([
    page.waitForURL(url => url.toString().includes('/app'), { timeout: 15_000 }),
    page.click('button:has-text("Sign in")'),
  ]);
  await page.locator('#workspace-section').waitFor({ state: 'visible', timeout: 15_000 });
  await page.waitForTimeout(500);
}


const browser = await chromium.launch();
const overview = async () => (await soccGet('/api/v3/overview')).data;
const target = 'employee-003';
const runnerPort = Number(process.env.SOCC_LAB_PORT);
assert.ok(Number.isInteger(runnerPort) && runnerPort >= 1024 && runnerPort <= 65535);
const receiptToken = readFileSync(join(process.env.SOCC_LAB_DIR,'runner-repair-token'),'utf8').trim();
const receipt = async id => {
  for (let attempt=1;attempt<=5;attempt++) {
    const r=await fetch('http://127.0.0.1:'+runnerPort+'/deliver/'+target+'/'+id,{
      headers:{authorization:'Bearer '+receiptToken},signal:AbortSignal.timeout(10000),redirect:'error',
    });
    const payload=await r.json();
    if (attempt<5 && r.status===409 && /busy/.test(payload.status ?? '')) {
      await delay(250 * attempt);
      continue;
    }
    assert.equal(r.status,200);
    return payload.data;
  }
};
const targetMail=async () => (await soccGet('/api/live-lab/enterprise/mail/'+target)).data.data;
const peer = async () => (await soccGet('/api/live-lab/enterprise/mail/employee-005')).data.data;
const message = async label => {
  const id = randomUUID();
  const result = await soccPost('/api/v3/test-mail',{sender:'employee-005',recipient:target,
    messageId:id,subject:label+' '+id,body:'Synthetic acceptance test'});
  assert.equal(result.status,200,JSON.stringify(result.data));
  assert.equal(result.data.ok,true);
  return id;
};
const pageApi = (page,path,body) => page.evaluate(async ({path,body}) => {
  try {
    return {data:await apiFetch(path,body === undefined ? undefined : {method:'POST',body:JSON.stringify(body)})};
  } catch(error) { return {status:error.status,message:error.message}; }
},{path,body});

let instanceId;
try {
  const healthy = await overview();
  assert.equal(healthy.activeFaults.length,0);
  assert.equal(healthy.virtualization.employeeVm.ready,true);
  const emp = await browser.newPage();
  const it = await browser.newPage();
  await oidcLoginBrowser(emp,'employee3@example.test');
  await oidcLoginBrowser(it,'it1@example.test');
  const mailbox = (await soccPost('/api/v3/server-mailbox',{recipient:target})).data;
  assert.ok(Number.isInteger(mailbox.storedCount) && mailbox.storedCount <= 90,
    'Insufficient synthetic mailbox headroom. Preserve the mailbox and use an approved disposable fixture.');
  const baseline = await message('baseline');
  assert.equal((await receipt(baseline)).received,true);
  assert.equal((await peer()).imapAuth,true);
  const injected = await soccPost('/api/v3/faults',{
    faultId:'FAULT-MAIL-INCOMING-001',target,durationSeconds:160,
  });
  instanceId=injected.data.fault?.instanceId;
  assert.equal(injected.status,201);
  assert.equal(injected.data.fault.state,'ACTIVE');
  const queued = await message('queued');
  assert.equal((await soccPost('/api/v3/server-mailbox',{recipient:target,messageId:queued})).data.messageMatched,true);
  assert.equal((await targetMail()).imap,false);
  assert.equal((await peer()).imapAuth,true);

  const started = performance.now();
  await emp.click('button[data-tab="assistant"]');
  await emp.fill('#assistant-input','I cannot receive emails.');
  const response=emp.waitForResponse(r=>r.url()===AIIT_BASE+'/api/tickets'&&r.request().method()==='POST');
  await emp.click('#assistant-submit-btn');
  const created=await response;
  assert.equal(created.status(),201);
  const {ticket}=await created.json();
  const diagnosisMs=Math.round(performance.now()-started);
  assert.equal(ticket.status,'AI_HANDLING');
  const route='/api/tickets/'+ticket.id;
  const detail=async () => (await pageApi(it,route)).data;
  const initial = (await detail()).events;
  const diagnostic=initial.find(e=>e.eventType==='SOCC_OFFICE_DIAGNOSTICS');
  const admission=initial.find(e=>e.eventType==='SOCC_LIVE_EMP_IMAP_ADMITTED');
  assert.deepEqual(diagnostic.metadata.findings,['INCOMING_MAIL_UNREACHABLE']);
  assert.equal(admission.metadata.device,'workstation-003');
  assert.match(admission.metadata.evidenceBinding,/^[0-9a-f]{64}$/);
  assert.equal(admission.metadata.runbookVersion,'1.0.0');
  let reject=await pageApi(emp,route+'/socc-approve',{});
  assert.equal(reject.status,403);
  reject=await pageApi(it,route+'/socc-approve',{target:'employee-005'});
  assert.equal(reject.status,403);
  await delay(4500);
  assert.equal((await overview()).activeFaults.some(f=>f.instanceId===instanceId),true);
  await it.click('button[data-tab="tickets"]');
  await it.evaluate(id => window.inspectTicket(id),ticket.id);
  const t0=performance.now();
  await it.click('#btn-approve-live');
  let settled;
  for(let i=0;i<30;i++){
    settled=await detail();
    if(settled.ticket.status==='RESOLVED_PENDING_CONFIRMATION')break;
    await delay(1000);
  }
  assert.equal(settled.ticket.status,'RESOLVED_PENDING_CONFIRMATION');
  const replay=await pageApi(it,route+'/socc-approve',{});
  assert.equal(replay.status,409);
  const fresh = await message('fresh');
  assert.equal((await targetMail()).imapAuth,true);
  assert.equal((await receipt(queued)).received,true);
  assert.equal((await receipt(fresh)).received,true);
  assert.equal((await peer()).imapAuth,true);
  const recoveryMs=Math.round(performance.now()-t0);
  await emp.reload();
  await emp.locator('#workspace-section').waitFor();
  await emp.click('button[data-tab="assistant"]');
  const confirmation=emp.waitForResponse(r=>r.url().endsWith(route+'/transition')&&r.request().method()==='POST');
  await emp.getByRole('button',{name:'Yes, it works now',exact:true}).click();
  assert.equal((await confirmation).status(),200);
  const closed=await detail();
  assert.equal(closed.ticket.status,'CLOSED');
  const outcome=(await overview()).faultHistory.find(f=>f.instanceId===instanceId);
  assert.equal(outcome.recoveryAttribution,'AIIT_APPROVAL_ASSISTED_REPAIR');
  assert.equal(outcome.state,'RESOLVED');
  assert.equal((await overview()).activeFaults.length,0);
  console.log(JSON.stringify({outcome:'APPROVAL_ASSISTED_REPAIR_VERIFIED',diagnosisMs,recoveryMs,
    postgres:(await (await fetch(AIIT_BASE+'/api/ready')).json()).storageMode,
    operatorRollback:false,queuedReceived:true,freshReceived:true,peerUnaffected:true,
    employeeConfirmed:true,ticketStatus:closed.ticket.status,
    approvalRejections:[403,403,409],attribution:outcome.recoveryAttribution,
    auditEvents:closed.events.map(e=>e.eventType)}));
} finally {
  try {
    if(instanceId && (await overview()).activeFaults.some(f=>f.instanceId===instanceId)){
      const rollback=await soccPost('/api/v3/faults/rollback',{instanceId});
      console.error(JSON.stringify({cleanup:'OPERATOR_RECOVERY',status:rollback.status}));
    }
  } finally { await browser.close(); }
}
