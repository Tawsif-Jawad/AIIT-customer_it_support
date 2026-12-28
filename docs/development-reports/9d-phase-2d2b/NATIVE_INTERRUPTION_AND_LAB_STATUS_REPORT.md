# Milestone 9D Phase 2D.2B — Native Interruption Validation & Existing Lab Read-Only Status Report

**Date:** 2026-12-06 (06:49 UTC / 12:49 +06:00)  
**Reviewed Candidate Source:** `claude/m9d-2d2a-integration` at `d461658f69ea4677c8455915334b0dd0d0b79b62`  
**Destructive Repair Dispatches:** **0** (stopped strictly at the authorization boundary)  
**Verdict (Evidence-Specific):**
- **Step 4 Native Interruption Validation (Separate Disposable Lab):** **PASS** (3/3 native interruptions passed: API `SIGKILL`, guest-to-gateway L4 relay cut, and abrupt PostgreSQL `pg_ctl -m immediate` outage, with clean reconciliation, zero duplicate incidents/notifications, and clean teardown).
- **Existing Phase 2D.2B Staged Trial Lab (`/tmp/aiit-2d2b.yjYl6Y`, port `13971`):** **NOT LIVE (cleared by host reboot on 2026-12-05).** Per owner constraint, nothing was restarted or re-staged.
- **Phase 2D.2 Acceptance / Production Readiness:** **NOT CLAIMED (`NO-GO` until owner re-staging decision, second-person `office-sbu-0` CTO provisioning, allowlist setting, and separately authorized single dispatch).**

---

## 1. Read-Only Health & Reboot Check on Existing Labs

Read-only loopback `GET` probes (`/app`, `/api/health`, `/health`, `/`) and filesystem checks were executed at `2026-12-06T06:20:08.342Z` ([existing-labs-readonly-check.json](evidence/existing-labs-readonly-check.json)).

| Port / Path | Role | Read-Only State | Evidence |
|---|---|---|---|
| `127.0.0.1:13961` | Retained shared AIIT demo | **OFFLINE (`ECONNREFUSED`)** | `connect ECONNREFUSED 127.0.0.1:13961` |
| `127.0.0.1:13962` | Retained shared SOCC demo | **OFFLINE (`ECONNREFUSED`)** | `connect ECONNREFUSED 127.0.0.1:13962` |
| `127.0.0.1:13964` | Retained Phase 2C.2 endpoint lab | **OFFLINE (`ECONNREFUSED`)** | `connect ECONNREFUSED 127.0.0.1:13964` |
| `127.0.0.1:13970` | Phase 2D.2A read-only endpoint lab | **OFFLINE (`ECONNREFUSED`)** | `connect ECONNREFUSED 127.0.0.1:13970` |
| `127.0.0.1:13971` | Phase 2D.2B trial lab (`/tmp/aiit-2d2b.yjYl6Y`) | **OFFLINE (`ECONNREFUSED`)** | `connect ECONNREFUSED 127.0.0.1:13971`; `/tmp/aiit-2d2b.yjYl6Y` absent |

### Host Reboot Evidence & `MANIFEST_READY` Eligibility Note
- `sysctl kern.boottime` reports `{ sec = 1796409763, usec = 453187 } Sat Dec 5 00:42:43 2026` (`2026-12-04T18:42:43.453Z`).
- The Phase 2D.2B trial lab (`/tmp/aiit-2d2b.yjYl6Y`, `device-7ea477dd-56b0-4917-9a01-970f61a925c6`, incident `1d8f0121-55b4-40cb-ad78-de20716e3089`) was staged on `2026-12-02T08:50:37.886Z`. As noted in `PHASE_2D2B_TRIAL_PREPARATION_REPORT.md`, `/tmp` directories, sealed guest images, and volatile `tmpfs` faults do not survive a host reboot.
- Because `13971` and `/tmp/aiit-2d2b.yjYl6Y` did not survive the `2026-12-05` reboot, the post-`2026-12-03 08:51:38 UTC` `MANIFEST_READY` read-only check on `device-7ea477dd-…` could not be executed against that lab, and **no lab was restarted or re-staged**.

---

## 2. Native Interruption Validation on Separate Disposable Lab (Step 4)

A brand-new, separate disposable lab (`/tmp/aiit-2d2b-int.iEgbZU`, port `13972`, disposable PostgreSQL `/tmp/aiit-day5-Uu9xbB` on port `64813`, `systemId = 7716078935612236711`) was built from exact reviewed commit `d461658f69ea4677c8455915334b0dd0d0b79b62` while leaving ports `13961`, `13962`, `13964`, `13970`, and `13971` untouched ([native-interruptions.json](evidence/native-interruptions.json), [run-native-interruptions.mjs](evidence/run-native-interruptions.mjs)).

- **Measured Guest & Attestation:** Boot `802e646c6235e1c6b49f33150d565aaa`, `kernelSha256 = 4eb5c878…`, `initramfsSha256 = d811f535…`, `agentBundleTreeSha256 = 3a18fa0f…`, Ed25519 boot signature verified, `network = none`, `sealedImmutable = true`, `remeasuredAfterStart = true`.
- **Read-Only Policy Enforcement:** `repair-policy.json` set to `{ "scopedActivations": [], "highSeverityRepairAllowlist": [] }` (mode `0600`). Enrolled `workstation-001` (`device-ebd149f0-2fae-45d4-81e9-2a1a807ae72a`, boot-bound EC P-256 mTLS cert) and staged bounded 4 MiB `tmpfs` pressure (`4,096` bytes free, `ENOSPC`, incident `cc1f0b50-16bd-49f5-8156-334db2bdb1ec`) so continuous 10s low-storage telemetry ran across all three native outages.

### Native Interruption Results

| Test | Native Fault Mechanism | Outage Duration | Recovery Timings | Post-Recovery Diagnostic | Reconciliation & Deduplication Counts | Verdict |
|---|---|---|---|---|---|---|
| **(a) API Interruption** | `SIGKILL` of live AIIT API (`PID 21407`) while read-only `diag.network.gateway_connectivity@1.0.0` (`exec-3082f65c-…`) was actively `RUNNING` in guest (`PID 386`) | `10,055 ms` (`7` gateway `502 UPSTREAM_UNAVAILABLE` denials) | API resume (`PID 21575`): `529 ms`; signed heartbeat recovery: `1,373 ms` | `diag.system.cleanup_manifest@1.1.0` (`exec-9c03c3d1-…`) `SUCCEEDED` (`2,269 ms`, HMAC + verification passed) | In-flight job reconciled to `INTERRUPTED_NEEDS_REVIEW` (`attempts = 1`, `0` replays, `0` stranded); `incidents = 1`, `empNotices = 1`, `itNotices = 1`, `repairs = 0` | **PASS** |
| **(b) Network / Relay Interruption** | L4 severing of active (`1` stream) & incoming (`22` dropped attempts) vsock-to-gateway Unix sockets across `heartbeatStaleMs` (`45,000 ms`) | `45,064 ms` (`0` mTLS handshakes accepted during cut) | `ACTIONABLE -> OFFLINE` detected in `44,967 ms` (`409 DEVICE_OFFLINE` enforced, `0` host fallback); `OFFLINE -> ACTIONABLE` + fresh mTLS handshake in `6,745 ms` | `diag.system.cleanup_manifest@1.1.0` (`exec-00ad97a1-…`) `SUCCEEDED` (`2,222 ms`, HMAC + verification passed) | Incident `cc1f0b50-…` preserved; `incidents = 1`, `empNotices = 1`, `itNotices = 1`, `outboxJobs = 0`, `repairs = 0` | **PASS** |
| **(c) PostgreSQL Interruption** | Abrupt `pg_ctl -m immediate -w stop` followed by `pg_ctl start` on cluster `7716078935612236711` while API (`PID 21575`), workers, gateway (`+17` forwards), and guest agent (`PID 386`) stayed running | `12,122 ms` (`503 PERSISTENCE_FAILURE` on `/api/health`, `/api/device-health`, and execution writes; `0` partial writes) | Live API `/api/health -> 200` (same `PID 21575`, no API restart): `382 ms`; agent heartbeat recovery: `708 ms` | `diag.system.cleanup_manifest@1.1.0` (`exec-8535cb08-…`) `SUCCEEDED` (`2,223 ms`, HMAC + verification passed) | `incidents = 1`, `routedAudits = 1`, `empNotices = 1`, `itNotices = 1`, `outboxJobs = 0`, `proactiveTickets = 0`, `runningJobs = 0`, `repairs = 0` | **PASS** |

### Security Invariants & Clean Teardown Verification
- **Zero Destructive Dispatches:** `repairJobsCreated = 0`, `repairDispatchesExecuted = 0`, `terminalApprovalsCreated = 0`.
- **Protected Control File Integrity:** SHA-256 `b8fd0cfb4251a24b8a85549a004428e7f650b6faacba0c86c3e7b176528b1474` identical before and after all faults and interruptions.
- **Clean Disposable Teardown:** `/tmp/aiit-2d2b-int.iEgbZU` removed (`true`), `/tmp/aiit-day5-Uu9xbB` removed (`true`), `/tmp/socc9b-9b7041fd83` removed (`true`), port `13972` closed (`true`), `teardownErrors = []`.
- **SysV Shared Memory (`ipcs -m`):** `1` pre-existing segment before (`id = 65536`), `1` after (`id = 65536`), **`0` leaked segments**, and running segments were never touched.

---

## 3. Remaining Owner Steps Before the Single Authorized Phase 2D.2B Trial Dispatch

Because the host reboot on `2026-12-05` cleared `/tmp/aiit-2d2b.yjYl6Y` (port `13971`), executing the single authorized Phase 2D.2B trial requires the following owner-controlled sequence:

1. **Owner Source Review & Re-Staging Decision:**
   - Complete owner review of `d461658f69ea4677c8455915334b0dd0d0b79b62` (`claude/m9d-2d2a-integration`).
   - Authorize re-staging a fresh Phase 2D.2B isolated trial lab on `13971` (using `docs/development-reports/9d-phase-2d2b/evidence/run-trial-preparation.mjs`, with scoped activation of `repair.system.cleanup_approved_temp@1.3.0` for that enrolled device and image only, and `highSeverityRepairAllowlist: []`), then keep the host un-rebooted for the **24-hour + 60-second** file-age eligibility window (`minAgeSeconds = 86,400`).
2. **Provision Genuine Second-Person Approver (Owner Action):**
   - Provision a distinct `CTO` account in business unit `office-sbu-0` inside the trial lab's OIDC issuer, held by a real second person with their own credentials and browser session (never `it1@example.test` / `FIC-121`, and not `FIC-129` in `office-sbu-2`).
3. **Lab Policy Allowlist & Read-Only Manifest Verification (Post-24h Eligibility Window):**
   - Only after the 24-hour file-age window passes and separate dispatch authorization is granted, add `"repair.system.cleanup_approved_temp@1.3.0"` to `highSeverityRepairAllowlist` in `<trial-lab>/repair-policy.json` (re-read dynamically without restarting the API).
   - Sign in as `it1@example.test` (`office-sbu-0`), run the read-only cleanup manifest on the active storage incident, and confirm `MANIFEST_READY` (`2` eligible files, `1,048,576` bytes, ~`25.1%` projected free space, meeting recovery criteria). Stop immediately on any other result.
4. **Independent CTO Approval & Single Dispatch:**
   - As `it1@example.test`, request approval for that exact manifest digest (15-minute manifest TTL, 30-minute approval TTL).
   - Have the second-person `office-sbu-0` CTO independently verify the device ID, incident ID, `1.3.0` runbook, manifest digest, 2-file / 1 MiB bounds, and recovery projection, then approve.
   - Verify single dispatch (`RECOVERY_VERIFIED`), automatic sealed `disk_storage` and `approved_cache_capacity` checks, independent `/guest/cache-observe` readback, intact control-file SHA-256, and single employee + IT recovery notices. Never re-dispatch on any unexpected outcome.

---

## Evidence Artifacts
- [existing-labs-readonly-check.json](evidence/existing-labs-readonly-check.json) — Read-only status of ports `13961`, `13962`, `13964`, `13970`, `13971`, `/tmp/aiit-2d2b.yjYl6Y`, and `kern.boottime` reboot proof.
- [native-interruptions.json](evidence/native-interruptions.json) — Structured timings, gateway/PostgreSQL reconciliation counts, HMAC verification, control-file hashes, teardown proof, and SysV shared-memory snapshots.
- [run-native-interruptions.mjs](evidence/run-native-interruptions.mjs) — Reproducible read-only disposable lab runner for Step 4 native interruptions.
