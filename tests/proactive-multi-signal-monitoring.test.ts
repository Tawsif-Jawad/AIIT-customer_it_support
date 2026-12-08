/**
 * Comprehensive Unit & Integration Suite for Continuous Multi-Signal Endpoint Health Monitoring
 * & Proactive Notifications (Build-First Step 1).
 *
 * Covers:
 * 1. Modular OS collectors (CPU & runaway process privacy sanitization, Linux/macOS/Windows memory & swap,
 *    storage capacity + inode exhaustion, network gateway & DNS latency, critical services & collector errors,
 *    plus live host collector smoke).
 * 2. Cryptographic telemetry envelopes (`signAgentTelemetryEnvelope`, `verifyAgentTelemetryEnvelope`,
 *    tamper/expiry/skew/cross-device/privacy-shape rejection).
 * 3. Deterministic detection engine: sustained-fault confirmation (N breaches), hysteresis deadband,
 *    incident deduplication, severity escalation, and cooldown noise suppression.
 * 4. Bounded `0600` symlink-safe `OfflineTelemetryBuffer` persistence and reconnect batch flush.
 * 5. End-to-end API ingestion, `OFFLINE` vs `UNHEALTHY` posture distinction, SBU & role isolation,
 *    bilingual employee + same-unit IT alert & recovery notifications, and zero unauthorized repairs.
 */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { createApiServer, type AppInstance } from '../apps/api/src/app.ts';
import {
  ingestSignedTelemetryEnvelopes,
  proactiveMonitoringPolicy,
} from '../apps/api/src/proactive-monitoring.ts';
import {
  DeviceAgentClient,
  OfflineTelemetryBuffer,
  collectCpuSignal,
  collectEndpointTelemetrySnapshot,
  collectMemorySignal,
  collectNetworkSignal,
  collectServiceSignal,
  collectStorageSignal,
  computeCpuUtilizationPercent,
  createDefaultTelemetryDeps,
  parseLaunchctlListOutput,
  parseLinuxMeminfo,
  parseLinuxProcMounts,
  parseLinuxProcNetRouteGateway,
  parseMacOsDefaultGateway,
  parseMacOsMemory,
  parsePingLatencyMs,
  parsePsTopProcessOutput,
  parseResolvConfNameserver,
  parseSystemctlActiveOutput,
  sanitizeProcessExecutableName,
  type AgentTransport,
  type TelemetryCollectorDeps,
} from '../apps/worker/src/device-agent.ts';
import {
  signAgentTelemetryEnvelope,
  validateTelemetryReportShape,
  verifyAgentTelemetryEnvelope,
  type AgentTelemetryReport,
} from '../packages/shared/src/index.ts';

function withProactiveMonitoringEnv(t: TestContext, extra: Record<string, string> = {}) {
  const keys = ['AIIT_PROACTIVE_MONITORING', 'AIIT_PROACTIVE_TELEMETRY_INTERVAL_SECONDS', 'AIIT_PROACTIVE_COOLDOWN_SECONDS', ...Object.keys(extra)];
  const saved = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  process.env.AIIT_PROACTIVE_MONITORING = '1';
  process.env.AIIT_PROACTIVE_TELEMETRY_INTERVAL_SECONDS = '10';
  process.env.AIIT_PROACTIVE_COOLDOWN_SECONDS = '600';
  for (const [k, v] of Object.entries(extra)) process.env[k] = v;
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
}

class InProcessAgentTransport implements AgentTransport {
  private readonly app: AppInstance;
  constructor(app: AppInstance) {
    this.app = app;
  }
  async request(method: 'POST' | 'GET', url: string, body?: unknown, headers?: Record<string, string>) {
    const res = await this.app.inject({ method, url, body, headers });
    return { status: res.status, data: res.data };
  }
}

async function devLogin(app: AppInstance, email: string): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', body: { email } });
  assert.equal(res.status, 200);
  return res.data.token as string;
}

/** The seeded IT administrator belongs to SBU-CORP; add a same-unit IT administrator for the SBU-TECH employee. */
function addTechItAdmin(state: ReturnType<AppInstance['store']['getState']>) {
  const now = new Date().toISOString();
  state.users.push({
    id: 'user-it-tech', email: 'it-tech@example.test', displayName: 'Tech Unit IT Administrator',
    oidcSubject: 'sub-it-tech', sbuId: 'sbu-tech-001', sbuCode: 'SBU-TECH', roleId: 'role-it-admin',
    roleName: 'IT_ADMIN', isActive: true, createdAt: now, updatedAt: now,
  });
}

/** Pins host memory/storage to healthy values so end-to-end tests never depend on the developer machine's real load. */
const HEALTHY_HOST_DEPS: Partial<TelemetryCollectorDeps> = {
  totalmem: () => 16 * 1024 * 1024 * 1024,
  freemem: () => 12 * 1024 * 1024 * 1024,
  statfs: () => ({ bsize: 4096n, blocks: 1_000_000n, bavail: 800_000n, files: 100_000n, ffree: 90_000n }) as never,
};

function makeFakeDeps(overrides: Partial<TelemetryCollectorDeps> = {}): TelemetryCollectorDeps {
  return createDefaultTelemetryDeps('linux', 1_700_000_000_000, {
    now: () => 1_700_000_060_000,
    sleepMs: async () => {},
    cpus: () => [
      { model: 'virt', speed: 2400, times: { user: 900, nice: 0, sys: 50, idle: 50, irq: 0 } },
      { model: 'virt', speed: 2400, times: { user: 920, nice: 0, sys: 40, idle: 40, irq: 0 } },
    ],
    loadavg: () => [3.45, 2.1, 1.5],
    totalmem: () => 16 * 1024 * 1024 * 1024,
    freemem: () => 2 * 1024 * 1024 * 1024,
    hostname: () => 'corp-laptop-01',
    exists: () => false,
    readFile: () => '',
    execCommand: async () => ({ exitCode: 0, stdout: '', stderr: '' }),
    dnsProbe: async () => ({ reachable: true, latencyMs: 4.2 }),
    ...overrides,
  });
}

// ============================================================================
// 1. Modular Collector Unit Tests (CPU, Memory, Storage, Network/DNS, Services)
// ============================================================================

test('CPU collector computes tick utilization and strips paths/arguments from runaway processes', async () => {
  assert.equal(computeCpuUtilizationPercent({ idle: 100, total: 1000 }, { idle: 150, total: 2000 }), 95);
  assert.equal(
    sanitizeProcessExecutableName('/Users/alice/Projects/secret-repo/.venv/bin/python3 --token=xyz /private/doc.pdf'),
    'python3'
  );
  assert.equal(sanitizeProcessExecutableName('C:\\Program Files\\Vendor\\indexer.exe -u admin'), 'indexer.exe');

  const psOutput = [
    '  412  12.4 /usr/sbin/syslogd',
    ' 9821  96.8 /opt/corp/bin/video-encoder --input /home/user/confidential.mp4',
    ' 1022  88.1 /usr/bin/node server.js',
  ].join('\n');
  const top = parsePsTopProcessOutput(psOutput, 85);
  assert.deepEqual(top, { pid: 9821, commandName: 'video-encoder', cpuPercent: 96.8 });

  const deps = makeFakeDeps({
    execCommand: async () => ({ exitCode: 0, stdout: psOutput, stderr: '' }),
  });
  const { signal, nextTicks } = await collectCpuSignal(
    deps,
    { runawayProcessCpuThresholdPercent: 85 },
    { idle: 80, total: 1800 }
  );
  assert.equal(signal.coreCount, 2);
  assert.equal(signal.utilizationPercent, 95);
  assert.equal(signal.loadAvg1m, 3.45);
  assert.deepEqual(signal.runawayProcess, { pid: 9821, commandName: 'video-encoder', cpuPercent: 96.8 });
  assert.ok(nextTicks.total === 2000);

  // Windows stub returns clean CPU utilization with null runawayProcess
  const winCpu = await collectCpuSignal(
    makeFakeDeps({ platform: 'windows' }),
    {},
    { idle: 80, total: 1800 }
  );
  assert.equal(winCpu.signal.runawayProcess, null);
  assert.equal(winCpu.signal.utilizationPercent, 95);
});

test('Memory collector parses Linux /proc/meminfo, macOS vm_stat + swapusage, and Windows fallback', async () => {
  const linuxMem = parseLinuxMeminfo([
    'MemTotal:       16384000 kB',
    'MemFree:          512000 kB',
    'MemAvailable:    1310720 kB',
    'Buffers:          256000 kB',
    'Cached:           542720 kB',
    'SwapTotal:       4096000 kB',
    'SwapFree:         409600 kB',
  ].join('\n'));
  assert.ok(linuxMem);
  assert.equal(linuxMem.usedPercent, 92);
  assert.equal(linuxMem.swapUsedPercent, 90);

  const macMem = parseMacOsMemory(
    16 * 1024 * 1024 * 1024,
    [
      'Mach Virtual Memory Statistics: (page size of 16384 bytes)',
      'Pages free:                               16384.',
      'Pages active:                            800000.',
      'Pages inactive:                           32768.',
      'Pages speculative:                         8192.',
      'Pages purgeable:                           8192.',
    ].join('\n'),
    'vm.swapusage: total = 2048.00M  used = 1843.20M  free = 204.80M  (encrypted)'
  );
  assert.ok(macMem);
  // Minimal vm_stat (no anonymous pages): free + inactive + speculative = 57,344 16KiB pages = 0.875 GiB reusable
  // of 16 GiB = 94.5% used. Purgeable pages are not counted twice. Swap 90% used.
  assert.equal(macMem.usedPercent, 94.5);
  assert.equal(macMem.swapUsedPercent, 90);

  const winMem = await collectMemorySignal(
    makeFakeDeps({
      platform: 'windows',
      totalmem: () => 10_000_000_000,
      freemem: () => 500_000_000,
    }),
    {}
  );
  assert.equal(winMem.usedPercent, 95);
  assert.equal(winMem.swapTotalBytes, 0);
});

test('Storage collector filters pseudo-mounts and detects both byte and inode exhaustion', async () => {
  const mounts = parseLinuxProcMounts([
    'proc /proc proc rw,nosuid,nodev,noexec,relatime 0 0',
    'tmpfs /run tmpfs rw,nosuid,nodev 0 0',
    '/dev/nvme0n1p2 / ext4 rw,relatime 0 0',
    '/dev/nvme0n1p3 /var ext4 rw,relatime 0 0',
    'cgroup2 /sys/fs/cgroup cgroup2 rw 0 0',
  ].join('\n'));
  assert.deepEqual(mounts, [
    { mountPoint: '/', fstype: 'ext4' },
    { mountPoint: '/var', fstype: 'ext4' },
  ]);

  const storage = await collectStorageSignal(
    makeFakeDeps({
      platform: 'linux',
      exists: p => p === '/proc/mounts',
      readFile: () => '/dev/nvme0n1p2 / ext4 rw 0 0\n/dev/nvme0n1p3 /var ext4 rw 0 0\n',
      statfs: (m => {
        if (m === '/') {
          return { bsize: 4096n, blocks: 1000000n, bavail: 600000n, files: 100000n, ffree: 80000n } as any;
        }
        // /var has plenty of bytes (50% free) but 96% inode exhaustion!
        return { bsize: 4096n, blocks: 1000000n, bavail: 500000n, files: 100000n, ffree: 4000n } as any;
      }),
    }),
    {}
  );
  assert.equal(storage.mounts.length, 2);
  assert.equal(storage.worstUsedPercent, 50);
  assert.equal(storage.worstInodeUsedPercent, 96);
  assert.equal(storage.criticalMount, '/var');
});

test('Network & DNS collector parses OS routes/resolvers and measures gateway/DNS degradation', async () => {
  const linuxRoute = [
    'Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask',
    'eth0\t00000000\t0101A8C0\t0003\t0\t0\t100\t00000000',
  ].join('\n');
  assert.equal(parseLinuxProcNetRouteGateway(linuxRoute), '192.168.1.1');
  assert.equal(
    parseMacOsDefaultGateway('Destination        Gateway            Flags\ndefault            10.20.0.1          UGScg\n'),
    '10.20.0.1'
  );
  assert.equal(parseResolvConfNameserver('# comment\nnameserver 10.20.0.53\n'), '10.20.0.53');
  assert.equal(parsePingLatencyMs('64 bytes from 192.168.1.1: icmp_seq=0 ttl=64 time=312.45 ms'), 312.45);

  const degradedNet = await collectNetworkSignal(
    makeFakeDeps({
      platform: 'linux',
      exists: p => p === '/proc/net/route' || p === '/etc/resolv.conf',
      readFile: p => (p === '/proc/net/route' ? linuxRoute : 'nameserver 10.20.0.53\n'),
      execCommand: async () => ({ exitCode: 0, stdout: '64 bytes: time=295.4 ms\n', stderr: '' }),
      dnsProbe: async () => ({ reachable: false, latencyMs: null }),
    }),
    { networkMode: 'auto', dnsQueryHost: 'intranet.example.test' }
  );
  assert.equal(degradedNet.gatewayReachable, true);
  assert.equal(degradedNet.gatewayTarget, '192.168.1.1');
  assert.equal(degradedNet.gatewayLatencyMs, 295.4);
  assert.equal(degradedNet.dnsReachable, false);
  assert.equal(degradedNet.dnsResolver, '10.20.0.53');
});

test('Service collector parses systemd/launchd failures and live host snapshot runs cleanly', async () => {
  assert.deepEqual(parseSystemctlActiveOutput('ssh', 'active\n', 0), { name: 'ssh', state: 'RUNNING', exitCode: 0 });
  assert.deepEqual(parseSystemctlActiveOutput('cups', 'failed\n', 3), { name: 'cups', state: 'FAILED', exitCode: 3 });
  assert.deepEqual(
    parseLaunchctlListOutput('com.corp.vpn', '{\n\t"LastExitStatus" = 78;\n};\n', 0),
    { name: 'com.corp.vpn', state: 'FAILED', exitCode: 78 }
  );

  const svc = await collectServiceSignal(
    makeFakeDeps({
      platform: 'linux',
      exists: p => p === '/bin/systemctl',
      execCommand: async (_bin, args) =>
        args[1] === 'cron'
          ? { exitCode: 0, stdout: 'active\n', stderr: '' }
          : { exitCode: 3, stdout: 'failed\n', stderr: '' },
    }),
    { monitoredServices: ['cron', 'cups'] },
    ['NETWORK_COLLECTOR_FAILED']
  );
  assert.deepEqual(svc.failedServices, ['cups']);
  assert.deepEqual(svc.collectorErrors, ['NETWORK_COLLECTOR_FAILED']);
  assert.equal(svc.agentUptimeSeconds, 60);

  // Live host smoke test (macOS / Linux) in loopback_safe mode
  const liveDeps = createDefaultTelemetryDeps(process.platform === 'darwin' ? 'macos' : 'linux', Date.now() - 5000, {
    sleepMs: async () => {},
  });
  const liveSnap = await collectEndpointTelemetrySnapshot(liveDeps, { networkMode: 'loopback_safe' });
  assert.ok(liveSnap.signals.cpu);
  assert.ok(liveSnap.signals.memory && liveSnap.signals.memory.totalBytes > 0);
  assert.ok(liveSnap.signals.storage && liveSnap.signals.storage.mounts.length >= 1);
  assert.ok(liveSnap.signals.services);
});

// ============================================================================
// 2. Cryptographic Telemetry Envelopes & Privacy Validation
// ============================================================================

test('SignedAgentTelemetryEnvelope enforces HMAC integrity, freshness, device binding, and privacy shape', () => {
  const key = crypto.randomBytes(32);
  const nowMs = 1_765_000_000_000;
  const report: AgentTelemetryReport = {
    schemaVersion: '1.0',
    sequenceNumber: 1,
    sampledAt: new Date(nowMs - 1000).toISOString(),
    buffered: false,
    platform: 'macos',
    agentVersion: '1.2.0',
    signals: {
      cpu: { utilizationPercent: 45, loadAvg1m: 1.4, coreCount: 8, runawayProcess: null },
    },
  };

  const env = signAgentTelemetryEnvelope({ deviceId: 'device-123', report, issuedAtMs: nowMs }, key);
  assert.equal(verifyAgentTelemetryEnvelope(env, 'device-123', key, { nowMs }).valid, true);

  // Wrong deviceId rejected
  assert.equal(verifyAgentTelemetryEnvelope(env, 'device-other', key, { nowMs }).valid, false);
  // Expired envelope rejected
  assert.equal(verifyAgentTelemetryEnvelope(env, 'device-123', key, { nowMs: nowMs + 10 * 60_000 }).valid, false);
  // Tampered metric rejected
  const tampered: typeof env = structuredClone(env);
  tampered.report.signals.cpu!.utilizationPercent = 99;
  assert.equal(verifyAgentTelemetryEnvelope(tampered, 'device-123', key, { nowMs }).valid, false);

  // Unsanitized command path or arguments in runawayProcess rejected by schema guard
  const privacyViolation = validateTelemetryReportShape({
    ...report,
    signals: {
      cpu: {
        utilizationPercent: 95,
        loadAvg1m: 4,
        coreCount: 4,
        runawayProcess: { pid: 100, commandName: '/Users/bob/secret.sh --pw=123', cpuPercent: 95 },
      },
    },
  });
  assert.equal(privacyViolation.valid, false);
});

// ============================================================================
// 3. Deterministic Hysteresis, Sustained-Fault Confirmation, Deduplication & Cooldowns
// ============================================================================

test('Deterministic evaluator enforces N-sample confirmation, hysteresis deadband, deduplication, and cooldowns', t => {
  withProactiveMonitoringEnv(t);
  const app = createApiServer(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-mon-unit-')), 'db.json'));
  const state = app.store.getState();
  addTechItAdmin(state);
  const policy = proactiveMonitoringPolicy();
  const originMs = Date.now();

  const deviceId = 'device-det-001';
  const credSecret = 'agsec_test_secret';
  const credHash = crypto.createHash('sha256').update(credSecret, 'utf8').digest('hex');
  const key = crypto
    .createHmac('sha256', process.env.TERMINAL_SIGNING_SECRET || process.env.JWT_SIGNING_SECRET || 'aiit-terminal-job-signing-secret-dev-v1')
    .update(`device-job-key:${deviceId}:${credHash}`)
    .digest();

  state.managedDevices = [
    {
      id: deviceId,
      hostname: 'eng-macbook-01',
      displayName: 'Tawsif MacBook Pro',
      platform: 'macos',
      osVersion: 'Darwin 25.1.0',
      arch: 'arm64',
      sbuId: 'sbu-tech-001',
      assignedUserId: 'user-emp-tawsif',
      assetId: null,
      status: 'ONLINE',
      capabilities: {
        shells: ['/bin/zsh'],
        diagnosticCategories: ['SYSTEM', 'NETWORK', 'SERVICES'],
        telemetryProtocolVersion: '1.0',
        repairCapable: true,
        elevatedHelperConfigured: false,
        agentVersion: '1.2.0',
        arch: 'arm64',
        osRelease: 'Darwin 25.1.0',
      },
      agentVersion: '1.2.0',
      credentialId: 'agcred_1',
      credentialHash: credHash,
      credentialExpiresAt: null,
      signingKeyId: 'hmac-sha256-v1',
      lastHeartbeatAt: new Date(originMs).toISOString(),
      lastIpAddress: '127.0.0.1',
      enrolledById: 'user-it-rahim',
      enrolledAt: new Date(originMs).toISOString(),
      revokedAt: null,
      revokedReason: null,
      emergencyStopped: false,
      createdAt: new Date(originMs).toISOString(),
      updatedAt: new Date(originMs).toISOString(),
    },
  ];
  const device = state.managedDevices[0]!;
  let seq = 0;

  const sendCpu = (offsetSec: number, cpuPct: number) => {
    seq += 1;
    const atMs = originMs + offsetSec * 1000;
    const env = signAgentTelemetryEnvelope(
      {
        deviceId,
        issuedAtMs: atMs,
        report: {
          schemaVersion: '1.0',
          sequenceNumber: seq,
          sampledAt: new Date(atMs).toISOString(),
          buffered: false,
          platform: 'macos',
          agentVersion: '1.2.0',
          signals: {
            cpu: { utilizationPercent: cpuPct, loadAvg1m: 4.2, coreCount: 8, runawayProcess: null },
          },
        },
      },
      key
    );
    return ingestSignedTelemetryEnvelopes(state, app.terminalService, device, [env], '127.0.0.1', {
      nowMs: atMs,
      policy,
    });
  };

  // Transient 2-sample spike (< 3 required) enters WATCHING and resets when CPU drops to 80%
  assert.equal(sendCpu(10, 92).openedIncidents.length, 0);
  assert.equal(device.capabilities.endpointHealth?.signalStates.cpu?.state, 'WATCHING');
  assert.equal(sendCpu(20, 93).openedIncidents.length, 0);
  assert.equal(sendCpu(30, 82).openedIncidents.length, 0); // 82% < 90% trigger -> resets breachCount before incident opens
  assert.equal(device.capabilities.endpointHealth?.signalStates.cpu?.breachCount, 0);
  assert.equal(state.notifications.length, 0);

  // 3 consecutive sustained breaches (91%, 93%, 95%) -> opens exactly 1 incident + 1 employee + 1 IT notification
  assert.equal(sendCpu(40, 91).openedIncidents.length, 0);
  assert.equal(sendCpu(50, 93).openedIncidents.length, 0);
  const third = sendCpu(60, 95);
  assert.equal(third.openedIncidents.length, 1);
  assert.equal(state.notifications.length, 2, '1 employee + 1 same-SBU IT notification');

  // Deduplication + severity upgrade: 4th breach at 99% upgrades severity HIGH -> CRITICAL with ZERO new incidents/notifications
  const fourth = sendCpu(70, 99);
  assert.equal(fourth.openedIncidents.length, 0);
  assert.equal(device.capabilities.endpointHealth?.incidents.length, 1);
  assert.equal(device.capabilities.endpointHealth?.incidents[0]?.severity, 'CRITICAL');
  assert.equal(state.notifications.length, 2);

  // Hysteresis deadband: dropping to 82% (between 75% recover and 90% trigger) does NOT recover!
  assert.equal(sendCpu(80, 82).recoveredIncidents.length, 0);
  assert.equal(sendCpu(90, 78).recoveredIncidents.length, 0);
  assert.equal(device.capabilities.endpointHealth?.incidents[0]?.status, 'OPEN');

  // 1 sample at 60% (<= 75% recover) is not enough (needs M = 2); 2nd sample at 55% verifies recovery & notifies!
  assert.equal(sendCpu(100, 60).recoveredIncidents.length, 0);
  const rec = sendCpu(110, 55);
  assert.equal(rec.recoveredIncidents.length, 1);
  assert.equal(device.capabilities.endpointHealth?.incidents[0]?.status, 'RECOVERED');
  assert.equal(state.notifications.length, 4, 'Added 1 employee recovery + 1 IT recovery notification');

  // Cooldown suppression: re-breaching at +150s (inside 600s cooldown) at 92% (MEDIUM) suppresses duplicate alert noise
  sendCpu(120, 92);
  sendCpu(130, 92);
  const suppressed = sendCpu(140, 92);
  assert.equal(suppressed.openedIncidents.length, 1);
  assert.deepEqual(suppressed.suppressedByCooldown, ['cpu']);
  assert.equal(state.notifications.length, 4, 'Notifications suppressed during cooldown');
  assert.equal(device.capabilities.endpointHealth?.signalStates.cpu?.suppressedByCooldownCount, 1);
});

// ============================================================================
// 4. Bounded Offline Buffering, Symlink Guard & Reconnect Batch Flush
// ============================================================================

test('OfflineTelemetryBuffer enforces 0600 permissions, rejects symlinks, caps size, and flushes across outages', async t => {
  withProactiveMonitoringEnv(t, {
    AIIT_NETWORK_BREACH_SAMPLES: '2',
    AIIT_NETWORK_RECOVERY_SAMPLES: '2',
  });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-offline-buf-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  // Symlink guard test
  const realTarget = path.join(tmpDir, 'target.json');
  fs.writeFileSync(realTarget, '{}', { mode: 0o600 });
  const symlinkPath = path.join(tmpDir, 'symlink-buf.json');
  fs.symlinkSync(realTarget, symlinkPath);
  assert.throws(() => new OfflineTelemetryBuffer({ filePath: symlinkPath }), /TELEMETRY_BUFFER_SYMLINK_DENIED/);

  // Ring-buffer cap test
  const ringPath = path.join(tmpDir, 'ring.json');
  const ring = new OfflineTelemetryBuffer({ filePath: ringPath, maxItems: 3 });
  for (let i = 1; i <= 5; i++) {
    ring.enqueue({
      schemaVersion: '1.0',
      sampledAt: new Date(Date.now() + i * 1000).toISOString(),
      buffered: true,
      platform: 'linux',
      agentVersion: '1.2.0',
      signals: {},
    });
  }
  assert.equal(ring.size(), 3);
  assert.deepEqual(ring.peekBatch(10).map(r => r.sequenceNumber), [3, 4, 5]);
  const st = fs.lstatSync(ringPath);
  if (process.platform !== 'win32') assert.equal(st.mode & 0o777, 0o600);

  // End-to-end offline outage -> buffered breach + recovery -> reconnect flush!
  const app = createApiServer(path.join(tmpDir, 'db.json'));
  addTechItAdmin(app.store.getState());
  app.store.persist();
  const itToken = await devLogin(app, 'it-tech@example.test');
  const empToken = await devLogin(app, 'employee@example.test');

  const enrolledTok = await app.inject({
    method: 'POST',
    url: '/api/terminal/devices/enrollment-tokens',
    token: itToken,
    body: {
      expectedHostname: 'field-laptop-01',
      platform: 'linux',
      sbuId: 'sbu-tech-001',
      assignedUserId: 'user-emp-tawsif',
    },
  });
  assert.equal(enrolledTok.status, 201);

  let networkDown = false;
  let fakeClockMs = Date.now() - 120_000; // stay in the past: the server rejects envelopes issued >30s in the future
  let dnsHealthy = true;

  const flakyTransport: AgentTransport = {
    async request(method, url, body, headers) {
      if (networkDown) throw new Error('ECONNREFUSED: Simulated Wi-Fi drop');
      const res = await app.inject({ method, url, body, headers });
      return { status: res.status, data: res.data };
    },
  };

  const stateFile = path.join(tmpDir, 'agent-state.json');
  const agent = await DeviceAgentClient.enroll({
    apiBaseUrl: 'http://127.0.0.1:4000',
    enrollmentToken: enrolledTok.data.enrollmentToken,
    hostname: 'field-laptop-01',
    platform: 'linux',
    stateFilePath: stateFile,
    transport: flakyTransport,
    telemetryOptions: {
      enabled: true,
      intervalMs: 10_000,
      now: () => fakeClockMs,
      collectorConfig: { networkMode: 'auto', gatewayTargetOverride: '192.168.1.1' },
      collectorDeps: {
        sleepMs: async () => {},
        ...HEALTHY_HOST_DEPS,
        cpus: () => [{ model: 'cpu', speed: 2400, times: { user: 100, nice: 0, sys: 20, idle: 880, irq: 0 } }],
        execCommand: async () => ({ exitCode: 0, stdout: '64 bytes: time=3.1 ms\n', stderr: '' }),
        dnsProbe: async () => (dnsHealthy ? { reachable: true, latencyMs: 5 } : { reachable: false, latencyMs: null }),
        exists: p => p === '/etc/resolv.conf',
        readFile: () => 'nameserver 10.0.0.53\n',
      },
    },
  });

  // Initial online poll establishes baseline
  await agent.pollOnce();
  assert.equal(agent.getBufferedTelemetryCount(), 0);

  // Drop network! While offline, DNS fails for 2 samples (breach) and then recovers for 2 samples!
  networkDown = true;
  dnsHealthy = false;
  fakeClockMs += 15_000;
  await assert.rejects(() => agent.pollOnce(), /Simulated Wi-Fi drop/);
  fakeClockMs += 15_000;
  await assert.rejects(() => agent.pollOnce(), /Simulated Wi-Fi drop/);
  dnsHealthy = true;
  fakeClockMs += 15_000;
  await assert.rejects(() => agent.pollOnce(), /Simulated Wi-Fi drop/);
  fakeClockMs += 15_000;
  await assert.rejects(() => agent.pollOnce(), /Simulated Wi-Fi drop/);

  assert.equal(agent.getBufferedTelemetryCount(), 4, '4 offline samples durably buffered');

  // Simulate agent process restart from disk before reconnecting!
  const reloadedCreds = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  const restartedAgent = new DeviceAgentClient(reloadedCreds, flakyTransport, undefined, stateFile, undefined, {
    enabled: true,
    intervalMs: 10_000,
    now: () => fakeClockMs,
    collectorConfig: { networkMode: 'auto', gatewayTargetOverride: '192.168.1.1' },
    collectorDeps: {
      sleepMs: async () => {},
      ...HEALTHY_HOST_DEPS,
        cpus: () => [{ model: 'cpu', speed: 2400, times: { user: 100, nice: 0, sys: 20, idle: 880, irq: 0 } }],
      execCommand: async () => ({ exitCode: 0, stdout: '64 bytes: time=3.1 ms\n', stderr: '' }),
      dnsProbe: async () => ({ reachable: true, latencyMs: 5 }),
      exists: p => p === '/etc/resolv.conf',
      readFile: () => 'nameserver 10.0.0.53\n',
    },
  });
  assert.equal(restartedAgent.getBufferedTelemetryCount(), 4, 'Buffered samples survived agent restart');

  // Restore network and poll once -> flushes all buffered samples in chronological order!
  networkDown = false;
  fakeClockMs += 2_000;
  const reconnected = await restartedAgent.pollOnce();
  assert.equal(reconnected.heartbeatOk, true);
  assert.equal(restartedAgent.getBufferedTelemetryCount(), 0, 'Offline buffer flushed cleanly on reconnect');

  const incFeed = await app.inject({
    method: 'GET',
    url: '/api/device-health/incidents?signal=network',
    token: itToken,
  });
  assert.equal(incFeed.status, 200);
  assert.equal(incFeed.data.items.length, 1);
  assert.equal(incFeed.data.items[0].status, 'RECOVERED', 'Offline breach and recovery both replayed in order');

  const empNotices = await app.inject({ method: 'GET', url: '/api/notifications', token: empToken });
  assert.equal(empNotices.data.items.length, 2, 'Employee received both alert and recovery notifications');
});

// ============================================================================
// 5. End-to-End API Security, Cross-SBU Isolation, OFFLINE vs UNHEALTHY & Zero Repairs
// ============================================================================

test('API enforces replay/spoof rejection, cross-SBU isolation, OFFLINE vs UNHEALTHY posture, Bangla notices, and zero repairs', async t => {
  withProactiveMonitoringEnv(t, {
    AIIT_SERVICES_BREACH_SAMPLES: '2',
    AIIT_SERVICES_RECOVERY_SAMPLES: '2',
  });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-mon-e2e-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const app = createApiServer(path.join(tmpDir, 'db.json'));
  const state = app.store.getState();

  // Employee prefers Bangla; the seeded SBU-CORP IT admin is the cross-unit principal for isolation checks.
  const empUser = state.users.find(u => u.id === 'user-emp-tawsif')!;
  empUser.preferredLanguage = 'bn';
  addTechItAdmin(state);
  app.store.persist();

  const itTech = await devLogin(app, 'it-tech@example.test');
  const itFinance = await devLogin(app, 'it@example.test'); // SBU-CORP: different business unit
  const empTech = await devLogin(app, 'employee@example.test');

  const tok = await app.inject({
    method: 'POST',
    url: '/api/terminal/devices/enrollment-tokens',
    token: itTech,
    body: {
      expectedHostname: 'tech-workstation-09',
      platform: 'linux',
      sbuId: 'sbu-tech-001',
      assignedUserId: 'user-emp-tawsif',
    },
  });
  assert.equal(tok.status, 201);

  let serviceFailed = true;
  let nowMs = Date.now() - 120_000;
  const credsFile = path.join(tmpDir, 'creds.json');
  const agent = await DeviceAgentClient.enroll({
    apiBaseUrl: 'http://127.0.0.1:4000',
    enrollmentToken: tok.data.enrollmentToken,
    hostname: 'tech-workstation-09',
    platform: 'linux',
    stateFilePath: credsFile,
    transport: new InProcessAgentTransport(app),
    telemetryOptions: {
      intervalMs: 10_000,
      now: () => nowMs,
      collectorConfig: { monitoredServices: ['cups'], networkMode: 'disabled' },
      collectorDeps: {
        sleepMs: async () => {},
        ...HEALTHY_HOST_DEPS,
        cpus: () => [{ model: 'cpu', speed: 2400, times: { user: 50, nice: 0, sys: 10, idle: 940, irq: 0 } }],
        exists: p => p === '/bin/systemctl',
        execCommand: async () =>
          serviceFailed
            ? { exitCode: 3, stdout: 'failed\n', stderr: '' }
            : { exitCode: 0, stdout: 'active\n', stderr: '' },
      },
    },
  });
  const deviceId = agent.getIdentity().deviceId;
  const savedCreds = JSON.parse(fs.readFileSync(credsFile, 'utf8'));

  // 1st heartbeat negotiates telemetryIntervalMs from server and sends 1st service failure sample (WATCHING)
  await agent.pollOnce();
  let summary = await app.inject({ method: 'GET', url: '/api/device-health/summary', token: itTech });
  assert.equal(summary.data.onlineWatching, 1);

  // 2nd poll confirms sustained service failure -> ONLINE + UNHEALTHY posture!
  nowMs += 12_000;
  await agent.pollOnce();

  const healthIt = await app.inject({ method: 'GET', url: '/api/device-health', token: itTech });
  assert.equal(healthIt.status, 200);
  const devItemIt = healthIt.data.items.find((d: any) => d.deviceId === deviceId);
  assert.equal(devItemIt.connectivity, 'ONLINE');
  assert.equal(devItemIt.healthPosture, 'UNHEALTHY');
  assert.equal(devItemIt.status, 'ACTIONABLE');
  assert.equal(devItemIt.proactiveIncidents.length, 1);
  assert.ok(devItemIt.proactiveIncidents[0].technicalSummary.includes('cups'));

  // Employee view hides internal technicalSnapshot/recommendedDiagnosticCommandIds and delivers Bangla notice
  const healthEmp = await app.inject({ method: 'GET', url: '/api/device-health', token: empTech });
  const devItemEmp = healthEmp.data.items[0];
  assert.equal(devItemEmp.proactiveIncidents.length, 1);
  assert.equal('metricsSnapshot' in devItemEmp.proactiveIncidents[0], false);
  assert.equal('recommendedDiagnosticCommandIds' in devItemEmp.proactiveIncidents[0], false);

  const empNotices = await app.inject({ method: 'GET', url: '/api/notifications', token: empTech });
  assert.ok(empNotices.data.items.some((n: any) => n.subject.includes('ডিভাইস স্বাস্থ্য সতর্কতা')));

  // Cross-SBU isolation: Finance IT Admin sees ZERO devices, ZERO incidents, and gets 404 on acknowledge!
  const incidentId = devItemIt.proactiveIncidents[0].id as string;
  const financeHealth = await app.inject({ method: 'GET', url: '/api/device-health', token: itFinance });
  assert.equal(financeHealth.data.items.length, 0);
  const financeInc = await app.inject({ method: 'GET', url: '/api/device-health/incidents', token: itFinance });
  assert.equal(financeInc.data.items.length, 0);
  const crossAck = await app.inject({
    method: 'POST',
    url: `/api/device-health/incidents/${incidentId}/acknowledge`,
    token: itFinance,
    body: {},
  });
  assert.equal(crossAck.status, 404);

  // Same-SBU IT Admin acknowledges cleanly
  const okAck = await app.inject({
    method: 'POST',
    url: `/api/device-health/incidents/${incidentId}/acknowledge`,
    token: itTech,
    body: {},
  });
  assert.equal(okAck.status, 200);
  assert.ok(okAck.data.acknowledgedAt);

  // Replay & cross-device spoofing rejection on POST /api/terminal/agent/telemetry
  const key = Buffer.from(savedCreds.jobVerificationKeyHex, 'hex');
  const validEnv = signAgentTelemetryEnvelope(
    {
      deviceId,
      nonce: 'unique-replay-test-nonce-001',
      issuedAtMs: nowMs + 1000,
      report: {
        schemaVersion: '1.0',
        sequenceNumber: 99,
        sampledAt: new Date(nowMs + 1000).toISOString(),
        buffered: false,
        platform: 'linux',
        agentVersion: '1.2.0',
        signals: { cpu: { utilizationPercent: 20, loadAvg1m: 0.5, coreCount: 4, runawayProcess: null } },
      },
    },
    key
  );
  const authHeaders = {
    'x-agent-device-id': deviceId,
    'x-agent-credential-id': savedCreds.credentialId,
    'x-agent-secret': savedCreds.credentialSecret,
  };
  const firstPost = await app.inject({
    method: 'POST',
    url: '/api/terminal/agent/telemetry',
    headers: authHeaders,
    body: { envelope: validEnv },
  });
  assert.equal(firstPost.status, 200);

  const replayPost = await app.inject({
    method: 'POST',
    url: '/api/terminal/agent/telemetry',
    headers: authHeaders,
    body: { envelope: validEnv },
  });
  assert.equal(replayPost.status, 409);
  assert.equal(replayPost.data.error?.code, 'TELEMETRY_REPLAY_DETECTED');

  const spoofedDeviceEnv = signAgentTelemetryEnvelope(
    {
      deviceId: 'device-other-spoofed',
      issuedAtMs: nowMs + 2000,
      report: { ...validEnv.report, sequenceNumber: 100, sampledAt: new Date(nowMs + 2000).toISOString() },
    },
    key
  );
  const spoofPost = await app.inject({
    method: 'POST',
    url: '/api/terminal/agent/telemetry',
    headers: authHeaders,
    body: { envelope: spoofedDeviceEnv },
  });
  assert.equal(spoofPost.status, 401);

  // Distinguish OFFLINE from UNHEALTHY when lastHeartbeatAt exceeds heartbeatStaleMs (45s)
  const devRecord = app.store.getState().managedDevices!.find(d => d.id === deviceId)!;
  devRecord.lastHeartbeatAt = new Date(Date.now() - 60_000).toISOString();
  app.store.persist();

  const offlineCheck = await app.inject({ method: 'GET', url: '/api/device-health', token: itTech });
  const offlineItem = offlineCheck.data.items.find((d: any) => d.deviceId === deviceId);
  assert.equal(offlineItem.connectivity, 'OFFLINE');
  assert.equal(offlineItem.healthPosture, 'OFFLINE');
  assert.equal(offlineItem.status, 'OFFLINE');

  // Service recovers and device comes back ONLINE -> transitions to HEALTHY and zero repair jobs exist!
  serviceFailed = false;
  nowMs += 15_000;
  await agent.pollOnce();
  nowMs += 15_000;
  await agent.pollOnce();

  const recoveredHealth = await app.inject({ method: 'GET', url: '/api/device-health', token: itTech });
  const recItem = recoveredHealth.data.items.find((d: any) => d.deviceId === deviceId);
  assert.equal(recItem.connectivity, 'ONLINE');
  assert.equal(recItem.healthPosture, 'HEALTHY');
  assert.equal(recItem.proactiveIncidents[0].status, 'RECOVERED');

  const jobs = app.store.getState().terminalExecutionJobs ?? [];
  assert.equal(jobs.filter(j => j.commandId.startsWith('repair.')).length, 0, 'Monitoring must never create repair jobs');
});
