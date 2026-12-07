# AIIT v1.0 pilot readiness

Evidence recorded 7 December 2026. **Release verdict: NO-GO. Corporate pilot verdict: NO-GO.**

The production image and Ubuntu terminal changes were validated at `ef5f9004323c2a2c1df7530448b749edd6b5dabe` in [Draft PR #25](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/pull/25), targeting personal `origin/development`. The owner-approved gate changes were implemented at `6ffbc3c2a225c2ea62d1aeddc9e4c5192a758861`.

The earlier application and production image checks were green. Keep the PR in draft while the lab security findings and required-check policy are unresolved. The worker-specific production PostgreSQL guard is now implemented. Corporate pilot approval also depends on independent Gemini evaluation, Windows hardware, signed macOS distribution, and verified backup restoration.

## Final candidate integration

The release branch fast-forwarded through both Ollama commits to `31d0965ffc6952e9547918124a29d03caf1e3b29`. The production worker implementation is `4f1cb3a313d7897f46ed9fef7324ee3b03f9f514`. The documentation-only commit follows this implementation. Check the PR for the final head and hosted run conclusions.

The release owner supplied live verification of `qwen2.5:3b` at **6.7 seconds, $0**. This was reported with the Ollama handoff. The final integration checks use mocked model transports and disposable PostgreSQL, with no live Ollama or Gemini calls during automated tests.

The production worker requires `STORAGE_MODE=postgres`, a dedicated authenticated database role, and `sslmode=require&sslaccept=strict` on `DATABASE_URL`. It accepts literal loopback and private IPv4 endpoints, or a named endpoint matching `AIIT_WORKER_POSTGRES_ALLOWED_HOST`. A private CA can be supplied as an absolute `sslcert` path mounted into the container. Startup still checks the schema, enabled SQL triggers, ticket counter, abuse tables, and login flow table. The API keeps its existing PostgreSQL environment restrictions, and `agent:dev` retains its production block.

Local candidate checks passed typecheck, lint, build, Prisma validation, both dependency audits, 540 Node and PostgreSQL tests, and 49 standard browser tests. A production-mode worker also reached `WORKER_READY` against an authenticated disposable PostgreSQL server with a private CA and certificate verification. PostgreSQL confirmed the worker session used TLS.

Set `MAIL_PROVIDER=disabled` for a production worker, or leave it unset. The worker processes SLA and configured diagnostic work while leaving notification delivery jobs unclaimed. Production SMTP is outside this configuration. [Prisma 6 PostgreSQL TLS settings](https://www.prisma.io/docs/orm/v6/overview/databases/postgresql)

## Ubuntu terminal and production image verification

The service restart test tried Ubuntu's real `systemctl` against a synthetic service absent from the runner. It now supplies a local, stateful service fixture at the agent execution boundary. The real DNS diagnostic, signed dispatch, independent approval, blocked pre-approval poll, single-use approval, and post-repair verification remain covered. The stalled-writer test expected a repair failure to overwrite the earlier diagnostic's handoff reason. It now verifies the exact failed execution in the ticket timeline, records the lease refusal and reservation release, checks that the files remain, and confirms IT assignment.

Local verification passed typecheck, lint, build, explicit-schema Prisma validation, full and production-only workspace audits, the image runtime dependency audit, and all **529** Node and PostgreSQL tests with zero skips. The isolated API/web package-layout smoke returned HTTP 200 for the portal, CSS, and proxied API health without an external provider.

| Check | Result | Hosted evidence |
| --- | --- | --- |
| Application quality, tests, browser and database | PASS | [PR application verification](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/47760510650) · [Database job](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/47760510650/job/146433618197) |
| Production API, web and worker images | PASS | Each image reported 0 critical and 0 high under `Grype --fail-on high`. [Production runtime job](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/47760510650/job/146433618865) |
| Synthetic lab security | FAIL | Latest lab scan recorded Keycloak 1 critical / 4 high and Samba Trixie 5 critical / 126 high. Keycloak and LDAPS smoke passed. [Lab workflow](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/47760510637) |

The earlier Ubuntu runs at `16c273517adf7b5e4d74eb5a6ffb1e02c0c0ef32` failed both terminal tests. The intermediate implementation at `ef0e4317621259c62ee6db82e4755fc2825ea09a` passed those tests but its Debian runtime base produced 11 high findings per image. [Original PR CI](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/47758122958) · [Original push CI](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/47758090411) · [Intermediate production scan](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/47760075485/job/146432262291)

## Git and remote alignment

| Item | Verified state |
| --- | --- |
| Previously validated consolidation | `release/v1.0-realworld-candidate` at `840249dce7615272cff6e4324448cf0794339935` |
| Integration base | Local and remote `development` at `187ee3d02b1d6294241f12caad0503f772fd87b3` |
| Source branch | Local and remote `feat/user-consented-autofix` at `9b4e0e43d2ca35bc6c876a35bb5afdc6c8292479` |
| Consolidation | Conflict-free merge at `8f8c068033690bb998645f74b92c0cae8f9c7a55`. The consolidation commit restores `verify.yml` byte-for-byte from `development` after the feature merge dropped four steps. These were the production-only dependency audit, the full Node suite, Chromium installation, and PostgreSQL Playwright. Both workflow files matched `development` at the consolidation SHA. |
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

## Container security boundary

The three production Dockerfiles use a pinned Debian builder and a pinned Chainguard Node 26 runtime source. They run as UID and GID 65532, and their final images exclude npm, node-gyp, development dependencies, and local environment data. The final filesystem retains vendor package inventory for scanning. The API and web keep their loopback binding and authenticated HTTPS ingress design. A read-only deployment of the JSON API needs a writable mount at `/app/.data`. The worker now uses the separate production PostgreSQL policy documented above.

| Stage | Exact base reference for all three images |
| --- | --- |
| Builder | `docker.io/library/node:26.8.1-trixie-slim@sha256:c0753125a3789977aefe869cbebccf70e3cfd7ea84ca48547458f02e4f1d7146` |
| Runtime source | `cgr.dev/chainguard/node:latest@sha256:dfb7a1e2b45044c6c52630bf9b706c6d1702c2babbb5702aa2c0092b51b7330a` |
| Final assembly | Docker `scratch`, populated from the pinned runtime stage after removal of package-management and build tooling. |

The pinned Keycloak and Samba images belong to the separate synthetic lab. The development support stack and virtual-office emulator also remain outside production.

| Gate | Status | Evidence |
| --- | --- | --- |
| AIIT production runtime images | PASS | All three production images passed the blocking Linux amd64 Grype scan. The workflow stores image identity, SBOM, scanner database, and per-image results. A future deployment must bind the assessed image digests to its release artifacts. [Production image evidence](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/47760510650) |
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

**Next owner action.** Confirm how the failing lab-only check applies to the draft PR, resolve the lab findings for any required check, and obtain review before merging into `development`. Before deployment, bind the scanned image digests to the release and configure and verify the worker's approved TLS database endpoint. Promotion to `main` follows the permanent PR, review, and CI process. Corporate pilot authorization remains a separate written decision after the pilot gates close.
