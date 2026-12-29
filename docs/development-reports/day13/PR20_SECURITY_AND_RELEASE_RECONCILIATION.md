# PR #20 security and release reconciliation

**3 December 2026, Bangladesh time. Verdict NO-GO for merge or production deployment.** The reconciled PR head is `a0fb72772af308dbbd3696936d148c32cbcebcc3`. It contains the previously hosted head `64e546f40e0a97a65c4c3be991df4ac0d5cef055`, the locally verified `m10-rc.3` source `39d1727c2d318d51d60f64467597aeec2951f6c8` and its evidence commit `1e276654cc1af1ef602371d06a8f0075714f8ca0`. The PR was fast-forwarded without changing its base or moving any tags. The existing worktrees and branches were preserved.

## Original Actions run

[Run 47044201027](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/47044201027) used Grype 0.122.1 and its valid database built 2 December 2026 at 06:27:14 UTC. Both downloaded ZIP checksums matched GitHub's artifact digests. Counts below are package-to-advisory matches, so a shared source package can produce multiple rows.

| Scanned image | Host artifact image ID | Critical | High | All matches | High/Critical fixes reported by scanner |
| --- | --- | ---: | ---: | ---: | ---: |
| Samba Bookworm, Debian 12 candidate | `sha256:651b59035223c13d2a3c82ba2dbf9d4007fe7178bb10a7aa778cee16ca06d985` | 3 | 122 | 664 | 5 |
| Samba Trixie, Debian 13 selected runtime | `sha256:7bc6df5223687dc47ef5e53040de1b413c5beb589339d83c6e0dd5ea08ec72f7` | 5 | 119 | 580 | 0 |
| Keycloak 26.8.2, Red Hat UBI 9 | `sha256:4938c322f47d3736c580fc57bb335d35c784489bc7e6d8fbbd52dbdd1b27e72e` | 1 | 4 | 70 | 4 |

[Bookworm inventory, all severities](evidence/pr20/baseline-book-all-findings.csv) · [Selected images inventory, all severities](evidence/pr20/baseline-current-all-findings.csv)

## Remediation and remaining image blockers

- **Bookworm updated.** Pinned `zlib1g` at `1:1.2.13.dfsg-1+deb12u1` for CVE-2026-85091 and all four affected PAM packages at `1.5.2-6+deb12u3` for CVE-2025-6020. Each version was present in Debian's Bookworm security index. The existing OCI base digest, provisioner and TLS/LDAPS configuration were retained. The hosted rescan cleared all five targeted High/Critical matches. It still reported 120 High/Critical matches without a scanner-reported vendor fix, including Critical CVE-2026-5450 in two glibc packages. [Debian zlib advisory](https://security-tracker.debian.org/tracker/DLA-4951-1) · [Debian PAM advisory](https://security-tracker.debian.org/tracker/CVE-2025-6020)
- **Trixie remains blocked.** The five Critical matches are CVE-2026-19445 across the Python 3.13 runtime packages. The original scan reported no fixes for its 124 High/Critical matches. Debian confirms additional unfixed Trixie exposure in Expat. No newer tested Samba image or supported base with a passing scan is established here. [Debian Expat tracker](https://security-tracker.debian.org/tracker/source-package/expat)
- **Keycloak remains blocked.** CVE-2026-119586, CVE-2026-119379 and CVE-2026-119373 affect `sqlite-libs` `3.34.1-11.el9_8`. Grype lists `0:3.34.1-12.el9_9` as fixed. GHSA-xxph-c9ww-hj94 affects Guava `33.6.0-jre`; Guava upstream publishes a fixed `33.7.2-jre` as well as the Android variant shown in the scan. Grype reported no direct OpenJDK fix for CVE-2026-91403 in `java-21-openjdk-headless` `1:21.0.13.1.2-1.2.el9`. Red Hat addresses the OpenJDK RPM exposure through its OS trust store under CVE-2026-114406. The scanned SBOM already contains its listed fixed `ca-certificates` version, `2026.2.92_v9.0.319-90.3.el9_8`. This vendor/package cross-check does not establish the effective JVM trust configuration or clear the unchanged scanner gate. [Red Hat OpenJDK disposition](https://access.redhat.com/security/cve/cve-2026-91403) · [Red Hat CA package erratum](https://access.redhat.com/errata/RHSA-2026:88459) Keycloak's current official 26.8.2 tag resolved to the existing pinned digest `sha256:7e66a96e4739239070aeaf72e4c5decf0f7f682cfc725b9f7ea2b336eaba38b3`. A vendor or separately verified downstream rebuild is needed before adopting package substitutions. [Official Keycloak releases](https://www.keycloak.org/downloads) · [Guava advisory](https://github.com/google/guava/security/advisories/GHSA-xxph-c9ww-hj94)
- Scanner checksum pins, `--fail-on high`, digest pinning and security policy were preserved. This change adds no scan suppression. Passing isolated federation cannot clear an image security failure.

## Claude handoff and release scope

PR #19 head `6746da839b6294ed6eadd35db24771dc6b8d5eec` is a separate redesign commit. The PR #20 candidate contains all four commits from its prior head through the verified Milestone 10 evidence commit. The redesign and Claude's separate dependency remediation still need a reviewed handoff commit. A read-only merge preview produced a single conflict in `docs/ROADMAP.md`; the portal server auto-merged. The preview build and all five focused ingress and production-profile tests and six Chromium OIDC cases passed. The separate TC-3R.1 branch at `9b44bb5a99cba3c219d770d37b23ed1f48727283` contains eight commits outside the tagged baseline, including native terminal evidence and provider changes. Its release approval was not established, so it was preserved separately. Compare their exact combined head with this candidate and run its production HTTPS profile, browser role workflows, dependency audit and unchanged image gates together. No Claude messaging connection was available in this session.

## Verification scope

Hosted results are tracked in [synthetic enterprise run 47045258819](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/47045258819) and [Day 2 verification run 47045258644](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/47045258644). Independent local results are recorded in [execution summary](evidence/pr20/reconciliation-execution.txt).

Database, OIDC, mail, endpoint profiles, repair authorization and Linux service federation use isolated or synthetic test fixtures. No corporate directory or other corporate integration was exercised. No production deployment, native destructive repair dispatch or external Gemini request was made in this task.


## Hosted rescan and local verification

| Reconciled image | Hosted image ID | Critical | High | All matches |
| --- | --- | ---: | ---: | ---: |
| Samba Bookworm | `sha256:57953901ebec5d78ced08bd2ad318ed8a4e78e034107be328287dd55114c1345` | 3 | 117 | 654 |
| Samba Trixie | `sha256:ff36e36dab2a44c22456afcd454e76ce12310610bf6ae4bd770fae0a3d1ce986` | 5 | 119 | 580 |
| Keycloak 26.8.2 | `sha256:4938c322f47d3736c580fc57bb335d35c784489bc7e6d8fbbd52dbdd1b27e72e` | 1 | 4 | 70 |

The checked artifact ZIP digests were `608e913d2e1799a72d21992fe6a46b43bcc1d6cb4f37f9b847275a37d0574e1c` (Bookworm) and `1edeef5a6c6ec84ecb4a33b6b1b35e2d785618376b6d2aba1c2f104067873a0e` (selected runtime images). The same vulnerability database version and build were used in both runs.

- Local candidate regression passed 451 Node/PostgreSQL tests and 46 Chromium cases. One expected default-profile skip passed in PostgreSQL Chromium. The dedicated production test exercised startup, PostgreSQL, OIDC, verified HTTPS, durable portal notifications, worker restart, enrollment, signed diagnostics and proactive monitoring. Repair policy was exercised in regression using controlled fixtures.
- Hosted Keycloak smoke and Samba LDAPS/federation passed. Hosted database, tests and browser jobs passed. Both image scans and the dependency audit failed. The dependency job reported four findings, including two moderate, one high and one critical. No release tag was created from the red PR.
- Keep PR #20 open for repair. Resolve or obtain compatible vendor builds for the remaining image findings, integrate Claude's dependency fix and reviewed redesign scope, then repeat the unchanged gates against the same resulting candidate.

[Bookworm rescan inventory](evidence/pr20/rescan-book-all-findings.csv) · [Selected images rescan inventory](evidence/pr20/rescan-current-all-findings.csv)
