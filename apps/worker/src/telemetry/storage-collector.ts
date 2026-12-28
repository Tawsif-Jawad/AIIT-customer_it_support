/**
 * Modular Storage Capacity & Inode Pressure Collector
 * Uses OS mount discovery + `fs.statfsSync` (`bigint: true`) on Linux & macOS
 * to measure byte utilization and inode exhaustion with zero user-file inspection.
 */

import type { MountCapacitySample, StorageHealthSignal } from '../../../../packages/shared/src/index.ts';
import { queryWindows, windowsNumber, windowsRecords } from './windows.ts';
import type { TelemetryCollectorConfig, TelemetryCollectorDeps } from './types.ts';

const IGNORED_LINUX_FSTYPES = new Set([
  'proc',
  'sysfs',
  'devtmpfs',
  'devpts',
  'cgroup',
  'cgroup2',
  'pstore',
  'bpf',
  'tracefs',
  'debugfs',
  'securityfs',
  'hugetlbfs',
  'mqueue',
  'configfs',
  'fusectl',
  'autofs',
  'nsfs',
  'squashfs',
  'overlay',
  'ramfs',
  'rpc_pipefs',
  'nfs', 'nfs4', 'cifs', 'smb3', 'fuse.sshfs',
  'binfmt_misc',
]);

function roundPct(used: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0;
  return Math.round(Math.max(0, Math.min(1, used / total)) * 1000) / 10;
}

export function parseLinuxProcMounts(procMountsText: string): Array<{ mountPoint: string; fstype: string }> {
  const discovered: Array<{ mountPoint: string; fstype: string }> = [];
  const seen = new Set<string>();
  for (const rawLine of procMountsText.split('\n')) {
    const parts = rawLine.trim().split(/\s+/);
    if (parts.length < 3) continue;
    const mountPoint = parts[1].replace(/\\040/g, ' ');
    const fstype = parts[2];
    if (IGNORED_LINUX_FSTYPES.has(fstype)) continue;
    if (['/proc', '/sys', '/dev', '/run'].some(p => mountPoint === p || mountPoint.startsWith(p + '/'))) {
      continue;
    }
    if (!seen.has(mountPoint)) {
      seen.add(mountPoint);
      discovered.push({ mountPoint, fstype });
    }
  }
  return discovered;
}

function measureMount(
  deps: TelemetryCollectorDeps,
  mountPoint: string,
  fstype?: string
): MountCapacitySample | null {
  try {
    const stat = deps.statfs(mountPoint);
    const bsize = BigInt(stat.bsize);
    const blocks = BigInt(stat.blocks);
    const bavail = BigInt(stat.bavail);
    if (bsize <= 0n || blocks <= 0n) return null;

    const totalBig = blocks * bsize;
    const availBig = bavail < 0n ? 0n : bavail > blocks ? totalBig : bavail * bsize;
    const totalBytes = Number(totalBig > BigInt(Number.MAX_SAFE_INTEGER) ? BigInt(Number.MAX_SAFE_INTEGER) : totalBig);
    const availableBytes = Number(availBig > BigInt(totalBytes) ? BigInt(totalBytes) : availBig);
    const usedBytes = Math.max(0, totalBytes - availableBytes);
    const usedPercent = roundPct(usedBytes, totalBytes);

    let inodesTotal: number | null = null;
    let inodesAvailable: number | null = null;
    let inodeUsedPercent: number | null = null;

    const filesBig = BigInt(stat.files ?? 0);
    const ffreeBig = BigInt(stat.ffree ?? 0);
    if (deps.platform !== 'windows' && filesBig > 0n && filesBig <= BigInt(Number.MAX_SAFE_INTEGER)) {
      inodesTotal = Number(filesBig);
      inodesAvailable = Number(ffreeBig < 0n ? 0n : ffreeBig > filesBig ? filesBig : ffreeBig);
      inodeUsedPercent = roundPct(Math.max(0, inodesTotal - inodesAvailable), inodesTotal);
    }

    return {
      mountPoint,
      ...(fstype ? { fstype } : {}),
      totalBytes,
      availableBytes,
      usedPercent,
      inodesTotal,
      inodesAvailable,
      inodeUsedPercent,
    };
  } catch {
    return null;
  }
}

export async function collectStorageSignal(
  deps: TelemetryCollectorDeps,
  config: TelemetryCollectorConfig
): Promise<StorageHealthSignal> {
  const candidates: Array<{ mountPoint: string; fstype?: string }> = [];

  if (deps.platform === 'linux') {
    try {
      if (deps.exists('/proc/mounts')) {
        candidates.push(...parseLinuxProcMounts(deps.readFile('/proc/mounts')));
      }
    } catch {
      // Fallback below
    }
    if (candidates.length === 0) candidates.push({ mountPoint: '/' });
  } else if (deps.platform === 'macos') {
    candidates.push({ mountPoint: '/', fstype: 'apfs' });
    if (deps.exists('/System/Volumes/Data')) {
      candidates.push({ mountPoint: '/System/Volumes/Data', fstype: 'apfs' });
    }
  }

  for (const extra of deps.platform === 'windows' ? [] : config.monitoredMounts || []) {
    if (extra && !candidates.some(c => c.mountPoint === extra)) {
      candidates.push({ mountPoint: extra });
    }
  }

  const systemMounts = new Set(['/', '/System/Volumes/Data', '/usr', '/var', '/tmp']);
  const reportable = config.rootCause ? candidates.filter(({ mountPoint }) => systemMounts.has(mountPoint)) : candidates;
  const mounts: MountCapacitySample[] = [];
  if (deps.platform === 'windows') {
    const volumes = windowsRecords(await queryWindows(deps,
      "Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | Select-Object DeviceID,Size,FreeSpace | ConvertTo-Json -Compress"));
    for (const volume of volumes.slice(0, 16)) {
      const totalBytes = windowsNumber(volume.Size);
      const availableBytes = windowsNumber(volume.FreeSpace);
      if (typeof volume.DeviceID !== 'string' || !/^[A-Z]:$/i.test(volume.DeviceID) || !totalBytes ||
          availableBytes === null || availableBytes > totalBytes) continue;
      mounts.push({ mountPoint: volume.DeviceID + '\\', totalBytes, availableBytes,
        usedPercent: roundPct(totalBytes - availableBytes, totalBytes),
        inodesTotal: null, inodesAvailable: null, inodeUsedPercent: null });
    }
  }
  const seenCapacitySignatures = new Set<string>();
  for (const candidate of reportable.slice(0, 16)) {
    const sample = measureMount(deps, candidate.mountPoint, candidate.fstype);
    if (!sample) continue;
    // Deduplicate APFS firmlinks sharing identical block/free geometry on macOS unless explicitly listed
    const sig =
      deps.platform === 'macos' && !(config.monitoredMounts || []).includes(sample.mountPoint)
        ? `${sample.totalBytes}:${sample.inodesTotal}`
        : sample.mountPoint;
    if (seenCapacitySignatures.has(sig) && sample.mountPoint === '/System/Volumes/Data') continue;
    seenCapacitySignatures.add(sig);
    mounts.push(sample);
  }

  // Nothing could be read (a busy PC can time out): that is "no reading", never "0% used", which would close a real disk alert.
  if (!mounts.length) throw new Error('NO_VOLUME_READING');

  let worstUsedPercent = 0;
  let worstInodeUsedPercent: number | null = null;
  let criticalMount: string | null = null;
  let worstScore = -1;

  for (const m of mounts) {
    if (m.usedPercent > worstUsedPercent) worstUsedPercent = m.usedPercent;
    if (m.inodeUsedPercent !== null && (worstInodeUsedPercent === null || m.inodeUsedPercent > worstInodeUsedPercent)) {
      worstInodeUsedPercent = m.inodeUsedPercent;
    }
    const effective = Math.max(m.usedPercent, m.inodeUsedPercent ?? 0);
    if (effective > worstScore) {
      worstScore = effective;
      criticalMount = m.mountPoint;
    }
  }

  return {
    mounts,
    worstUsedPercent,
    worstInodeUsedPercent,
    criticalMount,
  };
}
