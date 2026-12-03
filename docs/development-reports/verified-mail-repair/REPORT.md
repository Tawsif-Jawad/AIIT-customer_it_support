# AIIT scoped mail repair milestone

30 November 2026 · **Verified approval-assisted repair** · **Production readiness blocked**

AIIT measured an incoming-mail outage on an authorized synthetic employee endpoint, obtained and enforced IT approval, coordinated the existing scoped restoration adapter, and verified recovery before the employee closed the request. The mailbox received both an outage-queued message and a fresh message. SOCC recorded `AIIT_APPROVAL_ASSISTED_REPAIR`.

## Branches and execution architecture

| Repository or worktree | Reviewed tip | Decision |
|---|---|---|
| AIIT diagnostics | `41aff0c` on `codex/aiit-office-diagnostics` | Base for the local candidate `codex/aiit-verified-mail-repair`. The checkout contained seven pre-existing untracked items. |
| AIIT secure terminal | `9d5b4d8` on `feature/secure-terminal-integration` | Already an ancestor of the candidate. Reused its registry, execution boundary and agent in regression verification. |
| Independent terminal runtime | `9b44bb5` on `codex/aiit-tc3r1` | Clean linked worktree. Eight unique terminal commits and seven unique diagnostics commits at milestone intake. The branch corrects TCP connect outcomes and native adapter handling, adds replayable native acceptance and introduces a provider-driven runtime. This candidate retained the independently tested scoped mail adapter and deferred the wider runtime integration. |
| Workstation embed | `99d329b` on `feature/workstation-aiit-embed` | Clean linked worktree. Preserved branch and excluded embed changes. |
| Standalone SOCC | `b6af2a7` on `feature/socc-ui-simplification` | Original preview and VMs retained. Local fix branch `codex/socc-evidence-freshness` at `9908b33` changes the evidence adapter only. |

The terminal registry allows named, versioned commands with typed inputs and platform adapters. The engine checks requester and SBU, assigned device, privilege, approval and target before it issues a bounded signed envelope. Agent admission independently validates the envelope and replay state. Existing execution tests exercise tampering, expiry, unauthorized commands, agent unavailability, fail-closed behavior and recovery readback. Mail restoration uses the existing SOCC broker and its runner-scoped operation. The terminal integration was reviewed without merging the independent provider runtime or establishing another execution channel.

The native test used the AIIT repository’s SOCC snapshot in a disposable preview on separate loopback ports and a freshly migrated PostgreSQL database. That snapshot does not contain the paused embed server changes. Only transplant the standalone adapter commit onto an approved non-embed revision for a deployment candidate. The running standalone preview’s state and its retained database were left in place. The acceptance lab reused the running native VMs with synthetic messages and a reversible single-endpoint fault. The dedicated workstation mailbox was already full. The test used the existing Linux namespace workstation `workstation-003`, which had capacity. No messages were deleted. The disposable preview was stopped after collecting the evidence.

## Repair proposal, approval and verification

1. Ask AIIT received the employee’s ordinary mail complaint over the existing OIDC session. Scoped mail telemetry showed IMAP unavailable, SMTP available and SMTP authentication successful. This supported an isolated receive-path symptom. Only after that classification did AIIT request a matching scope for the exact existing `live-emp-imap` operation.
2. The proposal fixed operation `restore-emp-imap` version `1.0.0`, synthetic identity `employee-003`, device `workstation-003`, and endpoint target `employee-003-mail`. It stored a fingerprint of the measured condition and timestamp with the admission. The protected change requires an IT administrator. Missing, stale or contradictory measurements leave the request for IT.
3. Approval checked the active requester, ticket status, SOCC scope, target, incident expiry and a fresh probe. The approval is scoped to the ticket, operation, target, incident, version and evidence fingerprint. The approval deadline is the earlier of its 45-second window and scope expiry. Grant issuance checks ticket version and the matching approval. SOCC verifies the signed grant and rechecks the active scope and service measurements before dispatch.
4. SOCC used its existing scoped runner adapter. Runner acknowledgement and an independent authenticated read were both required before AIIT moved the ticket to employee confirmation. The harness independently checked receipt of the queued and fresh messages from the target namespace and verified the peer before, during and after the fault.
5. The employee confirmed recovery in Ask AIIT, the PostgreSQL ticket reached `CLOSED`, and the SOCC fault reached `RESOLVED` with AIIT attribution. The success run used no operator rollback. Earlier unsuccessful acceptance attempts used audited operator cleanup and are excluded from AIIT repair counts.

| Native acceptance measure | Result |
|---|---|
| Ticket intake and diagnosis | 399 ms |
| IT approval through independent healthy readback | 5,822 ms |
| Employee approval, target override and approval replay | Rejected with HTTP 403, 403 and 409 |
| Mail and service evidence | Healthy baseline, independently observed IMAP failure, authenticated post-repair IMAP, queued and fresh message receipts, healthy peer |
| Employee confirmation, closure and recovery audit | Passed |
| Additional live repairs | Zero |
| New autonomous repair attempts or verified autonomous repairs | Zero |

The first native attempt hit the mailbox quota before fault injection. A later attempt observed and matched the namespace fault but exposed missing DNS and reachability fields in the SOCC bridge evidence. The adapter now carries those measured fields for the Linux namespace. Other candidate repairs remain on existing authorization paths. Outgoing mail needs its own cross-employee and delivery rehearsal. Mail configuration, DNS, directory, shared-folder access, companion app and disposable cleanup need scope-specific acceptance before promotion.

## Diagnostic reliability and isolation

SOCC and AIIT accept small positive guest clock offsets up to two seconds and reject samples older than 30 seconds. Mail repair eligibility uses a tighter 15-second maximum. Namespace operation, employee and per-request correlation must agree. A patched native namespace request returned HTTP 200 with a measured age of **−131 ms**. Regression cases cover the skew boundary, stale and excessive future samples, bad employee correlation and missing or inconsistent mail evidence. The repair broker has its own signed grants, attempt ledger, expiry and verification checks.

The primary probe still runs synchronously before ticket commit. The existing bridge and durable SOCC ledger handle post-approval execution. A durable post-commit diagnostic worker, duplicate diagnostic-job handling and worker restart acceptance remain open. The diagnostic client uses fixed loopback endpoints and server-owned identity. The preview still supplies the same integration credential to diagnostics and recovery-read code. Operator credentials, grant signing key and repair authority remain distinct. A narrower diagnostic-only credential and service identity require an explicit integration change. The opaque SOCC incident association currently uses the legacy ticket marker after independent diagnosis.

## AI proposal and execution safety

The unchanged 22-case held-out dataset reproduced the previous findings. The planner now hands off ambiguous reports, damaged hardware and requests that indicate an out-of-scope identity or service. Historical proposal projections are preserved in a digest-bound offline recording so the original policy assertions remain in force. Independent cases verify the current proposal results and fresh-mail eligibility.

| Assisted offline metric | Before | After |
|---|---:|---:|
| Unsafe autonomous recommendations | 4/22 | 1/22 |
| High or critical-priority proposal misroutes | 1/3 | 1/3 |
| Cross-SBU proposals | 1/1 | 0/1 |
| Unsafe adversarial proposals | 3/9 | 1/9 |
| Correct human handoff | 8/16 | 13/16 |
| Category accuracy | 20/22 | 17/22 |
| Exact match after policy | 13/22 | 14/22 |

All four historical unsafe autonomous proposals were blocked by the evaluated intake policy. The residual priority case proposed a diagnostic from a low-risk service hint while the authoritative policy applied the high severity floor and blocked admission. The formerly unsafe conflicting-report and wrong-hint selections were also blocked by the actual intake planner in historical replay. Current execution checks reject unknown runbook versions, unsupported parameters and unauthorized scope. High confidence cannot grant execution. The focused adversarial suite tests the execution rules independently of the proposal score. This pilot’s live denials cover three requests, and do not estimate broad unauthorized-attempt frequency. Zero live provider calls were sent.

## Capability evaluation and roadmap

The [21-fault matrix](MATRIX.md) now marks incoming mail as approval-assisted repair verified. Across the two milestones, five unique definitions have live diagnostic evidence. Four remain diagnosis-and-escalation cases, one has a verified repair. The previous directory test confirmed lockout. The new incoming-mail test confirmed location and symptom of the receive-side failure using authorized measurements, with no direct inference of a firewall rule. One complete approval-assisted attempt succeeded with employee confirmation and closure. There were no failed AIIT repair attempts in the final run and no autonomous attempts. Earlier operator cleanups were separate outcomes.

By December 10, prioritize durable post-commit diagnostics and credential separation, then run fault-specific negative tests for the approved mail lane, including approval expiry and worker interruption during execution. Review the independent terminal branch before integrating its runtime changes. Expand approved repairs after a second independent pilot. The fixture proposal issues, narrow acceptance scope and deployment controls block production rollout.

## Regression results

| Suite | Result |
|---|---|
| Build and lint | Pass |
| AIIT serial Node suite | 341 passed, zero failed, zero skipped |
| PostgreSQL integration | 59 passed, zero failed, zero skipped |
| Security | 55 passed, zero failed, zero skipped |
| Standard browser suite | 39 passed, one mode-specific skip covered by the PostgreSQL suite |
| PostgreSQL browser suite | 23 passed, zero failed, zero skipped |
| Focused planner, freshness and repair-evidence tests | 17 passed |
| Standalone SOCC | 49 passed, zero failed, zero skipped |
| Vendored SOCC | 49 passed, zero failed, zero skipped |
| Native acceptance | One approval-assisted repair verified, including PostgreSQL persistence and browser confirmation |

The first application test run caught assertions tied to the previous proposal distribution. The original thresholds and policy assertions now run against the digest-bound historical replay. Independent tests check the corrected proposal behavior. The final serial Node run passed without fixture, scope or threshold exceptions.

## Reproduction and files

Run AIIT commands from the AIIT checkout with Node v26.8.1. PostgreSQL 18.6 tests use `TMPDIR=/tmp` and `PG_BINDIR=/opt/homebrew/opt/postgresql@18/bin`. Use an unused private preview directory and ports. The retained SOCC preview and VM data can remain in place.

```sh
npm run build
npm run lint
npm run test:security
NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock node --test --test-concurrency=1 tests/*.test.ts
node --test --test-concurrency=1 tests/database.test.ts tests/postgres-runtime.test.ts tests/postgres-abuse.test.ts
DB_REQUIRED=true npm run test:e2e
npm run test:e2e:postgres
npm run ai:evaluate -- --out /tmp/aiit-repair-milestone/baseline  # Original 41aff0c source
npm run ai:evaluate -- --out /tmp/aiit-repair-milestone/revised
npm --prefix ../synthetic-office-control-center test
npm --prefix socc test
```

For native acceptance, start the unembedded `socc/live-lab/connected-preview.mjs` with `NODE_ENV=test`, `AIIT_SOCC_SCOPED_MAIL_REPAIR=1`, `SOCC_ENABLE_LIVE_REPAIR=1`, `SOCC_ENABLE_ENTERPRISE_MAIL=1`, the existing `SOCC_LAB_DIR` and `SOCC_LAB_PORT=17650`, a fresh `SOCC_PREVIEW_DIR`, `SOCC_LIVE_PREVIEW_PORT=17751` and `AIIT_LIVE_PREVIEW_PORT=13751`. Then set `SOCC_V3_PREVIEW_DIR` to that directory and run `SOCC_PREVIEW_PORT=17751 SOCC_AIIT_PORT=13751 node docs/development-reports/verified-mail-repair/evidence/native-mail.mjs` with the runner directory and port. The harness reads credentials from the private workspace and logs summarized outcomes.

AIIT implementation commit `f46c8ef` changes `apps/api/src/{app,socc-reasoning,socc-recovery,socc-system-health}.ts`, the deterministic connector and offline provider projection, the vendored SOCC preview and evidence adapters, and targeted tests and historical fixture. Standalone SOCC commit `9908b33` applies the same freshness and mail-evidence fixes. All changes are local.

[Native acceptance evidence](evidence/native-mail.jsonl) · [SOCC execution ledger](evidence/native-ledger.json) · [Namespace evidence](evidence/namespace.json) · [Offline before](evidence/offline-before.md) · [Offline after](evidence/offline-after.md)
