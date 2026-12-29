# Milestone 9D Phase 2D validation

**Overall verdict: BLOCKED at the authorization boundary.** Phase 2D did not pass. AIIT dispatched no repair. The isolated HIGH-severity incident from Phase 2C.2 is preserved unchanged.

There is no legitimate path to run `repair.system.cleanup_approved_temp@1.0.0` without one of the following:

- downgrading the incident severity
- using an alternative terminal route
- having Claude approve its own request
- running a runbook that fails the required cleanup-safety bounds

Review found one route that bypassed the guard. This phase closes it.

| | Verdict |
|---|---|
| A. Native repair eligibility | **BLOCKED.** The incident is HIGH severity (`proactive-investigation.ts:126`), so the candidate is `POLICY_RESTRICTED` (`storage-advisory.ts:119`). No approved policy lifts that restriction or defines an escalation-authorized repair. |
| B. Authorization integrity | **Preserved and strengthened.** Before this phase, an IT user could queue the same cleanup through `POST /api/terminal/executions` and approve it themselves. That route never checked the incident. It is now refused at creation and held at agent claim. Self-approval of terminal jobs remains open (see the security report). |
| C. Signed repair execution | **NOT RUN.** Zero dispatches. |
| D. Actual OS recovery | **NOT RUN.** The fault stays in place for review. |
| E. Independent post-repair verification | **NOT RUN.** The verification path exists: the scoped capacity diagnostic and `diag.system.disk_storage` run as the runbook's verification command. |
| F. Protected data integrity | **Passed (vacuously).** No destructive operation ran. |
| G. Employee recovery notification | **NOT RUN.** No recovery took place. Portal delivery is not OS desktop delivery. |
| H. IT workflow | **Partial.** The routed incident, evidence and restricted status are unchanged from 2C.2. There is no repair history to show. |
| I. Incident recovery lifecycle | **Not implemented.** Repair-specific states are missing (see the [roadmap](ROADMAP.md)). Building them without an eligible repair would be untestable. |
| J. Duplicate execution prevention | **Passed (fixtures).** Idempotency, single-use approval, concurrent claim and approval, and restricted-repair hold tests pass. |
| K. Native interruption resilience | **Partial.** Fixture and PostgreSQL restart, timeout and claim-recovery tests pass. Native API, agent and network interruption on the lab VM was not run. |
| L. Security regression | **Passed:** 56/56 bounded, plus 35/35 terminal and approval. |
| M. Live Gemini readiness | **Unverified.** No requests were sent (see the security report). |
| N. Managed Windows readiness | **Source readiness only.** No authorized Windows endpoint was available. |
| O. Shared demonstration availability | **Healthy.** Loopback ports 13961, 13962 and 13964 returned HTTP 200 on `/api/health`. Nothing was stopped or reset. |

## Counts

| Repair recommendations | Approvals | Dispatches | Successful | Failed | Verified recoveries | Unauthorized executions |
|---|---|---|---|---|---|---|
| 1 (2C.2, restricted) | 0 | 0 | 0 | 0 | 0 | 0 |

## Before and after

No repair ran, so "after" is unchanged. The values come from the sealed 2C.2 evidence. I took no fresh measurement, because a fresh one would serve no authorized dispatch.

| | Before (2C.2 sealed evidence) | After |
|---|---|---|
| Cache filesystem use | 100% | unchanged |
| Approved cache free bytes | 4,096 of 4,194,304 | unchanged |
| Incident state | `IT_REQUIRED`, candidate `POLICY_RESTRICTED` | unchanged |

## Changed files

- `apps/api/src/terminal-service.ts`: `isRestrictedByOpenIncident` helper, plus a refusal (`INCIDENT_POLICY_RESTRICTED`) at job creation for a repair that an open incident restricts.
- `apps/api/src/proactive-investigation.ts`: the claim predicate holds non-proactive jobs restricted by an open incident.
- `tests/proactive-investigation.test.ts`: one regression test.
- Phase 2D reports and the [milestone](ROADMAP.md) and [master](../../ROADMAP.md) roadmaps.

Baseline: `a191912b66421e8c1145dacbf6b75bbb73439002`. The first Phase 2D report commit was `d9d64560141b0241aad56a4f6b1507318ab2c20c`. The fix is the next commit on `claude/project-thread-e0ozs6`. Nothing was merged or deployed.

## Reproduce

Run `PG_BINDIR=<postgres bin> sh docs/development-reports/9d-phase-2d/evidence/run-tests.sh` and `npm run build` from the project root. Outputs: [bounded tests](evidence/test-output.txt), [terminal and approval tests](evidence/terminal-resilience-output.txt), [build and lint](evidence/build-output.txt).

[Execution evidence](NATIVE_REPAIR_EXECUTION_EVIDENCE.md) · [Post-repair verification](POST_REPAIR_VERIFICATION_EVIDENCE.md) · [Security and resilience](REPAIR_SECURITY_AND_RESILIENCE_REPORT.md) · [Milestone roadmap](ROADMAP.md)
