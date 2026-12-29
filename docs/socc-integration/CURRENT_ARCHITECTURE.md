# 2. CURRENT_ARCHITECTURE — Integrated AIIT + SOCC Architecture

- **Date:** 2026-11-24
- **Application A (AIIT):** `/Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System`
- **Application B (SOCC):** `/Users/tawsifjawad/Documents/Work/synthetic-office-control-center`

---

## 1. Architectural Independence & Boundary Design

**AIIT** and **SOCC** operate as two strictly independent applications with separate codebases, separate process lifecycles, separate persistence stores, and separate browser user interfaces:

```mermaid
flowchart LR
  subgraph SOCC["SOCC — Synthetic Office Control Center (127.0.0.1:7070)"]
    SOCC_UI["Operator UI (EN / BN)\npublic/index.html, app.js, workspace.js"]
    SOCC_API["HTTP Server (server.mjs)\nOperator API (/api/*)\nIntegration API (/api/integration/*)"]
    SOCC_OFFICE["Virtual Office Engine (office.mjs)\n1-1000 Employees, 1-10 SBUs, 28 Scenarios"]
    SOCC_LAB["Loopback Protocol Fixtures (lab.mjs)\nUDP DNS (office.test)\nTCP SMTP (220/421)"]
    SOCC_STATE["Atomic JSON State (data/state.json)\n+ writer.lock + archives/"]
    SOCC_UI --> SOCC_API
    SOCC_API --> SOCC_OFFICE
    SOCC_API --> SOCC_LAB
    SOCC_API --> SOCC_STATE
  end

  subgraph BRIDGE["Integration Bridge & Diagnostic/Repair Adapter (bridge/*)"]
    BR_CTL["Unified Controller (socc-aiit-ctl.sh / start-connected.sh)"]
    BR_CORE["Blinded Intake, Diagnosis & Repair Loop (bridge.mjs)"]
    BR_SESSION["OIDC + CSRF Session Client (aiit-session.mjs)"]
    BR_REPORT["Operator Correlation Report (data/aiit-bridge-report.json)"]
    BR_CTL --> BR_CORE
    BR_CORE --> BR_SESSION
    BR_CORE --> BR_REPORT
  end

  subgraph AIIT["AIIT — Enterprise IT Support System (127.0.0.1:3120/app)"]
    AIIT_WEB["Role-Aware Portal (apps/web/src/server.ts)\nEMPLOYEE / CUSTOMER / IT_ADMIN / CTO"]
    AIIT_API["Transactional REST API (apps/api/src/app.ts)\nRBAC, SBU Isolation, Approvals, SLA, Assets"]
    AIIT_AI["DeterministicMockAIOrchestrator\n+ Policy Engine + Tool Registry"]
    AIIT_WORKER["Durable Workers (apps/worker/src/*)\nAutomationWorker (5 Runbooks)\nNotificationWorker (SLA + Outbox)"]
    AIIT_PG["Disposable PostgreSQL 18.6\n15 Migrations + Serializable Tx + Triggers"]
    AIIT_OIDC["Loopback OIDC Code+PKCE Issuer\n+ TLS Rehearsal SMTP Sink"]
    AIIT_WEB --> AIIT_API
    AIIT_API --> AIIT_AI
    AIIT_API --> AIIT_PG
    AIIT_WORKER --> AIIT_PG
    AIIT_API --> AIIT_OIDC
    AIIT_WORKER --> AIIT_OIDC
  end

  BR_CORE -- "Bearer data/integration-token\nObservations / Probes / Actions / Verify" --> SOCC_API
  BR_SESSION -- "Signed OIDC Session + X-CSRF-Token\nTickets / Transitions / Approvals" --> AIIT_WEB
```

---

## 2. Component Inventory

### Application A — AIIT (`/Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System`)
- **Frontend (`apps/web/src/server.ts`, `apps/web/public/portal.js`, `apps/web/public/design.css`):**
  - Loopback-proxied web server with nonce-enforced Content Security Policy (`default-src 'none'`, `script-src 'self' 'nonce-...'`).
  - Role-specific views for `EMPLOYEE`, `CUSTOMER`, `IT_ADMIN`, and `CTO`.
- **Backend API (`apps/api/src/app.ts`, `apps/api/src/ticket-workflow.ts`, `apps/api/src/enterprise-auth.ts`):**
  - Enforces OIDC Code+PKCE authentication, CSRF + `Origin` verification, per-bucket rate limiting (`abuse-control.ts`), SBU isolation, compare-and-set ticket assignment, canonical SHA-256 approval parameter binding (`bindApproval`, `unlockDigest`), SLA breach review, and asset custody lifecycle.
- **Database (`apps/api/prisma/schema.prisma`, `apps/api/src/postgres-store.ts`, `apps/api/src/postgres-runtime.ts`):**
  - PostgreSQL 18.6 running on an isolated UNIX socket (`/tmp/aiit-day5-*`) with 15 schema migrations, serializable transaction isolation, and triggers (`revoke_changed_identity_sessions`, `advance_ticket_floor`).
- **Workers & Automation (`apps/worker/src/automation-worker.ts`, `apps/worker/src/notification-worker.ts`, `apps/api/src/automation-repository.ts`):**
  - 5 synthetic automation runbooks (`synthetic.network.connectivity.diagnostic`, `synthetic.outlook.configuration.guidance`, `synthetic.printer.queue.diagnostic`, `synthetic.ad.account.unlock`, `synthetic.mailbox.provision`).
  - Durable outbox and SLA worker delivering notifications to a TLS-verified SMTP sink.

### Application B — SOCC (`/Users/tawsifjawad/Documents/Work/synthetic-office-control-center`)
- **Backend & Office Simulator (`server.mjs`, `office.mjs`, `scenarios.mjs`):**
  - Configurable virtual offices (`1–1000` employees, `1–10` business units, `1–10` departments per unit), saved office profiles, 28 fault scenarios across 8 categories, custom multi-fault scenario runner, and seeded PRNG automatic complaint generator.
- **Protocol Lab (`lab.mjs`):**
  - Real loopback UDP DNS responder (`office.test` -> `127.0.0.1`) and real loopback TCP SMTP server (`220` / `250` / `421`).
- **Integration Bridge (`bridge/run.mjs`, `bridge/bridge.mjs`, `bridge/aiit-session.mjs`, `bridge/start-connected.sh`, `bridge/socc-aiit-ctl.sh`):**
  - Polls blinded SOCC observations (`GET /api/integration/observations`), correlates each incident UUID via `[SOCC:<UUID>]` title marker, maps SOCC employees to AIIT synthetic employees and SBUs, runs SOCC diagnostics (`probes()`, `directoryCheck()`, `mailCheck()`), rejects unverified AI resolution proposals (`REOPENED`), executes authorized low-risk or human-approved repairs (`POST /api/integration/actions`), and verifies recovery via `POST /api/integration/verify`.
