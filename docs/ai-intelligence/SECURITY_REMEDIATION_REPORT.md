# Security remediation report

**Container verdict FAIL. Dependency audit PASS. Production NO-GO.**

The original scan artifacts 15692608324 and 15693575375 and the rescan artifacts 15969807415 and 15970715033 were downloaded and verified against their GitHub SHA-256. The [finding inventory](evidence/image-findings.csv) lists every scanner package/advisory match, affected image ID, installed version, severity, fix status, fixed version where reported, and package role. Transitive dependencies require dependency and federation testing before removal.

| Image | PR 20 Critical / High / all | Candidate Critical / High / all | Remediation and blocker |
|---|---:|---:|---|
| Keycloak 26.8.2 | 1 / 4 / 70 | 1 / 4 / 73 | Upstream image digest preserved. Three SQLite High matches have a Red Hat RPM fix above the bundled release. No newer maintained official Keycloak release was found on 6 December. Bundled Java Critical CVE-2026-91403 has no listed fix for this package. The Guava High match names an Android version as the fix for the JRE artifact. A compatible JRE fix was not established. |
| Samba Trixie | 5 / 119 / 580 | 5 / 110 / 556 | Installed pinned libzstd1 and login.defs/passwd security updates, confirmed in the new SBOM. Remaining High/Critical matches lack scanner-provided fixed Debian versions, including the Python runtime finding CVE-2026-19445. |
| Samba Bookworm | 3 / 117 / 654 | 3 / 120 / 654 | Installed pinned libzstd1 security update, confirmed in the new SBOM. Remaining High/Critical matches lack scanner-provided fixed versions, including glibc CVE-2026-5450 and SQLite CVE-2025-7458. |

The Grype DB build moved from 2 December to 5 December. Counts reflect both image and advisory database changes. The Dockerfile changes target the packages published in Debian's security indexes for amd64. Scan threshold, SBOM generation, pinned base digests, TLS and LDAPS configuration retain their existing values. [Debian libzstd advisory](https://security-tracker.debian.org/tracker/CVE-2026-124851) · [Keycloak release channel](https://github.com/keycloak/keycloak/releases) · [PR 20 artifacts](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/47051953284) · [Candidate rescan](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/47607869881)

## Component ownership

The restricted single-host production profile uses installed AIIT API, web and worker modules, managed PostgreSQL, an HTTPS proxy and a configured external OIDC issuer. These three scanned images belong to synthetic enterprise federation qualification. Standalone AIIT requires OIDC, with no dependency on the synthetic Keycloak image, Samba build or SOCC. Optional enterprise federation requires qualification against its own supported identity and directory services. The separate virtual-office Compose stack belongs to isolated SOCC testing. Root infra/docker-compose.yml is loopback development infrastructure with separate Postgres, Redis, Keycloak and Mailpit tags. Its images are outside these two artifacts and their qualification remains unverified.

For the synthetic issuer, reassess a vendor rebuild carrying the SQLite fix and a supported JRE, or qualify a separately reviewed maintained test issuer. For Samba, assess a supported distribution with patched Samba, Python, Kerberos, TLS and system dependencies. An alternative needs a digest-pinned build, full scan, AD provisioning, verified LDAPS, restart/federation and a revised SBOM. Replacing individual vendor JARs or dropping essential dependencies has no qualified support path in this candidate.

## Application dependencies

Registry audit against the exact integration source reported zero advisories at every severity. Hosted quality, including the moderate threshold, also passed. The lockfile and previously integrated dependency fixes were preserved. [Hosted application checks](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/47607869904)

The rescans omitted the original libzstd1 CVE-2026-124851 rows and the Trixie login.defs/passwd CVE-2026-135901 rows. Confirmation of the package versions comes from the candidate's SBOMs. The two archive digests are 03fa1b6c0fce95c510620029be4439d62c74fb0255176ca1c60cd87b82e6bb12 (Bookworm) and 0794aae24706b0a6db709d29142708e07ab867c776bc32bcfe2dc5cbfef74aee (selected images).

## PR 24 follow-up — LDB package review

The clean branch and GitHub pull ref both contained evidence commit `fff4a6a592049a9f9a8f8c6b7bf2cb5e7cf85143` before this follow-up. Commit `6ecc7bfe040282dbf8e75886b5d3f461ea5d99e4` removes only the explicit `ldb-tools` dependency from [Trixie](../../infra/synthetic-enterprise/Samba.Dockerfile) and [Bookworm](../../infra/synthetic-enterprise/Samba.Bookworm.Dockerfile). The checked fixture scripts have no LDB CLI invocation, and no installed hard reverse dependency was found in the Debian package indexes. Samba's LDB libraries and Python bindings remain part of the runtime dependency graph. Production application code, lockfile, pinned base digests, TLS/LDAPS settings, scanner threshold, smoke and federation workflows have no changes relative to the previously qualified runtime.

### Findings and remediation paths

- **A — upstream image refresh.** Keycloak's stable release and Quay's latest 26.8.2 build resolve to the existing digest. `sqlite-libs` carries CVE-2026-119373, CVE-2026-119379 and CVE-2026-119586. The RHEL 9 fix is `0:3.34.1-12.el9_9`, above the version shipped in the official Keycloak image. For required OpenJDK CVE-2026-91403, Red Hat documents mitigation through `ca-certificates` for OpenJDK RPM installations. The SBOM shows `2026.2.92_v9.0.319-90.3.el9_8`, the build listed for RHEL 9 in RHSA-2026:88459. Whether the Keycloak JVM trust store reflects that fix remains unverified, and Grype continues to flag the JVM entry. The Guava advisory reports a patched Android coordinate for the bundled JRE artifact. A compatible vendor image carrying patched dependencies is the preferred option. [Quay tags](https://quay.io/repository/keycloak/keycloak?tab=tags) · [SQLite advisory](https://access.redhat.com/errata/RHSA-2026:104830) · [Red Hat JVM bulletin](https://access.redhat.com/security/vulnerabilities/RHSB-2026-012) · [RHEL CA advisory](https://access.redhat.com/errata/RHSA-2026:88459) · [Guava advisory](https://github.com/google/guava/security/advisories/GHSA-xxph-c9ww-hj94)
- **B — optional tooling.** The prior scan attributed Trixie CVE-2026-125628 and Bookworm CVE-2026-125628 and CVE-2026-58222 to `ldb-tools`. This prunes an affected binary package. The same advisories may still apply to retained Samba-related libraries.
- **C — package fixes unavailable in current suites.** Debian Security Tracker listed every prior Samba Critical/High package match as open in its scanned suite. Trixie's Critical findings are five binary packages from Python 3.13 under CVE-2026-19445. Bookworm's Critical findings are two glibc binaries under CVE-2026-5450 and `libsqlite3-0` under CVE-2025-7458. The complete inventory includes the High findings, source packages, installed versions, role and disposition. [Debian Security Tracker](https://security-tracker.debian.org/tracker/) · [Python 3.13](https://security-tracker.debian.org/tracker/CVE-2026-19445) · [glibc](https://security-tracker.debian.org/tracker/CVE-2026-5450) · [SQLite](https://security-tracker.debian.org/tracker/CVE-2025-7458)

Keep both gates in place. A maintained replacement Samba distro must demonstrate package fixes and pass the same SBOM, scan, provisioning, restart and TLS/LDAPS federation checks before replacing the current targets. A change to the two-target qualification matrix or a digest-specific VEX assessment of Keycloak's JVM and trust store requires owner review. No disposition in the CSV suppresses scanner output.

### Verified before and after

| Image | Before Critical / High / all | After Critical / High / all | Remaining distinct High/Critical advisories |
|---|---:|---:|---:|
| Keycloak | 1 / 4 / 73 | 1 / 4 / 73 | 5 |
| Samba Trixie | 5 / 110 / 556 | 5 / 109 / 549 | 35 |
| Samba Bookworm | 3 / 120 / 654 | 3 / 118 / 640 | 47 |

The before and after scans used the same Grype DB build, 2026-12-05T06:20:24Z. The rescan SBOMs confirm `ldb-tools` is absent in both images and `libldb2` and `python3-ldb` remain. Exactly three High package matches disappeared, one on Trixie and two on Bookworm, with no added High/Critical rows. Both gates still failed at the unchanged threshold. Rescan artifacts 15969819156 and 15969928539 passed GitHub archive digest verification. [Before](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/47607869881) · [After](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/47609310931)

Local build/typecheck, lint and shell syntax checks passed. All 461 Node tests passed with zero failures or skips. The supported PostgreSQL Chromium audit/OIDC subset passed 24/24. No local container engine was available. Hosted application quality, database, tests and Chromium all passed. [Application CI](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/47609310928)

Keycloak smoke passed in hosted CI. The Samba job badge was green, but its log shows an LDB provisioning failure before LDAPS became available in both the before and after runs. The current pipeline masks the federation script exit status through tee. Bookworm built and emitted a scan and SBOM. It has no separate federation job. Merge and production remain NO-GO. [Day 14 owner decision package](../development-reports/day13/qualification/OWNER_DECISION_PACKAGE.md)
