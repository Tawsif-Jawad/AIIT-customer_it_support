/**
 * Modular CPU Utilization & Runaway-Process Collector
 * Supports Linux and macOS natively using kernel CPU tick deltas + `ps` executable basenames,
 * with Windows performance counters for the busiest executable.
 */

import path from 'node:path';
import type { CpuInfo } from 'node:os';
import type { CpuHealthSignal, RunawayProcessSample, SupportedPlatform } from '../../../../packages/shared/src/index.ts';
import { queryWindows, windowsNumber, windowsRecords } from './windows.ts';
import type { CpuTickSnapshot, TelemetryCollectorConfig, TelemetryCollectorDeps } from './types.ts';

const SAFE_BASENAME_CHARS_RE = /[^a-zA-Z0-9._+:()[\]-]/g;

export function snapshotCpuTicks(cpus: readonly CpuInfo[]): CpuTickSnapshot {
  let idle = 0;
  let total = 0;
  for (const core of cpus) {
    const t = core.times;
    const coreTotal = t.user + t.nice + t.sys + t.irq + t.idle;
    idle += t.idle;
    total += coreTotal;
  }
  return { idle, total };
}

export function computeCpuUtilizationPercent(prev: CpuTickSnapshot, next: CpuTickSnapshot): number {
  const totalDelta = next.total - prev.total;
  const idleDelta = next.idle - prev.idle;
  if (totalDelta <= 0) return 0;
  const busyRatio = Math.max(0, Math.min(1, (totalDelta - idleDelta) / totalDelta));
  return Math.round(busyRatio * 1000) / 10;
}

/**
 * Strips paths, spaces, and non-identifier characters so ONLY the executable basename is retained.
 * Never returns command-line arguments, file paths, or user data.
 */
export function sanitizeProcessExecutableName(rawComm: string): string {
  const trimmed = rawComm.trim();
  if (!trimmed) return 'unknown';
  let candidate: string;
  const winExe = /([^\\/\s][^\\/]*?\.(?:exe|com|bat|cmd))(?=\s|$)/i.exec(trimmed);
  if (/^[A-Za-z]:\\/.test(trimmed) && winExe) {
    candidate = winExe[1];
  } else {
    // POSIX: drop arguments (first whitespace token), then keep only the basename.
    candidate = trimmed.split(/\s+/)[0] || 'unknown';
  }
  const base = path.posix.basename(candidate.replace(/\\/g, '/'));
  const cleaned = base.replace(SAFE_BASENAME_CHARS_RE, '').slice(0, 64);
  return cleaned || 'unknown';
}

export function parsePsTopProcessOutput(
  stdout: string,
  thresholdPercent: number
): RunawayProcessSample | null {
  let best: RunawayProcessSample | null = null;
  for (const rawLine of stdout.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /^(\d+)\s+(\d+(?:\.\d+)?)\s+(.+)$/.exec(line);
    if (!match) continue;
    const pid = Number(match[1]);
    const cpuPercent = Math.round(Number(match[2]) * 10) / 10;
    const commandName = sanitizeProcessExecutableName(match[3]);
    if (!Number.isInteger(pid) || pid < 1 || !Number.isFinite(cpuPercent)) continue;
    if (cpuPercent >= thresholdPercent && (!best || cpuPercent > best.cpuPercent)) {
      best = { pid, commandName, cpuPercent };
    }
  }
  return best;
}

async function detectRunawayProcess(
  platform: SupportedPlatform,
  deps: TelemetryCollectorDeps,
  thresholdPercent: number
): Promise<RunawayProcessSample | null> {
  if (platform === 'windows') {
    const cores = Math.max(1, deps.cpus().length);
    const records = windowsRecords(await queryWindows(deps,
      "Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | Where-Object { $_.IDProcess -gt 0 } | Sort-Object PercentProcessorTime -Descending | Select-Object -First 1 IDProcess,Name,PercentProcessorTime | ConvertTo-Json -Compress"));
    const top = records[0];
    const pid = windowsNumber(top?.IDProcess);
    const raw = windowsNumber(top?.PercentProcessorTime);
    if (!pid || raw === null || typeof top?.Name !== 'string') return null;
    const cpuPercent = Math.round(Math.min(100, raw / cores) * 10) / 10;
    return cpuPercent >= thresholdPercent ? { pid, commandName: sanitizeProcessExecutableName(top.Name), cpuPercent } : null;
  }
  const psBin = '/bin/ps';
  const args =
    platform === 'macos'
      ? ['-Ao', 'pid=,pcpu=,comm=', '-r']
      : ['-eo', 'pid=,pcpu=,comm=', '--sort=-pcpu'];
  let res = await deps.execCommand(psBin, args, 3000);
  if (res.exitCode !== 0 && platform === 'linux') {
    // BusyBox / minimal POSIX ps fallback without --sort
    res = await deps.execCommand(psBin, ['-o', 'pid=,pcpu=,comm='], 3000);
  }
  if (res.exitCode !== 0 || !res.stdout) return null;
  return parsePsTopProcessOutput(res.stdout, thresholdPercent);
}

export async function collectCpuSignal(
  deps: TelemetryCollectorDeps,
  config: TelemetryCollectorConfig,
  previousTicks: CpuTickSnapshot | null
): Promise<{ signal: CpuHealthSignal; nextTicks: CpuTickSnapshot }> {
  const initialCpus = deps.cpus();
  const coreCount = Math.max(1, initialCpus.length);
  let baseline = previousTicks;
  let current: CpuTickSnapshot;

  if (!baseline) {
    baseline = snapshotCpuTicks(initialCpus);
    await deps.sleepMs(120);
    current = snapshotCpuTicks(deps.cpus());
  } else {
    current = snapshotCpuTicks(initialCpus);
    if (current.total <= baseline.total) {
      await deps.sleepMs(80);
      current = snapshotCpuTicks(deps.cpus());
    }
  }

  const utilizationPercent = computeCpuUtilizationPercent(baseline, current);
  const rawLoad = deps.loadavg()[0] ?? 0;
  const loadAvg1m = Number.isFinite(rawLoad) && rawLoad >= 0 ? Math.round(rawLoad * 100) / 100 : 0;
  const threshold = config.runawayProcessCpuThresholdPercent ?? 85;
  const runawayProcess = await detectRunawayProcess(deps.platform, deps, threshold);

  return {
    signal: {
      utilizationPercent,
      loadAvg1m,
      coreCount,
      runawayProcess,
    },
    nextTicks: current,
  };
}
