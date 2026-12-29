import { createHash } from 'node:crypto';

/**
 * Approved cache contracts for the bounded quarantine cleanup (repair.system.cleanup_approved_temp@1.3.0).
 * A file inside the cache directory is not eligible merely by location: it must match the cache owner's
 * entry naming, be owned by the cache owner, be single-link, on the same filesystem, and be older than the
 * contract's minimum age.
 *
 * Limit sources:
 * - maxFiles 10, maxBytes 1 MiB, minAge 24 h: the reviewed cleanup pilot contract (`cleanup-pilot-review.ts`,
 *   `cleanupPilot.maxFiles/maxBytes` and its 86,400,000 ms age rule).
 * - entry pattern and writer lease: the managed cache consumer contract used by the isolated lab endpoint
 *   (`entry-NNN.bin`, `.writer-lease`), first reviewed in the Milestone 9C cleanup pilot.
 * - manifest TTL 15 min: the storage advisory evidence freshness window (`storage-advisory.ts`, MAX_AGE_MS).
 */
export interface ApprovedCacheContract {
  scope: string;
  entryPattern: RegExp;
  writerLease: string;
  maxFiles: number;
  maxBytes: number;
  minAgeMs: number;
  manifestTtlMs: number;
}

export const APPROVED_CACHE_CONTRACTS: Readonly<Record<string, ApprovedCacheContract>> = {
  'aiit-agent-cache': {
    scope: 'aiit-agent-cache',
    entryPattern: /^entry-[0-9]{3}\.bin$/,
    writerLease: '.writer-lease',
    maxFiles: 10,
    maxBytes: 1_048_576,
    minAgeMs: 86_400_000,
    manifestTtlMs: 15 * 60_000,
  },
};

export const CLEANUP_ADAPTER = 'bounded-cleanup@1.3.0';

/** The reviewed bounded cleanup and its read-only manifest. Earlier versions are non-executable reservations. */
export const BOUNDED_CLEANUP = {
  commandId: 'repair.system.cleanup_approved_temp', version: '1.3.0',
  manifestCommandId: 'diag.system.cleanup_manifest', manifestVersion: '1.1.0',
  quarantineName: '.aiit-cleanup-quarantine',
} as const;

export type CleanupOutcome =
  | 'MANIFEST_READY' | 'NO_ELIGIBLE_FILES' | 'COMPLETED' | 'PARTIAL' | 'TIMED_OUT'
  | 'SCOPE_UNSAFE' | 'SCOPE_CHANGED' | 'ELIGIBILITY_CHANGED' | 'MANIFEST_INVALID' | 'PERMISSION_DENIED'
  | 'LEASE_HELD' | 'FILESYSTEM_ERROR' | 'OUTCOME_UNCERTAIN';

export interface CleanupCandidate { name: string; ino: string; bytes: number; ctimeMs: number; sha256: string }
export interface CleanupScopeIdentity { rootDev: string; rootIno: string; rootUid: number; dirDev: string; dirIno: string; dirUid: number; fsType: string }

/** Canonical digest over everything the approval reviews. Excludes time so the agent can re-derive it. */
export function cleanupManifestDigest(contract: ApprovedCacheContract, scope: CleanupScopeIdentity, candidates: readonly CleanupCandidate[]) {
  const canonical = JSON.stringify({
    adapter: CLEANUP_ADAPTER, contract: contract.scope, maxFiles: contract.maxFiles, maxBytes: contract.maxBytes, minAgeMs: contract.minAgeMs,
    scope: [scope.rootDev, scope.rootIno, scope.rootUid, scope.dirDev, scope.dirIno, scope.dirUid, scope.fsType],
    candidates: candidates.map(c => [c.name, c.ino, c.bytes, c.ctimeMs, c.sha256]),
  });
  return createHash('sha256').update(canonical).digest('hex');
}

/** Parses an agent report line. Returns null for anything that is not a well-formed bounded cleanup report. */
export function parseCleanupReport(stdout: string): Record<string, unknown> & { outcome: CleanupOutcome; mode: string } | null {
  try {
    const value = JSON.parse(stdout.trim().split('\n').at(-1) ?? '');
    return value && value.adapter === CLEANUP_ADAPTER && typeof value.outcome === 'string' && typeof value.mode === 'string' ? value : null;
  } catch {
    return null;
  }
}
