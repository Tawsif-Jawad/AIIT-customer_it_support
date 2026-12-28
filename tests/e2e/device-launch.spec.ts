/** Opening the portal from an enrolled computer: no sign-in card, a clean address, and that computer first. */
import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApiServer } from '../../apps/api/src/app.ts';
import { createWebServer } from '../../apps/web/src/server.ts';
import { PORTAL_LAUNCH_PATH, signPortalLaunchRequest } from '../../packages/shared/src/portal-launch.ts';

async function office(run: (link: (hostname: string) => Promise<string>, base: string) => Promise<void>) {
  process.env.NODE_ENV = 'test'; process.env.AUTH_MODE = 'dev_oidc'; process.env.MAIL_PROVIDER = 'mock';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-launch-ui-'));
  const app = createApiServer(path.join(dir, 'db.json'));
  await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const web = createWebServer('http://127.0.0.1:' + (app.server.address() as { port: number }).port);
  await new Promise<void>(resolve => web.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + (web.address() as { port: number }).port;
  try {
    const login = async (email: string) => (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email } })).data;
    const cto = await login('cto@example.test'), owner = (await login('employee@example.test')).user;
    const devices = new Map<string, any>();
    for (const hostname of ['Windows_Tawsif', 'UCL-Hamim']) {
      const issued = await app.inject({ method: 'POST', url: '/api/terminal/devices/enrollment-tokens', token: cto.token,
        body: { expectedHostname: hostname, platform: 'windows', assignedUserId: owner.id, sbuId: owner.sbuId } });
      devices.set(hostname, (await app.inject({ method: 'POST', url: '/api/terminal/devices/enroll',
        body: { enrollmentToken: issued.data.enrollmentToken, hostname, displayName: hostname, platform: 'windows' } })).data);
    }
    await run(async hostname => {
      const item = devices.get(hostname);
      const result = await app.inject({ method: 'POST', url: PORTAL_LAUNCH_PATH,
        headers: { 'x-agent-device-id': item.device.id, 'x-agent-credential-id': item.credentialId, 'x-agent-secret': item.credentialSecret },
        body: signPortalLaunchRequest({ deviceId: item.device.id, portalOrigin: base }, Buffer.from(item.jobVerificationKeyHex, 'hex')) });
      expect(result.status).toBe(200);
      return result.data.launchUrl;
    }, base);
  } finally {
    web.closeAllConnections(); app.server.closeAllConnections();
    await new Promise<void>(resolve => web.close(() => resolve()));
    await new Promise<void>(resolve => app.server.close(() => resolve()));
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Records whether the sign-in card was ever painted, from before the page's own script runs. */
const watchLogin = (page: Page) => page.addInitScript(() => {
  (window as any).loginSeen = false;
  const look = () => { const card = document.getElementById('login-section'); if (card && card.getClientRects().length) (window as any).loginSeen = true; requestAnimationFrame(look); };
  requestAnimationFrame(look);
});

test('a launch link opens the workspace for this computer and works once', async ({ page, browser }) => {
  await office(async (link, base) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await watchLogin(page);
    const url = await link('UCL-Hamim');
    await page.goto(url);
    await expect(page.locator('#workspace-section')).toBeVisible();
    await expect(page.locator('#login-section')).toBeHidden();
    expect(page.url()).not.toContain('deviceLaunch');
    expect(await page.evaluate(() => (window as any).loginSeen)).toBe(false);
    await expect(page.locator('#tab-dashboard')).toContainText('UCL-Hamim');
    if (process.env.AIIT_LAUNCH_SHOT) await page.screenshot({ path: process.env.AIIT_LAUNCH_SHOT });

    // Refresh keeps the session, and the other computer's link replaces it.
    await page.reload();
    await expect(page.locator('#workspace-section')).toBeVisible();
    await page.goto(await link('Windows_Tawsif'));
    await expect(page.locator('#tab-dashboard')).toContainText('This computer: Windows_Tawsif');

    // The used link, in another browser, is only the normal sign-in page.
    const context = await browser.newContext(), other = await context.newPage();
    await other.goto(url);
    await expect(other.locator('#login-section')).toBeVisible();
    await expect(other.locator('#workspace-section')).toBeHidden();
    expect(other.url()).not.toContain('deviceLaunch');
    await other.fill('#login-email-input', 'it@example.test');
    await other.click('#login-submit-btn');
    await expect(other.locator('#workspace-section')).toBeVisible();
    await context.close();

    const direct = await browser.newContext(), plain = await direct.newPage();
    await plain.goto(base + '/app');
    await expect(plain.locator('#login-section')).toBeVisible();
    await direct.close();
    expect(errors).toEqual([]);
  });
});
