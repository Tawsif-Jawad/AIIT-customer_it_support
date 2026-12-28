/** No request, however malformed, may cause an unhandled 500, a hang or a crash: every documented route × role × hostile body. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createApiServer, createServer, LOCAL_ANSWER_LIMIT_MS } from '../apps/api/src/app.ts';
import { EnterpriseDataStore } from '../apps/api/src/store.ts';
import { createWebServer } from '../apps/web/src/server.ts';

type Cleanup = { after(fn: () => void | Promise<void>): void };
function temporary(t: Cleanup) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-robust-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'db.json');
}
async function listen(t: Cleanup, server: http.Server) {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); return new Promise<void>(resolve => server.close(() => resolve())); });
  return (server.address() as net.AddressInfo).port;
}
/** A raw request line, exactly as an attacker can send it. */
const raw = (port: number, target: string) => new Promise<string>((resolve, reject) => {
  const socket = net.connect(port, '127.0.0.1', () => socket.write(`GET ${target} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`));
  let text = '';
  socket.on('data', chunk => { text += chunk; }).on('end', () => resolve(text)).on('error', reject);
  socket.setTimeout(5000, () => socket.destroy(new Error('no answer to ' + target)));
});

const long = 'x'.repeat(6000);
const hostile = (value: unknown) => Object.fromEntries([
  'email', 'token', 'language', 'message', 'history', 'title', 'description', 'serviceCategoryId', 'severity', 'customFormPayload', 'status', 'notes', 'body',
  'isInternal', 'reason', 'decision', 'decisionNotes', 'assigneeId', 'expectedStatus', 'expectedUpdatedAt', 'fileName', 'mimeType', 'contentBase64', 'action', 'commandId',
  'commandVersion', 'parameters', 'params', 'kind', 'deviceId', 'ticketId', 'hostname', 'expectedHostname', 'platform', 'sbuId', 'sbuCode', 'roleName', 'displayName', 'active',
  'items', 'envelopes', 'output', 'chunks', 'exitCode', 'manifestDigest', 'consentNonce', 'working', 'content', 'category', 'tags', 'sbuScope', 'slug', 'enrollmentToken',
  'slaResponseMinutes', 'slaResolutionMinutes', 'responseMinutes', 'resolutionMinutes', 'executionMode', 'idempotencyKey', 'assignedUserId', 'assetId', 'justification', 'signature',
].map(key => [key, value]));
const bodies = [{}, hostile(null), hostile(7), hostile(''), hostile([null]), hostile({ __proto__: null, constructor: { a: 1 } }), hostile(long), hostile('2026-01-01T00:00:00.000Z')];

test('every documented route answers hostile input with a clean 4xx or a success, for every role', { timeout: 110_000 }, async t => {
  const saved = process.env.API_RATE_LIMIT;
  process.env.API_RATE_LIMIT = '100000';
  t.after(() => { if (saved === undefined) delete process.env.API_RATE_LIMIT; else process.env.API_RATE_LIMIT = saved; });
  const app = createApiServer(temporary(t));
  const errors: string[] = [];
  const seen = { count: 0 };
  const spec = (await app.inject({ method: 'GET', url: '/api/openapi.json' })).data.paths as Record<string, Record<string, unknown>>;
  const state = app.store.getState();
  const ids = ['missing', state.tickets[0]!.id, state.assets[0]!.id, state.approvals[0]!.id];
  const routes = Object.entries(spec).flatMap(([route, methods]) => Object.keys(methods).map(method => [method.toUpperCase(), route] as const));
  // Routes that are not in the OpenAPI document.
  routes.push(...([['POST', '/api/ai/ask'], ['POST', '/api/auth/language'], ['GET', '/api/connectors/ad/lookup'], ['POST', '/api/infra/dry-run'], ['GET', '/api/infra/operations'],
    ['GET', '/api/infra/status'], ['POST', '/api/infra/operations/{id}/approve'], ['POST', '/api/infra/operations/{id}/rollback'], ['GET', '/api/notifications'], ['GET', '/api/ready'],
    ['GET', '/api/terminal/autonomous-authorizations'], ['POST', '/api/approvals/{id}/revoke'], ['POST', '/api/automation-runs/{id}/cancel'], ['PATCH', '/api/sla/policies/LOW'],
    ['POST', '/api/device-health/incidents/pinc-00000000-0000-4000-8000-000000000001/consent-fix'], ['POST', '/api/terminal/incidents/{id}/repair-request'],
    ['POST', '/api/tickets/{id}/secure-enrollment'], ['POST', '/api/live-enterprise/directory'], ['POST', '/api/auth/logout']] as const));
  assert.ok(routes.length > 60, `${routes.length} routes`);
  for (const email of [null, 'employee@example.test', 'it@example.test', 'cto@example.test']) {
    const sign = async () => email ? (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email } })).data.token as string : undefined;
    let token = await sign();
    for (const [method, route] of routes) {
      if (route.endsWith('/stream')) continue;
      const urls = route.includes('{') ? ids.map(id => route.replace(/\{[^}]+\}/g, id)) : [route, route + '?page=x&pageSize=-1&limit=NaN&status=%00&search=%27'];
      for (const url of urls) for (const body of method === 'GET' ? [undefined] : bodies) {
        const result = await app.inject({ method, url, token, body });
        seen.count++;
        const code = result.data?.error?.code;
        if (result.status >= 500 && !/_(DISABLED|CONFIGURED|UNAVAILABLE)$/.test(code ?? '')) {
          errors.push(`${email} ${method} ${url} ${JSON.stringify(body)?.slice(0, 60)} → ${result.status} ${code}`);
        }
      }
      if (route === '/api/auth/logout') token = await sign();
    }
  }
  assert.deepEqual(errors.slice(0, 40), [], `${errors.length} server errors in ${seen.count} requests`);
});

test('one wrong field in an otherwise valid request is a clean 4xx, never a 500', { timeout: 60_000 }, async t => {
  const saved = process.env.API_RATE_LIMIT;
  process.env.API_RATE_LIMIT = '100000';
  t.after(() => { if (saved === undefined) delete process.env.API_RATE_LIMIT; else process.env.API_RATE_LIMIT = saved; });
  const app = createApiServer(temporary(t));
  const login = async (email: string) => (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email } })).data.token as string;
  const [employee, it, cto] = [await login('employee@example.test'), await login('it@example.test'), await login('cto@example.test')];
  const ticket = (await app.inject({ method: 'POST', url: '/api/tickets', token: employee, body: { title: 'Outlook does not connect', description: 'Outlook does not connect to mail on my laptop.',
    serviceCategoryId: 'cat-outlook-config', customFormPayload: { osPlatform: 'macOS' }, severity: 'LOW' } })).data.ticket;
  const kb = { title: 'A useful help guide', content: 'Open the settings and follow the numbered steps in order.', category: 'General', tags: ['one'], sbuScope: ['SBU-TECH'], status: 'DRAFT' };
  const cases: [string, string, string, Record<string, unknown>][] = [
    [employee, 'POST', '/api/tickets', { title: 'Printer does not print', description: 'The printer on floor two does not print.', serviceCategoryId: 'cat-outlook-config', customFormPayload: { osPlatform: 'macOS' }, severity: 'LOW' }],
    [employee, 'POST', '/api/ai/ask', { message: 'My laptop is slow', history: [{ role: 'user', text: 'hello', report: { title: 'a', text: 'b' } }], uiLanguage: 'en', categoryHint: 'x', ticketId: ticket.id }],
    [employee, 'POST', `/api/tickets/${ticket.id}/comments`, { body: 'More details here', isInternal: false }],
    [employee, 'POST', `/api/tickets/${ticket.id}/attachments`, { fileName: 'a.txt', mimeType: 'text/plain', contentBase64: 'aGVsbG8=' }],
    [it, 'POST', `/api/tickets/${ticket.id}/transition`, { status: 'IN_PROGRESS', expectedStatus: 'NEW', expectedUpdatedAt: ticket.updatedAt, notes: 'note' }],
    [it, 'POST', `/api/tickets/${ticket.id}/assign`, { assigneeId: 'user-it', expectedUpdatedAt: ticket.updatedAt }],
    [it, 'POST', `/api/tickets/${ticket.id}/escalate-cto`, { reason: 'Several departments are affected' }],
    [cto, 'POST', '/api/admin/users', { email: 'new.person@example.test', displayName: 'New Person', sbuCode: 'SBU-TECH', roleName: 'EMPLOYEE' }],
    [cto, 'POST', '/api/kb', kb],
    [cto, 'POST', '/api/terminal/enrollment-tokens', { expectedHostname: 'PC-1', platform: 'windows', sbuId: 'sbu-tech-001', assignedUserId: null, assetId: null, expiresInMinutes: 15 }],
    [cto, 'POST', '/api/terminal/emergency-stop', { active: false, reason: 'Drill finished', deviceId: 'missing' }],
    [it, 'POST', '/api/terminal/executions', { ticketId: ticket.id, deviceId: 'missing', commandId: 'diag.disk.usage', commandVersion: '1.0.0', parameters: {}, executionMode: 'MODE_B_IT_CONTROLLED', idempotencyKey: 'robust-1' }],
    [it, 'POST', '/api/infra/dry-run', { kind: 'mail.ip_block_unblock', params: { action: 'block', ip: '203.0.113.77', jail: 'postfix', reason: 'robustness test' } }],
    [cto, 'PATCH', '/api/sla/policies/LOW', { responseMinutes: 60, resolutionMinutes: 480 }],
  ];
  const errors: string[] = [];
  for (const [token, method, url, valid] of cases) {
    for (const key of [...Object.keys(valid), 'extra']) for (const wrong of [undefined, null, 0, -1, 1e308, true, '', 'x', long, [], [null], [[]], {}, { a: { b: 1 } }, '\u0000', '\ud800']) {
      const result = await app.inject({ method, url, token, body: { ...valid, [key]: wrong } });
      if (result.status >= 500) errors.push(`${method} ${url} ${key}=${JSON.stringify(wrong)?.slice(0, 40)} → ${result.status} ${result.data?.error?.code}`);
    }
  }
  assert.deepEqual(errors.slice(0, 40), [], `${errors.length} server errors`);
});

test('malformed request targets get 400 from the API and the web server, and both keep running', async t => {
  const app = createApiServer(temporary(t));
  const api = await listen(t, app.server), web = await listen(t, createWebServer(`http://127.0.0.1:${api}`));
  for (const target of ['//', '//evil.example/app', '/\\evil', 'http://', '/api/tickets/%', '/api/tickets/%zz/comments', '/api/approvals/%E0%A4%A', '/api/terminal/executions/%/stream']) {
    for (const [name, port] of [['api', api], ['web', web]] as const) assert.match(await raw(port, target), /^HTTP\/1\.1 (400|404) /, `${name} ${target}`);
  }
  assert.match(await raw(web, '/'), /^HTTP\/1\.1 200 /);
  assert.match(await raw(web, '/api/health'), /^HTTP\/1\.1 200 /);
});

test('an API answer that breaks off ends the browser request instead of crashing or hanging the web server', async t => {
  const api = await listen(t, http.createServer((req, res) => {
    if (req.url === '/api/health') { res.end('{}'); return; }
    res.writeHead(200, { 'content-type': 'application/json', 'content-length': '1000' });
    res.write('{"half":');
    setTimeout(() => res.destroy(), 20);
  }));
  const web = await listen(t, createWebServer(`http://127.0.0.1:${api}`));
  await assert.rejects(fetch(`http://127.0.0.1:${web}/api/tickets`, { signal: AbortSignal.timeout(4000) }).then(response => response.text()), (error: Error) => error.name !== 'TimeoutError');
  assert.equal((await fetch(`http://127.0.0.1:${web}/api/health`)).status, 200);
});

test('a failure outside the request transaction is a 503, not a crash or a silent hang', async t => {
  const file = temporary(t);
  // The probe set-up itself breaks: this runs outside every transaction and handler.
  const app = createServer(() => new EnterpriseDataStore(file), undefined, undefined, undefined, undefined, {
    tier1: { get traceroute(): never { throw new Error('probe set-up failed'); } },
  });
  const port = await listen(t, app.server);
  const token = (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email: 'it@example.test' } })).data.token;
  const lost: unknown[] = [];
  const onLost = (reason: unknown) => { lost.push(reason); };
  process.on('unhandledRejection', onLost);
  t.after(() => { process.off('unhandledRejection', onLost); });
  const ask = async () => {
    const response = await fetch(`http://127.0.0.1:${port}/api/ai/ask`, { method: 'POST', signal: AbortSignal.timeout(4000),
      headers: { authorization: `Bearer ${token}`, origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' }, body: JSON.stringify({ message: 'run a traceroute to 1.1.1.1' }) });
    return [response.status, (await response.json() as { error?: { code: string } }).error?.code];
  };
  assert.deepEqual(await ask(), [503, 'REQUEST_FAILED']);
  app.store.transaction = async () => { throw new Error('disk failed'); };
  for (const [method, route] of [['GET', '/api/infra/operations'], ['POST', '/api/ai/ask'], ['GET', '/api/tickets'], ['GET', '/api/terminal/executions/x/stream']]) {
    const response = await fetch(`http://127.0.0.1:${port}${route}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      ...(method === 'POST' ? { body: JSON.stringify({ message: 'traceroute 1.1.1.1' }) } : {}), signal: AbortSignal.timeout(4000) });
    assert.equal(response.status, 503, route);
    assert.equal((await response.json() as { error: { code: string } }).error.code, 'PERSISTENCE_FAILURE');
  }
  assert.deepEqual(lost, []);
});

test('the background health sweep waits its turn, so it never makes a request fail', async t => {
  const saved = process.env.AIIT_PROACTIVE_DIAGNOSTIC_SBUS;
  process.env.AIIT_PROACTIVE_DIAGNOSTIC_SBUS = 'sbu-tech-001';
  t.after(() => { if (saved === undefined) delete process.env.AIIT_PROACTIVE_DIAGNOSTIC_SBUS; else process.env.AIIT_PROACTIVE_DIAGNOSTIC_SBUS = saved; });
  t.mock.timers.enable({ apis: ['setInterval'] });
  const app = createApiServer(temporary(t));
  const port = await listen(t, app.server);
  const store = app.store as unknown as { transaction(operation: () => Promise<boolean>, scope?: { pathname?: string }): Promise<void> };
  const original = store.transaction.bind(store);
  let active = 0, overlap = 0, sweeps = 0;
  store.transaction = async (operation, scope) => {
    if (scope?.pathname === '/api/terminal/internal-health-sweep') sweeps++;
    overlap = Math.max(overlap, ++active);
    try { await new Promise(resolve => setTimeout(resolve, 15)); return await original(operation, scope); } finally { active--; }
  };
  const requests = [1, 2, 3].map(() => fetch(`http://127.0.0.1:${port}/api/auth/identities`));
  await new Promise(resolve => setTimeout(resolve, 5));
  t.mock.timers.tick(30_000);
  assert.deepEqual((await Promise.all(requests)).map(response => response.status), [200, 200, 200]);
  await fetch(`http://127.0.0.1:${port}/api/auth/identities`);
  assert.equal(sweeps, 1);
  assert.equal(overlap, 1, 'one JSON transaction at a time');
});

test('the local model gives up before the web server and the browser do', () => {
  const web = Number(/proxyReq\.setTimeout\(aiSubmission \? (\d+)/.exec(fs.readFileSync('apps/web/src/server.ts', 'utf8'))?.[1]);
  assert.ok(LOCAL_ANSWER_LIMIT_MS + 1250 < web, `${LOCAL_ANSWER_LIMIT_MS} < ${web}`);
  assert.ok(web <= 45_000);
});
