/** Permission Card: Detect -> Ask permission -> Auto-fix -> Verify on the employee's own device, and IT-only routing. */
import { test as baseTest, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApiServer } from '../../apps/api/src/app.ts';
import { createWebServer } from '../../apps/web/src/server.ts';

// A disposable API and web server per test keeps each test inside its own rate-limit budget.
const test = baseTest.extend({
  baseURL: async ({}, use) => {
    process.env.NODE_ENV = 'test'; process.env.AUTH_MODE = 'dev_oidc'; process.env.MAIL_PROVIDER = 'mock';
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-safe-fix-ui-'));
    const app = createApiServer(path.join(dir, 'db.json'));
    await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve));
    const web = createWebServer('http://127.0.0.1:' + (app.server.address() as { port: number }).port);
    await new Promise<void>(resolve => web.listen(0, '127.0.0.1', resolve));
    try {
      await use('http://127.0.0.1:' + (web.address() as { port: number }).port);
    } finally {
      await new Promise<void>(resolve => web.close(() => resolve()));
      await new Promise<void>(resolve => app.server.close(() => resolve()));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
});

async function signIn(page: Page, email = 'employee@example.test') {
  await page.goto('/app');
  await page.fill('#login-email-input', email);
  await page.click('#login-submit-btn');
  await expect(page.locator('#workspace-section')).toBeVisible();
}

const now = new Date().toISOString();
const incident = (severity: string, safeFix: Record<string, unknown>) => ({
  id: 'pinc-00000000-0000-4000-8000-0000000000a1', deviceId: 'dev-1', hostname: 'emp-laptop', displayName: 'Work laptop', sbuId: 'sbu-1',
  assignedUserId: 'user-emp-tawsif', signal: 'cpu', severity, status: 'OPEN', title: 'Processor is very busy',
  summary: 'Your laptop processor has been busy for a while, so apps may feel slow.', openedAt: now, lastConfirmedAt: now,
  recoveredAt: null, acknowledgedAt: null, confirmationCount: 3, safeFix,
});
const fixView = (state: string, extra: Record<string, unknown> = {}) => ({
  incidentId: 'pinc-00000000-0000-4000-8000-0000000000a1', state, fixId: 'ucr-1',
  runbook: { id: 'repair.browser.clear_safe_cache', version: '1.0.0' }, title: "Clear the browser's temporary cache",
  willDo: "Move the browser's temporary web and graphics cache into a safe holding folder.",
  wontTouch: ['No personal files or passwords will be touched.', 'Your bookmarks, saved passwords, cookies, history and profile stay exactly as they are.'],
  manifestDigest: null, preview: null, consentExpiresAt: null, reason: null, repairAuthorized: false, ...extra,
});
const health = (inc: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ monitoringEnabled: true, items: [{
  deviceId: 'dev-1', displayName: 'Work laptop', status: 'ACTIONABLE', connectivity: 'ONLINE', healthPosture: 'UNHEALTHY', proactiveIncidents: [inc],
  rootCause: { sampledAt: now, cpuPercent: 84, memoryPercent: 61, swapPercent: 0, details: { topCpuProcesses: [{ name: 'Google Chrome' }], topMemoryProcesses: [] } },
}] }) });
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

test('employee approves a safe fix, sees honest live states and confirms it works', async ({ page }) => {
  const digest = 'd'.repeat(64);
  const nonce = 'a'.repeat(48);
  await page.route('**/api/device-health', route => route.fulfill(health(incident('MEDIUM', fixView('AVAILABLE')))));
  const states = [fixView('READY', { manifestDigest: digest, preview: { files: 12, bytes: 4096 } })];
  await page.route('**/api/device-health/incidents/*/prepare-safe-fix', route => route.fulfill(json({ safeFix: fixView('PREPARING'), consentNonce: nonce }, 202)));
  let consent: Record<string, unknown> | null = null;
  await page.route('**/api/device-health/incidents/*/consent-fix', route => {
    consent = route.request().postDataJSON();
    states.splice(0, states.length, fixView('VERIFYING'), fixView('FIXED'));
    return route.fulfill(json({ safeFix: fixView('RUNNING') }, 202));
  });
  await page.route('**/api/device-health/incidents/*/safe-fix', route => route.fulfill(json({ safeFix: states.length > 1 ? states.shift() : states[0], handoff: null })));
  let feedback: Record<string, unknown> | null = null;
  await page.route('**/api/device-health/incidents/*/safe-fix/feedback', route => {
    feedback = route.request().postDataJSON();
    return route.fulfill(json({ safeFix: fixView('CONFIRMED'), handoff: null }));
  });
  await signIn(page);
  const card = page.locator('#device-health-banner #safe-fix-card');
  await expect(card).toContainText('What AIIT detected');
  await expect(card).toContainText('Processor is very busy');
  await expect(card).toContainText('CPU 84% · Google Chrome');
  await expect(card).toContainText('No personal files or passwords will be touched.');
  await expect(card.locator('#safe-fix-ask-it')).toHaveText('Ask IT Support Instead');
  await card.locator('#safe-fix-preview').click();
  await expect(card).toContainText('Checking exactly what the safe fix would touch');
  await expect(card.locator('#safe-fix-approve')).toHaveText('Approve & Run Safe Fix', { timeout: 10000 });
  await expect(card).toContainText('12 temporary items will move to a holding folder.');
  await card.locator('#safe-fix-approve').click();
  await expect(card).toContainText('Running safe fix');
  expect(consent).toEqual({ manifestDigest: digest, consentNonce: nonce });
  await expect(card).toContainText('Verifying result', { timeout: 10000 });
  await expect(card).toContainText('Fixed — Ready for you to check', { timeout: 10000 });
  await card.locator('#safe-fix-working').click();
  await expect(card).toContainText('glad it is working again');
  expect(feedback).toEqual({ working: true });
});

test('high-severity or non-eligible issues never offer a self-service fix and still route to IT', async ({ page }) => {
  await page.route('**/api/device-health', route => route.fulfill(health(incident('HIGH', fixView('IT_ONLY', {
    reason: 'A high severity issue is always handled by IT Support.' })))));
  let prepared = false;
  await page.route('**/api/device-health/incidents/*/prepare-safe-fix', route => { prepared = true; return route.fulfill(json({}, 403)); });
  await signIn(page);
  const card = page.locator('#device-health-banner #safe-fix-card');
  await expect(card).toContainText('A high severity issue is always handled by IT Support.');
  await expect(card.locator('#safe-fix-approve, #safe-fix-preview')).toHaveCount(0);
  await expect(page.locator('#health-ask-it')).toBeVisible();
  await page.click('#health-ask-it');
  await expect(page.locator('#tab-assistant')).toBeVisible();
  expect(prepared).toBe(false);
});

test('a fix that does not pass its readback hands the issue to IT Support', async ({ page }) => {
  await page.route('**/api/device-health', route => route.fulfill(health(incident('LOW', fixView('FAILED', { reason: 'The fix ran but the check afterwards did not pass.' })))));
  await page.route('**/api/device-health/incidents/*/safe-fix/feedback', route => route.fulfill(json({ safeFix: fixView('HANDED_OFF'),
    handoff: { title: 'Device issue: Processor is very busy', description: 'AIIT detected: busy processor. The check after the fix did not pass.' } })));
  await signIn(page);
  const card = page.locator('#device-health-banner #safe-fix-card');
  await expect(card).toContainText('AIIT is passing this to IT Support with the details.');
  await card.locator('#safe-fix-handoff').click();
  await expect(page.locator('#tab-assistant')).toBeVisible();
});

test('a dry run the agent never picks up stops spinning and offers Try Again or IT Support', async ({ page }) => {
  await page.route('**/api/device-health', route => route.fulfill(health(incident('MEDIUM', fixView('AVAILABLE')))));
  let prepares = 0;
  await page.route('**/api/device-health/incidents/*/prepare-safe-fix', route => { prepares++; return route.fulfill(json({ safeFix: fixView('PREPARING'), consentNonce: 'a'.repeat(48) }, 202)); });
  await page.route('**/api/device-health/incidents/*/safe-fix', route => route.fulfill(json({ safeFix: fixView('PREPARING'), handoff: null })));
  await signIn(page);
  const card = page.locator('#device-health-banner #safe-fix-card');
  await expect(card.locator('#safe-fix-preview')).toBeVisible();
  await page.evaluate(() => { (window as unknown as { aiitSafeFix: { stallMs: number } }).aiitSafeFix.stallMs = 2500; });
  await card.locator('#safe-fix-preview').click();
  await expect(card).toContainText('Checking exactly what the safe fix would touch');
  await expect(card).toContainText("Your device agent didn't respond in time. Make sure it's running, or ask IT Support.", { timeout: 10000 });
  await expect(card.locator('.safe-fix-spinner')).toHaveCount(0);
  await expect(card.locator('#safe-fix-ask-it')).toBeVisible();
  await card.locator('#safe-fix-retry').click();
  expect(prepares).toBe(2);
  await expect(card).toContainText('Checking exactly what the safe fix would touch');
});
