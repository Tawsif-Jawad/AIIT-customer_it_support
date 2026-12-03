# 3. FEATURE_COMPLETION_MATRIX — AIIT, SOCC, and Integration Capabilities

- **Date:** 2026-11-24

---

## 1. AIIT Feature Matrix (Application A)

| Feature / Subsystem | Classification | Implementation & Verification Status | Source & Test Evidence |
| --- | --- | --- | --- |
| **OIDC Code+PKCE Authentication & Sessions** | **Functional (Real Protocol)** | RS256 JWKS verification, `S256` PKCE, `state`, `nonce`, opaque `HttpOnly; SameSite=Strict` cookies, CSRF tokens, immediate revocation trigger. | `apps/api/src/enterprise-auth.ts`, `tests/oidc-security.test.ts` (21/21), `tests/e2e/oidc.spec.ts` |
| **Role-Based Access Control (RBAC) & SBU Isolation** | **Functional** | 5 roles (`CUSTOMER`, `EMPLOYEE`, `IT_ADMIN`, `CTO`, `SYSTEM_SERVICE`), 6 SBUs (`OFFICE-ALDER`..`OFFICE-WILLOW`), strict resource-level `403`/`404` enforcement. | `packages/shared/src/index.ts`, `tests/security.test.ts`, `tests/isolation.test.ts` |
| **Ticket Management & Monotonic Numbering** | **Functional** | Dynamic `formSchema` validation, PII/secret redaction, `REQ-YYYY-NNNN` / `INC-YYYY-NNNN` sequence floor trigger. | `apps/api/src/ticket-workflow.ts`, `tests/m1-workflows.test.ts` |
| **Compare-and-Set IT Ticket Assignment** | **Functional** | Optimistic `expectedAssigneeId` + `expectedRevision` check, inactive assignee detection, audit trail, and notification. | `apps/api/src/app.ts`, `tests/day7-assignment.test.ts` |
| **AI Triage & Policy Engine (`DeterministicMockAIOrchestrator`)** | **Functional (Deterministic Rule/KB Engine)** | Secret redaction, prompt-injection blocking (`BLOCKED_BY_POLICY`), severity floor enforcement, KB matching, outage fallback. | `packages/connectors/src/index.ts`, `tests/unit.test.ts` |
| **Live Gemini LLM Runtime Provider** | **Disabled by Policy (Offline Evaluation Only)** | Offline/evaluation adapter tested on Gemini Free Tier in Stage 6B.2R.2; kept disabled at runtime per owner decision (`USD 0` spend). | `scripts/ai/gemini-evaluation.ts`, `tests/gemini-evaluation.test.ts` |
| **5 Durable Synthetic Automation Runbooks** | **Functional (PostgreSQL + Fixture Backed)** | Network diagnostics, Outlook KB guidance, Printer queue diagnostics, Approval-gated AD account unlock, Approval-gated Mailbox provisioning. | `apps/worker/src/automation-worker.ts`, `tests/network-automation.test.ts`, `tests/synthetic-mailbox.test.ts` |
| **Human Approval Binding & Separation of Duties** | **Functional** | Canonical SHA-256 `bindingDigest`, 15-min/60-min expiry (`410`), single-use consumption (`409`), fresh-session second-admin reconciliation (`201`). | `apps/api/src/synthetic-unlock-execution.ts`, `tests/synthetic-unlock.test.ts` |
| **CTO Escalation & Governance** | **Functional** | Atomic promotion to `CRITICAL` and `ESCALATED_TO_CTO`, single active CTO notification, CTO-required approval gate. | `apps/api/src/app.ts`, `tests/escalation-parity.test.ts` |
| **SLA Deadlines & Competing Worker Breach Escalation** | **Functional** | Response/resolution deadlines, `SlaJob` deduplication under concurrent workers, automatic CTO escalation on resolution breach. | `apps/worker/src/notification-worker.ts`, `tests/functional-completion.test.ts` |
| **Equipment Asset Inventory & Custody Lifecycle** | **Functional** | Register, assign, employee handover acknowledgment, takeover, return, maintenance, and retirement with immutable custody history. | `apps/api/src/app.ts`, `tests/functional-completion.test.ts` |
| **Transactional Outbox & TLS SMTP Delivery** | **Functional (Real TLS SMTP Sink)** | `Notification` + `NotificationJob` outbox delivered over verified X.509 TLS to local rehearsal SMTP server. | `apps/worker/src/rehearsal-smtp.ts`, `tests/authenticated-smtp.test.ts` |

---

## 2. SOCC Feature Matrix (Application B)

| Feature / Subsystem | Classification | Implementation & Verification Status | Source & Test Evidence |
| --- | --- | --- | --- |
| **Virtual Office Builder & Saved Profiles** | **Functional** | `1–1000` employees, `1–10` business units, `1–10` departments/unit, up to 20 saved profiles, logical topology & inventory filter. | `office.mjs`, `server.test.mjs`, `scripts/verify-browser-uat.mjs` |
| **28 IT Fault Catalog & Scoped Injection** | **Functional** | 28 fault scenarios across 8 categories (`Network`, `Email`, `Identity`, `Computers`, `Servers`, `Assets`, `Security`, `Facilities`) with `individual`, `department`, and `office` scopes. | `scenarios.mjs`, `office.mjs`, `scripts/verify-all-28-scenarios.mjs` |
| **Loopback UDP DNS Responder (`office.test`)** | **Functional (Real UDP Protocol)** | Real RFC 1035 UDP DNS responder on `127.0.0.1:<port>`; drops queries when `dns-fail`, `internet-off`, or `power` is active. | `lab.mjs`, `server.test.mjs` |
| **Loopback TCP SMTP Fixture** | **Functional (Real TCP Protocol Greeting)** | Real TCP SMTP server (`220`, `EHLO`/`HELO`, `NOOP`, `QUIT`); returns `421` when `mail-send` or `power` is active. | `lab.mjs`, `server.test.mjs` |
| **Directory, Mailbox & Other Infrastructure Faults** | **Simulated (Deterministic State Model)** | Virtual directory (`available`/`locked`/`password-expired`/`unavailable`), virtual mailbox (`canSend`/`canReceive`), and device state models. | `server.mjs`, `office.mjs` |
| **Blinded Integration API & Answer-Key Hiding** | **Functional** | Separate 32+ char bearer token; strips `key`, `title`, and `action` from `/api/integration/observations`. | `server.mjs`, `bridge/bridge.test.mjs` |
| **Independent Recovery Verification & Claim Mismatch Tracking** | **Functional** | Combines incident state + live UDP DNS / TCP SMTP probes; records `claim_mismatch` when resolution is claimed while unverified. | `server.mjs`, `server.test.mjs` |
| **Multi-Fault Scenario Builder & Seeded Automation** | **Functional** | Save/run combined multi-fault scenarios; seeded LCG PRNG complaint generator with emergency stop (`paused`). | `office.mjs`, `server.mjs` |
| **English & Bangla (`bn`) Localization & Mobile UI** | **Functional** | Complete English and Bangla translations for all static UI strings and all 28 scenarios; responsive down to `390px` width. | `public/i18n.js`, `ui.test.mjs`, `scripts/verify-browser-uat.mjs` |

---

## 3. AIIT–SOCC Bridge & Autonomous Repair Matrix

| Capability | Classification | Implementation & Verification Status | Source & Test Evidence |
| --- | --- | --- | --- |
| **Blinded Incident Delivery & Marker Deduplication** | **Functional** | Maps each SOCC incident UUID to `[SOCC:<UUID>]` in AIIT; zero duplicate tickets across retries and restarts. | `bridge/bridge.mjs`, `scripts/verify-all-28-scenarios.mjs` |
| **Employee, Device & SBU Identity Mapping** | **Functional** | Maps SOCC `employee-001`..`1000` and devices to AIIT active synthetic employees (`FIC-001`..`FIC-117`) and SBUs (`OFFICE-ALDER`..`OFFICE-WILLOW`). | `bridge/bridge.mjs` (`resolveEmployeeIdentity`) |
| **Blinded 28-Scenario Diagnostic Classifier** | **Functional** | Classifies all 28 scenarios (`28/28`, `100%`) using only blinded symptoms, signals, categories, targets, and SOCC diagnostic probes. | `bridge/bridge.mjs` (`classifyBlindedObservation`), `scripts/verify-all-28-scenarios.mjs` |
| **False-Resolution Proposal Rejection** | **Functional** | Automatically rejects unverified `RESOLVED_PENDING_CONFIRMATION` proposals via AIIT's `REOPENED` transition -> `ASSIGNED_TO_IT`. | `bridge/bridge.mjs`, `bridge/bridge.test.mjs` |
| **Autonomous Low-Risk Repair Execution (10/10 Eligible Scenarios)** | **Functional** | Executes allowlisted SOCC repairs (`restart-gateway`, `restart-dns`, `renew-lease`, `reconnect-wifi`, `restart-mail`, `reconnect-mail-client`, `restart-application`, `restart-print-queue`, `restart-file-service`) and verifies recovery. | `bridge/bridge.mjs`, `scripts/verify-all-28-scenarios.mjs` |
| **Approval-Gated Privileged Repair (`restart-directory`)** | **Functional** | Holds `restart-directory` until an authorized `IT_ADMIN`/`CTO` approves the bound approval in AIIT, then executes and verifies recovery. | `bridge/bridge.mjs`, `bridge/bridge.test.mjs`, `scripts/verify-all-28-scenarios.mjs` |
| **Unified Operator Control CLI (`socc-aiit-ctl.sh`)** | **Functional** | Single script providing `start`, `stop`, `status`, `health`, `open-socc`, `open-aiit`, `logs`, and `reset`. | `bridge/socc-aiit-ctl.sh` |
