# 03 — Architecture Decision Record (ADR-SOCC-3.0)

**Title:** Dual-VM Apple `Virtualization.framework` + L2 UNIX Datagram Router Link + Truthful Scoped Docker Adapter  
**Status:** Accepted & Implemented (29 November 2026)

---

## 1. Context

SOCC 3.0 requires a realistic hybrid virtual office where:
1. Employee endpoints experience genuine network, DNS, mail (SMTPS/IMAPS), directory (Samba AD), file-share (SMB), web, and endpoint resource faults rather than mutated status booleans.
2. All faulted office traffic traverses an isolated Linux virtual router and firewall (`socc-gw`) with zero host Mac network/DNS modification and zero external internet bypass.
3. The management plane (SOCC UI/API and SOCC–AIIT bridge) remains out-of-band so operators and emergency recovery remain reachable even during total office network blackouts.
4. The solution must run reliably on an **Apple Silicon (`arm64`) Mac with 8.0 GiB RAM, ~7.3 GiB free disk space, and no Docker Desktop, UTM, or Windows license installed**, without unapproved host-level package installations.

## 2. Considered Options

### Option A — Install Docker Desktop + UTM Desktop GUI VMs (Ubuntu Desktop + Windows 11 ARM)
- **Rejected**: Requires unapproved host-level Cask installations, consumes > 25 GiB of disk space (exceeding the 7.3 GiB available on `/System/Volumes/Data`), and requires > 10 GiB RAM, guaranteeing host storage exhaustion and swap thrashing. Furthermore, Docker Desktop's LinuxKit VM isolates bridge networks inside its own hypervisor, preventing external VMs from routing Layer-2/Layer-3 traffic directly through container routers without fragile host port proxies.

### Option B — Single Linux VM with Network Namespaces Only (SOCC 2.0 Baseline)
- **Partially Insufficient Alone**: While lightweight and proven in Milestone 8, running all employees solely as namespaces inside the infrastructure kernel shares `/proc` CPU/memory metrics with the server VM and does not isolate Employee 01 inside an independent virtual machine kernel.

### Option C (Selected) — Hybrid Dual-VM Apple `Virtualization.framework` + L2 `VZFileHandleNetworkDeviceAttachment` Cable + Scoped Docker Blueprint/Adapter
- **Selected**:
  1. **`office-infra-vm` (`VZVirtualMachine` #1 — 2 vCPUs, 768 MiB virtual RAM, persistent 768 MiB `ext4` Virtio block disk)**:
     - Hosts the isolated Linux Virtual Router & `nftables` Firewall (`socc-gw`), `dnsmasq` DNS & DHCP server, Samba 4.22.10 Active Directory Domain Controller & encrypted SMB shares (`10.220.21.2`), TLS 1.2+ SMTPS/IMAPS mail server (`10.220.22.2`), internal HTTP server (`10.220.20.2`), WireGuard VPN, and synthetic Linux endpoints `employee-003`..`employee-008`.
  2. **`employee-001-vm` (`VZVirtualMachine` #2 — 1 vCPU, 768 MiB demand-paged virtual RAM, RAM-only rootfs)**:
     - Boots an independent hardware-virtualized Linux `6.18.65-0-virt` kernel (`workstation-001`) for Employee 01 (`employee-001` / `FIC-001` / `employee1@example.test`).
     - Connects to `office-infra-vm` exclusively via a POSIX `AF_UNIX, SOCK_DGRAM` socket pair attached to `VZFileHandleNetworkDeviceAttachment` (`eth0` `52:54:00:22:17:02` ↔ `gw-vm01` `52:54:00:22:17:01` inside `socc-gw`).
     - Zero NAT, zero bridged host NIC, zero internet route: 100% of Employee 01's packets traverse `socc-gw`'s `nftables` forward chains and `tc netem` traffic shapers.
  3. **Out-of-Band Management Plane**:
     - Both VMs attach `VZVirtioConsoleDeviceSerialPortConfiguration` (`/dev/hvc0`) back to `runner.mjs` (`127.0.0.1:17650`), keeping SOCC management, telemetry, and emergency recovery completely independent of `10.220.0.0/16` office network faults.
  4. **Docker Service Layer & Adapter**:
     - Full non-privileged `docker-compose.office.yml` (Postfix + Dovecot, Dnsmasq, Samba AD, Nginx, PostgreSQL 18, internal Docker bridges) is committed under `infra/virtual-office/`, paired with `DockerServiceAdapter` (`shell: false`, container allowlist, zero Docker socket grant) that truthfully reports `UNAVAILABLE` until Docker is installed on a host with sufficient disk space.

## 3. Consequences

- **Total Disk Footprint**: `< 220 MiB` per runtime instance (fits effortlessly inside the 7.3 GiB free disk budget).
- **Total Memory Footprint**: `~550–700 MiB` combined resident memory across both VMs.
- **Security & Isolation**: Unprivileged user-space execution (`codesign` virtualization entitlement only), zero `sudo`, zero host firewall/DNS touches, strict OS truth (`UNSUPPORTED` for Windows/Outlook).
