# 06 — Mailbox-to-Ticket Readiness, 07 — Reliability & Resilience, and 08 — Security & Isolation Assessment

**Date:** 2026-12-01  
**Evidence Files:**
- [phase6-mailbox-fixture-verification.json](evidence/phase6-mailbox-fixture-verification.json)
- [01-socc-and-aiit-integration-suites.log](logs/01-socc-and-aiit-integration-suites.log)
- [final-integrity-and-service-check.json](../socc-3.0-milestone-closure/evidence/final-integrity-and-service-check.json)

---

## 1. Phase 6 — Mailbox-to-Ticket Synthetic Email Readiness

Codex owns AIIT's inbound mailbox-to-ticket ingestion service (not yet implemented in `apps/api/src/`). SOCC 3.0's synthetic TLS mail infrastructure (`10.220.22.2`, SMTPS `:1465` / IMAPS `:1993`) was independently verified to support all required test fixtures without building a competing ingestion engine:

| Mailbox-to-Ticket Test Requirement | SOCC 3.0 Fixture Readiness | Integrated AIIT Ingestion Status | Measured Evidence |
|---|---|---|---|
| Incoming employee support emails | **PASS** | **BLOCKED** *(pending Codex ingestion)* | `POST /v3/router send-mail` (`employee-003 → employee-001`, `phase6-support-req-001`) `200 OK`, stored in Maildir |
| Reply correlation with existing tickets | **PASS** | **BLOCKED** *(pending Codex ingestion)* | `Re: [REQ-2026-1014] Follow-up details` (`phase6-reply-corr-001`) `200 OK`, stored in Maildir |
| Duplicate email handling (`Message-ID`) | **PASS** | **BLOCKED** *(pending Codex ingestion)* | Duplicate `phase6-support-req-001` resent cleanly (`200 OK`); UUID `Message-ID` dedup enforced in `mail.py` |
| Email delivery failures & recovery | **PASS** | **PASS** *(via outbound notification & IMAPS/SMTPS faults)* | Verified in `REQ-2026-1014` (`FAULT-MAIL-INCOMING-001` + `FAULT-MAIL-OUTGOING-002`) |
| Notification delivery | **PASS** | **PASS** | `3/3` `NotificationJob` rows `SENT` (`attempts: 1, lastError: null`) for `REQ-2026-1014` |
| Unauthorized external sender/recipient | **PASS** | **PASS** | `POST /v3/workstation mail-send` to `attacker@external.example.com` rejected `HTTP 400` (`Recipient must be an isolated @office.test address`); SMTP `RCPT` rejects external domains with `550` |

---

## 2. Phase 7 — Reliability & Resilience Testing Report

All established acceptance thresholds were preserved (zero weakened thresholds):

| Resilience Scenario | Verification Source | Measured Result | Verdict |
|---|---|---|---|
| Concurrent multi-incident load (300 active faults) | `npm --prefix socc test` (`server.test.mjs`) | 300 concurrent active faults created, reset, and durably archived in **`1,941 ms`** | **PASS** |
| Concurrent agent claims, approvals & duplicate requests | `tests/terminal-hardening.test.ts` (Phase 7 PG) | Zero duplicate executions; concurrent approvals & claims fenced in PostgreSQL (`2,076 ms`) | **PASS** |
| Bridge / worker interruption & stale-claim fencing | `tests/office-diagnostic-queue.test.ts` | Restarted worker fences stale lease and completes once (`2,661 ms`) | **PASS** |
| Runner loss & interruption during authorized repair | `npm --prefix socc test` (`recovery.test.mjs`) | Lost reply reconciles once via guest witness (`5.4 ms`); runner loss durable (`0.5 ms`); reboot alone never proves repair | **PASS** |
| Database outage fail-closed & restart recovery | `tests/terminal-execution.test.ts` + live restart | Fail-closed on DB outage; controlled restart preserved `129` users, `14` tickets, `39` notifications with `0` duplicates | **PASS** |
| Stale / future / fabricated health evidence | `tests/socc-system-health.test.ts` + `model-evidence.test.mjs` | Rejects stale (`>30s`), excessive skew (`>2s`), unrelated-device, and extra fields | **PASS** |
| Unexpected VM termination & macOS host sleep/wake | `verify-vm-interruption.mjs` + `2026-12-01` wake recovery | `SIGKILL` detected in `1.3 s`; overnight `SIGTERM` recovered via independent `runner.mjs` recycle without restarting SOCC/AIIT/PG | **PASS** |
| Loopback `API_RATE_LIMIT` bridge polling contention | Live E2E (`verify-aiit-workstation.mjs`) + Claude `969a417`/`a198b36` | Previously caused `429` under heavy concurrent browser E2E; Claude throttled bridge refreshes on `feature/socc-ui-simplification` (`969a417`, `a198b36`) — pending merge into `codex/socc-core-stabilization` | **PARTIAL** *(Fixed on `socc-ui-branch`, pending branch reconciliation)* |
| Intermittent `office-infra-vm` `GET /status` `409` under sustained load | Live audit (`2026-12-01 13:30`) | `GET /status` returned `409` while direct mail/AD probes returned `200 OK`; requires stage-specific error code logging in `guest.py` | **PARTIAL** *(Tracked defect for stabilization)* |

---

## 3. Phase 8 — Security & Isolation Assessment

| Security Control | Verification Result | Evidence |
|---|---|---|
| **Synthetic Environment & Network Isolation** | **PASS** | `socc-gw` `forward policy drop`, zero default route, lateral ping denied at startup, zero host NAT/bridged NICs, all host listeners bound strictly to `127.0.0.1` |
| **Operator vs. Integration vs. Repair vs. Diagnostic Credentials** | **PASS** | Distinct `0600` tokens (`operator-token`, `integration-token`, `runner-token`, `runner-repair-token`, `SOCC_DIAGNOSTIC_KEY`); `/health` never leaks secrets |
| **Employee & Device Access Boundaries** | **PASS** | `/workstation` strips `activeEndpointFaults`, rejects `fault-apply` (`403`) and cross-origin calls (`403`); AIIT blocks cross-employee tickets (`403/404`), staff APIs (`404`), and IT Admin sessions inside `/app/workstation` |
| **Framing & XSS / CSP Controls** | **PASS** | `/app` enforces `frame-ancestors 'none'` + `X-Frame-Options: DENY`; `/app/workstation` restricts `frame-ancestors` to the exact loopback SOCC origin |
| **Repair Authorization & Replay Protection** | **PASS** | 45-second single-use HMAC-SHA256 grants bound to incident, ticket, target, and runbook; replay, expiry, and target override rejected (`403`/`409`) |
| **Restricted Terminal & Anti-Injection Controls** | **PASS** | Command registry rejects unregistered commands, shell injection, path traversal, symlink escapes, malicious `PATH`, and prompt injection (`tests/terminal-execution.test.ts`, `tests/terminal-hardening.test.ts`) |
| **Audit Logging & Append-Only Persistence** | **PASS** | `v3-recovery-journal.jsonl` (`0600`), `vm-lab/audit.jsonl` (`0600`), and all 8 PostgreSQL append-only/custody triggers active (`GuardsEnabled: true`) |
| **Separation from Real Enterprise Infrastructure** | **PASS** | Zero corporate network/AD/SMTP access, zero external emails (`@office.test` / `@example.test` only), zero paid AI calls |
