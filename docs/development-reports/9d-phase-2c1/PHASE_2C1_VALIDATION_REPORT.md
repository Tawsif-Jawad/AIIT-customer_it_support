# Milestone 9D Phase 2C.1 validation

Native diagnostic intelligence and approved runbook selection passed on a new, isolated Linux endpoint. A separate proactive scenario on the same guest also passed for automatic low-storage detection, portal notification, deduplication and reconnection. Broader proactive response, live Gemini and managed Windows remain open.

| Acceptance area | Verdict and evidence |
|---|---|
| A. Native diagnostic intelligence | **Passed.** Two genuine signed observations established 100% utilization and 4 KiB available at the approved cache scope. |
| B. Native approved runbook selection | **Passed.** AIIT correlated the observations and selected `repair.system.cleanup_approved_temp@1.0.0`. HIGH severity kept it policy-restricted. Reclaimable files and employee recovery still require separate verification. |
| C. Proactive endpoint monitoring | **Passed for the Linux foundation.** Healthy and faulty measurements arrived on scheduled authenticated heartbeats without a browser session driving sampling. |
| D. Automatic problem detection | **Passed for scoped low storage.** Two routine OS observations opened one incident, before any new employee ticket. Automated signing and queuing of follow-up commands remain open. |
| E. Employee notification | **Passed at API delivery.** One portal-only notification arrived for the assigned employee. Portal UI syntax passed. Interactive browser and native desktop delivery are unverified. |
| F. Deduplication | **Passed.** Repeated observations and an offline/reconnect cycle kept the same incident and one notification, with no proactive ticket or mail job. |
| G. Security and authorization | **Passed for the exercised native boundary.** Measured image, mTLS binding, signed diagnostics, seals, role isolation, OIDC Origin checks and audit passed. Zero repair rows, repair dispatches and terminal approvals were observed. |
| H. Live Gemini readiness | **Unverified.** Deterministic evaluator and monitoring rules were used. No external AI requests were sent. The existing triage path can still use the configured mock. |
| I. Windows endpoint readiness | **Preflight only.** Real managed Windows installation and tests require an authorized host and signed service packaging. |
| J. Shared demos | **Available.** Shared AIIT returned PostgreSQL READY and shared SOCC returned healthy. The original Phase 2B/2C lab was preserved. |

## Tests and recovery from issues

The bounded suite passed **46 tests**, with zero failures or skips. One additional PostgreSQL worker-queue regression failed during `initdb` on the host shared-memory limit, including on retry. The business assertions in that test were never reached. The native scenario still independently exercised PostgreSQL device state, audit writes, the notification and outbox boundary, signed job persistence and incident readback. Build, typecheck, changed-source lint, and portal and harness syntax checks passed.

The first versioned guest hit HTTP 403 because this branch applied browser Origin checks to machine enrollment in OIDC mode. The source fix applies only to specific no-cookie, no-Origin machine POST paths, where existing enrollment token or device credential authentication remains mandatory. A fresh isolated boot then enrolled successfully. The explicit negative probes returned 401 for missing machine credentials and 403 for a foreign browser Origin.

The native fault remains staged in the new lab, with zero repair execution. Recovery after two healthy snapshots is covered by tests. Fleet scale, browser UI automation, scheduled signed investigation, IT notifications, and native desktop delivery remain open.

## Exact sources and changed files

| Source | Full commit |
|---|---|
| Phase 2C source baseline | `42a748c54d30c19971be497fc9b90e1ab3c71400` |
| Agent build / monitoring | `339561aa747d2c29911d0370d11f678d4d81a346` |
| Native OIDC lab API | `4333369a96824ecd687573da474575a63b118072` |
| Final product, tests and master roadmap | `d0bd90fba3f121550163497f717f9b36715ac900` |
| Reviewer lab builder and gateway | `f5878291e3022d2989be7d8e09f7964e34c9abe0` |
| Host launcher source | `cad58c6e3391e45eddf01ff86dab150bfe75c6be` |

Product changes are in `apps/api/src/app.ts`, `apps/api/src/endpoint-health.ts`, `apps/api/src/postgres-store.ts`, `apps/api/src/terminal-service.ts`, `apps/worker/src/device-agent.ts`, `apps/web/public/portal.js`, `packages/shared/src/agent-envelope.ts` and `packages/shared/src/terminal-contracts.ts`. Added `tests/endpoint-health.test.ts`, updated `docs/ROADMAP.md`, and added these reports and reproducibility artifacts under `docs/development-reports/9d-phase-2c1/`. No branch merge or deployment occurred. The existing retained lab and Phase 2B/2C evidence were preserved.

## Reproduction and remaining work

Run the allowlisted [test runner](evidence/run-tests.sh) from the project root. For native reproduction, use the isolated reviewer checkout and its cached pinned packages on an Apple Silicon Mac with the reviewed launcher. Run [prepare-image.sh](evidence/prepare-image.sh) with an empty `AIIT_2C1_LAB` temp directory. For exact agent provenance, use the agent build commit in a separate checkout. Start a disposable AIIT instance from the API source on port 13963 with `AIIT_ENDPOINT_HEALTH=1` and `AIIT_ENDPOINT_HEALTH_INTERVAL_SECONDS=10`, then start the reviewer gateway for that directory. Boot via the separate Unix socket and run [run-native.mjs](evidence/run-native.mjs). Use [check-connectivity.mjs](evidence/check-connectivity.mjs) after detection to verify offline/reconnect behavior. Keep the shared ports and retained lab unchanged.

The next milestone is automatic scheduling of permitted signed diagnostics after an incident, followed by IT routing, bounded load tests and owner-authorized Windows read-only validation. See [milestone roadmap](ROADMAP.md), [native evidence](NATIVE_DIAGNOSTIC_EVIDENCE.md), [monitoring architecture](PROACTIVE_ENDPOINT_MONITORING_ARCHITECTURE.md), [monitoring validation](PROACTIVE_MONITORING_VALIDATION_REPORT.md), and [PostgreSQL blocked test output](evidence/postgres-test-output.txt).
