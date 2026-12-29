# Automation contracts

Stage 5 adds a fictional mailbox registry entry using the existing privileged APIs and a fixed synthetic target. See [mailbox provisioning](MAILBOX_PROVISION_RUNBOOK.md).

Stage 4 adds the synthetic account unlock registry entry. It accepts no caller-supplied target and uses the existing scoped API for review and progress. See the [unlock runbook](AD_UNLOCK_RUNBOOK.md).

> Stage 1 design baseline. See the [Stage 2 implementation report](STAGE2_IMPLEMENTATION_REPORT.md) for the implemented scope and refinements.

Stage 3 resolves both pinned definitions by ID and version and selects by the exact category/tool pair. Outlook evidence contains reviewed guidance and source provenance. The scoped API surface and per-ticket admission contract are unchanged. See the [Outlook runbook](OUTLOOK_GUIDANCE_RUNBOOK.md).

Stage 3B adds a third pinned registry entry and a printer evidence envelope. Scope and idempotency use the existing API; the server alone assigns the printer. See the [printer runbook](PRINTER_DIAGNOSTIC_RUNBOOK.md).

## Proposed internal contracts

A registry entry has immutable ID/version, environment, risk, allowed category/severity/initiator, step ID and tool ID, strict input and evidence schema, evidence freshness window, deadlines, retry policy and outcome-to-guidance table. Any behavioral change gets a new version. Workers resolve the pinned version and deny if it is missing or revoked. Stage 2 has a single code-registered network entry, with no user-authored runbooks.

`admit(tx, { ticketId, principal, trigger, requestKey })` returns a new run, existing run, or policy denial. The server derives the version, target and scope. `evaluate({ principal, ticket, run, target, phase })` returns a versioned allow/deny code. `readConnectivity({ fixtureEpoch, sbuId, segmentId }, signal)` returns the evidence envelope defined in the runbook. `finish({ runId, leaseToken, attemptNo, outcome })` atomically records the attempt, evidence and eligible ticket effects or rejects a stale lease. App-level schemas reject unknown keys, coercion, out-of-range values and unrecognized enum members. TypeScript types alone do not validate untrusted data.

## Proposed HTTP surface

| Route | Contract |
| --- | --- |
| POST `/api/tickets/:id/automation-runs` | Feature-gated owner request for an eligible network ticket still in AI handling. Empty JSON object, `Idempotency-Key` header with 1–128 visible ASCII characters. 202 with run ID and status on creation, 200 with same run for a valid replay. 409 for conflicting active run/request, stale ticket or unavailable runbook version; 503 when execution is disabled or unavailable. |
| GET `/api/tickets/:id/automation-runs` | Ticket ACL first, newest first, stable `createdAt,id` cursor, default 20 and maximum 50. |
| GET `/api/automation-runs/:id` | Resolve parent ticket and enforce its ACL before projecting the run. Return status, outcome, timestamps, guidance and authorized evidence summary. |
| POST `/api/automation-runs/:id/cancel` | Run owner or currently authorized support operator; first runbook only. Queued or retry-waiting work cancels atomically and hands off; running work returns 409. Repeat cancellation returns the existing cancelled state. |

Use existing auth/session, origin and admission guards. Return 401 for unauthenticated, 404 for invisible/missing resources, 403 for visible but forbidden actions and 400 for malformed request. An authenticated reader may see only what the parent ticket permits. Preserve global staff ticket visibility where existing policy grants it. It confers no additional execution rights. Worker secrets, raw payloads and lease tokens are excluded from all responses. The ticket transition API remains the feedback entry point. Catalog and metrics APIs can wait until needed.

Intake and manual admission share one incident generation and one active run slot. A completed incident generation cannot be manually rerun. A valid request-key replay returns the same run including terminal status. Different keys for the same generation cannot cause another dispatch. Transport keys are scoped to ticket and principal and hashed before storage. Public POST never supplies a host, target, tool name or policy override.
