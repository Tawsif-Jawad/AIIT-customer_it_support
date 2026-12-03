# 13 — Updated Roadmap Recommendation (November 11 – December 10, 2026)

**Audit Date:** November 10, 2026  
**Target Production-Readiness Date:** December 10, 2026  

---

## 1. Strategic Assessment of the Original Roadmap

The current `docs/ROADMAP.md` assumed that Day 3 (Nov 10) and Day 4 (Nov 11, implemented Nov 10) would leave the project ready for immediate Day 5 CI/staging/cutover closure on November 12. Our independent audit proves that:
1. **PostgreSQL (`PostgresRepository`) is still an isolated vertical slice** missing 8 read/list/analytics endpoints, missing `PostgresAuthenticationRepository`, missing AI classification/triage and approval creation in `createTicket` (`DEF-002`), and sending CTO escalation notifications to the ticket requester instead of the CTO (`DEF-003`).
2. **GitHub Actions remains blocked by an account-level billing lock**, preventing PR #2, PR #3, PR #4, and PR #5 from merging.
3. **Real external integrations (live Keycloak 26 container, Nodemailer/Mailpit SMTP delivery, on-premises AD LDAPS, and admin CRUD for Assets/KB/Ticket Reassignment)** still need to be built and verified before the December 10, 2026 target.

---

## 2. Recommended 5-Phase Execution Plan (Nov 11 – Dec 10, 2026)

```mermaid
flowchart TD
  P1["Phase 1 (Nov 11–13): P1 Parity Fixes & PostgreSQL Runtime Cutover (DEF-001 to DEF-005)"]
  P2["Phase 2 (Nov 14–18): Live Keycloak + Real SMTP/Mailpit + Catalog FormSchema Enforcement (DEF-006 to DEF-013)"]
  P3["Phase 3 (Nov 19–25): Complete Admin Operations (Asset CRUD, KB CRUD, Ticket Reassignment, SLA Worker)"]
  P4["Phase 4 (Nov 26–Dec 3): Containerization, Staging Topology, CSP/TLS & Disaster Recovery Drills"]
  P5["Phase 5 (Dec 4–10): Enterprise UAT, Security Penetration Sign-Off & Production Cutover"]

  P1 --> P2 --> P3 --> P4 --> P5
```

### Phase 1: P1 Parity Remediation & Runtime PostgreSQL Integration (Nov 11–13, 2026)
- **Objective:** Eliminate the split JSON/PostgreSQL architecture and make PostgreSQL a 100% behavioral drop-in replacement for `EnterpriseDataStore`.
- **Deliverables:**
  1. Fix `DEF-002` (`PostgresRepository.createTicket` AI triage, severity floor, `AIActionLog`, `Approval` creation, unredacted ticket description, reopen `assigneeId`, and `AuditLog.ipAddress`).
  2. Fix `DEF-003` (`PostgresRepository.transition` CTO escalation notification recipient $\rightarrow$ active `CTO` user via `EMAIL_AND_IN_APP`).
  3. Fix `DEF-004` & `DEF-005` (Additive migration `20261112000000_oidc_composite_unique_and_fk_restrict`).
  4. Fix `DEF-001` (Implement the 8 read/query methods on `PostgresRepository` + `PostgresAuthenticationRepository`, wire `STORAGE_MODE=postgres` in `apps/api/src/app.ts`, and wire `PostgresOutbox` in `apps/worker/src/main.ts`).
  5. Run the entire full-stack API integration and Playwright Chromium E2E suites against `STORAGE_MODE=postgres` to prove 100% parity with JSON mode.
- **Acceptance Gate:** `verify-local.ts` passes all 10 commands with the HTTP API and E2E browser suites backed by PostgreSQL.

### Phase 2: Live Keycloak Verification, SMTP Transport & Hardening (Nov 14–18, 2026)
- **Objective:** Replace simulated loopback/in-memory auth and mail transports with verified local container integrations and close `P2` security/validation defects.
- **Deliverables:**
  1. Fix `DEF-006` (Render `ServiceCategory.formSchema` fields in `#create-ticket-form` and validate in `POST /api/tickets`).
  2. Fix `DEF-007` (Trusted loopback proxy IP forwarding + rate-limit map pruning) and `DEF-008` (Rate-limit & FIFO eviction on `GET /api/auth/oidc/login`).
  3. Fix `DEF-012` (Align `infra/keycloak/upstra-enterprise-realm.json` with PKCE `S256` and `directAccessGrantsEnabled: false`) and test live Keycloak 26 OIDC login/logout.
  4. Implement real `nodemailer` SMTP transport in `packages/connectors/src/index.ts` and verify end-to-end email delivery through `PostgresOutbox` $\rightarrow$ Mailpit SMTP (`127.0.0.1:1025`).
- **Acceptance Gate:** Live Keycloak login and real SMTP delivery to Mailpit verified in automated integration tests; GitHub Actions (or owner-approved CircleCI Free) unlocked and green on PR chain.

### Phase 3: Complete IT Admin & Governance Capabilities (Nov 19–25, 2026)
- **Objective:** Close `PARTIAL` / `NOT IMPLEMENTED` operational gaps required for daily multi-SBU office operations.
- **Deliverables:**
  1. **Ticket Reassignment & SLA Escalation Worker:** Allow `IT_ADMIN`/`CTO` to assign/reassign tickets across IT engineers; implement background SLA breach detection in `apps/worker`.
  2. **Asset Lifecycle Administration:** Add `IT_ADMIN` endpoints and UI modals to register assets, issue equipment (`PENDING` custody ack), and record equipment return/takeover (`RETURNED`/`RETIRED`).
  3. **Knowledge Base Governance:** Add `IT_ADMIN` draft creation/editing and `CTO`/`IT_ADMIN` approval publishing for `KnowledgeArticle` records.
  4. **Scoped SBU / Customer Organization Model (`F11`):** If required by business owners, support multi-SBU IT Admin assignments and customer organization grouping.

### Phase 4: Containerization, Security Hardening & Staging Drills (Nov 26 – Dec 3, 2026)
- **Objective:** Prepare production-grade deployment artifacts, security headers, and operational runbooks.
- **Deliverables:**
  1. Fix `DEF-010` & `DEF-011` (Externalize inline `<script>` from `apps/web/src/server.ts`, enforce strict `Content-Security-Policy` and `Strict-Transport-Security`, prune unused Next/Nest/BullMQ dependencies).
  2. Author multi-stage non-root `Dockerfile`s for `apps/api`, `apps/web`, and `apps/worker`; implement `/api/health/live` and `/api/health/ready` dependency probes (`F13`).
  3. Deploy to an isolated internal staging environment with TLS 1.3, PostgreSQL 16, Keycloak 26 (connected to staging AD over LDAPS read-only), and staging SMTP relay.
  4. Execute timed `pg_dump` / PITR backup and restore drills meeting RPO $< 5$ min and RTO $< 30$ min.

### Phase 5: User Acceptance Testing, Security Sign-Off & Production Cutover (Dec 4–10, 2026)
- **Objective:** Final verification with Upstra IT Operations, CTO, and SBU representatives before December 10 go-live.
- **Deliverables:**
  1. Multi-SBU UAT across `EMPLOYEE`, `CUSTOMER`, `IT_ADMIN`, and `CTO` workflows.
  2. Final security regression and dependency audit sign-off.
  3. Production cutover checklist execution and post-launch monitoring.
