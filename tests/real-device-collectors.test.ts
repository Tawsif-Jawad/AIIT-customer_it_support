import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { collectEndpointTelemetrySnapshot, createDefaultTelemetryDeps } from '../apps/worker/src/telemetry/index.ts';
import { windowsPowerShell, windowsSystem32 } from '../apps/worker/src/telemetry/windows.ts';
import { composeDeviceStatusAnswer, deviceStatusMetrics } from '../apps/api/src/device-status-intent.ts';
import type { EndpointMultiSignalHealthState } from '../packages/shared/src/terminal-contracts.ts';

const out = (stdout: string, exitCode = 0) => ({ stdout, stderr: '', exitCode });
const json = (data: unknown) => out(JSON.stringify(data));
const ticks = { idle: 80, total: 1800 };
const cpu = () => Array.from({ length: 2 }, () => ({ model: '', speed: 0, times: { idle: 45, user: 955, nice: 0, sys: 0, irq: 0 } }));

test('Windows collectors use native counters, fixed drives, gateway and SCM with no Unix dependencies', async () => {
  const calls: string[] = [];
  const deps = createDefaultTelemetryDeps('windows', 1000, {
    now: () => 3000, cpus: cpu, loadavg: () => [0], totalmem: () => 8192, freemem: () => 2048,
    readFile: () => assert.fail('Windows must not read Unix files'), statfs: () => assert.fail('Windows uses local disk CIM'),
    dnsProbe: async () => ({ reachable: true, latencyMs: 2 }),
    execCommand: async (binary, args) => {
      const command = args.join(' '); calls.push(command);
      if (binary === windowsSystem32 + '\\ping.exe') {
        assert.deepEqual(args, ['-n', '1', '-w', '2000', '192.0.2.1']);
        return out('Reply from 192.0.2.1: bytes=32 time<1ms TTL=64');
      }
      assert.equal(binary, windowsPowerShell);
      if (command.includes('PerfFormattedData_PerfProc')) return json({ IDProcess: 71, Name: 'worker', PercentProcessorTime: 180 });
      if (command.includes('Win32_PageFileUsage')) return json([{ AllocatedBaseSize: 1024, CurrentUsage: 256 }]);
      if (command.includes('Win32_LogicalDisk')) return json([{ DeviceID: 'C:', Size: 4096, FreeSpace: 1024 }, { DeviceID: 'private', Size: 4096, FreeSpace: 1 }]);
      if (command.includes('Get-NetRoute')) return json({ NextHop: '192.0.2.1' });
      if (command.includes('Get-DnsClientServerAddress')) return json(['192.0.2.53']);
      if (command.includes('Win32_Service')) return json({ State: 'Stopped', ExitCode: 5 });
      return assert.fail('Unexpected Windows command');
    },
  });
  const { signals } = await collectEndpointTelemetrySnapshot(deps, { monitoredServices: ['Spooler', '-bad'], networkMode: 'auto' }, ticks);
  assert.equal(signals.cpu?.utilizationPercent, 95);
  assert.deepEqual(signals.cpu?.runawayProcess, { pid: 71, cpuPercent: 90, commandName: 'worker' });
  assert.equal(signals.memory?.usedPercent, 75);
  assert.equal(signals.memory?.swapUsedPercent, 25);
  assert.equal(signals.storage?.mounts[0]?.mountPoint, 'C:\\');
  assert.equal(signals.storage?.mounts.length, 1);
  assert.equal(signals.network?.gatewayReachable, true);
  assert.equal(signals.network?.dnsResolver, '192.0.2.53');
  assert.deepEqual(signals.services?.failedServices, ['Spooler']);
  assert.equal(signals.services?.agentUptimeSeconds, 2);
  assert.ok(calls.every(call => !call.includes('-bad')));
});

test('macOS collectors use route fallback, validated service labels and native memory and disks', async () => {
  const deps = createDefaultTelemetryDeps('macos', 1000, {
    now: () => 7000, cpus: cpu, totalmem: () => 16_384_000,
    exists: filename => filename === '/System/Volumes/Data',
    statfs: mount => ({ type: 0n, bsize: 1024n, frsize: 1024n, blocks: 1024n, bfree: 768n, bavail: mount === '/' ? 768n : 512n, files: 300n, ffree: 250n }),
    dnsProbe: async () => ({ reachable: true, latencyMs: 3 }),
    execCommand: async (bin, args) => {
      if (bin.endsWith('/ps')) return out('91 99 /private/path/fixture');
      if (bin.endsWith('/vm_stat')) return out('Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free: 500.');
      if (bin.endsWith('/sysctl')) return out('total = 64.00M used = 16.00M');
      if (bin.endsWith('/netstat')) return out('', 1);
      if (bin.endsWith('/route')) return out('gateway: 192.0.2.1');
      if (bin.endsWith('/scutil')) return out('nameserver[0] : 192.0.2.53');
      if (bin.endsWith('/ping')) return out('time=2.4 ms');
      if (bin.endsWith('/launchctl')) { assert.deepEqual(args, ['list', 'org.cups.cupsd']); return out('"PID" = 12'); }
      return assert.fail('Unexpected macOS command');
    },
  });
  const { signals } = await collectEndpointTelemetrySnapshot(deps, { monitoredServices: ['org.cups.cupsd'], networkMode: 'auto' }, ticks);
  assert.equal(signals.cpu?.runawayProcess?.commandName, 'fixture');
  assert.equal(signals.memory?.usedPercent, 50);
  assert.equal(signals.memory?.swapUsedPercent, 25);
  assert.equal(signals.storage?.mounts[0]?.availableBytes, 768 * 1024);
  assert.equal(signals.network?.gatewayLatencyMs, 2.4);
  assert.equal(signals.services?.checkedServices[0]?.state, 'RUNNING');
});

test('device-status advice includes only fresh aggregate readings', () => {
  const now = Date.now();
  const health = {
    signalStates: { cpu: { lastSampledAt: new Date(now).toISOString() }, memory: { lastSampledAt: new Date(now - 60_000).toISOString() } },
    latestSignals: { cpu: { utilizationPercent: 34 }, memory: { usedPercent: 86 } },
  } as EndpointMultiSignalHealthState;
  const metrics = deviceStatusMetrics(health, 15_000, now);
  const response = composeDeviceStatusAnswer('Please check my device status', [
    { displayName: 'Work laptop', status: 'HEALTHY', healthPosture: 'HEALTHY', connectivity: 'ONLINE', lastObservedAt: null, metrics, openIncidents: [] },
  ]);
  assert.match(response.answer, /CPU: 34%/);
  assert.match(response.answer, /Memory: no fresh reading right now/);
  assert.doesNotMatch(response.answer, /86%/);
});

test('device-status "Last report" is a relative age for ISO times and keeps any other value as given', () => {
  const now = Date.parse('2026-12-09T06:00:00.000Z');
  const view = (lastObservedAt: string | null) => [{ displayName: 'Work laptop', status: 'HEALTHY', healthPosture: 'HEALTHY', connectivity: 'ONLINE',
    lastObservedAt, openIncidents: [] }] as Parameters<typeof composeDeviceStatusAnswer>[1];
  const ask = (when: string | null, message = 'Please check my device status') => composeDeviceStatusAnswer(message, view(when), 'all', now).answer;
  assert.match(ask('2026-12-09T05:59:48.000Z'), /Last report: 12 s ago\./);
  assert.match(ask('2026-12-09T05:58:00.000Z'), /Last report: 2 min ago\./);
  assert.match(ask('2026-12-09T03:00:00.000Z'), /Last report: 3 h ago\./);
  assert.match(ask('2026-12-07T06:00:00.000Z'), /Last report: 2 d ago\./);
  assert.match(ask('2026-12-09T06:00:30.000Z'), /Last report: 0 s ago\./, 'small clock skew reads as now');
  assert.match(ask('2026-12-09T07:00:00.000Z'), /Last report: 2026-12-09T07:00:00\.000Z\./, 'a future time is shown as given');
  assert.match(ask('yesterday'), /Last report: yesterday\./);
  assert.doesNotMatch(ask(null), /Last report/);
  assert.match(ask('2026-12-09T05:58:00.000Z', 'আমার ডিভাইসের অবস্থা দেখুন'), /শেষ রিপোর্ট: ২ মিনিট আগে।/);
});

test('agent:dev refuses production and enterprise before attempting local enrollment', t => {
  const script = path.resolve('scripts/enroll-local-agent.ts');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-dev-agent-mode-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [env, message] of [
    [{ NODE_ENV: 'production', AUTH_MODE: 'dev_oidc' }, /disabled in production/],
    [{ NODE_ENV: 'development', AUTH_MODE: 'oidc' }, /explicit IT-issued AIIT_ENROLLMENT_TOKEN/],
  ] as const) {
    const result = spawnSync(process.execPath, [script], { cwd: dir, env: { ...process.env, ...env }, encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
    assert.equal(fs.existsSync(path.join(dir, '.data')), false);
  }
});
