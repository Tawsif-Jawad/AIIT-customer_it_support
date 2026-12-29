# Native repair execution evidence

**No repair was dispatched.** The checks below stopped at the authorization boundary. The repair used only its existing creation, approval and claim logic.

## Dispatch prerequisites

| Prerequisite | Status |
|---|---|
| Enrolled device identity, image and source integrity | Recorded in 2C.2 ([attestation](../9d-phase-2c2/evidence/attestation.json), [image manifest](../9d-phase-2c2/evidence/image-manifest.json)). Not refreshed, because the process stopped earlier. |
| Runbook ID and version | `repair.system.cleanup_approved_temp@1.0.0`, enabled, MEDIUM risk, requires IT_ADMIN approval. |
| Approved directory | `aiit-agent-cache`, from the `APPROVED_TEMP_SUBDIRS` allowlist. |
| Filesystem and mount identity | **Missing.** Version 1.0.0 does not bind a mount ID, device number or directory inode. Only the disabled 1.1.0 pilot schema does. |
| Disposable test-cache ownership | **Missing.** Version 1.0.0 does not check file owner, age, name or a manifest. |
| Fresh signed diagnostics | Available through the proactive scheduler. The 2C.2 evidence is stale and was not reused. |
| Expected repair effect | **Unbounded.** It unlinks every regular file in scope. There is no count or byte limit. |
| Security policy | **Fails.** HIGH severity gives `POLICY_RESTRICTED`. |
| Application-level approval | **Unavailable.** No independent human IT or owner approval exists. Approving with a seeded account would be fabricated. |
| Signed execution contract | Ready: Ed25519 envelope, nonce and parameter-hash binding (existing tests pass). |
| Audit and verification readiness | Ready: `TERMINAL_EXECUTION_*` and `APPROVAL_*` audit events, and the verification command is `diag.system.disk_storage`. |

## Cleanup safety review (version 1.0.0, `apps/worker/src/device-agent.ts:201-282`)

| Control | Result |
|---|---|
| Directory allowlist, `..` and separator rejection | Yes |
| Realpath canonicalization and containment | Yes |
| Symlink traversal | Skips symlinked entries and refuses a symlinked root |
| Mount identity and filesystem boundary | **No** |
| Race protection (TOCTOU between `lstat` and `unlink`) | **No.** It checks with `realpathSync` but does not open by file descriptor. |
| File ownership and eligibility (owner, age, name pattern) | **No** |
| Bounded deletion count and size | **No** |
| Timeout | 12 s, from the registry |
| Least privilege | Standard agent, no elevation |
| Concurrent execution | One active or queued job per device |
| Partial failure | No per-file error handling. A thrown `unlink` aborts with some files already removed, and it does not report which. |

Version 1.0.0 therefore fails five required safety controls (section 7 of the brief). The brief forbids substituting another runbook, so a different version cannot be used either.
