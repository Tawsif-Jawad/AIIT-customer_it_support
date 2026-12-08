/**
 * Modular Memory & Swap Pressure Collector
 * - Linux: parses `/proc/meminfo` (`MemTotal`, `MemAvailable`, `SwapTotal`, `SwapFree`)
 * - macOS: parses `/usr/bin/vm_stat` as Activity Monitor's Memory Used (App + Wired + Compressed) + `/usr/sbin/sysctl vm.swapusage`
 * - Windows: OS memory totals and CIM page-file usage
 */

import type { MemoryHealthSignal } from '../../../../packages/shared/src/index.ts';
import { queryWindows, windowsNumber, windowsRecords } from './windows.ts';
import type { TelemetryCollectorConfig, TelemetryCollectorDeps } from './types.ts';

function clampPercent(used: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0;
  const ratio = Math.max(0, Math.min(1, used / total));
  return Math.round(ratio * 1000) / 10;
}

export function parseLinuxMeminfo(meminfoText: string): MemoryHealthSignal | null {
  const kbValues = new Map<string, number>();
  for (const line of meminfoText.split('\n')) {
    const match = /^([A-Za-z0-9_()]+):\s+(\d+)/.exec(line.trim());
    if (match) kbValues.set(match[1], Number(match[2]));
  }
  const totalKb = kbValues.get('MemTotal');
  if (!totalKb || totalKb <= 0) return null;

  const availKb =
    kbValues.get('MemAvailable') ??
    (kbValues.get('MemFree') ?? 0) + (kbValues.get('Buffers') ?? 0) + (kbValues.get('Cached') ?? 0);

  const totalBytes = totalKb * 1024;
  const availableBytes = Math.max(0, Math.min(totalBytes, availKb * 1024));
  const usedBytes = Math.max(0, totalBytes - availableBytes);

  const swapTotalKb = kbValues.get('SwapTotal') ?? 0;
  const swapFreeKb = kbValues.get('SwapFree') ?? 0;
  const swapTotalBytes = Math.max(0, swapTotalKb * 1024);
  const swapUsedBytes = Math.max(0, swapTotalBytes - Math.min(swapTotalBytes, swapFreeKb * 1024));

  return {
    totalBytes,
    availableBytes,
    usedPercent: clampPercent(usedBytes, totalBytes),
    swapTotalBytes,
    swapUsedBytes,
    swapUsedPercent: swapTotalBytes > 0 ? clampPercent(swapUsedBytes, swapTotalBytes) : 0,
  };
}

function parseUnitMultiplier(unit: string): number {
  switch (unit.toUpperCase()) {
    case 'K': return 1024;
    case 'M': return 1024 * 1024;
    case 'G': return 1024 * 1024 * 1024;
    case 'T': return 1024 * 1024 * 1024 * 1024;
    default: return 1;
  }
}

export function parseMacOsMemory(
  totalBytes: number,
  vmStatStdout: string,
  swapUsageStdout: string
): MemoryHealthSignal | null {
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) return null;

  const pageSizeMatch = /page size of (\d+) bytes/i.exec(vmStatStdout);
  const pageSize = pageSizeMatch ? Number(pageSizeMatch[1]) : 16384;
  const pages = new Map<string, number>();
  for (const line of vmStatStdout.split('\n')) {
    const m = /^([^:]+):\s+(\d+)\./.exec(line.trim());
    if (m) pages.set(m[1].trim().toLowerCase(), Number(m[2]));
  }
  if (pages.size === 0) return null;

  let usedBytes: number;
  let availableBytes: number;
  if (pages.has('anonymous pages') && pages.has('pages wired down') && pages.has('pages occupied by compressor')) {
    // Activity Monitor's "Memory Used" = App Memory + Wired + Compressed. App memory is anonymous pages that
    // cannot be purged; file-backed cache (inactive/speculative) is reusable and does not count as used.
    const appPages = Math.max(0, (pages.get('anonymous pages') ?? 0) - (pages.get('pages purgeable') ?? 0));
    const wiredPages = pages.get('pages wired down') ?? 0;
    const compressedPages = pages.get('pages occupied by compressor') ?? 0;
    usedBytes = Math.min(totalBytes, (appPages + wiredPages + compressedPages) * pageSize);
    availableBytes = Math.max(0, totalBytes - usedBytes);
  } else {
    // Minimal vm_stat output: free, speculative and inactive pages are reusable. Purgeable pages are already
    // counted inside active/inactive, so they are not added a second time.
    const reusablePages = (pages.get('pages free') ?? 0) + (pages.get('pages speculative') ?? 0) + (pages.get('pages inactive') ?? 0);
    availableBytes = Math.max(0, Math.min(totalBytes, reusablePages * pageSize));
    usedBytes = Math.max(0, totalBytes - availableBytes);
  }

  let swapTotalBytes = 0;
  let swapUsedBytes = 0;
  const totalMatch = /total\s*=\s*(\d+(?:\.\d+)?)([KMGT]?)/i.exec(swapUsageStdout);
  const usedMatch = /used\s*=\s*(\d+(?:\.\d+)?)([KMGT]?)/i.exec(swapUsageStdout);
  if (totalMatch && usedMatch) {
    swapTotalBytes = Math.round(Number(totalMatch[1]) * parseUnitMultiplier(totalMatch[2] || 'M'));
    swapUsedBytes = Math.min(
      swapTotalBytes,
      Math.round(Number(usedMatch[1]) * parseUnitMultiplier(usedMatch[2] || 'M'))
    );
  }

  return {
    totalBytes,
    availableBytes,
    usedPercent: clampPercent(usedBytes, totalBytes),
    swapTotalBytes,
    swapUsedBytes,
    swapUsedPercent: swapTotalBytes > 0 ? clampPercent(swapUsedBytes, swapTotalBytes) : 0,
  };
}

export async function collectMemorySignal(
  deps: TelemetryCollectorDeps,
  _config: TelemetryCollectorConfig
): Promise<MemoryHealthSignal> {
  if (deps.platform === 'linux') {
    try {
      if (deps.exists('/proc/meminfo')) {
        const parsed = parseLinuxMeminfo(deps.readFile('/proc/meminfo'));
        if (parsed) return parsed;
      }
    } catch {
      // Fall back to standard OS totals below
    }
  }

  if (deps.platform === 'macos') {
    try {
      const totalBytes = deps.totalmem();
      const [vmRes, swapRes] = await Promise.all([
        deps.execCommand('/usr/bin/vm_stat', [], 2500),
        deps.execCommand('/usr/sbin/sysctl', ['-n', 'vm.swapusage'], 2500),
      ]);
      if (vmRes.exitCode === 0) {
        const parsed = parseMacOsMemory(totalBytes, vmRes.stdout, swapRes.exitCode === 0 ? swapRes.stdout : '');
        if (parsed) return parsed;
      }
    } catch {
      // Fall back to standard OS totals below
    }
  }

  const pageFiles = deps.platform === 'windows' ? windowsRecords(await queryWindows(deps,
    'Get-CimInstance Win32_PageFileUsage | Select-Object AllocatedBaseSize,CurrentUsage | ConvertTo-Json -Compress')) : [];
  let swapTotalBytes = 0;
  let swapUsedBytes = 0;
  for (const record of pageFiles) {
    const allocated = windowsNumber(record.AllocatedBaseSize);
    const usage = windowsNumber(record.CurrentUsage);
    if (allocated === null || usage === null) continue;
    swapTotalBytes += allocated * 1024 ** 2;
    swapUsedBytes += Math.min(allocated, usage) * 1024 ** 2;
  }
  const totalBytes = Math.max(1, deps.totalmem());
  const availableBytes = Math.max(0, Math.min(totalBytes, deps.freemem()));
  const usedBytes = Math.max(0, totalBytes - availableBytes);
  return {
    totalBytes,
    availableBytes,
    usedPercent: clampPercent(usedBytes, totalBytes),
    swapTotalBytes,
    swapUsedBytes,
    swapUsedPercent: clampPercent(swapUsedBytes, swapTotalBytes),
  };
}
