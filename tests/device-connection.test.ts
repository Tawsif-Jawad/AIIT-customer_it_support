/**
 * A new Windows, macOS, or Linux computer must enroll for the person who uses it,
 * and only that person should see its status.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createApiServer } from '../apps/api/src/app.ts';
import { DeviceAgentClient, type AgentTransport } from '../apps/worker/src/device-agent.ts';

const platforms = ['windows', 'macos', 'linux'] as const;

function transport(app: Awaited<ReturnType<typeof createApiServer>>): AgentTransport {
  return {
    async request(method, endpointPath, body, headers) {
      const res = await app.inject({ method, url: endpointPath, body, headers });
      return { status: res.status, data: res.data };
    },
  };
}

test('each operating system enrolls for its user and stays hidden from everyone else', async () => {
  const app = createApiServer(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-devices-')), 'db.json'));
  const it = (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email: 'it@example.test' } })).data.token as string;
  const employee = (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email: 'employee@example.test' } })).data.token as string;
  const other = (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email: 'second-employee@example.test' } })).data.token as string;
  const customer = (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email: 'customer@example.test' } })).data.token as string;
  const denied = await app.inject({
    method: 'POST', url: '/api/terminal/devices/enrollment-tokens', token: employee,
    body: { expectedHostname: 'employee-laptop', platform: 'linux' },
  });
  assert.equal(denied.status, 403);

  for (const platform of platforms) {
    const issued = await app.inject({
      method: 'POST', url: '/api/terminal/devices/enrollment-tokens', token: it,
      body: { expectedHostname: `desk-${platform}-01`, platform, assignedUserId: 'user-emp-tawsif' },
    });
    assert.equal(issued.status, 201, JSON.stringify(issued.data));
    assert.equal(issued.data.tokenRecord.sbuId, 'sbu-tech-001');
    assert.equal(issued.data.launch.shell, platform === 'windows' ? 'powershell' : 'posix');
    assert.match(issued.data.launch.command, new RegExp(`desk-${platform}-01`));

    const wrongPlatform = await app.inject({
      method: 'POST', url: '/api/terminal/devices/enroll',
      body: {
        enrollmentToken: issued.data.enrollmentToken, hostname: `desk-${platform}-01`,
        platform: platform === 'linux' ? 'windows' : 'linux', osVersion: 'test', arch: 'x64', agentVersion: '1.2.0', capabilities: {},
      },
    });
    assert.equal(wrongPlatform.status, 400);

    const wrongName = await app.inject({
      method: 'POST', url: '/api/terminal/devices/enroll',
      body: {
        enrollmentToken: issued.data.enrollmentToken, hostname: 'some-other-pc',
        platform, osVersion: 'test', arch: 'x64', agentVersion: '1.2.0', capabilities: {},
      },
    });
    assert.equal(wrongName.status, 400);

    await DeviceAgentClient.enroll({
      apiBaseUrl: 'http://127.0.0.1:4000',
      enrollmentToken: issued.data.enrollmentToken,
      hostname: `Desk-${platform}-01`,
      platform,
      transport: transport(app),
    });
  }

  const mine = await app.inject({ method: 'GET', url: '/api/device-health', token: employee });
  const hostnames = mine.data.items.map((item: { hostname: string; platform: string }) => `${item.platform}:${item.hostname}`);
  assert.deepEqual(hostnames.sort(), ['linux:Desk-linux-01', 'macos:Desk-macos-01', 'windows:Desk-windows-01']);

  const theirs = await app.inject({ method: 'GET', url: '/api/device-health', token: other });
  assert.equal(theirs.data.items.length, 0);

  const customerDevice = await app.inject({
    method: 'POST', url: '/api/terminal/devices/enrollment-tokens', token: it,
    body: { expectedHostname: 'customer-mac-01', platform: 'macos', assignedUserId: 'user-cust-rahim' },
  });
  assert.equal(customerDevice.data.tokenRecord.sbuId, 'sbu-fin-002');
  await DeviceAgentClient.enroll({
    apiBaseUrl: 'http://127.0.0.1:4000',
    enrollmentToken: customerDevice.data.enrollmentToken,
    hostname: 'customer-mac-01',
    platform: 'macos',
    transport: transport(app),
  });
  const customerHealth = await app.inject({ method: 'GET', url: '/api/device-health', token: customer });
  assert.equal(customerHealth.data.items.length, 1);
  assert.equal(customerHealth.data.items[0].hostname, 'customer-mac-01');

  const again = await app.inject({
    method: 'POST', url: '/api/terminal/devices/enrollment-tokens', token: it,
    body: { expectedHostname: 'desk-linux-01', platform: 'linux', assignedUserId: 'user-emp-tawsif' },
  });
  assert.equal(again.status, 400);
});
