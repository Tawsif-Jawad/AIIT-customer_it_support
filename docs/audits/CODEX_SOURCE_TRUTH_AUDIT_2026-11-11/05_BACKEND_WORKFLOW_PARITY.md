# Backend workflow parity

## Actual route coverage

The API dispatches directly against JSON state. This matrix evaluates the PostgreSQL methods available for wiring, including differences in response shape and policy. PostgreSQL owns no live routes.

| Actual route(s) | JSON dispatch at audited SHA | PostgreSQL coverage |
|---|---|---|
| GET /api/health, /api/openapi.json | app.ts:328–397 | Native public endpoints. DB-aware readiness and deployed capability evidence needed. |
| GET /api/auth/config | app.ts:399–401 | Config endpoint is native. Its auth readiness depends on JSON wiring. |
| GET /api/auth/oidc/login, /api/auth/oidc/callback | app.ts:402–424 | Protocol adapter exists. PostgreSQL identity lookup/session rotation/audit transaction adapter missing. Pending browser flow stays process-local. |
| GET /api/auth/identities, POST /api/auth/login | app.ts:425–492 | Dev-only identity listing and token establishment. No PostgreSQL adapter. Preserve dev isolation. |
| POST /api/auth/logout, GET /api/auth/me | app.ts:493–529 | No PostgreSQL session lookup/revoke/rebind implementation. Schema/import support only. |
| GET /api/catalog, /api/kb | app.ts:533–560 | Tables/import exist. Catalog reads and approved KB search missing. |
| GET /api/tickets | app.ts:561–611 | Filtered and paginated scoped list missing. |
| POST /api/tickets | app.ts:613–847 | createTicket at repository lines 181–219. Partial workflow and response. |
| GET /api/tickets/:id | app.ts:849–899 | getTicket at repository lines 176–180 fetches authorized base ticket by ID. Missing number lookup, projection, events, filtered comments, approval and AI collections. |
| POST /api/tickets/:id/transition and /escalate-cto | app.ts:902–1020 | transition at lines 262–380. Shared graph and version CAS, but escalation intent misrouted. Generic transitions and reopen need response/event/assignee/audit parity. |
| POST /api/tickets/:id/comments | app.ts:1023–1054 | addComment at lines 220–261. JSON coerces unauthorized internal flag to false, PostgreSQL rejects it. Check public comment response and history contract. |
| GET /api/approvals | app.ts:1061–1077 | List and ticket enrichment missing. |
| POST /api/approvals/:id/decide | app.ts:1079–1148 | decideApproval at lines 381–446, atomic/versioned with rationale and role checks. PostgreSQL additionally queues an intent. Compare response and error mapping. |
| GET /api/assets | app.ts:1152–1160 | Scoped listing missing. |
| POST /api/assets/:id/acknowledge | app.ts:1162–1208 | acknowledgeCustody at lines 447 onward. Versioned operation. Confirm repeat handling and response projection. |
| GET /api/notifications | app.ts:1210–1221 | Scoped list and delivery counts missing. PostgreSQL claim/complete/retry exist. |
| GET /api/analytics/summary, /api/audit-logs | app.ts:1223–1257 | Scoped summaries and privileged audit projection missing. |
| GET /api/connectors/ad/lookup | app.ts:1259–1269 | Mock connector survives storage changes. Supply equivalent role gate and audit transaction. |

Source paths are `apps/api/src/app.ts` and `apps/api/src/postgres-repository.ts`. Verify route-specific error translation, ownership/SBU boundaries and optimistic versions before changing the runtime store. A partial database failure must fail closed. Silent JSON fallback would split the authority for writes, sessions and notification jobs.

## Ticket creation behavior

| Policy | JSON API | PostgreSQL |
|---|---|---|
| Input and scope | Shared title/description/severity/object checks, resolves category by ID or slug, derives requester and SBU from authenticated user | Shared validator and category resolution, revalidates active actor in transaction, derives actor scope |
| Form requirements | Empty or arbitrary key-value object accepted | Same missing category-key validation |
| Ticket number and SLA | Category-based prefix, hardcoded year, count-based suffix, SLA from category | Prefix, UTC year, transactional counter seeded against max existing suffix, category SLA |
| Severity | Request or default, then classifier can raise it. High/critical requires human review | Request or default, no classifier floor or policy |
| AI/KB and events | Mock classifier, approved KB context, logged dry run and decision. NEW → TRIAGED → AI_HANDLING → proposed resolution or IT assignment | NEW, one creation event, no AI/KB decision or summary |
| Human workflow | Assigns IT on non-auto resolution, generates PENDING approval where category or decision requires it. Ticket can be ASSIGNED_TO_IT while approval is pending | No assignee, automatic approval or human routing |
| Audit | Actor, peer IP, classification, final severity/status | Actor and SBU with generic creation audit, absent HTTP IP and decision context |
| Privacy | Keeps entered operational description. Model/log path redacts recognized secrets | Redacts operational description in place. Custom payload is stored in both. Retention and canonical redaction require policy review. |
| Notifications and rollback | Requester mock intent, enqueue can degrade, buffered response waits for snapshot commit | Requester IN_APP_ONLY intent plus durable job in same transaction. Outbox insert failure rolls back counters, ticket and history. |

Same privileged fixture gave JSON ASSIGNED_TO_IT/MEDIUM, one AI action, one approval and four events. PostgreSQL gave NEW/LOW, one event, zero AI actions/approvals, one job and null audit IP. Existing native tests separately demonstrate JSON HIGH/CRITICAL policy. The fixture demonstrates a parity difference without implying every privileged request must be CRITICAL. [Independent results](evidence/independent-probes.jsonl)

## Escalation

Both JSON routes share a reason validator and transition policy, elevate severity to CRITICAL and record event/audit entries. PostgreSQL validates and redacts the reason, performs versioned mutation and writes event/audit/intent atomically. Concurrent escalation and injected intent-write failures are covered by the DB suite. JSON serializes mutations and buffers success. The JSON recipient is the first CTO, even if disabled, with an EMAIL_AND_IN_APP mock intent. With no CTO row JSON skips the intent. PostgreSQL always resolves the requester and enqueues IN_APP_ONLY. The paired probe recorded a QUEUED job and zero CTO intents in PostgreSQL. These observations concern intent creation. [Independent results](evidence/independent-probes.jsonl)
