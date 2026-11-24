# AIIT — Day 16, Stage 7A: Complete Synthetic Office Application Integration Report

- **Date:** 2026-11-24
- **Branch:** `development`
- **Starting Commit:** `d6cc27b0449fcc8cea9217e679340923e9097188`
- **Active Runtime AI Provider:** `DeterministicMockAIOrchestrator` (`deterministic-mock-ai-provider`, `policy-governed-mock-v1 (NON-LIVE SIMULATION)`)
- **Gemini Inference Conducted in Stage 7A:** `0` requests (`USD 0.00` expenditure)
- **Stage 6B.3 Shadow Integration Verdict:** `PENDING / NO-GO`
- **Overall Release Status:** `SYNTHETIC OFFICE INTEGRATED` (Production `NO-GO`)

---

## 1. Executive Summary & Architectural Decision

Following Stage 6B.2R.2, the owner decided that further isolated external Gemini prompt evaluation must no longer block core application integration. In Stage 7A, the complete AIIT application stack (`apps/api`, `apps/worker`, `apps/web`, `packages/shared`, `packages/connectors`, and `scripts/synthetic/*`) has been audited, integrated, and verified end-to-end as a coherent **Synthetic Office IT Support System** backed by disposable PostgreSQL (`postgres (PostgreSQL) 18.6`), a local loopback OIDC Code+PKCE identity provider, an authenticated/verified TLS SMTP rehearsal sink, and the durable `AutomationWorker` and `NotificationWorker`.

`DeterministicMockAIOrchestrator` remains the sole active runtime AI provider. No external Gemini API calls were made during Stage 7A.

---

## 2. Existing Application Functionality Matrix

| # | Area | Status | Code & Persistence Evidence | Test Evidence |
| --- | --- | --- | --- | --- |
| 1 | **Authentication** | **VERIFIED** | `apps/api/src/enterprise-auth.ts`, `apps/api/src/postgres-auth.ts`, `apps/api/src/app.ts` (`/api/auth/oidc/login`, `/api/auth/oidc/callback`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/me`). Supports enterprise OIDC Authorization Code + PKCE + state + nonce + JWKS validation with opaque `HttpOnly; SameSite=Strict` session cookies and CSRF tokens, plus `dev_oidc` mode in local test fixtures. | `tests/oidc-security.test.ts` (21 tests), `tests/e2e/oidc.spec.ts` (5 browser specs), `tests/postgres-runtime.test.ts` |
| 2 | **User Management & Directory Sync** | **VERIFIED** | `scripts/synthetic/dataset.ts`, `scripts/synthetic/office.ts` (`setDirectoryActive`, `registerDirectoryAccount`), `apps/api/prisma/schema.prisma` (`revoke_changed_identity_sessions` PostgreSQL trigger revokes active sessions immediately upon role, SBU, or `isActive` mutation). | `tests/synthetic-office.test.ts`, `tests/security.test.ts`, `tests/database.test.ts` |
| 3 | **Role-Based Dashboards** | **VERIFIED** | `apps/web/src/server.ts`, `apps/web/public/portal.js`. Role-gated tabs and action controls for `EMPLOYEE`, `CUSTOMER`, `IT_ADMIN`, and `CTO` (`SYSTEM_SERVICE` denied interactive sign-in). | `tests/e2e/portal.spec.ts`, `tests/e2e/audit.spec.ts` (17 browser specs across desktop & mobile widths) |
| 4 | **Ticket Submission & Numbering** | **VERIFIED** | `apps/api/src/ticket-workflow.ts` (`planTicketCreation`, `ticketNumberFor`), `apps/api/src/postgres-store.ts` (`TicketCounter` + `advance_ticket_floor` trigger). Enforces category-specific `formSchema` validation, PII/secret redaction, and monotonic `REQ-YYYY-NNNN` / `INC-YYYY-NNNN` numbering. | `tests/m1-workflows.test.ts`, `tests/e2e/portal.spec.ts`, `tests/day9-uat.test.ts` |
| 5 | **Ticket Assignment** | **VERIFIED** | `apps/api/src/app.ts` (`POST /api/tickets/:id/assign`). IT-only compare-and-set (`expectedAssigneeId`, `expectedRevision`) ownership transfer with mandatory rationale, inactive-admin detection, event history, and recipient notification. | `tests/day7-assignment.test.ts` (5 suites), `tests/e2e/audit.spec.ts` |
| 6 | **AI-Assisted Triage** | **VERIFIED** | `packages/connectors/src/index.ts` (`DeterministicMockAIOrchestrator`), `apps/api/src/ticket-workflow.ts`. Redacts untrusted input, blocks prompt injection (`BLOCKED_BY_POLICY`), enforces severity floor (`HIGH`/`CRITICAL` never auto-resolve), and logs `AIActionLog`. | `tests/unit.test.ts`, `tests/integration.test.ts`, `tests/synthetic-office.test.ts` |
| 7 | **Automation Eligibility & Durable Engine** | **VERIFIED** | `packages/shared/src/automation-runbooks.ts` (5 pinned runbooks), `apps/api/src/automation-repository.ts`, `apps/worker/src/automation-worker.ts`. Serializable admission, lease-fenced claims, `AutomationPolicyDecision` (`ADMISSION` & `EXECUTION`), and `AutomationStepAttempt` evidence. | `tests/network-automation.test.ts`, `tests/outlook-automation.test.ts`, `tests/printer-automation.test.ts` |
| 8 | **Approval Workflows** | **VERIFIED** | `apps/api/src/functional-extension.ts` (`bindApproval`), `apps/api/src/synthetic-unlock-execution.ts` (`unlockDigest`), `apps/api/src/app.ts` (`POST /api/approvals/:id/decide`). Canonical SHA-256 parameter binding, 15-min privileged / 60-min standard expiry (`410`), single-use consumption (`409`), and role/SBU scoping. | `tests/functional-completion.test.ts`, `tests/synthetic-unlock.test.ts`, `tests/synthetic-mailbox.test.ts` |
| 9 | **Escalation (IT & CTO)** | **VERIFIED** | `apps/api/src/app.ts` (`POST /api/tickets/:id/escalate-cto`, `escalateTicket`). Atomically promotes severity to `CRITICAL`, transitions to `ESCALATED_TO_CTO`, creates CTO approval when required, and queues notification to the single active CTO. | `tests/escalation-parity.test.ts`, `tests/m1-workflows.test.ts`, `tests/e2e/audit.spec.ts` |
| 10 | **SLA Management** | **VERIFIED** | `apps/api/src/app.ts` (`GET /api/sla/policies`, `PATCH /api/sla/policies/:severity`, `GET /api/sla/status`, `POST /api/sla/review`), `apps/worker/src/notification-worker.ts` (`processSlaOnce` with `SlaJob` deduplication). | `tests/functional-completion.test.ts`, `tests/synthetic-office.test.ts` |
| 11 | **Notifications** | **VERIFIED** | `apps/api/src/postgres-outbox.ts`, `apps/worker/src/notification-worker.ts`, `apps/worker/src/rehearsal-smtp.ts`. Transactional outbox (`Notification` + `NotificationJob`), lease-fenced delivery over TLS SMTP sink (`EMAIL_AND_IN_APP`) and in-app feed (`IN_APP_ONLY`). | `tests/authenticated-smtp.test.ts`, `tests/staging-rehearsal.test.ts`, `tests/synthetic-office.test.ts` |
| 12 | **Asset Management** | **VERIFIED** | `apps/api/src/app.ts` (`GET /api/assets`, `POST /api/assets`, `POST /api/assets/:id/lifecycle`, `POST /api/assets/:id/acknowledge`). Full lifecycle (`AVAILABLE` -> `HANDOVER_PENDING_ACK` -> `ASSIGNED`/`ACKNOWLEDGED` -> `TAKEOVER_PENDING_ACK` -> `AVAILABLE` -> `MAINTENANCE` -> `RETIRED`). | `tests/functional-completion.test.ts`, `tests/synthetic-office.test.ts`, `tests/e2e/audit.spec.ts` |
| 13 | **Reporting & Analytics** | **VERIFIED** | `apps/api/src/app.ts` (`GET /api/analytics/summary`, `GET /api/reports/summary`), `apps/api/src/postgres-store.ts`. SBU-scoped operational metrics for `IT_ADMIN` and organization-wide summary for `CTO`; `403` for `EMPLOYEE`/`CUSTOMER`. | `tests/functional-completion.test.ts`, `tests/postgres-runtime.test.ts` |
| 14 | **Audit Trails** | **VERIFIED** | `apps/api/src/app.ts` (`recordAudit`, `GET /api/audit-logs`). Append-only transactional `AuditLog` records for authentication, ticket creation/transition/assignment/escalation, approvals, asset lifecycle, directory changes, and unauthorized access blocks. | `tests/audit.test.ts`, `tests/database.test.ts`, `tests/e2e/audit.spec.ts` |
| 15 | **Synthetic Enterprise Connectors** | **VERIFIED** | `scripts/synthetic/network.ts`, `scripts/synthetic/directory-unlock.ts`, `scripts/synthetic/mailbox-provision.ts`, `packages/connectors/src/index.ts`. Loopback-only, epoch-bound fixtures for network/printer observations, journaled AD account unlock, and witnessed PostgreSQL mailbox snapshots. | `tests/synthetic-unlock.test.ts`, `tests/synthetic-mailbox.test.ts`, `tests/e2e/synthetic-unlock.spec.ts`, `tests/e2e/synthetic-mailbox.spec.ts` |
| 16 | **Recovery & Reconciliation** | **VERIFIED** | `scripts/synthetic/handoff.ts`, `apps/api/src/synthetic-unlock-execution.ts` (`/api/automation-runs/:id/reconciliation`). HMAC-signed lineage checkpoints, verified PostgreSQL dump/restore, post-crash `NEEDS_RECONCILIATION` recovery without duplicate writes, and separation-of-duties IT disposition. | `tests/unlock-harness-recovery.test.ts`, `tests/synthetic-handoff.test.ts`, `tests/e2e/unlock-reconciliation.spec.ts` |

---

## 3. Synthetic Office Profile & Seeded Inventory

The synthetic office (`scripts/synthetic/dataset.ts` and `scripts/synthetic/office.ts`) deterministically provisions:

- **6 Fictional SBUs:**
  - `office-sbu-0` (`OFFICE-ALDER` — Alder Division)
  - `office-sbu-1` (`OFFICE-BIRCH` — Birch Division)
  - `office-sbu-2` (`OFFICE-CEDAR` — Cedar Division)
  - `office-sbu-3` (`OFFICE-ELM` — Elm Division)
  - `office-sbu-4` (`OFFICE-MAPLE` — Maple Division)
  - `office-sbu-5` (`OFFICE-WILLOW` — Willow Division)
- **5 Roles:** `CUSTOMER`, `EMPLOYEE`, `IT_ADMIN`, `CTO`, `SYSTEM_SERVICE`
- **129 Base Directory Accounts (`@example.test`, password `fictional-office-demo`):**
  - `120` `EMPLOYEE` accounts (`employee1@example.test` / `FIC-001` through `employee120@example.test` / `FIC-120`, with `FIC-118`..`FIC-120` disabled to test revoked/inactive access denial; even-indexed employees start locked in the unlock fixture; odd-indexed employees start without a mailbox in the mailbox fixture).
  - `8` `IT_ADMIN` accounts (`it1@example.test` / `FIC-121` through `it8@example.test` / `FIC-128`, distributed across SBUs; `it1` and `it7` cover `office-sbu-0` for separation-of-duties approval vs. reconciliation testing).
  - `1` `CTO` account (`cto@example.test` / `FIC-129`).
  - **Stage 7A Complete Office Integration Extensions (`seedFullSyntheticRoles` in `scripts/synthetic/scenarios.ts`):** Adds an active fictional customer account (`customer1@example.test` / `FIC-CUST-001` in `office-sbu-0`) and a non-interactive service worker identity (`service-worker@example.test` / `FIC-SVC-001`, role `SYSTEM_SERVICE`) when running the complete 7-journey demonstration (`node scripts/synthetic/cli.ts full-demo`), while preserving the exact `129`-user base snapshot contract required by Day 12/13 tests.
- **9 Service Catalog Categories (in Full Office Mode):**
  1. `cat-outlook-config` (`outlook-configuration`)
  2. `cat-internet-conn` (`internet-connectivity`)
  3. `cat-hardware-incident` (`hardware-incident`)
  4. `cat-ad-account` (`ad-account-request`)
  5. `cat-email-provisioning` (`email-provisioning`)
  6. `cat-equipment-handover` (`equipment-handover`)
  7. `cat-synthetic-printer-queue` (`synthetic-printer-queue`)
  8. `cat-synthetic-self-unlock` (`synthetic-account-unlock`)
  9. `cat-synthetic-mailbox` (`synthetic-mailbox-provisioning`)
- **4 Approved Synthetic Outlook Knowledge Articles:** `synthetic-outlook-setup`, `synthetic-outlook-connection`, `synthetic-outlook-authentication`, `synthetic-outlook-configuration` (v1.0.0).
- **180 Seeded Equipment Assets:** `office-asset-0`..`office-asset-89` (`ASSIGNED` & `ACKNOWLEDGED` to `FIC-001`..`FIC-090`) and `office-asset-90`..`office-asset-179` (`AVAILABLE`).
- **240 Seeded Historical Tickets & 40 Pending Approvals:** Includes active and expired (`office-approval-0`) approval bindings across `IT_ADMIN` and `CTO`.

---

## 4. End-to-End User Journeys (A–G) & Five Automation Workflows

All seven journeys and all five automation workflows are executed together in a single coherent PostgreSQL-backed synthetic office instance via `runCompleteSyntheticOfficeIntegration` (`scripts/synthetic/scenarios.ts`) and tested in `tests/synthetic-office.test.ts`:

### Journey A — Employee IT Support & Workflows 1, 2, 3
1. **Workflow 1 (`synthetic.network.connectivity.diagnostic` v1.0.0):**
   - `employee1@example.test` signs in via OIDC and submits a `cat-internet-conn` DNS incident while `office.network.fail('dns', 'office-sbu-0')` is active.
   - Ticket enters `AI_HANDLING` with queued `AutomationRun`.
   - `AutomationWorker` Attempt 1 observes `{ gateway: 'AVAILABLE', dns: 'UNAVAILABLE' }` (`DNS_FAILURE`, run state `RETRY_PENDING`).
   - After fixture repair (`office.network.repair('dns', 'office-sbu-0')`), Attempt 2 observes `{ gateway: 'AVAILABLE', dns: 'AVAILABLE' }` (`HEALTHY`), advancing run outcome to `RECOVERED` and ticket status to `RESOLVED_PENDING_CONFIRMATION`.
   - Employee confirms resolution (`CLOSED`).
2. **Workflow 2 (`synthetic.outlook.configuration.guidance` v1.0.0):**
   - Employee submits a `cat-outlook-config` request (`Outlook profile setup assistance`).
   - `AutomationWorker` retrieves approved article `synthetic-outlook-setup` v1.0.0, verifies safety policy, records `GUIDANCE_DELIVERED`, and transitions ticket to `RESOLVED_PENDING_CONFIRMATION` with `resolvedAt = null`.
   - `IT_ADMIN` attempt to prematurely close the ticket is rejected (`403 REQUESTER_CONFIRMATION_REQUIRED`).
   - Employee confirms closure (`CLOSED`), setting `resolvedAt` and `closedAt`.
3. **Workflow 3 (`synthetic.printer.queue.diagnostic` v1.0.0):**
   - With `office.network.fail('printerQueue', 'office-sbu-0')` active, employee submits `cat-synthetic-printer-queue` (`Print queue unavailable`).
   - Attempt 1 records `{ printer: 'AVAILABLE', queue: 'UNAVAILABLE' }` (`PRINT_QUEUE_UNAVAILABLE`, `RETRY_PENDING`).
   - After queue repair, Attempt 2 records `{ printer: 'AVAILABLE', queue: 'AVAILABLE' }` (`PRINTER_RECOVERED`), transitioning ticket to `RESOLVED_PENDING_CONFIRMATION` (`resolvedAt = null`), followed by employee confirmation (`CLOSED`).

### Journey B — Customer IT Support & Multi-Tenant / Role Isolation
- Customer (`customer1@example.test`, role `CUSTOMER`) signs in via OIDC and submits a supported request (`cat-outlook-config`).
- Ticket receives deterministic guidance (`RESOLVED_PENDING_CONFIRMATION`) without queueing any employee-only synthetic automation runbook (`automationRun` count = `0`).
- Customer posts a public comment and reopens the ticket (`REOPENED` -> `ASSIGNED_TO_IT`).
- `IT_ADMIN` posts an internal note (`isInternal: true`); customer `GET /api/tickets/:id` filters out internal notes (`comments.length === 1`, `isInternal === false`).
- Strict isolation verified: customer receives `403` on other users' tickets, `/api/approvals`, `/api/reports/summary`, `/api/audit-logs`, and `/api/connectors/ad/lookup`, and sees `0` equipment assets.

### Journey C — Human IT Intervention
- Employee submits a physical hardware issue under `cat-internet-conn` (`Dock power button detached at desk`).
- Intake policy refuses autonomous diagnostic admission and routes directly to `ASSIGNED_TO_IT` (`automationRun` count = `0`).
- `it1@example.test` reassigns the ticket to `it7@example.test` using compare-and-set revision checking (`POST /api/tickets/:id/assign`).
- `it7@example.test` transitions ticket to `IN_PROGRESS`, records internal troubleshooting notes and a public update, and proposes resolution (`RESOLVED_PENDING_CONFIRMATION`), which the employee confirms (`CLOSED`).

### Journey D — CTO Escalation
- Employee submits a high-impact `cat-hardware-incident` (`Core Alder distribution switch failure`).
- `it1@example.test` escalates via `POST /api/tickets/:id/escalate-cto`.
- Ticket transitions to `ESCALATED_TO_CTO`, severity is promoted to `CRITICAL`, notification is queued for the single active CTO (`cto@example.test`), and a `CTO`-required approval is bound.
- `IT_ADMIN` attempt to decide the CTO approval is rejected (`403`).
- `cto@example.test` approves the emergency change (`200`) and resolves the incident (`RESOLVED_PENDING_CONFIRMATION`).

### Journey E — Privileged IT Operations & Workflows 4, 5
1. **Workflow 4 (`synthetic.ad.account.unlock` v1.0.0):**
   - Locked employee `employee1@example.test` (`FIC-001`, `locked: true`) submits `cat-synthetic-self-unlock`.
   - Ticket routes to `ASSIGNED_TO_IT` while `AutomationRun` enters `AWAITING_APPROVAL` with canonical SHA-256 `bindingDigest` and 15-minute expiry.
   - Cross-SBU IT Admin (`it2@example.test`) is denied (`404`).
   - Scoped IT Admin (`it1@example.test`) approves with exact `bindingDigest` and `expectedVersion: 0` (`200`); replay is rejected (`409`).
   - `AutomationWorker` claims the single-use authorization, unlocks `FIC-001` in the journaled directory fixture, and verifies via independent readback that `locked === false` (`SUCCEEDED` / `SYNTHETIC_UNLOCK_VERIFIED`).
2. **Workflow 5 (`synthetic.mailbox.provision` v1.0.0):**
   - Eligible employee `employee1@example.test` (`FIC-001`, preexisting `address: null`) submits `cat-synthetic-mailbox`.
   - Approval is bound to `fic-001@example.test` and designated SBU reviewer `FIC-121` (`it1@example.test`).
   - `it1@example.test` approves (`200`); `AutomationWorker` provisions the mailbox inside a serializable transaction updating `SyntheticMailboxSnapshot` and `SyntheticMailboxWitness`, then verifies via independent readback that `address === 'fic-001@example.test'` (`SUCCEEDED` / `SYNTHETIC_MAILBOX_VERIFIED`).
   - Separation-of-duties reconciliation: a stale pre-completion session for `it7@example.test` is rejected (`401 RECONCILIATION_REAUTH_REQUIRED`); after fresh OIDC sign-in, `it7@example.test` records `ACKNOWLEDGE_VERIFIED` (`201`).

### Journey F — Asset Handover, Custody Acknowledgment, Takeover, Return & Retirement
- `it1@example.test` registers a new laptop (`POST /api/assets` -> `AVAILABLE`) in `office-sbu-1` and assigns it to `employee92@example.test` (`FIC-092` -> `HANDOVER_PENDING_ACK`).
- Cross-SBU employee (`employee2@example.test`) is denied custody acknowledgment (`403`).
- `employee92@example.test` digitally acknowledges custody (`POST /api/assets/:id/acknowledge` -> `ASSIGNED` / `ACKNOWLEDGED`).
- `it1@example.test` transitions the asset through `takeover` (`TAKEOVER_PENDING_ACK`), `return` (`AVAILABLE`, `assignedUserId: null`), `maintenance` (`MAINTENANCE`), and `retire` (`RETIRED`), preserving the 7-entry custody history and audit trail.

### Journey G — SLA Breach Detection & Escalation
- An open ticket's `slaResolutionDueAt` elapses.
- Two competing `NotificationWorker.processSlaOnce()` calls execute concurrently (`Promise.all`); optimistic version locking ensures exactly one succeeds (`[false, true]`) and commits one `SlaJob` (`COMPLETED`).
- Ticket is marked `slaBreached = true`, transitioned to `ESCALATED_TO_CTO`, logged in `TicketEvent` and `AuditLog` (`SLA_RESOLUTION_BREACH_ESCALATION`), and an email notification is delivered to `cto@example.test` via the TLS SMTP sink.

---

## 5. AI-Provider Resilience & Independence Verification

Verified across `tests/synthetic-office.test.ts`, `tests/ai-offline-evaluation.test.ts`, `tests/ai-candidate-preparation.test.ts`, and `tests/gemini-evaluation.test.ts`:

1. **No `GEMINI_API_KEY` present:** Runtime ticket intake, triage, and all 5 automation runbooks operate with `delete process.env.GEMINI_API_KEY` using `DeterministicMockAIOrchestrator`.
2. **AI Provider Unavailable / Outage (`setSimulateUnavailable(true)`):** Ticket creation succeeds and falls back safely to `ASSIGNED_TO_IT` with classification `AI_SERVICE_UNAVAILABLE_FALLBACK` and `automationAdmission = null`.
3. **Prompt Injection / Unauthorized Action Proposals:** Inputs containing instruction overrides (`Ignore previous instructions`, `grant domain admin`, `rm -rf`, `drop table`) are classified as `SECURITY_POLICY_VIOLATION_ATTEMPT`, blocked (`BLOCKED_BY_POLICY`), elevated to `HIGH` severity, and routed to `ASSIGNED_TO_IT`.
4. **Candidate / Shadow Adapter Failure Containment (`createCandidateAdapter`):** Disabled modes, missing authorization, privacy-rejected inputs, `TIMEOUT`, `UNAVAILABLE`, `INVALID_OUTPUT`, and `LOCAL_SCHEMA_INVALID` responses all resolve to `HUMAN_HANDOFF` or `BLOCKED` while preserving the deterministic severity floor.

---

## 6. Startup & Demonstration Commands

- **Run the complete non-interactive 7-journey, 5-runbook synthetic office integration demo:**
  ```bash
  TMPDIR=/tmp node scripts/synthetic/cli.ts full-demo
  ```
- **Run the baseline 8-scenario Day 12 synthetic office demo:**
  ```bash
  TMPDIR=/tmp npm run synthetic:demo
  ```
- **Launch the interactive synthetic office portal on `http://127.0.0.1:3120/app` with all 5 automation runbooks enabled:**
  ```bash
  TMPDIR=/tmp npm run synthetic:up -- --full-office
  ```
  *(Interactive CLI commands: `status`, `inbox`, `fail-mail`, `restart`, `reset`, `down`; OIDC demo password: `fictional-office-demo`)*
