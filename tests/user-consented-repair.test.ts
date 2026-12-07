/**
 * Expanded safe repair catalog and USER_CONSENTED_LOW_RISK (Detect -> Ask permission -> Auto-fix -> Verify).
 * All host commands are mocked or run against disposable temp folders; nothing touches the real machine.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { createApiServer, type AppInstance } from '../apps/api/src/app.ts';
import { DeviceAgentClient, type AgentTransport } from '../apps/worker/src/device-agent.ts';
import { runCorporateRunbook } from '../apps/worker/src/corporate-repair.ts';
import { PERSONAL_DATA_PATTERN, safeCacheFolders } from '../apps/worker/src/safe-app-cache.ts';
import type { ExecCommandFn } from '../apps/worker/src/telemetry/types.ts';
import { corporateRunbooks, isUserConsentEligible } from '../packages/shared/src/corporate-runbooks.ts';
import { getRegistryCommand } from '../packages/shared/src/command-registry.ts';
import {
  evaluateRepairPolicy, evaluateUserConsentedRepair, isAgentScopedActive, userConsentedAllowlist,
} from '../packages/shared/src/repair-policy.ts';
import type { SupportedPlatform } from '../packages/shared/src/terminal-contracts.ts';
import { revalidateUserConsentedDispatch, safeFixFor } from '../apps/api/src/user-consented-repair.ts';
import { verifyStorageEvidence } from '../apps/api/src/terminal-service.ts';
import { connectPostgres, createPostgresApiServer } from '../apps/api/src/postgres-runtime.ts';
import { importJsonSnapshot } from '../scripts/json-import.ts';
import { disposablePostgres, postgresBinaries, runtimeFixture } from './support/disposable-postgres.ts';

const fake = (stdout = '', exitCode = 0) => ({ stdout, exitCode, stderr: '' });
const hostPlatform: SupportedPlatform = process.platform === 'darwin' ? 'macos' : process.platform === 'win32' ? 'windows' : 'linux';
const posix = process.platform !== 'win32';

// ---------------------------------------------------------------------------------------------------------
// 1. Runbooks
// ---------------------------------------------------------------------------------------------------------

function browserHome(t: TestContext, platform: SupportedPlatform) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-home-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const folders = safeCacheFolders('browser', 'chrome', platform, { home });
  for (const dir of folders) {
    fs.mkdirSync(path.join(dir, 'Cache_Data'), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(dir, 'Cache_Data', 'f_000001'), 'cached response');
    fs.writeFileSync(path.join(dir, 'index'), 'cache index');
  }
  // Personal browser data next to the cache folders: must never be read, moved or changed.
  const profile = path.dirname(folders.at(-1)!);
  for (const name of ['Cookies', 'Login Data', 'Bookmarks', 'History']) fs.writeFileSync(path.join(profile, name), 'personal ' + name);
  return { home, folders, profile };
}

test('browser cache: dry run, app-closed check, quarantine, readback and drift refusal', { skip: !posix }, async t => {
  const { home, folders, profile } = browserHome(t, hostPlatform);
  let running = false;
  const calls: string[] = [];
  const execCommand: ExecCommandFn = async (bin, args) => { calls.push([bin, ...args].join(' ')); return fake('', running ? 0 : 1); };
  const options = { homeDir: home, execCommand };
  running = true;
  assert.equal((await runCorporateRunbook('browser', 'manifest', hostPlatform, { browser: 'chrome' }, options)).report.outcome, 'APP_RUNNING');
  running = false;
  const dry = await runCorporateRunbook('browser', 'manifest', hostPlatform, { browser: 'chrome' }, options);
  assert.equal(dry.report.outcome, 'MANIFEST_READY');
  assert.ok(folders.every(dir => fs.readdirSync(dir).length > 0), 'the dry run moves nothing');
  const params = { browser: 'chrome', manifestDigest: String(dry.report.manifestDigest) };
  assert.equal((await runCorporateRunbook('browser', 'execute', hostPlatform, { ...params, manifestDigest: '0'.repeat(64) }, options)).exitCode, 1);
  assert.equal((await runCorporateRunbook('browser', 'execute', hostPlatform, params, options)).report.outcome, 'QUARANTINED');
  for (const dir of folders) {
    assert.deepEqual(fs.readdirSync(dir), [], 'a fresh empty cache folder');
    assert.ok(fs.readdirSync(dir + '.aiit-quarantine').length > 0, 'reversible: the old cache is kept');
    assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  }
  for (const name of ['Cookies', 'Login Data', 'Bookmarks', 'History']) {
    assert.equal(fs.readFileSync(path.join(profile, name), 'utf8'), 'personal ' + name, `${name} untouched`);
  }
  assert.equal((await runCorporateRunbook('browser', 'verify', hostPlatform, params, options)).report.outcome, 'VERIFIED');
  fs.writeFileSync(path.join(folders[0] + '.aiit-quarantine', 'late'), 'x');
  assert.equal((await runCorporateRunbook('browser', 'verify', hostPlatform, params, options)).exitCode, 1, 'readback detects drift');
  assert.ok(calls.some(call => /pgrep -x (Google Chrome|chrome)/.test(call)));
});

test('browser and mail caches refuse folders holding anything personal or credential-like', { skip: !posix }, async t => {
  const { home, folders } = browserHome(t, hostPlatform);
  const execCommand: ExecCommandFn = async () => fake('', 1);
  for (const name of ['Cookies', 'Login Data', 'key4.db', 'Bookmarks', 'History', 'inbox.pst', 'Message.emlx', 'oauth-token']) {
    assert.match(name, PERSONAL_DATA_PATTERN);
    fs.writeFileSync(path.join(folders[0], name), 'secret');
    assert.equal((await runCorporateRunbook('browser', 'manifest', hostPlatform, { browser: 'chrome' }, { homeDir: home, execCommand })).report.outcome,
      'CACHE_UNSAFE_CHANGED_OR_UNAVAILABLE', name);
    fs.unlinkSync(path.join(folders[0], name));
  }
  fs.symlinkSync(os.homedir(), path.join(folders[0], 'escape'));
  const linked = await runCorporateRunbook('browser', 'manifest', hostPlatform, { browser: 'chrome' }, { homeDir: home, execCommand });
  assert.equal(linked.report.outcome, 'MANIFEST_READY', 'a link is recorded, never followed');
  fs.unlinkSync(path.join(folders[0], 'escape'));
  // Only fixed cache leaf folders are ever named; never a profile root or a credential store.
  for (const platform of ['macos', 'linux', 'windows'] as SupportedPlatform[]) {
    for (const [kind, app] of [['browser', 'chrome'], ['browser', 'edge'], ['mail', 'outlook'], ['mail', 'apple-mail']] as const) {
      for (const dir of safeCacheFolders(kind, app, platform, { home: '/home/u', localAppData: 'C:\\Users\\u\\AppData\\Local' })) {
        assert.match(dir, /(Cache|GPUCache|tmp|Content\.Outlook|Mail Downloads)$/, dir);
        assert.doesNotMatch(dir, PERSONAL_DATA_PATTERN, dir);
      }
    }
  }
  assert.deepEqual(safeCacheFolders('mail', 'apple-mail', 'windows'), []);
  assert.equal((await runCorporateRunbook('mail', 'manifest', 'linux', { mailClient: 'outlook' }, { homeDir: home, execCommand })).exitCode, 1, 'unsupported pair is unavailable');
});

test('mail attachment cache quarantines only the allowlisted temp folder', { skip: process.platform !== 'darwin' }, async t => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-mailhome-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const [dir] = safeCacheFolders('mail', 'outlook', 'macos', { home });
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(dir, 'attachment-preview.tmp'), 'temp');
  const mailbox = path.join(home, 'Library/Group Containers/UBF8T346G9.Office/Outlook/Main Profile.olk15');
  fs.mkdirSync(path.dirname(mailbox), { recursive: true });
  fs.writeFileSync(mailbox, 'mailbox');
  const execCommand: ExecCommandFn = async () => fake('', 1);
  const dry = await runCorporateRunbook('mail', 'manifest', 'macos', { mailClient: 'outlook' }, { homeDir: home, execCommand });
  assert.equal(dry.report.outcome, 'MANIFEST_READY');
  const params = { mailClient: 'outlook', manifestDigest: String(dry.report.manifestDigest) };
  assert.equal((await runCorporateRunbook('mail', 'execute', 'macos', params, { homeDir: home, execCommand })).report.outcome, 'QUARANTINED');
  assert.equal((await runCorporateRunbook('mail', 'verify', 'macos', params, { homeDir: home, execCommand })).report.outcome, 'VERIFIED');
  assert.equal(fs.readFileSync(mailbox, 'utf8'), 'mailbox');
});

for (const platform of ['macos', 'linux', 'windows'] satisfies SupportedPlatform[]) {
  test(`${platform} audio service reset: read-only dry run, one restart, status readback`, async () => {
    const calls: string[] = [];
    let down = false;
    const execCommand: ExecCommandFn = async (bin, args) => {
      const command = [bin, ...args].join(' '); calls.push(command);
      if (down && /pgrep -x coreaudiod|is-active pipewire|Audiosrv\)\.Status/.test(command)) return fake('', 1);
      return fake('active');
    };
    const dry = await runCorporateRunbook('audio', 'manifest', platform, {}, { execCommand });
    assert.equal(dry.report.outcome, 'MANIFEST_READY');
    const restart = /kickstart -k|--user restart|Restart-Service -Name Audiosrv/;
    assert.ok(calls.every(call => !restart.test(call)), 'dry run changes nothing');
    const params = { manifestDigest: String(dry.report.manifestDigest) };
    assert.equal((await runCorporateRunbook('audio', 'execute', platform, params, { execCommand })).report.outcome, 'EXECUTED');
    assert.equal(calls.filter(call => restart.test(call)).length, 1);
    assert.equal((await runCorporateRunbook('audio', 'verify', platform, params, { execCommand })).report.outcome, 'VERIFIED');
    if (platform === 'linux') {
      down = true;
      assert.equal((await runCorporateRunbook('audio', 'verify', platform, params, { execCommand })).report.outcome, 'READBACK_FAILED');
    }
    assert.equal(calls.filter(call => restart.test(call)).length, 1, 'readback is read-only');
  });

  test(`${platform} VPN tunnel reset: reconnects the named tunnel, restores on failure, checks reachability`, async () => {
    const uuid = 'a1b2c3d4-1bcd-4567-8123-4500bfe0d044';
    const calls: string[] = [];
    let stopFails = false;
    let reachable = true;
    const execCommand: ExecCommandFn = async (bin, args) => {
      const command = [bin, ...args].join(' '); calls.push(command);
      if (command.includes('--nc status')) return fake('Connected\n');
      if (command.includes('NAME,UUID,TYPE')) return fake(`Corp VPN:${uuid}:vpn\n`);
      if (command.includes('-f UUID connection show --active')) return fake(uuid + '\n');
      if (stopFails && /--nc stop|connection down|\/disconnect/.test(command)) return fake('', 1);
      return fake();
    };
    const options = { execCommand, probeHost: 'gateway.example.test', resolveDns: async () => reachable };
    const dry = await runCorporateRunbook('vpn', 'manifest', platform, { vpnService: 'Corp VPN' }, options);
    assert.equal(dry.report.outcome, 'MANIFEST_READY');
    const change = /--nc (stop|start)|connection (down|up)|rasdial/;
    assert.ok(calls.every(call => !change.test(call)));
    const params = { vpnService: 'Corp VPN', manifestDigest: String(dry.report.manifestDigest) };
    assert.equal((await runCorporateRunbook('vpn', 'execute', platform, params, options)).report.outcome, 'EXECUTED');
    assert.equal((await runCorporateRunbook('vpn', 'verify', platform, params, options)).report.outcome, 'VERIFIED');
    stopFails = true;
    assert.equal((await runCorporateRunbook('vpn', 'execute', platform, params, options)).report.outcome, 'EXECUTION_FAILED_RESTORE_ACCEPTED');
    assert.equal((await runCorporateRunbook('vpn', 'manifest', platform, { vpnService: '; rm -rf /' }, options)).exitCode, 1);
    if (platform === 'macos') {
      reachable = false;
      assert.equal((await runCorporateRunbook('vpn', 'verify', platform, params, options)).report.outcome, 'READBACK_FAILED');
    }
  });
}

test('catalog: new runbooks are disabled by default; VPN, Wi-Fi, spooler and temp cleanup stay IT/CTO-approved', () => {
  const org = { highSeverityRepairAllowlist: [], crossUnitApprovers: [] };
  for (const action of ['browser', 'audio', 'mail', 'vpn'] as const) {
    const entry = getRegistryCommand(corporateRunbooks[action].id, '1.0.0')!;
    assert.equal(entry.enabled, false, action);
    assert.equal(entry.allowAiAutoSelection, false);
    assert.equal(getRegistryCommand(`diag.corporate.${action}_manifest`, '1.0.0')?.kind, 'DIAGNOSTIC');
    assert.equal(getRegistryCommand(`diag.corporate.${action}_verify`, '1.0.0')?.kind, 'DIAGNOSTIC');
    const active = { ...entry, enabled: true };
    const decision = evaluateRepairPolicy({ entry: active, executionMode: 'MODE_B_IT_CONTROLLED', severity: 'LOW', policy: { aiAutoLowRiskEnabled: true }, organization: org });
    assert.equal(decision.decision, 'HUMAN_APPROVAL', action);
    assert.equal(evaluateRepairPolicy({ entry: active, executionMode: 'MODE_A_AI_AUTOMATIC', severity: 'LOW', policy: { aiAutoLowRiskEnabled: true }, organization: org }).decision, 'DENY');
  }
  assert.equal(getRegistryCommand('repair.network.reset_vpn_tunnel', '1.0.0')!.networkDisruptionRisk, true);
  for (const id of ['repair.network.flush_dns_cache', 'repair.app.clear_safe_cache', 'repair.browser.clear_safe_cache', 'repair.audio.reset_service', 'repair.mail.clear_safe_cache']) {
    assert.equal(isUserConsentEligible(id, '1.0.0'), true, id);
  }
  for (const id of ['repair.network.reset_vpn_tunnel', 'repair.network.reset_wifi_adapter', 'repair.printer.restart_spooler', 'repair.system.cleanup_approved_temp']) {
    assert.equal(isUserConsentEligible(id, '1.0.0'), false, id);
    assert.equal(isUserConsentEligible(id, '1.3.0'), false, id);
  }
});

// ---------------------------------------------------------------------------------------------------------
// 2. USER_CONSENTED_LOW_RISK policy
// ---------------------------------------------------------------------------------------------------------

test('user-consented policy: own low/medium allowlisted fix only; every other case is denied', () => {
  const id = 'repair.app.clear_safe_cache';
  const entry = getRegistryCommand(id, '1.0.0')!;
  const env = { AIIT_USER_CONSENTED_REPAIR_ALLOWLIST: `${id}@1.0.0,repair.network.reset_vpn_tunnel@1.0.0,repair.network.reset_wifi_adapter@1.0.0`,
    AIIT_SCOPED_RUNBOOK_ACTIVATION: `${id}@1.0.0@dev-1` };
  const requester = { id: 'u1', sbuId: 'sbu-a', roleName: 'EMPLOYEE', isActive: true };
  const device = { id: 'dev-1', sbuId: 'sbu-a', assignedUserId: 'u1', status: 'ONLINE', emergencyStopped: false };
  const incident = { severity: 'MEDIUM', status: 'OPEN', deviceId: 'dev-1' };
  const run = (over: Record<string, unknown> = {}) => evaluateUserConsentedRepair({ entry, requester, device, incident, env, ...over } as never);
  assert.deepEqual(run(), { ok: true });
  assert.equal((run({ incident: { ...incident, severity: 'LOW' } }) as { ok: boolean }).ok, true);
  const code = (result: ReturnType<typeof run>) => (result as { code?: string }).code;
  assert.equal(code(run({ incident: { ...incident, severity: 'HIGH' } })), 'SEVERITY_REQUIRES_IT');
  assert.equal(code(run({ incident: { ...incident, severity: 'CRITICAL' } })), 'SEVERITY_REQUIRES_IT');
  assert.equal(code(run({ otherSeverities: ['HIGH'] })), 'SEVERITY_REQUIRES_IT', 'an open HIGH storage incident wins');
  assert.equal(code(run({ device: { ...device, assignedUserId: 'u2' } })), 'CROSS_USER_DENIED');
  assert.equal(code(run({ device: { ...device, sbuId: 'sbu-b' } })), 'CROSS_UNIT_DENIED');
  assert.equal(code(run({ incident: { ...incident, status: 'RECOVERED' } })), 'INCIDENT_NOT_OPEN');
  assert.equal(code(run({ incident: { ...incident, deviceId: 'dev-2' } })), 'INCIDENT_NOT_OPEN');
  assert.equal(code(run({ device: { ...device, emergencyStopped: true } })), 'DEVICE_UNAVAILABLE');
  assert.equal(code(run({ requester: { ...requester, isActive: false } })), 'REQUESTER_NOT_AUTHORIZED');
  assert.equal(code(run({ env: { ...env, AIIT_SCOPED_RUNBOOK_ACTIVATION: '' } })), 'USER_CONSENT_NOT_ACTIVE');
  assert.equal(code(run({ env: { AIIT_SCOPED_RUNBOOK_ACTIVATION: env.AIIT_SCOPED_RUNBOOK_ACTIVATION } })), 'USER_CONSENT_NOT_ALLOWLISTED');
  for (const itOnly of ['repair.network.reset_vpn_tunnel', 'repair.network.reset_wifi_adapter', 'repair.printer.restart_spooler']) {
    assert.equal(code(run({ entry: getRegistryCommand(itOnly, '1.0.0') })), 'USER_CONSENT_NOT_ELIGIBLE', itOnly);
  }
  assert.equal(code(run({ entry: getRegistryCommand('repair.system.cleanup_approved_temp', '1.3.0') })), 'USER_CONSENT_NOT_ELIGIBLE');
  assert.deepEqual(userConsentedAllowlist(env), [`${id}@1.0.0`], 'IT-only runbooks never reach the allowlist');
});

test('dev walkthrough flag only works with dev sign-in outside production and only for the dev runbooks', () => {
  const dev = { AIIT_DEV_USER_CONSENT_FIXES: '1', AUTH_MODE: 'dev_oidc', NODE_ENV: 'development' };
  assert.deepEqual(userConsentedAllowlist(dev).sort(), ['repair.app.clear_safe_cache@1.0.0', 'repair.browser.clear_safe_cache@1.0.0', 'repair.network.flush_dns_cache@1.0.0']);
  assert.deepEqual(userConsentedAllowlist({ ...dev, NODE_ENV: 'production' }), []);
  assert.deepEqual(userConsentedAllowlist({ ...dev, AUTH_MODE: 'oidc' }), []);
  assert.deepEqual(userConsentedAllowlist({}), [], 'default: nothing is self-service');
  assert.equal(isAgentScopedActive(getRegistryCommand('repair.app.clear_safe_cache', '1.0.0'), dev), true);
  assert.equal(isAgentScopedActive(getRegistryCommand('repair.network.reset_vpn_tunnel', '1.0.0'), dev), false);
  assert.equal(isAgentScopedActive(getRegistryCommand('repair.app.clear_safe_cache', '1.0.0'), { ...dev, NODE_ENV: 'production' }), false);
});

test('safe fix selection follows the confirmed incident and its root cause, never AI text', () => {
  const device = { capabilities: { endpointHealth: { latestRootCause: { details: { topCpuProcesses: [{ name: 'Google Chrome Helper' }], topMemoryProcesses: [] } } } } } as never;
  const plain = { capabilities: {} } as never;
  assert.deepEqual(safeFixFor({ signal: 'network', title: 'x', technicalSummary: '' }, plain), { action: 'dns', parameters: {} });
  assert.equal(safeFixFor({ signal: 'storage', title: 'x', technicalSummary: '' }, plain)?.action, 'cache');
  assert.deepEqual(safeFixFor({ signal: 'cpu', title: 'High CPU', technicalSummary: '' }, device), { action: 'browser', parameters: { browser: 'chrome' } });
  assert.equal(safeFixFor({ signal: 'services', title: 'Audio service stopped', technicalSummary: 'coreaudiod' }, plain)?.action, 'audio');
  assert.equal(safeFixFor({ signal: 'cpu', title: 'High CPU', technicalSummary: '' }, plain), null);
});

// ---------------------------------------------------------------------------------------------------------
// 3. End to end: consent -> single dispatch -> independent readback -> audit trail (JSON and PostgreSQL)
// ---------------------------------------------------------------------------------------------------------

class InProcess implements AgentTransport {
  private readonly app: AppInstance;
  constructor(app: AppInstance) { this.app = app; }
  async request(method: string, url: string, body?: unknown, headers?: Record<string, string>) {
    const res = await this.app.inject({ method, url, body, headers });
    return { status: res.status, data: res.data };
  }
}

const scope = 'aiit-corporate-app-cache';
const repair = 'repair.app.clear_safe_cache';

function env(t: TestContext, values: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(values)) {
    const before = process.env[key];
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
}

function cacheRoot(t: TestContext) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-consent-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, scope), { mode: 0o700 });
  fs.writeFileSync(path.join(root, scope, 'cache-' + 'c'.repeat(32) + '.bin'), 'disposable');
  return root;
}

const incidentFor = (deviceId: string, severity: string, signal = 'storage') => ({
  id: `pinc-${crypto.randomUUID()}`, deviceId, hostname: 'h', displayName: 'h', sbuId: 'sbu-tech-001', assignedUserId: 'user-emp-tawsif',
  signal, severity, status: 'OPEN', title: 'Company app cache is large', employeeSummary: 'Your company app cache is using a lot of space.',
  technicalSummary: 'cache', metricsSnapshot: {}, recommendedDiagnosticCommandIds: [], diagnosticJobIds: [], openedAt: new Date().toISOString(),
  lastConfirmedAt: new Date().toISOString(), recoveredAt: null, acknowledgedAt: null, acknowledgedById: null, confirmationCount: 3,
  employeeNotificationId: null, itNotificationId: null, recoveryEmployeeNotificationId: null, recoveryItNotificationId: null,
});

const healthState = (incidents: unknown[]) => ({ assignedEmployeeId: 'user-emp-tawsif', lastSequenceNumber: 0, lastSampledAtMs: Date.now(),
  lastReceivedAtMs: Date.now(), latestSignals: {}, signalStates: {}, incidents, seenTelemetryNonces: [] });

type Plant = (deviceId: string, incidents: ReturnType<typeof incidentFor>[]) => Promise<void>;

async function consentScenario(app: AppInstance, plant: Plant, read: () => Promise<{ jobs: { id: string; status: string; commandId: string; policyDecision: string }[]; audits: string[] }>, root: string) {
  const login = async (email: string) => (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email } })).data.token as string;
  const tokens: string[] = [];
  for (const email of ['it@example.test', 'employee@example.test', 'second-employee@example.test']) tokens.push(await login(email));
  const [it, employee, other] = tokens;
  const enrolment = await app.inject({ method: 'POST', url: '/api/terminal/devices/enrollment-tokens', token: it,
    body: { expectedHostname: 'consent.local', platform: hostPlatform, sbuId: 'sbu-tech-001', assignedUserId: 'user-emp-tawsif' } });
  assert.equal(enrolment.status, 201, JSON.stringify(enrolment.data));
  const agent = await DeviceAgentClient.enroll({ apiBaseUrl: 'http://127.0.0.1:4000', enrollmentToken: enrolment.data.enrollmentToken,
    hostname: 'consent.local', platform: hostPlatform, transport: new InProcess(app), tempRootDir: path.join(root, 'agent-tmp') });
  const deviceId = agent.getIdentity().deviceId;
  process.env.AIIT_SCOPED_RUNBOOK_ACTIVATION = `${repair}@1.0.0@${deviceId}`;
  const medium = incidentFor(deviceId, 'MEDIUM');
  const high = incidentFor(deviceId, 'HIGH');
  await plant(deviceId, [medium, high]);
  const call = (method: string, incident: string, route: string, token = employee, body: unknown = {}) =>
    app.inject({ method, url: `/api/device-health/incidents/${incident}/${route}`, token, body });

  // Detect: the owner sees one available safe fix; the HIGH incident is IT-only.
  const health = await app.inject({ method: 'GET', url: '/api/device-health', token: employee });
  assert.equal(health.status, 200, JSON.stringify(health.data));
  const incidents = health.data.items.find((d: { deviceId: string }) => d.deviceId === deviceId).proactiveIncidents;
  assert.equal(incidents.find((i: { id: string }) => i.id === medium.id).safeFix.state, 'AVAILABLE');
  assert.equal(incidents.find((i: { id: string }) => i.id === high.id).safeFix.state, 'IT_ONLY');
  assert.equal(incidents.find((i: { id: string }) => i.id === medium.id).safeFix.repairAuthorized, false);

  // Deny: HIGH severity, another employee, IT staff on someone else's device.
  assert.equal((await call('POST', high.id, 'prepare-safe-fix')).data.error.code, 'SEVERITY_REQUIRES_IT');
  assert.equal((await call('POST', medium.id, 'prepare-safe-fix', other)).status, 404);
  assert.equal((await call('POST', medium.id, 'prepare-safe-fix', it)).status, 404);
  assert.equal((await call('POST', medium.id, 'consent-fix', employee, { manifestDigest: '0'.repeat(64), consentNonce: 'a'.repeat(48) })).data.error.code, 'PREVIEW_REQUIRED');

  // Ask permission: a signed read-only dry run produces the preview and digest.
  const prepared = await call('POST', medium.id, 'prepare-safe-fix');
  assert.equal(prepared.status, 202, JSON.stringify(prepared.data));
  assert.equal(prepared.data.safeFix.state, 'PREPARING');
  const nonce = prepared.data.consentNonce as string;
  await agent.pollOnce();
  const ready = (await call('GET', medium.id, 'safe-fix')).data.safeFix;
  assert.equal(ready.state, 'READY', JSON.stringify(ready));
  assert.match(ready.manifestDigest, /^[a-f0-9]{64}$/);
  assert.ok(ready.wontTouch.includes('No personal files or passwords will be touched.'));
  assert.ok(fs.readdirSync(path.join(root, scope)).length === 1, 'the preview changes nothing');

  // Tampered digest or nonce is refused and audited; nothing is queued.
  assert.equal((await call('POST', medium.id, 'consent-fix', employee, { manifestDigest: 'f'.repeat(64), consentNonce: nonce })).data.error.code, 'MANIFEST_MISMATCH');
  assert.equal((await call('POST', medium.id, 'consent-fix', employee, { manifestDigest: ready.manifestDigest, consentNonce: 'b'.repeat(48) })).data.error.code, 'CONSENT_NONCE_INVALID');
  assert.equal((await call('POST', medium.id, 'consent-fix', other, { manifestDigest: ready.manifestDigest, consentNonce: nonce })).status, 404);

  // Auto-fix: one explicit approval, exactly one dispatch.
  const consent = await call('POST', medium.id, 'consent-fix', employee, { manifestDigest: ready.manifestDigest, consentNonce: nonce });
  assert.equal(consent.status, 202, JSON.stringify(consent.data));
  assert.equal(consent.data.safeFix.state, 'RUNNING');
  assert.ok(Date.parse(consent.data.safeFix.consentExpiresAt) - Date.now() <= 15 * 60_000);
  assert.equal((await call('POST', medium.id, 'consent-fix', employee, { manifestDigest: ready.manifestDigest, consentNonce: nonce })).data.error.code, 'CONSENT_ALREADY_USED');
  await agent.pollOnce();
  assert.equal(fs.readdirSync(path.join(root, scope)).length, 0, 'the reviewed cache was quarantined');
  assert.equal(fs.readdirSync(path.join(root, scope + '.quarantine')).length, 1, 'reversible');

  // Verify: a separate read-only readback job decides the outcome.
  assert.equal((await call('GET', medium.id, 'safe-fix')).data.safeFix.state, 'VERIFYING');
  await agent.pollOnce();
  const fixed = (await call('GET', medium.id, 'safe-fix')).data.safeFix;
  assert.equal(fixed.state, 'FIXED');
  const confirmed = await call('POST', medium.id, 'safe-fix/feedback', employee, { working: true });
  assert.equal(confirmed.data.safeFix.state, 'CONFIRMED');
  assert.equal(confirmed.data.handoff, null);

  const { jobs, audits } = await read();
  const repairs = jobs.filter(job => job.commandId === repair);
  assert.equal(repairs.length, 1, 'single dispatch');
  assert.equal(repairs[0].status, 'SUCCEEDED');
  assert.equal(repairs[0].policyDecision, 'ALLOWED_USER_CONSENTED');
  assert.equal(jobs.filter(job => job.commandId === 'diag.corporate.cache_verify' && job.status === 'SUCCEEDED').length, 1, 'independent readback');
  for (const action of ['USER_CONSENTED_REPAIR_PREVIEW_REQUESTED', 'USER_CONSENTED_REPAIR_APPROVED', 'USER_CONSENTED_REPAIR_DISPATCHED',
    'USER_CONSENTED_REPAIR_VERIFIED', 'USER_CONSENTED_REPAIR_CONFIRMED_BY_USER', 'USER_CONSENTED_REPAIR_DENIED']) {
    assert.ok(audits.includes(action), action);
  }
  assert.equal(audits.filter(a => a === 'USER_CONSENTED_REPAIR_DISPATCHED').length, 1);
  return { agent, deviceId };
}

test('user-consented fix end to end on the JSON store, plus dispatch-time refusals', { skip: !posix }, async t => {
  const root = cacheRoot(t);
  env(t, { AIIT_USER_CONSENTED_REPAIR_ALLOWLIST: `${repair}@1.0.0`, AIIT_AGENT_SCOPED_ACTIVATION: `${repair}@1.0.0`,
    AIIT_AGENT_CORPORATE_CACHE_ROOT: root, AIIT_SCOPED_RUNBOOK_ACTIVATION: undefined, AIIT_DEV_USER_CONSENT_FIXES: undefined });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-consent-db-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const app = createApiServer(path.join(dir, 'db.json'));
  const plant: Plant = async (deviceId, incidents) => {
    const device = app.store.getState().managedDevices!.find(d => d.id === deviceId)!;
    device.capabilities.endpointHealth = healthState(incidents) as never;
    app.store.persist();
  };
  const read = async () => ({ jobs: app.store.getState().terminalExecutionJobs!, audits: app.store.getState().auditLogs.map(row => row.action) });
  const { deviceId } = await consentScenario(app, plant, read, root);

  // Expired consent and a tampered job are refused at dispatch and never reach the agent.
  const state = app.store.getState();
  const device = state.managedDevices!.find(d => d.id === deviceId)!;
  const record = (device.capabilities as unknown as { userConsentedRepairs: { repairJobId: string; consent: { dispatchedAt: string | null; expiresAt: string } }[] }).userConsentedRepairs[0];
  const job = state.terminalExecutionJobs!.find(j => j.id === record.repairJobId)!;
  const entry = { ...getRegistryCommand(repair, '1.0.0')!, enabled: true };
  assert.equal((revalidateUserConsentedDispatch(state, job, device, entry, verifyStorageEvidence) as { code: string }).code, 'CONSENT_ALREADY_DISPATCHED');
  record.consent.dispatchedAt = null;
  record.consent.expiresAt = new Date(Date.now() - 1000).toISOString();
  assert.equal((revalidateUserConsentedDispatch(state, job, device, entry, verifyStorageEvidence) as { code: string }).code, 'CONSENT_EXPIRED');
  record.consent.expiresAt = new Date(Date.now() + 60_000).toISOString();
  assert.equal((revalidateUserConsentedDispatch(state, { ...job, parameters: { ...job.parameters, manifestDigest: 'e'.repeat(64) } }, device, entry, verifyStorageEvidence) as { code: string }).code,
    'CONSENT_BINDING_MISMATCH');
  assert.equal((revalidateUserConsentedDispatch(state, { ...job, id: 'exec-other' }, device, entry, verifyStorageEvidence) as { code: string }).code, 'CONSENT_REQUIRED');
});

test('a failed readback hands the issue to IT Support with context', { skip: !posix }, async t => {
  const root = cacheRoot(t);
  env(t, { AIIT_USER_CONSENTED_REPAIR_ALLOWLIST: `${repair}@1.0.0`, AIIT_AGENT_SCOPED_ACTIVATION: `${repair}@1.0.0`,
    AIIT_AGENT_CORPORATE_CACHE_ROOT: root, AIIT_SCOPED_RUNBOOK_ACTIVATION: undefined });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-consent-fail-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const app = createApiServer(path.join(dir, 'db.json'));
  const login = async (email: string) => (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email } })).data.token as string;
  const it = await login('it@example.test');
  const employee = await login('employee@example.test');
  const enrolment = await app.inject({ method: 'POST', url: '/api/terminal/devices/enrollment-tokens', token: it,
    body: { expectedHostname: 'fail.local', platform: hostPlatform, sbuId: 'sbu-tech-001', assignedUserId: 'user-emp-tawsif' } });
  const agent = await DeviceAgentClient.enroll({ apiBaseUrl: 'http://127.0.0.1:4000', enrollmentToken: enrolment.data.enrollmentToken,
    hostname: 'fail.local', platform: hostPlatform, transport: new InProcess(app), tempRootDir: path.join(root, 'agent-tmp') });
  const deviceId = agent.getIdentity().deviceId;
  process.env.AIIT_SCOPED_RUNBOOK_ACTIVATION = `${repair}@1.0.0@${deviceId}`;
  const incident = incidentFor(deviceId, 'LOW');
  const device = app.store.getState().managedDevices!.find(d => d.id === deviceId)!;
  device.capabilities.endpointHealth = healthState([incident]) as never;
  app.store.persist();
  const call = (method: string, route: string, body: unknown = {}) => app.inject({ method, url: `/api/device-health/incidents/${incident.id}/${route}`, token: employee, body });
  const nonce = (await call('POST', 'prepare-safe-fix')).data.consentNonce;
  await agent.pollOnce();
  const digest = (await call('GET', 'safe-fix')).data.safeFix.manifestDigest;
  assert.equal((await call('POST', 'consent-fix', { manifestDigest: digest, consentNonce: nonce })).status, 202);
  await agent.pollOnce();
  // Something rewrites the quarantine before the independent readback runs.
  const held = path.join(root, scope + '.quarantine');
  fs.writeFileSync(path.join(held, fs.readdirSync(held)[0]), 'changed afterwards');
  await agent.pollOnce();
  const status = (await call('GET', 'safe-fix')).data;
  assert.equal(status.safeFix.state, 'FAILED');
  assert.match(status.handoff.description, /check after the fix did not pass/);
  const feedback = await call('POST', 'safe-fix/feedback', { working: false });
  assert.equal(feedback.data.safeFix.state, 'HANDED_OFF');
  assert.ok(feedback.data.handoff.title.includes(incident.title));
  const audits = app.store.getState().auditLogs.map(row => row.action);
  assert.ok(audits.includes('USER_CONSENTED_REPAIR_FAILED') && audits.includes('USER_CONSENTED_REPAIR_HANDED_OFF'));
});

const skipPg = process.env.DB_REQUIRED !== 'true' && !postgresBinaries() ? 'PostgreSQL initdb unavailable' : !posix;
test('user-consented fix end to end on PostgreSQL (parity)', { skip: skipPg, timeout: 180000 }, async t => {
  const root = cacheRoot(t);
  env(t, { AIIT_USER_CONSENTED_REPAIR_ALLOWLIST: `${repair}@1.0.0`, AIIT_AGENT_SCOPED_ACTIVATION: `${repair}@1.0.0`,
    AIIT_AGENT_CORPORATE_CACHE_ROOT: root, AIIT_SCOPED_RUNBOOK_ACTIVATION: undefined });
  const cluster = await disposablePostgres();
  const client = await connectPostgres({ NODE_ENV: 'test', AUTH_MODE: 'dev_oidc', MAIL_PROVIDER: 'mock', STORAGE_MODE: 'postgres', DATABASE_URL: cluster.url });
  t.after(async () => { await client.$disconnect(); cluster.close(); });
  await importJsonSnapshot(client, runtimeFixture());
  const app = await createPostgresApiServer(client, undefined, undefined, undefined, false) as unknown as AppInstance;
  const plant: Plant = async (deviceId, incidents) => {
    const row = await client.managedDevice.findUniqueOrThrow({ where: { id: deviceId } });
    const capabilities = { ...(row.capabilities as Record<string, unknown>), endpointHealth: healthState(incidents) };
    await client.managedDevice.update({ where: { id: deviceId }, data: { capabilities: capabilities as never } });
  };
  const read = async () => ({
    jobs: (await client.terminalExecutionJob.findMany()).map(job => ({ id: job.id, status: job.status, commandId: job.commandId, policyDecision: job.policyDecision })),
    audits: (await client.auditLog.findMany()).map(row => row.action),
  });
  const { deviceId } = await consentScenario(app, plant, read, root);
  const row = await client.managedDevice.findUniqueOrThrow({ where: { id: deviceId } });
  const stored = (row.capabilities as { userConsentedRepairs: { state: string; nonceHash: string; consent: { dispatchedAt: string } }[] }).userConsentedRepairs[0];
  assert.equal(stored.state, 'CONFIRMED');
  assert.ok(stored.consent.dispatchedAt);
  assert.match(stored.nonceHash, /^[a-f0-9]{64}$/, 'only a hash of the nonce is stored');
});
