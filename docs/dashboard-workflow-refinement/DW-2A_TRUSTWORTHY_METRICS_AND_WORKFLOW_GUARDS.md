# DW-2A: Trustworthy metrics and workflow guards

**Base:** `development` at `187ee3d` (the verified commit pushed from the owner's laptop).
**Branch:** `claude/project-thread-qcakyy`.
**Status:** implemented and tested on synthetic fixtures only. Terminal Integration and SOCC 3.0 stay on hold. No live Gemini calls were made.

DW-1 confirmed these defects with probes P-01 … P-12. DW-2A fixes them in the backend first, keeps the JSON and PostgreSQL stores in parity, and makes only the portal changes the new rules need.

## What changed

| DW-1 | Fix | Where |
|---|---|---|
| D-03, D-24, D-25 (P-07, P-08) | A shared `metrics.ts` defines one **exact status partition**: open + awaiting confirmation + closed = total. Resolution outcomes are counted **only over CLOSED tickets**, in five categories: autonomous, AI-guided, AI-assisted human, human (split into IT and CTO), and unattributed legacy. `/api/analytics/summary` and `/api/reports/summary` both return `partition` and `outcomes`. The IT report now has the same organisation-wide scope as the IT queue (`scope: "ORGANISATION"`), so the IT and CTO reports match. `openTickets` no longer includes tickets awaiting confirmation. | `apps/api/src/metrics.ts`, `app.ts`, `postgres-store.ts` |
| D-01 (P-01) | Only the requester can move a ticket to CLOSED. The rule is in the shared state machine, so the HTTP API and the PostgreSQL repository both enforce it. Staff now see "Waiting for the requester to confirm the solution" instead of the confirm button. | `packages/shared/src/index.ts`, `portal.js` |
| D-05 (P-10) | Only the employee who holds an asset can acknowledge it. IT and CTO get 403, and the blocked attempt is audited. | `app.ts`, `postgres-repository.ts` |
| D-04, D-06, D-07 (P-09 … P-11) | The asset lifecycle uses a state machine (`validateAssetTransition`). RETIRED is terminal. A DAMAGED or NEEDS_REPAIR return goes to MAINTENANCE. A new `restore` action returns maintained equipment to stock. Acknowledging a takeover ends custody (assignee cleared, status AVAILABLE or MAINTENANCE), and a retried acknowledgement is idempotent. Assigning and reassigning both apply the one-active-asset rule. | `functional-extension.ts`, `app.ts`, `portal.js` |
| D-09 (P-06) | Public comments notify the other party: the requester, or the assignee. If the ticket is escalated and unassigned, a requester's comment notifies the CTO. Internal notes notify only the staff assignee. Every comment writes an audit record (`TICKET_COMMENT_ADDED` or `TICKET_INTERNAL_NOTE_ADDED`). Comment text is never copied into emails or audit details. | `app.ts` |
| D-08 (P-05) | Every role, including IT and the CTO, sees only notifications addressed to them, in both stores. | `app.ts`, `postgres-store.ts` |
| D-11 (P-03) | `POST /api/tickets` accepts an optional `Idempotency-Key` header (8 to 128 visible ASCII characters). The same key with the same request returns the original ticket (200, `idempotentReplay: true`). The same key with a different request returns 409 `IDEMPOTENCY_KEY_REUSED`. Keys are scoped per requester and protected by a unique index. The portal sends a key derived from the request body for each page session, so a double submit or a resend after a lost response creates no duplicate. | `app.ts`, `server.ts`, migration |
| D-18 (P-04) | Customers can request only customer services (`outlook-configuration`, `internet-connectivity`). The catalog hides internal services from them, and the API returns 403 `CATEGORY_NOT_AVAILABLE`, with an audit record. | `packages/shared/src/index.ts`, `app.ts` |
| D-02 (P-12) | A new `Ticket.firstRespondedAt` records the first IT or CTO response: a public comment, a status change or an escalation. A response breach now means the due time passed with no staff response, or the first response came late. A ticket answered on time and then left IN_PROGRESS is no longer counted as a breach. `/api/sla/review` uses the same rule. | migration, `metrics.ts`, `app.ts` |

### Migration

`20261129000000_dw2a_first_response_idempotency` adds `firstRespondedAt`, `idempotencyKey` and `idempotencyHash` to `Ticket`, plus a unique index on `(requesterId, idempotencyKey)`. It backfills `firstRespondedAt` from existing history using the same rule as the API. The JSON importer and the JSON store derive the same value for older snapshots.

### Outcome definitions

Outcomes come from the event that proposed the resolution the requester confirmed. That is the last move to RESOLVED_PENDING_CONFIRMATION before the requester's closure.

- **Autonomous:** automation verified a fix (`RECOVERED`, `PRINTER_RECOVERED`).
- **AI-guided:** an AI proposal or automation guidance, confirmed by the requester.
- **AI-assisted human:** IT or the CTO resolved the ticket after an earlier AI or automation attempt.
- **Human:** IT or the CTO resolved the ticket with no earlier AI or automation attempt.
- **Unattributed legacy:** there is no requester-confirmed resolution in the history.

## Tests

- `tests/dw2a-workflow-guards.test.ts`:
  - Unit rules.
  - A full JSON journey.
  - The same journey against disposable PostgreSQL, asserted to produce an identical record. This includes a check of the migration backfill.
- Existing tests that asserted the old behaviour were updated to assert the corrected behaviour:
  - The IT report no longer has to be smaller than the CTO report.
  - The staff feed is own-only.
  - IT can no longer acknowledge custody.
- Test helpers that sent one constant `Idempotency-Key` with every request now send a unique key per request.

## Not in DW-2A

These DW-1 items are still open:

- D-10: home buckets are still counted from the current ticket page.
- D-12 and D-13: CTO escalation reason and decision UI.
- D-14: every resolution breach goes to the CTO.
- D-15: no link between tickets and assets.
- D-16 and D-17: approval decisions do not advance tickets, and expired approvals are never swept.
- D-19 to D-22.
- D-07b: one active asset per employee.
- D-26 to D-29.
- UX items U-01 to U-13.
