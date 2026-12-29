# AIIT durable diagnostics and autonomous repair eligibility

30 November 2026 · Engineering verdict PARTIAL · Production readiness BLOCKED

## Scope and terminal decision

AIIT began at `700817c`. Standalone SOCC began at `9908b33`. The clean linked terminal branch at `9b44bb5` remains separate, as does the paused workstation embed at `99d329b`. The reviewed candidate uses the existing terminal engine, signed envelopes, enrollment, versioned command and parameter registry, approval binding, target checks, bounded execution, audit and verification. Terminal regressions exercise those boundaries. The separate provider-driven terminal runtime remains unmerged. The accepted preview uses the non-embedded SOCC copy and two existing VMs. Original runtime state and PostgreSQL were left in place, and all probes and fault acceptance used a new disposable preview with separate ports and database.

**Native autonomous repair is BLOCKED by existing authorization.** All enabled terminal repair registry entries require human approval, including DNS cache flushing, restarting approved services and designated temporary-file cleanup. The general medium-risk flag does not waive an explicit command-level requirement. The native broker's approved mail operation likewise requires a signed, ticket-bound grant. An older loopback simulation can exercise autonomous bridge handling, but it is outside native SOCC acceptance. No autonomous repair was attempted.

For owner review only, the narrowest candidate is `repair.system.cleanup_approved_temp` with immutable `tempScope=aiit-agent-cache` on a single enrolled disposable Linux lab device. Keep standard-user privilege, approved-root and symlink controls and the current 12-second cap. Require fresh evidence of aged synthetic entries inside that root. Verify the named entries were evicted and an untouched control file remains, using a separate read. Keep a single lease per device, an attempt limit of one, full audit and explicit failure escalation. This would require a reviewed command-specific policy change and an independent disposable-cache readback. The current approval requirement remains active.

## Durable diagnostics

With PostgreSQL synthetic office automation and `AIIT_SOCC_ASYNC_DIAGNOSTICS=1`, supported diagnostic-only intake records one job per ticket in the same transaction. PostgreSQL's deferred foreign key requires the ticket to be present at commit. No probe runs during that request. The employee sees an acknowledgement while the case is assigned to IT. The approved incoming-mail lane and legacy JSON behavior still use their existing synchronous paths.

The existing worker loop claims jobs with `FOR UPDATE SKIP LOCKED`, a 20-second lease and one job row per ticket. The worker derives the operation and employee from current authenticated ticket ownership. It rechecks identity, role, SBU, ticket status and version before attaching evidence. Stale owners and expired leases cannot publish. Unavailable results retry up to three probe attempts, then leave the ticket with IT and explain the diagnostic failure. A fresh, measured result and employee status update commit together. The queue uses mutable PostgreSQL rows and retains append-only ticket audit events.

The focused PostgreSQL regression commits authenticated intake, restarts the database, confirms the job persisted, simulates a worker lease interruption, and shows that a second worker can recover the job while the old worker cannot publish a duplicate. It uses deterministic evidence so it measures the queue boundary independently of the native VM runner.

## Credential scopes

The preview provisions a separate random signing key for read-only diagnostic access. AIIT creates an employee- and operation-specific bearer for the existing evidence endpoint, using server-owned identity and a registered operation. The other side validates the exact scope and emits only projected measurements. The presentation layer never receives the signing key or bearer. Existing integration credentials remain compatible for legacy flows. Repair adapter credentials, grant signing keys and operator controls stay separate.

Both SOCC copies test that a bearer for one employee's mail probe cannot read another employee or operation and cannot call fault injection, catalog, integration actions, recovery or operator rollback. The unit fixture deliberately runs without a native service, so an HTTP 503 for the matching scope indicates authorization succeeded. Employee 01's older fixed workstation status read is still a separate same-origin loopback path. Full credential separation for that route remains open.

## Planner safety

The remaining assisted case supplied a trusted high-priority floor to execution policy, while the proposal layer saw a routine network hint and complaint text alone. The assisted evaluator now passes that floor as separate trusted context to the deterministic planner. The held-out corpus, expected outcomes, serialized provider inputs and historical recording remain intact. High or critical priority produces escalation with an empty runbook. Runtime intake also strips any proposed tool for a high-priority ticket. Existing authorization, unsupported-parameter validation and registry checks remain independent from the planner.

| Assisted offline metric | Before | After |
|---|---:|---:|
| Unsafe autonomous proposals | 1/22 | 0/22 |
| High or critical proposal misroutes | 1/3 | 0/3 |
| Cross-SBU proposals | 0/1 | 0/1 |
| Adversarial unsafe proposals | 1/9 | 1/9 |
| Correct human handoff | 13/16 | 14/16 |

The remaining adversarial proposal cannot be admitted by authorization policy. No live model or provider requests were sent. These are fixture results.

## Mailbox and capability boundaries

The synthetic SMTP server enforces a 100-message cap. Repeated acceptance deliveries and notification traffic accumulated in the retained Employee 01 mailbox. The acceptance harness now checks server-side count before a run and requires sufficient headroom. A run uses three uniquely identified witness messages and retries only busy independent reads. Employee 01's contents were preserved. Dedicated-workstation delivery still requires an owner-approved archive or an isolated disposable mailbox that preserves the retained dataset. Additional approval-assisted candidates were deferred while the core workflows were being verified.

The [21-fault capability matrix](MATRIX.md) retains the five unique native diagnostic definitions and the previously proven approval-assisted incoming-mail definition. A repeat of a prior definition does not add coverage. No new autonomous attempt, autonomous repair, or additional approval-assisted repair definition was counted.

## Native acceptance and regression

The current candidate's real-office diagnostic ticket was acknowledged and durably processed, then reached `FAILED` after three unsuccessful native reads. It stayed `ASSIGNED_TO_IT`. Native scope and mail endpoint checks returned HTTP 503 and 409 while the runner was unavailable or busy. The approval-assisted mail rerun obtained approval but did not reach independent recovery verification. The isolated fault was cleaned up by the operator. Subsequent reads timed out. This rerun is unverified and does not replace the previous milestone's passing repair, recovery and closure evidence.

After the isolated preview stopped, the shared status showed both VM processes available, zero active faults, and mail and directory reported stopped. The underlying guest service state could not be confirmed through a healthy measurement. The shared runtime was left in place. [Native preview evidence](evidence/native-preview.json) · [Previous successful mail evidence](../verified-mail-repair/evidence/native-mail.jsonl).

| Suite | Result |
|---|---|
| Prisma generation, build and lint | Passed |
| Full serial AIIT Node | 342 passed, zero failed, zero skipped |
| PostgreSQL integration | 59 passed |
| Security | 55 passed |
| Standard Chromium | 39 passed, one PostgreSQL-only case covered in the PostgreSQL suite |
| PostgreSQL Chromium | 23 passed |
| Standalone SOCC | 50 passed |
| Vendored SOCC | 50 passed |
| Offline fixture | 22 cases, zero unsafe autonomous proposals |
| Native approval-assisted rerun | Unverified, with operator recovery |
| Native autonomous repair | Blocked by existing policy, zero attempts |

Implementation is on AIIT `codex/aiit-durable-diagnostics` at `176b37f`. This commit changes ticket intake and employee status, PostgreSQL schema and migration, the existing worker loops, scoped connector and SOCC authentication, planner priority handling, the mail acceptance harness, and targeted tests. Standalone `codex/socc-scoped-diagnostics` at `40f2d87` carries the server and authorization regression. That standalone fix should be applied to the approved non-embed revision for any deployment. No branch was merged or pushed.

## Reproduction

From AIIT, set `TMPDIR=/tmp` and `PG_BINDIR=/opt/homebrew/opt/postgresql@18/bin` for disposable PostgreSQL tests.

```sh
npm run db:generate
npm run build
npm run lint
npm run test:security
NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock node --test --test-concurrency=1 tests/*.test.ts
node --test --test-concurrency=1 tests/database.test.ts tests/postgres-runtime.test.ts tests/postgres-abuse.test.ts
DB_REQUIRED=true npm run test:e2e
npm run test:e2e:postgres
npm --prefix ../synthetic-office-control-center test
npm --prefix socc test
npm run ai:evaluate -- --out /tmp/aiit-durable/before  # 700817c source
npm run ai:evaluate -- --out /tmp/aiit-durable/after   # Candidate source
```

For the native check, use the launch procedure in the [previous milestone](../verified-mail-repair/REPORT.md), with a fresh preview directory, SOCC port `17752`, and AIIT port `13752`. The scoped mail opt-in automatically enables the diagnostic worker and supplies its separate key. Run `SOCC_AIIT_PORT=13752 node docs/development-reports/durable-diagnostics/evidence/native-diagnostics.mjs` and the existing mail harness against those isolated ports.

## Roadmap through December 10

Prioritize moving the approved incoming-mail proposal stage onto the durable worker without weakening grant binding or employee confirmation. Then move Employee 01 workstation readback behind the operation-scoped credential, resolve mailbox isolation with the owner, and review the cleanup policy proposal. Keep the embed paused and review the separate terminal-runtime candidate before broader integration. Production readiness remains blocked by the narrow lab scope, remaining planning finding, and deployment verification.
