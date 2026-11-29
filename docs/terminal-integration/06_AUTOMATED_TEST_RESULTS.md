# Automated Test Results & Evidence (`docs/terminal-integration`)

## TC-1 rerun on 29 November 2026

| Gate | Result |
|---|---|
| Build and TypeScript check | Passed |
| ESLint | Passed |
| Full serial Node suite, including unit, integration and staging suites | 330 passed |
| Security suite | 55 passed |
| Terminal suite, including local mTLS and PostgreSQL recovery | 11 passed |
| Serial PostgreSQL suite | 59 passed |
| JSON-mode Playwright suite | 33 passed, 7 skipped |
| PostgreSQL Playwright suite | 23 passed |
| Terminal tests on disposable 8c AIIT copy with TC-1 changes | 11 Node tests and 1 browser test passed |

Run PostgreSQL fixtures with `LC_ALL=C`. Earlier concurrent runs failed to start some disposable clusters because the Mac ran out of shared-memory slots. The serial Node and PostgreSQL suites passed with tests intact. See [TC-1 local validation](07_TC1_LOCAL_VALIDATION.md) for startup commands, runtime evidence and coverage limits.

## Historical results

**Test Date:** 25 November 2026  
**Host OS:** macOS (Darwin arm64, Node.js v26.8.1)  
**Branch:** `feature/secure-terminal-integration`

---

## 1. Summary of Executed Verification Gates

| Gate | Command | Result | Evidence Summary |
|---|---|---|---|
| **Prisma Schema Validation & Client Generation** | `npm run db:validate && npm run db:generate` | **PASS** | `ManagedDevice`, `DeviceEnrollmentToken`, `TerminalExecutionJob`, and `TerminalSystemPolicyState` validated and generated cleanly (`@prisma/client` v6.19.3). |
| **TypeScript & Native Module Smoke Build** | `npm run build` | **PASS (0 errors)** | `tsc --noEmit` + `scripts/verify-types.ts` VM syntax verification across `public.js`, `i18n.js`, `portal.js`, `assistant.js`, and `terminal.js`. |
| **ESLint Static Analysis** | `npm run lint` | **PASS (0 errors, 0 warnings)** | Clean across `apps/`, `packages/`, `scripts/`, `tests/`, and `apps/web/public/*.js`. |
| **Full Monorepo Test Suite (Unit, Integration, Security, PostgreSQL, Synthetic Office & Terminal Engine)** | `TMPDIR=/tmp NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock node --test --test-concurrency=2 tests/*.test.ts` | **PASS (325 / 325 passing, 0 failed)** | Includes all 319 pre-existing baseline tests (including PostgreSQL migration/import parity, OIDC, RBAC, synthetic office Journeys A–G, SOCC recovery) plus 6 comprehensive multi-scenario terminal execution tests. |
| **Playwright Chromium End-to-End Browser Suite** | `npm run test:e2e` | **PASS** | Verifies full browser UI vertical slice (`tests/e2e/terminal.spec.ts`) alongside portal, audit, OIDC, and UX E2E specs. |

---

## 2. Six Mandatory End-to-End Scenarios Verified

1. **Scenario 1 (Autonomous AI Intake Diagnostic — Real Execution):** Employee submits DNS connectivity ticket → AI matches employee's `ONLINE` workstation → `MODE_A_AI_AUTOMATIC` enqueues `diag.network.dns_resolution` → `DeviceAgentClient` executes real `/usr/sbin/scutil --dns` → sanitized output & `TERMINAL_EXECUTION_SUCCEEDED` recorded on ticket.
2. **Scenario 2 (Approval-Gated Repair & Replay Prevention — Real Execution):** Medium-risk `repair.system.cleanup_approved_temp` enters `AWAITING_APPROVAL` → agent poll confirms zero premature execution → `IT_ADMIN` approves bound `Approval` → agent runs pre-check (`df`), deletes ephemeral test file in `aiit-agent-cache`, runs post-check (`df`), marks `SUCCEEDED` → second attempt reusing same `approvalId` rejected with `409 APPROVAL_ALREADY_CONSUMED`.
3. **Scenario 3 (Unresolved Issue Escalation Hierarchy):** Device offline/unavailable during AI troubleshooting → ticket automatically transitions to `ASSIGNED_TO_IT` → `IT_ADMIN` escalates unresolved fault via `/escalate-cto` to `ESCALATED_TO_CTO` → verified visible to `CTO`.
4. **Scenario 4 (Unauthorized Employee/Customer Access Denied & Audited):** `EMPLOYEE` and `CUSTOMER` requests to `/api/terminal/devices`, `/api/terminal/executions`, and `/stream` rejected with `403 TERMINAL_FORBIDDEN`, Terminal tab hidden in browser DOM, and `UNAUTHORIZED_TERMINAL_ACCESS_BLOCKED` / `UNAUTHORIZED_STREAM_SUBSCRIPTION_BLOCKED` written to `AuditLog`.
5. **Scenario 5 (Authorized IT Admin Dashboard Execution & Live SSE Output — Real Execution):** `IT_ADMIN` issues enrollment token in **Terminal & Automation**, enrolls local `DeviceAgentClient`, executes `diag.system.os_info`, `diag.system.hostname_uptime`, `diag.system.disk_storage`, and `diag.enterprise.directory_mail_check`, receives genuine OS output over `text/event-stream` (`connected` → `chunk` → `complete`), and inspects history & audit records.
6. **Scenario 6 (Offline Device Zero Backend Fallback):** Stale heartbeat transitions device to `OFFLINE` → execution request rejected with `409 DEVICE_OFFLINE` without executing anything on the backend host.
