import { manageCorporateCache } from '../corporate-cache.ts';
import { rootCauseProcessBasename, type RootCauseDetails } from '../../../../packages/shared/src/root-cause-telemetry.ts';
import type { EndpointTelemetrySignals } from '../../../../packages/shared/src/terminal-contracts.ts';
import { queryWindows, windowsNumber, windowsRecords } from './windows.ts';
import type { TelemetryCollectorDeps } from './types.ts';
import type { NetworkHealthSignal } from '../../../../packages/shared/src/terminal-contracts.ts';

const tier1Keys = ['gatewayJitterMs', 'externalLatencyMs', 'externalJitterMs', 'externalPacketLossPercent',
  'wifiSignalPercent', 'wifiChannel', 'wifiTxRateMbps', 'vpnActive'] as const;
/** Copies only the Tier 1 network fields the collector actually measured (older agents send none). */
function tier1NetworkFields(network: NetworkHealthSignal) {
  return Object.fromEntries(tier1Keys.filter(key => network[key] !== undefined).map(key => [key, network[key]]));
}

type ProcessReading = { name: string; cpuPercent: number; memoryMb: number; memoryPercent: number };
const round = (value: number) => Math.round(value * 10) / 10;
const percent = (value: number) => round(Math.max(0, Math.min(100, value)));
/** Per-core % CPU as Activity Monitor, top and ps show it (a process on two full cores reads 200). */
const coreShare = (value: number) => round(Math.max(0, Math.min(10_000, value)));
const units: Record<string, number> = { B: 1, K: 2 ** 10, M: 2 ** 20, G: 2 ** 30, T: 2 ** 40 };

/**
 * Rows of `top -stats command,cpu,mem` from its last sample. Each row ends with "%CPU MEM", where MEM is the
 * physical footprint (resident + compressed + GPU-wired) such as 996M, 2.2G or 337M+ (+/- marks a change).
 * top truncates COMMAND to 16 characters; a cut-off "(Renderer)" suffix is dropped rather than shown half.
 */
export function parseMacTop(stdout: string): { name: string; cpu: number; bytes: number }[] {
  const samples = stdout.split(/^COMMAND\s+%CPU\s+MEM\s*$/m);
  if (samples.length < 2) return [];
  const rows: { name: string; cpu: number; bytes: number }[] = [];
  for (const line of samples.at(-1)!.split('\n')) {
    const match = /^(\S.*?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)([BKMGT])[+-]?\s*$/.exec(line);
    if (!match) continue;
    const name = match[1]!.replace(/\s*\([^)]*$/, '').trim();
    rows.push({ name, cpu: Number(match[2]), bytes: Math.round(Number(match[3]) * units[match[4]!]!) });
  }
  return rows;
}

export async function collectTopProcesses(deps: TelemetryCollectorDeps): Promise<
  Pick<RootCauseDetails, 'topCpuProcesses' | 'topMemoryProcesses'>
> {
  const unavailable = { topCpuProcesses: null, topMemoryProcesses: null };
  const cores = Math.max(1, deps.cpus().length);
  const memory = deps.totalmem();
  if (!Number.isFinite(memory) || memory <= 0) return unavailable;
  const readings: ProcessReading[] = [];
  const reading = (raw: string, cpu: number, bytes: number): ProcessReading | null => {
    const name = rootCauseProcessBasename(raw);
    if (!name || !Number.isFinite(cpu) || cpu < 0 || !Number.isSafeInteger(bytes) || bytes < 0) return null;
    // Windows reports CPU summed over cores, so it is normalised to Task Manager's 0-100 view.
    return { name, cpuPercent: deps.platform === 'windows' ? percent(cpu / cores) : coreShare(cpu),
      memoryMb: round(bytes / 2 ** 20), memoryPercent: percent(bytes / memory * 100) };
  };
  const add = (raw: string, cpu: number, bytes: number) => { const item = reading(raw, cpu, bytes); if (item) readings.push(item); };
  const rank = (cpuRows: ProcessReading[], memoryRows: ProcessReading[]) => ({
    topCpuProcesses: [...cpuRows].sort((a, b) => b.cpuPercent - a.cpuPercent || b.memoryMb - a.memoryMb).slice(0, 5)
      .map(({ name, cpuPercent, memoryMb }) => ({ name, cpuPercent, memoryMb })),
    topMemoryProcesses: [...memoryRows].sort((a, b) => b.memoryMb - a.memoryMb).slice(0, 5)
      .map(({ name, memoryMb, memoryPercent }) => ({ name, memoryMb, memoryPercent })),
  });

  if (deps.platform === 'macos') {
    // ps rss misses compressed and GPU memory (llama-server, browser helpers), so memory comes from top's physical
    // footprint and CPU from top's second (delta) sample. Only command, %CPU and MEM are requested: no PIDs,
    // users or arguments. ps runs alongside as the fallback and to complete names top cut at 16 characters.
    // All three run in parallel, so the whole read is bounded by 2.5 s.
    const [byMemory, byCpu, fallback] = await Promise.all([
      deps.execCommand('/usr/bin/top', ['-l', '1', '-n', '15', '-stats', 'command,cpu,mem', '-o', 'mem'], 2500).catch(() => null),
      deps.execCommand('/usr/bin/top', ['-l', '2', '-n', '15', '-s', '1', '-stats', 'command,cpu,mem', '-o', 'cpu'], 2500).catch(() => null),
      psReadings(deps, reading, 2500),
    ]);
    const known = [...new Set((fallback ?? []).map(item => item.name))];
    const parse = (result: typeof byMemory) => result?.exitCode === 0
      ? parseMacTop(result.stdout).flatMap(row => reading(completeName(row.name, known), row.cpu, row.bytes) ?? []) : [];
    const memoryRows = parse(byMemory);
    const cpuRows = parse(byCpu);
    if (!memoryRows.length && !cpuRows.length && !fallback) return unavailable;
    return rank(cpuRows.length ? cpuRows : fallback ?? [], memoryRows.length ? memoryRows : fallback ?? []);
  }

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
    const rows = await psReadings(deps, reading);
    if (!rows) return unavailable;
    readings.push(...rows);
  }

  return rank(readings, readings);
}

/**
 * top cuts COMMAND at 16 characters ("Google Chrome He"). When executable names from ps start with that text,
 * their shared prefix (without a cut-off "(Renderer)" part) is the full name, e.g. "Google Chrome Helper".
 */
export function completeName(name: string, known: string[]): string {
  if (name.length < 15) return name;
  const matches = known.filter(candidate => candidate.startsWith(name));
  if (!matches.length) return name;
  let prefix = matches[0]!;
  for (const candidate of matches) while (!candidate.startsWith(prefix)) prefix = prefix.slice(0, -1);
  prefix = prefix.replace(/\s*\([^)]*$/, '').trim();
  return prefix.length >= name.length ? prefix : name;
}

/** `comm` is the executable field. `args`/command lines, owners and PIDs are never requested. */
async function psReadings(deps: TelemetryCollectorDeps,
  reading: (raw: string, cpu: number, bytes: number) => ProcessReading | null, timeoutMs = 3000): Promise<ProcessReading[] | null> {
  const result = await deps.execCommand('/bin/ps', ['-ww', '-A', '-o', 'pcpu=', '-o', 'rss=', '-o', 'comm='], timeoutMs).catch(() => null);
  if (!result || result.exitCode !== 0) return null;
  return result.stdout.split('\n').flatMap(row => {
    const match = /^\s*(\d+(?:\.\d+)?)\s+(\d+)\s+(\S[^\r\n]*)$/.exec(row);
    return match ? reading(match[3]!, Number(match[1]), Number(match[2]) * 1024) ?? [] : [];
  });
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
      ...tier1NetworkFields(network),
    } : null,
    degradedServices: signals.services && signals.services.checkedServices.length ? signals.services.checkedServices
      .flatMap(({ name, state }) => (state === 'FAILED' || state === 'STOPPED') && /^[a-zA-Z0-9][a-zA-Z0-9._@-]{0,62}$/.test(name)
        ? [{ name, state }] : []).slice(0, 16) : null,
  };
}
