# 15 — Known Limitations and Hardware/Licensing Boundaries

**System:** SOCC 3.0 — Real Virtual Office & Fault Injection Environment  
**Date:** 2026-11-29  
**Production Readiness Verdict:** **`NO-GO`** *(Controlled synthetic & virtualized office environment only)*

---

## 1. Host Hardware & Software Boundaries

| Area | Current Host Observation | Enforced Behavior in SOCC 3.0 | Future Unblock Path |
|---|---|---|---|
| **Physical RAM (`8.0 GiB`) & Disk (`~7.2 GiB` free)** | Host Mac (`macOS 26.5.2`, `arm64`) cannot simultaneously host Docker Desktop VM + Windows 11 ARM VM + Linux desktop GUI VMs without severe swap/disk exhaustion | Uses demand-paged Apple `Virtualization.framework` Dual-VM Linux guests (`office-infra-vm` + `employee-001-vm`) with bounded endpoint fault caps (`32 MiB` memory, `2 MiB` `tmpfs` disk, `1` `nice 19` CPU worker) | Upgrade lab workstation to `>= 24 GiB` RAM and `>= 60 GiB` free SSD space |
| **Docker Engine Not Installed on Host** | `docker` and `docker compose` binaries are absent on this macOS host | Provides complete, non-privileged `infra/virtual-office/docker-compose.office.yml` + Postfix/Dovecot + router nftables blueprints and `createDockerServiceAdapter`; `socc-v3-ctl.sh validate-env` and UI report Docker status honestly (`UNAVAILABLE` on this host) | Install OrbStack or Docker Engine on a multi-core `>= 16 GiB` host to activate container service mode alongside VMs |
| **Windows 11 Employee VM & Desktop Outlook** | No licensed Windows 11 ARM ISO/VHDX, Microsoft 365 / Outlook desktop license, or UTM/VMware hypervisor is installed on host | `FAULT-WIN-OUTLOOK-001` and `windows-workstation-01` explicitly return `UNSUPPORTED` (`HTTP 422`); Linux results are **never** substituted for Windows/Outlook behavior | Provision licensed Windows 11 ARM guest on `>= 24 GiB` host via UTM / Virtualization.framework and enroll Windows AIIT agent |
| **Desktop GUI Mail Client (Thunderbird X11/Wayland)** | Host free disk (`~7.2 GiB`) precludes multi-GB desktop X11/Wayland rootfs images | `employee-001-vm` runs a real RFC-compliant Python `imaplib.IMAP4_SSL` + `smtplib.SMTP_SSL` client (`workstation.py`) exposed through `/workstation` browser UI over the genuine `eth0` -> `socc-gw` -> `mail.office.test` TLS path | Attach lightweight XFCE + Thunderbird persistent disk image when `>= 25 GiB` disk headroom is available |

---

## 2. Support Automation & Production Readiness Boundaries

1. **AIIT Autonomous vs Approval-Assisted vs Escalated Scope**:
   - Real infrastructure mutations (`restore-emp-imap`, `restore-emp-smtp`, `unlock-live-account`, `restore-live-share`) intentionally require **human `IT_ADMIN` approval** (`AIIT_APPROVAL_ASSISTED_REPAIR`) rather than zero-touch autonomous execution.
   - Shared office outages (`FAULT-MAIL-SERVER-003`, `FAULT-SVC-FILESERVER-001`, `FAULT-SVC-WEB-003`), disposable mail auth locks (`FAULT-MAIL-AUTH-004`), client port misconfigurations (`FAULT-MAIL-CLIENT-CFG-005`), and guest resource exhaustion (`FAULT-ENDP-*`) escalate to `ASSIGNED_TO_IT` / `ESCALATED_TO_CTO` and require operator or IT specialist remediation.
2. **Native Terminal Integration (`PARTIAL`)**:
   - AIIT's terminal command registry, SBU/duplicate-hostname enrollment fencing, signed execution envelopes, and PostgreSQL replay/audit protections are implemented and verified (`581d251` / Milestone 9B), while native Node terminal agent deployment inside `employee-001-vm`'s Alpine initramfs and a dedicated guest-to-host mTLS/HTTPS endpoint remain gated on Milestone 9B architectural prerequisites (see [MILESTONE_9B_TERMINAL_DEPENDENCIES.md](../socc-3.0-milestone-closure/MILESTONE_9B_TERMINAL_DEPENDENCIES.md)).
3. **Synthetic Mailbox 100-Message Cap & Loopback Rate-Limit Sharing**:
   - `mail.py` enforces a bounded 100-message quota per `@office.test` inbox (`452 Mailbox full` when full); long-running automated test loops require periodic synthetic mailbox maintenance.
   - In local loopback previews, `bridge.mjs` and browser E2E suites share `127.0.0.1` against AIIT's default `API_RATE_LIMIT=250` per 60-second `AbuseBucket` window (documented for Codex investigation in [CODEX_API_RATE_LIMIT_HANDOFF.md](../socc-3.0-milestone-closure/CODEX_API_RATE_LIMIT_HANDOFF.md)).
4. **Production Readiness Remains `NO-GO`**:
   - SOCC 3.0 validates real packet-level, TLS mail, Samba AD, and Linux VM fault/recovery workflows inside a local loopback/VZ sandbox, **not** against enterprise production Active Directory, Exchange/M365, HA PostgreSQL clusters, or external IdPs. SOCC 3.0 has entered **stabilization and maintenance mode**; production cutover remains **`NO-GO`** pending enterprise staging hardening scheduled ahead of the December 10, 2026 target.
