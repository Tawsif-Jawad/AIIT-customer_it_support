/**
 * Plug-and-play auto-join: the server gate (off by default, private network or join secret, rate limit, pending cap), the
 * PENDING lockdown, the CTO's assignment and revocation, and `agent-cli.ts --auto-enroll` against a running server.
 * The main scenario runs on the JSON store and on a disposable PostgreSQL cluster.
 */
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApiServer } from '../apps/api/src/app.ts';
import { autoJoinPolicy, isPrivateOrLoopback, joinSecretMatches, JoinRateLimiter, pendingAllows } from '../apps/api/src/auto-join.ts';
import { connectPostgres, createPostgresApiServer } from '../apps/api/src/postgres-runtime.ts';
import { AUTO_ENROLL_PATH, joinHostname } from '../packages/shared/src/auto-join.ts';
import { PORTAL_LAUNCH_PATH, signPortalLaunchRequest } from '../packages/shared/src/portal-launch.ts';
import { importJsonSnapshot } from '../scripts/json-import.ts';
import { disposablePostgres, postgresBinaries, runtimeFixture } from './support/disposable-postgres.ts';

type Result = { status: number; headers: Record<string, string>; data: any };
type App = { inject(o: { method: string; url: string; token?: string; body?: unknown; headers?: Record<string, string> }): Promise<Result> };

const JOIN_KEYS = ['AIIT_AUTO_JOIN_ENABLED', 'AIIT_AUTO_JOIN_SECRET', 'AIIT_AUTO_JOIN_MAX_PENDING', 'AIIT_AUTO_JOIN_SBU',
  'API_TRUSTED_PROXY_IPS', 'API_PROXY_TOKEN', 'API_PUBLIC_ORIGIN'] as const;

/** Sets the variables for one test and puts the old values back after it. */
function withEnv(t: TestContext, values: Partial<Record<typeof JOIN_KEYS[number], string>>) {
  const before = JOIN_KEYS.map(key => [key, process.env[key]] as const);
  for (const key of JOIN_KEYS) delete process.env[key];
  Object.assign(process.env, values);
  t.after(() => { for (const [key, value] of before) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
}

function temporaryApp(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-join-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { dir, app: createApiServer(path.join(dir, 'db.json')) };
}

const join = (app: App, hostname: string, extra: Record<string, unknown> = {}, headers: Record<string, string> = fresh()) =>
  app.inject({ method: 'POST', url: AUTO_ENROLL_PATH, headers,
    body: { hostname, platform: 'windows', hardwareModel: 'Dell Latitude 5440', osName: 'Windows 11 Pro', portalUrl: 'https://aiit.office.example/app', ...extra } });
const login = async (app: App, email: string) => (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email } })).data.token as string;
const redeem = (app: App, launchUrl: string) => app.inject({ method: 'POST', url: '/api/auth/device-launch', body: { token: new URL(launchUrl).searchParams.get('deviceLaunch') } });
const header = (result: Result, name: string) => Object.entries(result.headers).find(([key]) => key.toLowerCase() === name)?.[1];
function sessionOf(result: Result): string {
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return decodeURIComponent(/^itsupport_session=([^;]+)/.exec(String(header(result, 'set-cookie')))![1]!);
}
const agentHeaders = (joined: any) => ({ 'x-agent-device-id': joined.deviceId, 'x-agent-credential-id': joined.credentialId, 'x-agent-secret': joined.credentialSecret });
const relaunch = (app: App, joined: any) => app.inject({ method: 'POST', url: PORTAL_LAUNCH_PATH, headers: agentHeaders(joined),
  body: signPortalLaunchRequest({ deviceId: joined.deviceId, portalOrigin: 'https://aiit.office.example' }, Buffer.from(joined.jobVerificationKeyHex, 'hex')) });
const get = (app: App, url: string, token: string) => app.inject({ method: 'GET', url, token });

let nextAddress = 0;
/** Headers that make the request come from a new private address (through the trusted proxy), so the rate limit stays out of the way. */
let proxyToken = '';
const fresh = () => ({ 'x-forwarded-for': `10.20.${Math.floor(++nextAddress / 250)}.${nextAddress % 250 + 1}`, 'x-aiit-ingress-token': proxyToken });

async function scenario(app: App) {
  delete process.env.AIIT_AUTO_JOIN_ENABLED;
  const off = await join(app, 'UCL-Hamim');
  assert.deepEqual([off.status, off.data.error.code], [403, 'AUTO_JOIN_DISABLED'], 'off unless enabled');
  process.env.AIIT_AUTO_JOIN_ENABLED = 'true';

  for (const body of [{ platform: 'windows' }, { hostname: 'X', platform: 'amiga' }, { hostname: 'X', platform: 'windows', role: 'CTO' }]) {
    assert.equal((await app.inject({ method: 'POST', url: AUTO_ENROLL_PATH, headers: fresh(), body })).status, 400, JSON.stringify(body));
  }
  const joined = await join(app, 'UCL Hamim!');
  assert.equal(joined.status, 201, JSON.stringify(joined.data));
  const device = joined.data;
  assert.deepEqual([device.hostname, device.ownerDisplayName, device.approvalStatus, device.expiresInSec], ['UCL-Hamim', 'UCL-Hamim', 'PENDING', 30]);
  assert.equal(device.deviceSecret, device.credentialSecret);
  assert.match(device.launchUrl, /^https:\/\/aiit\.office\.example\/app\?deviceLaunch=[\w-]{43}$/);
  const again = await join(app, 'UCL-Hamim');
  assert.deepEqual([again.status, again.data.error.code], [409, 'AUTO_JOIN_CONFLICT'], 'one active device per name');

  // The link opens AIIT once, as the new owner, pinned to this computer.
  const opened = await redeem(app, device.launchUrl);
  const pending = sessionOf(opened);
  assert.deepEqual([opened.data.user.roleName, opened.data.user.autoJoinPending, opened.data.activeDeviceId], ['EMPLOYEE', true, device.deviceId]);
  assert.equal((await redeem(app, device.launchUrl)).status, 401, 'single use');
  assert.match(opened.data.user.email, /@devices\.aiit\.invalid$/);

  // PENDING: its own computer, Ask AIIT and help requests; nothing else, whatever the route would allow an employee.
  const me = (await get(app, '/api/auth/me', pending)).data.user;
  assert.equal(me.autoJoinPending, true);
  assert.deepEqual((await get(app, '/api/device-health', pending)).data.items.map((item: { hostname: string }) => item.hostname), ['UCL-Hamim']);
  const asked = await app.inject({ method: 'POST', url: '/api/ai/ask', token: pending, body: { message: 'Check my device status' } });
  assert.equal(asked.status, 200);
  assert.deepEqual(asked.data.deviceStatus.map((item: { displayName: string }) => item.displayName), ['UCL-Hamim']);
  assert.equal((await get(app, '/api/catalog', pending)).status, 200);
  const ticket = await app.inject({ method: 'POST', url: '/api/tickets', token: pending, body: {
    title: 'Outlook not connecting', description: 'Outlook keeps asking for settings and does not connect to mail.',
    serviceCategoryId: 'cat-outlook-config', customFormPayload: { osPlatform: 'macOS' } } });
  assert.equal(ticket.status, 201, JSON.stringify(ticket.data));
  assert.equal((await get(app, '/api/tickets', pending)).status, 200);
  for (const [method, url] of [['GET', '/api/admin/users'], ['GET', '/api/admin/devices/plug-and-play'], ['GET', '/api/terminal/devices'],
    ['GET', '/api/audit-logs'], ['GET', '/api/approvals'], ['GET', '/api/infra/operations'], ['POST', '/api/terminal/devices/enrollment-tokens'],
    ['GET', '/api/reports/summary'], ['GET', '/api/kb/manage']] as const) {
    const denied = await app.inject({ method, url, token: pending, body: method === 'POST' ? {} : undefined });
    // Server operations have their own guard in front of the main routes, which refuses employees already.
    assert.deepEqual([denied.status, denied.data.error.code], [403, url.startsWith('/api/infra/') ? 'FORBIDDEN' : 'DEVICE_PENDING_APPROVAL'], url);
  }

  // The CTO's list, and only the CTO's.
  const cto = await login(app, 'cto@example.test'), it = await login(app, 'it@example.test'), employee = await login(app, 'employee@example.test');
  for (const token of [it, employee]) assert.equal((await get(app, '/api/admin/devices/plug-and-play', token)).status, 403);
  const list = (await get(app, '/api/admin/devices/plug-and-play', cto)).data;
  assert.equal(list.pendingCount, 1);
  const row = list.items[0];
  assert.deepEqual([row.deviceId, row.hostname, row.platform, row.hardwareModel, row.osName, row.approvalStatus, row.ownerRole, row.sbuCode],
    [device.deviceId, 'UCL-Hamim', 'windows', 'Dell Latitude 5440', 'Windows 11 Pro', 'PENDING', 'EMPLOYEE', 'SBU-CORP']);
  assert.ok(row.lastSeenAt && row.ownerUserId && row.ownerDisplayName === 'UCL-Hamim');
  assert.ok(list.businessUnits.some((unit: { code: string }) => unit.code === 'SBU-FIN'));

  // Assign: name, business unit and role; non-CTO 403; bad input 400.
  const assignUrl = `/api/admin/devices/${device.deviceId}/assign`;
  const assignment = { displayName: 'Hamim Rahman', sbuCode: 'SBU-CORP', roleName: 'IT_ADMIN' };
  assert.equal((await app.inject({ method: 'PATCH', url: assignUrl, token: it, body: assignment })).status, 403);
  for (const body of [{ ...assignment, roleName: 'SYSTEM_SERVICE' }, { ...assignment, displayName: '' }, { ...assignment, extra: 1 }]) {
    assert.equal((await app.inject({ method: 'PATCH', url: assignUrl, token: cto, body })).status, 400);
  }
  assert.equal((await app.inject({ method: 'PATCH', url: assignUrl, token: cto, body: { ...assignment, sbuCode: 'NOPE' } })).data.error.code, 'UNKNOWN_BUSINESS_UNIT');
  // The help request filed while pending stays in its business unit, and so does its requester.
  const moved = await app.inject({ method: 'PATCH', url: assignUrl, token: cto, body: { ...assignment, sbuCode: 'SBU-FIN' } });
  assert.deepEqual([moved.status, moved.data.error.code], [409, 'OWNER_HAS_RECORDS']);
  assert.equal((await get(app, '/api/auth/me', pending)).status, 200, 'a refused change changes nothing');
  const assigned = await app.inject({ method: 'PATCH', url: assignUrl, token: cto, body: assignment });
  assert.equal(assigned.status, 200, JSON.stringify(assigned.data));
  assert.deepEqual([assigned.data.device.approvalStatus, assigned.data.device.ownerDisplayName, assigned.data.device.ownerRole, assigned.data.device.sbuCode],
    ['APPROVED', 'Hamim Rahman', 'IT_ADMIN', 'SBU-CORP']);
  assert.equal((await get(app, '/api/auth/me', pending)).status, 401, 'a new role ends the old session');
  // The next open of AIIT on that computer has the new rights, with no sign-in.
  const promoted = sessionOf(await redeem(app, (await relaunch(app, device)).data.launchUrl));
  const profile = (await get(app, '/api/auth/me', promoted)).data.user;
  assert.deepEqual([profile.roleName, profile.displayName, profile.sbuCode, profile.autoJoinPending], ['IT_ADMIN', 'Hamim Rahman', 'SBU-CORP', undefined]);
  assert.equal((await get(app, '/api/terminal/devices', promoted)).status, 200);
  assert.equal((await get(app, '/api/admin/devices/plug-and-play', cto)).data.pendingCount, 0);
  const rename = await app.inject({ method: 'PATCH', url: assignUrl, token: cto, body: { ...assignment, displayName: 'Hamim R.' } });
  assert.equal(rename.status, 200);
  assert.equal((await get(app, '/api/auth/me', promoted)).status, 200, 'a new name alone keeps the session');

  // A computer whose user has no records moves with its user to another business unit, and still opens AIIT signed in.
  const finance = (await join(app, 'Finance-PC')).data;
  const financeSession = sessionOf(await redeem(app, finance.launchUrl));
  const toFinance = await app.inject({ method: 'PATCH', url: `/api/admin/devices/${finance.deviceId}/assign`, token: cto,
    body: { displayName: 'Nadia Karim', sbuCode: 'SBU-FIN', roleName: 'EMPLOYEE' } });
  assert.deepEqual([toFinance.status, toFinance.data.device.sbuCode, toFinance.data.device.ownerRole], [200, 'SBU-FIN', 'EMPLOYEE']);
  assert.equal((await get(app, '/api/auth/me', financeSession)).status, 401, 'a new business unit ends the old session');
  const financeAgain = sessionOf(await redeem(app, (await relaunch(app, finance)).data.launchUrl));
  assert.deepEqual([(await get(app, '/api/auth/me', financeAgain)).data.user.sbuCode, (await get(app, '/api/admin/users', financeAgain)).status], ['SBU-FIN', 403]);

  // The last active CTO keeps the role, also through the CTO's own computer.
  const ctoUser = (await get(app, '/api/auth/me', cto)).data.user;
  const issued = await app.inject({ method: 'POST', url: '/api/terminal/devices/enrollment-tokens', token: cto,
    body: { expectedHostname: 'CTO-Laptop', platform: 'macos', assignedUserId: ctoUser.id, sbuId: ctoUser.sbuId } });
  const ctoDevice = (await app.inject({ method: 'POST', url: '/api/terminal/devices/enroll',
    body: { enrollmentToken: issued.data.enrollmentToken, hostname: 'CTO-Laptop', platform: 'macos' } })).data.device;
  const lastCto = await app.inject({ method: 'PATCH', url: `/api/admin/devices/${ctoDevice.id}/assign`, token: cto,
    body: { displayName: ctoUser.displayName, sbuCode: ctoUser.sbuCode, roleName: 'EMPLOYEE' } });
  assert.deepEqual([lastCto.status, lastCto.data.error.code], [409, 'LAST_CTO_PROTECTED']);
  assert.equal((await get(app, '/api/auth/me', cto)).data.user.roleName, 'CTO');
  // A second CTO made from a joined computer can be demoted again.
  const second = (await join(app, 'Second-CTO')).data;
  const secondUrl = `/api/admin/devices/${second.deviceId}/assign`;
  assert.equal((await app.inject({ method: 'PATCH', url: secondUrl, token: cto, body: { displayName: 'Second CTO', sbuCode: 'SBU-CORP', roleName: 'CTO' } })).data.activeCtoCount, 2);
  assert.equal((await app.inject({ method: 'PATCH', url: secondUrl, token: cto, body: { displayName: 'Second CTO', sbuCode: 'SBU-CORP', roleName: 'EMPLOYEE' } })).data.activeCtoCount, 1);

  // Revoke: the agent, the open session and the owner made for it all stop at once.
  const lost = (await join(app, 'Lost-Laptop')).data;
  const lostSession = sessionOf(await redeem(app, lost.launchUrl));
  const revokeUrl = `/api/admin/devices/${lost.deviceId}/revoke`;
  assert.equal((await app.inject({ method: 'POST', url: revokeUrl, token: it, body: {} })).status, 403);
  const revoked = await app.inject({ method: 'POST', url: revokeUrl, token: cto, body: { reason: 'Unknown computer' } });
  assert.deepEqual([revoked.status, revoked.data.status, revoked.data.ownerDeactivated], [200, 'REVOKED', true]);
  assert.equal((await get(app, '/api/auth/me', lostSession)).status, 401);
  assert.equal((await relaunch(app, lost)).status, 401);
  assert.equal((await app.inject({ method: 'POST', url: revokeUrl, token: cto, body: {} })).status, 404);
  assert.ok(!(await get(app, '/api/admin/devices/plug-and-play', cto)).data.items.some((item: { deviceId: string }) => item.deviceId === lost.deviceId));
  // The name is free again for a new join.
  assert.equal((await join(app, 'Lost-Laptop')).status, 201);

  const audit = (await get(app, '/api/audit-logs', cto)).data.items as { action: string; details: unknown }[];
  for (const action of ['DEVICE_AUTO_ENROLLED', 'CTO_DEVICE_ROLE_ASSIGNED', 'CTO_DEVICE_REVOKED']) assert.ok(audit.some(item => item.action === action), action);
  const text = JSON.stringify(audit);
  for (const secret of [device.credentialSecret, new URL(device.launchUrl).searchParams.get('deviceLaunch')!, pending]) assert.ok(!text.includes(secret));
}

function trustedProxy(t: TestContext) {
  proxyToken = randomBytes(32).toString('hex');
  withEnv(t, { API_TRUSTED_PROXY_IPS: '127.0.0.1', API_PROXY_TOKEN: proxyToken, API_PUBLIC_ORIGIN: 'https://aiit.office.example' });
}

test('auto-join, PENDING lockdown, CTO assignment and revocation (JSON)', async t => {
  trustedProxy(t);
  await scenario(temporaryApp(t).app);
});

const skip = process.env.DB_REQUIRED !== 'true' && !postgresBinaries() ? 'PostgreSQL initdb unavailable' : false;
test('auto-join, PENDING lockdown, CTO assignment and revocation (PostgreSQL parity)', { skip, timeout: 180000 }, async t => {
  trustedProxy(t);
  const cluster = await disposablePostgres();
  const client = await connectPostgres({ NODE_ENV: 'test', AUTH_MODE: 'dev_oidc', MAIL_PROVIDER: 'mock', STORAGE_MODE: 'postgres', DATABASE_URL: cluster.url });
  t.after(async () => { await client.$disconnect(); cluster.close(); });
  await importJsonSnapshot(client, runtimeFixture());
  await scenario(await createPostgresApiServer(client));
});

/** A trusted proxy in front of the API, so a test can choose the client address. */
function behindProxy(t: TestContext, values: Partial<Record<typeof JOIN_KEYS[number], string>> = {}) {
  const token = randomBytes(32).toString('hex');
  withEnv(t, { AIIT_AUTO_JOIN_ENABLED: 'true', API_TRUSTED_PROXY_IPS: '127.0.0.1', API_PROXY_TOKEN: token, API_PUBLIC_ORIGIN: 'https://aiit.office.example', ...values });
  const { app } = temporaryApp(t);
  return { app, from: (ip: string) => ({ 'x-forwarded-for': ip, 'x-aiit-ingress-token': token }) };
}

test('without a join secret only private and loopback addresses may join', async t => {
  const { app, from } = behindProxy(t);
  for (const ip of ['203.0.113.5', '8.8.8.8', '172.32.0.1', '2001:db8::1']) {
    const denied = await join(app, 'Public-' + ip.replace(/\W/g, ''), {}, from(ip));
    assert.deepEqual([denied.status, denied.data.error.code], [403, 'AUTO_JOIN_DENIED'], ip);
  }
  for (const [i, ip] of ['192.168.1.20', '10.4.5.6', '172.16.9.9', '::ffff:192.168.0.7'].entries()) {
    assert.equal((await join(app, 'Office-' + i, {}, from(ip))).status, 201, ip);
  }
});

test('with a join secret the secret decides, from any address', async t => {
  const secret = 'join-' + randomBytes(16).toString('hex');
  const { app, from } = behindProxy(t, { AIIT_AUTO_JOIN_SECRET: secret });
  for (const supplied of [undefined, '', 'wrong', secret + 'x', secret.toUpperCase()]) {
    const denied = await join(app, 'Remote-1', supplied === undefined ? {} : { joinSecret: supplied }, from('192.168.1.5'));
    assert.deepEqual([denied.status, denied.data.error.code], [403, 'AUTO_JOIN_DENIED'], String(supplied));
  }
  assert.equal((await join(app, 'Remote-1', { joinSecret: secret }, from('203.0.113.9'))).status, 201);
  assert.equal(joinSecretMatches(secret, ` ${secret} `), true);
});

test('five join requests a minute per address, and a cap on computers waiting for the CTO', async t => {
  const { app, from } = behindProxy(t, { AIIT_AUTO_JOIN_MAX_PENDING: '2' });
  for (let i = 0; i < 5; i++) assert.equal((await app.inject({ method: 'POST', url: AUTO_ENROLL_PATH, headers: from('192.168.7.7'), body: {} })).status, 400);
  const limited = await join(app, 'Spam-6', {}, from('192.168.7.7'));
  assert.deepEqual([limited.status, limited.data.error.code, Number(header(limited, 'retry-after'))], [429, 'AUTO_JOIN_RATE_LIMITED', 60]);
  assert.equal((await join(app, 'Pc-1', {}, from('192.168.7.8'))).status, 201, 'another address has its own budget');
  assert.equal((await join(app, 'Pc-2', {}, from('192.168.7.9'))).status, 201);
  const full = await join(app, 'Pc-3', {}, from('192.168.7.10'));
  assert.deepEqual([full.status, full.data.error.code], [429, 'AUTO_JOIN_PENDING_LIMIT']);

  const limiter = new JoinRateLimiter(5, 60_000, 2);
  for (let i = 0; i < 5; i++) assert.ok(limiter.take('a', 0));
  assert.equal(limiter.take('a', 59_999), false);
  assert.ok(limiter.take('a', 60_001), 'the window slides');
  assert.ok(limiter.take('b', 60_001));
  assert.equal(limiter.take('c', 60_001), false, 'the number of addresses is bounded');
});

test('address, hostname and route rules', () => {
  for (const ip of ['127.0.0.1', '::1', '10.0.0.1', '172.16.0.1', '172.31.255.255', '192.168.0.1', '::ffff:10.1.1.1']) assert.equal(isPrivateOrLoopback(ip), true, ip);
  for (const ip of [undefined, '', '8.8.8.8', '172.15.0.1', '172.32.0.1', '192.169.0.1', '100.64.0.1', 'fd00::1', '::ffff:8.8.8.8', '1.2.3']) assert.equal(isPrivateOrLoopback(ip), false, String(ip));
  assert.equal(joinHostname('  Tawsif’s MacBook Pro  '), 'Tawsif-s-MacBook-Pro');
  assert.equal(joinHostname('!!!'), null);
  assert.equal(joinHostname('a'.repeat(300))?.length, 128);
  for (const [method, url] of [['POST', '/api/ai/ask'], ['GET', '/api/device-health'], ['POST', '/api/tickets'], ['GET', '/api/tickets/t-1'], ['POST', '/api/tickets/t-1/comments']]) {
    assert.equal(pendingAllows(method!, url!), true, url);
  }
  for (const [method, url] of [['GET', '/api/admin/users'], ['POST', '/api/device-health/incidents/x/acknowledge'], ['POST', '/api/tickets/t-1/assign'],
    ['POST', '/api/tickets/t-1/escalate-cto'], ['GET', '/api/terminal/devices'], ['PATCH', '/api/tickets/t-1']]) {
    assert.equal(pendingAllows(method!, url!), false, url);
  }
});

function agentCli(env: NodeJS.ProcessEnv, ...args: string[]) {
  return new Promise<{ code: number | null; out: string; err: string }>(resolve => {
    const child = spawn(process.execPath, ['apps/worker/src/agent-cli.ts', ...args], { env: { PATH: process.env.PATH, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    child.stdout.on('data', chunk => { out += chunk; }); child.stderr.on('data', chunk => { err += chunk; });
    child.on('close', code => resolve({ code, out, err }));
  });
}

test('agent-cli --auto-enroll joins with the bundled defaults, saves no secret, and opens AIIT signed in', { timeout: 60_000 }, async t => {
  const secret = 'join-' + randomBytes(16).toString('hex');
  withEnv(t, { AIIT_AUTO_JOIN_SECRET: secret });
  const { app, dir } = temporaryApp(t);
  await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve));
  t.after(() => { app.server.close(); app.server.closeAllConnections(); });
  const api = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  const defaults = path.join(dir, 'server-defaults.json');
  fs.writeFileSync(defaults, JSON.stringify({ apiUrl: api, portalUrl: 'http://127.0.0.1:3999/app', joinSecret: secret }));
  const state = path.join(dir, 'agent', 'local-device-agent.json');
  const env = { AIIT_SERVER_DEFAULTS: defaults, AIIT_AGENT_STATE: state, AIIT_AGENT_HOSTNAME: 'Plug-Test-PC' };

  const disabled = await agentCli(env, '--auto-enroll');
  assert.equal(disabled.code, 1);
  assert.match(disabled.err, /"code":"AUTO_JOIN_DISABLED"/);
  assert.equal(fs.existsSync(state), false, 'nothing saved after a refusal');

  process.env.AIIT_AUTO_JOIN_ENABLED = 'true';
  const result = await agentCli(env, '--auto-enroll');
  assert.equal(result.code, 0, result.err);
  const printed = JSON.parse(result.out);
  assert.deepEqual([printed.hostname, printed.approvalStatus, printed.signedIn, printed.apiUrl, printed.portalUrl], ['Plug-Test-PC', 'PENDING', true, api, 'http://127.0.0.1:3999/app']);
  assert.match(printed.launchUrl, /^http:\/\/127\.0\.0\.1:3999\/app\?deviceLaunch=[\w-]{43}$/);
  const saved = fs.readFileSync(state, 'utf8');
  assert.ok(!saved.includes(secret) && !result.out.includes(secret) && !result.err.includes(secret), 'the join secret is never saved or printed');
  assert.equal(JSON.parse(saved).deviceId, printed.deviceId);
  if (process.platform !== 'win32') assert.equal(fs.statSync(state).mode & 0o077, 0);
  assert.equal((await redeem(app, printed.launchUrl)).data.activeDeviceId, printed.deviceId);

  // The saved credential works for the normal sign-in link too.
  const link = await agentCli({ AIIT_API_URL: api, AIIT_AGENT_STATE: state, AIIT_PORTAL_URL: 'http://127.0.0.1:3999/app' }, '--launch-url');
  assert.match(link.out, /deviceLaunch=/);

  const twice = await agentCli(env, '--auto-enroll');
  assert.equal(twice.code, 1);
  assert.match(twice.err, /"code":"ALREADY_ENROLLED"/);
  assert.equal(fs.readFileSync(state, 'utf8'), saved, 'an existing connection is left alone');

  const none = await agentCli({ AIIT_SERVER_DEFAULTS: path.join(dir, 'missing.json'), AIIT_AGENT_STATE: path.join(dir, 'other.json') }, '--auto-enroll');
  assert.equal(none.code, 1);
  assert.match(none.err, /"code":"NO_SERVER_DEFAULTS"/);
  fs.writeFileSync(defaults, JSON.stringify({ apiUrl: api, caPem: '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----' }));
  const key = await agentCli({ ...env, AIIT_AGENT_STATE: path.join(dir, 'third.json') }, '--auto-enroll');
  assert.match(key.err, /"code":"SERVER_DEFAULTS_INVALID"/);
});

test('AIIT_AUTO_JOIN_ENABLED turns on with true or 1 and stays off otherwise', () => {
  for (const value of ['true', '1', 'TRUE', ' 1 ']) assert.equal(autoJoinPolicy({ AIIT_AUTO_JOIN_ENABLED: value }).enabled, true, value);
  for (const value of [undefined, '', '0', 'false', 'yes']) assert.equal(autoJoinPolicy({ AIIT_AUTO_JOIN_ENABLED: value }).enabled, false, String(value));
});
