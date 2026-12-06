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
