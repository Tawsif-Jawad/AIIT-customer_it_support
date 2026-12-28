/** The device agent after network drops, restarts, sleep, a full disk and a month of running. */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createApiServer } from '../apps/api/src/app.ts';
import { signAgentJobEnvelope, hashAgentSecret } from '../apps/api/src/terminal-service.ts';
import { takeAgentLock, waitForAgentLock } from '../apps/worker/src/agent-lock.ts';
import { AgentStatusTracker } from '../apps/worker/src/agent-status.ts';
import {
  collectStorageSignal, createDefaultTelemetryDeps, CREDENTIAL_RENEW_BEFORE_MS, DeviceAgentClient, HttpLoopbackAgentTransport, loadAgentCredentialsFile, MAX_RECONNECT_DELAY_MS,
  nextPollDelay, OfflineTelemetryBuffer, parsePingLatencyMs, parsePingSeries, pingSeries, type AgentTransport,
} from '../apps/worker/src/device-agent.ts';
import { replaceFile } from '../apps/worker/src/replace-file.ts';
import { queryWindows } from '../apps/worker/src/telemetry/windows.ts';

const DAY = 24 * 3600_000;
type Cleanup = { after(fn: () => void | Promise<void>): void };
type Reply = { status: number; data: Record<string, any> };
function temporary(t: Cleanup) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-agent-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A real API with one enrolled agent; `hook` may answer instead of the API or lose an answer. */
async function enrolled(t: Cleanup, telemetry = false) {
  const dir = temporary(t);
  const app = createApiServer(path.join(dir, 'db.json'));
  const token = (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email: 'cto@example.test' } })).data.token as string;
  const issued = await app.inject({ method: 'POST', url: '/api/terminal/devices/enrollment-tokens', token,
    body: { expectedHostname: 'RESILIENT-1', platform: 'macos', sbuId: 'sbu-tech-001', assignedUserId: null, ttlMinutes: 10 } });
  assert.equal(issued.status, 201, JSON.stringify(issued.data));
  const calls: string[] = [];
  const net: { hook: ((route: string, body: any, real: () => Promise<Reply>) => Promise<Reply>) | null } = { hook: null };
  const transport: AgentTransport = { async request(method, route, body, headers) {
    calls.push(route);
    const real = async () => { const r = await app.inject({ method, url: route, body: body as object, headers }); return { status: r.status, data: r.data as Record<string, any> }; };
    return net.hook ? net.hook(route, body, real) : real();
  } };
  const statePath = path.join(dir, 'agent.json');
  let now = Date.now();
  const options = { notifier: null, status: null, enabled: telemetry, now: () => now,
    ...(telemetry ? { intervalMs: 5000, collectorConfig: { networkMode: 'disabled' as const } } : {}) };
  const agent = await DeviceAgentClient.enroll({ apiBaseUrl: 'http://127.0.0.1:4000', enrollmentToken: issued.data.enrollmentToken, hostname: 'RESILIENT-1', platform: 'macos',
    transport, stateFilePath: statePath, telemetryOptions: options });
  const device = () => app.store.getState().managedDevices!.find(item => item.id === agent.getIdentity().deviceId)!;
  return { app, agent, transport, net, calls, statePath, device, options, advance: (ms: number) => { now += ms; }, setNow: (ms: number) => { now = ms; } };
}

test('the pause between connection attempts grows to a limit and returns to normal', () => {
  assert.equal(nextPollDelay(1500, 0), 1500);
  const delays = [1, 2, 3, 4, 5, 50].map(failures => nextPollDelay(1500, failures, 1));
  assert.deepEqual(delays, [3000, 6000, 12000, MAX_RECONNECT_DELAY_MS, MAX_RECONNECT_DELAY_MS, MAX_RECONNECT_DELAY_MS]);
  assert.equal(nextPollDelay(1500, 50, 0), MAX_RECONNECT_DELAY_MS * 0.8);
  assert.equal(nextPollDelay(30_000, 9, 1), 30_000, 'a slower configured interval is kept');
});

test('the loop polls one at a time, slows down while the server is away and recovers by itself', async t => {
  const { agent, net, calls } = await enrolled(t);
  let down = true, active = 0, most = 0;
  net.hook = async (_route, _body, real) => {
    most = Math.max(most, ++active);
    try { await new Promise(resolve => setTimeout(resolve, 5)); if (down) throw new Error('ECONNREFUSED'); return await real(); } finally { active--; }
  };
  calls.length = 0;
  t.after(() => agent.stopLoop());
  agent.startLoop(10); agent.startLoop(10);
  await new Promise(resolve => setTimeout(resolve, 400));
  const failed = calls.length;
  assert.ok(failed >= 3 && failed <= 7, `${failed} attempts in 400 ms`);
  down = false;
  await new Promise(resolve => setTimeout(resolve, 700));
  assert.ok(calls.length > failed + 10, 'back to the normal pace');
  assert.equal(most, 1);
  agent.stopLoop();
  const stopped = calls.length;
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.ok(calls.length <= stopped + 1);
});

test('the credential is renewed long before it expires, so a computer does not drop off after 30 days', async t => {
  const { agent, calls, statePath, device, advance } = await enrolled(t);
  const first = agent.getIdentity();
  await agent.pollOnce();
  assert.ok(!calls.includes('/api/terminal/agent/rotate-credential'), 'a fresh credential is left alone');
  advance(30 * DAY - CREDENTIAL_RENEW_BEFORE_MS + 60_000);
  assert.equal((await agent.pollOnce()).heartbeatOk, true);
  assert.notEqual(agent.getIdentity().credentialId, first.credentialId);
  assert.equal(device().credentialId, agent.getIdentity().credentialId);
  const saved = loadAgentCredentialsFile(statePath);
  assert.equal(saved.credentialId, device().credentialId);
  assert.equal(saved.pendingRenewal, undefined);
  assert.equal((await agent.pollOnce()).heartbeatOk, true);
});

for (const [name, arrives] of [['before the server got the request', false], ['after the server had renewed', true]] as const) {
  test(`a renewal cut off ${name} is finished after a restart`, async t => {
    const { agent, net, transport, statePath, device, options, advance } = await enrolled(t);
    net.hook = async (route, _body, real) => {
      if (!route.endsWith('/rotate-credential')) return real();
      if (arrives) await real();
      throw new Error('ECONNRESET');
    };
    advance(15 * DAY);
    await agent.pollOnce();
    const saved = loadAgentCredentialsFile(statePath);
    assert.ok(saved.pendingRenewal);
    assert.equal(device().credentialId === saved.pendingRenewal.credentialId, arrives);
    net.hook = null;
    const restarted = new DeviceAgentClient(saved, transport, undefined, statePath, undefined, options);
    assert.equal((await restarted.pollOnce()).heartbeatOk, true);
    assert.equal(device().credentialId, saved.pendingRenewal.credentialId);
    assert.equal((await restarted.pollOnce()).heartbeatOk, true);
    assert.equal(loadAgentCredentialsFile(statePath).pendingRenewal, undefined);
  });
}

test('the server refuses a malformed, foreign or unauthenticated renewal', async t => {
  const { app, agent, statePath, device } = await enrolled(t);
  const saved = loadAgentCredentialsFile(statePath);
  const headers = { 'x-agent-device-id': saved.deviceId, 'x-agent-credential-id': saved.credentialId, 'x-agent-secret': saved.credentialSecret };
  const good = { credentialId: 'agcred_00000000-0000-4000-8000-000000000001', credentialSecret: 'agsec_' + 'a'.repeat(64) };
  const send = (body: object, used = headers) => app.inject({ method: 'POST', url: '/api/terminal/agent/rotate-credential', body, headers: used });
  for (const bad of [{ credentialId: 'x', credentialSecret: 'y' }, { credentialId: good.credentialId }, { ...good, credentialSecret: 'agsec_short' }, { ...good, credentialId: 7 }]) assert.equal((await send(bad)).status, 400);
  assert.equal((await send(good, { ...headers, 'x-agent-secret': 'agsec_' + 'b'.repeat(64) })).status, 401);
  assert.equal(device().credentialId, agent.getIdentity().credentialId);
  app.store.getState().managedDevices!.push({ ...device(), id: 'other-device', credentialId: good.credentialId });
  app.store.persist();
  assert.equal((await send(good)).status, 400, 'the id of another device');
});

test('a removed computer is told once to connect again', async t => {
  const { app, agent, transport, statePath, options } = await enrolled(t);
  const file = path.join(path.dirname(statePath), 'status.json');
  const status = new AgentStatusTracker({ file, hostname: 'RESILIENT-1', platform: 'macos' });
  const watched = new DeviceAgentClient(loadAgentCredentialsFile(statePath), transport, undefined, statePath, undefined, { ...options, status });
  app.terminalService.revokeDevice(app.store.getState(), agent.getIdentity().deviceId, 'left the company');
  app.store.persist();
  t.mock.method(console, 'error', () => {});
  for (let i = 0; i < 2; i++) assert.equal((await watched.pollOnce()).heartbeatOk, false);
  assert.ok(!fs.existsSync(file) || JSON.parse(fs.readFileSync(file, 'utf8')).latestEvent === null, 'not for one bad answer');
  for (let i = 0; i < 3; i++) await watched.pollOnce();
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.match(saved.latestEvent.title, /connected again/);
  assert.equal(saved.posture, 'OFFLINE');
});

test('a lost telemetry answer or a wrong clock does not block later health readings', async t => {
  const saved = process.env.AIIT_PROACTIVE_MONITORING;
  t.after(() => { if (saved === undefined) delete process.env.AIIT_PROACTIVE_MONITORING; else process.env.AIIT_PROACTIVE_MONITORING = saved; });
  process.env.AIIT_PROACTIVE_MONITORING = '1';
  const { agent, net, advance, setNow } = await enrolled(t, true);
  const start = Date.now();
  setNow(start - 60_000);
  await agent.collectTelemetrySample();
  // Received by the server, but the answer is lost.
  net.hook = async (_route, _body, real) => { await real(); throw new Error('ECONNRESET'); };
  assert.equal((await agent.flushTelemetryBuffer()).ok, false);
  net.hook = null;
  advance(10_000);
  await agent.collectTelemetrySample();
  assert.deepEqual(await agent.flushTelemetryBuffer(), { sentCount: 1, remainingCount: 0, ok: true });
  // One reading from a clock that was an hour ahead, then a good one.
  setNow(start + 3600_000);
  await agent.collectTelemetrySample();
  setNow(start - 20_000);
  await agent.collectTelemetrySample();
  assert.deepEqual(await agent.flushTelemetryBuffer(), { sentCount: 1, remainingCount: 0, ok: true });
  // A server problem keeps everything.
  advance(5000);
  await agent.collectTelemetrySample();
  net.hook = async () => ({ status: 503, data: {} });
  assert.deepEqual(await agent.flushTelemetryBuffer(), { sentCount: 0, remainingCount: 1, ok: false });
});

test('a finished command is reported until the server has it, and is never run twice', async t => {
  const { agent, net, statePath, calls } = await enrolled(t);
  agent.retryDelayMs = 1;
  const saved = loadAgentCredentialsFile(statePath);
  let runs = 0;
  (agent as any).executeCommand = async () => { runs++; return { exitCode: 0, signal: null, durationMs: 1, stdout: 'ok', stderr: '', timedOut: false, cancelled: false }; };
  const envelope = (jobId: string, commandId = 'diag.system.os_info') => signAgentJobEnvelope({ jobId, nonce: `nonce-${jobId}-0001`, deviceId: saved.deviceId, sbuId: 'sbu-tech-001', commandId,
    commandVersion: '1.0.0', validatedParams: {}, attemptNumber: 1, issuedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 60_000).toISOString(),
    maxExecutionTimeMs: 5000, maxOutputBytes: 1000 } as never, hashAgentSecret(saved.credentialSecret));
  const reports: Record<string, any>[] = [];
  let failures = 3;
  net.hook = async (route, body, real) => {
    if (!route.endsWith('/complete')) return real();
    if (failures-- > 0) { if (failures === 1) return { status: 503, data: {} }; throw new Error('ECONNRESET'); }
    reports.push(body); return { status: 200, data: {} };
  };
  calls.length = 0;
  assert.equal((await agent.executeSignedEnvelope(envelope('job-1'))).executedJobId, 'job-1');
  assert.deepEqual([runs, reports.length, reports[0]!.exitCode], [1, 1, 0]);
  (agent as any).executeCommand = async () => { throw new Error('parameter refused'); };
  await agent.executeSignedEnvelope(envelope('job-2'));
  assert.equal(reports[1]!.exitCode, 126);
  assert.match(reports[1]!.stderr, /parameter refused/);
  assert.equal((agent as any).activeAbortControllers.size, 0);
  failures = 2;
  await agent.executeSignedEnvelope(envelope('job-3', 'diag.unknown'));
  assert.match(reports[2]!.stderr, /unsupported or disabled/, 'a refusal is reported just as reliably');
});

test('a full disk or a busy file does not stop monitoring or leave files behind', t => {
  const dir = temporary(t), file = path.join(dir, 'buffer.json');
  const buffer = new OfflineTelemetryBuffer({ filePath: file });
  const reading = () => ({ schemaVersion: '1.0' as const, sampledAt: new Date().toISOString(), buffered: false, platform: 'macos' as const, agentVersion: '1.2.0', signals: {} });
  buffer.enqueue(reading());
  t.mock.method(fs, 'fsyncSync', () => { throw Object.assign(new Error('no space'), { code: 'ENOSPC' }); });
  buffer.enqueue(reading());
  t.mock.restoreAll();
  assert.equal(buffer.size(), 2);
  assert.deepEqual(fs.readdirSync(dir), ['buffer.json']);

  const from = path.join(dir, 'new.tmp'), to = path.join(dir, 'target');
  let tries = 0;
  fs.writeFileSync(from, 'new'); fs.writeFileSync(to, 'old');
  replaceFile(from, to, (a, b) => { if (++tries < 3) throw Object.assign(new Error('busy'), { code: 'EPERM' }); fs.renameSync(a, b); });
  assert.deepEqual([tries, fs.readFileSync(to, 'utf8')], [3, 'new']);
  fs.writeFileSync(from, 'newer');
  assert.throws(() => replaceFile(from, to, () => { throw Object.assign(new Error('full'), { code: 'ENOSPC' }); }), /full/);
  assert.deepEqual([fs.existsSync(from), fs.readFileSync(to, 'utf8')], [false, 'new']);
});

test('one agent per enrollment: a second waits, and a crashed one leaves nothing in the way', async t => {
  const state = path.join(temporary(t), 'agent.json'), lock = state + '.lock';
  const release = takeAgentLock(state)!;
  assert.ok(release);
  assert.equal(takeAgentLock(state), null);
  assert.equal(await waitForAgentLock(state, 30), null);
  release();
  assert.equal(fs.existsSync(lock), false);
  fs.writeFileSync(lock, '2147480000 gone'); // a process that has ended
  takeAgentLock(state)!();
  fs.writeFileSync(lock, `${process.pid} reused`); // the id now belongs to another program
  assert.equal(takeAgentLock(state), null);
  takeAgentLock(state, Date.now() + 61_000)!();
});

test('two agent processes with one credential file: only one connects', { timeout: 20_000 }, async t => {
  const state = path.join(temporary(t), 'agent.json');
  let beats = 0;
  const server = http.createServer((_req, res) => { beats++; res.setHeader('content-type', 'application/json'); res.end('{}'); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  fs.writeFileSync(state, JSON.stringify({ apiBaseUrl: '', deviceId: 'd', hostname: 'h', platform: 'macos', credentialId: 'c', credentialSecret: 's', jobVerificationKeyHex: '00' }), { mode: 0o600 });
  const children: ChildProcess[] = [];
  t.after(() => { for (const child of children) child.kill('SIGKILL'); server.closeAllConnections(); return new Promise<void>(resolve => server.close(() => resolve())); });
  const start = async (event: string) => {
    const child = spawn(process.execPath, ['apps/worker/src/agent-cli.ts'], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, AIIT_AGENT_STATE: state, AIIT_AGENT_TELEMETRY: '0', AIIT_AGENT_POLL_MS: 'fast',
      AIIT_API_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, AIIT_ENROLLMENT_TOKEN: '' } });
    children.push(child);
    let text = '';
    await new Promise<void>((resolve, reject) => { child.stdout!.on('data', chunk => { text += chunk; if (text.includes(event)) resolve(); }); child.once('exit', () => reject(new Error(text))); });
    return child;
  };
  const first = await start('DEVICE_AGENT_RUNNING');
  await start('DEVICE_AGENT_WAITING');
  first.kill('SIGKILL');
  await new Promise<void>(resolve => { let text = ''; children[1]!.stdout!.on('data', chunk => { text += chunk; if (text.includes('DEVICE_AGENT_RUNNING')) resolve(); }); });
  assert.ok(beats >= 1 && beats < 20, `${beats} polls: an invalid interval must not become a busy loop`);
});

test('Windows readings survive translated ping text, UTF-8 names and a query that timed out', async () => {
  const german = 'Antwort von 192.168.0.1: Bytes=32 Zeit=12ms TTL=64\r\nAntwort von 192.168.0.1: Bytes=32 Zeit<1ms TTL=64\r\nPakete: Gesendet = 2, Empfangen = 2, Verloren = 0 (0% Verlust),\r\n    Minimum = 1ms, Maximum = 12ms, Mittelwert = 6ms\r\n';
  assert.deepEqual(parsePingSeries(german).samplesMs, [12, 1]);
  assert.equal(parsePingLatencyMs('Réponse de 10.0.0.1 : octets=32 temps=7 ms TTL=64'), 7);
  const deps = (stdout: string, exitCode = 0) => createDefaultTelemetryDeps('windows', 0, { execCommand: async (_bin, args) => { seen.push(args.join(' ')); return { exitCode, stdout, stderr: '' }; } });
  const seen: string[] = [];
  const ping = await pingSeries(deps(german), '192.168.0.1', 2);
  assert.deepEqual([ping.reachable, ping.lossPercent], [true, 0]);
  assert.deepEqual(await queryWindows(deps('\uFEFF{"Name":"অফিস"}'), 'x'), { Name: 'অফিস' });
  assert.match(seen.at(-1)!, /OutputEncoding=\[Text\.Encoding\]::UTF8/);
  await assert.rejects(collectStorageSignal(deps('', 1), {}), /NO_VOLUME_READING/);
});

test('an answer that breaks off is an error, not an empty success', async t => {
  const server = http.createServer((_req, res) => { res.writeHead(200, { 'content-length': '100' }); res.write('{'); setTimeout(() => res.destroy(), 10); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  await assert.rejects(new HttpLoopbackAgentTransport(`http://127.0.0.1:${(server.address() as AddressInfo).port}`).request('GET', '/'));
});
