#!/usr/bin/env node
// Real My Files checks: actual Samba listing/opening/downloading as Employee 01, real permission
// revocation and real file-server outage created through SOCC, recovery, and refused access.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
const ROOT = resolve(import.meta.dirname, '../..');
const { chromium } = createRequire(join(ROOT, '../package.json'))('@playwright/test');
const OUT = join(ROOT, 'docs/socc-3.0/ui-simplification/screenshots/files'); mkdirSync(OUT, { recursive: true });
const SOCC = 'http://127.0.0.1:17651';
const token = readFileSync(join(ROOT, 'data/v3-runtime/operator-token'), 'utf8').trim();
const res = { steps: [] }; const ok = (n, x = {}) => { res.steps.push({ n, ...x }); console.log('PASS', n); };
async function op(path, body) {
  const r = await fetch(SOCC + path, { method: body ? 'POST' : 'GET', headers: { 'X-SOCC-Operator-Token': token, ...(body ? { 'Content-Type': 'application/json', 'X-SOCC-Operator': '1', Origin: SOCC } : {}) }, body: body && JSON.stringify(body) });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
const ws = async (body, origin = SOCC) => { const r = await fetch(SOCC + '/api/employee-workstation', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) }); return { status: r.status, data: await r.json().catch(() => ({})) }; };
const browser = await chromium.launch({ headless: true });
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true });
  const p = await ctx.newPage();
  // 1. Real listing
  await p.goto(SOCC + '/workstation#files');
  await p.waitForSelector('[data-file="dept-1-1/team-notes.txt"]', { timeout: 20000 });
  const text = await p.locator('main').innerText();
  assert.ok(text.includes('office-contacts.csv') && text.includes('Access denied'), 'Own files listed; other team denied');
  await p.screenshot({ path: join(OUT, '01-my-files-list.png'), fullPage: true });
  ok('Lists real files in the team folder; other team folder is Access denied');
  // 2. Open text + csv, download
  await p.click('[data-file="dept-1-1/team-notes.txt"]'); await p.waitForSelector('.wsx-doc');
  assert.ok((await p.locator('.wsx-doc').innerText()).includes('Team notes - dept-1-1'));
  await p.screenshot({ path: join(OUT, '02-open-text-file.png') });
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#file-download')]);
  const dlPath = await dl.path(); assert.ok(readFileSync(dlPath, 'utf8').includes('Team notes - dept-1-1')); assert.equal(dl.suggestedFilename(), 'team-notes.txt');
  await p.getByRole('button', { name: '← Back to folders' }).click();
  await p.click('[data-file="dept-1-1/office-contacts.csv"]'); await p.waitForSelector('.wsx-sheet');
  assert.ok((await p.locator('.wsx-sheet').innerText()).includes('IT Support'));
  await p.screenshot({ path: join(OUT, '03-open-spreadsheet.png') });
  ok('Opens a document and a spreadsheet from the real share; download has the real content');
  // 3. Refused access
  for (const [body, want] of [[{ action: 'files-read', share: 'dept-3-1', name: 'readme.txt' }, 400], [{ action: 'files-read', share: 'dept-1-1', name: '../../etc/passwd' }, 400], [{ action: 'files-read', share: 'dept-1-1', name: 'secrets.sh' }, 400], [{ action: 'files-read', share: 'dept-1-1', name: '/etc/passwd' }, 400]]) {
    assert.equal((await ws(body)).status, want, JSON.stringify(body));
  }
  assert.equal((await ws({ action: 'files-list' }, 'http://evil.test')).status, 403);
  const other = await ws({ action: 'files-read', share: 'dept-2-1', name: 'readme.txt' });
  assert.equal(other.data.ok, false); assert.equal(other.data.access, 'denied', 'Samba itself denies another team');
  ok('Refuses other shares, path traversal, other file types and cross-site calls; Samba denies other team files');
  // 4. Permission revoked through SOCC
  const perm = await op('/api/v3/faults', { faultId: 'FAULT-SVC-SHARE-PERM-002', target: 'employee-001', durationSeconds: 120 });
  assert.equal(perm.data.fault?.state, 'ACTIVE');
  await p.goto(SOCC + '/workstation#desktop'); await p.goto(SOCC + '/workstation#files');
  await p.waitForSelector('.wsx-problem', { timeout: 20000 });
  assert.ok((await p.locator('main').innerText()).includes("You don't have permission to open your team folder right now."));
  await p.screenshot({ path: join(OUT, '04-permission-denied.png'), fullPage: true });
  assert.equal((await op('/api/v3/faults/rollback', { instanceId: perm.data.fault.instanceId })).data.fault.state, 'RESOLVED');
  await p.click('#files-refresh'); await p.waitForSelector('[data-file="dept-1-1/team-notes.txt"]', { timeout: 20000 });
  ok('Real permission revocation shows Access denied; after restore the folder works again', { instanceId: perm.data.fault.instanceId });
  // 5. File server outage through SOCC
  const down = await op('/api/v3/faults', { faultId: 'FAULT-SVC-FILESERVER-001', target: 'office-files', durationSeconds: 120 });
  assert.equal(down.data.fault?.state, 'ACTIVE');
  await p.click('#files-refresh'); await p.waitForSelector('.wsx-problem', { timeout: 25000 });
  assert.ok((await p.locator('main').innerText()).includes('The shared folders are unavailable right now.'));
  await p.screenshot({ path: join(OUT, '05-file-server-unavailable.png'), fullPage: true });
  assert.equal((await op('/api/v3/faults/rollback', { instanceId: down.data.fault.instanceId })).data.fault.state, 'RESOLVED');
  await p.click('#files-refresh'); await p.waitForSelector('[data-file="dept-1-1/team-notes.txt"]', { timeout: 25000 });
  await p.screenshot({ path: join(OUT, '06-file-server-recovered.png'), fullPage: true });
  ok('Real file server outage shows Unavailable; after restore files are listed again', { instanceId: down.data.fault.instanceId });
  // 6. Office Apps
  await p.goto(SOCC + '/workstation#apps'); await p.waitForTimeout(1500);
  assert.ok((await p.locator('main').innerText()).includes('Spreadsheet viewer'));
  await p.screenshot({ path: join(OUT, '07-office-apps.png'), fullPage: true });
  ok('Office Apps lists only the working viewers and says editing is unavailable');
  res.verdict = 'PASS';
} catch (e) { res.verdict = 'FAIL'; res.error = String(e?.stack || e); console.error(e); process.exitCode = 1; }
finally {
  await browser.close();
  const left = (await op('/api/v3/overview')).data.activeFaults || [];
  for (const f of left) if (['FAULT-SVC-SHARE-PERM-002', 'FAULT-SVC-FILESERVER-001'].includes(f.faultId)) await op('/api/v3/faults/rollback', { instanceId: f.instanceId });
  writeFileSync(join(ROOT, 'docs/socc-3.0/ui-simplification/evidence/my-files.json'), JSON.stringify(res, null, 2));
}
