import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  APPROVED_CACHE_CONTRACTS, CLEANUP_ADAPTER, cleanupManifestDigest,
  type CleanupCandidate, type CleanupOutcome, type CleanupScopeIdentity,
} from '../../../packages/shared/src/cleanup-contract.ts';

export interface BoundedCleanupOptions {
  scope: string;
  mode: string;
  expectedDigest: string;
  tempRootDir: string;
  nowMs?: number;
  deadlineMs?: number;
  /** Test seam only: runs after a file is verified and immediately before it is unlinked. */
  beforeUnlink?: (name: string, filePath: string) => void;
}

const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;

function digestFd(fd: number) {
  const hash = crypto.createHash('sha256');
  const buffer = Buffer.allocUnsafe(65_536);
  let position = 0;
  for (;;) {
    const read = fs.readSync(fd, buffer, 0, buffer.length, position);
    if (!read) return hash.digest('hex');
    hash.update(buffer.subarray(0, read));
    position += read;
  }
}

function errorOutcome(error: unknown): CleanupOutcome {
  const code = (error as NodeJS.ErrnoException)?.code;
  return code === 'EACCES' || code === 'EPERM' ? 'PERMISSION_DENIED' : 'FILESYSTEM_ERROR';
}

/**
 * Bounded manifest cleanup. dry_run inventories and deletes nothing. execute re-derives the manifest,
 * refuses unless it equals the approved digest, holds the cache writer lease, re-verifies every file through
 * a no-follow descriptor immediately before unlink, and confirms afterwards that the verified inode is the one
 * that was unlinked (link count 0 on the held descriptor). It stops at the first anomaly and reports exactly
 * which files were removed.
 */
export function runBoundedCleanup(options: BoundedCleanupOptions): { exitCode: number; report: Record<string, unknown> } {
  const { scope, mode, expectedDigest } = options;
  const now = options.nowMs ?? Date.now();
  const contract = APPROVED_CACHE_CONTRACTS[scope];
  const result = (outcome: CleanupOutcome, extra: Record<string, unknown> = {}) => ({
    exitCode: outcome === 'COMPLETED' || (mode === 'dry_run' && (outcome === 'MANIFEST_READY' || outcome === 'NO_ELIGIBLE_FILES')) ? 0 : 1,
    report: { adapter: CLEANUP_ADAPTER, mode, outcome, ...extra },
  });
  if (!contract || !['dry_run', 'execute'].includes(mode) ||
      !(mode === 'dry_run' ? expectedDigest === 'none' : /^[a-f0-9]{64}$/.test(expectedDigest))) {
    return result('MANIFEST_INVALID', { reason: 'Request is outside the approved cleanup contract.' });
  }

  let root: string;
  let target: string;
  let identity: CleanupScopeIdentity;
  try {
    root = fs.realpathSync(path.resolve(options.tempRootDir));
    target = path.join(root, contract.scope);
    const rootStat = fs.lstatSync(root, { bigint: true });
    const dir = fs.lstatSync(target, { bigint: true });
    if (dir.isSymbolicLink() || !dir.isDirectory() || fs.realpathSync(target) !== target) {
      return result('SCOPE_UNSAFE', { reason: 'Approved cache is not a real directory at its canonical path.' });
    }
    if (dir.dev !== rootStat.dev) return result('SCOPE_UNSAFE', { reason: 'Approved cache crosses a filesystem boundary.' });
    if ((Number(dir.mode) & 0o002) !== 0) return result('SCOPE_UNSAFE', { reason: 'Approved cache is world-writable.' });
    identity = { rootDev: String(rootStat.dev), dirDev: String(dir.dev), dirIno: String(dir.ino), dirUid: Number(dir.uid),
      fsType: String(fs.statfsSync(root).type) };
  } catch (error) {
    return result(errorOutcome(error), { reason: 'Approved cache could not be inspected.' });
  }

  const excluded = { otherNames: 0, notRegular: 0, multiLink: 0, foreignOwner: 0, otherDevice: 0, tooRecent: 0, overLimit: 0, unreadable: 0 };
  const eligible: CleanupCandidate[] = [];
  for (const name of fs.readdirSync(target).sort()) {
    if (name === contract.writerLease) continue;
    if (!contract.entryPattern.test(name)) { excluded.otherNames++; continue; }
    const filePath = path.join(target, name);
    let fd: number | undefined;
    try {
      const st = fs.lstatSync(filePath, { bigint: true });
      if (!st.isFile()) { excluded.notRegular++; continue; }
      if (st.nlink !== 1n) { excluded.multiLink++; continue; }
      if (Number(st.uid) !== identity.dirUid) { excluded.foreignOwner++; continue; }
      if (String(st.dev) !== identity.dirDev) { excluded.otherDevice++; continue; }
      const ctimeMs = Number(st.ctimeMs);
      if (now - ctimeMs < contract.minAgeMs) { excluded.tooRecent++; continue; }
      fd = fs.openSync(filePath, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
      const held = fs.fstatSync(fd, { bigint: true });
      if (held.ino !== st.ino || held.dev !== st.dev || !held.isFile()) { excluded.notRegular++; continue; }
      eligible.push({ name, ino: String(st.ino), bytes: Number(st.size), ctimeMs, sha256: digestFd(fd) });
    } catch {
      excluded.unreadable++;
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }
  eligible.sort((a, b) => a.ctimeMs - b.ctimeMs || a.name.localeCompare(b.name));
  const selected: CleanupCandidate[] = [];
  let bytes = 0;
  for (const item of eligible) {
    if (selected.length >= contract.maxFiles || bytes + item.bytes > contract.maxBytes) { excluded.overLimit++; continue; }
    selected.push(item);
    bytes += item.bytes;
  }
  const digest = cleanupManifestDigest(contract, identity, selected);
  const capacity = () => {
    const v = fs.statfsSync(root);
    return { freeBytes: v.bavail * v.bsize, totalBytes: v.blocks * v.bsize };
  };
  const before = capacity();
  const limits = { maxFiles: contract.maxFiles, maxBytes: contract.maxBytes, minAgeSeconds: contract.minAgeMs / 1000,
    manifestTtlSeconds: contract.manifestTtlMs / 1000 };

  if (mode === 'dry_run') {
    return result(selected.length ? 'MANIFEST_READY' : 'NO_ELIGIBLE_FILES', {
      manifestDigest: digest, scope: identity, limits, files: selected.length, bytes, excluded, before,
      candidates: selected.map(c => ({ name: c.name, ino: c.ino, bytes: c.bytes, ageSeconds: Math.floor((now - c.ctimeMs) / 1000) })),
    });
  }
  if (digest !== expectedDigest) {
    return result('ELIGIBILITY_CHANGED', { reason: 'Cache contents changed since the reviewed manifest; nothing was removed.', manifestDigest: digest });
  }
  if (!selected.length) return result('NO_ELIGIBLE_FILES', { manifestDigest: digest });

  const leasePath = path.join(target, contract.writerLease);
  let lease: number;
  try {
    lease = fs.openSync(leasePath, 'wx', 0o600);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return result(code === 'EEXIST' ? 'LEASE_HELD' : errorOutcome(error),
      { reason: 'The cache writer lease could not be acquired; nothing was removed.', manifestDigest: digest });
  }
  const removed: string[] = [];
  let freedBytes = 0;
  let stop: { outcome: CleanupOutcome; reason: string } | null = null;
  try {
    for (const c of selected) {
      if (options.deadlineMs !== undefined && Date.now() >= options.deadlineMs) {
        stop = { outcome: 'TIMED_OUT', reason: 'Execution deadline reached before all listed files were processed.' };
        break;
      }
      const dir = fs.lstatSync(target, { bigint: true });
      if (dir.isSymbolicLink() || String(dir.dev) !== identity.dirDev || String(dir.ino) !== identity.dirIno) {
        stop = { outcome: 'SCOPE_CHANGED', reason: 'The approved cache directory was replaced during cleanup.' };
        break;
      }
      const filePath = path.join(target, c.name);
      let fd: number | undefined;
      try {
        fd = fs.openSync(filePath, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
        const held = fs.fstatSync(fd, { bigint: true });
        if (!held.isFile() || held.nlink !== 1n || String(held.ino) !== c.ino || Number(held.size) !== c.bytes ||
            Number(held.ctimeMs) !== c.ctimeMs || Number(held.uid) !== identity.dirUid || digestFd(fd) !== c.sha256) {
          stop = { outcome: 'ELIGIBILITY_CHANGED', reason: `Entry ${c.name} changed after manifest review.` };
          break;
        }
        options.beforeUnlink?.(c.name, filePath);
        if (String(fs.lstatSync(filePath, { bigint: true }).ino) !== c.ino) {
          stop = { outcome: 'ELIGIBILITY_CHANGED', reason: `Entry ${c.name} was replaced before removal.` };
          break;
        }
        fs.unlinkSync(filePath);
        if (fs.fstatSync(fd, { bigint: true }).nlink !== 0n) {
          stop = { outcome: 'OUTCOME_UNCERTAIN', reason: `A different inode was unlinked at ${c.name}; reconcile before any retry.` };
          break;
        }
        removed.push(c.name);
        freedBytes += c.bytes;
      } catch (error) {
        stop = { outcome: errorOutcome(error), reason: `Entry ${c.name} could not be processed.` };
        break;
      } finally {
        if (fd !== undefined) fs.closeSync(fd);
      }
    }
  } finally {
    fs.closeSync(lease);
    try { fs.unlinkSync(leasePath); } catch { stop ??= { outcome: 'OUTCOME_UNCERTAIN', reason: 'Writer lease could not be released.' }; }
  }
  const outcome: CleanupOutcome = !stop ? 'COMPLETED'
    : removed.length && !['OUTCOME_UNCERTAIN', 'TIMED_OUT'].includes(stop.outcome) ? 'PARTIAL' : stop.outcome;
  return result(outcome, {
    manifestDigest: digest, listed: selected.length, removed, removedCount: removed.length, freedBytes,
    stopReason: stop?.reason ?? null, stopCode: stop?.outcome ?? null, before, after: capacity(),
  });
}
