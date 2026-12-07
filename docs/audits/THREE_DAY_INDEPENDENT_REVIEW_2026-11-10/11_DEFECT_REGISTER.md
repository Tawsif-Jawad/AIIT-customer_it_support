# 11 — Complete Defect & Vulnerability Register

**Audit Date:** November 10, 2026  
**Audited Code Revision:** `codex/day4-enterprise-auth-security` (`5d42b59`)  
**Total Active Defects Found:** **13** (`0` CRITICAL, `3` HIGH, `7` MEDIUM, `3` LOW)  
**Machine-Readable Registers:** [`DEFECT_REGISTER.json`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/docs/audits/THREE_DAY_INDEPENDENT_REVIEW_2026-11-10/DEFECT_REGISTER.json) · [`DEFECT_REGISTER.csv`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/docs/audits/THREE_DAY_INDEPENDENT_REVIEW_2026-11-10/DEFECT_REGISTER.csv)  

---

## 1. Summary Defect Matrix

| Defect ID | Severity | Priority | Category | Component / File | Blocks Day 5 Cutover? | Requires Owner Approval? | Effort |
|---|---|---|---|---|---|---|---|
| **`DEF-001`** | **HIGH** | **P1** | Architecture / Persistence | `apps/api/src/app.ts:49-65`, `apps/api/src/postgres-repository.ts:36-46`, `apps/worker/src/main.ts:1-6` | **YES** | No (Planned Day 5 scope) | Medium (1–2 days) |
| **`DEF-002`** | **HIGH** | **P1** | Backend / DB Parity | `apps/api/src/postgres-repository.ts:134-155, 181-219, 316-341` | **YES** | No | Small (0.5 day) |
| **`DEF-003`** | **HIGH** | **P1** | Governance / Notifications | `apps/api/src/postgres-repository.ts:156-175, 377` | **YES** | No | Small (2 hours) |
| **`DEF-004`** | **MEDIUM** | **P2** | Database / OIDC Identity | `apps/api/prisma/schema.prisma:92`, `scripts/json-import.ts:11-12` | **YES** | Yes (Schema migration) | Small (2 hours) |
| **`DEF-005`** | **LOW** | **P3** | Database / Triggers | `apps/api/prisma/migrations/20261108000000_init/migration.sql` vs `20261110000000_transactional_foundation/migration.sql` | No | Yes (Schema migration) | Small (1 hour) |
| **`DEF-006`** | **MEDIUM** | **P2** | Frontend + API Validation | `packages/shared/src/index.ts:391-398`, `apps/web/src/server.ts:292-315` | No | No | Small (0.5 day) |
| **`DEF-007`** | **MEDIUM** | **P2** | Security / Rate Limiting | `apps/api/src/app.ts:81-96, 284`, `apps/web/src/server.ts:36-78` | No | No | Small (2 hours) |
| **`DEF-008`** | **MEDIUM** | **P2** | Security / OIDC DoS | `apps/api/src/enterprise-auth.ts:210-226` | No | No | Small (2 hours) |
| **`DEF-009`** | **MEDIUM** | **P2** | Local Operations | Live `localhost:3000` (PID 31631) & `localhost:4000` (PID 31630) | No | Yes (Process restart) | Trivial (5 mins) |
| **`DEF-010`** | **LOW** | **P3** | Security Headers / CSP | `apps/web/src/server.ts:13-35, 368-866`, `apps/api/src/app.ts:132-153` | No | No | Small (0.5 day) |
| **`DEF-011`** | **LOW** | **P3** | Build / Dependencies | `package.json:25-48`, `apps/web/app/page.tsx` | No | Yes (Dependency removal) | Small (2 hours) |
| **`DEF-012`** | **MEDIUM** | **P2** | OIDC / Keycloak Config | `infra/keycloak/upstra-enterprise-realm.json:20-30`, `infra/docker-compose.yml:45` | No | No | Small (1 hour) |
| **`DEF-013`** | **MEDIUM** | **P2** | AI / Diagnostic Clarity | `packages/connectors/src/index.ts:315, 597`, `apps/api/src/app.ts:628-630` | No | No | Small (1 hour) |

---

## 2. Detailed Defect Specifications

### `DEF-001` — PostgreSQL Repository and Outbox Are Unwired from HTTP API (`app.ts`) and Worker (`worker/main.ts`), and Lack 8 Read/Auth Operations
- **Severity:** `HIGH` · **Priority:** `P1` · **Category:** Architecture / Persistence
- **Affected Files & Lines:**
  - [`apps/api/src/app.ts:49-65`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/app.ts#L49-L65)
  - [`apps/api/src/postgres-repository.ts:36-46`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/postgres-repository.ts#L36-L46)
  - [`apps/worker/src/main.ts:1-6`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/worker/src/main.ts#L1-L6)
- **Root Cause:** Day 3 implemented `PostgresRepository` and `PostgresOutbox` as an isolated vertical slice tested only in `tests/database.test.ts`. `createApiServer()` in `app.ts` still instantiates `EnterpriseDataStore` (JSON) and `JsonAuthenticationRepository` unconditionally, and `TicketRepository` only defines 6 write/detail methods (`createTicket`, `getTicket`, `addComment`, `transition`, `decideApproval`, `acknowledgeCustody`).
- **Reproduction Steps:** Inspect `apps/api/src/app.ts:49-65` and `apps/worker/src/main.ts:1-6`. Run `npm run start:worker` (exits `1` with `WORKER_DISABLED_IN_JSON_MODE`).
- **User / Business Impact:** The running application still relies on single-host JSON file persistence and lacks multi-process database durability.
- **Recommended Fix:** Expand `PostgresRepository` with `listTickets`, `getCatalogAndSbus`, `listKnowledgeArticles`, `listApprovals`, `listAssets`, `listNotifications`, `getAnalyticsSummary`, `listAuditLogs`, and implement `PostgresAuthenticationRepository`; wire `STORAGE_MODE=postgres` in `app.ts` and `PostgresOutbox` in `apps/worker/src/main.ts`.
- **Effort:** Medium (1–2 days) · **Requires Owner Approval:** No · **Blocks Day 5:** **YES**

---

### `DEF-002` — `PostgresRepository.createTicket` Bypasses AI Triage, Severity Floor Enforcement, `AIActionLog`, and Automatic `Approval` Creation
- **Severity:** `HIGH` · **Priority:** `P1` · **Category:** Backend / DB Parity
- **Affected Files & Lines:**
  - [`apps/api/src/postgres-repository.ts:134-155, 181-219, 316-341`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/postgres-repository.ts#L181-L219)
  - Compare with [`apps/api/src/app.ts:606-815, 950-985`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/app.ts#L606-L815)
- **Root Cause:** `PostgresRepository.createTicket` only inserts a bare `Ticket` row with `status: "NEW"` and a single `TICKET_CREATED` event. It never invokes `aiProvider.classifyAndRecommend()`, never computes the severity floor (`max(requested, recommended)`), never records an `AIActionLog`, never transitions low-risk tickets to `RESOLVED_PENDING_CONFIRMATION` or approval-gated tickets to `ASSIGNED_TO_IT`, and never creates a `PENDING` `Approval` row when `category.requiresApprovalRole` is set. Additionally, it redacts `Ticket.description` in-place (`L204`), leaves `AuditLog.ipAddress` as `null` (`L134-155`), and leaves `assigneeId` as `null` when reopening a ticket (`L316-341`).
- **Reproduction Steps:** Run `node docs/audits/THREE_DAY_INDEPENDENT_REVIEW_2026-11-10/evidence/independent-audit-probes.ts` (Probe `DEF-002` in `probe-results.json`).
- **User / Business Impact:** Switching the API to `PostgresRepository` in its current state would break AI assistance, severity floor protection (`F10`), and approval generation.
- **Recommended Fix:** Extract the shared ticket creation orchestration (AI classification, severity floor, initial status routing, `AIActionLog` creation, and `Approval` creation) and execute it inside `PostgresRepository.createTicket`, preserve unredacted `Ticket.description` while redacting AI prompts/audit logs, pass `ipAddress` into `audit()`, and assign the active `IT_ADMIN` on reopen.
- **Effort:** Small (0.5 day) · **Requires Owner Approval:** No · **Blocks Day 5:** **YES**

---

### `DEF-003` — `PostgresRepository.transition` Sends CTO Escalation Notifications to the Ticket Requester (`IN_APP_ONLY`) Instead of the CTO (`EMAIL_AND_IN_APP`)
- **Severity:** `HIGH` · **Priority:** `P1` · **Category:** Governance / Notifications
- **Affected Files & Lines:**
  - [`apps/api/src/postgres-repository.ts:156-175, 377`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/postgres-repository.ts#L156-L175)
  - Compare with [`apps/api/src/app.ts:261-272`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/app.ts#L261-L272)
- **Root Cause:** At the end of `PostgresRepository.transition` (`L377`), `await this.intent(tx, updated, "Ticket status: " + updated.status)` is called for all transitions. `this.intent()` always sets `recipientId: ticket.requesterId`, `recipientEmail: ticket.requester.email`, and `channel: "IN_APP_ONLY"`. In contrast, `app.ts:261-272` looks up the active `CTO` user and sends `[CTO ESCALATION] ...` via `EMAIL_AND_IN_APP` to the CTO.
- **Reproduction Steps:** Run `node docs/audits/THREE_DAY_INDEPENDENT_REVIEW_2026-11-10/evidence/independent-audit-probes.ts` (Probe `DEF-003` in `probe-results.json`).
- **User / Business Impact:** Critical incidents escalated to the CTO in PostgreSQL mode never notify the CTO.
- **Recommended Fix:** In `PostgresRepository.transition`, when `status === "ESCALATED_TO_CTO"`, query the active `CTO` user (`role: { name: "CTO" }, isActive: true`) and create an `EMAIL_AND_IN_APP` notification and outbox job addressed to the CTO user (matching `app.ts:261-272`).
- **Effort:** Small (2 hours) · **Requires Owner Approval:** No · **Blocks Day 5:** **YES**

---

### `DEF-004` — Prisma Schema Enforces Global `@unique` on `User.oidcSubject` Instead of Composite `@@unique([oidcIssuer, oidcSubject])`
- **Severity:** `MEDIUM` · **Priority:** `P2` · **Category:** Database / OIDC Identity
- **Affected Files & Lines:**
  - [`apps/api/prisma/schema.prisma:91-92`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/prisma/schema.prisma#L91-L92)
  - [`scripts/json-import.ts:11-12`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/scripts/json-import.ts#L11-L12)
- **Root Cause:** `User.oidcSubject` was marked `@unique` in `20261108000000_init` before `User.oidcIssuer` was added in `20261111000000_enterprise_identity_sessions`. While `store.ts:153-154` checks composite `(oidcIssuer, oidcSubject)` uniqueness, PostgreSQL still enforces global uniqueness on `oidcSubject` alone.
- **Reproduction Steps:** Run `node docs/audits/THREE_DAY_INDEPENDENT_REVIEW_2026-11-10/evidence/independent-audit-probes.ts` (Probe `DEF-004` in `probe-results.json`, which fails with `P2002`).
- **User / Business Impact:** Prevents importing or binding users across distinct realms/issuers if two issuers ever emit the same `sub` string.
- **Recommended Fix:** Add an additive migration replacing `User_oidcSubject_key` with `@@unique([oidcIssuer, oidcSubject])` and update `scripts/json-import.ts:11-12` to check composite `(u.oidcIssuer ?? "") + ":" + u.oidcSubject`.
- **Effort:** Small (2 hours) · **Requires Owner Approval:** Yes (Schema migration) · **Blocks Day 5:** **YES**

---

### `DEF-005` — Foreign Key `ON DELETE CASCADE` / `SET NULL` Actions Conflict with `APPEND_ONLY_HISTORY` Triggers
- **Severity:** `LOW` · **Priority:** `P3` · **Category:** Database / Triggers
- **Affected Files & Lines:**
  - [`apps/api/prisma/schema.prisma:163, 211, 240, 255`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/prisma/schema.prisma#L163)
  - [`apps/api/prisma/migrations/20261110000000_transactional_foundation/migration.sql`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/prisma/migrations/20261110000000_transactional_foundation/migration.sql)
- **Root Cause:** `TicketEvent`, `Approval`, and `AIActionLog` specify `onDelete: Cascade` (`ON DELETE CASCADE`) on `ticketId`, and `AuditLog` specifies `onDelete: SetNull` (`ON DELETE SET NULL`) on `actorId`. When a parent `Ticket` or `User` is deleted, PostgreSQL cascades the delete/update to the child history tables, which then abort with trigger error `P0001: APPEND_ONLY_HISTORY`.Meanwhile, `TicketComment` has `ON DELETE CASCADE` with no append-only trigger.
- **Reproduction Steps:** Run `node docs/audits/THREE_DAY_INDEPENDENT_REVIEW_2026-11-10/evidence/independent-audit-probes.ts` (Probe `DEF-005` in `probe-results.json`).
- **User / Business Impact:** Schema foreign-key metadata contradicts actual trigger enforcement; `TicketComment` lacks an append-only guard.
- **Recommended Fix:** Change foreign keys on history/audit tables to `ON DELETE RESTRICT` in `schema.prisma` via an additive migration and add an append-only trigger to `TicketComment`.
- **Effort:** Small (1 hour) · **Requires Owner Approval:** Yes (Schema migration) · **Blocks Day 5:** No

---

### `DEF-006` — Service Catalog Category `formSchema` Required Fields Are Neither Rendered in the Portal UI Nor Validated by the API
- **Severity:** `MEDIUM` · **Priority:** `P2` · **Category:** Frontend + API Validation
- **Affected Files & Lines:**
  - [`packages/shared/src/index.ts:391-398`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/packages/shared/src/index.ts#L391-L398)
  - [`apps/api/src/app.ts:615-626`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/app.ts#L615-L626)
  - [`apps/web/src/server.ts:292-315`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/web/src/server.ts#L292-L315)
- **Root Cause:** Each of the 6 seeded `ServiceCategory` records defines required `formSchema` fields (e.g., `targetAdGroup`, `businessJustification`, `desiredEmailPrefix`, `managerEmail`, `osPlatform`), but `#create-ticket-form` has no container to render dynamic category inputs and always submits `customFormPayload: {}`. On the backend, `validateCreateTicketInput()` only checks that `customFormPayload` is a non-array object.
- **Reproduction Steps:** Run `node docs/audits/THREE_DAY_INDEPENDENT_REVIEW_2026-11-10/evidence/independent-audit-probes.ts` (Probe `DEF-006` in `probe-results.json`). Also observe `.data/enterprise-db.json:362, 384` where UI-created tickets `REQ-2026-1004` and `REQ-2026-1005` have `"customFormPayload": {}`.
- **User / Business Impact:** IT Admins and the CTO receive AD, email provisioning, equipment handover, and hardware incident requests missing mandatory structured fields (such as `targetAdGroup` or `managerEmail`).
- **Recommended Fix:** Render dynamic `category.formSchema` inputs inside `#create-ticket-form` when `#tc-category` changes (with sensible defaults for AI Assistant auto-created tickets) and validate `customFormPayload` against `category.formSchema` in `POST /api/tickets`.
- **Effort:** Small (0.5 day) · **Requires Owner Approval:** No · **Blocks Day 5:** No

---

### `DEF-007` — In-Memory API Rate Limiter Collapses All Users Behind the Web Reverse Proxy into `127.0.0.1` and Never Prunes Expired Entries
- **Severity:** `MEDIUM` · **Priority:** `P2` · **Category:** Security / Rate Limiting
- **Affected Files & Lines:**
  - [`apps/api/src/app.ts:81-96, 284`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/app.ts#L81-L96)
  - [`apps/web/src/server.ts:36-78`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/web/src/server.ts#L36-L78)
- **Root Cause:** `app.ts:284` keys `checkRateLimit(clientIp)` using `req.socket.remoteAddress || '127.0.0.1'`. Because all browser traffic goes to `apps/web` (`:3000`) which proxies `/api/*` over loopback to `apps/api` (`:4000`), `req.socket.remoteAddress` is always `127.0.0.1`. Additionally, `rateLimitMap` never deletes expired buckets.
- **Reproduction Steps:** Run `node docs/audits/THREE_DAY_INDEPENDENT_REVIEW_2026-11-10/evidence/independent-audit-probes.ts` (Probe `DEF-007` in `probe-results.json`).
- **User / Business Impact:** A single active browser user (or automated script) making 250 API calls in 60 seconds blocks `/api/*` for all users in the organization (`429 RATE_LIMIT_EXCEEDED`).
- **Recommended Fix:** Forward client socket IP from `apps/web` when `TRUST_PROXY=loopback` (or key authenticated requests per user/session digest in addition to IP) and prune expired entries from `rateLimitMap` when size exceeds a threshold.
- **Effort:** Small (2 hours) · **Requires Owner Approval:** No · **Blocks Day 5:** No

---

### `DEF-008` — Unauthenticated `GET /api/auth/oidc/login` Can Exhaust All 1,024 Pending OIDC State Slots and Block Enterprise Logins for 5 Minutes
- **Severity:** `MEDIUM` · **Priority:** `P2` · **Category:** Security / OIDC DoS
- **Affected Files & Lines:**
  - [`apps/api/src/enterprise-auth.ts:210-226`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/enterprise-auth.ts#L210-L226)
- **Root Cause:** `EnterpriseAuthAdapter.begin()` stores pending PKCE/state/nonce challenges in `this.pending` with a 5-minute TTL (`now + 300000`) and throws `Error("OIDC_LOGIN_CAPACITY")` when `this.pending.size >= 1024`. Because `GET /api/auth/oidc/login` is unauthenticated, an attacker or misbehaving client can send 1,024 requests in a few seconds and lock out all enterprise logins (`503 OIDC_UNAVAILABLE`) for 5 minutes.
- **Reproduction Steps:** Run `node docs/audits/THREE_DAY_INDEPENDENT_REVIEW_2026-11-10/evidence/independent-audit-probes.ts` (Probe `DEF-008` in `probe-results.json`).
- **User / Business Impact:** Trivial unauthenticated Denial-of-Service against enterprise OIDC sign-in.
- **Recommended Fix:** Apply a strict per-client-IP rate limit on `GET /api/auth/oidc/login` (e.g., 20 login starts/minute per IP) and, when `this.pending.size >= 1024`, evict the oldest uncompleted pending entry (FIFO) or use a signed encrypted `HttpOnly` state cookie so server memory cannot be exhausted.
- **Effort:** Small (2 hours) · **Requires Owner Approval:** No · **Blocks Day 5:** No

---

### `DEF-009` — Live Running Localhost Processes (`:3000` PID 31631, `:4000` PID 31630) Are Running Stale Pre-Day-2 Code
- **Severity:** `MEDIUM` · **Priority:** `P2` · **Category:** Local Operations
- **Affected Component:** Running `node` processes on `127.0.0.1:3000` and `127.0.0.1:4000`.
- **Root Cause:** The local development servers were started on November 8 and never restarted after the Day 2, Day 3, and Day 4 commits.
- **Reproduction Steps:** Run `curl -i http://127.0.0.1:3000/api/auth/config` — returns `401 UNAUTHORIZED` on the live port, whereas `app.ts:305-322` on `5d42b59` serves `200 OK` publicly. Similarly, `curl -s http://127.0.0.1:3000/app | head -n 20` shows legacy inline dark-theme CSS (`--bg-primary: #0b0f19`) instead of `/assets/design.css`.
- **User / Business Impact:** Anyone inspecting `http://localhost:3000/app` in a browser right now sees the un-remediated November 8 build rather than the audited `5d42b59` codebase.
- **Recommended Fix:** With owner permission, gracefully stop PIDs `31630` and `31631` and restart `npm run start:api` and `npm run start:web` from `5d42b59`.
- **Effort:** Trivial (5 minutes) · **Requires Owner Approval:** Yes (Restarting live processes) · **Blocks Day 5:** No

---

### `DEF-010` — Portal HTML (`apps/web/src/server.ts`) Uses Large Inline `<script>` and Lacks `Content-Security-Policy` (CSP) and HSTS Headers
- **Severity:** `LOW` · **Priority:** `P3` · **Category:** Security Headers / CSP
- **Affected Files & Lines:**
  - [`apps/web/src/server.ts:13-35, 368-866`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/web/src/server.ts#L13-L35)
  - [`apps/api/src/app.ts:132-153`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/app.ts#L132-L153)
- **Root Cause:** `getPortalHtml()` embeds ~500 lines of inline JavaScript (`<script>...`) and inline styles, preventing a strict `script-src 'self'` CSP header.
- **Recommended Fix:** Move the inline script in `getPortalHtml()` into `apps/web/public/portal.js` and emit `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'` (plus `Strict-Transport-Security` when HTTPS is active).
- **Effort:** Small (0.5 day) · **Requires Owner Approval:** No · **Blocks Day 5:** No

---

### `DEF-011` — Unused Framework Dependencies (`@nestjs/*`, `next`, `react`, `bullmq`, `ioredis`, `tailwindcss`) and Dead Scaffold (`apps/web/app/page.tsx`)
- **Severity:** `LOW` · **Priority:** `P3` · **Category:** Build / Dependencies
- **Affected Files & Lines:**
  - [`package.json:25-48`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/package.json#L25-L48)
  - [`apps/web/app/page.tsx`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/web/app/page.tsx)
- **Root Cause:** Initial Milestone 1 scaffolding declared Next.js, NestJS, React, Tailwind, and BullMQ in `package.json` while implementing the actual runtime on native Node `http`.
- **Recommended Fix:** Remove unused framework packages and `apps/web/app/page.tsx` once owner approves dependency cleanup.
- **Effort:** Small (2 hours) · **Requires Owner Approval:** Yes · **Blocks Day 5:** No

---

### `DEF-012` — `infra/keycloak/upstra-enterprise-realm.json` Has `directAccessGrantsEnabled: true` and Lacks PKCE `S256` Requirement
- **Severity:** `MEDIUM` · **Priority:** `P2` · **Category:** OIDC / Keycloak Config
- **Affected Files & Lines:**
  - [`infra/keycloak/upstra-enterprise-realm.json:20-30`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/infra/keycloak/upstra-enterprise-realm.json#L20-L30)
  - [`infra/docker-compose.yml:45`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/infra/docker-compose.yml#L45)
- **Root Cause:** Day 4 created `infra/keycloak/aiit-local-realm.json` with hardened PKCE settings (`directAccessGrantsEnabled: false`, `pkce.code.challenge.method: "S256"`, redirect URI `/api/auth/oidc/callback`), but left `upstra-enterprise-realm.json` (mounted by `docker-compose.yml`) with `directAccessGrantsEnabled: true`, `redirectUris: ["http://localhost:3000/*"]`, and no PKCE attribute.
- **Recommended Fix:** Update `infra/keycloak/upstra-enterprise-realm.json` to set `directAccessGrantsEnabled: false`, `implicitFlowEnabled: false`, `pkce.code.challenge.method: "S256"`, and explicit `/api/auth/oidc/callback` redirect URIs.
- **Effort:** Small (1 hour) · **Requires Owner Approval:** No · **Blocks Day 5:** No

---

### `DEF-013` — Mock Network Diagnostic Output Lacks Explicit `simulated: true` Flag and JSON Ticket Numbering Hardcodes Year `2026`
- **Severity:** `MEDIUM` · **Priority:** `P2` · **Category:** AI / Diagnostic Clarity & Numbering
- **Affected Files & Lines:**
  - [`packages/connectors/src/index.ts:315, 597`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/packages/connectors/src/index.ts#L315)
  - [`apps/api/src/app.ts:628-630`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/app.ts#L628-L630)
- **Root Cause:** `diag_network_gateway_check` returns `{ gatewayReachable: true, dnsResolutionMs: 14, vlanStatus: "HEALTHY" }` without `"simulated": true`, and `app.ts:630` formats ticket numbers as `${prefix}-2026-${seqNum}` using `1000 + state.tickets.length + 1` instead of the current UTC year and monotonic counter used in `PostgresRepository`.
- **Recommended Fix:** Add `simulated: true` to all mock diagnostic tool outputs and unify ticket number generation through the monotonic counter.
- **Effort:** Small (1 hour) · **Requires Owner Approval:** No · **Blocks Day 5:** No
