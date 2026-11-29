import { test as baseTest, expect } from '@playwright/test';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DeviceAgentClient, detectHostPlatform } from '../../apps/worker/src/device-agent.ts';
import { createApiServer } from '../../apps/api/src/app.ts';
import { createWebServer } from '../../apps/web/src/server.ts';

const test = baseTest.extend({
  baseURL: async ({}, use) => {
    process.env.NODE_ENV = 'test';
    process.env.AUTH_MODE = 'dev_oidc';
    process.env.MAIL_PROVIDER = 'mock';
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-terminal-browser-'));
    const app = createApiServer(path.join(dir, 'db.json'));
    await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve));
    const web = createWebServer(`http://127.0.0.1:${(app.server.address() as AddressInfo).port}`);
    await new Promise<void>(resolve => web.listen(0, '127.0.0.1', resolve));
    try {
      await use(`http://127.0.0.1:${(web.address() as AddressInfo).port}`);
    } finally {
      await new Promise<void>(resolve => web.close(() => resolve()));
      await new Promise<void>(resolve => app.server.close(() => resolve()));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
});

test.describe('Terminal & Automation Dashboard End-to-End Browser Slice', () => {
  test('Employee has no terminal tab; IT Admin enrolls local test agent, runs real diagnostic command, and views genuine output + audit record', async ({ page, baseURL }, testInfo) => {
    if (!baseURL) throw new Error('Terminal browser test requires a base URL');
    const origin = new URL(baseURL).origin;
    const errors: string[] = [];
    page.on('pageerror', err => errors.push(err.message));

    // 1. Verify Employee never sees Terminal & Automation tab
    await page.goto('/app');
    await page.fill('#login-email-input', 'employee@example.test');
    await page.click('#login-submit-btn');
    await expect(page.getByTestId('active-user-badge')).toContainText('Synthetic Employee');
    await expect(page.locator('#tab-btn-terminal')).toBeHidden();
    await page.click('#logout-btn');

    // 2. Sign in as IT Administrator
    await page.fill('#login-email-input', 'it@example.test');
    await page.click('#login-submit-btn');
    await expect(page.getByTestId('active-user-badge')).toContainText('Synthetic IT Administrator');
    await expect(page.locator('#tab-btn-terminal')).toBeVisible();

    // 3. Open Terminal & Automation dashboard
    await page.click('#tab-btn-terminal');
    await expect(page.locator('#tab-terminal')).toBeVisible();

    // 4. Issue enrollment token via the Terminal & Automation UI form itself!
    await page.locator('#tab-terminal details summary').click();
    await page.fill('#term-enroll-hostname', 'playwright-local-agent.local');
    const hostPlatform = detectHostPlatform();
    await page.selectOption('#term-enroll-platform', hostPlatform);
    const tokenCreated = page.waitForResponse(
      r => r.url().endsWith('/api/terminal/devices/enrollment-tokens') && r.request().method() === 'POST'
    );
    await page.click('#term-enroll-form button[type="submit"]');
    const issueRes = await tokenCreated;
    expect(issueRes.status()).toBe(201);
    const { enrollmentToken } = await issueRes.json();

    await expect(page.locator('#term-enroll-token-output pre')).toContainText(`AIIT_API_URL=${origin} `);
    const tempRootDir = testInfo.outputPath('agent-temp');
    const cacheDir = path.join(tempRootDir, 'aiit-agent-cache');
    fs.mkdirSync(cacheDir, { recursive: true });
    const fixtureFile = path.join(cacheDir, 'disposable.txt');
    fs.writeFileSync(fixtureFile, 'disposable fixture');
    const agent = await DeviceAgentClient.enroll({
      apiBaseUrl: origin,
      enrollmentToken,
      hostname: 'playwright-local-agent.local',
      platform: hostPlatform,
      tempRootDir,
    });
    agent.startLoop(400);

    try {
      // 5. Refresh devices in the UI and verify ONLINE status
      await page.click('#btn-terminal-refresh');
      await expect(page.getByTestId('term-device-status')).toHaveText('ONLINE');
      await expect(page.getByTestId('term-device-select')).toContainText('playwright-local-agent.local');

      // 6. Select OS Information diagnostic command and execute
      await page.selectOption('#term-command-select', 'diag.system.os_info');
      await page.click('#btn-term-execute');

      // 7. Wait for agent execution to succeed and render genuine OS command output in the viewport
      await expect(page.getByTestId('term-job-status')).toHaveText('SUCCEEDED', { timeout: 15_000 });
      const screenText = await page.getByTestId('term-output-screen').textContent();
      expect(screenText).toBeTruthy();
      expect((screenText || '').length).toBeGreaterThan(20);
      if (process.platform === 'darwin') {
        expect(screenText).toMatch(/ProductName|macOS|ProductVersion/);
      }
      await expect(page.locator('#term-exit-code')).toContainText('Exit Code: 0');
      await expect(page.locator('#term-verification-state')).toContainText('VERIFIED PASS');

      // Collapse the enrollment panel so the screenshot excludes the token.
      await page.locator('#tab-terminal details summary').click();
      await testInfo.attach('terminal-diagnostic', {
        body: await page.locator('#tab-terminal').screenshot(),
        contentType: 'image/png',
      });

      // 8. Verify command history & audit viewer in Terminal & Automation dashboard
      await expect(page.getByTestId('term-history-container')).toContainText('Operating System & Kernel Information');
      await expect(page.locator('#term-audit-container')).toContainText('TERMINAL_EXECUTION');

      await page.selectOption('#term-command-select', 'diag.network.approved_destination_check');
      await page.locator('[data-param-name="port"]').fill('0');
      const invalid = page.waitForResponse(r => r.url().endsWith('/api/terminal/executions') && r.request().method() === 'POST');
      await page.click('#btn-term-execute');
      expect((await invalid).status()).toBe(400);

      await page.selectOption('#term-command-select', 'repair.system.cleanup_approved_temp');
      const repair = page.waitForResponse(r => r.url().endsWith('/api/terminal/executions') && r.request().method() === 'POST');
      await page.click('#btn-term-execute');
      const { approval } = await (await repair).json();
      await expect(page.getByTestId('term-job-status')).toHaveText('AWAITING_APPROVAL');
      expect(fs.existsSync(fixtureFile)).toBe(true);
      await page.click('#tab-btn-approvals');
      await page.fill('#approval-reason', 'Approve cleanup of disposable browser fixture');
      await page.locator(`button[data-id="${approval.id}"][data-decision="APPROVED"]`).click();
      await expect(page.getByTestId('term-job-status')).toHaveText('SUCCEEDED');
      await expect(page.locator('#term-verification-state')).toContainText('VERIFIED PASS');
      expect(fs.existsSync(fixtureFile)).toBe(false);
      await page.click('#tab-btn-terminal');
      await page.selectOption('#term-command-select', 'diag.system.os_info');

      // Stop claims so the fresh device can receive a queued job for cancellation.
      agent.stopLoop();
      await page.click('#btn-term-execute');
      await expect(page.getByTestId('term-job-status')).toHaveText('QUEUED');
      await page.getByTestId('btn-term-cancel').click();
      await expect(page.getByTestId('term-job-status')).toHaveText('CANCELLED');

      await page.click('#btn-terminal-estop');
      await expect(page.locator('#terminal-estop-badge')).toHaveText('EMERGENCY STOP ACTIVE');
      await page.click('#btn-terminal-estop');
      await expect(page.locator('#terminal-estop-badge')).toHaveText('Execution Engine Active');

      await page.click('#btn-term-revoke-device');
      await expect(page.getByTestId('term-device-status')).toHaveText('REVOKED');
    } finally {
      agent.stopLoop();
    }

    expect(errors).toEqual([]);
  });
});
