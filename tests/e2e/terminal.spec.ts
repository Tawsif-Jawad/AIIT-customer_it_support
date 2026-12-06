import { openWorkspaceTab, revealWorkspaceTab } from './workspace-navigation.ts';
import { test, expect } from '@playwright/test';
import { DeviceAgentClient, detectHostPlatform, type AgentTransport } from '../../apps/worker/src/device-agent.ts';

test.describe('Terminal & Automation Dashboard End-to-End Browser Slice', () => {
  test('Employee has no terminal tab; IT Admin enrolls local test agent, runs real diagnostic command, and views genuine output + audit record', async ({ page, request, baseURL }) => {
    const origin = new URL(baseURL!).origin;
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
    await expect(await revealWorkspaceTab(page, 'terminal')).toBeVisible();

    // 3. Open Terminal & Automation dashboard
    await openWorkspaceTab(page, 'terminal');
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

    const playwrightTransport: AgentTransport = {
      async request(method, endpointPath, body, headers = {}) {
        const res = await request.fetch(endpointPath, {
          method,
          headers: { 'Content-Type': 'application/json', Origin: origin, ...headers },
          data: body !== undefined ? body : undefined,
        });
        return { status: res.status(), data: await res.json().catch(() => ({})) };
      },
    };

    const agent = await DeviceAgentClient.enroll({
      apiBaseUrl: origin,
      enrollmentToken,
      hostname: 'playwright-local-agent.local',
      platform: hostPlatform,
      transport: playwrightTransport,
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

      // 8. Verify command history & audit viewer in Terminal & Automation dashboard
      await expect(page.getByTestId('term-history-container')).toContainText('Operating System & Kernel Information');
      await expect(page.locator('#term-audit-container')).toContainText('TERMINAL_EXECUTION');
    } finally {
      agent.stopLoop();
    }

    expect(errors).toEqual([]);
  });
});
