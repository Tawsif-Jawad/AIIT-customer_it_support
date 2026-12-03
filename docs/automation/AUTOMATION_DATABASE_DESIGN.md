# PostgreSQL design

Stage 5 adds separate synthetic mailbox snapshot and monotonic witness tables. Application authorization and receipt tables are reused. See [mailbox recovery](MAILBOX_PROVISION_RECOVERY.md).

Stage 4B adds immutable claim identity and receipts, bounded reconciliation counters, and a unique operator disposition record.

Stage 4 uses a unique per-run and per-approval authorization row with a private execution key, fenced claim and terminal receipt. See [privileged recovery](PRIVILEGED_EXECUTION_RECOVERY.md).

> Stage 1 design baseline. See the [Stage 2 implementation report](STAGE2_IMPLEMENTATION_REPORT.md) for the implemented scope and refinements.

Proposed additive migration using existing Prisma/PostgreSQL infrastructure. IDs match the existing TEXT identifier convention; timestamps use UTC. Worker paths use direct, short repository transactions. API admission can share the current request transaction via a narrow repository method or the targeted ticket creation path, so the run, ticket and audit commit together. Avoid background state snapshots or network I/O inside database transactions.

| Record | Proposed fields and integrity |
| --- | --- |
| AutomationRun | TEXT PK; ticket, requester and SBU FKs with restricted delete; incident generation and bound ticket version; registry/policy versions, trigger, scoped fixture reference, state, attempt count, availability/deadline, lease token/expiry, timestamps, outcome. Unique ticket + incident generation, plus a partial unique active slot per ticket. Optional request-key digest scoped to ticket/requester. Index `(ticketId, createdAt DESC, id DESC)`, due claims `(availableAt,id)`, expired claims `(leaseUntil,id)` with state predicates. |
| AutomationStepAttempt | Run FK; immutable attempt ID, step ID, attempt number, lease correlation, dispatch/start/end times, status, typed error and evidence envelope. Unique `(runId,stepId,attemptNo)`; positive bounded attempt number. State updates require active lease or expiry recovery; terminal attempts become read-only. |
| AutomationExecutionReceipt | Run FK; stable step ID, execution key, dispatch attempt FK, optional unique approval FK for future writes, intent timestamp, verified result/reference and reconciliation status. Unique `(runId,stepId)` and unique execution key. Use composite FKs to ensure same-run/same-step links. Stage 2 records read evidence on attempts and uses no privileged receipt path. |
| AutomationPolicyDecision | Run FK, optional attempt and approval FKs; phase, subject, target, scope, action, policy version, decision/reason, binding digest and timestamp. Append-only. Index `(runId,createdAt,id)` and link to the relevant attempt/audit record. Rejected requests without a run use restricted AuditLog. |

Use constrained state enums, checks for valid lease pairs and for leases only in RUNNING, nonnegative versions, positive retry limits and temporal ordering. Ensure same-tenant ownership and record relationships with composite scoped keys where feasible; recheck business scope transactionally. Add a monotonic ticket revision for automation guards if a reliable existing version is unavailable. Every writer affecting disposition or scope, including SLA, must participate. Index audit/ticket correlation by run/attempt identifier. Keep existing ticket status, Approval and Notification as their own authorities. Store only bounded structured fields and sanitized codes. Runtime DB permissions restrict history mutation/deletion, and protected retention and audit export require review before production.

## Worker durability

Claim a due row with `FOR UPDATE SKIP LOCKED`, update state, increment attempt and issue a new opaque lease token in the same transaction. Use DB wall clock after acquiring locks to validate lease on completion. First runbook uses a 2 s adapter timeout, 10 s lease, two total attempts, 1 s retry delay and 30 s overall deadline. A follow-up after a verified fault uses the same two-attempt budget and stores a distinct recovery-observation reason. Reject a claim without enough time left for execution and commit. Recover expired read claims as abandoned and requeue within limits; expired final attempts fail and hand off. A periodic bounded sweep persists terminal state for unclaimable expired work. Stale tokens cannot commit results, emit notifications or update tickets. Serializability retries repeat only DB work and a read may safely be repeated under the read retry budget.

Write dispatch, if ever approved, reserves its receipt before the side effect. Crash after intent and before recorded outcome moves the run to NEEDS_RECONCILIATION. Treat the effect as uncertain even if the call may never have started. The adapter's verified execution reference or readback controls reconciliation. A missing or inconclusive reference leaves the run held; no exactly-once external effect is assumed. Reconciliation decisions are audited and cannot silently reset the approval or receipt.

Ticket transition, evidence, audit and notification intent commit atomically on finalization where the current lease and ticket guard permit it. Add migration and restore checks on disposable data. Rollback starts by disabling admission, stopping safe claims and retaining evidence and unresolved receipts. JSON retains existing workflows; all durable automation for the first runbook requires PostgreSQL, as does any future privileged automation.
