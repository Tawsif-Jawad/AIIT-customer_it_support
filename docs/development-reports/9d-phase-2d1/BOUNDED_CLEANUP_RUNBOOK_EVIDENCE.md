# Bounded cleanup runbook evidence

**Replacement:** `repair.system.cleanup_approved_temp@1.2.0`, plus a read-only dry run, `diag.system.cleanup_manifest@1.0.0`.

**Activation:** `1.2.0` ships `enabled: false`. The server and the agent both refuse it until a reviewed activation change, and tests enable it only inside their own process.

**Other versions:** `1.0.0` is unchanged and is never selected for HIGH-severity incidents. `1.1.0` remains a reserved review-only entry. The Milestone 9C branch uses `1.1.0` for a different pilot, so the new version avoids colliding with it.

**Code:**
- agent: `apps/worker/src/bounded-cleanup.ts`
- contract: `packages/shared/src/cleanup-contract.ts`

## Limits and their sources

| Limit | Value | Source |
|---|---|---|
| Max files | 10 | Reviewed cleanup pilot contract (`cleanupPilot.maxFiles`) |
| Max bytes | 1 MiB | `cleanupPilot.maxBytes` |
| Minimum age (kernel ctime) | 24 h | Pilot review rule (86,400,000 ms) |
| Manifest lifetime | 15 min | Storage advisory evidence freshness (`MAX_AGE_MS`) |
| Execution timeout | 12 s, with a 1 s internal margin | Registry, same as 1.0.0 |
| Eligible names and writer lease | `entry-NNN.bin`, `.writer-lease` | Managed cache consumer contract (lab endpoint, 9C pilot) |

## Safety controls

| Control | Implementation | Test |
|---|---|---|
| Exact directory | Only `aiit-agent-cache`, from `APPROVED_CACHE_CONTRACTS` | Traversal and unknown scope give `MANIFEST_INVALID` |
| Canonical path | `realpath` equals the joined path; a symlinked directory is refused | Symlinked cache gives `SCOPE_UNSAFE` |
| Filesystem and mount identity | Directory `dev` equals the root `dev`; root dev, directory dev and inode, owner and fs type are in the digest | Directory swap mid-run gives `SCOPE_CHANGED` |
| Ownership | File uid equals directory owner uid; a world-writable directory is refused | World-writable gives `SCOPE_UNSAFE`. A foreign-uid file needs root to create, so it is **not exercised** |
| Eligibility | Contract name pattern, regular file, single link, same device, ctime of at least 24 h | Recent, symlink, hard-link and non-contract files are excluded and counted |
| Count and byte bounds | Oldest first, capped at 10 files and 1 MiB; the rest are counted as `overLimit` | 12 files: 10 selected. 3 × 400 kB: 2 selected |
| Manifest binding | Execute re-derives the manifest and must match the approved digest | Tampered digest or changed content: nothing removed |
| Race protection | Writer lease; per-file no-follow descriptor re-check (inode, size, ctime, uid, links, SHA-256); re-`lstat` of directory and file; after `unlink`, the held descriptor must show 0 links | File swap stops the run with an exact partial result |
| Concurrency | Exclusive lease file, plus one active job per device on the server | Lease present gives `LEASE_HELD` |
| Least privilege | Standard agent, no elevation, Linux only | Registry |
| Protected files | Dot files, non-contract names and anything outside the directory are never candidates | Sentinels' hashes unchanged |
| Partial failure | Stops at the first anomaly and reports `removed[]`, `freedBytes`, `stopCode` and before/after capacity | `EACCES` part-way gives `PARTIAL` |
| Timeout | Deadline checked before every file | `TIMED_OUT`, nothing removed |
| Interrupted run | A leftover lease blocks every later run until reconciled | `LEASE_HELD` |
| Audit | Sealed job result, lifecycle audit events and approval audit events | Lifecycle tests |

Outcomes are `MANIFEST_READY`, `NO_ELIGIBLE_FILES`, `COMPLETED`, `PARTIAL`, `TIMED_OUT`, `SCOPE_UNSAFE`, `SCOPE_CHANGED`, `ELIGIBILITY_CHANGED`, `MANIFEST_INVALID`, `PERMISSION_DENIED`, `LEASE_HELD`, `FILESYSTEM_ERROR` and `OUTCOME_UNCERTAIN`. Only `COMPLETED` exits 0.

## Limitations

- **Race protection is not complete.** Node has no `openat`/`unlinkat`, so unlinking is by path. There is a window between the final `lstat` and `unlink`. The post-unlink link-count check detects a replaced inode and reports `OUTCOME_UNCERTAIN`, but it cannot prevent the deletion. A same-uid writer that ignores the lease can still race. The 2770 directory owned by the cache user limits writers to that user and group.
- **Not exercised without root:** foreign-owner files and real mount-boundary crossings. Both are code-checked only.
- **The agent's pre-check and verification steps ignored the agent's temp root (pre-existing bug), now fixed.** The lab sets TMPDIR to the same directory, so it was unaffected.

The tests in `tests/bounded-cleanup.test.ts` (11/11 passed) use fresh `mkdtemp` fixtures only.
