import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  APPROVED_CACHE_CONTRACTS, BOUNDED_CLEANUP, CLEANUP_ADAPTER, cleanupManifestDigest,
  type CleanupCandidate, type CleanupOutcome, type CleanupScopeIdentity,
} from '../../../packages/shared/src/cleanup-contract.ts';

export interface BoundedCleanupOptions {
  scope: string;
  mode: string;
  expectedDigest: string;
  tempRootDir: string;
  nowMs?: number;
  deadlineMs?: number;
  /** Agent principal. Defaults to the process uid; injectable only so tests can exercise the ownership rule. */
  agentUid?: number;
  /** Test seams only: run at fixed points of the execute loop. */
  beforeQuarantine?: (name: string, filePath: string) => void;
  afterQuarantine?: (name: string, quarantinedPath: string) => void;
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
 * Bounded quarantine cleanup (repair.system.cleanup_approved_temp@1.3.0).
 *
 * Threat model: any local unprivileged principal other than the agent's own uid, including the cache owner,
 * may race the cleanup. Root and the agent uid are trusted. Required OS guarantees: rename(2) within one
 * filesystem is atomic and never follows links; entries of a directory can only be changed by principals with
 * write permission on that directory.
 *
 * Controlled-directory requirement: the cache root (TMPDIR) must be owned by the agent uid and not writable by
 * group or others, so no other unprivileged principal can replace the cache directory or touch the quarantine.
 *
 * Deletion rule: a listed entry is first moved atomically into an agent-only quarantine directory on the same
 * filesystem. Only after it is there, beyond the reach of any other unprivileged principal, is its identity and
 * content verified, and only then is it unlinked. Anything swapped in before the move is verified as a mismatch
 * and is restored (no-replace hard link) or held in quarantine. It is never deleted.
 */
export function runBoundedCleanup(options: BoundedCleanupOptions): { exitCode: number; report: Record<string, unknown> } {
  const { scope, mode, expectedDigest } = options;
  const now = options.nowMs ?? Date.now();
  const agentUid = options.agentUid ?? process.getuid?.() ?? -1;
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
  let quarantine: string;
  let identity: CleanupScopeIdentity;
  try {
    root = fs.realpathSync(path.resolve(options.tempRootDir));
    target = path.join(root, contract.scope);
    quarantine = path.join(root, BOUNDED_CLEANUP.quarantineName);
    const rootStat = fs.lstatSync(root, { bigint: true });
    if (Number(rootStat.uid) !== agentUid || (Number(rootStat.mode) & 0o022) !== 0) {
      return result('SCOPE_UNSAFE', { reason: 'The cache root is not exclusively controlled by the agent.' });
    }
    const dir = fs.lstatSync(target, { bigint: true });
    if (dir.isSymbolicLink() || !dir.isDirectory() || fs.realpathSync(target) !== target) {
      return result('SCOPE_UNSAFE', { reason: 'Approved cache is not a real directory at its canonical path.' });
    }
    if (dir.dev !== rootStat.dev) return result('SCOPE_UNSAFE', { reason: 'Approved cache crosses a filesystem boundary.' });
    if ((Number(dir.mode) & 0o002) !== 0) return result('SCOPE_UNSAFE', { reason: 'Approved cache is world-writable.' });
    identity = { rootDev: String(rootStat.dev), rootIno: String(rootStat.ino), rootUid: Number(rootStat.uid),
      dirDev: String(dir.dev), dirIno: String(dir.ino), dirUid: Number(dir.uid), fsType: String(fs.statfsSync(root).type) };
  } catch (error) {
    return result(errorOutcome(error), { reason: 'Approved cache could not be inspected.' });
  }

  // A non-empty quarantine means an earlier run did not finish; nothing proceeds until it is reconciled.
  let quarantineHeld: string[] = [];
  try { quarantineHeld = fs.readdirSync(quarantine); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return result(errorOutcome(error), { reason: 'Quarantine could not be inspected.' });
  }
  if (quarantineHeld.length) {
    return result('OUTCOME_UNCERTAIN', { reason: 'Quarantine holds entries from an earlier run; reconcile before any cleanup.', quarantined: quarantineHeld.length });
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
    // Non-destructive projection against the existing recovery criterion (cache free space above 1% of total).
    const projectedFreeBytes = Math.min(before.totalBytes, before.freeBytes + bytes);
    return result(selected.length ? 'MANIFEST_READY' : 'NO_ELIGIBLE_FILES', {
      manifestDigest: digest, scope: identity, limits, files: selected.length, bytes, excluded, before,
      // Ratio is rounded: long digit runs are redacted by terminal output sanitization (card-number rule).
      projection: { projectedFreeBytes, projectedFreeRatio: before.totalBytes ? Math.round(projectedFreeBytes / before.totalBytes * 10_000) / 10_000 : 0,
        meetsRecoveryCriterion: before.totalBytes > 0 && projectedFreeBytes / before.totalBytes > 0.01 },
      candidates: selected.map(c => ({ name: c.name, ino: c.ino, bytes: c.bytes, ageSeconds: Math.floor((now - c.ctimeMs) / 1000) })),
    });
  }
  if (digest !== expectedDigest) {
    return result('ELIGIBILITY_CHANGED', { reason: 'Cache contents changed since the reviewed manifest; nothing was removed.', manifestDigest: digest });
  }
  if (!selected.length) return result('NO_ELIGIBLE_FILES', { manifestDigest: digest });

  try {
    fs.mkdirSync(quarantine, { mode: 0o700 });
    const q = fs.lstatSync(quarantine, { bigint: true });
    if (!q.isDirectory() || q.isSymbolicLink() || Number(q.uid) !== agentUid || (Number(q.mode) & 0o077) !== 0 || String(q.dev) !== identity.rootDev) {
      return result('SCOPE_UNSAFE', { reason: 'Quarantine is not an agent-only directory on the cache filesystem.', manifestDigest: digest });
    }
  } catch (error) {
    return result(errorOutcome(error), { reason: 'Quarantine could not be prepared; nothing was removed.', manifestDigest: digest });
  }

  const leasePath = path.join(target, contract.writerLease);
  let lease: number;
  try {
    lease = fs.openSync(leasePath, 'wx', 0o600);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    try { fs.rmdirSync(quarantine); } catch { /* left for reconciliation */ }
    return result(code === 'EEXIST' ? 'LEASE_HELD' : errorOutcome(error),
      { reason: 'The cache writer lease could not be acquired; nothing was removed.', manifestDigest: digest });
  }
  const removed: string[] = [];
  const restored: string[] = [];
  const held: string[] = [];
  let freedBytes = 0;
  let stop: { outcome: CleanupOutcome; reason: string } | null = null;
  try {
    for (const c of selected) {
      if (options.deadlineMs !== undefined && Date.now() >= options.deadlineMs) {
        stop = { outcome: 'TIMED_OUT', reason: 'Execution deadline reached before all listed files were processed.' };
        break;
      }
      const filePath = path.join(target, c.name);
      const parked = path.join(quarantine, crypto.randomBytes(12).toString('hex'));
      try {
        // Pre-check through a no-follow descriptor (cheap rejection; not relied on for safety).
        const pre = fs.lstatSync(filePath, { bigint: true });
        if (!pre.isFile() || pre.nlink !== 1n || String(pre.ino) !== c.ino || Number(pre.size) !== c.bytes ||
            Number(pre.ctimeMs) !== c.ctimeMs || Number(pre.uid) !== identity.dirUid) {
          stop = { outcome: 'ELIGIBILITY_CHANGED', reason: `Entry ${c.name} changed after manifest review.` };
          break;
        }
        options.beforeQuarantine?.(c.name, filePath);
        fs.renameSync(filePath, parked); // atomic; moves whatever is at the name now, never follows a link
      } catch (error) {
        stop = { outcome: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'ELIGIBILITY_CHANGED' : errorOutcome(error),
          reason: `Entry ${c.name} could not be moved to quarantine.` };
        break;
      }
      options.afterQuarantine?.(c.name, parked);
      // Verification happens only now, while the entry is out of reach of every other unprivileged principal.
      let fd: number | undefined;
      let verified = false;
      try {
        const st = fs.lstatSync(parked, { bigint: true });
        if (st.isFile() && st.nlink === 1n && String(st.ino) === c.ino && String(st.dev) === identity.dirDev &&
            Number(st.size) === c.bytes && Number(st.uid) === identity.dirUid) {
          fd = fs.openSync(parked, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
          const fst = fs.fstatSync(fd, { bigint: true });
          verified = String(fst.ino) === c.ino && digestFd(fd) === c.sha256;
        }
        if (!verified) {
          // Not the reviewed entry: put it back without replacing anything, or keep it safe in quarantine.
          try { fs.linkSync(parked, filePath); fs.unlinkSync(parked); restored.push(c.name); }
          catch { held.push(c.name); }
          stop = { outcome: 'ELIGIBILITY_CHANGED', reason: `Entry ${c.name} was replaced before removal; it was not deleted.` };
          break;
        }
        fs.unlinkSync(parked);
        if (fs.fstatSync(fd!, { bigint: true }).nlink !== 0n) {
          stop = { outcome: 'OUTCOME_UNCERTAIN', reason: `Entry ${c.name} still has links after removal; reconcile before any retry.` };
          break;
        }
        removed.push(c.name);
        freedBytes += c.bytes;
      } catch (error) {
        held.push(c.name);
        stop = { outcome: errorOutcome(error), reason: `Entry ${c.name} could not be verified or removed; it remains in quarantine.` };
        break;
      } finally {
        if (fd !== undefined) fs.closeSync(fd);
      }
    }
  } finally {
    fs.closeSync(lease);
    try { fs.unlinkSync(leasePath); } catch { stop ??= { outcome: 'OUTCOME_UNCERTAIN', reason: 'Writer lease could not be released.' }; }
    if (!held.length) { try { fs.rmdirSync(quarantine); } catch { /* reconciled on the next run */ } }
  }
  const outcome: CleanupOutcome = held.length ? 'OUTCOME_UNCERTAIN'
    : !stop ? 'COMPLETED'
    : removed.length && !['OUTCOME_UNCERTAIN', 'TIMED_OUT'].includes(stop.outcome) ? 'PARTIAL' : stop.outcome;
  return result(outcome, {
    manifestDigest: digest, listed: selected.length, removed, removedCount: removed.length, freedBytes, restored,
    heldInQuarantine: held, stopReason: stop?.reason ?? null, stopCode: stop?.outcome ?? null, before, after: capacity(),
  });
}
