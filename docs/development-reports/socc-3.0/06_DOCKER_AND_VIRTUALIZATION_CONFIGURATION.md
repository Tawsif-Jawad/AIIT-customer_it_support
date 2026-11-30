# 06 — Docker and Virtualization Configuration

**System:** SOCC 3.0 — Real Virtual Office & Fault Injection Environment  
**Date:** 2026-11-29

---

## 1. Dual-Stack Infrastructure Strategy

Based on the Phase A host hardware audit (`macOS 26.5.2`, Apple Silicon `arm64`, `8.0 GiB` physical RAM, `7.2–7.9 GiB` free disk, `kern.hv_support=1`, Docker not installed), SOCC 3.0 provides both:

1. **Active Primary Runtime — Native Apple `Virtualization.framework` Dual-VM Stack (`live-lab/`)**:
   - Zero host software installation required; signed natively with `com.apple.security.virtualization`.
   - Runs two independent Linux `6.12.80-0-virt` virtual machines connected by an isolated L2 UNIX datagram socketpair (`VZFileHandleNetworkDeviceAttachment`).
   - Demand-paged guest RAM keeps combined host RSS under ~550 MiB while preserving full kernel-level router, `nftables`, `tc netem`, Samba AD DC, TLS SMTPS/IMAPS, and dedicated employee VM fidelity.
2. **Portable Container Blueprint — Isolated Docker Compose Office Stack (`infra/virtual-office/`)**:
   - Ready-to-run, non-privileged `docker-compose.office.yml` for hosts with Docker Desktop / OrbStack / Linux Docker Engine (`>= 16 GiB` RAM, `>= 25 GiB` disk).
   - Scoped via `v3/adapters.mjs` (`createDockerServiceAdapter`) with `shell: false` and explicit container allowlisting — SOCC never mounts `/var/run/docker.sock`.

---

## 2. Active Apple `Virtualization.framework` Dual-VM Specification

| Virtual Machine | Binary & Boot Entrypoint | vCPUs | Configured Guest RAM | Persistent Storage | Network Attachment | Role & Running Daemons |
|---|---|---|---|---|---|---|
| `office-infra-vm` | `live-lab/boot` (`SOCC_VM_ROLE=office-infra` → `/init` → `/socc_agent.py` + `/socc_v3_guest.py`) | `2` | `768 MiB` (demand-paged) | `service-volume.ext4` (`0600`, mounted at `/var/lib/socc-office` with `nosuid,nodev,noexec`) | `eth0` (`52:54:00:22:17:01`) attached via `VZFileHandleNetworkDeviceAttachment` (`gw.sock`) | `socc-gw` router (`nftables` + `tc netem` + DHCP `dnsmasq`), `svc-net` (`dnsmasq` DNS, Intranet HTTP `:8080`, Samba AD DC `:88/:389/:445`, TLS Mail SMTPS `:1465` & IMAPS `:1993`), plus `employee-003..008` Linux network namespaces |
| `employee-001-vm` (`workstation-001`) | `live-lab/boot` (`SOCC_VM_ROLE=employee-vm` → `/init` → `/socc_workstation.py`) | `1` | `768 MiB` (demand-paged; required for unpacking ~280 MiB `initramfs` into Linux `rootfs`) | Ephemeral guest RAM + bounded `2 MiB` disposable `tmpfs` at `/run/workstation-disk-test` | `eth0` (`52:54:00:22:17:02`) attached via `VZFileHandleNetworkDeviceAttachment` (`emp.sock`) | Dedicated Employee 01 computer (`10.220.17.2/24`), real `imaplib.IMAP4_SSL` & `smtplib.SMTP_SSL` client, intranet HTTP client, companion workstation HTTP daemon (`127.0.0.1:9090`), bounded endpoint fault workers |
| `windows-workstation-01` | Not provisioned | — | — | — | — | Explicitly reported as `UNSUPPORTED` (`Windows 11 ARM` image/license and `>= 16 GiB` host RAM absent; never faked with Linux results) |

### Key Implementation Files
- [boot.swift](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/live-lab/boot.swift) — Swift `Virtualization.framework` hypervisor launcher supporting serial console `/dev/hvc0`, optional persistent `ext4` block device, and optional L2 `VZFileHandleNetworkDeviceAttachment`.
- [init](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/live-lab/init) — Kernel `/proc/cmdline` role dispatcher (`socc.role=employee-vm` vs `office-infra`).
- [workstation.py](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/live-lab/workstation.py) — Dedicated Employee 01 guest agent, real TLS mail client, network telemetry, and bounded endpoint fault handlers.
- [v3_guest.py](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/live-lab/v3_guest.py) — Router/firewall/service controller (`V3RouterEngine`) inside `office-infra-vm`.
- [repack-v3-overlay.py](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/live-lab/repack-v3-overlay.py) — Deterministic offline CPIO overlay builder producing `data/v3-runtime/vm-lab/{boot,vmlinuz,initramfs.gz}` without network access.
- [runner.mjs](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/live-lab/runner.mjs) — Loopback Dual-VM supervisor, UNIX socketpair lifecycle manager (`/tmp/socc3-<hex>/{gw,emp}.sock`), and token-scoped `/v3/*` HTTP adapter.

---

## 3. Portable Docker Service Blueprint (`infra/virtual-office/`)

For hosts where Docker is installed, [docker-compose.office.yml](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/infra/virtual-office/docker-compose.office.yml) defines isolated, health-checked, version-pinned services:
- `office-postgres` (`postgres:18.2-alpine`, internal `aiit_app_net`, secret-file password, `pg_isready` healthcheck).
- `office-dns` (`alpine:3.21` + `dnsmasq`, `10.221.20.53`, `--no-resolv`).
- `office-mail` (`alpine:3.21` + **Postfix + Dovecot**, `10.221.20.25`, started via [start-postfix-dovecot.sh](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/infra/virtual-office/mail/start-postfix-dovecot.sh)).
- `office-directory` (`alpine:3.21` + **Samba AD / SMB**, `10.221.20.21`).
- `office-intranet` (`nginx:1.27-alpine`, `10.221.20.80`).
- `office-router` (`alpine:3.21` + `nftables` + `iproute2`, `cap_add: [NET_ADMIN]` only — **never `privileged: true`** — initialized by [entrypoint.sh](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/infra/virtual-office/router/entrypoint.sh) and [firewall.nft](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/infra/virtual-office/router/firewall.nft)).
- `office-emp-linux-01` (`alpine:3.21`, routed exclusively via `10.221.30.254`).

All Docker networks (`aiit_app_net`, `office_svc_net`, `emp_lan_net`) set `internal: true` so container workloads cannot egress to corporate or public networks.
