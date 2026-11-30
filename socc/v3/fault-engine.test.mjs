import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFaultEngine } from './fault-engine.mjs';
import { V3_FAULT_CATALOG } from './fault-catalog.mjs';

function makeHarness({ failActiveVerify = false, failRecoveryVerify = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'socc-v3-unit-'));
  let state = { paused: false, v3Faults: {} };
  let imapBlocked = false;
  let diskFull = false;

  const vzAdapter = {
    configured: true,
    async status() {
      return {
        ok: true,
        data: {
          infraVm: { ready: true, pid: 1001, vcpus: 2, memoryMiB: 768, snapshot: { mailProcessRunning: true, directoryProcessRunning: true, systemHealth: { applicationProcessRunning: true }, endpoints: [] } },
          router: { ok: true, dhcpRunning: true, dhcpLeases: [], activeV3Faults: imapBlocked ? [{ id: 'active' }] : [], nftablesTables: ['table inet office'] },
          employeeVm: { enabled: true, ready: true, provisioned: true, pid: 1002, vcpus: 1, memoryMiB: 768, status: { network: { ipAddress: '10.220.17.2', gatewayReachable: true, avgRttMs: 0.6, packetLossPercent: 0, dnsResolvedMail: true, intranetHttpReachable: true }, activeEndpointFaults: [] } },
          windowsVm: { enabled: false, status: 'UNSUPPORTED', reason: 'No Windows ARM image' },
        },
      };
    },
    async workstationAction(body) {
      if (body.action === 'status') {
        return {
          status: 200,
          ok: true,
          data: {
            ok: true,
            network: { gatewayReachable: true, avgRttMs: 0.5, packetLossPercent: 0, dnsResolvedMail: true, intranetHttpReachable: true },
            metrics: { cpuBusyPercent: 2, memoryAvailableKiB: 350000, memoryPinnedBytes: 0, companionAppRunning: true, testDiskFreeBytes: diskFull ? 0 : 2097152 },
          },
        };
      }
      if (body.action === 'mail-probe') {
        return {
          status: 200,
          ok: true,
          data: { data: { dns: true, network: true, smtp: true, imap: !imapBlocked, smtpAuth: true, imapAuth: imapBlocked ? null : true, received: true } },
        };
      }
      if (body.action === 'mail-sync') {
        return { status: 200, ok: true, data: imapBlocked ? { ok: false, errorCode: 'CONNECTION_REFUSED' } : { ok: true, count: 1, messages: [] } };
      }
      if (body.action === 'fault-apply' && body.kind === 'disk-full') {
        if (!failActiveVerify) diskFull = true;
        return { status: 200, ok: true, data: { ok: true } };
      }
      if (body.action === 'fault-restore') {
        if (!failRecoveryVerify) diskFull = false;
        return { status: 200, ok: true, data: { ok: true } };
      }
      return { status: 200, ok: true, data: { ok: true } };
    },
    async routerAction(body) {
      if (body.action === 'probe-endpoint') {
        return {
          status: 200,
          ok: true,
          data: { ok: true, pingReachable: true, packetLossPercent: 0, avgRttMs: 0.8, dnsMailResolved: true, httpReachable: true, mail: { smtp: true, imap: true, smtpAuth: true, imapAuth: true } },
        };
      }
      if (body.action === 'inject') {
        if (!failActiveVerify) imapBlocked = true;
        return { status: 200, ok: true, data: { ok: true } };
      }
      if (body.action === 'rollback') {
        if (!failRecoveryVerify) imapBlocked = false;
        return { status: 200, ok: true, data: { ok: true } };
      }
      return { status: 200, ok: true, data: { ok: true } };
    },
    async emergencyRestore() {
      imapBlocked = false;
      diskFull = false;
      return { status: 200, ok: true, data: { ok: true } };
    },
    async enterpriseProbe() {
      return { status: 200, ok: true, data: { data: { available: true, locked: false, authenticated: true } } };
    },
  };

  const routerAdapter = {
    injectRule: args => vzAdapter.routerAction({ action: 'inject', ...args }),
    rollbackRule: faultId => vzAdapter.routerAction({ action: 'rollback', faultId }),
    emergencyRestore: () => vzAdapter.emergencyRestore(),
  };

  const dockerAdapter = {
    async inspect() {
      return { available: false, daemonRunning: false, mode: 'native-vz-active', reason: 'Docker not installed' };
    },
  };

  const engine = createFaultEngine({
    vzAdapter,
    routerAdapter,
    dockerAdapter,
    dataDir: dir,
    getState: () => state,
    change: fn => { const next = structuredClone(state); fn(next); state = next; },
    fail: (code, msg) => { throw Object.assign(new Error(msg), { status: code }); },
  });

  return { engine, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test('SOCC 3.0 catalog defines all required metadata fields across all 4 priority tiers', () => {
  assert.ok(V3_FAULT_CATALOG.length >= 17);
  for (const def of V3_FAULT_CATALOG) {
    for (const field of ['faultId', 'category', 'name', 'supportedTargetType', 'requiredCapabilities', 'supportedOs', 'preconditions', 'expectedSymptoms', 'scopeAndImpact', 'maxDurationSeconds', 'riskClassification', 'auditInfo']) {
      assert.ok(def[field] !== undefined, `Missing ${field} on ${def.faultId}`);
    }
  }
});

test('SOCC 3.0 fault lifecycle: verified ACTIVE, idempotent replay, conflict rejection, and verified RESOLVED', async () => {
  const { engine, cleanup } = makeHarness();
  try {
    const res1 = await engine.injectFault({
      faultId: 'FAULT-MAIL-INCOMING-001',
      target: 'employee-001',
      durationSeconds: 120,
      idempotencyKey: 'idem-mail-001',
    });
    assert.equal(res1.status, 201);
    assert.equal(res1.fault.state, 'ACTIVE');
    assert.deepEqual(res1.fault.history.map(h => h.state), ['DRAFT', 'VALIDATED', 'INJECTING', 'ACTIVE']);

    // Idempotent duplicate request returns existing fault without re-injecting
    const dup = await engine.injectFault({
      faultId: 'FAULT-MAIL-INCOMING-001',
      target: 'employee-001',
      idempotencyKey: 'idem-mail-001',
    });
    assert.equal(dup.idempotentReplay, true);
    assert.equal(dup.fault.instanceId, res1.fault.instanceId);

    // Conflicting fault on same target is rejected
    await assert.rejects(
      () => engine.injectFault({ faultId: 'FAULT-NET-DISCONNECT-003', target: 'employee-001' }),
      err => err.status === 409
    );

    // Rollback verifies recovery before reporting RESOLVED
    const rb = await engine.rollbackFault(res1.fault.instanceId, { actor: 'operator', attribution: 'SOCC_OPERATOR_RECOVERY' });
    assert.equal(rb.verified, true);
    assert.equal(rb.fault.state, 'RESOLVED');
    assert.equal(rb.fault.recoveryAttribution, 'SOCC_OPERATOR_RECOVERY');
  } finally {
    cleanup();
  }
});

test('SOCC 3.0 never marks unverified injection ACTIVE and never marks unverified rollback RESOLVED', async () => {
  const unverifiedInj = makeHarness({ failActiveVerify: true });
  try {
    const res = await unverifiedInj.engine.injectFault({ faultId: 'FAULT-MAIL-INCOMING-001', target: 'employee-001' });
    assert.equal(res.fault.state, 'FAILED');
  } finally {
    unverifiedInj.cleanup();
  }

  const unverifiedRb = makeHarness({ failRecoveryVerify: true });
  try {
    const active = await unverifiedRb.engine.injectFault({ faultId: 'FAULT-ENDP-DISK-004', target: 'employee-001' });
    assert.equal(active.fault.state, 'ACTIVE');
    const rb = await unverifiedRb.engine.rollbackFault(active.fault.instanceId);
    assert.equal(rb.verified, false);
    assert.equal(rb.fault.state, 'ROLLBACK_FAILED');
  } finally {
    unverifiedRb.cleanup();
  }
});

test('SOCC 3.0 marks Windows/Outlook scenarios UNSUPPORTED rather than substituting Linux results', async () => {
  const { engine, cleanup } = makeHarness();
  try {
    const win = await engine.injectFault({ faultId: 'FAULT-WIN-OUTLOOK-001', target: 'windows-workstation-01' });
    assert.equal(win.status, 422);
    assert.equal(win.fault.state, 'UNSUPPORTED');
  } finally {
    cleanup();
  }
});
