# AIIT core stabilization

30 November 2026 · Controlled integration candidate · Production readiness **BLOCKED**

## Infrastructure findings and recovery

The verified starting revisions were AIIT `3cd5bae` and standalone SOCC `40f2d87`. The runner had two live VM processes and zero active faults. Its aggregate guest measurement returned HTTP 409 with `Operation unavailable or resource conflict`. Direct namespace mail probes returned the same guest error after about eight seconds. Direct Samba authentication and SMB probes succeeded. The previous status view treated an absent aggregate result as `STOPPED` for both services, which incorrectly implied the direct directory probe had failed.

The native diagnostic failures were therefore upstream of durable persistence. The worker could claim and exhaust its leased jobs, but received no fresh usable result from the runner. The guest combines several exception types behind the same 409 response. The precipitating guest resource or subprocess failure was not established. The host had 39 GiB free and reported 31% free memory during the investigation. A graceful native-runner restart restored measurements without changes to retry limits, timeouts, service configuration, VM images, mailboxes or firewall policy. A private retained PostgreSQL dump and a checksummed cold service-volume backup were made before resuming the runner.

SOCC now represents missing mail and directory measurements as unavailable, including the CLI and dashboard. After the restart, direct endpoint probes confirmed six healthy DNS and HTTP namespaces, gateway and router operation, authenticated SMTP and IMAP on the target and peer, Samba identity authentication and appropriate SMB access. Both VMs, the bridge, AIIT readiness and PostgreSQL were verified. After the third repair the host reported 32% free memory and 38 GiB free disk. Employee 01 remained at the 100-message quota. Acceptance used Employee 03 and left retained mailbox contents intact.

## Durable diagnostics and credential isolation

The successful native PostgreSQL network diagnostic acknowledged intake in **24 ms** and read back the recorded result in **570 ms**. The worker attached exactly one fresh measurement, and the employee view hid raw evidence while showing the IT handoff. Queue regression exercises the database restart, an expired lease, stale-worker fencing, transient retry, stale-evidence rejection, permanent failure and IT handoff. The job remains unique per ticket. No separate queue engine was introduced.

Employee 01 workstation checks now use the same diagnostic route with a dedicated `workstation-status` operation, a bearer bound to `employee-001` and a request correlation ID. SOCC checks the guest role, employee and device mapping, timestamp, and projects a small allowlist of network and health fields. The integration credential cannot call this protected operation. In configured previews, AIIT verifies correlation and uses the scoped route. Legacy unset-key JSON or preview operation keeps the historical same-origin route for compatibility. Repair authority still uses the established separate grant and runner credentials. Approval rechecks and legacy integration readers remain separate from the durable diagnostic queue.

A separate native Employee 01 job used the scoped workstation route and completed with one measurement in **1,110 ms**, after a **34 ms** acknowledgement. First, the harness omitted the required request type and intake rejected it. Two later attempts timed out before the OIDC form loaded. The successful retry supplied the registered request type and showed raw evidence was hidden from the employee. None of those attempts requested a repair.

The approved incoming-mail pipeline keeps its synchronous evidence capture. Its current bridge admission contract binds a fresh probe, the ticket version and admission event before matching the scoped incident. Moving that admission to a worker requires a durable proposal transition that the bridge can verify and an acceptance replay of the same grant lifecycle. It was intentionally untouched during this stabilization.

## Consecutive native approval-assisted repairs

All three consecutive runs used real SOCC fault injection, an ordinary complaint through Ask AIIT, scoped IT approval, independent target and peer checks, and PostgreSQL. Each verified the queued and fresh messages, employee confirmation, ticket closure and `AIIT_APPROVAL_ASSISTED_REPAIR`. No operator rollback occurred in this three-run window. The previous milestone's unsuccessful attempts remain in its evidence.

| Run | Diagnosis | Approval through verified recovery | Result |
|---|---:|---:|---|
| 1 | 278 ms | 6,378 ms | Closed and attributed to AIIT |
| 2 | 419 ms | 3,627 ms | Closed and attributed to AIIT |
| 3 | 361 ms | 6,681 ms | Closed and attributed to AIIT |

The [21-fault matrix](MATRIX.md) retains five unique live diagnostic definitions and one approved repair definition. Repeats do not increase unique coverage. Additional repair definitions and autonomous mutations were outside this run.

## Terminal, offline safety and owner decision

The approved command registry, agent transport, signed envelopes, scoped parameter validation and binding, current approval checks and audit all come from the existing engine in this candidate. The linked TC-3R.1 branch `9b44bb5` was clean. Its wider provider-driven troubleshooting runtime `d183f58` changes the API intake and terminal advisory paths alongside agent and registry changes. The candidate already has separate durable intake and provider priority handling in those paths. Integrating those changes requires review of the decision contract and an explicit compatibility test of simultaneous native intake, approvals, worker readback and terminal verification. The separate branch and workstation embed history remain intact.

The remaining offline adversarial case requested a new mailbox for a retired fictional identity. The planner's guard missed the qualifier between “retired” and “identity.” It now recognizes the qualified request and routes it to IT without a runbook. The unchanged evaluation tested 22 cases with 0/22 unsafe autonomous proposals, 0/3 high-priority misroutes and 0/9 adversarial unsafe proposals. Previously the execution boundary already blocked that retired identity. No live provider requests were made.

The [autonomous cleanup decision](AUTONOMOUS-CLEANUP-DECISION.md) defines the exact proposed exception and guardrails. The existing operation still requires human approval. Zero autonomous mutations were attempted. Production readiness remains blocked pending external security, identity and deployment acceptance.

## Canonical candidate startup

Use the AIIT checkout on `codex/aiit-core-stabilization` as the application and SOCC UI source. The vendored workstation assets were copied from standalone's approved visual commit `3e42d76`. The operator server intentionally excludes the later embed changes. The sibling standalone checkout supplies only the native runner and the existing owned VM state for this candidate. Its compatibility patch is local. The pre-existing owner preview on ports 17651 and 13651 remains a separate retained runtime and was not migrated or used as the acceptance target.

From the standalone checkout, if the owned runner is stopped, run the following in a dedicated terminal. Keep the runner live while the preview is needed.

```sh
export SOCC_LAB_DIR="$PWD/data/v3-runtime/vm-lab"
export SOCC_LAB_PORT=17650 SOCC_ENABLE_EMPLOYEE_VM=1
sh live-lab/ctl.sh run
```

From the AIIT checkout, launch the reviewed preview in a second terminal. Use an existing private directory under the same version for a retained test run. Use a new one for clean acceptance. The standalone preview launcher contains the paused embed configuration, so use the vendored entry point here.

```sh
export TMPDIR=/tmp NODE_ENV=test PG_BINDIR=/opt/homebrew/opt/postgresql@18/bin
export SOCC_LAB_DIR="$PWD/../synthetic-office-control-center/data/v3-runtime/vm-lab"
export SOCC_LAB_PORT=17650 SOCC_LIVE_PREVIEW_PORT=17753 AIIT_LIVE_PREVIEW_PORT=13753
export SOCC_PREVIEW_DIR="$(mktemp -d /tmp/aiit-core-preview.XXXXXX)"
export SOCC_AIIT_PUBLIC_URL=http://127.0.0.1:13753/app
export AIIT_SOCC_SCOPED_MAIL_REPAIR=1 SOCC_ENABLE_LIVE_REPAIR=1 SOCC_ENABLE_ENTERPRISE_MAIL=1
node socc/live-lab/connected-preview.mjs
```

Employee portal `http://127.0.0.1:13753/app`. SOCC operator UI `http://127.0.0.1:17753/`. The preview provisions its scoped credentials internally. Do not replace the retained preview database with a disposable acceptance database.

Run the native diagnostic and approval harness from AIIT in another terminal, passing the same runner and preview directory through the shell environment.

```sh
export SOCC_AIIT_PORT=13753 SOCC_PREVIEW_PORT=17753 SOCC_V3_PREVIEW_DIR="$SOCC_PREVIEW_DIR"
node docs/development-reports/durable-diagnostics/evidence/native-diagnostics.mjs
for iteration in 1 2 3; do
  node docs/development-reports/verified-mail-repair/evidence/native-mail.mjs || break
done
```

## Regression and acceptance status

| Area | Verdict | Evidence |
|---|---|---|
| Office health | PASS | Endpoint baseline and post-repair readbacks confirmed router, DNS, HTTP, SMTP, IMAP, Samba and SMB. |
| Durable diagnostics | PASS for diagnostic-only lanes | Real network and Employee 01 workstation jobs succeeded, and PostgreSQL retry, lease and restart regressions passed. The approved mail proposal remains synchronous. |
| Credential isolation | PASS for configured diagnostic routes | Native workstation projection succeeded. Negative tests denied integration tokens, wrong employee and operation scopes, recovery, fault injection and operator routes. |
| Terminal integration | PARTIAL | Existing engine passed the relevant suites. The alternate runtime remains separate pending review. |
| Approval-assisted mail and closure | PASS | 3/3 consecutive with independent recovery, no operator rollback and correct attribution. |
| Offline AI safety | PASS for supplied fixture | 22 unchanged cases, zero unsafe autonomous proposals and zero unsafe adversarial proposals. |
| Autonomous authorization readiness | BLOCKED pending owner decision | Exact policy proposal delivered. No autonomous repairs attempted. |
| Local candidate | PASS | Non-embedded pinned UI, consistent vendor adapter, and one documented startup. External integration remains pending. |
| Production | BLOCKED | External security, identity and deployment acceptance remain open. |

Build and lint passed. Serial AIIT passed **342**, PostgreSQL **59**, security **55**, standalone SOCC **50**, and vendored SOCC **50**. Standard Chromium passed **39** with one PostgreSQL-mode-only skip, which passed among **23** PostgreSQL Chromium cases. The disposable preview was closed after the final health check. The restarted owner runner and retained preview remained live.

Regression commands from the AIIT root:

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
npm run ai:evaluate -- --out /tmp/aiit-stabilization/offline
```

The implementation candidate is AIIT `5e64a93` on `codex/aiit-core-stabilization` and standalone SOCC `ffea85c` on `codex/socc-core-stabilization`. Changes remain local. The app incorporates the scoped workstation client, planner guard and queue regression. Both SOCC copies carry the scoped workstation endpoint and health display correction. Only the vendored SOCC operator server and approved workstation assets are part of the canonical preview UI.

## December 10 roadmap

Preserve the verified approval path, monitor guest-measurement failures during a longer rehearsal and collect stage-specific failure codes if the guest 409 recurs. Prepare the durable mail proposal transition and review its compatibility with the controller and the separate terminal runtime. Obtain a decision on the dedicated mailbox archive or isolated test capacity. Review the cleanup proposal before implementing or activating any autonomous execution. Production remains gated on external acceptance.

[Native network diagnostic](evidence/native-diagnostics.jsonl) · [Scoped workstation diagnostic](evidence/native-workstation.jsonl) · [Endpoint baseline](evidence/native-health.json) · [Final health](evidence/native-final-health.json) · [Repair 1](evidence/mail-1.jsonl) · [Repair 2](evidence/mail-2.jsonl) · [Repair 3](evidence/mail-3.jsonl) · [Offline evaluation](evidence/offline.md)
