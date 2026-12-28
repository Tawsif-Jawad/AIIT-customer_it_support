/**
 * Unified Multi-Signal Endpoint Telemetry Collector & OS Adapter Registry
 */

import { execFile } from 'node:child_process';
import dns from 'node:dns';
import fs from 'node:fs';
import os from 'node:os';
import type { SupportedPlatform } from '../../../../packages/shared/src/index.ts';
import { collectCpuSignal } from './cpu-collector.ts';
import { collectMemorySignal } from './memory-collector.ts';
import { collectNetworkSignal } from './network-collector.ts';
import { collectServiceSignal } from './service-collector.ts';
import { collectPeripheralHealth } from './peripheral-collector.ts';
import { collectRootCauseSummary, collectTopProcesses } from './root-cause-collector.ts';
import { collectStorageSignal } from './storage-collector.ts';
import type {
  CollectedTelemetrySnapshot,
  CpuTickSnapshot,
  DnsProbeFn,
  ExecCommandFn,
  PlatformTelemetryAdapter,
  TelemetryCollectorConfig,
  TelemetryCollectorDeps,
} from './types.ts';

export * from './types.ts';
export * from './cpu-collector.ts';
export * from './memory-collector.ts';
export * from './storage-collector.ts';
export * from './network-collector.ts';
export * from './outlook-collector.ts';
export * from './service-collector.ts';
export * from './offline-buffer.ts';

export const defaultExecCommand: ExecCommandFn = (executable, args, timeoutMs = 3000) =>
  new Promise(resolve => {
    try {
      execFile(
        executable,
        args,
        { timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 256 * 1024, windowsHide: true, env: process.platform === 'win32'
          ? { PATH: 'C:\\Windows\\System32;C:\\Windows\\System32\\WindowsPowerShell\\v1.0', SystemRoot: 'C:\\Windows' }
          : { PATH: '/usr/sbin:/usr/bin:/sbin:/bin', LC_ALL: 'C' } },
        (error, stdout, stderr) => {
          const code =
            error && typeof (error as { code?: unknown }).code === 'number'
              ? ((error as { code: number }).code)
              : error
                ? 1
                : 0;
          resolve({
            exitCode: code,
            stdout: String(stdout || ''),
            stderr: String(stderr || ''),
          });
        }
      );
    } catch {
      // Spawn can fail synchronously (policy/permission); a collector must degrade, never crash the agent.
      resolve({ exitCode: 127, stdout: '', stderr: 'SPAWN_FAILED' });
    }
  });

export const defaultDnsProbe: DnsProbeFn = (hostname, timeoutMs = 2500) =>
  new Promise(resolve => {
    const start = performance.now();
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve({ reachable: false, latencyMs: null });
    }, timeoutMs);
    dns.lookup(hostname, err => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) {
        resolve({ reachable: false, latencyMs: null });
      } else {
        resolve({ reachable: true, latencyMs: Math.round((performance.now() - start) * 100) / 100 });
      }
    });
  });

export function createDefaultTelemetryDeps(
  platform: SupportedPlatform,
  agentStartedAtMs = Date.now(),
  overrides: Partial<TelemetryCollectorDeps> = {}
): TelemetryCollectorDeps {
  return {
    platform,
    agentStartedAtMs,
    now: () => Date.now(),
    cpus: () => os.cpus(),
    loadavg: () => os.loadavg(),
    totalmem: () => os.totalmem(),
    freemem: () => os.freemem(),
    hostname: () => os.hostname(),
    readFile: filePath => fs.readFileSync(filePath, 'utf8'),
    exists: filePath => fs.existsSync(filePath),
    statfs: mountPath => fs.statfsSync(mountPath, { bigint: true }),
    execCommand: defaultExecCommand,
    dnsProbe: defaultDnsProbe,
    sleepMs: ms => new Promise(r => setTimeout(r, ms)),
    ...overrides,
  };
}

export function createPlatformTelemetryAdapter(platform: SupportedPlatform): PlatformTelemetryAdapter {
  return {
    platform,
    collectCpu: collectCpuSignal,
    collectMemory: collectMemorySignal,
    collectStorage: collectStorageSignal,
    collectNetwork: collectNetworkSignal,
    collectServices: collectServiceSignal,
  };
}

export function telemetryCollectorConfigFromEnv(env: NodeJS.ProcessEnv = process.env): TelemetryCollectorConfig {
  const services = (env.AIIT_MONITORED_SERVICES || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  const mounts = (env.AIIT_MONITORED_MOUNTS || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  const rawThreshold = Number(env.AIIT_RUNAWAY_PROCESS_CPU_PERCENT);
  const mode = env.AIIT_TELEMETRY_NETWORK_MODE;
  return {
    runawayProcessCpuThresholdPercent:
      Number.isFinite(rawThreshold) && rawThreshold >= 20 && rawThreshold <= 100 ? rawThreshold : 85,
    monitoredServices: services,
    monitoredMounts: mounts,
    networkMode:
      mode === 'auto' || mode === 'loopback_safe' || mode === 'disabled'
        ? mode
        : env.NODE_ENV === 'test'
          ? 'loopback_safe'
          : 'auto',
    ...(env.AIIT_TELEMETRY_GATEWAY_TARGET ? { gatewayTargetOverride: env.AIIT_TELEMETRY_GATEWAY_TARGET.trim() } : {}),
    ...(env.AIIT_TELEMETRY_DNS_QUERY_HOST ? { dnsQueryHost: env.AIIT_TELEMETRY_DNS_QUERY_HOST.trim() } : {}),
    ...(env.AIIT_TELEMETRY_EXTERNAL_PING_TARGET ? { externalPingTarget: env.AIIT_TELEMETRY_EXTERNAL_PING_TARGET.trim() } : {}),
    ...(env.AIIT_WIFI_SCAN_FILE?.trim() ? { wifiScanFile: env.AIIT_WIFI_SCAN_FILE.trim() } : {}),
  };
}

export async function collectEndpointTelemetrySnapshot(
  deps: TelemetryCollectorDeps,
  config: TelemetryCollectorConfig = {},
  previousCpuTicks: CpuTickSnapshot | null = null,
  adapter: PlatformTelemetryAdapter = createPlatformTelemetryAdapter(deps.platform)
): Promise<CollectedTelemetrySnapshot> {
  const collectorErrors: string[] = [];
  const signals: CollectedTelemetrySnapshot['signals'] = {};
  let nextCpuTicks = previousCpuTicks;

  const [cpuOutcome, memOutcome, storageOutcome, netOutcome, processes] = await Promise.allSettled([
    adapter.collectCpu(deps, config, previousCpuTicks),
    adapter.collectMemory(deps, config),
    adapter.collectStorage(deps, config),
    adapter.collectNetwork(deps, config),
    config.rootCause ? collectTopProcesses(deps) : undefined,
  ]);

  if (cpuOutcome.status === 'fulfilled') {
    signals.cpu = cpuOutcome.value.signal;
    nextCpuTicks = cpuOutcome.value.nextTicks;
  } else {
    collectorErrors.push('CPU_COLLECTOR_FAILED');
  }

  if (memOutcome.status === 'fulfilled') {
    signals.memory = memOutcome.value;
  } else {
    collectorErrors.push('MEMORY_COLLECTOR_FAILED');
  }

  if (storageOutcome.status === 'fulfilled') {
    signals.storage = storageOutcome.value;
  } else {
    collectorErrors.push('STORAGE_COLLECTOR_FAILED');
  }

  if (netOutcome.status === 'fulfilled') {
    signals.network = netOutcome.value;
  } else {
    collectorErrors.push('NETWORK_COLLECTOR_FAILED');
  }

  try {
    signals.services = await adapter.collectServices(deps, config, collectorErrors);
  } catch {
    collectorErrors.push('SERVICE_COLLECTOR_FAILED');
    signals.services = {
      checkedServices: [],
      failedServices: [],
      agentUptimeSeconds: Math.max(0, Math.floor((deps.now() - deps.agentStartedAtMs) / 1000)),
      collectorErrors: [...collectorErrors],
    };
  }

  const summary = config.rootCause
    ? await collectRootCauseSummary(deps, config.networkMode === 'disabled' ? { ...signals, network: undefined } : signals, config.approvedCacheRoot)
    : undefined;
  // Printer spooler and audio service: real devices only (auto mode), never in loopback_safe / NODE_ENV=test.
  const peripherals = config.rootCause && (config.networkMode ?? (process.env.NODE_ENV === 'test' ? 'loopback_safe' : 'auto')) === 'auto'
    ? await collectPeripheralHealth(deps).catch(() => null) : null;
  const rootCause = config.rootCause && summary ? {
    ...(processes.status === 'fulfilled' && processes.value ? processes.value : { topCpuProcesses: null, topMemoryProcesses: null }),
    ...summary,
    ...(peripherals ? {
      printerSummary: peripherals.printerSummary,
      degradedServices: peripherals.audioService?.state === 'STOPPED'
        ? [...(summary.degradedServices ?? []).filter(item => item.name !== peripherals.audioService!.name),
          { name: peripherals.audioService.name, state: 'STOPPED' as const }].slice(0, 16)
        : summary.degradedServices,
    } : {}),
  } : undefined;
  return {
    signals, rootCause,
    nextCpuTicks,
    collectorErrors,
  };
}
