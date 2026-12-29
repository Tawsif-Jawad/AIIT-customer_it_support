# 04 — Synthetic Incident Acceptance Matrix & 05 — Independent End-to-End Acceptance Report

**Date:** 2026-12-01  
**Evidence Sources:**
- [post-restart-email-journey.json](../socc-3.0-milestone-closure/evidence/post-restart-email-journey.json)
- [wizard-catalog-mapping.json](../socc-3.0-milestone-closure/evidence/wizard-catalog-mapping.json)
- [my-files.json](../socc-3.0-milestone-closure/evidence/my-files.json)
- [01-socc-and-aiit-integration-suites.log](logs/01-socc-and-aiit-integration-suites.log)

---

## 1. Independent End-to-End Acceptance Journeys (Phase 4)

### A. Successful Approval-Assisted Recovery Journey (`REQ-2026-1014` — **PASS**)
1. **Employee reports problem**: Employee 01 (`employee1@example.test`) experiences real IMAPS `CONNECTION_REFUSED` on `workstation-001` during `FAULT-MAIL-INCOMING-001` (`0210e4ef-c033-4746-a5ef-bc67f4cce795`), clicks **Get IT Support**, signs in via OIDC popup, and submits `"I cannot receive emails."`
2. **AIIT classifies & identifies employee/device**: Admits `REQ-2026-1014` (`cat-socc-mail`, `FIC-001`, `OFFICE-ALDER`, `workstation-001`) with zero SOCC fault IDs leaked to the employee view.
3. **Authorized diagnostics & pre-approval tracking**: AIIT validates fresh receive-side failure (`imap: false, smtp: true, smtpAuth: true`); SOCC bridge links `REQ-2026-1014` and displays `Waiting for approval`.
4. **Authorized repair & independent SOCC verification**: `IT_ADMIN` (`it1@example.test`) clicks `#btn-approve-live`, minting a 45-second single-use HMAC grant; bridge executes scoped `restore-emp-imap`, verifies live IMAPS delivery + readback, and transitions `REQ-2026-1014` to `RESOLVED_PENDING_CONFIRMATION`.
5. **Communication, confirmation & closure**: `workstation-001` retrieves the outage-queued email, fresh post-repair email, and `3/3` `SENT` AIIT email notifications. Employee 01 confirms resolution (`REQ-2026-1014 → CLOSED`); SOCC records `RESOLVED` with `AIIT_APPROVAL_ASSISTED_REPAIR`.

### B. Unsuccessful Repair & Safe IT Support Handoff Journey (**PASS**)
Verified in `npm --prefix socc test` (`50/50`) and `tests/socc-recovery.test.ts` + `tests/socc-reasoning.test.ts` (`24/24`):
- **Failed / ineffective repair (`dns-repair-test`, `packet-repair-test`, rejected repair)**: When a repair does not restore the underlying service, SOCC continues to report the service unhealthy; AIIT refuses to mark recovery verified (`verified: false`) and does not falsely close the ticket.
- **Unsafe retry prevention**: Committed scope fencing rejects duplicate/replayed repair attempts (`409`), expired approvals, wrong targets, and operator-restored-but-unverified claims.
- **IT Support handoff & evidence retention**: Ticket transitions to `ASSIGNED_TO_IT` / `ESCALATED_TO_CTO` with full diagnostic telemetry and audit trail retained for IT Support investigation.

---

## 2. Synthetic Incident Acceptance Matrix (Phase 5)

| Scenario ID | Category | Fault Injection Method | Expected / Actual AIIT & SOCC Behavior | Recovery & Final State | Verdict |
|---|---|---|---|---|---|
| `FAULT-MAIL-INCOMING-001` | Email service failure (IMAPS) | `nftables` TCP RST on `:1993` for `10.220.17.2` | Blinded Ask AIIT admission (`REQ-2026-1014`), IT approval, scoped `restore-emp-imap`, queued + fresh + notification mail retrieved, `CLOSED` (`AIIT_APPROVAL_ASSISTED_REPAIR`) | `ACTIVE → RESOLVED` (`2,151 ms` wizard; full E2E verified); healthy | **PASS** |
| `FAULT-MAIL-OUTGOING-002` | Email service failure (SMTPS) | `nftables` TCP RST on `:1465` for `10.220.17.2` | Workstation send fails cleanly (`Your email couldn't be sent`); operator restore attributed `SOCC_OPERATOR_RECOVERY`; post-restore mail delivered to `employee-003` | `ACTIVE → RESOLVED` (`1,784 ms`); healthy | **PASS** |
| `FAULT-MAIL-SERVER-003` | Infrastructure-wide email outage | `nftables` input reject `:1465,:1993` in `socc-mail` | Office-wide mail outage detected; escalates to IT/CTO (no autonomous mutation); restored cleanly | `ACTIVE → RESOLVED` (`1,408 ms`); healthy | **PASS** |
| `FAULT-MAIL-AUTH-004` | Authentication failure (Mail) | Disposable account secret rotation in `mail.py` | IMAP/SMTP auth fails (`535` / `NO`); escalates to IT; secret restored cleanly | `ACTIVE → RESOLVED` (`1,976 ms`); healthy | **PASS** |
| `FAULT-MAIL-CLIENT-CFG-005` | Mail client misconfiguration | `workstation.py` changes `imapPort` `1993 → 2993` | Client sync fails while server remains healthy; escalates to IT; backup config restored | `ACTIVE → RESOLVED` (`6,951 ms`); healthy | **PASS** |
| `FAULT-NET-DNS-DEV-001` | Per-device DNS failure | `nftables` reject UDP/TCP `53` for `10.220.17.2` | Device DNS lookup fails; peers unaffected; restored cleanly | `ACTIVE → RESOLVED` (`8,248 ms`); healthy | **PASS** |
| `FAULT-NET-DNS-DEPT-002` | Infrastructure-wide / SBU DNS failure | `nftables` reject UDP/TCP `53` for `sbu-1` | SBU 1 DNS fails; SBU 2/3 unaffected; restored cleanly | `ACTIVE → RESOLVED` (`3,785 ms`); healthy | **PASS** |
| `FAULT-NET-DISCONNECT-003` | Network disconnection / Internet failure | `nftables` drop all `gw-vm01` traffic | Workstation email/web fail over VM plane; embedded AIIT stays reachable on host plane; restored cleanly | `ACTIVE → RESOLVED` (`5,788 ms`); healthy | **PASS** |
| `FAULT-NET-LATENCY-004` | Network latency degradation | `tc netem delay 180ms` on `gw-vm01` | Measured RTT elevation verified; restored cleanly | `ACTIVE → RESOLVED` (`5,997 ms`); healthy | **PASS** |
| `FAULT-NET-PKTLOSS-005` | Network packet loss / instability | `tc netem loss 60%` on `gw-vm01` | Measured packet loss verified; restored cleanly | `ACTIVE → RESOLVED` (`8,384 ms`); healthy | **PASS** |
| `FAULT-NET-SVC-UNREACH-006` | Browser / Intranet website unreachable | `nftables` reject TCP `:8080` for `10.220.17.2` | Office Website fails cleanly; Get IT Support prepares blinded symptom without auto-submit; restored | `ACTIVE → RESOLVED` (`1,984 ms`); healthy | **PASS** |
| `FAULT-NET-FW-RESTRICT-007` | Firewall restriction (AD/SMB) | `nftables` reject TCP `:389,:445` for `10.220.17.2` | Directory & SMB blocked for device; restored cleanly | `ACTIVE → RESOLVED` (`2,488 ms`); healthy | **PASS** |
| `FAULT-SVC-FILESERVER-001` | File server service interruption | `nftables` reject TCP `:445` in `socc-ad` | My Files shows `Unavailable`; restored cleanly (`verify-my-files.mjs`) | `ACTIVE → RESOLVED` (`2,100 ms`); healthy | **PASS** |
| `FAULT-SVC-SHARE-PERM-002` | Permission denial (SMB) | `samba-tool group removemembers dept-1-1` | My Files shows `Access denied`; Get IT Support prefills symptom without auto-submit; restored cleanly | `ACTIVE → RESOLVED` (`2,726 ms`); healthy | **PASS** |
| `FAULT-SVC-WEB-003` | Infrastructure-wide web outage | Terminate `http.server` in `socc-svc` | Office intranet unreachable office-wide; restarted cleanly | `ACTIVE → RESOLVED` (`6,917 ms`); healthy | **PASS** |
| `FAULT-SVC-ACCT-LOCK-004` | Account lockout (AD) | 3 failed Samba LDAP binds on `employee-003` | AD `locked: true, authenticated: false` verified; unlocked cleanly | `ACTIVE → RESOLVED` (`2,617 ms`); healthy | **PASS** |
| `FAULT-ENDP-CPU-001` | Endpoint CPU saturation | Bounded single-vCPU worker (`RLIMIT_CPU`) | Elevated CPU verified on `workstation-001`; terminated cleanly | `ACTIVE → RESOLVED` (`1,903 ms`); healthy | **PASS** |
| `FAULT-ENDP-MEM-002` | Endpoint memory pressure | Bounded `32 MiB` page pin inside `employee-001-vm` | Memory pressure verified; released cleanly | `ACTIVE → RESOLVED` (`1,588 ms`); healthy | **PASS** |
| `FAULT-ENDP-APP-003` | Application crash | Terminate workstation companion app (`:9090`) | `companionAppRunning: false` detected; restarted cleanly | `ACTIVE → RESOLVED` (`1,641 ms`); healthy | **PASS** |
| `FAULT-ENDP-DISK-004` | Disk capacity exhaustion | Fill `2 MiB` `/run/workstation-disk-test` tmpfs | `ENOSPC` verified; file unlinked cleanly (native AIIT cleanup pilot remains gated on Milestone 9B) | `ACTIVE → RESOLVED` (`1,512 ms`); healthy | **PASS** |
| `guest-printer-down` / `stall` | Printer problems | Guest virtual printer stop / `SIGSTOP` (`guest.py`) | Covered in SOCC unit/contract suites; not exposed as standalone V3 wizard card | Verified in contract suite; live printer healthy | **PARTIAL** |
| `verify-vm-interruption.mjs` | Workstation unavailability | Real `SIGKILL` of `employee-001-vm` (prior run) | Detected in `1.3 s`; SOCC displays offline banner & disables Create problem | Recovered cleanly on restart | **PASS** |
| Multi-fault & Stress (`server.test.mjs`) | Multiple simultaneous incidents | 300 concurrent active incidents + conflict rejection | `300` active faults created/reset/archived in `1,941 ms`; conflicting same-target faults rejected (`409`) | Archived & zero residual faults | **PASS** |
| `FAULT-WIN-OUTLOOK-001` | Windows Outlook PST/OST corruption | Unprovisioned Windows 11 ARM VM | Truthfully returns `HTTP 422 UNSUPPORTED` (`30 ms`); never fakes Linux results | N/A (`UNSUPPORTED`) | **BLOCKED** *(Host hardware/license)* |
