# 12 — Required Modifications Before Further Development (Day 5 Cutover Plan)

**Audit Date:** November 10, 2026  
**Audited Code Revision:** `codex/day4-enterprise-auth-security` (`5d42b59`)  

---

## 1. Mandatory Pre-Cutover Modifications (Must Complete Before Switching Runtime to PostgreSQL)

Do **not** switch `apps/api/src/app.ts` to use `PostgresRepository` as the default store until the following 4 `P1` modifications (`MOD-01` through `MOD-04`) are implemented and verified:

### `MOD-01` (Fixes `DEF-002`) — Bring `PostgresRepository.createTicket` and `transition` to Full Parity with `app.ts`
- **Target File:** [`apps/api/src/postgres-repository.ts`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/postgres-repository.ts#L181-L219)
- **Exact Changes Required:**
  1. Inject `AIOrchestrationProvider` (`DeterministicMockAIProvider`) into `PostgresRepository`.
  2. In `createTicket(actorId, data, ipAddress?)`:
     - Store `valid.description` (unredacted) on `Ticket.description` while passing `redactSensitiveData()` to the AI prompt and audit details.
     - Fetch approved `KnowledgeArticle` rows (`isApproved: true`), invoke `aiProvider.classifyAndRecommend()`, and compute `finalSeverity = maxSeverity(requestedSeverity, aiResult.recommendedSeverity)`.
     - Create the `AIActionLog` row inside the same `Serializable` transaction.
     - Route the ticket through `TRIAGED` $\rightarrow$ `AI_HANDLING` $\rightarrow$ `RESOLVED_PENDING_CONFIRMATION` (when `finalPolicyDecision === "ALLOWED_LOW_RISK"` and `category.aiEligible && !category.requiresApprovalRole && finalSeverity !== "HIGH" && finalSeverity !== "CRITICAL"`) or `ASSIGNED_TO_IT` (assigning the first active `IT_ADMIN`), recording the matching `TicketEvent` rows (`TICKET_TRIAGED`, `AI_HANDLING_STARTED`, `AI_PROPOSED_RESOLUTION` or `AI_ESCALATED_TO_HUMAN_IT`).
     - When `category.requiresApprovalRole` is non-null, create the `PENDING` `Approval` row in the same transaction.
  3. In `transition(actorId, ticketId, version, status, notes, ipAddress?)`:
     - When reopening from `RESOLVED_PENDING_CONFIRMATION`, look up the first active `IT_ADMIN` and set `assigneeId: itAdmin?.id ?? null` and record `REOPENED_TICKET_ASSIGNED_TO_IT`.
  4. Pass `ipAddress` into `this.audit(...)` across all repository mutations.

### `MOD-02` (Fixes `DEF-003`) — Route PostgreSQL CTO Escalation Notifications to the Active CTO User
- **Target File:** [`apps/api/src/postgres-repository.ts:156-175, 377`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/postgres-repository.ts#L156-L175)
- **Exact Changes Required:**
  - When `status === "ESCALATED_TO_CTO"` in `PostgresRepository.transition`, query `tx.user.findFirst({ where: { isActive: true, role: { name: "CTO" } } })`.
  - Create a `Notification` and `NotificationJob` with `recipientId: ctoUser.id`, `recipientEmail: ctoUser.email`, `channel: "EMAIL_AND_IN_APP"`, and `subject: "[CTO ESCALATION] " + updated.ticketNumber + " requires executive review"`.

### `MOD-03` (Fixes `DEF-001`) — Complete `PostgresRepository` Read/Query Methods, `PostgresAuthenticationRepository`, and Runtime Wiring
- **Target Files:**
  - [`apps/api/src/postgres-repository.ts`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/postgres-repository.ts)
  - [`apps/api/src/enterprise-auth.ts`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/enterprise-auth.ts)
  - [`apps/api/src/app.ts`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/app.ts)
  - [`apps/worker/src/main.ts`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/worker/src/main.ts)
- **Exact Changes Required:**
  1. Add `listTickets`, `getCatalogAndSbus`, `listKnowledgeArticles`, `listApprovals`, `listAssets`, `listNotifications`, `getAnalyticsSummary`, and `listAuditLogs` to `PostgresRepository`, enforcing `canAccessTicket` and SBU/ownership filters in SQL `WHERE` clauses.
  2. Implement `PostgresAuthenticationRepository` satisfying `AuthenticationRepository` (`completeOidcLogin`, `authenticateSession`, `revokeSession`) using Prisma transactions on `User`, `AuthSession`, and `AuditLog`.
  3. Add controlled `STORAGE_MODE=json|postgres` selection in `apps/api/src/app.ts` (defaulting to `json` until migration cutover rehearsal is signed off) and wire `apps/worker/src/main.ts` to run `PostgresOutbox` when `STORAGE_MODE=postgres`.

### `MOD-04` (Fixes `DEF-004` & `DEF-005`) — Additive Prisma Migration for Composite OIDC Uniqueness & `RESTRICT` History FKs
- **Target Files:**
  - [`apps/api/prisma/schema.prisma`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/prisma/schema.prisma)
  - [`scripts/json-import.ts:11-12`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/scripts/json-import.ts#L11-L12)
- **Exact Changes Required:**
  1. Create an additive migration `20261112000000_oidc_composite_unique_and_fk_restrict` that:
     - Drops `User_oidcSubject_key` and creates `CREATE UNIQUE INDEX "User_oidcIssuer_oidcSubject_key" ON "User"("oidcIssuer", "oidcSubject")`.
     - Replaces `ON DELETE CASCADE` / `ON DELETE SET NULL` on `TicketEvent`, `Approval`, `AIActionLog`, `TicketComment`, and `AuditLog` with `ON DELETE RESTRICT`, and adds the `APPEND_ONLY_HISTORY` trigger to `TicketComment`.
  2. Update `scripts/json-import.ts:11-12` to validate composite `(u.oidcIssuer ?? "") + ":" + u.oidcSubject` uniqueness (matching `store.ts:153-154`).

---

## 2. High-Value Security, Validation & Operational Hardening Modifications (`P2` / `P3`)

| Mod ID | Fixes Defect | Target Files | Exact Modification |
|---|---|---|---|
| **`MOD-05`** | `DEF-006` | `packages/shared/src/index.ts`, `apps/api/src/app.ts`, `apps/web/src/server.ts`, `apps/web/public/portal.js` | Render dynamic `category.formSchema` inputs inside `#create-ticket-form` when `#tc-category` changes, and validate `customFormPayload` against `category.formSchema` in `POST /api/tickets` (allowing AI Assistant requests to supply default/inferred schema fields or mark `source: "assistant"`). |
| **`MOD-06`** | `DEF-007` | `apps/api/src/app.ts:81-96, 284`, `apps/web/src/server.ts:36-78` | Pass `X-Forwarded-For` from `apps/web` proxy and honor it in `app.ts` only when `req.socket.remoteAddress` is loopback (`127.0.0.1`/`::1`), key authenticated rate limits by `sessionDigest` + IP, and prune expired entries from `rateLimitMap`. |
| **`MOD-07`** | `DEF-008` | `apps/api/src/enterprise-auth.ts:210-226`, `apps/api/src/app.ts:417-435` | Rate-limit `GET /api/auth/oidc/login` (e.g., 20 req/min per IP) and evict the oldest expired/uncompleted entry (FIFO) when `this.pending.size >= 1024` so unauthenticated callers cannot trigger a global 5-minute login DoS. |
| **`MOD-08`** | `DEF-009` | Localhost ports `3000` & `4000` | With owner authorization, stop stale PIDs `31630` and `31631` and restart `npm run start:api` and `npm run start:web` from `5d42b59`. |
| **`MOD-09`** | `DEF-010`, `DEF-012`, `DEF-013` | `apps/web/src/server.ts`, `infra/keycloak/upstra-enterprise-realm.json`, `packages/connectors/src/index.ts` | Move remaining inline `<script>` from `server.ts` into `portal.js` and add `Content-Security-Policy` header; align `upstra-enterprise-realm.json` with PKCE `S256` and `directAccessGrantsEnabled: false`; add `simulated: true` to mock diagnostic tool outputs. |
