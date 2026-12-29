# Milestone 9D Phase 2D.2A validation

**Overall: the integrated, hardened candidate is ready for review. The native repair trial is not ready.**

- Zero native repair dispatches.
- No destructive runbook is enabled.
- The retained HIGH-severity incident is unchanged.
- No native repair or production acceptance is claimed.

| | Verdict |
|---|---|
| A. Filesystem race protection | **Passed within the stated threat model.** Version 1.3.0 verifies each entry only after an atomic move into an agent-only quarantine, and never deletes a mismatch. The cache root must be agent-controlled. See [evidence](FILESYSTEM_SAFETY_EVIDENCE.md). |
| B. Bounded cleanup safety | **Passed on fixtures (12/12).** Limits unchanged: 10 files, 1 MiB, 24 h, 15-minute manifest. |
| C. Recovery feasibility within limits | **Feasible.** Two 524,288-byte entries leave about 25.1% free, which meets the existing criterion. This is computed from the sealed 2C.2 staging and the identical native staging. |
| D. Milestone 9C integration | **Integrated.** Six conflicts resolved; 424/424 tests; build and full lint pass. 9C's path-based pilot 1.1.0 ships disabled. See [report](M9C_INTEGRATION_REPORT.md). |
| E. Authorization security | **Preserved and extended.** No self-approval; same-unit independent approver, now also for 9C autonomous-policy CTO approvals; deep binding; expiry and revocation; dispatch revalidation; HIGH severity never autonomous; prohibitions not overridable. No cross-unit grant was added. |
| F. Native read-only validation | **Passed on a new disposable endpoint.** Image from candidate `69524b5`, verified attestation, enrollment, signed manifests (empty, then the fault with `tooRecent: 8`), proactive detection, and 1.3.0 refused on both routes. |
| G. Process-interruption resilience | **Passed on fixtures.** API restart mid-repair gives `OUTCOME_UNCERTAIN` and read-only reconciliation, never a retry. Duplicate or forged deliveries are ignored, revocation while queued blocks dispatch, and a stalled verification becomes inconclusive and goes to IT. Existing PostgreSQL outage, restart and concurrency tests pass. **Not run natively:** VM agent, network and PostgreSQL kills, to avoid disturbing shared services. |
| H. Full regression | **Passed.** Integrated candidate 424/424, 0 skipped. Development branch: 394/394 ([summary](evidence/branch-full-suite-summary.txt)). |
| I. Independent human approval readiness | **Not ready.** No genuine second person is provisioned. The [procedure](../9d-phase-2d1/NATIVE_REPAIR_TRIAL_READINESS.md) is ready. |
| J. Shared demonstration availability | **Healthy.** Ports 13961, 13962, 13964 and the new lab on 13970 all return HTTP 200. Nothing shared was stopped or reset. |
| K. Native repair readiness | **Not ready.** Needs 1.3.0 activation, an image rebuild with a fault staged again and a 24-hour wait, a same-unit genuine approver, and the lab-only allowlist. |

## Fixed in this phase

1. **Last-moment replacement could only be detected.** It is now prevented by the quarantine-then-verify design (1.3.0).
2. **A late agent delivery could overwrite an interrupted repair to `SUCCEEDED`.** Interrupted and blocked jobs now stay terminal.
3. **The terminal card-number redaction rule could make a valid manifest unparseable.** The projection is now rounded. Capacities of 13 or more digits are still conservatively refused.
4. **9C autonomous-policy CTO approvals had no same-unit check.** Added.

## Counts

| Native repair dispatches | Genuine human approvals | Fixture approvals | Unauthorized executions | Enabled destructive runbooks |
|---|---|---|---|---|
| **0** | 0 | Test-only | 0 | 0 (1.0.0 is still enabled for non-HIGH-severity, approval-gated use, as before) |

## Sources

- `claude/project-thread-e0ozs6`:
  - `dde19d3`: quarantine runbook 1.3.0
  - `95fd171`: interruption handling and tests
  - this report's commit
- `claude/m9d-2d2a-integration`:
  - `c69c864`: 9C merge
  - `69524b5`: candidate
- Input 9C commit: `55180fb`.

**Changed files** (Phase 2D.2A):

- `apps/worker/src/{bounded-cleanup,device-agent}.ts`
- `apps/api/src/{terminal-service,repair-authorization,repair-lifecycle,app}.ts`
- `packages/shared/src/{cleanup-contract,command-registry,terminal-contracts}.ts`
- `apps/web/public/portal.js`
- `tests/{bounded-cleanup,repair-authorization,repair-approval-http}.test.ts`
- On the integration branch only: the 9C tests `tests/{cleanup-pilot-review,terminal-native-endpoint,m9c-persistence-contention}.test.ts`

## Reproduce

- **Tests.** In the integration worktree, run:
  ```sh
  TMPDIR=/tmp NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock PG_BINDIR=<pg bin> node --test --test-concurrency=1 tests/*.test.ts
  ```
  Then `npx tsc --noEmit && node scripts/verify-types.ts && npx eslint apps packages tests`.
- **Native.**
  1. Build the image with the 2C.1 builder, adding the three new agent files ([diff](evidence/image-builder-agent-files.diff)).
  2. Start `aiit-instance.mjs 13970` with the integration root and `AIIT_ENDPOINT_HEALTH=1 AIIT_ENDPOINT_HEALTH_INTERVAL_SECONDS=10 AIIT_PROACTIVE_DIAGNOSTIC_SBUS=office-sbu-0`.
  3. Run `endpoint-lab.mjs serve <lab> <lab>/image http://127.0.0.1:13970`.
  4. Run `AIIT_2D2A_LAB=<lab> node <repo>/docs/development-reports/9d-phase-2d2a/evidence/run-native-readonly.mjs --stage-fault` from the integration root.

## Remaining limitations

- **Open-descriptor writers.** A non-cooperative writer that holds an open descriptor can still change bytes after verification, but cannot redirect the deletion to another file.
- **Root-only cases not exercised:** foreign-owner files and real mount crossings.
- **Disposable lab left running.** The lab at `/tmp/aiit-2d2a.3h3Pg5` (VM, launcher, AIIT on 13970) is still running so it can be reviewed. It can be stopped at any time without affecting the retained or shared labs.
- **External gates unchanged.** Live Gemini, Windows and native desktop notifications are still open.

[Milestone roadmap](ROADMAP.md) · [Master roadmap](../../ROADMAP.md)
