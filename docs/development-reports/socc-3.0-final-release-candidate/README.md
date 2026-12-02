# AIIT–SOCC Final Acceptance, Release Preparation & Defect Closure Package

**Date:** 2026-12-01  
**Target Completion Date:** December 10, 2026  
**Final Unified Release Candidate Pair:**
- **SOCC 3.0:** `13e529fe0825f7be84fe4248a54cfe9a5b6f5ff7` (`13e529f`) — durable bundle `unified-socc-13e529f.bundle` (SHA-256 `505854837635bbac84b5f6cd06b5681c0d6a5d2048b7b177bbdbbbf1b54d1626`)
- **AIIT:** `5f005e176321d141b589a1af9bdd75fdda743d24` (`5f005e1`) — durable bundle `unified-aiit-5f005e1.bundle` (SHA-256 `727f3eb94b969f1c4c65126c4625793ebe001fdc902068983eaf1b622c02c718`)

---

## 1. Priority 0 — Benchmark Discrepancy Resolution (CLOSED)

- **Root Cause of Prior Exit Code `1`s:**
  1. Attempt 1 failed during setup (`ERR_MODULE_NOT_FOUND: zod`) because the fresh git worktree `/tmp/socc3-unified-candidate/aiit` lacked `node_modules`.
  2. Attempt 2 exited `1` because `concurrentSignIns` asserted `status === 302` while `officeLogin` returns `status: 200`/`303` with valid `itsupport_session` cookies (preserved as [evidence/unified_candidate_acceptance_prior_exit1.json](./evidence/unified_candidate_acceptance_prior_exit1.json)).
  3. Attempt 3 caught a **real integration prerequisite**: symlinking `node_modules` from `d5161d8` left `@prisma/client` without `TerminalAutonomousAuthorization` (`20261201000100_terminal_autonomous_authorization`), causing `tsc --noEmit` (`BUILD_RC=2`) and `POST /api/tickets` `5xx`. Cloning `node_modules` into the isolated candidate and running `npm run db:generate` (`Prisma Client v6.19.3`, `177 ms`) resolved both cleanly.
- **Verified Rerun (`BENCH_EXIT_CODE=0`, `overallPass: true`):** [evidence/unified_candidate_acceptance_verified.json](./evidence/unified_candidate_acceptance_verified.json)
  - `startupAndHealth`: **PASS** (`soccStartupMs: 278.2 ms`, `aiitStartupMs: 3,989.9 ms`, `storageMode: postgres`)
  - `concurrentSignIns`: **PASS** (`4/4` OIDC logins + CSRF tokens)
  - `concurrentReadWriteWorkload`: **PASS** (`60/60` `200/201 OK` — **`12/12` concurrent ticket creates**, **`12/12` concurrent ticket comments**, **`36/36` concurrent reads**, **`3/3` concurrent `bridge.tick()` cycles during writes**, **`0` unexpected `429`s**, **`0` unexpected `5xx`s**, **`0` duplicates**, `p50: 72.52 ms`, `p95: 165.07 ms`, `p99: 195.50 ms`)
  - `soccInterruptionAndRecovery`: **PASS** (`828.6 ms` clean disconnect detection + restart + bridge reconnect)
  - `rateLimitEnforcement`: **PASS** (`107/280` HTTP `429`s enforced on separate burst)

---

## 2. Priority 1 & 9 — Full Unified AIIT & SOCC Regression + Security Gate

| Suite / Gate | Candidate | Command | Result | Exit Code | Evidence |
|---|---|---|---|---|---|
| **SOCC Full Suite** | `13e529f` | `npm test` | **`54/54 PASS`** (`7,605 ms`, `300`-fault stress `2,293 ms`) | `0` | Prior convergence log |
| **AIIT Prisma Generate + Build** | `5f005e1` | `npm run db:generate && npm run build` | **PASS** (`tsc --noEmit` + `verify-types.ts`) | `0` | `task-647` |
| **AIIT Lint** | `5f005e1` | `npm run lint` | **PASS** | `0` | [aiit_unified_gates.log](./evidence/aiit_unified_gates.log) |
| **AIIT Unit Tests** | `5f005e1` | `npm run test:unit` | **`7/7 PASS`** (`91 ms`) | `0` | [aiit_unified_gates.log](./evidence/aiit_unified_gates.log) |
| **AIIT Integration Tests** | `5f005e1` | `npm run test:integration` | **`9/9 PASS`** (`279 ms`) | `0` | [aiit_unified_gates.log](./evidence/aiit_unified_gates.log) |
| **AIIT Security Suite** | `5f005e1` | `npm run test:security` | **`55/55 PASS`** (`5,549 ms`) | `0` | [aiit_unified_gates.log](./evidence/aiit_unified_gates.log) |
| **AIIT M9B Terminal & Cleanup Pilot** | `5f005e1` | `node --test tests/terminal-native-endpoint.test.ts tests/cleanup-pilot-review.test.ts` | **`9/9 PASS`** (`784 ms`) | `0` | Verified on `5f005e1` |
| **AIIT PostgreSQL Runtime, Migration, Worker & Backup/Restore** | `5f005e1` | `node --test tests/postgres-runtime.test.ts` | **`18/18 PASS`** (`7,906 ms`, includes backup/restore, `SIGKILL` dispatch fencing, connection-loss rollback, parallel numbering, OIDC persistence) | `0` | [aiit_unified_pg_runtime.log](./evidence/aiit_unified_pg_runtime.log) |

---

## 3. Priorities 2, 4, 5, 6, 7, 10, 11 & 12 — Cross-References & Remaining Blockers

- **Native Infrastructure (`initramfs.gz` — Priority 2):** Source fix (`guest.py`, SHA-256 `8240c4c6...`) verified in `54/54 PASS`; existing bootable images (`0a52b889...`, `18186970...`) preserved untouched; live VM rebuild remains **`BLOCKED` (Awaiting Owner Maintenance Authorization)**.
- **Database Migration & Restoration (Priority 4):** `20261201000100_terminal_autonomous_authorization` verified via `prisma generate` + `tests/postgres-runtime.test.ts` (`18/18 PASS`, including live disposable backup/restore and rollback).
- **Native Autonomous Repair (Priority 6):** Successful live repair (`INC-2026-1241`) verified in `m9b-endpoint-lab/evidence/cache-run1/`; unsuccessful repair + IT escalation verified in `9/9 PASS` unit/integration tests on `5f005e1` (`e108846`), live `cache-run2` run remains **`PARTIAL` / pending Claude**.
- **Automatic Mailbox-to-Ticket Ingestion (Priority 7):** Remains **`BLOCKED` (Pending Codex)**; outbound `3/3` `SENT` and `5/5` fixtures remain `PASS`.
- **Owner Promotion & Rollback Runbook (Priority 11):** See [06_OWNER_PROMOTION_ROLLBACK_AND_BLOCKERS.md](../socc-3.0-unified-convergence/06_OWNER_PROMOTION_ROLLBACK_AND_BLOCKERS.md) — **add mandatory step: run `npm run db:generate` after merging `5f005e1` before building/starting AIIT.**
- **Final Demonstration Guide (Priority 12):** Use the verified synthetic accounts (`employee1..3@example.test`, `it.analyst@example.test`, `cto@example.test` — no credentials documented) against the unified candidate (`13e529f` + `5f005e1`), replaying `INC-2026-1241` for live M9B autonomous repair until `D-01` promotes the unified pair to the shared office.
