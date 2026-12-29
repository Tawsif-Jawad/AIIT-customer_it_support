# Operator reconciliation

The ticket detail panel lets scoped IT administrators inspect the original ticket, requester, exact approval, execution claim status, expected revision, recorded attempts, current versus original fixture epoch, safe readback and factual receipt. A missing or mismatched authority produces a reason code rather than inferred success.

The existing authenticated API exposes GET and POST at `/api/automation-runs/:id/reconciliation`. POST accepts `decision`, `reason` and `expectedVersion`. It requires an independent active IT reviewer with the same-SBU fixture grant, a fresh OIDC application session created after the case finished its automatic check and within the past five minutes, and a 15–1000 character rationale. The synthetic issuer prompts for its fictional credentials on sign-in. The original approver and requester cannot dispose of the case.

A verified successful result can be acknowledged. A manual case can be closed as unresolved or referred for investigation. These are operational decisions only. The disposition does not close or change the underlying ticket state, modify the receipt or run outcome, or produce another unlock. A ticket event records the operational decision, and an audit entry and disposition store the rationale and reviewer.

PostgreSQL locks the run during disposition, and one immutable disposition row per run prevents contradictory results. Receipts and committed claim identity are immutable. Stale or competing submissions return a conflict. There is no manual write or override path.
