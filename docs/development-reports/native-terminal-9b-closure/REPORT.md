# Milestone 9B — native terminal integration and autonomous repair closure

1 December 2026 · isolated synthetic endpoint lab · local branches only (not pushed, not merged)

**All ten acceptance criteria passed in an isolated lab.** A native AIIT agent runs inside a measured Alpine guest. The guest's attested boot is bound to its identity. The agent enrolled over boot-bound mTLS as `workstation-001` → FIC-001 / office-asset-0 / office-sbu-0. It ran 11 read-only diagnostics natively, and unauthorized requests were rejected (22 API and gateway checks, 5 probes from inside the guest). An actual-target dry run passed. The owner approved two autonomous repair windows, and both repairs recovered the cache with independent SOCC verification. A stalled cache writer made the third repair refuse safely and escalate. The running office was not restarted or modified.

## Baselines and source

| | Baseline (accepted by Codex) | This work |
|---|---|---|
| AIIT | `5c6973b114bb4369f92e79e9e702cd34d65408bc` | branch `claude/m9b-native-terminal` at **`e10884675cb4f54259254bf80b5e65eb597f28b6`** (worktree `~/Documents/Work/aiit-m9b-native`) |
| SOCC | `33c096a0c3477ae70b7602b9bbc7759155b778cc` | branch `claude/m9b-native-terminal` at **`f5878291e3022d2989be7d8e09f7964e34c9abe0`** (worktree `~/Documents/Work/socc-m9b-native`) |

AIIT commits: `24e6d42` envelope module · `fa4349e` OIDC machine-agent gate · `4074471` process diagnostic, pilot adapter, autonomous authorization · `e108846` cancellation/revocation settlement (plus the report commit).
SOCC commits: `9ca9aaa` image builder, supervisor, launcher, gateway · `22e867c` unprivileged ping, guest gateway probes · `6b3d9fd` consumer permissions, scenario driver · `2b8c685` evidence collector · `f587829` stalled-writer fault.

## Artifact digests (final boot)

| Artifact | SHA-256 |
|---|---|
| Guest initramfs | `a77b49fea420dbb93c6b16e7e9088ade20ac7348b15ceea84d9ae0fb2f94f677` (38.1 MB) |
| Guest kernel (linux-virt 6.18.65, identical to the office kernel) | `4eb5c87867473f20f5ce5084c23f3dff587c84327f3fbba0cfe3157133c20c29` |
| Image manifest | `9a489e33708b0cff2afdb5c1434c7b88533a6318217186c3ee4aa9f3736ba131` |
| Agent bundle tree (7 files from AIIT `e108846`) | `4f21378d5c1103f227dc4dbec5d120940f3a7f7a41838f9f29e9aae1874f8114` |
| Supervisor `endpoint.py` | `098cc971626bef11d7c80675c5e26cd15ae420cf8db8a8b6426c70673a346034` |
| Package lock (33 packages) | `f28adccf45751ad17097d0c139c14adccf01be007aa5d41377706bd05f6de97a` |
| Signed APKINDEX (Alpine v3.23 main) | `38034123411088026d8b82dfb97a1a1527dba7ac2c46ae42c09bcae55d2cb378` |
| Alpine minirootfs 3.23.8 | `3f1bd6811370264cc363bb991ff15ac67621b239ea6e25ff2eb22af3d0641473` |
| Launcher binary `boot-endpoint` | `4488a56f6252e2600b8f1003488697c49db96b3e9167f153653c4f219fb8af32` |

Every build was run twice and produced byte-identical images (locked and unlocked resolution). Node.js is Alpine `nodejs 24.22.3-r0`; the agent runs its `.ts` sources with native type stripping and needs only Node built-ins.

## Acceptance

| Criterion | Result | Evidence |
|---|---|---|
| Native guest artifact verified | **PASS.** The builder checks the minirootfs digest and the APKINDEX RSA signature against keys from the verified rootfs. For each package it checks the RSA signature, the control-segment SHA-1 against the signed index, and the data SHA-256 against `datahash`. A substituted package, an edited index and a flipped byte were each refused, with no output produced. | `evidence/supply-chain-negative.txt`, `evidence/endpoint-packages.lock`, `evidence/lab/image-manifest.json` |
| Trusted device identity | **PASS.** The launcher seals the image (0400, `uchg`), measures it, refuses any digest other than the reviewed manifest, re-measures after the hypervisor loads it, and signs an Ed25519 attestation with a fresh boot nonce. The guest generates its own P-256 key and only a CSR leaves the VM. The client certificate's SAN is `urn:socc:endpoint:workstation-001:boot:<bootId>:initramfs:<sha256>`. All 6 attestations verify. | `evidence/lab/attestation-*.json`, `device-cert-*.pem`, `evidence-verification.json` |
| Scoped TLS connectivity | **PASS.** The VM has no network device. Its only route is guest loopback :9443 → vsock 9443 → a host Unix socket → a TLS 1.3 mTLS gateway. The gateway pins the issued certificate, allows 5 POST routes, binds the device ID to the certificate after enrollment, checks the Host header, and rate-limits. It forwards to AIIT on loopback. TLS is end to end from the agent to the gateway, and the launcher only relays bytes. | `evidence/lab/launcher-gateway-audit.jsonl.gz` |
| Secure device enrollment | **PASS** through the existing token workflow: IT admin `it1` (FIC-121) issued a 10-minute token for `workstation-001`/linux/office-sbu-0/FIC-001/office-asset-0. It was delivered over the console and stored by the agent as a 0600 credential under uid 1500. PostgreSQL holds the device, and the gateway records the device-to-boot binding. Revoke and re-enroll was exercised 3 times. | `evidence/*/postgres-records.json`, `evidence/lab/binding-*.json` |
| Native read-only diagnostics | **PASS, 11 of 11** on the final boot, all via signed jobs: os_info, hostname_uptime, cpu_memory, disk_storage, **process_summary** (new), ip_config, adapter_status, routing_table, dns_resolution, gateway_connectivity (unprivileged ICMP) and identity (`aiitagent`). | `evidence/final-boot/native-diagnostics.json` |
| Unauthorized execution rejected | **PASS.** 22 of 22 API and gateway checks: unregistered command, shell string in a parameter, non-allowlisted host, unknown parameter, 4 paths outside the approved directory, malformed manifest, pilot in AI mode, disabled high-risk command, unknown device, employee execution and token issuance, duplicate, out-of-unit employee and asset enrollment, no client certificate, foreign CA, same-CA unbound certificate, TLS 1.2. Also 5 of 5 probes from inside the guest using the real identity: out-of-scope route, read method, device-ID spoof, re-enrollment on the same boot, wrong Host. | `evidence/final-boot/rejections-api-gateway.json`, `gateway-probes-from-guest.jsonl` |
| Actual-target dry run | **PASS.** IT-controlled with a single-use IT approval (it2). The manifest listed the 2 oldest expired entries (1,048,576 B) and skipped young entries. The SOCC observer confirmed the cache was unchanged. A dry run attempted too early was correctly refused with `NOTHING_ELIGIBLE`. | `cache-run1/dry-run-it-controlled*.json`, `cache-run2/…` |
| Authorized autonomous repair | **PASS, twice, under owner approval** (Tawsif in the project thread at 12:42 and 17:26 Dhaka) and a CTO approval in AIIT. The engine ran a dry run, re-derived and bound the manifest digest, reserved budget, then evicted exactly 2 entries. Jobs show `MODE_A_AI_AUTOMATIC`, `ALLOWED_AUTOMATIC`, no per-job approval, and a reference to the authorization. A run attempted before the window opened was refused. | `cache-run1/run-autonomous-repair.json`, `cache-run2/run-recovery.json` |
| Recovery independently verifiable | **PASS.** The root observer in the guest is independent of AIIT and the agent. Before repair: probe write `ENOSPC`, 45,056 B free. After: probe write and read-back verified, 1,093,632 B free. The control-file digest, mount identity and every surviving entry (inode and SHA-256) were unchanged. The employee closed the ticket (INC-2026-1241 run 1, INC-2026-1242 run 2). | `observe-*.json`, `employee-confirmation.json` |
| Complete audit evidence | **PASS.** Hash-chained launcher and gateway audit of 9,431 records, chain intact. AIIT `AuditLog` and job, approval and authorization rows were dumped from PostgreSQL. The evidence contains no keys, tokens or agent secrets (checked automatically). | `evidence/lab/evidence-verification.json` |
| Safe escalation on failure | **PASS.** A cache writer was made to stall while holding the writer lease. The dry run succeeded, but the eviction refused before changing anything: `A cache writer holds the lease; nothing was removed`. The job FAILED, its reservation was released, and the ticket logged `TERMINAL_EXECUTION_FAILED` with escalation to IT. This intake category had already routed the ticket to IT, so its status didn't change. Unit tests also cover escalation on emergency stop, revocation and `NOTHING_ELIGIBLE`. | `cache-run2/run-failure-stalled-writer.json` |

## Contract changes (explicit, for review)

1. **OIDC machine agents (`fa4349e`).** Under `AUTH_MODE=oidc` every write required the browser Origin, so no native agent could ever enroll. A POST to `/api/terminal/devices/enroll` or `/api/terminal/agent/*` that carries **neither cookie nor Origin** now skips that browser gate and is authenticated by token or device credential as before. Cookie- or Origin-bearing requests keep the existing checks.
2. **Registry.** New `diag.system.process_summary@1.0.0` (LOW; fixed `ps -o pid,user,stat,comm`). `repair.system.cleanup_approved_temp@1.1.0` moved from "reserved, disabled, no adapter" (9A) to a Linux built-in adapter. It is **still approval-gated and never AI-selectable**. Parameter `pattern` is now enforced.
3. **New authorization type** `TerminalAutonomousAuthorization`, with migration `20261201000100`. IT proposes exact terms for one device, including the 9A ceilings and a window of at most 24 h ending by 10 Dec 2026 18:00 Dhaka. The CTO approves through the existing approval route; the proposer can never approve their own. The authorization alone lets the engine dispatch 1.1.0. The device identity, enrollment-token contract and existing per-job approval binding are unchanged.
4. **Agreed deviations** (owner-approved at 12:42 Dhaka): a 120 s minimum entry age instead of 24 h, and containment by dedicated mount, directory permissions (only `aiitcache` and `aiitagent` via group `aiitshared`), writer lease and per-entry inode/size/ctime/SHA-256 recheck instead of `openat2(RESOLVE_BENEATH)`, which Node.js lacks.

## Regression (AIIT `e108846`, SOCC `f587829`)

Build and lint passed. AIIT serial: **356/356**. PostgreSQL: **59/59**. Security: **55/55**. Standalone SOCC: **52/52**. Vendored SOCC: **50/50**. Focused terminal and pilot suites: **21/21**. Logs are in `evidence/regression/`. Playwright (Chromium) was not re-run: no web code changed.

## Outstanding items and limitations

- **Owner review needed before merge.** The four contract changes above, and the superseded 9A "1.1.0 stays disabled" decision.
- **One transient `PERSISTENCE_FAILURE` (409).** The first failure-run start was rolled back and committed nothing, most likely PostgreSQL serialization contention with a concurrent heartbeat. The retry succeeded. It's recorded in `run-failure-attempt1-persistence-409.json`. A bounded retry in the engine route would remove it.
- **The guest has no NIC by design,** so routing is empty and DNS is answered from `/etc/hosts`. Reaching office DNS or mail from this endpoint needs a separately reviewed network attachment.
- **Pre-existing AIIT sanitizer false positive.** `free -m` rows are redacted as `[REDACTED_CARD]` (the card-number pattern matches space-separated digits).
- **Noisy gateway audit.** Every heartbeat is logged (about 30 records a minute). A heartbeat filter would reduce this.
- **Synthetic CTO approval.** The in-AIIT CTO approval was given by this session using the synthetic CTO account, on the owner's explicit instruction in the thread.
- **Boot-bound authorizations.** Image changes need a new boot, re-enrollment and a new authorization. This is intended.
- **Not done.** Integration into the running office's employee VM: it would need an office restart and an image change, which were out of scope.

## Integration handover

**Codex (integration baseline).** Review and cherry-pick in order: AIIT `24e6d42`, `fa4349e`, `4074471`, `e108846` onto the accepted baseline; SOCC `9ca9aaa…f587829`, which is all new files under `live-lab/endpoint/`. No existing SOCC files changed. The prisma client must be regenerated (`prisma generate`) after the migration. Nothing was merged or pushed, and the Codex and Antigravity worktrees were not touched.

**Antigravity (independent acceptance).** Reproduce on a separate lab directory and port:

```sh
cd socc-m9b-native
python3 live-lab/endpoint/build_endpoint_image.py --aiit-root ../aiit-m9b-native --out /tmp/img --cache /tmp/apk
shasum -a 256 /tmp/img/initramfs.gz    # expect a77b49fe…f677 at AIIT e108846
SOCC_AIIT_ROOT=../aiit-m9b-native node live-lab/endpoint/aiit-instance.mjs 13971 <lab>/aiit-instance.json
node live-lab/endpoint/endpoint-lab.mjs serve <lab> /tmp/img http://127.0.0.1:13971   # needs <lab>/bin/boot-endpoint (swiftc + codesign with live-lab/virtualization.entitlements.plist)
# control socket <lab>/control.sock: POST /boot, POST /enroll {enrollmentToken}, POST /guest/<op>
node live-lab/endpoint/scenario.mjs fault|observe|dry-run|propose|approve|ticket|run|confirm|db <evidenceDir> …
node live-lab/endpoint/collect-evidence.mjs <lab> <evidenceDir>
```

`scenario.mjs` and `aiit-client.mjs` currently assume the lab at `~/Documents/Work/m9b-endpoint-lab`; change that path for a second lab. The live lab (VM, AIIT on 13961, PostgreSQL) is still running for inspection, and the authorization is revoked.
