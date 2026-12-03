# 01 — Repository and Baseline Report

## 1. Locations

| Item | Value | Evidence |
| --- | --- | --- |
| Remote repository | `Tawsif-Jawad/AIIT-customer_it_support` | `git ls-remote` |
| Audit clone (cloud container) | `/home/user/AIIT-customer_it_support` (default branch `main` @ `b6fae62`) | `git status` |
| Audit worktree | `/home/user/aiit-audit` on branch `claude/project-thread-u8btzx` | `git worktree add` from the baseline |
| Owner checkout (Mac, read-only inspection) | `/Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System`, branch `claude/project-thread-e0ozs6` @ `b0d041e` | `git status` via the connected folder |
| SOCC checkout (Mac, read-only inspection) | `/Users/tawsifjawad/Documents/Work/synthetic-office-control-center`, branch `codex/socc-core-stabilization` @ `ffea85c` | `git status` via the connected folder |
| In-repo SOCC copy | `socc/` inside the AIIT repository | file tree |

The suggested branch name `claude/ai-intelligence-architecture` was not used. This session is required to work on `claude/project-thread-u8btzx`, which follows the existing `claude/project-thread-*` convention.

## 2. Authorized integration baseline

| Item | Value |
| --- | --- |
| Baseline branch | `feature/secure-terminal-integration` (release-candidate branch, PR #20 head) |
| Baseline commit | `06a3d43b713da6a065e30f1614b903ca3127ce32` — "Merge pull request #19: AIIT UI/UX redesign and motion system" (2026-12-03 12:41 +06) |
| Includes | PR #21 merge `64236e9` (cross-spawn/minimatch), PR #19 merge `06a3d43`, `a0fb727` (Bookworm zlib/PAM fixes) |
| PR #20 | RC → `main`. Remote `refs/pull/20/head` = `06a3d43`. The historically reported head `a0fb727` is now an ancestor, not the head. Not touched. |
| PR #22 | Sign-in fix `359f6fd`, targets the RC branch. Not included in the baseline (unmerged). Not touched. |
| Release tags | `m10-rc.1` → `64e546f`, `m10-rc.2` → `bb05ae8`, `m10-rc.3` → `39d1727` (2026-12-03 10:04 +06), `m9e-phase5-rc.1` → `66aef9d`. **Tags exist only in the owner's local repository; the remote has no tags.** `m10-rc.3` is an ancestor of the baseline. |
| SOCC commit (separate repo) | `ffea85c6ef40b775c85998abecf5bd51a317fb00` on `codex/socc-core-stabilization`, with 22 modified and 3 untracked files (Codex work in progress). |

## 3. Ongoing work by other agents (observed, not modified)

| Agent / owner | Location | State |
| --- | --- | --- |
| Codex | `~/.codex/worktrees/aiit-pr20-reconciliation` on `codex/aiit-pr20-reconciliation` @ `5377c49` ("Record network acceptance hold and owner-run home procedure") | Local only; not on the remote. PR #20 container-scan reconciliation. Out of scope. |
| Codex | SOCC checkout, `codex/socc-core-stabilization` | 25 uncommitted changes (bridge, workstation UI, evidence). Out of scope. |
| Claude (Phase 2D thread) | owner checkout on `claude/project-thread-e0ozs6` @ `b0d041e` | Native trial preparation; blocked on owner approvals. 10 untracked files (screenshots, patches). |
| Antigravity | `~/.gemini/antigravity/worktrees/.../day7_argon_review_v2` @ `f0fd3a1` | Historical review worktree. |
| Others | 20+ registered worktrees, all marked `prunable` by git (directories no longer present or stale). | Not touched. No `git worktree prune` was run. |

Running demonstrations (`localhost:4190` preview, `127.0.0.1:4191` SOCC) were not contacted.

## 4. Commands executed and results

All commands ran in the cloud container on the audit worktree, except the two read-only `git` inspections on the owner's Mac.

| # | Command | Result |
| --- | --- | --- |
| 1 | `git ls-remote origin`, `git fetch` of RC, development, PR #20/#22 refs | Baseline identified (§2) |
| 2 | `pnpm install --frozen-lockfile --ignore-scripts` | Installed from the lockfile, no lockfile change |
| 3 | `npx prisma generate` (Node 26.8.1) | Client generated into `node_modules` only |
| 4 | `node --test tests/*.test.ts` on the container's Node 22.23.5 | 299 tests, 27 failed — **environment mismatch** (`Use Node 26.8.1`, Prisma ESM named-export errors). Discarded as invalid. |
| 5 | Same suite on official Node **26.8.1** (`NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock`) | **352 tests: 322 pass, 4 fail, 26 skipped.** |
| 6 | `npx tsc --noEmit` | Exit 0 |
| 7 | `npx eslint apps packages scripts tests playwright.config.ts` | Exit 0 |
| 8 | Focused AI/diagnostic suites (`ai-*`, `gemini-evaluation`, `evidence-runtime`, `socc-reasoning`, `proactive-investigation`, `endpoint-health`, `repair-authorization`, `storage-advisory`, `resolution-attribution`) | 78/78 pass |
| 9 | `experiments/category-failure-ambiguity.ts` | See doc 12 §2 |
| 10 | Read-only `git status`, `git worktree list`, `git tag`, `git rev-list` on the owner's Mac | §2–§3 |

### The four failures are environmental

| Test | Cause |
| --- | --- |
| `disposable PostgreSQL mailbox journey …` | `INVALID_DISPOSABLE_POSTGRES_IDENTITY` — no local PostgreSQL in the container |
| `authenticated external SMTP submission …` | Same PostgreSQL dependency |
| `terminal-execution: Scenario 1, 2, 3 & 6` (line 578) | Real OS repair command returned `FAILED` in the container (no resolver service to flush) |
| `terminal-execution: Reliability` (line 667) | Real `ping` cancellation path; container lacks the expected binary behaviour |

The 26 skips are PostgreSQL-dependent suites (`Disposable PostgreSQL unavailable`). These results are **not** a substitute for the project's own Node 26 + PostgreSQL + Playwright CI evidence. No Playwright, PostgreSQL or real-device suites were run.

## 5. Repository cleanliness and protections

- The audit worktree contains only the new `docs/ai-intelligence/architecture-audit/` folder. No production file was modified.
- `node_modules` and the generated Prisma client are ignored by git.
- No branch, tag, worktree or evidence was deleted. No merge, deploy, provider call, network scan or device enrollment was performed.

## 6. Known integration conflicts and limitations

1. The baseline still carries 126 lines in `apps/api/src/app.ts` referencing SOCC (see F-10). Any refactor that moves SOCC code out of the API will conflict with Codex's SOCC stabilization and the Phase 2D thread; sequence it after those land.
2. Release tags are not on the remote. Independent reviewers cloning from GitHub cannot resolve `m10-rc.3`.
3. The owner's local `m10-rc.3` tag was not compared byte-for-byte with the remote; ancestry only.
4. Historical reports reference `a0fb727` as the PR #20 head; the current head is `06a3d43`.
