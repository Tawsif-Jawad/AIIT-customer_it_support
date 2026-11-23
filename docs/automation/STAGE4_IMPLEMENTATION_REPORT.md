# Stage 4 implementation report

Stage 4 adds an approval-controlled self-unlock for fictional accounts in an explicitly enabled, isolated local harness. The starting branch was development at `194f537f0571d2291235b4076fa237d6e1e24f59`. The local upstream ref was `ebc0ca1de7405cc3cc6ee8374ba804105750711e`. The tracked tree was clean. All 28 network, Outlook and printer baseline tests passed before editing.

## Implementation

The legacy approval handler marks the human decision consumed through decidedAt and consumedAt. Stage 4 preserves those fields and introduces a distinct AutomationExecutionAuthorization with unique run, approval and execution key, and a guarded claimed time, attempt and token. The row stores the final verified or unresolved receipt. An additive migration adds the row and AWAITING_APPROVAL run state.

Ticket, approval and exact binding are created together. Before approval the run is invisible to the claim query. A human decision and queue admission commit together through the existing endpoint. The fixture provides an explicit same-SBU reviewer grant, revalidated against active PostgreSQL IT identities and the requester association. The existing worker performs the single approved fixture operation. The fixture module has no network or directory transport. Complete and uncertain outcomes update history and the authorized portal.

A scheduling claim can be replaced before committing an execution entitlement. A committed entitlement is never reapplied, including after an uncertain write. The read-only reconciliation sweep requires matching operation journal and independent readback evidence to verify success. The requester and the explicitly scoped reviewer can see progress. Existing IT ownership, SLA and CTO transitions remain in force. Legacy approvals and the three read-only runbooks retain their established flow.

See the [runbook](AD_UNLOCK_RUNBOOK.md), [recovery contract](PRIVILEGED_EXECUTION_RECOVERY.md), [security review](STAGE4_SECURITY_REVIEW.md), [test evidence](STAGE4_TEST_EVIDENCE.md) and [remaining gaps](STAGE4_REMAINING_GAPS.md).
