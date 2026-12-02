# Milestone 9D Phase 2D repair trial

**Verdict: BLOCKED. Zero repair dispatches.** No legitimate authorized path exists to run `repair.system.cleanup_approved_temp@1.0.0` against the Phase 2C.2 incident without downgrading severity, bypassing the HIGH-severity guard or fabricating an approval.

Baseline: `a191912b66421e8c1145dacbf6b75bbb73439002` (Phase 2C.2). Review date 2 December 2026.

## Why the trial cannot run

| Phase 2D prerequisite | Finding |
|---|---|
| Policy eligibility | Proactive storage incidents are created with `severity:'HIGH'` (`apps/api/src/proactive-investigation.ts:126`). The advisory therefore marks the cleanup candidate `POLICY_RESTRICTED` (`apps/api/src/storage-advisory.ts:119`). No route lifts that restriction. |
| Independent human authorization | No owner or IT reviewer approval exists for this incident. Approving it with a seeded IT administrator account would be a fabricated approval. |
| Proof of reclaimable data | The 2C.2 evidence shows the cache filesystem at 100% with 4 KiB free. Nothing establishes which files are disposable. The signed manifest review (`packages/shared/src/cleanup-pilot-review.ts`) only binds the disabled `1.1.0` pilot. |
| Narrowly bounded effect | Version `1.0.0` unlinks every regular file in the scope (`apps/worker/src/device-agent.ts:257`) with no file count, byte, age or manifest limit. |

## Paths reviewed and rejected

1. **Change the incident severity.** Prohibited by the owner.
2. **Open a manual `MODE_B_IT_CONTROLLED` job.** `POST /api/terminal/executions` creates a pending IT_ADMIN approval but never consults the incident's `POLICY_RESTRICTED` result. Using it would bypass the HIGH-severity guard.
3. **Self-approve that job.** `POST /api/approvals/{id}/decide` (`apps/api/src/app.ts:2490`) does not stop the requester from approving their own terminal job. Separation of duties is enforced only for privileged unlock actions.

## Security gaps found

Items 2 and 3 are code gaps, not lab conditions. Fix both before any Phase 2D attempt:

- Refuse a repair job on a device whose open proactive incident is `POLICY_RESTRICTED`, unless an approval names that incident and the escalation role it requires.
- Reject a terminal approval decision when the approver is the job requester.

## Lab state (read-only)

The isolated AIIT instance on loopback port 13964 answered its health endpoint. The reviewer AIIT instance, gateway and endpoint boot process were running. No job, approval, ticket, database or service was created, changed, stopped or reset. No Gemini requests were sent.

## What would unblock Phase 2D

1. Close the two gaps above, with tests.
2. Enable a bounded runbook version, such as the `1.1.0` signed manifest pilot. Limit it to listed files, bytes and age on the exact device and boot.
3. Define the HIGH-severity escalation path (CTO or a named reviewer). The owner should record one approval bound to the incident, device, runbook version and manifest digest.
4. Then run one dispatch on the isolated lab endpoint. Verify it with scoped capacity, disk readback and an employee retry.

[Phase 2C.2 report](../9d-phase-2c2/PHASE_2C2_VALIDATION_REPORT.md) · [Master roadmap](../../ROADMAP.md)
