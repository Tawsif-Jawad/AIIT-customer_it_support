# Day 13 and Day 14 owner decision package

Reviewed on 6 December 2026, Asia/Dhaka. Draft PR 24 points to `d99ab470d8ed9361d0342327549070418e68dc41` before this evidence package. Application baseline is `0f4bfe9da5a0e717dc69fca0672d6a2c00e834f7`. Day 13 is **PARTIAL / BLOCKED**. Day 14 is **ON HOLD**. Merge and production are **NO-GO**.

## Exact qualification status

| Target | Result | Evidence and unresolved dependency |
|---|---|---|
| Keycloak 26.8.2 | **FAIL** 1 Critical / 4 High. HTTPS/OIDC smoke passed. | Quay tags latest, 26.8.2 and 26.8.2-3 all resolve to the reviewed digest `sha256:7e66a96e4739239070aeaf72e4c5decf0f7f682cfc725b9f7ea2b336eaba38b3`. The release API still returns 26.8.2. Its unchanged amd64 image ID contains SQLite `3.34.1-11.el9_8`, below the fixed RHEL RPM `0:3.34.1-12.el9_9`. The Guava and JVM findings remain. The CA RPM is at Red Hat's mitigated RHEL 9 version. Effective JVM trust and Keycloak configuration remain unverified. |
| Samba Trixie | **FAIL** 5 Critical / 109 High. Federation failed before LDAPS. | PR 24 jobs 145950979671 and 145955558877 both show `Samba exited before accepting LDAPS`, followed by an LDB operations error opening the secrets DB. The same failure predates removal of the LDB CLI. The workflow's default `bash -e` pipeline returns tee's success even when the federation script fails. Validate provisioning independently before attributing the failure to the package change. |
| Samba Bookworm | **FAIL** 3 Critical / 118 High. No federation coverage. | The job builds, inventories and scans Bookworm. The selected-runtime export and federation always use Trixie. |
| AIIT-SYNTH-EXC-001 | **PENDING APPROVAL — NOT EFFECTIVE** | Missing formal package on development, verified controls, signatures, protection rules and live authority. The current verifier denies execution. |

[PR 24 scan and smoke](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/47609310931) · [Latest federation log](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/47609310931/job/145955558877) · [Earlier federation log](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/47607869881/job/145950979671) · [Application CI](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/47609310928) · [Keycloak releases](https://github.com/keycloak/keycloak/releases) · [Red Hat trust bulletin](https://access.redhat.com/security/vulnerabilities/RHSB-2026-012)

### Maintained Samba alternatives

The existing Debian amd64 package and tracker comparison recorded all 114 Trixie and 121 Bookworm remaining High/Critical rows open in their respective suites. The Critical rows are five Python 3.13 binaries on Trixie and two glibc binaries plus SQLite on Bookworm. The exact per-package evidence remains in the [finding inventory](../../../ai-intelligence/evidence/image-findings.csv). With the reviewed package sets and scanner database, neither target can pass by repinning to its already-installed package revisions. The diagnosis is suite-specific and can change with distro fixes or new scanner evidence.

Ubuntu 24.04 LTS is a candidate for a disposable build because Canonical lists Python 3.12 fixed for CVE-2026-19445 in `3.12.3-1ubuntu0.18`. That is evidence for one advisory only. A maintained Ubuntu base with a supported Samba AD DC package still needs locked repository inputs, an amd64 base digest, and a real whole-image scan plus federation qualification. A distroless or hardened base would need a supported way to carry Samba, Samba's provisioner and their Python/LDB/TLS dependencies. Merely copying these from an affected donor preserves its exposure and can break package reporting. No alternative has demonstrated 0 Critical / 0 High plus working AD DC and federation. [Canonical Python advisory](https://ubuntu.com/security/CVE-2026-19445) · [Debian Security Tracker](https://security-tracker.debian.org/tracker/)

## Nine-condition Day 14 audit

| Gate | Status | Evidence and exact action |
|---|---|---|
| 1. Formal exception complete | **BLOCKED** | The PR has the seven core documents. Current remote development `187ee3d02b1d6294241f12caad0503f772fd87b3` lacks `SECURITY_RISK_ASSESSMENT.md` in the gate directory. The approval and risk text also carries older counts and image identity. Put a complete reviewed package with current inventory and exact scanned amd64 image IDs on the authorized development ref. |
| 2. Compensating controls | **PARTIAL / FAIL** | Keycloak smoke logged TLS, discovery, RS256 and no IPv4 default route. Application CI and retained vulnerability artifacts passed their own jobs. The Samba script exited at provisioning. No current complete federation egress probes, LDAPS negative checks, SBU/role checks, restart and full teardown evidence followed. Obtain passing same-run evidence and correct the pipeline under explicit owner authorization. |
| 3. Explicit risk acceptance | **MISSING** | Owner must issue the exact exception approval statement and all six acknowledgements after scope and evidence are reconciled. |
| 4. Timestamp and signed record | **MISSING** | Record actual UTC and Asia/Dhaka approval times and exact UTC expiry +14 calendar days on development. Issue signed Decision A using the owner-controlled key. |
| 5. Active and unexpired | **NO** | No effective validity window exists. Check trusted UTC strictly before expiry and authoritative unrevoked status before and during execution. |
| 6. Scope match | **DESIGN MATCH ONLY** | The proposed fictional isolated office workload fits in principle. No reviewed execution ID, fixture digest, targets or same-run proof exists. Bookworm retirement does not change the exception's named Keycloak/Trixie scope. |
| 7. Separate start instruction | **MISSING** | Owner separately directs Antigravity to start after approval. Sign Decision B against Decision A's canonical hash, reviewed commit, allowed activity and unique execution ID. |
| 8. Clean development baseline | **NOT SATISFIED** | The inspected worktree is the PR branch. Remote development was read without checking it out. Verify a separate clean checkout exactly matches the reviewed remote development commit before execution. |
| 9. Trusted path | **BLOCKED** | Public Environment API returned 200 with empty protection rules, admin bypass enabled and no ref policy. Current CLI returned denial and exit 1. Supply independent review, no self-review or admin bypass, development-only protection, owner-key provenance, trusted UTC, revocation and single-use consumption, effective isolation and a deadline/teardown supervisor. The Day 14 dispatch definition was absent from the available default-branch ref. The existing audit requires owner decision on the default-branch stub or a separately reviewed owner-controlled admission route. |

Day 13 CI evidence is useful for control-by-control comparison. The live supervisor must still acquire current evidence under the same authorized execution. The prior report's green Samba federation statement is superseded by the actual job logs above.

## Ranked options and execution recipes

### 1. Clean image qualification

Preferred. Recheck official releases and distro package indexes, qualify a digest-pinned Keycloak rebuild with updated SQLite, compatible Guava and JVM trust evidence, and qualify maintained Samba packages. Keep both Samba jobs. Apply only exact reviewed digest/package substitutions in `infra/synthetic-enterprise/compose.yml`, `Samba.Dockerfile` and `Samba.Bookworm.Dockerfile`. The current vendor digest and both Debian images still fail, so there is no substitute production diff approved by this evidence.

Run on disposable Linux amd64 CI, from the repository root, after verifying no shared Docker context or real credentials are present. Use pinned registry inputs. Allow no live egress or published service ports. The existing hosted federation setup installs PostgreSQL 16, NSS tooling and Chromium. A passing federation must exercise the selected image ID and complete the full script.

```bash
set -euo pipefail
export AIIT_IMAGE_EVIDENCE_DIR="$RUNNER_TEMP/current-image-security-evidence"
export AIIT_SAMBA_EXPORT_DIR="$RUNNER_TEMP/selected-samba-runtime"
scan_status=0
bash infra/synthetic-enterprise/scan-images.sh || scan_status=$?
bash infra/synthetic-enterprise/smoke.sh
AIIT_SAMBA_SCANNED_ID="$(cat "$AIIT_SAMBA_EXPORT_DIR/image-id.txt")" \
  PG_BINDIR=/usr/lib/postgresql/16/bin bash infra/synthetic-enterprise/federation.sh \
  2>&1 | tee "$RUNNER_TEMP/federation.log"
bookworm_status=0
AIIT_IMAGE_EVIDENCE_DIR="$RUNNER_TEMP/bookworm-candidate-security-evidence" \
  bash infra/synthetic-enterprise/scan-images.sh bookworm || bookworm_status=$?
test "$scan_status" -eq 0 && test "$bookworm_status" -eq 0
```

For an owner-approved CI repair, the exact minimum diff is to insert `set -o pipefail` as the first line of the federation job's multiline `run` block, directly above `mkdir -p federation-evidence`. The existing upload remains `if: always()`. Run the reproduction command directly first to see the real provisioning exit. Stage only the reviewed change separately after authorization. No workflow change is applied by this package.

### 2. Retire Bookworm and submit independently verified digest-specific mitigation evidence

Second. Owner must explicitly approve the reduced target matrix and any eventual VEX record separately. The exact workflow deletion would start at the top-level `  samba-bookworm-candidate:` key and end at its final `if-no-files-found: error`. It removes the Bookworm scan, build check and `bookworm-candidate-security-evidence` upload. It does not change selected Samba export or federation, because the latter depends only on `image-scan`. It also does not clear the Keycloak/Trixie High/Critical rows or fix provisioning. Before applying, inspect GitHub required-check and external consumer settings for that job name. Replace neither a failing check nor an existing required context without explicit review. Preserve existing artifacts and the Bookworm Dockerfile as historical qualification inputs.

A VEX proposal requires exact OCI manifest and platform image IDs, affected package identity, advisory, verified trust boundary, artifact hashes, expiry/recheck triggers and independent reviewer. The CA package version alone cannot justify the JVM disposition. SQLite, Guava and remaining Samba findings need their own evidence. No VEX record is included or applied.

### 3. Scoped AIIT-SYNTH-EXC-001

Third. Keeps scan status red and can authorize a separately reviewed synthetic-only Day 14 workload once all nine conditions pass. It does not clear merge or production gates. The owner risk acknowledgement must cover the still-failing raw scans and their current counts, Day 13 partial/blocked, production NO-GO, synthetic-only isolation/fictional data, exact 14-day expiry without automatic renewal, and a separate start instruction. Amend draft risk text with measured evidence before obtaining approval. No checkboxes, signatures or timestamps are fabricated.

Owner actions follow [the approval record](../risk-exception/EXCEPTION_APPROVAL_RECORD.md), [trusted infrastructure contract](../risk-exception/OWNER_AUTHORIZATION_INFRASTRUCTURE.md) and [independent audit](../risk-exception/INDEPENDENT_AUTHORIZATION_AUDIT.md). Confirm a clean development ref with `git status --short --branch` and compare `git rev-parse HEAD` with `git ls-remote origin refs/heads/development`. Until the verified live adapter and supervisor are wired, the direct preflight command below is a negative control and must deny.

```bash
node scripts/synthetic/day14-preflight.ts day14-synthetic-simulation
```

## Reproducible JVM trust check on a hosted disposable runner

Prepare a reviewed `rhsb-2026-012.sha256` manifest containing one SHA-256 DER fingerprint per line for the vendor-identified roots and compromised/intermediate variants, including relevant cross-signs. Record vendor provenance and verify the manifest against the bulletin independent of the probe. A blank, malformed or duplicated manifest fails. Do not infer completeness from an exit code.

```bash
set -euo pipefail
image='quay.io/keycloak/keycloak:26.8.2@sha256:7e66a96e4739239070aeaf72e4c5decf0f7f682cfc725b9f7ea2b336eaba38b3'
expected='sha256:4938c322f47d3736c580fc57bb335d35c784489bc7e6d8fbbd52dbdd1b27e72e'
work="$(mktemp -d "$RUNNER_TEMP/aiit-jvm-trust.XXXXXX")"
trap 'rm -rf "$work"' EXIT
install -m 0644 "$RUNNER_TEMP/rhsb-2026-012.sha256" "$work/fingerprints"
javac --release 17 -d "$work" docs/development-reports/day13/qualification/JvmTrustAnchors.java
chmod 0755 "$work"
docker pull --platform linux/amd64 "$image"
test "$(docker image inspect --format '{{.Id}}' "$image")" = "$expected"
sha256sum "$work/fingerprints"
docker run --rm --network none --read-only --cap-drop ALL \
  --security-opt no-new-privileges:true --mount "type=bind,src=$work,dst=/probe,readonly" \
  --entrypoint java "$expected" -cp /probe JvmTrustAnchors /probe/fingerprints
```

This checks the image's default JSSE accepted anchors. Before drawing conclusions about Keycloak, verify the rendered issuer launch arguments, effective `JAVA_OPTS`, `javax.net.ssl.trustStore`, `KC_TRUSTSTORE_PATHS`, mounted trust material, and RPM SBOM. Examine names and hashes of public artifacts, with no unrestricted environment dumps. If Keycloak loads an additional or different store, test that effective store. For retained parent roots or intermediate block-list mitigation, use independently obtained public certificate chains and offline Java PKIX validation with a trusted positive control and evidence of rejection for the expected trust reason. Absence from the default anchor list by itself does not prove a chain can't validate through another anchor. Never contact a live compromised endpoint. Keep the actual HTTPS OIDC smoke and Samba LDAPS negative verification separate.

Locally the probe compiled on JDK 17. It accepted the absent-fingerprint case and rejected an installed local anchor and an empty manifest. No Docker engine was available locally. The pinned-image probe, manifest verification and representative Keycloak trust-path test have not run. The scan result remains unchanged pending evidence.

Clean images remove the vulnerability blocker. The current Day 14 entry points still require a reviewed admission path and will continue to deny. A clean-image route needs its own reviewed authorization contract and same-run isolation proof. It cannot use an exception approval that was never issued.

To preview the exact owner-gated workflow changes without writing the workflow, run from the reviewed checkout. Review the two changes independently. The second command prints the standalone Bookworm retirement diff.

```bash
workflow=.github/workflows/synthetic-enterprise.yml
sed '/^          mkdir -p federation-evidence$/i\
          set -o pipefail
' "$workflow" | diff -u "$workflow" -
sed '/^  samba-bookworm-candidate:$/,$d' "$workflow" | diff -u "$workflow" -
```

The diff commands return 1 when they find changes. The Bookworm preview assumes it remains the final job, as it is at the reviewed commit. Reinspect the YAML and any check dependencies before applying to a later revision.
