# 12 — Dependency fix, integration and release-readiness report (3 December 2026)

## Pull requests and commits

| Item | Link or commit | Target |
| --- | --- | --- |
| Dependency security fix | [PR #21](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/pull/21): `e3f2bcd`, branch `claude/security-deps-cross-spawn-minimatch` | `feature/secure-terminal-integration` |
| UI redesign | [PR #19](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/pull/19), branch `claude/project-thread-lqt1vk` | `feature/secure-terminal-integration` |
| ↳ Original redesign | `6746da8` | |
| ↳ Merge of the latest release candidate (`a0fb727`, Milestone 10 follow-up and Bookworm fixes) | `1fd08ae` | |
| ↳ Merge of the security fix (same commit as PR #21) | `5cbb228` | |
| ↳ Continuous-monitoring refresh and a real-agent device-health test | `0a938fa` | |
| ↳ Reports and screenshots refresh | see the branch head | |
| Release candidate → main | [PR #20](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/pull/20) (owned by the release integration, Codex) | `main` |

Nothing was merged into `main`, nothing was deployed, and no branch, tag, worktree or uncommitted file on the owner's computer was changed.

## Phase 1: dependency vulnerabilities resolved

All four advisories came from the lint toolchain (`eslint` and `@typescript-eslint`). The runtime does not depend on either package.

| Package | Before → after | Advisory | Severity |
| --- | --- | --- | --- |
| `cross-spawn` (via `eslint@9.39.5`) | 7.0.6 → 7.1.2 | GHSA-ghv9-86vm-4v8m: command injection on Windows batch files | critical |
| `minimatch` (via `@typescript-eslint/typescript-estree@8.72.1`) | 11.0.5 → 11.0.10 | GHSA-cf2h-pxjq-68xw: quadratic compile time | high |
| | | GHSA-c859-jr93-m5j4: `escape()` mismatch | moderate |
| | | GHSA-hqmv-qgp3-jx75: pattern cache memory exhaustion | moderate |

The change touches only two `pnpm.overrides` entries and their lockfile entries:
- The existing `typescript-estree>minimatch` pin moves to the newest 11.0.x patch. There is no patched 10.x release.
- A new `eslint>cross-spawn` pin is added, within eslint's own `^7.0.6` range.

`pnpm audit --audit-level=moderate` now reports **no known vulnerabilities**. No check, audit level or policy was changed. On GitHub, PR #21 is green on `quality`, `tests`, `database` and `browser`.

## Phase 2: integration with concurrent work

The owner's local repository was inspected read-only. Findings:

| Line of work | Status |
| --- | --- |
| Milestone 9C (`claude/m9c-integration`), 9D and Phase 2D (`claude/m9d-2d2a-integration`, `claude/project-thread-e0ozs6`) | Already contained in the release-candidate branch |
| Milestone 10 tags `m10-rc.1`, `m10-rc.2`, `m10-rc.3`, `m9e-phase5-rc.1`, and `codex/m10-runtime-qualification` | Already contained |
| Milestone 9B (`claude/m9b-native-terminal`) | 4 of its 5 commits are already in the release candidate in equivalent form. The fifth (`c5fc30f`, the 9B closure report and evidence, docs only) is not. That is a release-integration decision, so it was left for Codex. |
| Workstation embed (`feature/workstation-aiit-embed`) | Already integrated, and extended further, in the release candidate. The redesign's embed styling builds on the newer version. |
| `codex/aiit-pr20-reconciliation` (local, 1 commit ahead: image findings and Dockerfile) | Codex's active work. Not touched. It does not overlap the UI files. |
| Local tags `m10-rc.*` | Not on GitHub. Left as they are. |

Merging `a0fb727` into the redesign produced one conflict, in `docs/ROADMAP.md`. Both the Milestone 10 follow-up section and the redesign section were kept. `apps/web/src/server.ts` merged cleanly: the production-profile and proxy checks from Milestone 10 are kept alongside the redesign's two allowlisted assets.

### Continuous monitoring and proactive notification

The Home device summary and unread updates now reload whenever Home is shown and every minute while it is visible. A new sample, a device going stale, or a proactive low-storage alert therefore reaches the employee without a manual refresh.

A new browser test, `tests/e2e/device-health-monitoring.spec.ts`, runs its own harness with monitoring switched on and enrolls a **real local Linux device agent** for the employee. It verifies two things:
1. A real storage sample is shown as "Everything looks good", with a check time.
2. Once the agent stops and the sample becomes stale, the device is **no longer** shown as healthy.

No sample is fabricated. The agent measures this machine's real disk.

## Phase 3: validation on the integrated head

The suites were run on PostgreSQL 16 as an unprivileged user, with Node 26.8.1 and a frozen lockfile.

| Check | Result |
| --- | --- |
| `pnpm typecheck`, `pnpm lint`, `pnpm build` | pass |
| `pnpm audit --audit-level=moderate` | no known vulnerabilities |
| Full `node --test tests/*.test.ts` (unit, integration, security, PostgreSQL) | 451 tests: 448 pass, 1 skipped (macOS-only), 2 fail. Both failures are host-dependent terminal tests and fail identically on the base. |
| `pnpm test:db` (PostgreSQL) | 59 / 59, as part of the full run above |
| Browser `pnpm test:e2e` | 38 pass, 7 skipped. The skips run in PostgreSQL mode, in the next two rows. |
| Browser, PostgreSQL and OIDC mode (`audit.spec`, `oidc.spec`) | 24 / 24 pass |
| Browser, PostgreSQL reconciliation (`unlock-reconciliation.spec`) | 1 / 1 pass |
| Accessibility and layout sweep (4 roles × 320–1440 px, English and Bangla) | 0 issues |
| Performance (median of 3 runs) | Sign-in to workspace 136–139 ms, view switch 28–31 ms, 0 long tasks. Layout shift is at most 0.03 and memory about 9.5 MB. |

### Coverage of the requested journeys

| Journey | How it was verified |
| --- | --- |
| Employee workspace and Ask AIIT | `portal.spec` (home composer, one question at a time), automation specs, recordings |
| IT administrator workspace | `audit.spec`, `terminal.spec`, synthetic mailbox and unlock specs |
| CTO dashboard | `audit.spec` CTO review, executive overview screenshots |
| Device health and monitoring | The new real-agent spec, plus `portal.spec` (no fake healthy state) |
| Ticket creation and resolution | `portal.spec` full lifecycle, `audit.spec` |
| Approval workflows | `audit.spec`, `synthetic-mailbox.spec`, `synthetic-unlock.spec`, `repair-approval-http.test.ts` |
| Terminal and endpoint agent | `terminal.spec` (real local agent, real diagnostic), `terminal-hardening`, `terminal-native-endpoint` |
| Notifications | `portal.spec` full lifecycle, `endpoint-health` and `proactive-investigation` tests |
| PostgreSQL | Full unit run and `test:db` on PostgreSQL 16; PostgreSQL browser mode |
| OIDC | `oidc.spec` (6 browser tests) and `oidc-security.test.ts` against the controlled issuer |
| SOCC integration | `socc-*` tests (enrollment, lifecycle, reasoning, recovery, system health) and `workstation-embed.test.ts` |
| Desktop and mobile, English and Bangla | Sweep and screenshots at 320–1440 px |
| Animation and reduced motion | `portal.spec` Reduce motion test, the OS setting honoured, no long tasks |
| Security and role permissions | `test:security` suites, the CSP test, and the hidden-view assertions in the browser specs |

## Remaining security issues

- **Container image findings** on PR #20 (`image-scan`, `samba-bookworm-candidate`): upstream base-image packages without fixes yet. Codex owns these.
- **npm dependencies:** no advisories remain.

## Remaining blockers and limits

1. **SOCC workstation window.** The full journey needs the standalone SOCC checkout with its `server.mjs` and the VMs, which this environment does not have. The vendored `socc/` and the embed tests pass.
2. **Device health incident states.** "Needs attention", "Checking your device", "Fix in progress" and "IT support is required" were not rendered with real samples, because this disk is not low on storage. These states map one to one from API states. Verify them on the pilot device.
3. **Host-dependent terminal tests.** Two tests need a real service manager and a cancellable live gateway probe. They fail the same way on the base in this container.
4. **Not yet done:**
   - real corporate identity, mail or devices (the owner restriction still applies)
   - usability testing with real employees
   - a screen-reader pass
5. **9B closure report** (`c5fc30f`, docs only) is not on the release-candidate branch. This is for the release integration to decide.

## Verdict

- **PR #21: ready to merge** into `feature/secure-terminal-integration`. It is small, every check is green, and it is required for the other two PRs to pass `quality`.
- **PR #19: ready to merge after #21.** It is integrated with the current release candidate, and all available suites pass apart from the two known host-dependent failures.
- **PR #20: not ready yet.** It needs #21 and #19 merged into the release-candidate branch first, and the container image findings that Codex owns must be resolved. Merging into `main` stays the owner's decision.

On corporate readiness: the software side is integrated and verified against synthetic users, real local agents and PostgreSQL. Use with real employees still needs the owner-authorized steps listed in the roadmap: real identity provider, mail and pilot devices, and stakeholder acceptance.
