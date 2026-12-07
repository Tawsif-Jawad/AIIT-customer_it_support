# 11 — Automated Test Results (Acceptance & Regression Suites)

**System:** SOCC 3.0 — Real Virtual Office & Fault Injection Environment  
**Executed:** `2026-11-30T03:29:57Z` – `2026-11-30T03:35:03Z`  
**Host:** `macOS 26.5.2 (arm64)`, `Node.js v26.8.1`, `Python 3.13.7`, `PostgreSQL 18.6 (Homebrew)`, `Playwright 1.52.0`

---

## 1. Executive Test Matrix

| Suite | Command | Total | Passed | Failed | Skipped | Unsupported | Duration | Verdict |
|---|---|---:|---:|---:|---:|---:|---:|---|
| **SOCC 3.0 Live Hybrid Virtual Office Acceptance (Phase F + Phase G)** | `node scripts/verify-socc-3.0-acceptance.mjs` | `31` | `30` | `0` | `0` | `1` *(Windows Outlook honest boundary)* | `194.81 s` | **PASS** |
| **SOCC Unit, Bridge, Server, Bangla i18n & V3 Fault Engine Suite** | `npm --prefix synthetic-office-control-center test` | `38` | `38` | `0` | `0` | `0` | `7.79 s` | **PASS** |
| **AIIT Monorepo Typecheck & Module Verification** | `npm run build` (`tsc --noEmit && verify-types.ts`) | `4 pkgs` | `4 pkgs` | `0` | `0` | `0` | `3.42 s` | **PASS** |
| **AIIT ESLint Static Analysis** | `npm run lint` | `All` | `All` | `0` | `0` | `0` | `4.18 s` | **PASS** |
| **AIIT Core, RBAC, UI, Ingress & SOCC Integration Suite** | `node --test tests/unit.test.ts ...` (`11` test files) | `38` | `38` | `0` | `0` | `0` | `5.65 s` | **PASS** |
| **AIIT PostgreSQL 18.6 Runtime, Migrations, Concurrency & Abuse Suite** | `node --test --test-concurrency=2 tests/database.test.ts ...` | `60` | `60` | `0` | `0` | `0` | `11.76 s` | **PASS** |
| **AIIT Playwright Browser E2E Regression (`terminal` + PostgreSQL `audit`)** | `npx playwright test terminal.spec.ts` + `audit.spec.ts` | `3` | `3` | `0` | `0` | `0` | `17.40 s` | **PASS** |

**Aggregate Automated Checks:** **`170` total checks (`169 PASS`, `1 honest UNSUPPORTED` Windows boundary, `0 FAILED`, `0 SKIPPED`)**.

---

## 2. Phase F Mandatory Real Email Acceptance Breakdown (`3 / 3 PASS`)

1. **Healthy Baseline Mail Send & VM Retrieval (`PASS`, `1,558 ms`)**:
   - Sent `<phasef-baseline-1796009402695@office.test>` via TLS SMTPS (`10.220.22.2:1465`); retrieved inside `employee-001-vm` (`workstation-001`) via TLS IMAPS (`10.220.22.2:1993`).
2. **Real Incoming Email Outage & Server-vs-Client Separation (`PASS`, `2,755 ms`)**:
   - Injected `FAULT-MAIL-INCOMING-001` (`e0bc1feb-b031-453e-a508-36e1ceaf9561`); confirmed server stored `<phasef-during-fault-1796009408801@office.test>` (`storedCount: 42`, `messageMatched: true`) while `employee-001-vm` failed with `CONNECTION_REFUSED` (`1.66 ms`) and peer `employee-005` remained healthy (`imap: true`, `imapAuth: true`).
3. **Blinded Ask AIIT Diagnosis, IT Approval, Scoped Repair & Closure (`PASS`, `8,623 ms`)**:
   - `employee1@example.test` submitted `"I cannot receive emails."` → `REQ-2026-1001` (`AI_HANDLING`, `SOCC_LIVE_EMP_IMAP_ADMITTED`, zero fault-ID leak) → `it1@example.test` clicked `#btn-approve-live` → bridge ran HMAC-scoped `restore-emp-imap` → `workstation-001` retrieved both queued + fresh `<phasef-post-recovery-1796009418497@office.test>` → requester clicked **Yes, it works now** → `CLOSED` (`AIIT_APPROVAL_ASSISTED_REPAIR`).

---

## 3. Phase G Additional Real Infrastructure & Resilience Breakdown (`28 Checks: 27 PASS, 1 UNSUPPORTED`)

- **Priority 1 Email (4 additional)**: `FAULT-MAIL-OUTGOING-002` (`PASS`), `FAULT-MAIL-SERVER-003` (`PASS`, escalated `IT -> ESCALATED_TO_CTO`), `FAULT-MAIL-AUTH-004` (`PASS`, escalated `ASSIGNED_TO_IT`), `FAULT-MAIL-CLIENT-CFG-005` (`PASS`, port `2993`, escalated `ASSIGNED_TO_IT`).
- **Priority 2 Network (7)**: `FAULT-NET-DNS-DEV-001` (`PASS`), `FAULT-NET-DNS-DEPT-002` (`PASS`, `sbu-1` vs `sbu-3`), `FAULT-NET-DISCONNECT-003` (`PASS`), `FAULT-NET-LATENCY-004` (`PASS`, `0.29 ms -> 184.1 ms -> 0.23 ms`), `FAULT-NET-PKTLOSS-005` (`PASS`, `0% -> 56% -> 0%`), `FAULT-NET-SVC-UNREACH-006` (`PASS`), `FAULT-NET-FW-RESTRICT-007` (`PASS`).
- **Priority 3 Services (4)**: `FAULT-SVC-FILESERVER-001` (`PASS`), `FAULT-SVC-SHARE-PERM-002` (`PASS`), `FAULT-SVC-WEB-003` (`PASS`), `FAULT-SVC-ACCT-LOCK-004` (`PASS`).
- **Priority 4 Endpoint & OS Boundary (5)**: `FAULT-ENDP-CPU-001` (`PASS`, `0% -> 100% -> 0%`), `FAULT-ENDP-MEM-002` (`PASS`, `32 MiB` pinned, `32,984 KiB` drop), `FAULT-ENDP-APP-003` (`PASS`), `FAULT-ENDP-DISK-004` (`PASS`, `2 MiB tmpfs` `0` free -> `2,097,152` free), `FAULT-WIN-OUTLOOK-001` (`UNSUPPORTED` — honest OS/licensing boundary).
- **Resilience, Security & Isolation (8)**:
  1. Unreachable VM adapter (`DRAFT -> FAILED`, never `ACTIVE`) — `PASS`
  2. Unauthorized fault injection rejection (`403` anonymous, `403` integration token, `403` workstation plane) — `PASS`
  3. Duplicate `idempotencyKey` replay (`200`, `idempotentReplay: true`) — `PASS`
  4. Conflicting fault rejection (`409`) — `PASS`
  5. Multi-device simultaneous fault isolation (`employee-001` + `employee-003` faulted, `employee-005` healthy) — `PASS`
  6. One-click Emergency Restore across multiple active faults — `PASS`
  7. `15s` TTL automatic expiry rollback (`EXPIRED`, `AUTOMATIC_TTL_EXPIRY`) — `PASS`
  8. Bridge `SIGHUP` reload + PostgreSQL stop/restart recovery + SOCC/AIIT daemon restart survival (`reconcileOnStartup`) + Host Mac `scutil --dns` & routing SHA-256 unchanged — `PASS`
