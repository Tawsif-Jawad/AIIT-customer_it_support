# 10. Remaining Required Modifications Before Day 5 Cutover

**Audit Date:** November 11, 2026  
**Auditor:** Antigravity Independent Engineering Audit Team  
**Scope:** Actionable Technical Specifications for Pre-Day 5 Remediation (`MOD-01` through `MOD-09`)  

---

## 1. Overview of Actionable Modifications

Before cutting over AIIT from JSON persistence to PostgreSQL runtime on Day 5, the following engineering modifications must be implemented and verified.

---

## 2. Technical Modification Specifications

### MOD-01: Implement Missing Read/List Methods in `PostgresRepository`
- **Target File:** [`src/db/postgres-repository.ts`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/src/db/postgres-repository.ts)
- **Defect Addressed:** DEF-001
- **Required Implementation:**
  Add the 8 missing query methods to `PostgresRepository`:
  1. `listTickets(filters: TicketFilters): Promise<Ticket[]>`
  2. `getDashboardMetrics(): Promise<DashboardMetrics>`
  3. `findUserByUsername(username: string): Promise<User | null>`
  4. `findUserByDirectoryId(directoryId: string): Promise<User | null>`
  5. `listCategories(): Promise<Category[]>`
  6. `listAssetsByOwner(ownerId: string): Promise<Asset[]>`
  7. `listPendingApprovals(): Promise<Approval[]>`
  8. `listAuditLogs(filters: AuditFilters): Promise<AuditLog[]>`
- **Verification:** Unit tests asserting data retrieval, filtering, pagination, and multi-tenant isolation.

---

### MOD-02: Fix Ticket Creation Workflow Parity in `PostgresRepository`
- **Target File:** [`src/db/postgres-repository.ts#L457-L557`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/src/db/postgres-repository.ts#L457-L557)
- **Defect Addressed:** DEF-002
- **Required Implementation:**
  Wrap ticket creation in a unified Prisma interactive transaction:
  1. Call AI triage classifier to compute category and confidence score.
  2. If request contains privileged actions (e.g. Domain Admin, firewall changes), enforce `severity = 'CRITICAL'` and `status = 'PENDING_APPROVAL'`.
  3. Generate `Approval` record assigned to authorized approver (e.g. CTO).
  4. Generate `AIActionLog` record detailing triage confidence and reasoning.
  5. Preserve the unredacted operational description in the ticket record, while writing a redacted version to the audit log or public view.
  6. Record the client `ipAddress` from request metadata into the audit log.
- **Verification:** Test probe verifying `AIActionLog` and `Approval` creation on privileged input.

---

### MOD-03: Correct CTO Escalation Notification Routing
- **Target File:** [`src/db/postgres-repository.ts#L618-L640`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/src/db/postgres-repository.ts#L618-L640)
- **Defect Addressed:** DEF-003
- **Required Implementation:**
  When transitioning a ticket to `ESCALATED_TO_CTO`:
  1. Query active CTO user: `prisma.user.findFirst({ where: { role: 'CTO', isActive: true } })`.
  2. Set `recipientId` to the CTO user's ID.
  3. Set `recipientAddress` to the CTO's email.
  4. Set `channel` to `'EMAIL_AND_IN_APP'`.
  5. Emit a dedicated `TICKET_ESCALATED` audit event.
- **Verification:** Test probe transitioning ticket and asserting outbox notification recipient is the CTO.

---

### MOD-04: Multi-Issuer OIDC Subject Constraint
- **Target File:** [`prisma/schema.prisma`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/prisma/schema.prisma#L33)
- **Defect Addressed:** DEF-004
- **Required Implementation:**
  Update User model:
  ```prisma
  // Replace:
  // oidcSubject String? @unique
  // With:
  oidcSubject String?
  oidcIssuer  String?

  @@unique([oidcIssuer, oidcSubject])
  ```
  Run `npx prisma migrate dev --name oidc_multi_issuer_unique`.
- **Verification:** Unit test registering two identical subject IDs across different issuers.

---

### MOD-05: Audit Log Foreign Key Integrity Protection
- **Target File:** [`prisma/schema.prisma`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/prisma/schema.prisma)
- **Defect Addressed:** DEF-005
- **Required Implementation:**
  Change `onDelete: Cascade` to `onDelete: Restrict` on `AuditLog.actor`, `Ticket.requester`, and `OutboxNotification.recipient`.
- **Verification:** Test attempting to delete a user with existing audit records, asserting database rejects deletion.

---

### MOD-06: Dynamic Service Catalog Form Schema Rendering
- **Target File:** [`src/components/TicketSubmission.tsx`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/src/components/TicketSubmission.tsx)
- **Defect Addressed:** DEF-006
- **Required Implementation:**
  Read `category.formSchema.properties`. Render corresponding input controls for each custom field and submit them in the ticket's `metadata` payload.
- **Verification:** Playwright test selecting dynamic category and submitting custom attributes.

---

### MOD-07: Reverse Proxy Rate-Limiting Configuration
- **Target File:** [`src/server.ts`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/src/server.ts), [`src/auth/rate-limiter.ts`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/src/auth/rate-limiter.ts)
- **Defect Addressed:** DEF-007
- **Required Implementation:**
  Configure Express: `app.set('trust proxy', 1)`. In rate limiter, sanitize client IP using `req.ip`.
- **Verification:** Unit test with spoofed `X-Forwarded-For` headers.

---

### MOD-08: OIDC Pending State Bounded Cache
- **Target File:** [`src/auth/oidc-client.ts`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/src/auth/oidc-client.ts)
- **Defect Addressed:** DEF-008
- **Required Implementation:**
  Add a `maxEntries` limit (e.g. 10,000) with LRU eviction and a recurring 10-minute sweep interval.
- **Verification:** Unit test inserting 10,001 states, asserting oldest is evicted.

---

### MOD-09: CSP Nonce Support for Inline Bootstrapping
- **Target File:** [`src/server.ts`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/src/server.ts)
- **Defect Addressed:** DEF-010
- **Required Implementation:**
  Generate a per-request `crypto.randomBytes(16).toString('base64')` nonce, pass to Helmet CSP, and inject into `<script nonce="${nonce}">`.
- **Verification:** Integration test checking HTTP response CSP headers and script nonce matching.
