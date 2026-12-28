/** Real device name: what the agent collects, what the API keeps, and how Ask AIIT shows it. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanDeviceIdentity } from '../packages/shared/src/device-identity.ts';
import { collectHostIdentity, joinHardwareModel, type HostIdentityDeps } from '../apps/worker/src/host-identity.ts';
import { detectHostCapabilities, detectHostPlatform } from '../apps/worker/src/device-agent.ts';
import { composeDeviceStatusAnswer, type DeviceStatusView } from '../apps/api/src/device-status-intent.ts';
import { createApiServer } from '../apps/api/src/app.ts';

const fail = () => { throw new Error('unavailable'); };
const deps = (over: Partial<HostIdentityDeps>): HostIdentityDeps => ({ hostname: () => 'DESKTOP-AB12', run: fail, readFile: fail, ...over });

test('Windows identity joins maker and model once, skips firmware placeholders and shortens the OS name', () => {
  const windows = (row: unknown) => collectHostIdentity('windows', deps({ run: () => `﻿${JSON.stringify(row)}\r\n` }));
  assert.deepEqual(windows({ manufacturer: 'HP', model: 'HP EliteBook 840 G8', os: 'Microsoft Windows 11 Pro ' }),
    { machineName: 'DESKTOP-AB12', hardwareModel: 'HP EliteBook 840 G8', osName: 'Windows 11 Pro' });
  assert.equal(joinHardwareModel('Dell Inc.', 'Latitude 5420'), 'Dell Inc. Latitude 5420');
  assert.equal(joinHardwareModel('HP Inc.', 'HP ProBook 450'), 'HP ProBook 450');
  assert.equal(joinHardwareModel('HP', 'HPE ProLiant'), 'HP HPE ProLiant', 'only a whole-word match counts as a repeat');
  assert.equal(joinHardwareModel('ASUS', 'System Product Name'), 'ASUS');
  assert.equal(joinHardwareModel('To be filled by O.E.M.', 'To Be Filled By O.E.M.'), undefined);
  assert.equal(joinHardwareModel('System manufacturer', 'Default string'), undefined);
  assert.equal(joinHardwareModel(null, 42), undefined);
});

test('macOS identity uses the friendly model and falls back to hw.model', () => {
  const run = (profiler: () => string) => (bin: string, args: string[]) => bin.endsWith('system_profiler') ? profiler()
    : bin.endsWith('sysctl') ? 'Mac15,3\n' : args[0] === '-productName' ? 'macOS\n' : '26.5.2\n';
  const profile = JSON.stringify({ SPHardwareDataType: [{ machine_name: 'MacBook Pro', machine_model: 'Mac15,3', serial_number: 'SECRET123' }] });
  const full = collectHostIdentity('macos', deps({ hostname: () => 'mac.local', run: run(() => profile) }));
  assert.deepEqual(full, { machineName: 'mac.local', hardwareModel: 'MacBook Pro Mac15,3', osName: 'macOS 26.5.2' });
  assert.equal(collectHostIdentity('macos', deps({ run: run(fail) })).hardwareModel, 'Mac15,3');
});

test('Linux identity reads DMI and os-release', () => {
  const files: Record<string, string> = { '/sys/class/dmi/id/sys_vendor': 'LENOVO\n', '/sys/class/dmi/id/product_name': '20XW\n',
    '/etc/os-release': 'NAME="Ubuntu"\nPRETTY_NAME="Ubuntu 24.04.1 LTS"\n' };
  assert.deepEqual(collectHostIdentity('linux', deps({ readFile: file => files[file] ?? fail() })),
    { machineName: 'DESKTOP-AB12', hardwareModel: 'LENOVO 20XW', osName: 'Ubuntu 24.04.1 LTS' });
});

test('identity collection never throws, and text is cleaned and capped', () => {
  for (const platform of ['windows', 'macos', 'linux'] as const) {
    assert.deepEqual(collectHostIdentity(platform, deps({})), { machineName: 'DESKTOP-AB12' });
    assert.deepEqual(collectHostIdentity(platform, deps({ hostname: fail, run: () => 'null', readFile: () => '' })),
      platform === 'macos' ? { hardwareModel: 'null', osName: 'null null' } : {});
  }
  assert.deepEqual(cleanDeviceIdentity({ machineName: ' A\u0000\n B‮ ', hardwareModel: 'x'.repeat(500), osName: 7, other: 'dropped' }),
    { machineName: 'A B', hardwareModel: 'x'.repeat(96) });
  assert.deepEqual(cleanDeviceIdentity(null), {});
  const real = detectHostCapabilities(detectHostPlatform());
  assert.ok(real.machineName);
  assert.equal(real.agentVersion, '1.2.0');
});

test('the API stores the fields from enrollment and heartbeat, and shows them in Device Health and Ask AIIT', async () => {
  const app = createApiServer(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-identity-')), 'db.json'));
  const login = async (email: string) => (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email } })).data.token as string;
  const it = await login('it@example.test');
  const employee = await login('employee@example.test');
  const issued = await app.inject({ method: 'POST', url: '/api/terminal/devices/enrollment-tokens', token: it,
    body: { expectedHostname: 'desk-01', platform: 'windows', assignedUserId: 'user-emp-tawsif' } });
  // An older agent enrolls without the new fields.
  const enrolled = await app.inject({ method: 'POST', url: '/api/terminal/devices/enroll', body: { enrollmentToken: issued.data.enrollmentToken,
    hostname: 'desk-01', displayName: 'Windows_Tawsif', platform: 'windows', osVersion: 'test', arch: 'x64', agentVersion: '1.2.0', capabilities: {} } });
  assert.equal(enrolled.status, 201, JSON.stringify(enrolled.data));
  const beat = async (capabilities: object) => assert.equal((await app.inject({ method: 'POST', url: '/api/terminal/agent/heartbeat', body: { capabilities },
    headers: { 'x-agent-device-id': enrolled.data.device.id, 'x-agent-credential-id': enrolled.data.credentialId, 'x-agent-secret': enrolled.data.credentialSecret } })).status, 200);
  const health = async () => (await app.inject({ method: 'GET', url: '/api/device-health', token: employee })).data.items[0];
  const ask = async () => (await app.inject({ method: 'POST', url: '/api/ai/ask', token: employee, body: { message: 'Check my device status' } })).data;

  assert.equal('hardwareModel' in await health(), false);
  assert.match((await ask()).answer, /^Windows_Tawsif: /);
  await beat({ machineName: 'DESKTOP-AB12', hardwareModel: ' HP  EliteBook\n840 G8 ', osName: 'Windows 11 Pro' });
  await beat({ shells: [] }); // absent fields keep the last known value
  const item = await health();
  assert.deepEqual([item.machineName, item.hardwareModel, item.osName], ['DESKTOP-AB12', 'HP EliteBook 840 G8', 'Windows 11 Pro']);
  const reply = await ask();
  assert.match(reply.answer, /^Windows_Tawsif — HP EliteBook 840 G8 \(Windows 11 Pro · DESKTOP-AB12\): /);
  assert.equal(reply.deviceStatus[0].hardwareModel, 'HP EliteBook 840 G8');
});

test('device status header shows the real device name and falls back for older agents', () => {
  const now = Date.parse('2026-12-09T06:00:26.000Z');
  const first = (over: Partial<DeviceStatusView>, focus: 'all' | 'memory' = 'all') => composeDeviceStatusAnswer('Please check my device status', [{
    displayName: 'Windows_Tawsif', status: 'HEALTHY', healthPosture: 'HEALTHY', connectivity: 'ONLINE', lastObservedAt: '2026-12-09T06:00:00.000Z',
    metrics: {} as DeviceStatusView['metrics'], openIncidents: [], ...over }], focus, now).answer.split('\n')[0];
  const identity = { machineName: 'DESKTOP-AB12', hardwareModel: 'HP EliteBook 840 G8', osName: 'Windows 11 Pro' };
  const tail = ': healthy. Last report: 26 s ago.';
  assert.equal(first(identity), `Windows_Tawsif — HP EliteBook 840 G8 (Windows 11 Pro · DESKTOP-AB12)${tail}`);
  assert.equal(first({ ...identity, metrics: undefined }), `Windows_Tawsif — HP EliteBook 840 G8 (Windows 11 Pro · DESKTOP-AB12)${tail}`);
  assert.equal(first(identity, 'memory'), 'Windows_Tawsif — HP EliteBook 840 G8 (Windows 11 Pro · DESKTOP-AB12):');
  assert.equal(first({ ...identity, displayName: 'desktop-ab12' }), `desktop-ab12 — HP EliteBook 840 G8 (Windows 11 Pro)${tail}`);
  assert.equal(first({ ...identity, displayName: 'DESKTOP-AB12 (windows)' }), `DESKTOP-AB12 (windows) — HP EliteBook 840 G8 (Windows 11 Pro)${tail}`);
  assert.equal(first({ machineName: 'DESKTOP-AB12' }), `Windows_Tawsif (DESKTOP-AB12)${tail}`);
  assert.equal(first({ osName: 'Windows 11 Pro' }), `Windows_Tawsif (Windows 11 Pro)${tail}`);
  assert.equal(first({}), `Windows_Tawsif${tail}`);
  assert.equal(first({}, 'memory'), 'Windows_Tawsif:');
});
