/**
 * Diagnostics are about the computer the portal was opened on: a device launch pins the session to that computer (and replaces
 * an older pinned session), and a plain browser visit uses only an online device on the browser's operating system, never an
 * offline record from days ago.
 */
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApiServer } from '../apps/api/src/app.ts';
import { clientPlatformHint, launchNeededAnswer, NO_DIAGNOSTIC_DEVICE, resolveDiagnosticDevice } from '../apps/api/src/diagnostic-device.ts';
import { focusOnActiveDevice } from '../apps/api/src/device-status-intent.ts';
import { signDevicePin, verifyDevicePin } from '../apps/api/src/device-pin.ts';
import type { AgentCredentials } from '../apps/worker/src/device-agent.ts';
import { signAgentTelemetryEnvelope } from '../packages/shared/src/agent-envelope.ts';
import { PORTAL_LAUNCH_PATH, signPortalLaunchRequest } from '../packages/shared/src/portal-launch.ts';
import type { AgentTelemetryReport, ManagedDevice } from '../packages/shared/src/index.ts';

type Result = { status: number; headers: Record<string, string>; data: any };
type App = { inject(o: { method: string; url: string; token?: string; body?: unknown; headers?: Record<string, string> }): Promise<Result> };

process.env.AIIT_PROACTIVE_MONITORING = '1';
const DAY = 86_400_000;

test('a platform hint is one of the three agent platforms, else nothing', () => {
  for (const value of ['windows', 'macos', 'linux']) assert.equal(clientPlatformHint(value), value);
  assert.equal(clientPlatformHint(['macos', 'windows']), 'macos');
  for (const value of [undefined, '', 'Windows', 'ios', 'android', 'mac', 7, null]) assert.equal(clientPlatformHint(value), null, String(value));
});

test('device resolution: the pinned computer, else the one online computer on this OS whoever owns it, else ask for the app here', () => {
  const user = { id: 'u1', sbuId: 's1' };
  const now = Date.now();
  const device = (id: string, platform: ManagedDevice['platform'], ageMs: number, extra: Partial<ManagedDevice> = {}) =>
    ({ id, platform, assignedUserId: 'u1', sbuId: 's1', status: 'ONLINE', lastHeartbeatAt: new Date(now - ageMs).toISOString(), ...extra }) as ManagedDevice;
  const online = (item: ManagedDevice) => now - Date.parse(item.lastHeartbeatAt!) < 120_000;
  const devices = [
    device('mac-old', 'macos', 5 * DAY),
    device('pc-someone-else', 'windows', 0, { assignedUserId: 'u2', sbuId: 's2' }),
    device('pc-offline', 'windows', DAY),
    device('pc-revoked', 'windows', 0, { status: 'REVOKED' }),
  ];

  // A pinned computer always wins, also over the browser's own operating system and whoever it belongs to.
  assert.deepEqual(resolveDiagnosticDevice(devices, user, 'pc-someone-else', 'macos', online), { deviceId: 'pc-someone-else', pinned: true, launchNeeded: null });
  // Exactly one online Windows computer: that one, even though it is assigned to someone else in another business unit.
  assert.deepEqual(resolveDiagnosticDevice(devices, user, null, 'windows', online), { deviceId: 'pc-someone-else', pinned: false, launchNeeded: null });
  assert.deepEqual(resolveDiagnosticDevice(devices, { id: 'u9', sbuId: 's9' }, null, 'windows', online).deviceId, 'pc-someone-else');
  // Several online Windows computers: which one is this? Ask for AIIT to be opened on it.
  const several = resolveDiagnosticDevice([...devices, device('pc-office', 'windows', 10_000)], user, null, 'windows', online);
  assert.deepEqual(several, { deviceId: NO_DIAGNOSTIC_DEVICE, pinned: false, launchNeeded: 'windows', ambiguous: true });
  // Only an offline Mac: nothing is diagnosed, and the person is asked to open AIIT on this Mac.
  const mac = resolveDiagnosticDevice(devices, user, null, 'macos', online);
  assert.deepEqual(mac, { deviceId: NO_DIAGNOSTIC_DEVICE, pinned: false, launchNeeded: 'macos' });
  assert.deepEqual(focusOnActiveDevice(devices, mac.deviceId), []);
  assert.equal(resolveDiagnosticDevice(devices, user, null, 'linux', online).launchNeeded, 'linux');
  // No hint (older page, phone): the person's own devices, as before.
  assert.deepEqual(resolveDiagnosticDevice(devices, user, null, null, online), { deviceId: null, pinned: false, launchNeeded: null });
});

test('the device pin is signed, expires, and names only a device', () => {
  const now = Date.now();
  const pin = signDevicePin('device-1', now);
  assert.equal(verifyDevicePin(pin, now), 'device-1');
  assert.equal(verifyDevicePin(pin.replace('device-1', 'device-2'), now), null, 'another device id');
  assert.equal(verifyDevicePin(pin.slice(0, -2) + (pin.endsWith('AA') ? 'BB' : 'AA'), now), null, 'altered signature');
  assert.equal(verifyDevicePin(pin, now + 91 * DAY), null, 'expired');
  for (const value of [null, '', 'v1.device-1', 'v2.device-1.1.x', 'x'.repeat(400)]) assert.equal(verifyDevicePin(value, now), null, String(value));
  assert.throws(() => signDevicePin('bad.id'));
});

test('the launch prompt names the computer and the way to open AIIT on it', () => {
  assert.match(launchNeededAnswer('windows', 'en').answer, /this Windows PC[\s\S]*Start menu/);
  assert.match(launchNeededAnswer('macos', 'en').answer, /this Mac[\s\S]*Dock/);
  assert.match(launchNeededAnswer('macos', 'bn').answer, /ম্যাকে/);
  assert.match(launchNeededAnswer('windows', 'en', true).answer, /Several computers[\s\S]*Start menu/);
  assert.match(launchNeededAnswer('windows', 'bn', true).answer, /একাধিক/);
});

function temporaryApp(t: TestContext): App {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-focus-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return createApiServer(path.join(dir, 'db.json'));
}

async function login(app: App, email: string) {
  const result = await app.inject({ method: 'POST', url: '/api/auth/login', body: { email } });
  assert.equal(result.status, 200, email);
  return { token: result.data.token as string, user: result.data.user as { id: string; sbuId: string } };
}

async function enroll(app: App, hostname: string, owner: { id: string; sbuId: string }, platform: string): Promise<AgentCredentials> {
  const cto = await login(app, 'cto@example.test');
  const issued = await app.inject({ method: 'POST', url: '/api/terminal/devices/enrollment-tokens', token: cto.token,
    body: { expectedHostname: hostname, platform, assignedUserId: owner.id, sbuId: owner.sbuId } });
  const enrolled = await app.inject({ method: 'POST', url: '/api/terminal/devices/enroll',
    body: { enrollmentToken: issued.data.enrollmentToken, hostname, displayName: hostname, platform, capabilities: { telemetryProtocolVersion: '1.0' } } });
  assert.equal(enrolled.status, 201, JSON.stringify(enrolled.data));
  return { apiBaseUrl: 'http://127.0.0.1:4000', deviceId: enrolled.data.device.id, hostname, platform: enrolled.data.device.platform,
    credentialId: enrolled.data.credentialId, credentialSecret: enrolled.data.credentialSecret, jobVerificationKeyHex: enrolled.data.jobVerificationKeyHex };
}

const agentHeaders = (device: AgentCredentials) => ({ 'x-agent-device-id': device.deviceId, 'x-agent-credential-id': device.credentialId, 'x-agent-secret': device.credentialSecret });
const keyOf = (device: AgentCredentials) => Buffer.from(device.jobVerificationKeyHex, 'hex');

async function report(app: App, device: AgentCredentials, memoryPercent: number) {
  const total = 16 * 2 ** 30;
  const body = { schemaVersion: '1.0', sequenceNumber: 1, sampledAt: new Date().toISOString(), buffered: false, platform: device.platform, agentVersion: '1.0.0',
    signals: { memory: { totalBytes: total, availableBytes: total * (1 - memoryPercent / 100), usedPercent: memoryPercent, swapTotalBytes: 0, swapUsedBytes: 0, swapUsedPercent: 0 } } } as AgentTelemetryReport;
  const result = await app.inject({ method: 'POST', url: '/api/terminal/agent/telemetry', headers: agentHeaders(device),
    body: { envelopes: [signAgentTelemetryEnvelope({ deviceId: device.deviceId, report: body }, keyOf(device))] } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
}

/** A session opened by the AIIT app on `device`, replacing `previous` when the browser already had one. */
async function launch(app: App, device: AgentCredentials, previous?: string) {
  const issued = await app.inject({ method: 'POST', url: PORTAL_LAUNCH_PATH, headers: agentHeaders(device),
    body: signPortalLaunchRequest({ deviceId: device.deviceId, portalOrigin: 'https://aiit.office.example' }, keyOf(device)) });
  assert.equal(issued.status, 200, JSON.stringify(issued.data));
  const token = new URL(issued.data.launchUrl).searchParams.get('deviceLaunch');
  const opened = await app.inject({ method: 'POST', url: '/api/auth/device-launch', body: { token }, token: previous });
  assert.equal(opened.status, 200, JSON.stringify(opened.data));
  assert.equal(opened.data.activeDeviceId, device.deviceId);
  return decodeURIComponent(/^itsupport_session=([^;]+)/.exec(opened.headers['set-cookie']!)![1]!);
}

test('a browser on a Windows PC diagnoses that PC, never the Mac that went offline days ago', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() - 5 * DAY });
  const app = temporaryApp(t);
  let employee = await login(app, 'employee@example.test');
  const mac = await enroll(app, 'Old-Mac', employee.user, 'macos');
  await report(app, mac, 91);

  t.mock.timers.tick(5 * DAY);
  employee = await login(app, 'employee@example.test');
  const pc = await enroll(app, 'Office-PC', employee.user, 'windows');
  await report(app, pc, 42);

  const ask = async (platform: string | null, message = 'What is memory usage now?', token = employee.token) =>
    (await app.inject({ method: 'POST', url: '/api/ai/ask', token, body: { message }, headers: platform ? { 'x-aiit-client-platform': platform } : {} })).data;

  const windows = await ask('windows');
  assert.match(windows.answer, /Office-PC[\s\S]*42%/);
  assert.doesNotMatch(windows.answer, /Old-Mac|91%/);
  assert.deepEqual(windows.deviceStatus.map((item: { displayName: string }) => item.displayName), ['Office-PC']);

  for (const message of ['What is memory usage now?', 'Check my device status', 'My computer is slow, why?']) {
    const macReply = await ask('macos', message);
    assert.equal(macReply.intent, 'DEVICE_LAUNCH_NEEDED', message);
    assert.equal(macReply.launchNeeded, 'macos');
    assert.match(macReply.answer, /this Mac[\s\S]*Dock/);
    assert.doesNotMatch(JSON.stringify(macReply), /Old-Mac|91%/);
  }
  // A question that is not about the computer is answered as usual.
  assert.notEqual((await ask('macos', 'How do I request a new laptop bag?')).intent, 'DEVICE_LAUNCH_NEEDED');
  // An older page without the hint keeps the earlier behaviour.
  assert.equal((await ask(null, 'Check my device status')).deviceStatus.length, 2);

  const health = async (platform: string, token = employee.token) =>
    (await app.inject({ method: 'GET', url: '/api/device-health', token, headers: { 'x-aiit-client-platform': platform } })).data;
  assert.deepEqual([(await health('windows')).activeDeviceId, (await health('windows')).launchNeeded], [pc.deviceId, null]);
  assert.deepEqual([(await health('macos')).activeDeviceId, (await health('macos')).launchNeeded], [null, 'macos']);

  // Opened by the AIIT app on the Mac: that Mac, whatever the browser says, and the earlier PC session is replaced.
  const pcSession = await launch(app, pc);
  assert.match((await ask('macos', 'What is memory usage now?', pcSession)).answer, /Office-PC/);
  const macSession = await launch(app, mac, pcSession);
  assert.equal((await app.inject({ method: 'GET', url: '/api/auth/me', token: pcSession })).status, 401, 'the stale session is gone');
  const pinned = await ask('windows', 'Check my device status', macSession);
  assert.deepEqual(pinned.deviceStatus.map((item: { displayName: string }) => item.displayName), ['Old-Mac']);
  assert.equal((await health('windows', macSession)).activeDeviceId, mac.deviceId);
  // And back on the PC: the session moves to the PC again.
  const again = await launch(app, pc, macSession);
  assert.equal((await app.inject({ method: 'GET', url: '/api/auth/me', token: macSession })).status, 401);
  assert.deepEqual((await ask(null, 'Check my device status', again)).deviceStatus.map((item: { displayName: string }) => item.displayName), ['Office-PC']);
});

test('accounts decide roles only: a pinned computer is diagnosed for whoever is signed in, across sign-out and account switches', async t => {
  const app = temporaryApp(t);
  const cto = await login(app, 'cto@example.test');
  const pc = await enroll(app, 'Windows_Tawsif', cto.user, 'windows');
  await report(app, pc, 37);
  // Someone in another business unit, with no computer of their own.
  const hamim = await login(app, 'second-employee@example.test');
  const ask = async (token: string, headers: Record<string, string> = {}, message = 'Please check my device status') =>
    (await app.inject({ method: 'POST', url: '/api/ai/ask', token, body: { message }, headers })).data;
  assert.match((await ask(hamim.token)).answer, /No device is enrolled/, 'no pin and no hint: own devices only, as before');
  // A plain browser on Windows: the one online Windows computer, whoever it is assigned to.
  assert.deepEqual((await ask(hamim.token, { 'x-aiit-client-platform': 'windows' })).deviceStatus.map((item: { displayName: string }) => item.displayName), ['Windows_Tawsif']);

  // The AIIT app on that computer opens the portal while Hamim is signed in: Hamim stays signed in, pinned to it.
  const issued = await app.inject({ method: 'POST', url: PORTAL_LAUNCH_PATH, headers: agentHeaders(pc),
    body: signPortalLaunchRequest({ deviceId: pc.deviceId, portalOrigin: 'https://aiit.office.example' }, keyOf(pc)) });
  assert.equal(issued.status, 200, JSON.stringify(issued.data));
  const opened = await app.inject({ method: 'POST', url: '/api/auth/device-launch', token: hamim.token,
    body: { token: new URL(issued.data.launchUrl).searchParams.get('deviceLaunch') } });
  assert.equal(opened.status, 200, JSON.stringify(opened.data));
  assert.deepEqual([opened.data.user.id, opened.data.user.roleName, opened.data.keptSignedInUser, opened.data.activeDeviceId],
    [hamim.user.id, 'EMPLOYEE', true, pc.deviceId]);
  const cookies = ([] as string[]).concat(opened.headers['set-cookie'] as unknown as string[]);
  const session = decodeURIComponent(/itsupport_session=([^;]+)/.exec(cookies.join('\n'))![1]!);
  const pin = /aiit_device_pin=([^;]+)/.exec(cookies.join('\n'))![1]!;

  // Ask AIIT and Device Health read that computer's live telemetry, whatever the browser says about its OS.
  const status = await ask(session, { 'x-aiit-client-platform': 'macos' });
  assert.equal(status.intent, 'DEVICE_STATUS');
  assert.deepEqual(status.deviceStatus.map((item: { displayName: string }) => item.displayName), ['Windows_Tawsif']);
  assert.match((await ask(session, {}, 'What is memory usage now?')).answer, /Windows_Tawsif[\s\S]*37%/);
  assert.doesNotMatch(status.answer, /No device is enrolled/);
  const health = (await app.inject({ method: 'GET', url: '/api/device-health', token: session })).data;
  assert.equal(health.activeDeviceId, pc.deviceId);
  assert.deepEqual(health.items.map((item: { hostname: string }) => item.hostname), ['Windows_Tawsif']);
  // The role is still Hamim's own.
  assert.equal((await app.inject({ method: 'GET', url: '/api/admin/users', token: session })).status, 403);

  // Sign out and in as another account on the same browser: still that computer.
  assert.equal((await app.inject({ method: 'POST', url: '/api/auth/logout', token: session })).status, 200);
  const next = await app.inject({ method: 'POST', url: '/api/auth/login', body: { email: 'employee@example.test' }, headers: { cookie: `aiit_device_pin=${pin}` } });
  assert.equal(next.data.activeDeviceId, pc.deviceId);
  assert.deepEqual((await ask(next.data.token)).deviceStatus.map((item: { displayName: string }) => item.displayName), ['Windows_Tawsif']);
  // The pin cookie alone pins too (a session without activeDeviceId), and an altered one is ignored.
  const plain = (await login(app, 'second-employee@example.test')).token;
  assert.deepEqual((await ask(plain, { cookie: `aiit_device_pin=${pin}` })).deviceStatus.map((item: { displayName: string }) => item.displayName), ['Windows_Tawsif']);
  assert.match((await ask(plain, { cookie: `aiit_device_pin=${pin}x` })).answer, /No device is enrolled/);
  assert.equal((await app.inject({ method: 'GET', url: '/api/auth/me', token: hamim.token })).status, 401, 'the launch replaced the earlier session of the same person');

  // A revoked computer is never diagnosed again, pin or not.
  assert.equal((await app.inject({ method: 'POST', url: `/api/terminal/devices/${pc.deviceId}/revoke`, token: cto.token, body: { reason: 'Lost' } })).status, 200);
  assert.match((await ask(plain, { cookie: `aiit_device_pin=${pin}` })).answer, /No device is enrolled/);
});
