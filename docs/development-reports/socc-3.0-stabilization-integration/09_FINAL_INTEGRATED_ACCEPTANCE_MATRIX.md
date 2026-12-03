# 09 — Final Integrated Acceptance Matrix (All 18 Areas)

**Date:** 2026-12-01  
**Candidate Evaluated:** SOCC `ad1d0cb` + AIIT `fd004ec` (isolated) & preserved live shared office baseline (`d5161d8` / `ffea85c` / `0c7fab9`).

| # | Acceptance Area | Verdict | Evidence Type | Key Evidence |
|---|---|---|---|---|
| 1 | SOCC 3.0 Core Engine & API | **PASS** | Newly Executed (`ad1d0cb`) | `52/52 PASS` (`5,861 ms`), `300`-fault stress (`2,014 ms`), `304.2 ms` startup |
| 2 | `office-infra-vm` HTTP 409 Fix & Stage Reporting | **PASS** | Newly Executed (`ad1d0cb`) | `guest.py` per-endpoint isolation + `stabilization.test.mjs` (`52/52 PASS`); live VM rebuild pending owner window |
| 3 | AIIT–SOCC Bridge & Rate-Limit Stabilization | **PASS** | Newly Executed (`ad1d0cb` + `fd004ec`) | `969a417` + `a198b36` audited & reconciled; `0` unexpected `429`s under load; `115/280` `429`s on over-budget burst |
| 4 | Branch Reconciliation (Isolated Candidate) | **PASS** | Newly Executed (`ad1d0cb`) | Zero-conflict merge `21dac9c` (`ffea85c` + `0c7fab9`) + `ad1d0cb`; `development` & active worktrees untouched |
| 5 | AIIT Core Application & PostgreSQL 18 | **PASS** | Newly Executed + Inherited | `2,137.8 ms` isolated startup (`READY`, `postgres`); `24/24 PASS` inherited integration suite |
| 6 | OIDC Authentication & Role Separation | **PASS** | Newly Executed + Inherited | `employee1@example.test` & `cto@example.test` OIDC login `200 OK`; full RBAC in `24/24` suite |
| 7 | Concurrent Workload & Resilience | **PASS** | Newly Executed (`ad1d0cb` + `fd004ec`) | `60/60` concurrent reads + `3/3` bridge ticks, `0` unexpected `429`s, `p95: 126.26 ms`, `0` duplicates |
| 8 | Security Controls & Rate-Limit Integrity | **PASS** | Newly Executed (`ad1d0cb` + `fd004ec`) | No rate-limit weakening (`115` `429`s enforced); operator token + Origin/CSRF enforced (`403` on missing CSRF) |
| 9 | Embedded Workstation UI (`fd004ec`) | **PASS** | Inherited (`fd004ec`) | `12/12 PASS` (including reload-to-clean-sign-in fix) |
| 10 | My Files & Synthetic Share | **PASS** | Inherited | `6/6 PASS` |
| 11 | Accessibility, Bangla & Responsive UI | **PASS** | Inherited | `6/6 PASS` |
| 12 | Visual Verification | **PASS** | Inherited | `5/5 PASS` |
| 13 | Fault Wizard Mapping | **PASS** | Inherited | `21/21 PASS` |
| 14 | Active Directory / Samba Service | **PASS** | Live Verified | `/enterprise/directory/employee-003` returns `200 OK` |
| 15 | Outbound Email & Synthetic Mailbox Fixtures | **PASS** | Inherited + Live | `REQ-2026-1014` `3/3` outbound `SENT`; `5/5` mailbox fixtures `PASS`; Employee 01 mailbox `100 → 0` |
| 16 | Automatic Inbound Email-to-Ticket Ingestion | **BLOCKED** | Verified Gap | Not yet implemented in AIIT (pending Codex) |
| 17 | Native Workstation Terminal Enrollment (Milestone 9B) | **BLOCKED** | Verified Gap | Pending Claude Milestone 9B (Alpine Node, guest-to-AIIT mTLS, boot attestation) |
| 18 | Backup Integrity & Controlled Restart Readiness | **PASS** | Preserved Vault | `768 MiB` `services.raw` (SHA-256 `f8bda975...`), PostgreSQL dumps & SOCC state intact |
