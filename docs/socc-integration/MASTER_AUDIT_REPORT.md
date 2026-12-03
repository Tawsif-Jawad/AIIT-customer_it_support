# 1. MASTER_AUDIT_REPORT — Complete AIIT + SOCC System Audit

- **Date:** 2026-11-24
- **Application A (AIIT):** `/Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System` (Branch: `development`, HEAD: `7da3321e13567f564f14b8e823baed3863cae58f`)
- **Application B (SOCC):** `/Users/tawsifjawad/Documents/Work/synthetic-office-control-center` (Version: `1.0.0-rc.1`)
- **Deliverable Artifacts Directory:** `/Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/docs/socc-integration/`

---

## 1. Executive Summary

Both **AIIT** (AI-Powered Enterprise IT Support and Management System) and **SOCC** (Synthetic Office Control Center) were audited from source code, runtime processes, persistence stores, and live HTTP/protocol execution—not merely from historical documentation.

### Key Audit Findings
1. **Why the previously observed AIIT dashboard showed `SBU-CORP`, 4 tickets, and `REQ-2026-1004 — Net problem` (Phase 2 Root Cause Confirmed):**
   - `bridge/run.mjs` in SOCC contained a hardcoded git SHA check:
     ```js
     const baseline = 'ebc0ca1de7405cc3cc6ee8374ba804105750711e';
     if (execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim() !== baseline)
       throw Error('AIIT baseline differs; review the bridge against your current checkout before running.');
     ```
   - Because AIIT `development` had advanced 24–25 commits past `ebc0ca1de7405cc3cc6ee8374ba804105750711e` (through Stages 4B, 5, 5B, 6A, 6B.1, 6B.2, 6B.2R, 6B.2R.1, 6B.2R.2, and 7A to `7da3321e13567f564f14b8e823baed3863cae58f`), `sh bridge/start-connected.sh` exited immediately with code `1` before calling `startOffice(3120, true)`.
   - In addition, `bridge/start-connected.sh` used `env -i` without passing `TMPDIR=/tmp`, which on macOS causes disposable PostgreSQL Unix domain socket paths under `/var/folders/...` to exceed the 104-byte `SUN_LEN` limit.
   - As a result, the connected 6-SBU / 129-user / 240-ticket synthetic office (`OFFICE-ALDER`..`OFFICE-WILLOW`, `FIC-2026-1001`..`1240`) was not running when the earlier dashboard was inspected; instead, the default JSON development seed (`createInitialSeedState()` in `apps/api/src/store.ts`, which seeds `SBU-CORP`, `SBU-TECH`, `SBU-FIN` and 3 seed tickets plus 1 user-created ticket `REQ-2026-1004`) was observed.
2. **Bridge & Diagnostic/Repair Gap (Phases 3–4):**
   - SOCC's original `bridge/bridge.mjs` was an intake-and-verification-only bridge: it mapped all SOCC incidents to 4 coarse proxy categories, never queried SOCC's diagnostic endpoints (`probes()`, `directoryCheck()`, `mailCheck()`), never mapped SOCC employee IDs (`employee-001`..`employee-1000`) to AIIT synthetic employee profiles (`FIC-001`..`FIC-117`) and SBUs (`OFFICE-ALDER`..`OFFICE-WILLOW`), and never invoked `socc.repair(incidentId, action)` even for low-risk eligible incidents or approved actions.
   - Furthermore, `bridge/bridge.mjs` re-polled already-resolved and closed tickets on every 3-second tick, which under sustained multi-incident runs exhausted AIIT's 250 req/60s rate limit (`HTTP 429`).
3. **SOCC Infrastructure Realism vs. Logical Simulation (Phase 5):**
   - **Genuine Loopback Protocol Services in SOCC (`lab.mjs`):**
     - **DNS (`dgram` UDP4 responder on `127.0.0.1:<ephemeral>`):** Responds to actual RFC 1035 UDP DNS A-record queries for `office.test` (`127.0.0.1`), and drops packets when `dns-fail`, `internet-off`, or `power` faults are active.
     - **SMTP (`net` TCP server on `127.0.0.1:<ephemeral>`):** Speaks real SMTP greeting (`220 SOCC test mail`), `EHLO`/`HELO`, `NOOP`, and `QUIT`, and returns `421 Lab mail unavailable` when `mail-send` or `power` faults are active.
   - **Genuine Protocol & Database Services in AIIT (`scripts/synthetic/office.ts`):**
     - **Disposable PostgreSQL (`postgres (PostgreSQL) 18.6`):** Real relational database with 15 Prisma migrations, serializable transactions, triggers (`revoke_changed_identity_sessions`, `advance_ticket_floor`), durable `AutomationRun`/`NotificationJob`/`SlaJob` queues, and `pg_dump`/`psql` snapshot restore.
     - **Loopback OIDC Provider (`tests/support/oidc-issuer.ts`):** Real HTTP Authorization Code + PKCE (`S256`) + `state` + `nonce` + RS256 JWKS identity provider.
     - **TLS SMTP Rehearsal Sink (`tests/support/staging-transport.ts`):** Real X.509 TLS-verified SMTP sink receiving all outbound `@example.test` notifications.
   - **Logical / State-Based Simulations:** Wi-Fi, DHCP, VPN, workstation disk/app/updates, printer queues, file/backup/database servers, power, and virtual directory/mailbox checks in SOCC are deterministic in-memory/JSON state models rather than full OS/hypervisor network stacks.

---

## 2. Application A (AIIT) Audit Summary

- **Architecture:** Monorepo (`apps/api`, `apps/worker`, `apps/web`, `packages/shared`, `packages/connectors`, `scripts/synthetic`, `scripts/ai`).
- **Storage Modes:** Dual storage—JSON file store (`EnterpriseDataStore`) for lightweight unit/dev tests and PostgreSQL (`PostgresRequestStore` + Prisma) for the synthetic office and staging rehearsal.
- **AI Orchestration:** `DeterministicMockAIOrchestrator` (`policy-governed-mock-v1 (NON-LIVE SIMULATION)`) is the active runtime engine. Candidate Gemini evaluation (`scripts/ai/gemini-evaluation.ts`) is strictly isolated, offline/evaluation-only, and disabled at runtime so zero external API calls or charges occur.
- **Automation Engine:** 5 durable PostgreSQL-backed runbooks (`synthetic.network.connectivity.diagnostic`, `synthetic.outlook.configuration.guidance`, `synthetic.printer.queue.diagnostic`, `synthetic.ad.account.unlock`, `synthetic.mailbox.provision`).

---

## 3. Application B (SOCC) Audit Summary

- **Architecture:** Zero-dependency Node.js (`>=22`) ES module application (`server.mjs`, `office.mjs`, `lab.mjs`, `scenarios.mjs`, `public/*`, `bridge/*`, `scripts/*`).
- **Storage:** Atomic JSON persistence (`data/state.json` via `.tmp` write + `renameSync`), single-writer PID lock (`data/writer.lock`), and local archives (`data/archives/<uuid>.json`).
- **Authentication & Security:** Separate 32+ byte hex tokens for operator UI (`data/operator-token`, verified via `timingSafeEqual` in `X-SOCC-Operator-Token` + `X-SOCC-Operator: 1` + same-origin check) and integration clients (`data/integration-token`, `Authorization: Bearer <token>`).
- **Blind Evaluation Guarantee:** `GET /api/integration/observations` strips `key`, `title`, and `action` (`view()` in `server.mjs`), exposing only `{ id, category, target, symptom, signal, status, impact, createdAt, resolvedAt, affectedEmployees, complaint, escalation }`.
