#!/usr/bin/env node
/**
 * Browser E2E Verification for SOCC 3.0 Operator Authentication (http://127.0.0.1:17651/#v3-office)
 * Verifies:
 * 1. Dynamic token file hint displays 'data/v3-runtime/operator-token' (never exposing the secret).
 * 2. Empty form submission displays 'Operator access code required' and blocks access.
 * 3. Wrong/cross-instance token (e.g. port 7070 data/operator-token) displays
 *    'Invalid operator access code for this SOCC instance' and blocks access.
 * 4. Valid data/v3-runtime/operator-token grants immediate access, closes dialog, renders Real Virtual Office,
 *    persists across page reload, and verifies live V3 overview + Employee 01 workstation action.
 * 5. Clicking 'Lock' clears sessionStorage and re-opens the login dialog.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const SOCC_ROOT = resolve(import.meta.dirname, '..');
const AIIT_ROOT = resolve(SOCC_ROOT, '..');
const SHOT_DIR = resolve(AIIT_ROOT, 'docs/development-reports/socc-3.0/screenshots');
mkdirSync(SHOT_DIR, { recursive: true });

const requireAiit = createRequire(join(AIIT_ROOT, 'package.json'));
const { chromium } = requireAiit('@playwright/test');

const BASE = 'http://127.0.0.1:17651';
const v3TokenPath = join(SOCC_ROOT, 'data/v3-runtime/operator-token');
const port7070TokenPath = join(SOCC_ROOT, 'data/operator-token');

const validV3Token = readFileSync(v3TokenPath, 'utf8').trim();
const wrongCrossPortToken = existsSync(port7070TokenPath)
  ? readFileSync(port7070TokenPath, 'utf8').trim()
  : '0'.repeat(64);
assert.notEqual(validV3Token, wrongCrossPortToken, 'Port 7070 and Port 17651 tokens must be distinct');

const browser = await chromium.launch({ headless: true });
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 920 } });
  const page = await ctx.newPage();

  await page.goto(`${BASE}/#v3-office`, { waitUntil: 'networkidle' });
  await page.locator('#login').waitFor({ state: 'visible', timeout: 10_000 });

  // 1. Verify accurate token file path hint
  const hintText = (await page.locator('#token-file-hint').textContent())?.trim();
  assert.equal(hintText, 'data/v3-runtime/operator-token', 'Login dialog must show the active V3 token file path');

  // 2. Empty submission -> "Operator access code required"
  await page.fill('#access-code', '');
  await page.click('#login-submit');
  assert.equal(await page.locator('#login').evaluate(el => el.open), true);
  assert.equal((await page.locator('#login-error').textContent())?.trim(), 'Operator access code required');

  // 3. Populated wrong/port-7070 token -> "Invalid operator access code for this SOCC instance"
  await page.fill('#access-code', wrongCrossPortToken);
  await page.click('#login-submit');
  await page.waitForFunction(
    () => document.getElementById('login-error')?.textContent?.includes('Invalid operator access code'),
    null,
    { timeout: 8000 }
  );
  assert.equal(await page.locator('#login').evaluate(el => el.open), true);
  assert.equal(
    (await page.locator('#login-error').textContent())?.trim(),
    'Invalid operator access code for this SOCC instance'
  );
  await page.screenshot({ path: join(SHOT_DIR, '09-auth-invalid-token-rejected.png') });

  // 4. Valid SOCC 3.0 operator token -> grants immediate access & renders Real Virtual Office
  await page.fill('#access-code', validV3Token);
  await page.click('#login-submit');
  await page.waitForFunction(() => !document.getElementById('login')?.open, null, { timeout: 10_000 });
  await page.waitForSelector('#v3-root .v3-card', { timeout: 10_000 });

  const v3Text = (await page.locator('#v3-root').textContent()) || '';
  assert.ok(v3Text.includes('Hybrid Dual-VM Office Online'), 'Expected live Dual-VM status banner in #v3-office');
  assert.ok(v3Text.includes('Employee 01 Linux VM'), 'Expected Employee 01 Linux VM card');
  assert.ok(v3Text.includes('Samba AD DC Active'), 'Expected Samba AD DC status');

  // 5. Page reload preserves authenticated session in sessionStorage
  await page.reload({ waitUntil: 'networkidle' });
  assert.equal(await page.locator('#login').evaluate(el => el.open), false, 'Session must remain open across reload');
  await page.waitForSelector('#v3-root .v3-card', { timeout: 10_000 });
  await page.screenshot({ path: join(SHOT_DIR, '10-auth-valid-v3-office-unlocked.png'), fullPage: true });

  // 6. Verify Real Virtual Office live action (Send Test Email to Employee 01) works while authenticated
  await page.getByRole('button', { name: 'Send Test Email to Employee 01', exact: true }).click();
  await page.waitForFunction(
    () => document.getElementById('toast')?.textContent?.includes('storedCount='),
    null,
    { timeout: 12_000 }
  );

  // 7. Lock button revokes browser session and re-opens login dialog cleanly
  await page.click('#logout');
  assert.equal(await page.locator('#login').evaluate(el => el.open), true, 'Lock must reopen login modal');
  const clearedSession = await page.evaluate(() => sessionStorage.getItem('socc-operator'));
  assert.equal(clearedSession, null, 'Lock must clear sessionStorage token');

  console.log('PASS: Browser authentication & Real Virtual Office E2E verification succeeded on http://127.0.0.1:17651/#v3-office');
} finally {
  await browser.close();
}
