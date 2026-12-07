import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { randomBytes } from 'node:crypto';
import { chromium } from '@playwright/test';
import { officeDataset } from '../../scripts/synthetic/dataset.ts';
import { oidcLogin, startOidcApplication } from './oidc-application.ts';

const soccRoot = process.argv[2];
assert.ok(soccRoot, 'Supply the isolated SOCC checkout path.');
const reserved = createServer();
reserved.listen(0, '127.0.0.1');
await once(reserved, 'listening');
const address = reserved.address();
assert.ok(address && typeof address !== 'string');
await new Promise<void>(resolve => reserved.close(() => resolve()));
const parent = 'http://127.0.0.1:' + address.port;

const workstation = { AIIT_LAB_WORKSTATION_ENABLED: 'true', AIIT_LAB_WORKSTATION_KEY: randomBytes(32).toString('hex') };
Object.assign(process.env, workstation, { AIIT_WORKSTATION_EMBED_ORIGIN: parent });
const app = await startOidcApplication(undefined, issuer => officeDataset(issuer).snapshot);
const dir = mkdtempSync(join(tmpdir(), 'aiit-embed-browser-'));
const socc = spawn(process.execPath, ['server.mjs'], {
  cwd: soccRoot,
  env: { PATH: process.env.PATH, PORT: String(address.port), SOCC_DATA_DIR: dir, ...workstation,
    SOCC_AIIT_PUBLIC_URL: app.publicUrl + '/app' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  await Promise.race([
    once(socc.stdout!, 'data'),
    once(socc, 'exit').then(() => { throw Error('SOCC fixture exited'); }),
  ]);
  browser = await chromium.launch();
  const page = await browser.newPage();
  const traffic = new Map<string, number>();
  page.on('response', response => {
    const url = new URL(response.url());
    if (url.origin === app.publicUrl && url.pathname.startsWith('/api/')) {
      const key = [response.request().method(), url.pathname, response.status()].join(' ');
      traffic.set(key, (traffic.get(key) || 0) + 1);
    }
  });
  await page.goto(parent + '/workstation#desktop');
  await page.locator('#app-support').click({ timeout: 10000 });
  const frame = page.frameLocator('#aiit-frame');
  await frame.locator('#enterprise-login-btn').click({ timeout: 10000 });
  await frame.locator('body.authenticated').waitFor({ timeout: 10000 });
  console.log('PASS signed SOCC iframe launch and assigned employee OIDC popup');
  await frame.locator('#tab-btn-tickets').click({ timeout: 5000 });
  await frame.locator('#tab-tickets').waitFor({ timeout: 5000 });
  console.log('PASS employee request history in the frame');
  assert.ok(await frame.locator('body').evaluate(async () => {
    try { await fetch('/api/auth/me'); return false; } catch { return true; }
  }), 'the frame CSP must block the standalone API');
  console.log('PASS frame CSP restricts fetch to the workstation API');
  await frame.locator('#logout-btn').click({ timeout: 5000 });
  await frame.locator('#enterprise-login-btn').waitFor({ timeout: 10000 });
  console.log('PASS sign-out returns to embedded sign-in');
  const staff = await browser.newContext();
  app.chooseRole('IT_ADMIN');
  const auth = await oidcLogin(app);
  assert.ok(auth.cookie);
  await staff.addCookies([{ name: 'itsupport_session', value: auth.cookie.slice('itsupport_session='.length),
    url: app.publicUrl, httpOnly: true, sameSite: 'Strict' }]);
  const staffPage = await staff.newPage();
  await staffPage.goto(parent + '/workstation#support');
  const staffFrame = staffPage.frameLocator('#aiit-frame');
  await staffFrame.locator('#embed-role-block').waitFor({ timeout: 10000 });
  assert.equal(await staffFrame.locator('#workspace-section').isVisible(), false);
  console.log('PASS staff session refusal appears without rendering a staff workspace');
  await staff.close();

  const foreign = await browser.newPage();
  await foreign.setContent(`<iframe src="${app.publicUrl}/app"></iframe><iframe src="${app.publicUrl}/app/workstation"></iframe>`);
  for (const frame of foreign.frames().slice(1)) assert.equal(await frame.locator('#login-section').count(), 0);
  console.log('PASS standalone and workstation pages reject an unapproved frame');
  assert.ok(![...traffic.keys()].some(row => row.endsWith(' 429')));
  console.log(JSON.stringify([...traffic]));
} finally {
  await browser?.close();
  if (socc.exitCode === null && socc.pid) {
    const ended = once(socc, 'exit'); socc.kill('SIGTERM'); await ended;
  }
  await app.close();
  rmSync(dir, { recursive: true, force: true });
}
