# 02 — Integrated System Architecture & 03 — Synthetic Enterprise Infrastructure Inventory

**Date:** 2026-12-01  
**Detailed Topology Reference:** [04_HYBRID_VIRTUAL_OFFICE_ARCHITECTURE.md](../socc-3.0/04_HYBRID_VIRTUAL_OFFICE_ARCHITECTURE.md) & [05_NETWORK_TOPOLOGY_AND_ADDRESSING.md](../socc-3.0/05_NETWORK_TOPOLOGY_AND_ADDRESSING.md)

---

## 1. Integrated Four-Plane Architecture

1. **Plane 1 — Out-of-Band SOCC Management Plane (`127.0.0.1:17651` & `:17650`)**:
   - SOCC 3.0 Operator UI (`/#home`, `/#problems`, `/#activity`, `/#v3-office`) and API (`server.mjs`), backed by `v3/fault-engine.mjs`, `v3-recovery-journal.jsonl`, and `live-lab/runner.mjs`.
   - Communicates with both Linux VMs strictly over Virtio serial consoles (`/dev/hvc0`), remaining 100% reachable even when all guest IP routing is severed.
2. **Plane 2 — AIIT Support Application & Persistence Plane (`127.0.0.1:13651` & PostgreSQL `:55772`)**:
   - Ask AIIT Employee Portal (`/app` and optional loopback workstation embed `/app/workstation`), IT Admin & CTO queues, REST API, deterministic policy-governed AI orchestrator, lease-fenced Notification & Diagnostic Workers, and isolated PostgreSQL 18.6 (`aiit_test`, serializable transactions, 8 append-only/custody triggers).
   - Connected to SOCC via the blinded `bridge/bridge.mjs` loop (reads symptoms/evidence only, never reads private fault keys, enforces HMAC-SHA256 45-second single-use repair grants).
3. **Plane 3 — Isolated Virtual Office Network & Core Services (`office-infra-vm`, Alpine Linux 6.18.65 arm64)**:
   - `socc-gw` virtual router (`nftables` `forward policy drop` + priority `-10` fault tables, `tc netem`, `dnsmasq` DHCP on `gw-vm01` `10.220.17.1/24`).
   - Dedicated isolated service namespaces: `socc-svc` (`10.220.20.2`: `dnsmasq` DNS + Intranet HTTP `:8080`), `socc-ad` (`10.220.21.2`: Samba 4.22.10 AD DC LDAP `389` + Encrypted SMB `445`), `socc-mail` (`10.220.22.2`: TLS 1.2+ SMTPS `:1465` + IMAPS `:1993` backed by persistent `768 MiB` ext4 `services.raw`).
4. **Plane 4 — Employee Workstations (`employee-001-vm` + `employee-003..008` Linux Namespaces)**:
   - `employee-001-vm` (`workstation-001`, `10.220.17.2/24`, `768 MiB` RAM, L2 UNIX `SOCK_DGRAM` peer link to `socc-gw`) exposed via `/workstation` (strips `activeEndpointFaults` and holds zero operator tokens).
   - Six segmented Linux namespace endpoints (`workstation-003..008` on `10.220.11.2`–`10.220.16.2`) for multi-SBU peer isolation and namespace fault testing.

---

## 2. Synthetic Enterprise Infrastructure Inventory (Truthful Classification)

Every component is classified strictly as **Native**, **Containerized**, **Simulated**, or **Mocked**:

| Component | Classification | Host / Guest Location | Truthful Scope & Boundaries |
|---|---|---|---|
| **Office Infra VM (`office-infra-vm`) & Employee 01 VM (`employee-001-vm`)** | **Native** (Apple `Virtualization.framework` Linux arm64 guests) | `live-lab/boot` + `kernel` + `initramfs.gz` | Real Linux kernel, `nftables`, `tc netem`, L2 Virtio-Net, and ext4 Virtio-Block persistence (`services.raw`). |
| **Samba 4.22.10 AD DC & Encrypted SMB Shares** | **Native** (inside `office-infra-vm` `socc-ad`) | `10.220.21.2` (`389`, `445`) | Real `samba-tool` provisioning, LDAP SASL `seal`, account lockout, and `smbclient` encrypted share enforcement. |
| **DNS & DHCP (`dnsmasq`)** | **Native** (inside `office-infra-vm` `socc-svc` & `socc-gw`) | `10.220.20.2:53`, `gw-vm01` | Real UDP/TCP DNS for `*.office.test` and real `udhcpc` DHCP lease assignment to `workstation-001`. |
| **TLS Mail Server (SMTPS `1465` / IMAPS `1993`)** | **Native** (RFC-compliant Python TLS daemon inside `socc-mail`) | `10.220.22.2` | Real TLS 1.2+ SAN certs, AUTH PLAIN, Maildir persistence, 100-msg quota, external recipient denial (`550`). Not Postfix/Dovecot on this 8 GiB host. |
| **PostgreSQL 18.6 Cluster (`aiit_test`)** | **Native** (Homebrew `postgresql@18` on `127.0.0.1:55772`) | `/private/tmp/socc3-preview-501/aiit-day5-93O8ak` | Real PostgreSQL transactions, Prisma migrations, and append-only triggers. |
| **Containerized Office Blueprint (`docker-compose.office.yml`)** | **Containerized** *(Blueprint verified; Docker CLI not installed on this 8 GiB Mac)* | `infra/virtual-office/docker-compose.office.yml` | Ready for `>= 16 GiB` Docker/OrbStack hosts; honestly reported `UNAVAILABLE (native-vz-active)` on this host. |
| **Workstation 003–008 Endpoints** | **Simulated** (isolated Linux network namespaces inside `office-infra-vm`) | `10.220.11.2`–`10.220.16.2` | Real IP routing, DNS, HTTP, SMTPS/IMAPS, LDAP, and SMB probes across 3 SBUs without 6 separate VM kernels. |
| **Virtual Printer & WireGuard VPN** | **Simulated** (guest worker & kernel module inside `office-infra-vm`) | `/run/socc-virtual-printer`, `socc_vpn.py` | Bounded disposable print spool & VPN status checks. |
| **AIIT AI Orchestrator (`DeterministicMockAIOrchestrator`)** | **Mocked** (deterministic policy-governed provider) | `packages/connectors` | Zero paid/live LLM calls; deterministic triage & safety policy enforcement. |
| **Windows 11 VM & Desktop Outlook (`windows-workstation-01`)** | **UNSUPPORTED** (explicitly unprovisioned) | N/A | Returns `HTTP 422 UNSUPPORTED`; Linux results are never substituted. |
