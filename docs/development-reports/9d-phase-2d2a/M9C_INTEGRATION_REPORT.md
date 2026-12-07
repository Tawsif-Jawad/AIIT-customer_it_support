# Milestone 9C integration report

**Verdict: integrated.** The integrated candidate passes all 424 tests, typecheck, module build and full-repository lint. I did not modify `claude/m9c-integration` or merge anything into `main`.

| | Commit |
|---|---|
| 9C integration candidate (input, unchanged) | `55180fb0b015dfe8d744c9754150d9a06d7cf734` (code head `c2de2e8`) |
| Phase 2D.2A line (input) | `dde19d3e7de2c4c1bbd16eaf720d6b0247a939fa` |
| Merge with resolutions | `c69c864` |
| Candidate, after also merging `95fd171` | **`69524b5d2e4587acb1b2a11c3f3c2a15cb76edb1`** on `claude/m9d-2d2a-integration` (worktree `~/Documents/Work/aiit-m9d-2d2a-integration`) |

## Conflict resolutions

| File | Resolution and reason |
|---|---|
| `packages/shared/src/command-registry.ts` | Kept 9C's anchored parameter pattern, which is stricter. Kept both new diagnostics (`process_summary`, `approved_cache_capacity`). **9C's `cleanup_approved_temp@1.1.0` ships `enabled: false`**, because its path-based unlink has the race that 1.3.0 removes (see below). |
| `apps/api/src/terminal-service.ts` | Kept both input fields (`incidentId`, `autonomousAuthorizationId`). The autonomous gate runs first, then the central repair policy. The health-scheduler restriction still applies to non-autonomous `MODE_A`. Removed the duplicate envelope import. Kept the sealed storage-evidence code. |
| `apps/api/src/app.ts` | Kept 9C's workstation identity lines, and kept this line's stricter machine-agent route allowlist. 9C's version used a broad `/api/terminal/agent/*` pattern. |
| `apps/api/src/postgres-store.ts` | Union: the autonomous-authorization reads plus the device-health scope for jobs, approvals and policy. |
| `apps/worker/src/device-agent.ts` | Both built-ins: 9C's `cleanup-pilot-v1` and the 1.3.0 `cleanup-manifest`. Both imports. |
| `docs/ROADMAP.md` | Both sections. |

## Authorization boundary across the two lines

- **The 9C autonomous engine goes through the central policy.** Its jobs are evaluated with incident severity, so a HIGH- or CRITICAL-severity incident still denies autonomous repair. At dispatch, the existing autonomous gate and then `revalidateRepairForDispatch` both run. An active autonomous authorization stands in for the per-job approval only for IT-level, non-incident-bound repairs.
- **The CTO who activates an autonomous authorization** must now be independent of the proposer (9C already enforced this), active, and in the same unit. Cross-unit approval requires explicit `AIIT_CROSS_UNIT_REPAIR_APPROVERS`.
- **9C behaviour change.** The owner-approved 9C pilot can no longer run until a quarantine-based version is authorized for it. I chose this because its deletion path cannot meet the Phase 2D.2A race requirement. The engine, its migrations and its routes remain intact.
- **9C tests changed.** The 9C tests now assert that 1.1.0 ships disabled. They activate it, and the seeded CTO as an explicit cross-unit approver, in their own process only, so the engine logic stays covered.

## Migrations and API

The three 9C migrations (`20261201090000_inbound_mail`, `…100000_inbound_mail_thread_key`, `…110000_terminal_autonomous_authorization`) are included unchanged, in order. The Phase 2D lines add no migrations, because the repair record is stored in existing device capability JSON. The new routes are additive:

- `/api/terminal/incidents/{id}/cleanup-manifest`
- `/api/terminal/incidents/{id}/repair-request`
- `/api/approvals/{id}/revoke`

Terminal approvals created before Phase 2D.1 must be reissued, because they use the deep binding digest.

## Results

| Check | Result |
|---|---|
| Full `tests/*.test.ts` on the candidate | **424/424**, 0 skipped ([summary](evidence/integrated-full-suite-summary.txt)) |
| Typecheck, module build, `eslint apps packages tests` | Passed ([output](evidence/integrated-build-output.txt)) |
| First merge attempt, before test adaptation | 415/421. The 6 failures were exactly the expected 1.1.0-disabled and cross-unit cases. |
