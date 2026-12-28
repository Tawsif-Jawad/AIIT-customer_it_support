/** Plug-and-play: a computer that joined by itself opens in Ask AIIT, and the CTO assigns its user and role in the CTO tab. */
import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApiServer } from '../../apps/api/src/app.ts';
import { createWebServer } from '../../apps/web/src/server.ts';
import { AUTO_ENROLL_PATH } from '../../packages/shared/src/auto-join.ts';
import { openWorkspaceTab } from './workspace-navigation.ts';

type Joined = { deviceId: string; launchUrl: string; hostname: string };

async function office(run: (join: (hostname: string, hardwareModel: string, osName: string) => Promise<Joined>, base: string) => Promise<void>) {
  const before = { NODE_ENV: process.env.NODE_ENV, AUTH_MODE: process.env.AUTH_MODE, MAIL_PROVIDER: process.env.MAIL_PROVIDER, AIIT_AUTO_JOIN_ENABLED: process.env.AIIT_AUTO_JOIN_ENABLED };
  process.env.NODE_ENV = 'test'; process.env.AUTH_MODE = 'dev_oidc'; process.env.MAIL_PROVIDER = 'mock'; process.env.AIIT_AUTO_JOIN_ENABLED = 'true';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-plug-ui-'));
  const app = createApiServer(path.join(dir, 'db.json'));
  await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const web = createWebServer('http://127.0.0.1:' + (app.server.address() as { port: number }).port);
  await new Promise<void>(resolve => web.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + (web.address() as { port: number }).port;
  try {
    await run(async (hostname, hardwareModel, osName) => {
      const result = await app.inject({ method: 'POST', url: AUTO_ENROLL_PATH,
        body: { hostname, platform: 'windows', hardwareModel, osName, portalUrl: base + '/app' } });
      expect(result.status).toBe(201);
      return result.data as Joined;
    }, base);
  } finally {
    web.closeAllConnections(); app.server.closeAllConnections();
    await new Promise<void>(resolve => web.close(() => resolve()));
    await new Promise<void>(resolve => app.server.close(() => resolve()));
    fs.rmSync(dir, { recursive: true, force: true });
    for (const [key, value] of Object.entries(before)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
}

async function signIn(page: Page, base: string, email: string) {
  await page.goto(base + '/app');
  await page.fill('#login-email-input', email);
  await page.click('#login-submit-btn');
  await expect(page.locator('#workspace-section')).toBeVisible();
}

test('a computer that joined by itself waits in Ask AIIT, and the CTO assigns its role', async ({ page, browser }) => {
  await office(async (join, base) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    const hamim = await join('UCL-Hamim', 'Dell Latitude 5440', 'Windows 11 Pro');
    const spare = await join('Spare-PC', 'HP EliteDesk 800', 'Windows 10 Pro');

    // The new computer: no sign-in, straight into Ask AIIT, and told that the CTO has not approved it yet.
    const refused: string[] = [];
    page.on('response', response => { if (response.status() === 403) refused.push(new URL(response.url()).pathname); });
    await page.goto(hamim.launchUrl);
    await expect(page.locator('#workspace-section')).toBeVisible();
    await expect(page.locator('#tab-btn-assistant')).toHaveClass(/active/);
    await expect(page.locator('#pending-approval-notice')).toBeVisible();
    await expect(page.locator('#tab-btn-cto')).toBeHidden();
    await expect(page.locator('#global-feedback')).not.toContainText(/DEVICE_PENDING_APPROVAL|waiting for approval by your CTO/i);
    expect(page.url()).not.toContain('deviceLaunch');
    // Its workspace asks only for what a waiting computer may see.
    await openWorkspaceTab(page, 'dashboard');
    await openWorkspaceTab(page, 'tickets');
    await page.waitForLoadState('networkidle');
    expect(refused).toEqual([]);

    // The CTO sees both computers waiting, and gives the first one its user, department and role.
    const ctoPage = await browser.newPage();
    ctoPage.on('pageerror', error => errors.push(error.message));
    await signIn(ctoPage, base, 'cto@example.test');
    await openWorkspaceTab(ctoPage, 'cto');
    const section = ctoPage.locator('#device-access-root');
    await expect(section.getByRole('heading', { name: 'Connected & Pending Devices (Assign Role)' })).toBeVisible();
    await expect(section).toContainText('2 new computer(s) joined by themselves');
    const row = section.locator(`tr[data-device-id="${hamim.deviceId}"]`);
    await expect(row).toContainText('UCL-Hamim');
    await expect(row).toContainText('Pending');
    await expect(row).toContainText('Dell Latitude 5440 · Windows 11 Pro');
    await row.getByLabel('Name for UCL-Hamim').fill('Hamim Rahman');
    await row.getByLabel('Department for UCL-Hamim').selectOption('SBU-TECH');
    await row.getByLabel('Role for UCL-Hamim').selectOption('IT_ADMIN');
    await row.getByRole('button', { name: 'Assign Role' }).click();
    await expect(ctoPage.locator('#global-feedback')).toContainText('UCL-Hamim is approved: Hamim Rahman');
    const approved = section.locator(`tr[data-device-id="${hamim.deviceId}"]`);
    await expect(approved).toContainText('Approved');
    await expect(approved.getByLabel('Role for UCL-Hamim')).toHaveValue('IT_ADMIN');
    await expect(section).toContainText('1 new computer(s) joined by themselves');
    // The person list shows the new IT admin too.
    await expect(ctoPage.locator('#user-access-list')).toContainText('Hamim Rahman');

    // Revoking asks first, then the computer leaves the list.
    ctoPage.once('dialog', dialog => dialog.accept());
    await section.locator(`tr[data-device-id="${spare.deviceId}"]`).getByRole('button', { name: 'Revoke' }).click();
    await expect(ctoPage.locator('#global-feedback')).toContainText('Spare-PC was revoked.');
    await expect(section.locator(`tr[data-device-id="${spare.deviceId}"]`)).toHaveCount(0);
    await expect(section).toContainText('No computer is waiting');

    // The approved computer's old pending session has ended: the next action asks it to open AIIT again.
    const me = await page.evaluate(async () => (await fetch('/api/auth/me', { credentials: 'same-origin' })).status);
    expect(me).toBe(401);
    expect(errors).toEqual([]);
    await ctoPage.close();
  });
});
