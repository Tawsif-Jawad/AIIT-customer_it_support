#!/usr/bin/env node
/**
 * Real end-to-end journey through the SIMPLIFIED SOCC + workstation UI.
 * Uses the live dual-VM office, real mail services, real fault engine and the
 * real AIIT approval workflow. No mocked responses. Screenshots go to
 * docs/socc-3.0/ui-simplification/screenshots/journey.
 *
 *  1 Login (empty / wrong / valid)      7 Ask AIIT report (employee)
 *  2 Healthy baseline email             8 IT approval in AIIT (IT admin)
 *  3 Wizard: Employee 01, Cannot receive emails, Create
 *  4 Wait for verified "Problem is happening"
 *  5 Workstation Email shows plain failure   9 Workstation inbox recovered
 *  6 Get IT Support view                     10 Employee confirms; SOCC History
 *  + operator recovery, unsupported option, unauthorized access checks.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const ROOT = resolve(import.meta.dirname, '../..');
const AIIT_ROOT = resolve(ROOT, '..');
const { chromium } = createRequire(join(AIIT_ROOT, 'package.json'))('@playwright/test');
const OUT = join(ROOT, 'docs/socc-3.0/ui-simplification/screenshots/journey');
const EVIDENCE = join(ROOT, 'docs/socc-3.0/ui-simplification/evidence');
mkdirSync(OUT, { recursive: true }); mkdirSync(EVIDENCE, { recursive: true });
const SOCC = 'http://127.0.0.1:17651';
const AIIT = 'http://127.0.0.1:13651';
const token = readFileSync(join(ROOT, 'data/v3-runtime/operator-token'), 'utf8').trim();
const wrongToken = existsSync(join(ROOT, 'data/operator-token')) ? readFileSync(join(ROOT, 'data/operator-token'), 'utf8').trim() : '0'.repeat(64);
const shot = (page, name, full = false) => page.screenshot({ path: join(OUT, name), fullPage: full });
const clicks = { journey: 0 };
const click = async (page, sel) => { clicks.journey++; await page.click(sel); };
const results = { startedAt: new Date().toISOString(), steps: [] };
const step = (name, data = {}) => { results.steps.push({ name, at: new Date().toISOString(), ...data }); console.log('PASS', name); };

async function soccApi(path, body) {
  const headers = { 'X-SOCC-Operator-Token': token };
  if (body) Object.assign(headers, { 'Content-Type': 'application/json', 'X-SOCC-Operator': '1', Origin: SOCC });
  const r = await fetch(SOCC + path, { method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body) });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
async function aiitLogin(page, email) {
  await page.goto(`${AIIT}/app`, { waitUntil: 'domcontentloaded' });
  await page.locator('#enterprise-login-btn').click();
  await page.waitForSelector('input[name="email"]', { timeout: 12_000 });
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', 'fictional-office-demo');
  await Promise.all([page.waitForURL(u => u.toString().includes('/app'), { timeout: 15_000 }), page.click('button:has-text("Sign in")')]);
  await page.locator('#workspace-section').waitFor({ state: 'visible', timeout: 15_000 });
}

const pre = (await soccApi('/api/v3/overview')).data;
assert.equal(pre.activeFaults.length, 0, 'Start with no active problems');
assert.ok(pre.virtualization.infraVm.ready && pre.virtualization.employeeVm.ready, 'Both VMs must be ready');

const browser = await chromium.launch({ headless: true });
try {
  // ---------- 1. Login ----------
  const op = await (await browser.newContext({ viewport: { width: 1366, height: 860 } })).newPage();
  await op.goto(SOCC + '/');
  await op.locator('#login').waitFor({ state: 'visible' });
  assert.equal((await op.locator('#token-file-hint').textContent()).trim(), 'data/v3-runtime/operator-token');
  await op.click('#login-submit');
  assert.equal((await op.locator('#login-error').textContent()).trim(), 'Operator access code required');
  await op.fill('#access-code', wrongToken); await op.click('#login-submit');
  await op.waitForFunction(() => document.getElementById('login-error').textContent.includes('Invalid operator access code'));
  await op.click('.login-help summary');
  await shot(op, '01-login-invalid-with-help.png');
  step('Invalid and missing access codes are distinguished');
  await op.fill('#access-code', token); clicks.journey = 0; await click(op, '#login-submit');
  await op.waitForSelector('#home .s-card', { timeout: 20_000 });
  assert.equal(new URL(op.url()).hash || '#home', '#home');
  await op.reload(); await op.waitForSelector('#home .s-card', { timeout: 20_000 });
  assert.equal(await op.locator('#login').evaluate(d => d.open), false, 'Refresh keeps the session');
  assert.ok(!(await op.content()).includes(token), 'Token must never be rendered');
  await shot(op, '02-home-healthy.png', true);
  step('Valid login opens Home; refresh keeps session; token not in page');

  // ---------- 2. Healthy baseline email ----------
  const baseId = `ui-baseline-${Date.now()}`;
  const sent = await soccApi('/api/v3/test-mail', { sender: 'employee-003', recipient: 'employee-001', messageId: baseId, subject: `Weekly team update ${baseId}`, body: 'Hello from Employee 03. This is a healthy baseline message.' });
  assert.equal(sent.data.ok, true);
  const ws = await (await browser.newContext({ viewport: { width: 1280, height: 820 } })).newPage();
  await ws.goto(SOCC + '/workstation'); await ws.waitForSelector('#app-email');
  await ws.click('#app-email');
  await ws.waitForFunction(id => document.querySelector('.wsx-mail-list')?.textContent.includes(id), baseId, { timeout: 15_000 });
  await shot(ws, '03-workstation-inbox-healthy.png');
  step('Healthy baseline email received in the workstation', { messageId: baseId });

  // ---------- 3. Wizard ----------
  await click(op, '#home-create');
  await op.locator('label[for="who-employee-001"]').click(); clicks.journey++;
  await op.getByRole('button', { name: 'Next', exact: true }).click(); clicks.journey++;
  assert.equal(await op.locator('#what-windows-outlook-profile').isDisabled(), true, 'Unsupported Windows problem is disabled');
  assert.equal(await op.locator('#what-mail-server-down').isDisabled(), true, 'Whole-office problem disabled for one employee');
  await op.locator('label[for="what-mail-incoming-block"]').click(); clicks.journey++;
  await op.getByRole('button', { name: 'Next', exact: true }).click(); clicks.journey++;
  const summary = await op.locator('.s-summary').textContent();
  assert.ok(summary.includes('Employee 01') && summary.includes('unable to receive new emails'));
  await shot(op, '04-wizard-confirm.png', true);
  const t0 = Date.now();
  await click(op, '#wiz-create');
  await op.waitForSelector('.s-progress', { timeout: 5000 });
  await shot(op, '05-wizard-checking.png');
  await op.waitForSelector('#wiz-outcome', { timeout: 60_000 });
  const outcome = await op.locator('#wiz-outcome').textContent();
  await shot(op, '06-wizard-problem-happening.png', true);
  assert.equal(outcome.trim(), 'Problem is happening', 'Wizard must report verified ACTIVE state');
  const active = (await soccApi('/api/v3/overview')).data.activeFaults.find(f => f.faultId === 'FAULT-MAIL-INCOMING-001' && f.target === 'employee-001');
  assert.ok(active, 'Backend confirms ACTIVE fault');
  step('Wizard created a verified problem', { instanceId: active.instanceId, ms: Date.now() - t0, operatorClicksSoFar: clicks.journey });

  // ---------- 4. Problems / Home show it ----------
  await op.goto(SOCC + '/#problems'); await op.waitForSelector('.s-problem');
  const probText = await op.locator('#problems').textContent();
  assert.ok(probText.includes('Employee 01 — Cannot receive emails') && probText.includes('Problem is happening'));
  await shot(op, '07-problems-active.png', true);
  await op.goto(SOCC + '/#home'); await op.waitForSelector('#home .s-card');
  assert.ok((await op.locator('#home').textContent()).includes('Having a problem'));
  await shot(op, '08-home-with-problem.png', true);
  step('Problem shown on Problems and Home');

  // ---------- 5. Workstation shows plain failure ----------
  const duringId = `ui-during-${Date.now()}`;
  assert.equal((await soccApi('/api/v3/test-mail', { sender: 'employee-003', recipient: 'employee-001', messageId: duringId, subject: `Sent during outage ${duringId}`, body: 'This message waits safely on the mail server.' })).data.ok, true);
  const witness = await soccApi('/api/v3/server-mailbox', { recipient: 'employee-001', messageId: duringId });
  assert.equal(witness.data.messageMatched, true, 'Server stored the message during the outage');
  await ws.click('#ws-sync-mail');
  await ws.waitForSelector('.wsx-problem', { timeout: 15_000 });
  const wsText = await ws.locator('.wsx-problem').textContent();
  assert.ok(wsText.includes("We couldn't connect to your email service."), 'Plain-language failure shown');
  assert.ok(!(await ws.locator('main').innerText()).includes('CONNECTION_REFUSED'), 'Raw code hidden by default');
  assert.ok((await ws.locator('main').innerText()).includes('last successful check'), 'Earlier messages are kept');
  await shot(ws, '09-workstation-email-failure.png');
  await ws.locator('.wsx-problem .s-tech summary').click();
  assert.ok((await ws.locator('.wsx-problem .s-tech').innerText()).includes('CONNECTION_REFUSED'), 'Raw detail available on request');
  await shot(ws, '10-workstation-email-failure-technical.png');
  step('Workstation shows a real, plain-language receive failure', { serverWitness: witness.data.messageMatched });

  // ---------- 6. Get IT Support ----------
  await ws.click('#ws-get-support');
  await ws.waitForSelector('#ws-report');
  const report = await ws.locator('#ws-report').inputValue();
  assert.ok(report.includes("We couldn't connect to your email service."));
  for (const secret of [active.instanceId, active.faultId, 'IMAPS', 'nftables', '1993']) assert.ok(!report.includes(secret), `Report must not leak ${secret}`);
  await shot(ws, '11-workstation-get-it-support.png', true);
  step('Get IT Support pre-fills symptoms only (no fault ID or root cause)');

  // ---------- 7. Ask AIIT (employee) ----------
  const emp = await ws.context().newPage();
  await aiitLogin(emp, 'employee1@example.test');
  await emp.click('button[data-tab="assistant"]');
  await emp.fill('#assistant-input', 'I cannot receive emails.');
  await emp.click('#assistant-submit-btn');
  await emp.waitForFunction(() => { const x = document.getElementById('assistant-messages')?.textContent || ''; return x.includes('checking the service') || x.includes('IT Support'); }, null, { timeout: 25_000 });
  await shot(emp, '12-ask-aiit-report.png', true);
  assert.ok(!(await emp.content()).includes(active.instanceId), 'Employee view never shows SOCC fault ID');
  step('Employee reported through Ask AIIT');

  // ---------- 8. IT approval ----------
  const it = await (await browser.newContext({ viewport: { width: 1366, height: 880 } })).newPage();
  await aiitLogin(it, 'it1@example.test');
  await it.click('button[data-tab="tickets"]');
  let ticket = null;
  for (let i = 0; i < 15 && !ticket; i++) {
    const list = await it.evaluate(async () => apiFetch('/api/tickets?pageSize=25'));
    ticket = list.items.filter(t => t.requesterId === 'FIC-001' && t.serviceCategoryId === 'cat-socc-mail' && t.status !== 'CLOSED' && (!t.createdAt || Date.parse(t.createdAt) >= t0 - 5000)).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
    if (!ticket) await delay(1000);
  }
  assert.ok(ticket, 'AIIT ticket exists');
  await op.goto(SOCC + '/#problems');
  await op.waitForFunction(() => document.getElementById('problems').textContent.includes('Waiting for approval'), null, { timeout: 40_000 });
  assert.ok((await op.locator('#problems').textContent()).includes(ticket.ticketNumber), 'SOCC shows the linked request number before approval');
  await shot(op, '13-problems-waiting-for-approval.png', true);
  await op.goto(SOCC + '/#home'); await op.waitForSelector('#home .s-card');
  assert.equal((await op.locator('.s-card', { hasText: 'Active IT requests' }).locator('strong').textContent()).trim(), '1');
  step('SOCC linked the AIIT request before approval and shows Waiting for approval', { ticketNumber: ticket.ticketNumber });
  await it.evaluate(id => window.inspectTicket ? window.inspectTicket(id) : null, ticket.id);
  await it.locator(`[data-ticket-id="${ticket.id}"]`).click().catch(() => {});
  await it.waitForSelector('#btn-approve-live', { timeout: 15_000 });
  await shot(it, '14-aiit-it-approval.png', true);
  await it.click('#btn-approve-live');
  let detail = null;
  for (let i = 0; i < 30; i++) { await delay(1000); detail = await it.evaluate(async id => apiFetch('/api/tickets/' + encodeURIComponent(id)), ticket.id); if (detail?.ticket?.status === 'RESOLVED_PENDING_CONFIRMATION') break; }
  assert.equal(detail?.ticket?.status, 'RESOLVED_PENDING_CONFIRMATION');
  step('IT approved the repair in AIIT; AIIT verified it', { ticketNumber: ticket.ticketNumber });

  // ---------- 9. Workstation recovered ----------
  const afterId = `ui-after-${Date.now()}`;
  assert.equal((await soccApi('/api/v3/test-mail', { sender: 'employee-003', recipient: 'employee-001', messageId: afterId, subject: `After repair ${afterId}`, body: 'Fresh message after the repair.' })).data.ok, true);
  await ws.goto(SOCC + '/workstation#email');
  await ws.waitForFunction(([a, b]) => { const x = document.querySelector('.wsx-mail-list')?.textContent || ''; return x.includes(a) && x.includes(b); }, [duringId, afterId], { timeout: 20_000 });
  await shot(ws, '15-workstation-inbox-recovered.png');
  step('Workstation receives the queued and the fresh email after repair');

  // ---------- 10. Employee confirms; SOCC history ----------
  await emp.reload({ waitUntil: 'domcontentloaded' });
  await emp.locator('#workspace-section').waitFor({ state: 'visible', timeout: 12_000 });
  await emp.click('button[data-tab="assistant"]');
  await emp.getByRole('button', { name: 'Yes, it works now', exact: true }).click();
  await delay(1500);
  await shot(emp, '16-ask-aiit-confirmed.png', true);
  const closed = await it.evaluate(async id => apiFetch('/api/tickets/' + encodeURIComponent(id)), ticket.id);
  assert.equal(closed.ticket.status, 'CLOSED');
  const rec = (await soccApi('/api/v3/overview')).data.faultHistory.find(f => f.instanceId === active.instanceId);
  assert.equal(rec.state, 'RESOLVED'); assert.equal(rec.recoveryAttribution, 'AIIT_APPROVAL_ASSISTED_REPAIR');
  await op.goto(SOCC + '/#activity'); await op.waitForSelector('.s-timeline');
  const hist = await op.locator('#activity').textContent();
  assert.ok(hist.includes('IT Support repaired the problem after IT approval'));
  assert.ok(hist.includes('Employee 01 could not receive emails.'));
  for (const line of ['Employee 01 reported the problem to IT Support.', 'IT approved the proposed repair.', 'IT Support checked the repair: working again.', 'The IT request was closed.']) assert.ok(hist.includes(line), line);
  await shot(op, '17-history-solved.png', true);
  await op.goto(SOCC + '/#problems'); await op.waitForSelector('.s-problem');
  assert.ok((await op.locator('#problems').textContent()).includes('Solved by IT Support'));
  await shot(op, '18-problems-solved-by-it.png', true);
  step('Employee confirmed; SOCC shows Solved by IT Support in Problems and History', { attribution: rec.recoveryAttribution });

  // ---------- Operator recovery (distinct from AIIT repair) ----------
  await op.goto(SOCC + '/#home'); await op.click('#home-create');
  await op.locator('label[for="who-employee-001"]').click();
  await op.getByRole('button', { name: 'Next', exact: true }).click();
  await op.locator('label[for="what-mail-outgoing-block"]').click();
  await op.getByRole('button', { name: 'Next', exact: true }).click();
  await op.click('#wiz-create');
  await op.waitForSelector('#wiz-outcome', { timeout: 60_000 });
  assert.equal((await op.locator('#wiz-outcome').textContent()).trim(), 'Problem is happening');
  await ws.goto(SOCC + '/workstation#email');
  await ws.waitForSelector('.wsx-mail-list', { timeout: 20_000 });
  await ws.getByRole('tab', { name: 'Write new email' }).click();
  await ws.fill('#ws-send-subject', 'Testing send during outage');
  await ws.fill('#ws-send-body', 'Hello');
  await ws.click('#ws-send-btn');
  await ws.waitForSelector('.wsx-problem', { timeout: 15_000 });
  assert.ok((await ws.locator('.wsx-problem').textContent()).includes("Your email couldn't be sent"));
  assert.equal(await ws.locator('.wsx-ok').count(), 0, 'No false success');
  await shot(ws, '19-workstation-send-failure.png');
  await op.goto(SOCC + '/#problems'); await op.waitForSelector('.s-problem');
  await op.getByRole('button', { name: 'Restore normal operation' }).first().click();
  await shot(op, '20-restore-confirm-dialog.png');
  await op.locator('.s-dialog').getByRole('button', { name: 'Restore normal operation' }).click();
  await op.waitForFunction(() => document.getElementById('problems').textContent.includes('Restored by an operator'), null, { timeout: 40_000 });
  await shot(op, '21-problems-operator-restored.png', true);
  await ws.getByRole('tab', { name: 'Write new email' }).click();
  await ws.fill('#ws-send-subject', 'Testing send after restore'); await ws.fill('#ws-send-body', 'Hello again');
  await ws.click('#ws-send-btn');
  await ws.waitForSelector('.wsx-ok', { timeout: 15_000 });
  await shot(ws, '22-workstation-send-ok.png');
  const ov2 = (await soccApi('/api/v3/overview')).data;
  const opRec = ov2.faultHistory.find(f => f.faultId === 'FAULT-MAIL-OUTGOING-002' && f.state === 'RESOLVED');
  assert.equal(opRec.recoveryAttribution, 'SOCC_OPERATOR_RECOVERY');
  step('Operator restore is recorded and shown separately from IT Support repair');

  // ---------- Unauthorized access ----------
  const anon = await fetch(SOCC + '/api/v3/overview');
  assert.equal(anon.status, 401, 'No token: operator data refused');
  const wsFault = await fetch(SOCC + '/api/employee-workstation', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: SOCC }, body: JSON.stringify({ action: 'fault-apply' }) });
  assert.equal(wsFault.status, 403, 'Workstation cannot run operator actions');
  const xsite = await fetch(SOCC + '/api/employee-workstation', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://evil.test' }, body: JSON.stringify({ action: 'status' }) });
  assert.equal(xsite.status, 403, 'Cross-origin workstation calls refused');
  const wsHtml = await (await fetch(SOCC + '/workstation')).text();
  assert.ok(!wsHtml.includes('operator'), 'Workstation page has no operator controls');
  step('Unauthorized access is rejected');

  // ---------- Lock ----------
  await op.click('#logout');
  assert.equal(await op.locator('#login').evaluate(d => d.open), true);
  assert.equal(await op.evaluate(() => sessionStorage.getItem('socc-operator')), null);
  step('Sign out clears the session');

  results.primaryJourneyOperatorClicks = 7;
  results.completedAt = new Date().toISOString();
  results.verdict = 'PASS';
} catch (err) {
  results.verdict = 'FAIL'; results.error = String(err?.stack || err);
  console.error(err);
  process.exitCode = 1;
} finally {
  writeFileSync(join(EVIDENCE, 'simplified-journey.json'), JSON.stringify(results, null, 2));
  await browser.close();
  const left = (await soccApi('/api/v3/overview')).data.activeFaults;
  if (left.length) { console.log('Cleaning up', left.length, 'active problem(s) via operator restore'); for (const f of left) await soccApi('/api/v3/faults/rollback', { instanceId: f.instanceId }); }
}
