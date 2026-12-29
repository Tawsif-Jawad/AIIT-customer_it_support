import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import fs from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const lab = process.env.AIIT_2C2_LAB;
assert.match(lab ?? '', /^\/tmp\/aiit-2c2\.[A-Za-z0-9]+$/);
const info = JSON.parse(fs.readFileSync(resolve(lab, 'aiit-instance.json')));
assert.equal(info.publicUrl,'http://127.0.0.1:13964');
const { DEMO_PASSWORD, login, psql } = await import(pathToFileURL(resolve('../m9d-reviewer-workspace/socc/live-lab/endpoint/aiit-client.mjs')));
const native = fs.readFileSync(resolve(lab,'native.jsonl'),'utf8').trim().split('\n').map(JSON.parse).find(row=>row.stage==='investigated');
const incident = native.incident.id;
const browser = await chromium.launch({headless:true});
const errors=[];
async function signIn(email) {
  const context = await browser.newContext();
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    return ['127.0.0.1','localhost'].includes(url.hostname) ? route.continue() : route.abort();
  });
  const page = await context.newPage();
  page.on('pageerror', error=>errors.push(error.message));
  await page.goto(info.publicUrl + '/app');
  await page.locator('#enterprise-login-btn').click();
  await page.locator('input[name=email]').fill(email);
  await page.locator('input[name=password]').fill(DEMO_PASSWORD);
  await page.getByRole('button',{name:'Sign in'}).click();
  await expect(page.locator('#workspace-section')).toBeVisible();
  await page.locator('#tab-btn-notifications').click();
  return {context,page};
}

try {
  const emp = await signIn('employee1@example.test');
  const employeeNotice = emp.page.locator('article').filter({hasText:'Your computer is running low on storage'});
  await expect(employeeNotice).toHaveCount(1);
  await employeeNotice.getByText('Device health',{exact:true}).click();
  await expect(employeeNotice).toContainText('low storage may prevent apps from saving files');
  await expect(employeeNotice).not.toContainText('repair.system.');
  await employeeNotice.getByRole('button',{name:'Continue in Ask AIIT'}).click();
  await expect(emp.page.locator('#assistant-input')).toHaveValue('AIIT detected low storage on my device. What can I safely do?');
  await emp.page.locator('#assistant-input').fill('');
  await emp.page.locator('#tab-btn-notifications').click();
  await employeeNotice.getByText('Device health',{exact:true}).click();
  await employeeNotice.getByRole('button',{name:'Request IT assistance'}).click();
  await expect(emp.page.locator('#assistant-input')).toHaveValue('I would like IT help with the low-storage notice on my device.');
  await emp.context.close();

  const it = await signIn('it1@example.test');
  const itNotice = it.page.locator('article').filter({hasText:'Device health incident needs IT review'});
  await expect(itNotice).toHaveCount(1);
  await itNotice.getByText('Device health',{exact:true}).click();
  await expect(itNotice).toContainText('/var/lib/aiit-agent/tmp');
  await expect(itNotice).toContainText('repair.system.cleanup_approved_temp@1.0.0 · POLICY_RESTRICTED');
  const acknowledge = itNotice.getByRole('button',{name:'Acknowledge review'});
  if (await acknowledge.isVisible()) {
    const response = it.page.waitForResponse(result => result.url().includes(incident+'/acknowledge') && result.request().method()==='POST');
    await acknowledge.click();
    assert.equal((await response).status(),200);
    await itNotice.getByText('Device health',{exact:true}).click();
  }
  await expect(itNotice).toContainText('IT acknowledged this incident.');
  const itSession = await login(info,'it1@example.test');
  const replay = await itSession.post('/api/device-health/'+incident+'/acknowledge',{});
  assert.equal(replay.status,200);
  const auditCount = psql(info,`SELECT count(*) FROM "AuditLog" WHERE action='PROACTIVE_STORAGE_ACKNOWLEDGED' AND details->>'incidentId'='${incident}'`);
  assert.equal(auditCount,'1');
  const count = psql(info,`SELECT count(*) FROM "ManagedDevice" WHERE "sbuId"='office-sbu-0'
    AND capabilities #>> '{storageHealth,incident,id}' IS NOT NULL
    AND capabilities #>> '{storageHealth,incident,recoveredAt}' IS NULL`);
  const board=it.page.getByRole('region',{name:'Device health incidents'});
  await expect(board).toContainText(count+' open');
  await it.context.close();

  const email = psql(info,`SELECT u.email FROM "User" u JOIN "Role" r ON r.id=u."roleId"
    WHERE u."sbuId" <> 'office-sbu-0' AND r.name='IT_ADMIN' AND u."isActive" ORDER BY u.id LIMIT 1`);
  const other = await login(info,email);
  const hidden = await other.get('/api/device-health');
  assert.ok(!hidden.data.items.some(row=>row.incident?.id===incident));
  assert.equal((await other.get('/api/terminal/executions/'+native.incident.jobIds[0])).status,404);
  assert.equal((await other.post('/api/device-health/'+incident+'/acknowledge',{})).status,404);
  assert.ok(!(await other.get('/api/notifications')).data.items.some(row=>row.id==='health-it-'+incident));
  const cto = await signIn('cto@example.test');
  await expect(cto.page.locator('#notifications-list .loading-note')).toHaveCount(0);
  await expect(cto.page.getByText('Device health incident needs IT review',{exact:true})).toHaveCount(0);
  await expect(cto.page.getByRole('region',{name:'Device health incidents'})).toHaveCount(0);
  await cto.context.close();
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({employee:'notification, incident, diagnosis, Ask AIIT and IT assistance draft',
    it:'notification, evidence, restricted recommendation and idempotent acknowledgement',
    management:{sameUnitOpenCount:Number(count),matchesDatabase:true,outOfUnitCtoVisibility:false},crossUnit:{incident:false,job:404,acknowledgement:404,notification:false},
    pageErrors:errors,ticketSubmitted:false}));
} finally {
  await browser.close();
}
