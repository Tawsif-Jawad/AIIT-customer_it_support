import { manageCorporateCache } from '../corporate-cache.ts';
import { rootCauseProcessBasename, type RootCauseDetails } from '../../../../packages/shared/src/root-cause-telemetry.ts';
import type { EndpointTelemetrySignals } from '../../../../packages/shared/src/terminal-contracts.ts';
import { queryWindows, windowsNumber, windowsRecords } from './windows.ts';
import type { TelemetryCollectorDeps } from './types.ts';

type ProcessReading = { name: string; cpuPercent: number; memoryMb: number; memoryPercent: number };
const round = (value: number) => Math.round(value * 10) / 10;
const percent = (value: number) => round(Math.max(0, Math.min(100, value)));

export async function collectTopProcesses(deps: TelemetryCollectorDeps): Promise<
  Pick<RootCauseDetails, 'topCpuProcesses' | 'topMemoryProcesses'>
> {
  const unavailable = { topCpuProcesses: null, topMemoryProcesses: null };
  const cores = Math.max(1, deps.cpus().length);
  const memory = deps.totalmem();
  if (!Number.isFinite(memory) || memory <= 0) return unavailable;
  const readings: ProcessReading[] = [];
  const add = (raw: string, cpu: number, bytes: number) => {
    const name = rootCauseProcessBasename(raw);
    if (!name || !Number.isFinite(cpu) || cpu < 0 || !Number.isSafeInteger(bytes) || bytes < 0) return;
    readings.push({ name, cpuPercent: percent(cpu / cores), memoryMb: round(bytes / 2 ** 20), memoryPercent: percent(bytes / memory * 100) });
  };

  if (deps.platform === 'windows') {
    // Keep command lines out of the request: this class supplies counter names plus numbers only.
    const raw = await queryWindows(deps,
      "Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | Where-Object { $_.IDProcess -gt 0 -and $_.Name -ne '_Total' } | Select-Object Name,PercentProcessorTime,WorkingSet | ConvertTo-Json -Compress");
    if (raw === null) return unavailable;
    for (const row of windowsRecords(raw)) {
      const cpu = windowsNumber(row.PercentProcessorTime);
      const bytes = windowsNumber(row.WorkingSet);
      if (typeof row.Name === 'string' && cpu !== null && bytes !== null) add(row.Name.replace(/#\d+$/, ''), cpu, bytes);
    }
  } else {
    // `comm` is the executable field. `args`/command lines, owners and PIDs are never requested.
    const result = await deps.execCommand('/bin/ps', ['-ww', '-A', '-o', 'pcpu=', '-o', 'rss=', '-o', 'comm='], 3000);
    if (result.exitCode !== 0) return unavailable;
    for (const row of result.stdout.split('\n')) {
      const match = /^\s*(\d+(?:\.\d+)?)\s+(\d+)\s+(\S[^\r\n]*)$/.exec(row);
      if (match) add(match[3], Number(match[1]), Number(match[2]) * 1024);
    }
  }

  return {
    topCpuProcesses: [...readings].sort((a, b) => b.cpuPercent - a.cpuPercent || b.memoryMb - a.memoryMb).slice(0, 5)
      .map(({ name, cpuPercent, memoryMb }) => ({ name, cpuPercent, memoryMb })),
    topMemoryProcesses: [...readings].sort((a, b) => b.memoryMb - a.memoryMb).slice(0, 5)
      .map(({ name, memoryMb, memoryPercent }) => ({ name, memoryMb, memoryPercent })),
  };
}

export async function collectRootCauseSummary(
  deps: TelemetryCollectorDeps, signals: EndpointTelemetrySignals, cacheRoot?: string,
): Promise<Omit<RootCauseDetails, 'topCpuProcesses' | 'topMemoryProcesses'>> {
  const mounts = signals.storage?.mounts ?? [];
  const primary = mounts.find(mount => mount.mountPoint === '/' || /^[cC]:\\$/.test(mount.mountPoint)) ?? mounts[0];
  const cache = cacheRoot ? await manageCorporateCache({
    root: cacheRoot, scope: 'aiit-corporate-app-cache', stage: 'manifest', platform: deps.platform,
    execCommand: deps.execCommand, matches: () => false,
  }).catch(() => null) : null;
  const network = signals.network;
  return {
    storageSummary: primary ? { usedPercent: primary.usedPercent, freeGb: round(primary.availableBytes / 1e9),
      approvedCacheMb: cache ? round(cache.bytes / 2 ** 20) : null } : null,
    networkSummary: network ? {
      gatewayLatencyMs: network.gatewayLatencyMs, dnsLatencyMs: network.dnsLatencyMs,
      packetLossPercent: network.gatewayPacketLossPercent ?? null,
      gatewayReachable: network.gatewayReachable || network.gatewayPacketLossPercent != null ? network.gatewayReachable : null, dnsReachable: network.dnsReachable,
      interfaceType: network.interfaceType ?? 'unknown',
    } : null,
    degradedServices: signals.services && signals.services.checkedServices.length ? signals.services.checkedServices
      .flatMap(({ name, state }) => (state === 'FAILED' || state === 'STOPPED') && /^[a-zA-Z0-9][a-zA-Z0-9._@-]{0,62}$/.test(name)
        ? [{ name, state }] : []).slice(0, 16) : null,
  };
}
