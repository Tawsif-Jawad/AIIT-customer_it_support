import { test, expect, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DeviceAgentClient, type AgentTransport } from '../../apps/worker/src/device-agent.ts';
import { openView } from '../support/navigation.ts';

// Continuous monitoring is switched on only for this spec's own disposable harness. A real local
// device agent reports real storage samples from this machine; nothing here fabricates a sample.
const INTERVAL_SECONDS = 10;

async function freePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as { port: number };
  await new Promise<void>(resolve => server.close(() => resolve()));
  return port;
}

async function signIn(page: Page, origin: string, email: string) {
  await page.goto(origin + '/app');
  await page.fill('#login-email-input', email);
  await page.click('#login-submit-btn');
  await expect(page.locator('body.authenticated')).toBeVisible();
}

test('device health shows real monitored samples and never keeps a stale device healthy', async ({ browser }) => {
  test.skip(process.platform !== 'linux', 'The managed agent reports storage samples on Linux and Windows only');
  test.setTimeout(120_000);
  const port = await freePort();
  const origin = 'http://127.0.0.1:' + port;
  const server: ChildProcess = spawn(process.execPath, ['scripts/e2e-server.ts'], {
    env: { ...process.env, AIIT_E2E_PORT: String(port), AIIT_ENDPOINT_HEALTH: '1',
      AIIT_ENDPOINT_HEALTH_INTERVAL_SECONDS: String(INTERVAL_SECONDS) },
    stdio: 'ignore',
  });
  let agent: DeviceAgentClient | undefined;
  try {
    await expect.poll(() => fetch(origin + '/app').then(r => r.status).catch(() => 0), { timeout: 20_000 }).toBe(200);

    const employeeContext = await browser.newContext();
    const employee = await employeeContext.newPage();
    await signIn(employee, origin, 'employee@example.test');
    const { user: employeeUser } = await (await employee.request.get(origin + '/api/auth/me')).json();
    const employeeId = employeeUser.id;

    // Before any sample arrives the employee is told plainly that no device is monitored.
    await expect(employee.locator('#home-device-health')).toContainText('No managed device yet');

    const itContext = await browser.newContext();
    const it = await itContext.newPage();
    await signIn(it, origin, 'it@example.test');
    const { csrfToken } = await (await it.request.get(origin + '/api/auth/me')).json();
    const issued = await it.request.post(origin + '/api/terminal/devices/enrollment-tokens', {
      headers: { Origin: origin, 'x-csrf-token': csrfToken },
      data: { expectedHostname: 'monitored-employee-laptop.local', platform: 'linux', sbuId: employeeUser.sbuId, assignedUserId: employeeId },
    });
    expect(issued.status(), await issued.text()).toBe(201);
    const { enrollmentToken } = await issued.json();

    const transport: AgentTransport = {
      async request(method, endpointPath, body, headers = {}) {
        const res = await fetch(origin + endpointPath, {
          method, headers: { 'Content-Type': 'application/json', Origin: origin, ...headers },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        return { status: res.status, data: await res.json().catch(() => ({})) };
      },
    };
    // The agent measures only its approved cache volume; provision that directory as an installer would.
    fs.mkdirSync(path.join(os.tmpdir(), 'aiit-agent-cache'), { recursive: true });
    agent = await DeviceAgentClient.enroll({ apiBaseUrl: origin, enrollmentToken,
      hostname: 'monitored-employee-laptop.local', platform: 'linux', transport });
    agent.startLoop(500);

    // A fresh real sample: the API reports HEALTHY with an observation time, and the UI says so.
    await expect.poll(async () => {
      const data = await (await employee.request.get(origin + '/api/device-health')).json();
      return data.items?.[0]?.status;
    }, { timeout: 30_000 }).toBe('HEALTHY');
    const sample = (await (await employee.request.get(origin + '/api/device-health')).json()).items[0];
    expect(sample.lastObservedAt).toBeTruthy();
    await openView(employee, 'assets');
    await expect(employee.locator('#device-health-container')).toContainText('Everything looks good');
    await expect(employee.locator('#device-health-container')).toContainText('Last checked');
    await openView(employee, 'dashboard');
    await expect(employee.locator('#home-device-health')).toContainText('Everything looks good');

    // The agent stops. Once the last sample is older than 2.5 intervals the device must not read as healthy.
    agent.stopLoop();
    await expect.poll(async () => {
      const data = await (await employee.request.get(origin + '/api/device-health')).json();
      return data.items?.[0]?.status;
    }, { timeout: INTERVAL_SECONDS * 4000, intervals: [2000] }).not.toBe('HEALTHY');
    await openView(employee, 'assets');
    await expect(employee.locator('#device-health-container')).not.toContainText('Everything looks good');
    await expect(employee.locator('#device-health-container')).toContainText(/Monitoring unavailable|Device connection unavailable/);
    await employeeContext.close();
    await itContext.close();
  } finally {
    agent?.stopLoop();
    server.kill('SIGTERM');
  }
});
