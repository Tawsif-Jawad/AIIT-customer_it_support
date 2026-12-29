# 03. All 13 Defects Status Matrix

**Audit Date:** November 11, 2026  
**Auditor:** Antigravity Independent Audit Team  
**Scope:** Re-evaluation of defects DEF-001 through DEF-013 identified in the Three-Day Review.

---

## 1. Remediation Status Summary

- **Total Defects Audited:** 13
- **Fixed:** 0
- **Partially Fixed:** 0
- **Unresolved / Open:** 9 (`DEF-001`, `DEF-002`, `DEF-003`, `DEF-006`, `DEF-007`, `DEF-008`, `DEF-009`, `DEF-012`, `DEF-013`)
- **Pending Owner Decision / Deferred:** 4 (`DEF-004`, `DEF-005`, `DEF-010`, `DEF-011`)
- **Day 5 Cutover Blockers:** 3 Critical Blockers (`DEF-001`, `DEF-002`, `DEF-003`) + 1 Architecture Decision (`DEF-004`)

---

## 2. Comprehensive 13-Defect Matrix

| Defect ID | Original Severity | Current Status | Code Changed? | Files Involved | Tests Added / Modified? | Reproduced Now? | Evidence & Reproduction Detail | Remaining Risk | Day 5 Blocker? | Recommendation |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **DEF-001** | High | **Unresolved** (Planned Day 5 Work) | No | `src/server.ts`, `src/db/postgres-repository.ts`, `src/db/repository.ts` | None | Yes | `server.ts` imports `JsonRepository`; zero routes use `PostgresRepository`. 8 query methods missing from interface. | Day 5 cutover to PostgreSQL will crash or fail at runtime because read/list/auth operations are unbacked. | **YES (For cutover)** | Complete missing repository methods (`listTickets`, `getDashboardMetrics`, `findUserByUsername`, etc.) and establish unit/integration tests before toggling cutover. |
| **DEF-002** | High | **Unresolved** | No | `src/db/postgres-repository.ts#L457-L557` | None | Yes | Synthetic test probe generated ticket: `status` created as `OPEN` instead of `PENDING_APPROVAL`; zero `AIActionLog` or `Approval` rows created; `description` overwritten in-place with redaction; `ipAddress` null. | Bypasses automated AI triage, executive approval barriers for high-risk requests, and corrupts audit trails upon PostgreSQL ticket creation. | **YES (Critical)** | Align `PostgresRepository.createTicket` with `JsonRepository` workflow: run triage, enforce severity floors, create approval records, and write unredacted operational descriptions. |
| **DEF-003** | High | **Unresolved** | No | `src/db/postgres-repository.ts#L618-L640` | None | Yes | Synthetic test probe transitioned ticket to `ESCALATED_TO_CTO`: generated `OutboxNotification` routed to `requesterId` with `channel: IN_APP_ONLY` and recipient `requester@enterprise.local`. Zero CTO notifications generated. | CTO is never notified when high-severity tickets require executive intervention, causing catastrophic SLA breach and stalled emergency incidents. | **YES (Critical)** | Look up active CTO user (`role = CTO`), set recipient to CTO, dispatch via `EMAIL_AND_IN_APP`, and log dedicated escalation audit record. |
| **DEF-004** | Medium | **Pending Owner Decision** | No | `prisma/schema.prisma#L33`, `src/db/postgres-repository.ts` | None | Yes | Schema enforces global uniqueness `@unique` on `oidcSubject`. Synthetic probe verified collision error when identical `sub` exists across distinct issuers. | Cross-issuer account collision or denial-of-service if multi-IdP architecture is deployed. | **Conditional** (Only if multi-issuer required) | If multi-tenant/multi-issuer is required, change to `@@unique([oidcIssuer, oidcSubject])`. If strictly single-issuer Keycloak, formalize ADR and add validation. |
| **DEF-005** | Medium | **Pending Owner Decision** | No | `prisma/schema.prisma`, `prisma/migrations/...` | None | Yes | Foreign key cascades (`onDelete: Cascade`) defined across relational models; trigger enforces append-only on `audit_logs` but allows parent cascade deletions if parent user deleted. | Deleting a user in test or admin tool cascades to related tickets/actions unless soft-delete or `SetNull` is enforced. | **No** (Design hardening) | Adopt soft-deletion or `onDelete: Restrict` on critical enterprise tables (`Ticket`, `AuditLog`, `OutboxNotification`). |
| **DEF-006** | Medium | **Unresolved** | No | `src/components/TicketSubmission.tsx` | None | Yes | Source inspection and synthetic schema probe confirm component renders hardcoded fields (`title`, `description`, `category`) and ignores dynamic `formSchema` from selected category. | Custom service catalog dynamic fields are not collected or validated, resulting in incomplete ticket submissions. | **No** (UI refinement) | Implement dynamic form builder in `TicketSubmission.tsx` that interprets JSON Schema properties from `category.formSchema`. |
| **DEF-007** | Medium | **Unresolved** | No | `src/auth/rate-limiter.ts#L48-L76` | None | Yes | Rate limiter keys on `req.ip` or socket address. When deployed behind reverse proxy without `trust proxy`, all clients share single IP bucket. | Potential global DoS for all users or trivial bypass of auth rate limits using spoofed proxy headers. | **No** (Infrastructure/Security) | Configure `trust proxy` in Express and sanitize client IP extraction using trusted upstream proxy headers. |
| **DEF-008** | Low | **Unresolved** | No | `src/auth/oidc-client.ts#L34-L52` | None | Yes | In-memory `pendingStates` map has no max-size cap or automated LRU eviction; stale states expire only upon passive lookup. | Memory leak or state-table exhaustion under sustained malicious unauthenticated OIDC authorization requests. | **No** (Hardening) | Add an eviction policy / capped size (e.g., max 10,000 entries) or periodic cleanup interval to `pendingStates` map. |
| **DEF-009** | Low | **Unresolved** | No | `src/server.ts`, `docs/...` | None | Yes | Ports 3000/4000 are configured across disparate documentation; port clash or confusion occurs during concurrent developer runs. | Developer friction and confusing port allocation during local evaluation. | **No** (Operational) | Standardize documentation on single primary port (`3000` default) and clarify split-mode frontend/backend proxy ports. |
| **DEF-010** | Low | **Pending Owner Decision** | No | `src/server.ts#L295-L315` | None | Yes | Inline `<script>` injected into served HTML for initial state bootstrapping; requires `'unsafe-inline'` or dynamic nonce in CSP. | Minor CSP weakness if nonce is not strictly generated per request. | **No** (Hardening) | Implement per-request cryptographic nonce generation in helmet/CSP and inject nonce into inline script tag. |
| **DEF-011** | Low | **Pending Owner Decision** | No | `src/db/postgres-repository.ts` | None | Yes | Repository maps JSON `metadata` field as untyped `Prisma.JsonValue` without runtime Zod schema parsing. | Potential runtime type drift if malformed JSON metadata is persisted. | **No** (Data hygiene) | Introduce Zod validation schemas when deserializing JSON metadata in repository queries. |
| **DEF-012** | Low | **Unresolved** | No | `src/ai/mock-ai-engine.ts` | None | Yes | AI engine uses mock rule-based classifier; real LLM or enterprise model integration is not implemented. | Production environment lacks real cognitive autonomous resolution. | **No** (Planned Feature) | Replace mock engine with production AI provider adapter during scheduled AI milestone. |
| **DEF-013** | Low | **Unresolved** | No | `src/integrations/ad-sync.ts` | None | Yes | AD sync uses local mock fixtures and does not establish real LDAPS connectivity. | Enterprise Active Directory users are not synchronized live with on-premises domain controller. | **No** (Planned Feature) | Implement real LDAPS client connection with enterprise CA certificates during scheduled directory milestone. |

---

## 3. Defect Classification Summary

```mermaid
pie title Defect Status Breakdown
    "Unresolved / Open" : 9
    "Pending Owner Decision / Deferred" : 4
    "Fixed" : 0
```

- **Defects Fixed:** 0 / 13 (0%)
- **Defects Partially Fixed:** 0 / 13 (0%)
- **Pre-Day 5 Remediation Completion:** 0%
