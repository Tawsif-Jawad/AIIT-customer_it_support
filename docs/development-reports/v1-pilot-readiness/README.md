# AIIT v1.0 pilot readiness

Evidence recorded 7 December 2026. **Release verdict: NO-GO. Corporate pilot verdict: NO-GO.**

Owner approval on 7 December 2026 confirmed the personal `origin` and a draft PR into `development`. The approved implementation is commit `6ffbc3c2a225c2ea62d1aeddc9e4c5192a758861`. The following documentation commit records that immutable implementation SHA. Use the draft PR head and its checks for the exact hosted verification revision.

The production image gate remains blocked until the API, web, and worker build definitions exist and the resulting image digests pass the blocking scan. The synthetic lab image findings remain open. Independent Gemini evaluation, Windows hardware validation, signed macOS distribution, and backup verification are also outstanding.

## Git and remote alignment

| Item | Verified state |
| --- | --- |
| Previously validated consolidation | `release/v1.0-realworld-candidate` at `840249dce7615272cff6e4324448cf0794339935` |
| Integration base | Local and remote `development` at `187ee3d02b1d6294241f12caad0503f772fd87b3` |
| Source branch | Local and remote `feat/user-consented-autofix` at `9b4e0e43d2ca35bc6c876a35bb5afdc6c8292479` |
| Consolidation | Conflict-free merge at `8f8c068033690bb998645f74b92c0cae8f9c7a55`. The final commit restores `verify.yml` byte-for-byte from `development` after the feature merge dropped four steps. These were the production-only dependency audit, the full Node suite, Chromium installation, and PostgreSQL Playwright. Both candidate workflow files match `development`. |
| Personal repository | `origin` fetch and push use `https://github.com/Tawsif-Jawad/AIIT-customer_it_support.git`. This repository advertises the active `development` and `main` refs. Remote `main` was `b6fae621ad52d3fc6b633ad923db6df1a8de1fb8` at inspection. |
| Organization repository | `https://github.com/Upstra-Communications-Limited/AI-Based-Customer-IT-Support` advertises `HEAD` and `feature/secure-terminal-integration` at `64e546f40e0a97a65c4c3be991df4ac0d5cef055`. Git transport advertised neither `development` nor `main`. The organization head descends from the personal `development` SHA and is an ancestor of the personal PR #20 head, which is 13 commits ahead. The repositories share Git history. The owner confirmed the personal remote for this draft PR. Organization write access is outside this release step. |
| Protected PR #20 | Open and ready for review, `feature/secure-terminal-integration` at `06a3d43b713da6a065e30f1614b903ca3127ce32` into personal `main`. [PR #20](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/pull/20) |
| Protected PR #24 | Open draft, `codex/aiit-final-integration` at `d99ab470d8ed9361d0342327549070418e68dc41` into `feature/secure-terminal-integration` at the PR #20 head. [Draft PR #24](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/pull/24) |

Both protected PRs were inspected read-only. The organization repository is outside the approved push scope.

## Owner-approved changes

| Patch | Applied outcome |
| --- | --- |
| 01 | Added a blocking production runtime job and scanner. An absent Dockerfile, scanner error, or high or critical finding fails the job. Production scanning requires digest-pinned bases and writes image identity, SBOM and scan evidence. |
| 02 | Renamed the synthetic workflow and image job to identify lab-only security. The selected image still feeds the lab LDAPS test and the high severity threshold is retained. |
| 03 | Retired the unvalidated Bookworm CI job. The Dockerfile and manual scan option remain available. |
| 04 | Added a manual qualification workflow for an official digest-pinned Quay Keycloak image. The existing compose pin stays in place pending a clean scan and federation smoke test. |

The patches are kept in the [approval archive](archive/). Patch 03 was applied with the context updated to the artifact name introduced by patch 02.

The dependency remediation updated only the affected paths in the manifest and lockfile. ESLint uses `cross-spawn@7.1.1` and TypeScript ESLint uses `minimatch@11.0.10`. With pinned pnpm 9.15.0 the full audit went from **1 critical, 3 high, 2 moderate** to **0 critical, 0 high, 0 moderate**. The production-only audit reported zero findings on both revisions. The full audit at the low threshold also passed after the final minimatch update.

## Prior consolidation validation

Local checks ran in a detached worktree at consolidation SHA `840249dce7615272cff6e4324448cf0794339935`, using Node v26.8.1 on macOS arm64 and the repository's installed dependencies. Automated tests used a cleared inherited environment, local disposable PostgreSQL fixtures, and offline test-mode AI. The worktree had no live `.env`. [Local verification record](local-verification.txt)

| Check | Status | Evidence |
| --- | --- | --- |
| `npm run typecheck` | PASS | Exit 0. |
| `npm run lint` | PASS | Exit 0. |
| `npm run build` | PASS | Exit 0. |
| `npx prisma validate` | FAIL | Exit 1. The CLI default lookup could not locate the workspace schema. |
| `npx --no-install prisma validate --schema apps/api/prisma/schema.prisma` | PASS | Exit 0. The actual application schema is valid. |
| `LC_ALL=C LANG=C TMPDIR=/tmp npm test` | PASS | 529 passed, 0 failed, 0 skipped. The passing rerun left the provider selector unset and supplied a loopback placeholder URL for startup validation. The suites provisioned their own databases. An earlier run forced the deterministic provider and failed the expected provider-mode assertion. An intervening run failed PostgreSQL setup with Prisma P1001. |
| Standard Playwright on port 4183 | PASS | 49 passed, 7 PostgreSQL-gated cases skipped in this run, 0 failed. |
| PostgreSQL Playwright | PASS | 29 passed, 0 skipped, 0 failed with `AIIT_E2E_POSTGRES=true DB_REQUIRED=true`. All 7 gated cases passed: network, Outlook, printer, mailbox, unlock, unlock reconciliation, and synthetic office sign-in. The two runs cover all 56 distinct browser tests. |
| `npm run desktop:build:macos` | PASS | Built the arm64 `dist/desktop/AIIT.app`. `plutil -lint dist/desktop/AIIT.app/Contents/Info.plist` and `codesign --verify --strict dist/desktop/AIIT.app` exited 0. The app has an ad-hoc development signature. |
| Production dependency audit with pnpm 9.15.0 | PASS | `pnpm audit --prod --audit-level=moderate` exited 0. |
| Full dependency audit with pnpm 9.15.0 | FAIL | `pnpm audit --audit-level=moderate` exited 1. `cross-spawn` and `minimatch` account for 1 critical, 3 high, and 2 moderate findings. The source feature's hosted quality job also failed the audit. [Feature head CI](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/47647558706) |
| Hosted CI and review | PENDING at report commit | Use the draft PR checks for the owner-approved head and its merge validation. The table records only the prior consolidation baseline. |

## Container security boundary

`.github/workflows/verify.yml` is the application CI workflow. The tracked tree has no AIIT production image definitions for API, web, or worker and supplies no immutable production artifacts with matching scan evidence. The two tracked Dockerfiles, `Samba.Dockerfile` and `Samba.Bookworm.Dockerfile`, are under `infra/synthetic-enterprise/` and have pinned base images. That lab's compose file pins the official Quay Keycloak image. The local support compose stack and the virtual-office compose emulator are test and development infrastructure.

| Gate | Status | Evidence |
| --- | --- | --- |
| AIIT production runtime images | BLOCKED | The blocking job now runs for PRs into `development` and `main`. The candidate lacks API, web, and worker Dockerfiles or release image digests to assess under `Grype --fail-on high`. |
| Lab Keycloak | FAIL | 1 critical and 4 high in the historical Draft PR #24 scan. [Selected-image scan](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/47609583402/job/145955942146) |
| Lab Samba Trixie | FAIL | 5 critical and 109 high in the same scan. The selected Trixie image passed the isolated federation LDAPS smoke test. [Selected-image scan](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/47609583402/job/145955942146) · [Federation smoke](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/47609583402/job/145956520516) |
| Lab Samba Bookworm candidate | FAIL | 3 critical and 118 high. Federation validation did not run against this candidate. [Bookworm scan](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/47609583402/job/145955942396) |
| Patched Keycloak image | BLOCKED | Official Quay tags `26.8.2`, `26.8.2-3`, and `latest` all resolved to the compose pin `sha256:7e66a96e4739239070aeaf72e4c5decf0f7f682cfc725b9f7ea2b336eaba38b3`. Lookups for `26.8.2-4` and `26.8.3` returned 404. No newer digest clearing the SQLite, Guava, and OpenJDK findings was verified. The vendor's recent OpenJDK update covers a different advisory. No fresh image scan was run on this host. [Official Quay tags](https://quay.io/repository/keycloak/keycloak?tab=tags) · [Keycloak downloads](https://www.keycloak.org/downloads) · [Vendor OpenJDK advisory](https://www.keycloak.org/2026/11/java4shell-vulnerability-cve-2026-114938) · [Earlier vulnerability inventory](../day13/VULNERABILITY_INVENTORY.md) |

Historical scan counts are from the named jobs. The earlier inventory identifies individual SQLite, Guava, and OpenJDK findings from a different scan. A new digest requires a fresh scan and matching SBOM to prove which findings clear.

## Pilot approval boundary

| Gate | Status | Evidence or required action |
| --- | --- | --- |
| Independent Gemini evaluation | PENDING | Cases 7–12 still lack successful observed live responses. Case 7 returned HTTP 503 on attempt and cases 8–12 were unattempted. Approve a separate live run and budget to close these cases against the locked evaluation set, with independent review of the recorded results. Automated validation made zero live Gemini calls. [Evaluation record](../../ai/GEMINI_SINGLE_VARIABLE_EVALUATION.md) |
| Windows hardware | PENDING | Assign an operator and hardware. Record installation, enrollment, diagnostics, consent-gated repair and recovery, and uninstall on the intended Windows pilot systems. |
| Apple Developer ID distribution | PENDING | Provide authorized signing and notarization access. Produce a Developer ID-signed and notarized `.pkg` and verify installation on a clean Mac. |
| External backup | PENDING | Owner to provide the external backup location, a verified checksum manifest, and a restore verification record. No migration was performed. |
| Controlled corporate pilot | BLOCKED | Clear or formally resolve all applicable gates, approve the image and lab boundary, record the exact reviewed release SHA and rollback procedure, and give written authorization for a defined pilot scope and isolation controls. |

**Next owner action.** Assign and review the API, web, and worker build definitions with digest-pinned bases, then bind the resulting scanned digests to deployment. Resolve the lab image findings with separately verified vendor images and review the required check names. Require green hosted CI and review on the exact drafted revision before promoting through `development`, PR, review, CI, and `main`. Corporate pilot authorization remains a separate written decision after all pilot gates close.
