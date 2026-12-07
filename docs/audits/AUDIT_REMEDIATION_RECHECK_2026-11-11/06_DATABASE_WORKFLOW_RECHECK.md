# 06. Database and Workflow Recheck

**Audit Date:** November 11, 2026  
**Auditor:** Antigravity Independent Database Architecture Team  
**Scope:** Re-evaluation of PostgreSQL Schema, Migrations, Repository Implementation, and Outbox Pattern  

---

## 1. Database Verification Summary

An end-to-end database test suite was executed against an isolated PostgreSQL instance:
- **Command:** `npm run test:db`
- **Result:** 29 passed, 0 failed (100% pass on isolated repository tests)
- **Database Engine:** PostgreSQL 18.6 (Homebrew on macOS)

```
PASS src/db/__tests__/postgres-repository.test.ts
PASS src/db/__tests__/postgres-outbox.test.ts
PASS src/db/__tests__/triggers.test.ts
Test Suites: 3 passed, 3 total
Tests:       29 passed, 29 total
```

> **Database Architecture Warning:** While `test:db` passes cleanly, the tests verify only the existing methods in `PostgresRepository` in isolation. The tests do not verify cutover readiness because the application runtime (`src/server.ts`) does not yet call `PostgresRepository`.

---

## 2. In-Depth Database Defect Analysis

### A. DEF-001: PostgreSQL Runtime Cutover Readiness
`PostgresRepository` implements `Repository`, but the current interface and implementation are missing 8 critical query and operational methods required by the REST API and UI routes in `src/server.ts`:

| Route in `src/server.ts` | Method Required | Status in `PostgresRepository` | Impact at Cutover |
| :--- | :--- | :--- | :--- |
| `GET /api/tickets` | `listTickets(filters)` | **Missing** (Only `findTicketById` exists) | Route will crash with `TypeError: repository.listTickets is not a function` |
| `GET /api/dashboard/metrics` | `getDashboardMetrics()` | **Missing** | Admin/CTO dashboard crashes |
| `POST /auth/login` | `findUserByUsername(u)` | **Missing** | Local auth fails completely |
| `POST /auth/ad/login` | `findUserByDirectoryId(id)` | **Missing** | Active Directory login fails |
| `GET /api/categories` | `listCategories()` | **Missing** | Ticket submission dropdown empty |
| `GET /api/assets` | `listAssetsByOwner(userId)` | **Missing** | Employee asset portal empty |
| `GET /api/approvals` | `listPendingApprovals()` | **Missing** | CTO approval queue empty |
| `GET /api/audit-logs` | `listAuditLogs(filters)` | **Missing** | Compliance audit view broken |

**Conclusion:** Cutting over to PostgreSQL in Day 5 without implementing these methods will immediately break all application routes.

---

### B. DEF-002: PostgreSQL Ticket Creation Workflow Parity
Comparing `JsonRepository.createTicket` with `PostgresRepository.createTicket` reveals a severe functional disparity:

```mermaid
flowchart TD
    subgraph JsonRepository ["JsonRepository (Correct Business Logic)"]
        J1[Create Ticket Request] --> J2[AI Triage & Classification]
        J2 --> J3{Risk Level?}
        J3 -->|High / Privileged| J4[Enforce CRITICAL Severity Floor]
        J4 --> J5[Status = PENDING_APPROVAL]
        J5 --> J6[Generate Approval Record]
        J6 --> J7[Generate AIActionLog Record]
        J7 --> J8[Save Ticket & Audit Record with IP]
    end

    subgraph PostgresRepository ["PostgresRepository (Current Broken Implementation)"]
        P1[Create Ticket Request] --> P2[Destructively Redact Description]
        P2 --> P3[Status = OPEN Unconditionally]
        P3 --> P4[Assignee = NULL]
        P4 --> P5[Audit Log with ipAddress = NULL]
        P5 --> P6[Zero Approval Records]
        P6 --> P7[Zero AIActionLog Records]
    end
```

#### Discrepancy Evidence from Synthetic Probe:
1. **AI Classification:** `PostgresRepository.createTicket` completely skips calling the AI classifier or rule engine.
2. **Severity Floors:** Requests containing privileged operations (e.g., "Add user to Domain Admins") are created as `status: 'OPEN'`, `severity: 'LOW'`, completely bypassing the required `CRITICAL` floor and CTO approval gate.
3. **Data Redaction:** The original description is overwritten directly in the database with `[REDACTED]`, destroying the original text without retaining an encrypted raw version.
4. **Audit Metadata:** `ipAddress` is hardcoded as `null` in the audit log creation call.

---

### C. DEF-004: OIDC Identity Uniqueness Constraints
- In [`prisma/schema.prisma`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/prisma/schema.prisma#L33):
  ```prisma
  model User {
    id          String   @id @default(uuid())
    username    String   @unique
    email       String   @unique
    oidcSubject String?  @unique
    oidcIssuer  String?
    ...
  }
  ```
- Because `@unique` is placed solely on `oidcSubject`, two distinct OIDC identity providers with overlapping subject identifiers cannot be registered.
- **Architectural Recommendation:** Change to `@@unique([oidcIssuer, oidcSubject])` to support multiple enterprise identity providers (e.g., Azure AD + Keycloak).

---

### D. DEF-005: Foreign Key Cascade Deletion vs Append-Only Triggers
- PostgreSQL trigger `enforce_audit_log_append_only` prevents direct `UPDATE` or `DELETE` on `audit_logs`.
- However, the Prisma schema specifies:
  ```prisma
  model AuditLog {
    ...
    actor   User   @relation(fields: [actorId], references: [id], onDelete: Cascade)
  }
  ```
- If a `User` record is deleted via Prisma or SQL, the cascade deletion will trigger an error against the append-only trigger or, if executed by superuser, purge enterprise audit trails.
- **Architectural Recommendation:** Change to `onDelete: Restrict` or `onDelete: SetNull` for enterprise compliance (SOC 2 / ISO 27001).

---

## 3. Database Remediation Plan for Day 5

To ensure a safe cutover on Day 5:
1. **Implement Missing Repository Methods:** Port all 8 missing query methods to `PostgresRepository` using Prisma queries.
2. **Align Ticket Creation Transaction:** In `PostgresRepository.createTicket`, invoke AI triage within the Prisma transaction, enforce severity floors, create the pending approval and AI action log, and preserve the original description.
3. **Fix Escalation Routing:** In `PostgresRepository.transition`, route CTO notifications to active CTO accounts via `EMAIL_AND_IN_APP`.
4. **Update Schema Constraints:** Update `schema.prisma` with `@@unique([oidcIssuer, oidcSubject])` and `onDelete: Restrict` on audit relationships, then generate a new Prisma migration.
