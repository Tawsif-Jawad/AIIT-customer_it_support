# 05 — Backend API, Business Logic & Service Adapters Review

**Audit Date:** November 10, 2026  
**Audited Code Revision:** `codex/day4-enterprise-auth-security` (`5d42b59`)  

---

## 1. Complete HTTP API Endpoint Inventory & Audit Status

All routes in [`apps/api/src/app.ts`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/app.ts) were inspected line-by-line from request parsing through authentication, RBAC/SBU checks, business logic, persistence, notification queuing, and HTTP response formatting.

| Method & Route | Auth / Role Guard | Handler Location (`app.ts`) | Persistence Backing | Status & Audit Findings |
|---|---|---|---|---|
| `GET /api/health` | Public | `L175-213` | Read-only (no disk write, `AU03`) | `WORKING` — Truthfully reports `MOCK MODE` and component states. Does not yet probe live PostgreSQL or Keycloak JWKS (`F13`). |
| `GET /api/openapi.json` | Public | `L155-174` | Static in-memory | `PARTIAL` — Minimal summary specification (lists 8 routes; omits `/api/auth/config`, `/api/auth/oidc/*`, `/api/notifications`, `/api/analytics/summary`). |
| `GET /api/auth/config` | Public | `L305-322` | Static config | `WORKING` — Returns `{ mode, developmentLoginAllowed, enterpriseLoginAllowed }`. |
| `GET /api/auth/dev-users` | Public (Dev mode only) | `L324-339` | `store.readState()` | `WORKING` — Returns `403` unless `NODE_ENV=development\|test` and `AUTH_MODE=dev_oidc`. |
| `POST /api/auth/login` | Public (Dev mode only) | `L341-415` | `store.transact()` | `WORKING` — Rejects non-dev mode (`403`), inactive users (`403`), and `SYSTEM_SERVICE` (`403`). Stores SHA-256 session digest in `authSessions` and sets `HttpOnly; SameSite=Strict` cookie. |
| `GET /api/auth/oidc/login` | Public (`oidc` mode only) | `L417-435` | In-memory `pending` map | `PARTIAL` — Generates PKCE (`S256`), `state`, `nonce`, and `itsupport_oidc` cookie (`HttpOnly; SameSite=Lax; Path=/api/auth/oidc/callback`). **Vulnerable to 1,024-slot unauthenticated capacity exhaustion (`DEF-008`).** |
| `GET /api/auth/oidc/callback` | Public (`oidc` mode only) | `L437-450` | `JsonAuthenticationRepository` | `PARTIAL` — Verifies cookie binding, `state`, PKCE code exchange, RS256 JWKS signature, `iss`, `aud`, `nonce`, `exp`, `nbf`, `iat`, maps `(issuer, sub)` to active non-service user, rotates session digest. Only wired to JSON store (`DEF-001`). |
| `POST /api/auth/logout` | Cookie / Origin Guard | `L452-490` | `store.transact()` / `authRepository` | `WORKING` — Revokes server-side session digest, clears cookie, handles malformed cookies safely (`AU10`). |
| `GET /api/auth/me` | Authenticated | `L520-532` | `store.readState()` | `WORKING` — Reloads live user, role permissions, and SBU from storage on every call. |
| `GET /api/catalog` | Authenticated | `L534-548` | `store.readState()` | `WORKING` — Returns `serviceCategories` and `sbus`. Not implemented in `PostgresRepository` (`DEF-001`). |
| `GET /api/kb` | Authenticated | `L550-574` | `store.readState()` | `WORKING` — Filters `isApproved === true`, supports `category` and `q` search. Not implemented in `PostgresRepository` (`DEF-001`). |
| `GET /api/ad/users` | `IT_ADMIN`, `CTO` | `L576-604` | `adAdapter` (Mock) | `SIMULATED` — Enforces role guard and returns mock AD user/group records. |
| `POST /api/tickets` | Authenticated (Non-service) | `L606-815` | `store.transact()` | `PARTIAL` — Enforces caller identity/SBU, runs deterministic AI triage, enforces severity floor (`max(requested, recommended)`), creates `AIActionLog` and `Approval` if required, and queues notifications. **Does not validate `customFormPayload` against `category.formSchema` (`DEF-006`). Not wired to `PostgresRepository`, and `PostgresRepository.createTicket` lacks all triage/approval logic (`DEF-002`).** |
| `GET /api/tickets` | Authenticated | `L816-865` | `store.readState()` | `WORKING` (JSON) — Enforces `canAccessTicket`, filters by `status`, `severity`, `sbuId`, `q`, and paginates (`page`, `pageSize` validated per `AU06`). Missing in `PostgresRepository` (`DEF-001`). |
| `GET /api/tickets/:id` | Authenticated + `canAccessTicket` | `L867-879` | `store.readState()` | `WORKING` — Strips `isInternal` comments for `EMPLOYEE`/`CUSTOMER`, logs `UNAUTHORIZED_TICKET_ACCESS_BLOCKED` on `403`. |
| `POST /api/tickets/:id/comments` | Authenticated + `canAccessTicket` | `L881-923` | `store.transact()` | `WORKING` — Restricts `isInternal: true` to `IT_ADMIN`/`CTO`, redacts body for audit/events, persists `TicketComment` and `COMMENT_ADDED` event. |
| `POST /api/tickets/:id/transition` | Authenticated + State Machine | `L925-990` | `store.transact()` | `WORKING` (JSON) — Routes `ESCALATED_TO_CTO` through `escalateTicketToCto()`, enforces `validateStatusTransition()`, auto-routes `REOPENED` $\rightarrow$ `ASSIGNED_TO_IT`. **In `PostgresRepository.transition`, CTO escalation notifies the requester instead of the CTO (`DEF-003`).** |
| `POST /api/tickets/:id/escalate-cto` | `IT_ADMIN`, `CTO` | `L992-1003` | `store.transact()` | `WORKING` — Delegates to unified `escalateTicketToCto()` (`b3c4412`). |
| `GET /api/approvals` | `IT_ADMIN`, `CTO` | `L1005-1018` | `store.readState()` | `WORKING` (JSON) — Enforces role guard. Missing in `PostgresRepository` (`DEF-001`). |
| `POST /api/approvals/:id/decide` | `IT_ADMIN`, `CTO` | `L1020-1093` | `store.transact()` | `WORKING` — Enforces `PENDING`-only one-time decision, role match (`CTO` required for CTO approvals), non-empty redacted `decisionNotes`, and `Approval` audit attribution. |
| `GET /api/assets` | Authenticated | `L1095-1109` | `store.readState()` | `WORKING` (JSON) — Scopes `EMPLOYEE`/`CUSTOMER` to `assignedUserId === user.id && sbuId === user.sbuId`. Missing in `PostgresRepository` (`DEF-001`). |
| `POST /api/assets/:id/acknowledge` | Authenticated (Assigned User / Admin) | `L1111-1155` | `store.transact()` | `WORKING` — Requires `status === 'ASSIGNED'` (`AU01`), idempotent on already `ACKNOWLEDGED` (`AU02`). |
| `GET /api/notifications` | Authenticated | `L1157-1168` | `store.readState()` | `WORKING` (JSON) — Scopes `EMPLOYEE`/`CUSTOMER` to `recipientId === user.id`. Missing in `PostgresRepository` (`DEF-001`). |
| `GET /api/analytics/summary` | Authenticated | `L1170-1188` | `store.readState()` | `WORKING` (JSON) — Scopes ticket, approval (`F06`), and notification (`AU11`) counts to caller role/ownership. Missing in `PostgresRepository` (`DEF-001`). |
| `GET /api/audit-logs` | `CTO` only | `L1190-1210` | `store.readState()` | `WORKING` (JSON) — Restricted strictly to `CTO`. Missing in `PostgresRepository` (`DEF-001`). |

---

## 2. Detailed Backend Defect Analysis

### 2.1 `DEF-001` (HIGH / P1): Backend API (`app.ts`) Is Hardcoded to `EnterpriseDataStore` (JSON) and `PostgresRepository` Lacks Read/Query Endpoints
- **Exact File & Lines:** [`apps/api/src/app.ts:49-65`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/app.ts#L49-L65) and [`apps/api/src/postgres-repository.ts:36-46`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/postgres-repository.ts#L36-L46).
- **Evidence:** `createApiServer()` unconditionally constructs `new EnterpriseDataStore(customFilePath)` and `new JsonAuthenticationRepository(store)`. Meanwhile, `TicketRepository` (`postgres-repository.ts:36-46`) defines only 6 methods (`createTicket`, `getTicket`, `addComment`, `transition`, `decideApproval`, `acknowledgeCustody`) and has no methods for listing tickets, catalog, KB articles, approvals, assets, notifications, analytics, audit logs, or authentication sessions.

### 2.2 `DEF-002` (HIGH / P1): `PostgresRepository.createTicket` Bypasses AI Triage, Severity Floor, `AIActionLog`, and `Approval` Creation
- **Exact File & Lines:** [`apps/api/src/postgres-repository.ts:181-219`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/postgres-repository.ts#L181-L219) vs. [`apps/api/src/app.ts:606-815`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/app.ts#L606-L815).
- **Reproduced Evidence (`probe-results.json`):**
  - When an employee submits a `cat-ad-account` request with `severity: "LOW"`, `app.ts` runs AI classification, elevates severity to `MEDIUM` (severity floor), creates a `PENDING` `Approval` record (`requiresApprovalRole: "IT_ADMIN"`), records an `AIActionLog`, and transitions the ticket through `TRIAGED` $\rightarrow$ `AI_HANDLING` $\rightarrow$ `ASSIGNED_TO_IT`.
  - When the exact same input is passed to `PostgresRepository.createTicket`, the ticket remains in `status: "NEW"` with `severity: "LOW"`, `0` `AIActionLog` rows, and `0` `Approval` rows. Furthermore, `PostgresRepository.createTicket` overwrites `Ticket.description` with `redactSensitiveData(valid.description)` (`L204`) and leaves `AuditLog.ipAddress` as `null` (`L134-155`).

### 2.3 `DEF-003` (HIGH / P1): `PostgresRepository.transition` Sends CTO Escalation Notifications to the Ticket Requester Instead of the CTO
- **Exact File & Lines:** [`apps/api/src/postgres-repository.ts:156-175, 377`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/postgres-repository.ts#L156-L175) vs. [`apps/api/src/app.ts:261-272`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/app.ts#L261-L272).
- **Reproduced Evidence (`probe-results.json`):**
  - In `PostgresRepository.transition` (`L377`), escalating a ticket to `ESCALATED_TO_CTO` invokes `await this.intent(tx, updated, "Ticket status: " + updated.status)`.
  - `this.intent()` (`L156-175`) hardcodes `recipientId: ticket.requesterId`, `recipientEmail: ticket.requester.email`, and `channel: "IN_APP_ONLY"`. As a result, the CTO (`farhana.ahmed@upstra.local`) receives **no notification** when an incident is escalated to the CTO!

### 2.4 `DEF-006` (MEDIUM / P2): `validateCreateTicketInput` Does Not Validate `customFormPayload` Against `ServiceCategory.formSchema`
- **Exact File & Lines:** [`packages/shared/src/index.ts:391-398`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/packages/shared/src/index.ts#L391-L398) and [`apps/api/src/app.ts:615-626`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/app.ts#L615-L626).
- **Reproduced Evidence (`probe-results.json`):** Submitting `POST /api/tickets` with `serviceCategoryId: "cat-ad-account"` and `customFormPayload: {}` succeeds with `HTTP 201` even though `cat-ad-account` declares `targetAdGroup` (`required: true`) and `businessJustification` (`required: true`).

### 2.5 `DEF-007` (MEDIUM / P2): In-Memory Rate Limiter Collapses All Users Behind Web Proxy into `127.0.0.1` and Never Prunes Expired Keys
- **Exact File & Lines:** [`apps/api/src/app.ts:81-96, 284`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/app.ts#L81-L96).
- **Reproduced Evidence (`probe-results.json`):** Because `apps/web/src/server.ts` proxies all browser `/api/*` requests over loopback to `127.0.0.1:4000`, `req.socket.remoteAddress` in `app.ts:284` is always `127.0.0.1`. Testing 251 requests with 251 distinct `X-Forwarded-For` headers triggered `429 RATE_LIMIT_EXCEEDED` on request #251 for all users globally. Additionally, `rateLimitMap` never deletes expired keys.
