# 01 — Baseline Source and Environment Inventory

**Date:** 2026-12-01  
**Purpose:** Record the exact source commits, worktrees, runtime state, and accepted baseline evidence before and after isolated reconciliation.

## 1. Preserved Accepted Baseline (Prior Phase 1–9 Package)

The following baseline results are preserved intact in `docs/development-reports/socc-3.0-final-acceptance/` and `docs/development-reports/socc-3.0-milestone-closure/`:

| Suite / Area | Baseline Result | Evidence Source | Re-Verified on Reconciled Candidate? |
|---|---|---|---|
| SOCC Automated Suite | `50/50 PASS` | `socc-3.0-final-acceptance/evidence/socc_test.log` | **Yes — expanded to `52/52 PASS`** on `ad1d0cb` |
| AIIT Integration Suite | `24/24 PASS` | `socc-3.0-final-acceptance/evidence/aiit_test.log` | Inherited (`d5161d8` / `fd004ec`); isolated connected startup & concurrent reads newly verified |
| Mailbox Fixtures | `5/5 PASS` | `socc-3.0-final-acceptance/evidence/phase6_mailbox_fixtures.json` | Inherited (live shared office); inbound mailbox ingestion explicitly `BLOCKED` |
| Embedded Workstation | `12/12 PASS` | `socc-3.0-final-acceptance/` | Inherited (`fd004ec`) |
| My Files | `6/6 PASS` | `socc-3.0-final-acceptance/` | Inherited |
| Accessibility, Bangla & Responsive | `6/6 PASS` | `socc-3.0-final-acceptance/` | Inherited |
| Visual Checks | `5/5 PASS` | `socc-3.0-final-acceptance/` | Inherited |
| Fault Wizard Mapping | `21/21 PASS` | `socc-3.0-final-acceptance/` | Inherited |

## 2. Active Worktrees and Exact Commit SHAs

| Repository / Worktree | Branch | HEAD Commit | Working Tree Status | Owner |
|---|---|---|---|---|
| `/Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System` | `codex/aiit-native-enrollment-readiness` | `d5161d8` | Clean (except new stabilization report docs) | Codex / Shared Docs |
| `/Users/tawsifjawad/Documents/Work/synthetic-office-control-center` | `codex/socc-core-stabilization` | `ffea85c` | Preserved uncommitted UI edits untouched | Codex / Claude |
| `/Users/tawsifjawad/Documents/Work/socc-ui-branch` | `feature/socc-ui-simplification` | `0c7fab9` | Clean (includes `969a417`, `a198b36`, `1d364b3`) | Claude |
| `/Users/tawsifjawad/Documents/Work/AIIT-workstation-embed` | `feature/workstation-aiit-embed` | `fd004ec` | Clean (includes reload-to-clean-sign-in fix) | Claude |
| `/tmp/socc3-integration-candidate/socc` | `integration/socc3-stabilization-candidate` | **`ad1d0cb`** | Clean isolated integration candidate | Antigravity |

## 3. Live Shared Office State (Undisturbed)

- **SOCC 3.0 (`127.0.0.1:17651`):** `200 OK`, `bridge: connected`, `activeFaults: 0`
- **AIIT (`127.0.0.1:13651`):** `200 OK`, `status: READY`, `storageMode: postgres` (`:55772`)
- **Live Lab Runner (`127.0.0.1:17650`):** `office-infra-vm` (`PID 72228`) and `employee-001-vm` (`PID 72229`) running; direct `/enterprise/mail/employee-001` and `/enterprise/directory/employee-003` return `200 OK`, while `GET /status` on the older running `initramfs.gz` reproduces the exact HTTP `409` defect fixed in `ad1d0cb`.
- **Cold Backup Vault:** `/Users/tawsifjawad/Documents/Work/synthetic-office-control-center/data/backups/pre-controlled-restart-20261130T101509Z/` (`768 MiB` `services.raw`, SHA-256 `f8bda975...`, PostgreSQL dumps, SOCC state) preserved intact.
