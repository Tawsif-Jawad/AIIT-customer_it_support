/**
 * AIIT opened at the listed local address (CORS_ORIGIN) while API_PUBLIC_ORIGIN is the tunnel: every step that runs before the
 * request (Tier 1 probes, model preflight, Server Ops) must accept the same origins as the request itself, and no others.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createServer } from '../apps/api/src/app.ts';
import { EnterpriseDataStore } from '../apps/api/src/store.ts';
import { DeterministicMockAIOrchestrator } from '../packages/connectors/src/index.ts';
import type { RuntimeAIOrchestrator } from '../packages/connectors/src/ai-runtime.ts';
import { DryRunDnsAdapter } from '../apps/api/src/infra-adapters/dns-adapter.ts';
import { DryRunMailAdapter } from '../apps/api/src/infra-adapters/mail-adapter.ts';

const PUBLIC = 'https://aiit-demo.example.test', LOCAL = 'http://127.0.0.1:3000';

async function harness(t: { after(fn: () => void): void }, corsOrigin: string | undefined) {
  const saved = [process.env.API_PUBLIC_ORIGIN, process.env.CORS_ORIGIN];
  process.env.API_PUBLIC_ORIGIN = PUBLIC;
  if (corsOrigin === undefined) delete process.env.CORS_ORIGIN; else process.env.CORS_ORIGIN = corsOrigin;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-origin-'));
  t.after(() => {
    for (const [i, key] of ['API_PUBLIC_ORIGIN', 'CORS_ORIGIN'].entries()) if (saved[i] === undefined) delete process.env[key]; else process.env[key] = saved[i];
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const calls = { traces: 0, model: 0 };
  const mock = new DeterministicMockAIOrchestrator() as unknown as RuntimeAIOrchestrator;
  const aiRuntime = new Proxy(mock, { get(target, key) {
    if (key === 'external') return true;
    const value = Reflect.get(target, key);
    if (key === 'converse') return (...args: unknown[]) => { calls.model++; return (value as (...a: unknown[]) => unknown).apply(target, args); };
    return typeof value === 'function' ? value.bind(target) : value;
  } });
  const app = createServer(() => new EnterpriseDataStore(path.join(dir, 'db.json')), undefined, undefined, undefined, undefined, {
    aiRuntime,
    tier1: { traceroute: { platform: 'linux', runner: async () => { calls.traces++; return 'traceroute to 1.1.1.1 (1.1.1.1), 15 hops max\n 1  1.1.1.1  5.0 ms  5.1 ms  5.2 ms\n'; } } },
    infra: { mail: new DryRunMailAdapter(), dns: new DryRunDnsAdapter(), env: { NODE_ENV: 'test' } },
  });
  const cookie = async (email: string) => {
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', body: { email } });
    assert.equal(login.status, 200);
    return `itsupport_session=${login.data.token}`;
  };
  const employee = await cookie('employee@example.test'), it = await cookie('it@example.test');
  const post = (url: string, session: string, origin: string | undefined, body: Record<string, unknown>) =>
    app.inject({ method: 'POST', url, body, headers: { host: '127.0.0.1:4000', cookie: session, ...(origin ? { origin } : {}) } });
  const ask = (origin: string | undefined, message: string) => post('/api/ai/ask', employee, origin, { message, history: [] });
  const dryRun = (origin: string | undefined) => post('/api/infra/dry-run', it, origin,
    { kind: 'mail.ip_block_unblock', params: { action: 'block', ip: '203.0.113.77', jail: 'postfix', reason: 'Origin regression test' } });
  return { calls, ask, dryRun };
}

for (const origin of [LOCAL, PUBLIC]) {
  test(`${origin === LOCAL ? 'listed local' : 'public'} origin: Tier 1 probe, model preflight and Server Ops writes all run`, async t => {
    const h = await harness(t, LOCAL);
    const trace = await h.ask(origin, 'traceroute 1.1.1.1');
    assert.equal(trace.status, 200);
    assert.equal(h.calls.traces, 1, 'the probe ran');
    assert.equal(trace.data.intent, 'TIER1_DIAGNOSTIC');
    assert.match(trace.data.diagnosticReport.text, /1\.1\.1\.1/);
    const guidance = await h.ask(origin, 'Outlook keeps asking for my settings, what should I do?');
    assert.equal(guidance.status, 200);
    assert.equal(h.calls.model, 1, 'the model was asked before the request transaction');
    assert.notEqual(guidance.data.aiRuntime.fallbackReason, 'PREFLIGHT_UNAVAILABLE');
    assert.equal((await h.dryRun(origin)).status, 201);
  });
}

for (const [name, cors, origin] of [
  ['an unlisted origin', LOCAL, 'https://evil.example'],
  ['the same host on another port', LOCAL, 'http://127.0.0.1:3001'],
  ['a missing origin', LOCAL, undefined],
  ['the local address when nothing is listed', undefined, LOCAL],
  ['every origin when CORS_ORIGIN is a wildcard', '*', LOCAL],
  ['a literal * origin with a wildcard', '*', '*'],
] as const) {
  test(`${name} is refused before any probe, model call or server write`, async t => {
    const h = await harness(t, cors);
    for (const response of [await h.ask(origin, 'traceroute 1.1.1.1'), await h.ask(origin, 'Outlook keeps asking for my settings'), await h.dryRun(origin)]) {
      assert.equal(response.status, 403);
      assert.equal(response.data.error.code, 'ORIGIN_DENIED');
    }
    assert.deepEqual(h.calls, { traces: 0, model: 0 });
  });
}
