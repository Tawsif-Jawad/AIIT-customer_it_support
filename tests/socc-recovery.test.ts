import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { createApiServer } from '../apps/api/src/app.ts';
import { configuredSoccRecovery, soccRecoveryNotice } from '../apps/api/src/socc-recovery.ts';

test('account language is validated, private to the signed-in account, and durable in JSON', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aiit-language-'));
  const file = join(dir, 'state.json');
  try {
    const app = createApiServer(file);
    const route = '/api/auth/language';
    const employee = await app.inject({ method: 'POST', url: '/api/auth/login', body: { email: 'employee@example.test' } });
    const token = employee.data.token;
    assert.ok(token);
    assert.equal((await app.inject({ method: 'POST', url: route, body: { language: 'bn' } })).status, 401);
    assert.equal((await app.inject({ method: 'POST', url: route, token, body: { language: 'fr' } })).status, 400);
    assert.equal((await app.inject({ method: 'POST', url: route, token, body: { language: 'bn', userId: 'user-cto-farhana' } })).status, 400);
    assert.equal((await app.inject({ method: 'POST', url: route, token, body: { language: 'bn' } })).status, 200);
    const persisted = createApiServer(file).store.getState().users;
    assert.equal(persisted.find(user => user.email === 'employee@example.test')?.preferredLanguage, 'bn');
    assert.equal(persisted.find(user => user.roleName === 'CTO')?.preferredLanguage, undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('DNS repair notices distinguish verified recovery from the IT Support handoff in both languages', () => {
  assert.match(soccRecoveryNotice(true, false).subject, /has been fixed/);
  assert.match(soccRecoveryNotice(true, true).subject, /ঠিক হয়েছে/);
  assert.match(soccRecoveryNotice(false, false).body, /could not verify.*IT Support/);
  assert.match(soccRecoveryNotice(false, true).body, /নিশ্চিত করতে পারিনি.*আইটি সাপোর্ট/);
});


test('recovery readback rejects stale, unrelated-device and inconsistent evidence', async () => {
  const incidentId = '10000000-0000-0000-0000-000000000000';
  const valid = { stage: 'executed', incidentId, target: 'dns-server', action: 'restart-dns', employeeId: 'employee-001',
    attemptId: '20000000-0000-0000-0000-000000000000', ticketId: 'ticket-1', at: new Date().toISOString(),
    evidence: 'loopback-protocol', incidentCleared: true, serviceReachable: true, verified: true };
  let response: Record<string, unknown> = valid;
  const server = createServer((request, res) => {
    request.resume();
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(response));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const oldPort = process.env.AIIT_SOCC_RECOVERY_PORT;
  const oldToken = process.env.AIIT_SOCC_RECOVERY_TOKEN;
  try {
    process.env.AIIT_SOCC_RECOVERY_PORT = String((server.address() as { port: number }).port);
    process.env.AIIT_SOCC_RECOVERY_TOKEN = 'a'.repeat(64);
    const recovery = configuredSoccRecovery();
    assert.ok(recovery);
    assert.equal(recovery.authorized('b'.repeat(64)), false);
    assert.equal((await recovery.inspect(incidentId))?.stage, 'executed');
    for (const invalid of [
      { at: new Date(Date.now() - 25 * 3600_000).toISOString() },
      { target: 'different-device' },
      { action: 'restart-directory' },
      { serviceReachable: false },
      { incidentCleared: false },
      { incidentId: valid.attemptId },
    ]) {
      response = { ...valid, ...invalid };
      assert.equal(await recovery.inspect(incidentId), null);
    }

    const latency = {
      ...valid, target: 'employee-003-network', action: 'restore-latency',
      employeeId: 'employee-003', evidence: 'linux-netem-http',
      accepted: true, baselineMs: 3, observedMs: 370, recoveredMs: 2,
    };
    response = latency;
    const result = await recovery.inspect(incidentId, 'latency');
    assert.ok(result?.stage === 'executed' && result.verified);
    for (const invalid of [
      { employeeId: 'employee-005' },
      { accepted: false },
      { recoveredMs: 300 },
      { observedMs: 4 },
      { recoveredMs: null },
    ]) {
      response = { ...latency, ...invalid };
      assert.equal(await recovery.inspect(incidentId, 'latency'), null);
    }
    response = { ...latency, verified: false, serviceReachable: false, recoveredMs: 370 };
    const failed = await recovery.inspect(incidentId, 'latency');
    assert.ok(failed?.stage === 'executed' && !failed.verified);

    const healthy = { dns: 2, directHttp: 2, application: 2 };
    const dnsFailure = { dns: 0, directHttp: 2, application: 0 };
    const liveDns = {
      ...latency, target: 'office-dns', action: 'restart-live-dns', evidence: 'linux-endpoint-dns-http',
      probes: { baseline: healthy, before: dnsFailure, after: healthy },
    };
    response = liveDns;
    const service = await recovery.inspect(incidentId, 'live-dns');
    assert.ok(service?.stage === 'executed' && service.verified);
    response = { ...liveDns, probes: { ...liveDns.probes, after: dnsFailure } };
    assert.equal(await recovery.inspect(incidentId, 'live-dns'), null);
    response = { ...response, verified: false, serviceReachable: false, incidentCleared: false };
    const unresolvedService = await recovery.inspect(incidentId, 'live-dns');
    assert.ok(unresolvedService?.stage === 'executed' && !unresolvedService.verified);

  } finally {
    if (oldPort === undefined) delete process.env.AIIT_SOCC_RECOVERY_PORT;
    else process.env.AIIT_SOCC_RECOVERY_PORT = oldPort;
    if (oldToken === undefined) delete process.env.AIIT_SOCC_RECOVERY_TOKEN;
    else process.env.AIIT_SOCC_RECOVERY_TOKEN = oldToken;
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
