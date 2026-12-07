# 07 — Database Architecture, Migrations, Repository Parity & Data Integrity Review

**Audit Date:** November 10, 2026  
**Audited Code Revision:** `codex/day4-enterprise-auth-security` (`5d42b59`)  
**PostgreSQL Engine Verified:** `postgres (PostgreSQL) 18.6 (Homebrew)` via isolated disposable clusters (`08-test-db.log`)  

---

## 1. Prisma Schema & Migration Chain Evaluation

We audited [`apps/api/prisma/schema.prisma`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/prisma/schema.prisma) and all four migrations under `apps/api/prisma/migrations/` against a live disposable PostgreSQL 18.6 instance (`prisma migrate deploy` + `prisma migrate diff --exit-code`):

| Migration Folder | Purpose & DDL Summary | Audit Verification Result |
|---|---|---|
| `20261108000000_init` | Initial 13-table schema (`SBU`, `Role`, `User`, `ServiceCategory`, `Ticket`, `TicketEvent`, `TicketComment`, `Asset`, `Approval`, `Notification`, `AIActionLog`, `AuditLog`, `KnowledgeArticle`) and 8 PostgreSQL enums (`SLATier`, `RoleName`, `TicketStatus`, `TicketSeverity`, `AssetStatus`, `HandoverAckStatus`, `ApprovalStatus`, `NotificationChannel`, `NotificationStatus`, `AIPolicyDecision`). Originally typed IDs as `UUID`. | Preserved untouched for historical migration integrity. |
| `20261109000000_preserve_text_identifiers` | Additive transactional conversion of all PK/FK columns from `UUID` to `TEXT` so prefixed runtime IDs (`sbu-tech-001`, `ticket-seed-1001`, `user-emp-tawsif`) import losslessly without ID regeneration. Adds `AuthSession` table and historical snapshot columns (`actorName`, `authorName`, `authorRole`, `actorEmail`, `actorRole`, `attachments`). | **PASS** — Tested on both empty databases and pre-populated UUID databases (`populatedUuidUpgrade: true`). |
| `20261110000000_transactional_foundation` | Adds `Ticket.version` (`INTEGER NOT NULL DEFAULT 0`), `TicketCounter` (`sbuCode`, `kind`, `year`, `lastValue`), `NotificationJob` outbox (`status`, `attempts`, `maxAttempts`, `nextAttemptAt`, `leaseOwner`, `leaseToken`, `leaseExpiresAt`, `lastError`), `CHECK` constraints (`Ticket_version_nonnegative`, `AIActionLog_confidence_range`, `Approval_decision_fields_check`, `NotificationJob_attempts_check`), and `APPEND_ONLY_HISTORY` triggers (`audit_append_only`, `event_append_only`, `ai_append_only`, `approval_once`, `asset_history_guard`). | **PASS** — Enforces DB-level immutability on `AuditLog` (including `BEFORE TRUNCATE`), `TicketEvent`, `AIActionLog`, decided `Approval` rows, and `Asset.history` length. |
| `20261111000000_enterprise_identity_sessions` | Adds `User.oidcIssuer` (`TEXT`), `AuthSession.authMode` (`TEXT NOT NULL DEFAULT 'dev_oidc'`), `AuthSession.oidcIssuer`, `AuthSession.oidcSubject`, `AuthSession.createdAt`, `AuthSession.lastSeenAt`, and `AuthSession_mode_identity_check` constraint enforcing that `oidc` sessions have non-empty `oidcIssuer` and `oidcSubject` while `dev_oidc` sessions keep them `NULL`. | **PASS** — Verified by Day 4 subtest in `tests/database.test.ts` (`08-test-db.log`). |

---

## 2. Critical Comparison: JSON Runtime (`app.ts` + `store.ts`) vs. `PostgresRepository` (`postgres-repository.ts`)

Because Day 5's primary objective is cutting the runtime over from JSON to PostgreSQL, we conducted an operation-by-operation comparison between `apps/api/src/app.ts` and `apps/api/src/postgres-repository.ts`.

### 2.1 Missing Repository Operations Required by `app.ts` (`DEF-001`)
`PostgresRepository` currently implements only **6 methods**: `createTicket`, `getTicket`, `addComment`, `transition`, `decideApproval`, and `acknowledgeCustody`. It is missing **8 core operations** required by the HTTP API:
1. `listTickets(actorId, filters: { status?, severity?, sbuId?, q?, page, pageSize })` (`GET /api/tickets`)
2. `getCatalogAndSbus()` (`GET /api/catalog`)
3. `listKnowledgeArticles(filters: { category?, q? })` (`GET /api/kb`)
4. `listApprovals(actorId)` (`GET /api/approvals`)
5. `listAssets(actorId)` (`GET /api/assets`)
6. `listNotifications(actorId)` (`GET /api/notifications`)
7. `getAnalyticsSummary(actorId)` (`GET /api/analytics/summary`)
8. `listAuditLogs(actorId)` (`GET /api/audit-logs`)
9. Plus a PostgreSQL implementation of `AuthenticationRepository` (`PostgresAuthenticationRepository`) for `/api/auth/*`.

### 2.2 Behavioral Divergences in the 6 Implemented Methods (`DEF-002`, `DEF-003`)

| Operation | JSON API (`apps/api/src/app.ts`) | `PostgresRepository` (`apps/api/src/postgres-repository.ts`) | Impact if Cut Over Without Fix |
|---|---|---|---|
| **`createTicket` Triage & AI Orchestration** | Runs `aiProvider.classifyAndRecommend()`, enforces severity floor (`max(requested, recommended)`), writes `AIActionLog`, auto-transitions low-risk tickets to `RESOLVED_PENDING_CONFIRMATION` or approval/high-risk tickets to `ASSIGNED_TO_IT`, and creates `Approval` records when required (`L671-808`). | Inserts ticket in `NEW` status only (`L181-219`). **Never runs AI triage, never enforces severity floor, never writes `AIActionLog`, never creates `Approval` records, and never assigns to IT.** | **CRITICAL REGRESSION (`DEF-002`):** Core AI support and approval generation would stop working completely upon PostgreSQL cutover. |
| **`createTicket` Description Redaction** | Stores raw `validInput.description` on `Ticket.description` and redacts only the prompt sent to AI (`L637, 672`). | Overwrites `Ticket.description` in-place with `redactSensitiveData(valid.description)` (`L204`). | Mutates user ticket description differently from JSON mode (`DEF-002`). |
| **CTO Escalation Notification (`ESCALATED_TO_CTO`)** | Finds active `CTO` user (`roleName === "CTO"`) and queues an `EMAIL_AND_IN_APP` notification with subject `[CTO ESCALATION] ...` to the **CTO** (`L261-272`). | Calls `this.intent(tx, updated, "Ticket status: ESCALATED_TO_CTO")` (`L377`), which queues an `IN_APP_ONLY` notification to **`ticket.requesterId`** (the employee/customer). | **HIGH DEFECT (`DEF-003`):** The CTO is never notified of CTO escalations in PostgreSQL mode! |
| **Requester Reopen from `RESOLVED_PENDING_CONFIRMATION`** | Records `STATUS_CHANGED_TO_REOPENED` and `REOPENED_TICKET_ASSIGNED_TO_IT` events, sets `assigneeId` to first active `IT_ADMIN`, and logs `TICKET_STATUS_TRANSITION` (`L950-985`). | Records `STATUS_CHANGED_TO_REOPENED` and `STATUS_CHANGED_TO_ASSIGNED_TO_IT`, sets `status = 'ASSIGNED_TO_IT'`, **but leaves `assigneeId` as `null`** (`L316-341, 368`). | Reopened tickets in PostgreSQL have `assigneeId: null` instead of being assigned to the IT Admin (`DEF-002`). |
| **`AuditLog.ipAddress` Population** | Populates `ipAddress` (`127.0.0.1` or socket IP) on every `recordAudit()` call (`L117`). | `this.audit()` (`L134-155`) never sets `ipAddress` (always `NULL`). | Loss of client IP attribution in PostgreSQL audit logs (`DEF-002`). |

---

## 3. Schema & Constraint Defects (`DEF-004`, `DEF-005`)

1. **`DEF-004` (MEDIUM / P2) — `User.oidcSubject` Is `@unique` Globally Instead of `@@unique([oidcIssuer, oidcSubject])`:**
   - In [`apps/api/prisma/schema.prisma:91-92`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/prisma/schema.prisma#L91-L92):
     ```prisma
     oidcIssuer  String?
     oidcSubject String? @unique
     ```
   - And in [`scripts/json-import.ts:11-12`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/scripts/json-import.ts#L11-L12), `unique(data.users.map((u) => u.oidcSubject))` checks global `oidcSubject` uniqueness, whereas [`apps/api/src/store.ts:153-154`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/store.ts#L153-L154) checks composite `(u.oidcIssuer ?? "") + ":" + u.oidcSubject`.
   - **Remediation:** Add an additive migration dropping `User_oidcSubject_key` and creating a unique index on `("oidcIssuer", "oidcSubject")`.
2. **`DEF-005` (LOW / P3) — Foreign Key `ON DELETE CASCADE` / `SET NULL` Conflicts with `APPEND_ONLY_HISTORY` Triggers:**
   - In `20261108000000_init/migration.sql`, `TicketEvent`, `Approval`, and `AIActionLog` were created with `ON DELETE CASCADE` referencing `Ticket(id)`, and `AuditLog.actorId` was created with `ON DELETE SET NULL` referencing `User(id)`.
   - In `20261110000000_transactional_foundation/migration.sql`, `BEFORE DELETE` and `BEFORE UPDATE` triggers were added to those tables raising `APPEND_ONLY_HISTORY`.
   - **Remediation:** Add an additive migration changing those foreign key actions to `ON DELETE RESTRICT` so relational constraints match the append-only trigger semantics cleanly.

---

## 4. JSON Importer, Backup & Restore Verification

- **Operational Dataset Preflight (`node scripts/validate-json-migration.ts .data/enterprise-db.json`):**
  - **PASS** — All 14 collections in `.data/enterprise-db.json` (`3` SBUs, `5` roles, `5` users, `6` categories, `5` tickets, `13` events, `1` comment, `3` assets, `2` approvals, `2` notifications, `4` AI logs, `14` audits, `3` KB articles, `2` auth sessions) pass Zod schema validation, FK integrity, natural key uniqueness, and canonical SHA-256 checksums.
- **Logical Backup & Restore (`pg_dump` / `psql`):**
  - **PASS** — Verified in `tests/database.test.ts` (`sourceRestoreChecksumMatch: true`, `repositoryRestoreMatch: true`).
