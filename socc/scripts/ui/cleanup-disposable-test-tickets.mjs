#!/usr/bin/env node
// Closes ONLY the AIIT requests created by the 2026-11-30 UI test runs whose SOCC problem is already
// restored and verified, using AIIT's normal workflow (employee confirms a verified repair). Nothing is deleted.
import { createRequire } from 'node:module';
const { chromium } = createRequire(new URL('../../../package.json', import.meta.url))('@playwright/test');
const TARGETS = { 'REQ-2026-1005': '8cdb4db2-9b2e-4c45-8461-54b836647ec6', 'REQ-2026-1007': '26855c68-2136-45db-a8b3-5354fa017c85' };
const NOTE = 'Disposable SOCC UI test request (2026-11-30). The SOCC test problem was already restored and independently verified; closing the test record.';
async function login(b, email) {
  const p = await b.newPage();
  await p.goto('http://127.0.0.1:13651/app'); await p.locator('#enterprise-login-btn').click();
  await p.waitForSelector('input[name="email"]'); await p.fill('input[name="email"]', email); await p.fill('input[name="password"]', 'fictional-office-demo');
  await Promise.all([p.waitForURL(u => u.toString().includes('/app')), p.click('button:has-text("Sign in")')]);
  await p.locator('#workspace-section').waitFor(); return p;
}
const b = await chromium.launch();
const it = await login(await b.newContext(), 'it1@example.test');
const emp = await login(await b.newContext(), 'employee1@example.test');
const list = await it.evaluate(async () => apiFetch('/api/tickets?pageSize=50'));
for (const [num, incident] of Object.entries(TARGETS)) {
  const t = list.items.find(x => x.ticketNumber === num);
  if (!t || !t.title.startsWith(`[SOCC:${incident}] `) || t.requesterId !== 'FIC-001') { console.log('SKIP (not the expected test record)', num); continue; }
  if (t.status === 'CLOSED') { console.log('already closed', num); continue; }
  if (t.status !== 'RESOLVED_PENDING_CONFIRMATION') {
    // AIIT only lets the employee confirm after an independently verified repair; leave others for IT.
    console.log('LEFT FOR IT (no verified repair; AIIT policy)', num, t.status); continue;
  }
  await emp.evaluate(async ([id, note]) => apiFetch('/api/tickets/' + encodeURIComponent(id) + '/transition', { method: 'POST', body: JSON.stringify({ status: 'CLOSED', notes: note }) }), [t.id, NOTE]);
  const after = await it.evaluate(async id => apiFetch('/api/tickets/' + encodeURIComponent(id)), t.id);
  console.log(num, '->', after.ticket.status);
}
await b.close();
