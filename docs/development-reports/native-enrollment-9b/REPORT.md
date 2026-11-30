# Milestone 9B — native enrollment readiness

30 November 2026 · Local, non-activated integration candidate

**Milestone PARTIAL. Native terminal enrollment and actual-target cleanup dry run BLOCKED. Actual autonomous repair NOT ATTEMPTED.**

AIIT started at `52ddc03`, which contains the requested implementation `e1fe1c2` and its 9A report. Standalone SOCC was `ffea85c`. The shared terminal file had no pending changes in the local Claude worktrees. The independent terminal candidate remains at `9b44bb5`; it was reviewed from the prior integration reports and kept separate. The authoritative engine for this work is the existing AIIT registry, agent, PostgreSQL persistence, signed execution and approval workflow. The changes stay on `codex/aiit-native-enrollment-readiness`.

## Managed-device enrollment and terminal transport

The existing enrollment token binds hostname and platform, and the server issues per-device credentials and a job verification key. Heartbeat, revocation, credential replacement and command envelopes remain on this existing path. The existing SOCC mapping is `workstation-001` → `FIC-001` in `office-sbu-0` (`OFFICE-ALDER`). A read-only PostgreSQL query against the retained preview confirmed zero matching managed terminal enrollments.

The current Alpine AArch64 employee initramfs includes the Python workstation runtime. Archive inspection found neither a Node executable nor the AIIT agent entry point. The existing SOCC guest control protocol exposes fixed workstation operations and workstation service provisioning. It does not provision the Node agent. The connected AIIT application is exposed on host loopback. Guest loopback is distinct. No approved guest-to-AIIT HTTPS route was demonstrated. The agent requires HTTPS and explicit opt-in for a non-loopback endpoint and verifies the server certificate. No temporary bridge or general command channel was added.

The server now checks that the employee is active in the target business unit and any supplied asset belongs to that unit, both at token issuance and redemption. It rejects a duplicate live hostname in that unit using case-insensitive comparison. Existing revoked enrollments are eligible for replacement under the existing enrollment workflow and credential rules. A second token issued before the first device enrolls can no longer create a duplicate. Tests exercise this in both JSON and PostgreSQL and retain the one-time-token assertions. The app continues to use its existing serializable PostgreSQL request transaction.

### Pending native enrollment request

- Review a reproducible Alpine AArch64 agent bundle and native guest image that includes a compatible Node runtime and the existing AIIT agent as an unprivileged process. Present its exact new image digest for renewed owner review before booting it. If supplying a separate trusted artifact instead, review that artifact, its injection mechanism and its digest as part of the same boot identity.
- Approve one restricted outbound HTTPS endpoint with a trusted CA and exact subject name for the guest agent. Keep operator, bridge, diagnostic and emergency access separate. Do not expose the terminal API to the office network generally.
- After those gates pass, the existing IT-admin issuance route is `POST /api/terminal/devices/enrollment-tokens`. Use `expectedHostname=workstation-001`, `platform=linux`, `sbuId=office-sbu-0`, `assignedUserId=FIC-001`, `ttlMinutes=10`. Deliver the one-time token over the reviewed provisioning path and store the issued credentials under the agent account with owner-only permissions. No token was issued for the real target in this milestone.
- Verify PostgreSQL creation through normal enrollment, agent heartbeat, cross-scope denial and completion of an IT-controlled read-only registry diagnostic through the signed job path. Record the exact enrollment ID. Native terminal acceptance remains pending.

## Guest integrity and cache compatibility

The on-disk initramfs SHA-256 remains `0a52b8895f39bf896635bfa1f93303f39e5f7ae57c69d5281ae772e55833f3f0`. The host runner passes that image path to the existing employee VM launcher. That is host-side artifact measurement. It does not establish the bytes used by the current VM boot or a cryptographic binding to a terminal agent. A trusted launcher must measure and seal the image, immutable guest artifact and boot nonce, then bind the resulting identity to the reviewed enrollment and agent credentials. Guest-reported OS or SOCC telemetry cannot substitute for this binding. No image or digest policy changed.

The approved image mounts a general tmpfs at `/tmp`. SOCC's existing 2 MiB storage fault fills a separate mount at `/run/workstation-disk-test`. Under the current cleanup policy, filling that mount is outside scope, and consuming the guest's general tmpfs to make a 1 MiB eviction meaningful risks unrelated processes. No fault definition was changed. A compatible candidate would use a reviewed synthetic cache consumer on the approved directory with a bounded logical quota. It must fail a real cache write or renewal under that quota, recover via at most 1 MiB of genuine expired synthetic data, and verify an untouched control and successful independent read/write after recovery. It must preserve guest mount and unrelated files and have scoped operator recovery. Current workstation software has no reviewed consumer implementing that mechanism.

## Cleanup activation gates

| Area | Verdict | Evidence or blocker |
|---|---|---|
| Enrollment authorization | PASS for tested scope | Existing IT token issuance and redemption now reject wrong unit and duplicate identity. Fixture terminal runs also cover unauthorized access, replay and old credential denial. |
| Native enrollment and terminal read | BLOCKED | Missing guest Node and agent deployment, approved guest-to-host TLS path, and exact enrollment. |
| Guest integrity | PARTIAL | Matching host-side image digest. No measured boot-to-agent binding. |
| Compatible cache scenario | BLOCKED | Existing disk fault uses a different mount. The scoped workload described above needs review and implementation. |
| Trusted generator and observer | PARTIAL | 9A signed fixture validation remains passing. A live generator, host-bound signer and independently trusted mounted-filesystem observer are absent. No age was fabricated. |
| Filesystem isolation and adapter | BLOCKED | Exclusive control over all writers, restricted path resolution and kernel race tests are unverified. Version 1.1.0 remains disabled with no executable adapter. Version 1.0.0 still requires approval. |
| Durable authorization and envelope binding | BLOCKED | No trusted enrollment and manifest provide the inputs for dispatch. Cumulative reservation and uncertain-outcome accounting, current authorization checks and pilot-specific envelope binding remain unimplemented. Proposed limits remain three dispatches, 30 files and 3 MiB. |
| Dry run | PARTIAL | Offline signed-fixture review and disabled-agent denial still pass. Native scoped SOCC telemetry passed, and actual-target terminal dry run stopped at enrollment. No target cleanup ran. |
| Owner activation request | BLOCKED | Native enrollment request is above. No autonomous activation request is ready. |

As a preservation check, an isolated preview using the existing two VMs completed a native scoped workstation PostgreSQL diagnostic in **571 ms** after a **24 ms** acknowledgement. The test observed one measured event and employee evidence redaction. The approval-assisted incoming-mail workflow then passed with queued and fresh delivery, healthy peer, employee confirmation, PostgreSQL closure and `AIIT_APPROVAL_ASSISTED_REPAIR` attribution. Approval through verified recovery took **5.77 seconds**. There was no operator rollback. The temporary preview was stopped with its evidence retained. The shared office remained in place.

[Scoped diagnostic evidence](evidence/scoped-workstation.jsonl) · [Approved native mail repeat](evidence/approval-assisted-mail.jsonl)

## Changes and reproduction

Implementation `581d251` modifies `apps/api/src/terminal-service.ts`, `tests/terminal-execution.test.ts`, and `tests/terminal-hardening.test.ts`. SOCC stays at `ffea85c`. Changes are local. No merge, push, image replacement, workstation embed, live provider request or autonomous activation occurred.

From the AIIT checkout:

```sh
export TMPDIR=/tmp PG_BINDIR=/opt/homebrew/opt/postgresql@18/bin
npm run build
npm run lint
NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock node --test --test-concurrency=1 tests/*.test.ts
node --test --test-concurrency=1 tests/database.test.ts tests/postgres-runtime.test.ts tests/postgres-abuse.test.ts
npm run test:security
DB_REQUIRED=true npm run test:e2e
npm run test:e2e:postgres
npm --prefix ../synthetic-office-control-center test
npm --prefix socc test
tar -tf ../synthetic-office-control-center/data/v3-runtime/vm-lab/initramfs.gz
shasum -a 256 ../synthetic-office-control-center/data/v3-runtime/vm-lab/initramfs.gz
```

Native acceptance used the vendored connected preview procedure from the [stabilization report](../core-stabilization/REPORT.md), with disposable state and ports `17754` for SOCC and `13754` for AIIT. Ran the native diagnostics harness with `SOCC_AIIT_PORT=13754 SOCC_DIAGNOSTIC_WORKSTATION=1`, then the existing native mail harness with those preview ports and the current native runner directory on port `17650`.

Build and lint passed. Serial AIIT passed **347**, PostgreSQL **59**, security **55**, standalone SOCC **50**, and vendored SOCC **50**. Standard Chromium passed **39** with one PostgreSQL-mode-only skip, which passed among **23** PostgreSQL Chromium cases. The focused terminal command was `NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock node --test tests/terminal-execution.test.ts` and passed all **7** tests.
