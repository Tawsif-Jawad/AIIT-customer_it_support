# Milestone 9D Phase 2C.2 validation

**Linux proactive investigation and routing passed in the isolated lab.** An enrolled endpoint detected genuine cache exhaustion during background monitoring. AIIT scheduled both permitted signed diagnostics, correlated fresh sealed evidence, selected an approved but policy-restricted runbook, and routed the incident to same-unit IT. The employee and IT browser workflows were exercised against the resulting incident.

| Area | Verdict |
|---|---|
| A. Continuous monitoring | Passed. Healthy-to-actionable transition through scheduled, authenticated Linux heartbeats. |
| B. Automatic diagnostic scheduling | Passed. The opted-in SBU’s exact eligible endpoint received two jobs through the existing queue. No operator initiated them. |
| C. Native signed investigation | Passed. Actual Linux disk and scoped cache measurements, signed dispatch and sealed results. |
| D. Root-cause interpretation | Passed. Deterministic evidence correlated 100% filesystem use with the approved cache’s 4 KiB remaining. |
| E. Native runbook selection | Passed. Version 1.0.0 selected and policy-restricted. IT still needs to establish reclaimable scope and authorize any repair. |
| F. Automatic IT routing | Passed. One same-unit IT recipient. CTO and unit queue fallbacks were verified in tests. |
| G. Employee portal | Passed for notification, incident details, Ask AIIT and the IT assistance draft. The browser left the draft unsubmitted. |
| H. IT portal | Passed for the routed notification, findings, policy status, acknowledgement and persisted same-unit count. |
| I. Duplicate prevention | Passed. Two jobs, one route, one employee notice, one IT notice and no new reactive ticket. Repeat acknowledgement created one audit event in total. |
| J. Queue reliability | Passed targeted retry, cancellation, timeout, stale claim and deadline tests. Native API/agent process interruption during this sequence remains untested. |
| K. Security and authorization | Passed exercised checks. Unit allowlist, identity, capability, claim-time policy, same-unit evidence access, output integrity and authorization boundary. **Zero terminal approvals and zero repair dispatches.** |
| L. Native desktop | Deferred. Headless lab verified portal delivery only. |
| M. PostgreSQL worker queue | Passed after safely removing three unattached SysV objects from exited processes. No shared service or database was stopped or removed. |
| N. Live Gemini | Unverified. No external requests. The proactive workflow used deterministic logic and no model. |
| O. Windows | Source readiness only. No authorized managed endpoint was available. |
| P. Shared AIIT and SOCC | Healthy on readiness and health endpoints. Earlier acceptance labs and artifacts were preserved. |

## Verification and sources

The bounded suite passed **55 tests** with zero failures or skips. It includes the previously blocked PostgreSQL worker test and the new proactive policy and lifecycle tests. Build, typecheck, targeted lint and portal JS syntax checks passed. See [test output](evidence/test-output.txt), [build output](evidence/build-output.txt) and [shared-memory reclamation](evidence/ipc-reclamation.txt).

| Source | Exact Git commit |
|---|---|
| Phase 2C.1 baseline | `f3041d6411bfc9f6b5a0d422b6186b3bd430fe0e` |
| Measured endpoint agent bundle | `6dc3fa9a56eec6e4d339aedfc259cc25f4502c21` |
| Native API runtime with final claim-time authorization | `cc620ba3bd71021b6b39b0804f06f515dba4cf07` |
| Reviewer builder and gateway | `f5878291e3022d2989be7d8e09f7964e34c9abe0` |
| Host launcher source | `cad58c6e3391e45eddf01ff86dab150bfe75c6be` |

Product changes are in `apps/api/src/{app,postgres-store,proactive-investigation,storage-advisory,terminal-service}.ts`, `apps/worker/src/device-agent.ts`, `apps/web/public/{assistant,portal}.js`, and `packages/shared/src/{command-registry,terminal-contracts}.ts`. Added `tests/proactive-investigation.test.ts`, updated the master roadmap and added the Phase 2C.2 reports, replay scripts and test artifacts. No branch merge or deployment occurred.

## Reproduce

From the project root, use the [bounded test runner](evidence/run-tests.sh) with `PG_BINDIR` set to the local PostgreSQL tools. Native reproduction needs the [Phase 2C.1 image builder](../9d-phase-2c1/evidence/prepare-image.sh) and a separate checkout at the measured agent commit. Use a new `mktemp -d /tmp/aiit-2c2.XXXXXX` directory, copy the reviewed launcher into its `bin` directory and write the absolute image directory to `source-image`. Start the reviewer’s isolated AIIT instance on loopback port 13964 from the API commit, with `AIIT_ENDPOINT_HEALTH=1`, `AIIT_ENDPOINT_HEALTH_INTERVAL_SECONDS=10` and `AIIT_PROACTIVE_DIAGNOSTIC_SBUS=office-sbu-0`. Start the reviewer endpoint gateway for this separate directory, boot via its Unix socket and run:

```sh
AIIT_2C2_LAB=/tmp/aiit-2c2.YOUR_SUFFIX node docs/development-reports/9d-phase-2c2/evidence/run-native.mjs
AIIT_2C2_LAB=/tmp/aiit-2c2.YOUR_SUFFIX node docs/development-reports/9d-phase-2c2/evidence/run-browser.mjs
```

[Native investigation](AUTOMATED_DIAGNOSTIC_INVESTIGATION_EVIDENCE.md) · [IT routing](PROACTIVE_IT_ROUTING_EVIDENCE.md) · [Browser acceptance](PROACTIVE_BROWSER_ACCEPTANCE.md) · [Milestone roadmap and Phase 2D prerequisites](ROADMAP.md)
