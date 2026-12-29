# Filesystem safety evidence

**Verdict: the last-moment replacement race is prevented, within the stated threat model.** Version 1.2.0 deleted by path, so it could only detect a replacement after the fact. It is replaced by `repair.system.cleanup_approved_temp@1.3.0`, which never deletes anything at a path that another unprivileged principal can still change. Version 1.3.0 ships disabled.

## Threat model

- **Trusted:** root and the agent's own uid.
- **Adversary:** any other local unprivileged principal, including the cache-owning consumer (uid `aiitcache` in the lab) and the employee. The adversary may create, rename, replace, link or symlink entries in the cache directory at any moment.
- **Required OS guarantees (POSIX and Linux):**
  - `rename(2)` within one filesystem is atomic and does not follow links;
  - changing a directory's entries requires write permission on that directory;
  - `open(O_NOFOLLOW)` refuses symlinks;
  - `link(2)` does not replace an existing name.
- **Out of scope:**
  - A writer holding an already-open descriptor can change bytes after verification. The writer lease and the 24-hour age rule keep cooperative writers out; content written later only affects the inode that was already verified as the reviewed entry.
  - Root and agent-uid compromise.

## Mechanism (`apps/worker/src/bounded-cleanup.ts`)

1. **Controlled root.** The cache root (`TMPDIR`) must be owned by the agent uid and must not be group- or other-writable. Otherwise the run returns `SCOPE_UNSAFE`. This means no other unprivileged principal can rename or replace the cache directory or touch the quarantine.
2. **Agent-only quarantine.** `.aiit-cleanup-quarantine` sits in the root: mode 0700, owned by the agent, same device. It is checked after creation.
3. **Per listed entry:**
   - a cheap pre-check;
   - an atomic `rename` into the quarantine (this moves whatever is at that name now);
   - then, **only once the entry is out of every other principal's reach**, verification: regular file, a single link, inode, device, size, owner, and a SHA-256 read through a no-follow descriptor;
   - then `unlink`, and confirmation that the held descriptor shows zero links.
4. **A mismatch is never deleted.** It is restored with a no-replace `link`, or kept in quarantine if that fails, and the run stops.
5. **No retry after uncertainty.** A non-empty quarantine makes every later dry run and execution return `OUTCOME_UNCERTAIN` until a person reconciles it.

**Approaches considered.**

- **`openat`/`unlinkat` through a native helper.** Rejected. Node has no binding, and a privileged helper is not needed once the root is agent-controlled.
- **Coordinating with the cache owner.** Retained: the writer lease.
- **Quarantine.** Adopted.
- **Restricting the runbook to application-controlled directories.** Adopted as the controlled-root rule.

## Fixture tests (`tests/bounded-cleanup.test.ts`, 12/12 passed)

| Case | Result |
|---|---|
| File replaced after review, immediately before the move | The replacement is restored intact; earlier files are removed; result `PARTIAL` with the exact `removed`/`restored` lists |
| Symlink or hard link swapped in | Nothing deleted; protected target unchanged |
| Cache directory replaced mid-run | Original untouched; copy restored; nothing deleted |
| Cache root replaced (changed inode) | Digest mismatch (`ELIGIBILITY_CHANGED`), nothing removed |
| Root not agent-owned or group-writable; world-writable or symlinked cache | `SCOPE_UNSAFE` |
| Failure after quarantine | Entry held (not deleted); `OUTCOME_UNCERTAIN`; every later run refuses |
| Tampered or stale manifest; malformed request | Nothing removed |
| Limits (12 files, then 3 × 400 kB) | 10 files and 2 files selected |
| Recent files (24-hour rule, evaluated with an explicit clock; no timestamp altered) | Excluded |
| Lease held, permission failure, deadline, empty cache | `LEASE_HELD`, `PARTIAL`/`PERMISSION_DENIED`, `TIMED_OUT`, `NO_ELIGIBLE_FILES` |
| Sanitized job output | Report and digest survive unchanged |
| Agent with disabled 1.3.0 and superseded 1.2.0 / manifest 1.0.0 | Exit 126 |

**Found and fixed during testing: high-precision ratios were being redacted.** Job output passes through card-number redaction, which matches runs of 13–16 digits. An unrounded free-space ratio was intermittently redacted, which made a valid manifest unparseable. That failure is safe (the repair is refused), but the projection is now rounded. Capacities above about 10 TB (13 or more digits) would still be redacted and the repair conservatively refused. The 9C commit `c2de2e8` narrows this rule, and the integrated candidate includes it.

**Native read-only confirmation on a new disposable endpoint** ([record](evidence/native-readonly.json)):

- The real lab layout satisfies the controlled-root rule. The cache root is a tmpfs owned by the agent (uid 1500, mode 0750); the cache directory is owned by the cache consumer (uid 1501), mode 2770. The 1.1.0 dry run accepted the scope.
- After the fault was staged, it reported `tooRecent: 8`.
- No destructive command ran.

**Not exercised without root:** foreign-owner files and real mount crossings. Both are code-checked only.

## Recovery feasibility within the pilot limits (non-destructive)

The sealed Phase 2C.2 staging record (`9d-phase-2c2/evidence/native.jsonl`, stage `fault`) shows:

- a 4,194,304-byte tmpfs cache;
- 4,173,824 bytes written by the cache consumer, as seven 524,288-byte entries and one 503,808-byte entry;
- 4,096 bytes free.

The limits (10 files, 1 MiB, oldest first) admit exactly two 524,288-byte entries, so 1,048,576 bytes freed. That gives about 1,052,672 bytes free, about **25.1%**. That passes the existing criterion (free space above 1%), and the mount would be about 75% used, below 99%.

**Verdict: feasible within the unchanged limits**, assuming the entries are still present and owned by the cache account at trial time. The 1.1.0 dry run reports this projection before any approval. I did not inspect the entries again, because the only per-entry lab observer performs a probe write.
