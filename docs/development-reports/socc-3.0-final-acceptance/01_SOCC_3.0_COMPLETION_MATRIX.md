# 01 — SOCC 3.0 Completion Matrix

**Date:** 2026-12-01  
**Target Project Completion Date:** 2026-12-10  
**Scope:** Full SOCC 3.0 Synthetic Enterprise Environment, Control Center, Independent Acceptance, and AIIT Integration

| # | Capability Area | Implementation Mode | Status | Evidence & Notes |
|---|---|---|---|---|
| 1 | Departments & Organizational Structure | Native + PostgreSQL (`6` SBUs, `6` departments) | **COMPLETE** | `OFFICE-ALDER`..`OFFICE-WILLOW`, `dept-1-1`..`dept-3-2` mapped consistently across Samba AD, SOCC `v3_guest.py`, and AIIT PostgreSQL |
| 2 | Employee Identities & Assigned Devices | Native Samba AD + PostgreSQL (`129` users, `180` assets, `7` active office endpoints + `2` lifecycle slots) | **COMPLETE** | `employee-001` (`FIC-001` / `workstation-001`) + `employee-003..008` + `employee-009/010` lifecycle slots |
| 3 | Workstations & Servers | Native Apple `Virtualization.framework` Dual-VM (`office-infra-vm` + `employee-001-vm`) + Linux namespaces (`003..008`) | **COMPLETE** *(Windows VM `UNSUPPORTED`)* | `employee-001-vm` (`10.220.17.2/24`, Alpine 3.23 arm64); `windows-workstation-01` honestly returns `UNSUPPORTED` (`422`) |
| 4 | Network Infrastructure | Native Linux `ip netns`, `veth`, L2 Virtio-Net socketpair, `nftables` (`forward policy drop`), `tc netem` | **COMPLETE** | Lateral ping denied at startup; zero host NAT/external route; out-of-band `/dev/hvc0` control plane |
| 5 | DNS & DHCP Simulation | Native `dnsmasq` inside `socc-svc` (`10.220.20.2`) & `socc-gw` (`gw-vm01` DHCP) | **COMPLETE** | Authoritative `*.office.test` resolution + real `udhcpc` DHCP lease assignment to `workstation-001` |
| 6 | Email Infrastructure | Native TLS 1.2+ Python SMTPS (`:1465`) & IMAPS (`:1993`) on `10.220.22.2` (`mail.office.test`) | **COMPLETE** | Persistent `services.raw` ext4 Maildir storage, AUTH PLAIN, SAN cert, external recipient denial (`550`), cross-mailbox isolation |
| 7 | Authentication & Directory Services | Native Samba 4.22.10 AD DC (`DIRECTORY.OFFICE.TEST`, LDAP `389` SASL `seal`) + AIIT OIDC | **COMPLETE** | Real account lockout (`threshold=3`), group membership, invalid credential denial, unprivileged write denial |
| 8 | Shared Storage & File Services | Native Samba Encrypted SMB (`445`, `smb encrypt = required`, read-only shares) | **COMPLETE** | `dept-1-1` (`team-notes.txt`, `office-contacts.csv`, `monthly-budget.csv`) readable; cross-department `dept-2-1` denied; write denied |
| 9 | Enterprise Applications | Native Intranet HTTP (`10.220.20.2:8080`), Workstation Companion App (`:9090`), Document/Spreadsheet Viewers, Embedded Ask AIIT | **COMPLETE** | All verified in Chromium E2E (`verify-my-files.mjs`, `verify-aiit-workstation.mjs`, `verify-workstation-visual.mjs`) |
| 10 | Hardware & Software Inventory | Native guest telemetry (`os.uname`, `/proc/meminfo`, `/proc/stat`, `statvfs`, Python/curl versions) + AIIT `Asset` table | **COMPLETE** | Projected safely through scoped `workstation-status` and `GET /v3/status` |
| 11 | Service Health Monitoring | Native live probes (`guest-probes`, `guest-enterprise-probe`, `socc-v3-ctl.sh status`, `/api/v3/overview`) | **COMPLETE** | Distinguishes `RUNNING`, `STOPPED`, and `UNAVAILABLE` (Codex `ffea85c`) |
| 12 | Incident Generation & Fault Injection | Native 21-fault V3 catalog (`nftables`, `tc netem`, Samba AD, TLS mail, bounded VM CPU/RAM/tmpfs/app) | **COMPLETE** | `21/21` wizard & catalog mapping verified (`20` `ACTIVE → RESOLVED`, `1` `UNSUPPORTED`) |
| 13 | Independent Recovery Verification | Native external probe readback + durable `v3-recovery-journal.jsonl` + attribution tags | **COMPLETE** | Separates `AIIT_APPROVAL_ASSISTED_REPAIR`, `SOCC_OPERATOR_RECOVERY`, `AUTOMATIC_TTL_EXPIRY`, `EMERGENCY_OPERATOR_RESTORE`, `STARTUP_RECONCILIATION_ROLLBACK` |
| 14 | Mailbox-to-Ticket Synthetic Environment | Native SMTPS/IMAPS fixtures ready; AIIT inbound mailbox ingestion owned by Codex | **PARTIAL** *(SOCC fixtures `PASS`; AIIT ingestion `BLOCKED` pending Codex)* | Verified incoming, reply-correlation, duplicate Message-ID, and unauthorized external sender rejection (`400`) |
| 15 | Native Terminal Integration (Milestone 9B) | AIIT server registry/envelopes/fencing complete; Alpine guest Node agent + mTLS route pending Claude | **PARTIAL** | `24/24` AIIT terminal/SOCC tests pass; native guest enrollment gated on Milestone 9B dependencies |
