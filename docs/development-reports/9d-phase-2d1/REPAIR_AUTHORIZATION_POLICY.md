# Repair authorization policy

Implemented in `packages/shared/src/repair-policy.ts` (`evaluateRepairPolicy`, `checkApproverIndependence`) and applied by `apps/api/src/repair-authorization.ts` at four points:

- job creation
- the approval decision
- revocation
- immediately before the agent receives the signed job

The policy always denies by default.

## Severity is not risk

An incident's **severity** is the highest of two values: the linked ticket's severity, and HIGH if the device has an open proactive incident. Severity decides whether autonomy is possible at all. The action's **risk** decides who must approve. A request cannot avoid the incident's severity by leaving out the incident or ticket, because the device's open incident always counts.

| Tier | Decision |
|---|---|
| Read-only diagnostic | Existing signed diagnostic policy. |
| Low-risk repair | Runs autonomously only when `aiAutoLowRiskEnabled` and the runbook's `allowAiAutoSelection` are both set. Otherwise IT runs it. |
| Medium-risk repair | Always needs an independent IT_ADMIN or CTO. The earlier `aiAutoMediumRepairPolicyEnabled` shortcut no longer skips approval for repairs. |
| High-risk repair | Needs an independent CTO. |
| Repair on a HIGH-severity incident | **Never autonomous.** It is allowed only if the exact `id@version` is in `AIIT_HIGH_SEVERITY_REPAIR_ALLOWLIST` and the runbook needs human approval. It must also be bound to the exact open incident, use a fresh sealed manifest when the runbook declares one, and have an independent same-unit CTO approval. |
| Repair on a CRITICAL incident | Always denied. |
| Prohibited or inactive runbook | Always denied. No allowlist or approval can override this. |

Organization policy comes from operator environment variables, never from request data. Both lists are empty by default:

- `AIIT_HIGH_SEVERITY_REPAIR_ALLOWLIST`: repairs permitted on HIGH-severity incidents.
- `AIIT_CROSS_UNIT_REPAIR_APPROVERS`: principal ids allowed to approve outside their own unit.

## Separation of duties

Rules are enforced on the backend by stable principal id:

- The approver must not be the job requester or the approval requester. Violations return `SELF_APPROVAL_PROHIBITED`.
- The approver must be an active IT_ADMIN or CTO, and must be a CTO when the policy requires one.
- The approver must be in the device's unit, unless their id is explicitly listed in `AIIT_CROSS_UNIT_REPAIR_APPROVERS`.
- Service identities cannot decide approvals: the decide route requires an authenticated IT_ADMIN or CTO.
- Every check is repeated at dispatch. An approval written directly to the record, by any route or by direct queue insertion, is blocked before a signed command exists.

## Binding, expiry, reuse and revocation

- **Deep binding digest.** The approval binds the device, runbook ID, exact version, every nested parameter, the incident and the manifest job. The legacy digest (`sha256Params`) uses a top-level key list as its JSON replacer, which **silently drops nested command parameters**. Terminal approvals now use `terminalBindingDigest`, which covers every nested field. Terminal approvals created under the old digest must be reissued.
- **Expiry and reuse.** Approvals expire after 30 minutes and are checked again at dispatch. One approval binds to one job, and reuse is refused.
- **Changes after approval.** Changing parameters, version or device after approval returns `APPROVAL_BINDING_MISMATCH` at dispatch.
- **Revocation.** `POST /api/approvals/{id}/revoke` takes a required reason and is audited as `APPROVAL_REVOKED`.
  - A pending approval is rejected, and its job is blocked.
  - An approved job that has not been dispatched is cancelled.
  - After dispatch, revocation returns `REVOCATION_TOO_LATE`, and the outcome must be reconciled instead.

## Execution paths checked

| Path | Enforcement |
|---|---|
| Generic `POST /api/terminal/executions` | Central policy at creation. A repair on a device with an open incident is denied unless allowlisted, incident-bound and CTO-approved. |
| Incident `cleanup-manifest` and `repair-request` routes | The same `createExecutionJob`. The incident is resolved from the caller's own unit. |
| Automated planner and proactive scheduler (`MODE_A`) | Autonomous repair is denied on HIGH or CRITICAL incidents. The proactive scheduler only queues read-only diagnostics. |
| Approval decide route | Independence, scope and the full dispatch check run before any state change. |
| Queued, legacy, retried or directly inserted jobs | `claimNextJobForAgent` repeats the full policy for every repair. Failures become `BLOCKED` with a reason. |
| Agent | Rejects any disabled or unregistered command independently. `1.2.0` ships disabled on both server and agent. |
| Restart recovery | Existing behaviour: in-flight repairs become `INTERRUPTED_NEEDS_REVIEW` and are never replayed. |
