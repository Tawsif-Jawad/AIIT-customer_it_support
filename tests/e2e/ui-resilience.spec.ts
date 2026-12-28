/** The portal under lost answers, double clicks, slow replies and shared computers. */
import { test as baseTest, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApiServer } from '../../apps/api/src/app.ts';
import { createWebServer } from '../../apps/web/src/server.ts';
import { openWorkspaceTab } from './workspace-navigation.ts';

const test = baseTest.extend<{ pageErrors: string[] }>({
  baseURL: async ({}, use) => {
    process.env.NODE_ENV = 'test'; process.env.AUTH_MODE = 'dev_oidc'; process.env.MAIL_PROVIDER = 'mock';
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-ui-resilience-'));
    const app = createApiServer(path.join(dir, 'db.json'));
    await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve));
    const web = createWebServer('http://127.0.0.1:' + (app.server.address() as { port: number }).port);
    await new Promise<void>(resolve => web.listen(0, '127.0.0.1', resolve));
    try { await use('http://127.0.0.1:' + (web.address() as { port: number }).port); } finally {
      await new Promise<void>(resolve => web.close(() => resolve()));
      await new Promise<void>(resolve => app.server.close(() => resolve()));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
  // No test here may leave a script error or an unhandled rejection behind.
  pageErrors: [async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await use(errors);
    expect(errors).toEqual([]);
  }, { auto: true }],
});

async function signIn(page: Page, email: string) {
  await page.goto('/app');
  await page.fill('#login-email-input', email);
  await page.click('#login-submit-btn');
  await expect(page.locator('#workspace-section')).toBeVisible();
}

test('a workspace that could not load offers Try again instead of a blank page', async ({ page }) => {
  let broken = true;
  await page.route('**/api/catalog', route => (broken ? route.abort() : route.continue()));
  await page.goto('/app');
  await page.fill('#login-email-input', 'employee@example.test');
  await page.click('#login-submit-btn');
  await expect(page.locator('#login-section')).toBeVisible();
  await expect(page.locator('#retry-health')).toBeVisible();
  broken = false;
  await page.click('#retry-health');
  await expect(page.locator('#workspace-section')).toBeVisible();
  await expect(page.locator('#connection-notice')).toBeHidden();
});

test('signing out leaves nothing of the account in the page and stops its background work', async ({ page }) => {
  await signIn(page, 'cto@example.test');
  await openWorkspaceTab(page, 'terminal');
  await expect(page.getByTestId('term-history-container')).toBeVisible();
  await openWorkspaceTab(page, 'infra');
  await expect(page.locator('#infra-dry-run-form')).toBeVisible();
  await openWorkspaceTab(page, 'cto');
  await expect(page.locator('#user-access-list')).toBeVisible();
  await page.click('#logout-btn');
  await expect(page.locator('#login-section')).toBeVisible();
  for (const id of ['terminal-workspace-root', 'infra-root', 'user-access-root', 'ticket-list-container', 'cto-executive-summary']) await expect(page.locator('#' + id)).toBeEmpty();
  await expect(page.locator('#global-feedback')).toBeEmpty();
});

test('the connection indicator follows the server, and recovers with it', async ({ page }) => {
  await signIn(page, 'employee@example.test');
  await expect(page.locator('#connection-status')).toHaveAttribute('data-state', 'ready');
  await page.route('**/api/**', route => route.abort());
  await openWorkspaceTab(page, 'assets');
  await expect(page.locator('#assets-container').getByRole('alert')).toBeVisible();
  await expect(page.locator('#connection-status')).toHaveAttribute('data-state', 'down');
  await expect(page.locator('#connection-notice')).toBeVisible();
  await page.unroute('**/api/**');
  await page.locator('#assets-container').getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('#connection-status')).toHaveAttribute('data-state', 'ready');
  await expect(page.locator('#connection-notice')).toBeHidden();
});

test('a double submit creates one record, and a slow older page never replaces a newer one', async ({ page }) => {
  await signIn(page, 'it@example.test');
  await openWorkspaceTab(page, 'assets');
  const form = page.locator('#asset-register-form');
  await form.waitFor({ state: 'attached' });
  let posts = 0;
  page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/api/assets')) posts++; });
  await form.evaluate((node: HTMLFormElement) => {
    for (const [name, value] of Object.entries({ assetTag: 'TAG-DBL-1', serialNumber: 'SER-DBL-1', category: 'Laptop', modelName: 'Test model', location: 'HQ' })) {
      const field = node.elements.namedItem(name) as HTMLInputElement | null;
      if (field && field.tagName !== 'SELECT') field.value = value;
    }
    node.requestSubmit(); node.requestSubmit();
  });
  await expect(page.locator('#global-feedback')).toContainText('Equipment added');
  expect(posts).toBe(1);

  let first = true;
  await page.route('**/api/tickets?*', async route => {
    const slow = first; first = false;
    if (slow) await new Promise(resolve => setTimeout(resolve, 500));
    await route.fulfill({ json: { items: [], pagination: { page: 1, total: slow ? 111 : 222, totalPages: 1 } } });
  });
  await page.evaluate(() => { const run = (window as unknown as { refreshAllData(): Promise<void> }).refreshAllData; return Promise.all([run(), run()]); });
  await expect(page.locator('#ticket-count-label')).toHaveText('222');
});

test('device health that cannot be loaded says so', async ({ page }) => {
  let broken = true;
  await page.route('**/api/device-health', route => (broken ? route.fulfill({ status: 503, json: { error: { code: 'X', message: 'down' } } }) : route.continue()));
  await signIn(page, 'employee@example.test');
  await expect(page.locator('#device-health-failed')).toBeVisible();
  broken = false;
  await page.locator('#device-health-failed button').click();
  await expect(page.locator('#device-health-failed')).toHaveCount(0);
});

test('Server Ops buttons work again after a failed reload', async ({ page }) => {
  await signIn(page, 'it@example.test');
  await openWorkspaceTab(page, 'infra');
  await page.fill('#infra-field-ip', '203.0.113.77');
  await page.fill('#infra-field-jail', 'postfix-sasl');
  await page.fill('#infra-reason', 'Repeated failed logins in the test');
  await page.click('#infra-dry-run-btn');
  const cancel = page.locator('#infra-operations').getByRole('button', { name: 'Cancel' });
  await expect(cancel).toBeEnabled();
  await page.route('**/api/infra/operations**', route => route.fulfill({ status: 503, json: { error: { code: 'X', message: 'down' } } }));
  await cancel.click();
  await expect(page.locator('#global-feedback').getByRole('alert')).toBeVisible();
  await expect(cancel).toBeEnabled();
  await page.unroute('**/api/infra/operations**');
  await cancel.click();
  await expect(page.locator('#infra-operations')).toContainText('REJECTED');
});

test('safe fix feedback that fails is explained and can be sent again', async ({ page }) => {
  await signIn(page, 'employee@example.test');
  let broken = true;
  await page.route('**/api/device-health/incidents/pinc-1/safe-fix/feedback', route => route.fulfill(broken
    ? { status: 503, json: { error: { code: 'X', message: 'down' } } } : { json: { safeFix: { state: 'CONFIRMED' } } }));
  await page.evaluate(() => {
    const host = document.createElement('div');
    document.getElementById('device-health-banner')!.append(host);
    (window as any).aiitSafeFix.mount(host, { id: 'pinc-1', title: 'Low memory', summary: '', safeFix: { state: 'FIXED', title: 'Clean', willDo: '', wontTouch: [] } }, '');
  });
  await page.click('#safe-fix-working');
  await expect(page.locator('.safe-fix-status')).not.toBeEmpty();
  await expect(page.locator('#safe-fix-working')).toBeEnabled();
  broken = false;
  await page.click('#safe-fix-working');
  await expect(page.locator('.safe-fix-done')).toContainText('glad it is working');
});

test('Terminal keeps watching a job through a lost answer, and revoking a computer asks first', async ({ page }) => {
  const device = { id: 'dev-1', hostname: 'PC-ONE', platform: 'macos', status: 'ONLINE', osVersion: '15', arch: 'arm64', sbuId: 's', capabilities: {}, lastHeartbeatAt: new Date().toISOString() };
  const job = { id: 'job-1', commandName: 'OS info', commandId: 'diag.system.os_info', commandVersion: '1', deviceId: 'dev-1', deviceHostname: 'PC-ONE', devicePlatform: 'macos', executionMode: 'MODE_A', riskLevel: 'LOW',
    status: 'RUNNING', policyReason: '' };
  let asked = 0, revoked = 0;
  await page.route('**/api/terminal/devices', route => route.fulfill({ json: { items: [device], policy: { emergencyStopActive: false } } }));
  await page.route('**/api/terminal/devices/dev-1/revoke', route => { revoked++; return route.fulfill({ json: {} }); });
  await page.route('**/api/terminal/executions', route => route.fulfill({ json: { items: [job] } }));
  await page.route('**/api/terminal/executions/job-1/stream*', route => route.abort());
  await page.route('**/api/terminal/executions/job-1', route => {
    asked++;
    if (asked === 3) return route.abort();
    return route.fulfill({ json: { job: { ...job, status: asked > 3 ? 'SUCCEEDED' : 'RUNNING' }, chunks: [] } });
  });
  await signIn(page, 'it@example.test');
  await openWorkspaceTab(page, 'terminal');
  await page.locator('.btn-term-view-job').click();
  await expect(page.locator('#term-job-status-badge')).toHaveText('SUCCEEDED', { timeout: 8000 });
  page.once('dialog', dialog => { expect(dialog.message()).toContain('PC-ONE'); return dialog.dismiss(); });
  await page.click('#btn-term-revoke-device');
  expect(revoked).toBe(0);
  page.once('dialog', dialog => dialog.accept());
  await page.click('#btn-term-revoke-device');
  await expect.poll(() => revoked).toBe(1);
});
