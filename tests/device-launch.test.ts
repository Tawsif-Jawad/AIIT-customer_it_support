/**
 * Opening AIIT from an enrolled computer: signed launch request, one-time link, owner session pinned to that device, and the
 * `agent-cli.ts --launch-url` command. The main scenario runs on the JSON store and on a disposable PostgreSQL cluster.
 */
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApiServer } from '../apps/api/src/app.ts';
import { DeviceLaunchTokens } from '../apps/api/src/device-launch.ts';
import { EnterpriseAuthAdapter, JsonAuthenticationRepository } from '../apps/api/src/enterprise-auth.ts';
import { connectPostgres, createPostgresApiServer } from '../apps/api/src/postgres-runtime.ts';
import { EnterpriseDataStore } from '../apps/api/src/store.ts';
import { deviceLaunchUrl } from '../apps/worker/src/device-launch.ts';
import { saveAgentCredentialsFile, type AgentCredentials } from '../apps/worker/src/device-agent.ts';
import { signAgentTelemetryEnvelope } from '../packages/shared/src/agent-envelope.ts';
import { PORTAL_LAUNCH_PATH, portalOriginOf, signPortalLaunchRequest } from '../packages/shared/src/portal-launch.ts';
import type { AgentTelemetryReport } from '../packages/shared/src/index.ts';
import { importJsonSnapshot } from '../scripts/json-import.ts';
import { disposablePostgres, postgresBinaries, runtimeFixture } from './support/disposable-postgres.ts';

type Result = { status: number; headers: Record<string, string>; data: any };
type App = { inject(o: { method: string; url: string; token?: string; body?: unknown; headers?: Record<string, string> }): Promise<Result> };

const portal = 'https://aiit.office.example';
// Each test file runs in its own process; telemetry intake is off by default under NODE_ENV=test.
process.env.AIIT_PROACTIVE_MONITORING = '1';

function temporaryApp(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-launch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { dir, app: createApiServer(path.join(dir, 'db.json')) };
}

async function login(app: App, email: string) {
  const result = await app.inject({ method: 'POST', url: '/api/auth/login', body: { email } });
  assert.equal(result.status, 200, email);
  return { token: result.data.token as string, user: result.data.user as { id: string; sbuId: string; roleName: string } };
}

async function enroll(app: App, hostname: string, owner: { id: string; sbuId: string }, platform = 'windows'): Promise<AgentCredentials> {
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
const signed = (device: AgentCredentials, options: { issuedAtMs?: number } = {}) => signPortalLaunchRequest({ deviceId: device.deviceId, portalOrigin: portal, ...options }, keyOf(device));
const request = (app: App, device: AgentCredentials, body: unknown = signed(device), headers = agentHeaders(device)) =>
  app.inject({ method: 'POST', url: PORTAL_LAUNCH_PATH, body, headers });
const redeem = (app: App, token: unknown) => app.inject({ method: 'POST', url: '/api/auth/device-launch', body: { token } });
const tokenIn = (result: Result) => new URL(result.data.launchUrl).searchParams.get('deviceLaunch')!;
/** The session exists only in the HttpOnly cookie, never in the response body. */
function sessionOf(result: Result): string {
  assert.equal(result.status, 200, JSON.stringify(result.data));
  const cookie = String(result.headers['Set-Cookie'] ?? result.headers['set-cookie']);
  assert.match(cookie, /^itsupport_session=[^;]+; HttpOnly; Path=\/; SameSite=Strict; Max-Age=\d+/);
  const token = decodeURIComponent(/^itsupport_session=([^;]+)/.exec(cookie)![1]!);
  assert.ok(!JSON.stringify(result.data).includes(token));
  return token;
}

async function report(app: App, device: AgentCredentials, memoryPercent: number, sequenceNumber = 1) {
  const total = 16 * 2 ** 30;
  const body = { schemaVersion: '1.0', sequenceNumber, sampledAt: new Date().toISOString(), buffered: false, platform: device.platform, agentVersion: '1.0.0',
    signals: { memory: { totalBytes: total, availableBytes: total * (1 - memoryPercent / 100), usedPercent: memoryPercent, swapTotalBytes: 0, swapUsedBytes: 0, swapUsedPercent: 0 } } } as AgentTelemetryReport;
  const result = await app.inject({ method: 'POST', url: '/api/terminal/agent/telemetry', headers: agentHeaders(device),
    body: { envelopes: [signAgentTelemetryEnvelope({ deviceId: device.deviceId, report: body }, keyOf(device))] } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
}

async function scenario(app: App) {
  const employee = await login(app, 'employee@example.test');
  const older = await enroll(app, 'Windows_Tawsif', employee.user);
  const current = await enroll(app, 'UCL-Hamim', employee.user);
  await report(app, older, 91);
  await report(app, current, 42);

  // Request: the device credential and the signature must both be right.
  const now = Date.now();
  for (const [name, body, headers] of [
    ['stale', signed(current, { issuedAtMs: now - 10 * 60_000 }), undefined],
    ['future', signed(current, { issuedAtMs: now + 5 * 60_000 }), undefined],
    ['changed after signing', { ...signed(current), portalOrigin: 'https://evil.example' }, undefined],
    ['signed by another device', signPortalLaunchRequest({ deviceId: current.deviceId }, keyOf(older)), undefined],
    ['for another device', signed(older), undefined],
    ['unsigned', {}, undefined],
    ['wrong secret', signed(current), { ...agentHeaders(current), 'x-agent-secret': older.credentialSecret }],
    ['unknown device', signed(current), { ...agentHeaders(current), 'x-agent-device-id': 'device-unknown' }],
  ] as const) assert.equal((await request(app, current, body, headers)).status, 401, name);
  assert.equal((await app.inject({ method: 'POST', url: PORTAL_LAUNCH_PATH, body: signed(current), token: employee.token })).status, 401, 'a user session is not a device');

  const body = signed(current);
  const launch = await request(app, current, body);
  assert.equal(launch.status, 200, JSON.stringify(launch.data));
  assert.match(launch.data.launchUrl, /^https:\/\/aiit\.office\.example\/app\?deviceLaunch=[\w-]{43}$/);
  assert.equal(launch.data.expiresInSec, 30);
  assert.equal((await request(app, current, body)).status, 409, 'the same signed request again');

  // Sign-in: once only, as the owner with the owner's own role.
  const opened = await redeem(app, tokenIn(launch));
  const session = sessionOf(opened);
  assert.deepEqual([opened.data.user.id, opened.data.user.roleName, opened.data.activeDeviceId], [employee.user.id, 'EMPLOYEE', current.deviceId]);
  for (const token of [tokenIn(launch), 'x'.repeat(43), '', null, 7]) {
    const again = await redeem(app, token);
    assert.deepEqual([again.status, again.data.error.code, again.headers['Set-Cookie']], [401, 'DEVICE_LAUNCH_INVALID', undefined]);
  }
  assert.equal((await app.inject({ method: 'GET', url: '/api/auth/me', token: session })).data.user.id, employee.user.id);
  assert.equal((await app.inject({ method: 'GET', url: '/api/admin/users', token: session })).status, 403);

  // Ask AIIT and Device Health are about this computer.
  const ask = async (token: string, message = 'Check my device status') => (await app.inject({ method: 'POST', url: '/api/ai/ask', token, body: { message } })).data;
  const pinned = await ask(session);
  assert.deepEqual(pinned.deviceStatus.map((item: { displayName: string }) => item.displayName), ['UCL-Hamim']);
  assert.doesNotMatch(pinned.answer, /Windows_Tawsif/);
  const memory = await ask(session, 'What is memory usage now?');
  assert.match(memory.answer, /UCL-Hamim[\s\S]*42%/);
  assert.doesNotMatch(memory.answer, /91%/);
  const health = (await app.inject({ method: 'GET', url: '/api/device-health', token: session })).data;
  assert.equal(health.activeDeviceId, current.deviceId);
  assert.deepEqual(health.items.map((item: { hostname: string }) => item.hostname), ['UCL-Hamim', 'Windows_Tawsif']);

  // Another sign-in in the same browser keeps the computer, on the session itself too (both stores).
  const pin = /aiit_device_pin=[^;]+/.exec(String(opened.headers['Set-Cookie'] ?? opened.headers['set-cookie']))![0];
  const again = await app.inject({ method: 'POST', url: '/api/auth/login', body: { email: 'employee@example.test' }, headers: { cookie: pin } });
  assert.equal(again.data.activeDeviceId, current.deviceId);
  assert.equal((await app.inject({ method: 'GET', url: '/api/device-health', token: again.data.token })).data.activeDeviceId, current.deviceId);

  // A normal sign-in is unchanged, and the other computer opens as itself.
  assert.equal((await ask(employee.token)).deviceStatus.length, 2);
  assert.equal((await app.inject({ method: 'GET', url: '/api/device-health', token: employee.token })).data.activeDeviceId, null);
  const other = sessionOf(await redeem(app, tokenIn(await request(app, older))));
  assert.deepEqual((await ask(other)).deviceStatus.map((item: { displayName: string }) => item.displayName), ['Windows_Tawsif']);

  // An administrator's own computer opens as that administrator; nobody else's does.
  const it = await login(app, 'it@example.test');
  const admin = await enroll(app, 'IT-Laptop', it.user, 'macos');
  assert.equal((await redeem(app, tokenIn(await request(app, admin)))).data.user.roleName, 'IT_ADMIN');

  // Sign out ends the session like any other.
  assert.equal((await app.inject({ method: 'POST', url: '/api/auth/logout', token: other })).status, 200);
  assert.equal((await app.inject({ method: 'GET', url: '/api/auth/me', token: other })).status, 401);

  // Revoked: an open link, the open session and new requests all stop. The owner's normal session stays.
  const openLink = tokenIn(await request(app, current));
  const cto = await login(app, 'cto@example.test');
  assert.equal((await app.inject({ method: 'POST', url: `/api/terminal/devices/${current.deviceId}/revoke`, token: cto.token, body: { reason: 'Lost' } })).status, 200);
  assert.equal((await redeem(app, openLink)).status, 401);
  assert.equal((await request(app, current)).status, 401);
  assert.equal((await app.inject({ method: 'GET', url: '/api/auth/me', token: session })).status, 401);
  assert.equal((await app.inject({ method: 'GET', url: '/api/auth/me', token: employee.token })).status, 200);

  const logs = (await app.inject({ method: 'GET', url: '/api/audit-logs', token: cto.token })).data.items as { action: string; actorId: string; resourceId: string }[];
  assert.ok(logs.some(row => row.action === 'DEVICE_PORTAL_LAUNCH' && row.actorId === employee.user.id && row.resourceId === current.deviceId));
  assert.ok(logs.some(row => row.action === 'DEVICE_PORTAL_LAUNCH_REJECTED'));
  for (const secret of [openLink, tokenIn(launch), session]) assert.ok(!JSON.stringify(logs).includes(secret));
}

test('a signed launch opens the owner session on that device, once (JSON)', async t => {
  await scenario(temporaryApp(t).app);
});

const skip = process.env.DB_REQUIRED !== 'true' && !postgresBinaries() ? 'PostgreSQL initdb unavailable' : false;
test('a signed launch opens the owner session on that device, once (PostgreSQL parity)', { skip, timeout: 180000 }, async t => {
  const cluster = await disposablePostgres();
  const client = await connectPostgres({ NODE_ENV: 'test', AUTH_MODE: 'dev_oidc', MAIL_PROVIDER: 'mock', STORAGE_MODE: 'postgres', DATABASE_URL: cluster.url });
  t.after(async () => { await client.$disconnect(); cluster.close(); });
  await importJsonSnapshot(client, runtimeFixture());
  await scenario(await createPostgresApiServer(client));
});

test('a launch link expires after 30 seconds; a computer with no active owner still gets one, which pins and asks for a sign-in', async t => {
  const { app } = temporaryApp(t);
  const { user } = await login(app, 'employee@example.test');
  const device = await enroll(app, 'UCL-Hamim', user);
  const expiring = tokenIn(await request(app, device));
  const start = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now: start + 31_000 });
  const late = await redeem(app, expiring);
  t.mock.timers.reset();
  assert.deepEqual([late.status, late.data.error.code], [401, 'DEVICE_LAUNCH_INVALID']);

  const link = tokenIn(await request(app, device));
  const owner = app.store.getState().users.find(item => item.id === user.id)!;
  owner.isActive = false;
  app.store.persist();
  // Nobody is signed in and the owner is gone: no session, but the browser is pinned to this computer.
  const opened = await redeem(app, link);
  assert.deepEqual([opened.status, opened.data.user, opened.data.pinnedDeviceId], [200, null, device.deviceId]);
  const cookie = String(opened.headers['Set-Cookie'] ?? opened.headers['set-cookie']);
  assert.match(cookie, /^aiit_device_pin=v1\.[\w-]+\.\d+\.[\w-]+; HttpOnly; Path=\/; SameSite=Strict; Max-Age=\d+/);
  assert.doesNotMatch(cookie, /itsupport_session=/);
  // And a new link is issued all the same: accounts never decide which computer AIIT opens on.
  const again = await request(app, device);
  assert.equal(again.status, 200, JSON.stringify(again.data));
  assert.ok(tokenIn(again));
});

test('launch tokens are bounded, hashed and single-use', () => {
  const tokens = new DeviceLaunchTokens(), launch = { deviceId: 'd', ownerUserId: 'u', hostname: 'h' };
  const first = tokens.issue(launch, 0)!;
  const later = [1, 2, 3, 4].map(() => tokens.issue(launch, 0)!);
  assert.equal(tokens.consume(first, 1), null, 'a device keeps only its latest links');
  assert.deepEqual(tokens.consume(later[3], 29_999), launch);
  assert.equal(tokens.consume(later[3], 29_999), null);
  assert.equal(tokens.consume(later[2], 30_000), null);
  for (let i = 0; i < 1022; i++) assert.ok(tokens.issue({ ...launch, deviceId: 'd' + i }, 0));
  const inside = JSON.stringify([...(tokens as unknown as { tokens: Map<string, unknown> }).tokens]);
  assert.ok(!later.some(token => inside.includes(token)));
  while (tokens.issue({ ...launch, deviceId: crypto.randomUUID() }, 0)) { /* fill */ }
  assert.ok(tokens.issue(launch, 30_001), 'expired links make room');
});

test('an enterprise session is made only for an owner bound to the configured identity provider', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-launch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new EnterpriseDataStore(path.join(dir, 'db.json')), repository = new JsonAuthenticationRepository(store);
  const adapter = new EnterpriseAuthAdapter({ issuer: 'https://127.0.0.1:9443/realm', clientId: 'aiit', publicUrl: 'https://127.0.0.1:8443', allowLoopbackHttp: false, sessionSeconds: 1800 });
  const user = store.getState().users[0]!;
  user.oidcIssuer = 'https://127.0.0.1:9443/other';
  assert.equal(await adapter.establishForDevice(user, 'device-1', null, repository), null);
  user.oidcIssuer = 'https://127.0.0.1:9443/realm';
  const token = await adapter.establishForDevice(user, 'device-1', null, repository);
  assert.equal((await adapter.authenticate(token, repository))?.id, user.id);
  assert.equal(store.getState().authSessions?.at(-1)?.activeDeviceId, 'device-1');
  const next = await adapter.establishForDevice(user, 'device-2', token, repository);
  assert.equal(await adapter.authenticate(token, repository), null, 'the replaced session ends');
  assert.ok(await adapter.authenticate(next, repository));
});

test('portal addresses are https, or http on this computer', () => {
  assert.equal(portalOriginOf('https://aiit.example/app'), 'https://aiit.example');
  assert.equal(portalOriginOf('http://127.0.0.1:3000/app'), 'http://127.0.0.1:3000');
  for (const value of ['http://aiit.example/app', 'javascript:alert(1)', 'https://user:pw@aiit.example', '', null]) assert.equal(portalOriginOf(value), null);
});

function launchCommand(env: NodeJS.ProcessEnv, ...args: string[]) {
  return new Promise<{ code: number | null; out: string; err: string }>(resolve => {
    const child = spawn(process.execPath, ['apps/worker/src/agent-cli.ts', '--launch-url', ...args], { env: { PATH: process.env.PATH, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    child.stdout.on('data', chunk => { out += chunk; }); child.stderr.on('data', chunk => { err += chunk; });
    child.on('close', code => resolve({ code, out, err }));
  });
}

test('agent-cli --launch-url prints a working link, or the plain portal address when it cannot', { timeout: 60_000 }, async t => {
  const { app, dir } = temporaryApp(t);
  await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve));
  t.after(() => { app.server.close(); app.server.closeAllConnections(); });
  const api = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  const device = await enroll(app, 'UCL-Hamim', (await login(app, 'employee@example.test')).user);
  const state = path.join(dir, 'agent.json');
  const env = { AIIT_API_URL: api, AIIT_AGENT_STATE: state, AIIT_PORTAL_URL: 'http://127.0.0.1:3000/app' };

  const missing = await launchCommand(env);
  assert.deepEqual([missing.code, missing.out], [0, 'http://127.0.0.1:3000/app\n'], 'not enrolled');

  saveAgentCredentialsFile(state, device);
  const before = [fs.readFileSync(state, 'utf8'), fs.statSync(state).mtimeMs, fs.readdirSync(dir).length];
  const result = await launchCommand(env, '--hash', 'dashboard');
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /^http:\/\/127\.0\.0\.1:3000\/app\?deviceLaunch=[\w-]{43}#dashboard\n$/);
  assert.deepEqual([fs.readFileSync(state, 'utf8'), fs.statSync(state).mtimeMs, fs.readdirSync(dir).length], before, 'nothing is written');
  assert.equal((await redeem(app, new URL(result.out).searchParams.get('deviceLaunch'))).data.activeDeviceId, device.deviceId);

  const offline = await launchCommand({ ...env, AIIT_API_URL: 'http://127.0.0.1:9' }, '--hash', '"><script>');
  assert.deepEqual([offline.code, offline.out], [0, 'http://127.0.0.1:3000/app\n']);
  assert.match(offline.err, /DEVICE_PORTAL_LAUNCH_FALLBACK/);
  assert.ok(!offline.err.includes(device.credentialSecret));
});

test('a slow or unexpected server answer gives the plain portal address', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-launch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const statePath = path.join(dir, 'agent.json');
  saveAgentCredentialsFile(statePath, { apiBaseUrl: 'https://aiit.example', deviceId: 'd', hostname: 'h', platform: 'windows', credentialId: 'c', credentialSecret: 's', jobVerificationKeyHex: '00'.repeat(32) });
  const run = (answer: Promise<{ status: number; data: Record<string, any> }>) => deviceLaunchUrl({ statePath, timeoutMs: 30, transport: { request: () => answer } });
  for (const answer of [new Promise<never>(() => {}), Promise.resolve({ status: 401, data: {} }), Promise.resolve({ status: 200, data: { launchUrl: 'javascript:alert(1)' } })]) {
    const result = await run(answer);
    assert.deepEqual([result.url, result.signedIn], ['https://aiit.example/app', false]);
  }
});
