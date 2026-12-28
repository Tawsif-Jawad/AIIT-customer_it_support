/**
 * A new Windows, macOS, or Linux computer must enroll for the person who uses it,
 * and only that person should see its status.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createApiServer } from '../apps/api/src/app.ts';
import { DeviceAgentClient, HttpLoopbackAgentTransport, type AgentTransport } from '../apps/worker/src/device-agent.ts';
import { decodeSetupCode } from '../packages/shared/src/device-onboarding.ts';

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

test('a new token comes with a Setup Code that is returned once and stored nowhere', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-setup-'));
  const before = process.env.AIIT_LAN_TLS_DIR;
  process.env.AIIT_LAN_TLS_DIR = path.join(dir, 'no-lan-share'); // a share running on this computer must not change the result
  const logged: string[] = [];
  const write = process.stdout.write, writeError = process.stderr.write;
  try {
    const app = createApiServer(path.join(dir, 'db.json'));
    const it = (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email: 'it@example.test' } })).data.token as string;
    process.stdout.write = process.stderr.write = ((chunk: unknown) => { logged.push(String(chunk)); return true; }) as typeof write;
    const issued = await app.inject({
      method: 'POST', url: '/api/terminal/devices/enrollment-tokens', token: it,
      body: { expectedHostname: 'DESKTOP-42', platform: 'windows' },
    });
    process.stdout.write = write; process.stderr.write = writeError;
    assert.equal(issued.status, 201, JSON.stringify(issued.data));
    const setup = decodeSetupCode(issued.data.setup.code);
    assert.equal(setup.token, issued.data.enrollmentToken);
    assert.equal(setup.hostname, 'DESKTOP-42');
    const saved = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
      .map(entry => fs.readFileSync(path.join(entry.parentPath, entry.name), 'utf8')).join('\n');
    assert.ok(saved.includes('DESKTOP-42'), 'the token record is saved');
    for (const text of [saved, logged.join('\n')]) assert.ok(!text.includes('AIIT-CONNECT') && !text.includes(setup.token));
  } finally {
    process.stdout.write = write; process.stderr.write = writeError;
    if (before === undefined) delete process.env.AIIT_LAN_TLS_DIR; else process.env.AIIT_LAN_TLS_DIR = before;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('IT assigns or changes who a connected computer belongs to without revoking it', async () => {
  const app = createApiServer(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-owner-')), 'db.json'));
  const login = async (email: string) => (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email } })).data.token as string;
  const it = await login('it@example.test');
  const cto = await login('cto@example.test');
  const employee = await login('employee@example.test');

  const devices: Record<string, string> = {};
  for (const platform of ['windows', 'macos'] as const) {
    // Unassigned: the computer lands in IT's own SBU (sbu-corp-003) with no owner.
    const issued = await app.inject({
      method: 'POST', url: '/api/terminal/devices/enrollment-tokens', token: it,
      body: { expectedHostname: `shared-${platform}-01`, platform },
    });
    assert.equal(issued.status, 201, JSON.stringify(issued.data));
    const agent = await DeviceAgentClient.enroll({
      apiBaseUrl: 'http://127.0.0.1:4000', enrollmentToken: issued.data.enrollmentToken,
      hostname: `shared-${platform}-01`, platform, transport: transport(app),
    });
    devices[platform] = agent.getIdentity().deviceId;
  }

  const candidates = await app.inject({ method: 'GET', url: '/api/terminal/devices/owner-candidates', token: it });
  assert.equal(candidates.status, 200);
  const roles = new Set(candidates.data.items.map((person: { roleName: string }) => person.roleName));
  assert.deepEqual([...roles].sort(), ['CTO', 'EMPLOYEE', 'IT_ADMIN']);
  assert.ok(!candidates.data.items.some((person: { id: string }) => person.id === 'user-cust-rahim'));

  const owner = (token: string, deviceId: string, userId: string) =>
    app.inject({ method: 'PATCH', url: `/api/terminal/devices/${encodeURIComponent(deviceId)}/owner`, token, body: { userId } });

  assert.equal((await owner(employee, devices.windows, 'user-emp-tawsif')).status, 403);

  for (const [platform, deviceId] of Object.entries(devices)) {
    const first = await owner(it, deviceId, 'user-cto-farhana');
    assert.equal(first.status, 200, `${platform}: ${JSON.stringify(first.data)}`);
    assert.equal(first.data.device.assignedUserId, 'user-cto-farhana');
    assert.equal(first.data.device.assignedUserEmail, 'cto@example.test');
    assert.equal(first.data.device.credentialHash, undefined);
    const changed = await owner(cto, deviceId, 'user-it-kamal');
    assert.equal(changed.status, 200);
    assert.notEqual(changed.data.device.status, 'REVOKED');
  }

  // Someone in another SBU, a customer, or an unknown id cannot own a sbu-corp-003 computer.
  for (const userId of ['user-emp-tawsif', 'user-cust-rahim', 'user-missing', '']) {
    assert.equal((await owner(it, devices.windows, userId)).status, 400, userId);
  }
  const list = await app.inject({ method: 'GET', url: '/api/terminal/devices', token: it });
  const windows = list.data.items.find((item: { id: string }) => item.id === devices.windows);
  assert.equal(windows.assignedUserId, 'user-it-kamal');
  assert.equal(windows.status === 'REVOKED', false);

  const audit = await app.inject({ method: 'GET', url: '/api/audit-logs', token: it });
  const changes = audit.data.items.filter((row: { action: string; resourceId: string }) => row.action === 'DEVICE_OWNER_CHANGED' && row.resourceId === devices.windows);
  assert.equal(changes.length, 2);
  assert.ok(changes.some((row: { details: { fromUserId: string | null; toUserId: string } }) => row.details.fromUserId === null && row.details.toUserId === 'user-cto-farhana'));

  await app.inject({ method: 'POST', url: `/api/terminal/devices/${devices.macos}/revoke`, token: it, body: { reason: 'test' } });
  assert.equal((await owner(it, devices.macos, 'user-cto-farhana')).status, 400);
});

test('replaceExisting revokes the earlier enrollment of a hostname; without it the duplicate is refused', async () => {
  const app = createApiServer(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-replace-')), 'db.json'));
  const it = (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email: 'it@example.test' } })).data.token as string;
  const employee = (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email: 'employee@example.test' } })).data.token as string;

  for (const platform of ['windows', 'macos'] as const) {
    const hostname = `reinstall-${platform}-01`;
    const issue = (body: Record<string, unknown>, token = it) => app.inject({
      method: 'POST', url: '/api/terminal/devices/enrollment-tokens', token,
      body: { expectedHostname: hostname, platform, assignedUserId: 'user-emp-tawsif', ...body },
    });
    const first = await issue({});
    const old = await DeviceAgentClient.enroll({
      apiBaseUrl: 'http://127.0.0.1:4000', enrollmentToken: first.data.enrollmentToken, hostname, platform, transport: transport(app),
    });
    const oldId = old.getIdentity().deviceId;

    const duplicate = await issue({});
    assert.equal(duplicate.status, 400);
    assert.match(JSON.stringify(duplicate.data), /active enrollment already exists/);
    assert.equal((await issue({ replaceExisting: true }, employee)).status, 403);
    // A refused request revokes nothing.
    assert.equal((await issue({ replaceExisting: true, assignedUserId: 'user-missing' })).status, 400);
    let list = await app.inject({ method: 'GET', url: '/api/terminal/devices', token: it });
    assert.notEqual(list.data.items.find((item: { id: string }) => item.id === oldId).status, 'REVOKED');

    const replaced = await issue({ replaceExisting: true });
    assert.equal(replaced.status, 201, JSON.stringify(replaced.data));
    assert.deepEqual(replaced.data.replacedDeviceIds, [oldId]);
    list = await app.inject({ method: 'GET', url: '/api/terminal/devices', token: it });
    assert.equal(list.data.items.find((item: { id: string }) => item.id === oldId).status, 'REVOKED');

    const fresh = await DeviceAgentClient.enroll({
      apiBaseUrl: 'http://127.0.0.1:4000', enrollmentToken: replaced.data.enrollmentToken, hostname: hostname.toUpperCase(), platform, transport: transport(app),
    });
    assert.notEqual(fresh.getIdentity().deviceId, oldId);
    const mine = await app.inject({ method: 'GET', url: '/api/device-health', token: employee });
    assert.equal(mine.data.items.filter((item: { hostname: string; status: string }) => item.hostname.toLowerCase() === hostname && item.status !== 'REVOKED').length, 1);

    // Nothing to replace is fine too.
    const nothing = await app.inject({
      method: 'POST', url: '/api/terminal/devices/enrollment-tokens', token: it,
      body: { expectedHostname: `brand-new-${platform}`, platform, replaceExisting: true },
    });
    assert.equal(nothing.status, 201);
    assert.deepEqual(nothing.data.replacedDeviceIds, []);
  }
});

test('the agent tries IPv6 and IPv4 side by side, so a name with both kinds of address still connects', async () => {
  // localhost, like a .local name on Windows, can resolve to ::1 first; this server answers on IPv4 only.
  const server = http.createServer((_req, res) => { res.setHeader('Content-Type', 'application/json'); res.end('{"ok":true}'); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const agent = new HttpLoopbackAgentTransport(`http://localhost:${(server.address() as AddressInfo).port}`);
    assert.deepEqual(await agent.request('GET', '/api/health'), { status: 200, data: { ok: true } });
  } finally { server.close(); }
  assert.match(fs.readFileSync(new URL('../apps/worker/src/device-agent.ts', import.meta.url), 'utf8'), /HAPPY_EYEBALLS[^\n]*autoSelectFamily: true/);
});
