# Repair lifecycle validation

The repair lifecycle is stored durably on the incident's investigation record. The repair record lives in `capabilities.storageHealth.incident.investigation.repair`, which is already persisted, so no schema migration was needed. The code is in `apps/api/src/repair-lifecycle.ts`. Illegal transitions throw an error.

```
AWAITING_APPROVAL → APPROVED → QUEUED → EXECUTING → AWAITING_VERIFICATION | PARTIAL_EXECUTION | OUTCOME_UNCERTAIN
  → RECOVERY_VERIFIED | VERIFICATION_FAILED | RECOVERY_INCONCLUSIVE → IT_REQUIRED
EXECUTING → REPAIR_FAILED → IT_REQUIRED;  pre-dispatch → CANCELLED | APPROVAL_EXPIRED | IT_REQUIRED (blocked at dispatch)
```

Before any request, the incident's own state covers the earlier steps:

- `candidate`: a repair is recommended.
- `eligibility POLICY_RESTRICTED`: policy restricts that repair.
- No `repair` record yet: no one has requested a repair.

Technical recovery is separate from administrative closure. `RECOVERY_VERIFIED` never closes a ticket. The incident clears only when monitoring heartbeats show recovery (`recoveredAt`). Employee confirmation and closure policies are unchanged.

## Behaviour

- **A succeeded command is not recovery.** A `COMPLETED` report only moves the repair to `AWAITING_VERIFICATION`.
- **Independent verification.** AIIT then queues the sealed read-only diagnostics `diag.system.disk_storage` and `diag.system.approved_cache_capacity`, one at a time, as `SYSTEM_SERVICE`. These are bound to the repair and claimable only while it is verifying.
- **Recovery criteria.** Recovery uses the existing advisory thresholds: cache free space above 1% of total, and the mount below 99% used.
- **No retry.** The lifecycle never creates another repair job. A partial, uncertain, failed or unverified result routes to IT. A new request is possible only after `CANCELLED` or `APPROVAL_EXPIRED`.
- **Offline during verification.** If the endpoint is offline, the repair waits. After 10 minutes it becomes `RECOVERY_INCONCLUSIVE`, then `IT_REQUIRED`.
- **Notifications.** For `RECOVERY_VERIFIED` and `IT_REQUIRED`, AIIT sends one in-app notification each to the employee and the routed IT recipient, using deterministic ids so there are no duplicates. The verified notice includes measured before and after free space.
- **Incident repair approvals** no longer send the employee a misleading "your request has been approved" email. They also use a dedicated change-control anchor ticket, so they never attach to an unrelated request.
- **Audit.** Audit events are `REPAIR_MANIFEST_REQUESTED`, `REPAIR_REQUESTED`, `REPAIR_REQUEST_DENIED`, `APPROVAL_DENIED_BY_POLICY`, `APPROVAL_APPROVED/REJECTED`, `APPROVAL_REVOKED`, `REPAIR_VERIFICATION_QUEUED` and `REPAIR_LIFECYCLE_<STATE>`.

## Fixture results (not native recovery)

| Case | Result |
|---|---|
| Approved bounded cleanup, healthy verification | `APPROVED → QUEUED → EXECUTING → AWAITING_VERIFICATION → RECOVERY_VERIFIED`. One repair job, two notifications, none duplicated. |
| Command `COMPLETED`, storage still low | `VERIFICATION_FAILED → IT_REQUIRED` |
| Partial cleanup, storage recovered | `PARTIAL_EXECUTION → RECOVERY_VERIFIED`, with the partial outcome kept in `execution` |
| Nothing removed | `REPAIR_FAILED → IT_REQUIRED` |
| Unparseable, interrupted or timed-out result | `OUTCOME_UNCERTAIN`, then read-only reconciliation, never a retry |
| Endpoint offline during verification | `RECOVERY_INCONCLUSIVE → IT_REQUIRED` after the deadline |
| Approval rejected, or undecided past expiry | `CANCELLED` or `APPROVAL_EXPIRED` |

**Browser fixture** ([script](evidence/run-browser-fixture.mts), [record](evidence/browser/browser-fixture.json), [screenshots](evidence/browser/)). This ran a disposable in-process AIIT and agent:

- The IT requester ran the read-only manifest from the portal (2 files, 600,000 bytes) and requested approval.
- The portal hid the approve button from the requester, and the API refused self-approval with 403.
- An independent fixture CTO approved the exact action.
- The agent removed exactly the 2 listed files. A recent file and a protected sentinel survived.
- AIIT queued independent verification. On the macOS host, the Linux-format disk diagnostic could not be matched to the cache mount, so the lifecycle correctly ended at `VERIFICATION_FAILED → IT_REQUIRED` instead of claiming recovery.
- The page showed no errors.

The verified-recovery path is covered by the service-level test with Linux `df` output.
