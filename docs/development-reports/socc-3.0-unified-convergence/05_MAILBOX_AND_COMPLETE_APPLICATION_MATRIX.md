# 08 & 09 — Incoming Mailbox Acceptance & Complete Application Acceptance Matrix

## Deliverable 8 — Incoming Mailbox Acceptance Report

- **Status:** **`BLOCKED` (Pending Codex)**
- **Verified Scope (`PASS`):**
  - Outbound AIIT ticket notification delivery (`REQ-2026-1014`, `3/3` `SENT`).
  - Synthetic colleague mailbox fixtures (`5/5 PASS`).
  - Employee 01 synthetic mailbox cleanliness (`100 → 0`).
  - Directional mail failure follow-up & scoped evidence (`5c6973b` in `5f005e1`).
- **Blocked Scope (`BLOCKED`):**
  - Automatic inbound IMAP/SMTP mailbox-to-ticket ingestion (converting raw incoming emails into new AIIT tickets with sender mapping, duplicate `Message-ID` dedup, reply correlation, and durable checkpoints) is not yet implemented in `f66d94a` / `5f005e1`.

---

## Deliverable 9 — Complete Application Acceptance Matrix (`13e529f` + `5f005e1`)

| # | Application Area | Verdict | Evidence Type |
|---|---|---|---|
| 1 | Employee Portal & Ask AIIT | **PASS** | Newly Executed (`5f005e1` OIDC + reads) + Codex `f66d94a` |
| 2 | IT Support Dashboard | **PASS** | Inherited (`24/24`) + `5f005e1` |
| 3 | CTO Dashboard | **PASS** | Newly Executed (`cto@example.test` OIDC + reads) + Inherited |
| 4 | Ticket Lifecycle, SLA & Escalation | **PASS** | Inherited (`24/24`) + `13e529f` (`54/54`) |
| 5 | Asset Management & Employee-Device Assignments | **PASS** | Inherited (`24/24`) + M9B `binding.json` |
| 6 | Approval Workflows | **PASS** | Live M9B (`cache-run1/authorization-approved.json`) + `54/54` |
| 7 | Embedded Workstation (`2b2fc1b` / `fd004ec`) | **PASS** | Inherited (`12/12`) + signed context in `5f005e1` |
| 8 | Native Terminal & Boot Attestation | **PASS (Live M9B Lab)** | `m9b-endpoint-lab/boot-cd3b3dd683d39eead86b50bb1c22dcd1/` |
| 9 | Diagnostic Automation | **PASS** | Codex `f66d94a` + Claude `native-diagnostics.json` |
| 10 | Autonomous Repair — Successful (`INC-2026-1241`) | **PASS (Live M9B Lab)** | `m9b-endpoint-lab/evidence/cache-run1/` |
| 11 | Autonomous Repair — Unsuccessful & IT Escalation | **PARTIAL** | Unit/Integration PASS (`e108846`); live run pending (`cache-run2`) |
| 12 | Email Integration — Outbound & Fixtures | **PASS** | `REQ-2026-1014` (`3/3` `SENT`) + `5/5` fixtures |
| 13 | Email Integration — Automatic Inbound Ingestion | **BLOCKED** | Pending Codex implementation |
| 14 | Notifications | **PASS** | Newly Executed (`60/60` concurrent reads) + `3/3` `SENT` |
| 15 | SOCC Operator Dashboard & Fault Injection | **PASS** | Newly Executed (`13e529f` `54/54 PASS`, `300`-fault stress) |
| 16 | English & Bangla Interfaces | **PASS** | Newly Executed (`13e529f` Bangla tests `PASS`) + Inherited (`6/6`) |
| 17 | Access Control, mTLS & Rate-Limit Security | **PASS** | Newly Executed (`102/280` `429`s enforced) + `rejections-api-gateway.json` |
| 18 | Backup, Restoration & Operational Recovery | **PASS** | Cold backup vault (`768 MiB` `services.raw`, SHA-256 `f8bda975...`) + `814.6 ms` SOCC recovery |
