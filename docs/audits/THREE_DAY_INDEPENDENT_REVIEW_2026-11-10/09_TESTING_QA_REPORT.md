# 09 — Software Quality Assurance, Automated Testing & Performance Verification Report

**Audit Date:** November 10, 2026  
**Audited Code Revision:** `codex/day4-enterprise-auth-security` (`5d42b59`)  
**Execution Environment:** macOS (Apple Silicon), Node `v26.8.1`, `pnpm@9.15.0`, Prisma `6.19.3`, PostgreSQL `18.6` (Homebrew), Playwright Chromium  

---

## 1. Independent Execution of the 10 Mandatory Verification Commands

We executed `node scripts/verify-local.ts` against the exact audited head (`5d42b59`). All raw logs and `verification-summary.json` are preserved under [`docs/audits/THREE_DAY_INDEPENDENT_REVIEW_2026-11-10/evidence/`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/docs/audits/THREE_DAY_INDEPENDENT_REVIEW_2026-11-10/evidence/verification-summary.json).

> **Sandbox vs. Host Execution Note:** When run inside the restricted agent process sandbox (`BypassSandbox: false`), `initdb` failed with `shmget: Operation not permitted`, loopback sockets failed with `connect EPERM 127.0.0.1`, and `pnpm audit` failed with `ENOTFOUND registry.npmjs.org`. When re-executed on the host environment (`BypassSandbox: true`), **all 10 mandatory commands exited `0` with zero failed or skipped tests**.

| # | Exact Executed Command | Exit Code | Passed | Failed | Skipped | Log File |
|---|---|---:|---:|---:|---:|---|
| **1** | `npm exec --yes --package=pnpm@9.15.0 -- pnpm install --frozen-lockfile --ignore-scripts` | `0` | — | — | — | `evidence/verification-logs/01-install.log` |
| **2** | `npm exec --yes --package=pnpm@9.15.0 -- pnpm db:generate` | `0` | — | — | — | `evidence/verification-logs/02-db-generate.log` |
| **3** | `npm exec --yes --package=pnpm@9.15.0 -- pnpm typecheck` | `0` | — | — | — | `evidence/verification-logs/03-typecheck.log` |
| **4** | `npm exec --yes --package=pnpm@9.15.0 -- pnpm lint` | `0` | — | — | — | `evidence/verification-logs/04-lint.log` |
| **5** | `npm exec --yes --package=pnpm@9.15.0 -- pnpm build` | `0` | — | — | — | `evidence/verification-logs/05-build.log` |
| **6** | `npm exec --yes --package=pnpm@9.15.0 -- pnpm test` | `0` | **134** | **0** | **0** | `evidence/verification-logs/06-test.log` |
| **7** | `npm exec --yes --package=pnpm@9.15.0 -- pnpm test:security` *(overlapping subset)* | `0` | **46** | **0** | **0** | `evidence/verification-logs/07-test-security.log` |
| **8** | `npm exec --yes --package=pnpm@9.15.0 -- pnpm test:db` *(overlapping subset)* | `0` | **29** | **0** | **0** | `evidence/verification-logs/08-test-db.log` |
| **9** | `npm exec --yes --package=pnpm@9.15.0 -- pnpm test:e2e` | `0` | **20** | **0** | **0** | `evidence/verification-logs/09-test-e2e.log` |
| **10** | `npm exec --yes --package=pnpm@9.15.0 -- pnpm audit --audit-level=moderate` | `0` | **0 vulns** | — | — | `evidence/verification-logs/10-audit.log` |

*Note on Test Counts:* `pnpm test` (`134` tests) executes all `tests/*.test.ts` files (`unit.test.ts`, `integration.test.ts`, `recovery.test.ts`, `ui.test.ts`, `day2.test.ts`, `security.test.ts`, `integrity.test.ts`, `audit.test.ts`, `database.test.ts`, `day3-remediation.test.ts`, `escalation-parity.test.ts`, `oidc-security.test.ts`). `pnpm test:security` (`46` tests) and `pnpm test:db` (`29` tests: 1 parent + 28 subtests) are overlapping subsets of the 134 native tests. `pnpm test:e2e` (`20` tests across `portal.spec.ts`, `audit.spec.ts`, and `oidc.spec.ts`) is an independent Playwright Chromium browser suite. Total distinct automated test cases = **154** (`134` native + `20` Chromium E2E).

---

## 2. Independent Audit Reproduction Probes (`probe-results.json`)

Because passing existing tests does not prove the absence of defects, we authored and executed an isolated reproduction harness ([`evidence/independent-audit-probes.ts`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/docs/audits/THREE_DAY_INDEPENDENT_REVIEW_2026-11-10/evidence/independent-audit-probes.ts)) against disposable temporary directories and a disposable PostgreSQL 18.6 cluster. All 7 targeted probes reproduced the suspected defects (`reproduced: true`):

| Probe / Defect ID | Target Component | Hypothesis Tested | Reproduced? | Key Evidence (`evidence/probe-results.json`) |
|---|---|---|---|---|
| **`DEF-002`** | `PostgresRepository.createTicket` | Does `PostgresRepository.createTicket` run AI triage, enforce severity floor, log `AIActionLog`, and create `Approval` records like `app.ts`? | **YES (Defect Confirmed)** | Created ticket for `cat-ad-account` (`requiresApprovalRole: "IT_ADMIN"`) with `severity: "LOW"` remained `status: "NEW"`, `aiActionLogs: 0`, `approvals: 0`, `description` redacted in-place, `auditLog.ipAddress: null`. |
| **`DEF-003`** | `PostgresRepository.transition` (`ESCALATED_TO_CTO`) | Who receives the notification when a ticket is escalated to the CTO in `PostgresRepository`? | **YES (Defect Confirmed)** | Notification was created for `recipientId: "user-emp-1"` (the requester) with `channel: "IN_APP_ONLY"` and subject `"Ticket REQ-2026-1001"`. `user-cto-1` received nothing. |
| **`DEF-004`** | `schema.prisma` (`User.oidcSubject`) | Can two users from different OIDC issuers share the same `oidcSubject` in PostgreSQL? | **YES (Defect Confirmed)** | Second `prisma.user.create` with `oidcIssuer: "https://issuer-b.example.test"` and `oidcSubject: "shared-sub-123"` failed with Prisma unique constraint error `P2002`. |
| **`DEF-005`** | PostgreSQL FK `ON DELETE CASCADE` vs. Triggers | What happens if a `Ticket` is deleted when `TicketEvent`/`Approval`/`AIActionLog` have `ON DELETE CASCADE`? | **YES (Defect Confirmed)** | `prisma.ticket.delete` failed with trigger error `P0001: APPEND_ONLY_HISTORY` instead of a clean foreign-key `RESTRICT` error. |
| **`DEF-006`** | `POST /api/tickets` & `validateCreateTicketInput` | Does the API reject a ticket missing `required: true` fields in `category.formSchema`? | **YES (Defect Confirmed)** | `POST /api/tickets` with `serviceCategoryId: "cat-ad-account"` and `customFormPayload: {}` returned `HTTP 201` (`persistedCustomFormPayload: {}`). |
| **`DEF-007`** | `apps/api/src/app.ts` Rate Limiter | Do 251 requests from 251 different `X-Forwarded-For` IPs get rate-limited together when proxied via `127.0.0.1`? | **YES (Defect Confirmed)** | Request #251 returned `HTTP 429` despite 251 distinct `X-Forwarded-For` addresses because `req.socket.remoteAddress` is always `127.0.0.1`. |
| **`DEF-008`** | `EnterpriseAuthAdapter.begin` | Can 1,024 unauthenticated `begin()` calls lock out all subsequent OIDC logins? | **YES (Defect Confirmed)** | Call #1,025 threw `OIDC_LOGIN_CAPACITY` (`HTTP 503 OIDC_UNAVAILABLE`). |

---

## 3. Synthetic Performance & Non-Mutation Verification

We executed [`scripts/audit-performance.ts`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/scripts/audit-performance.ts) against an isolated synthetic seed database:
- **Scope:** 100 sequential injected `GET /api/tickets` requests.
- **File Replacements (`fs.renameSync`):** `0` (verifying `AU03` — read-only requests never rewrite the JSON dataset).
- **Median Latency:** `0.44 ms`
- **p95 Latency:** `0.96 ms`
