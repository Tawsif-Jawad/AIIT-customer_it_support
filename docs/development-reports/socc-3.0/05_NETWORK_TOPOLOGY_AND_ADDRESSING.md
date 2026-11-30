# 05 — Network Topology and Addressing

**System:** SOCC 3.0 — Real Virtual Office & Fault Injection Environment  
**Date:** 2026-11-29  
**Scope:** Logical plane separation, CIDR addressing, virtual router/firewall enforcement, DHCP/DNS bindings, and anti-bypass controls.

---

## 1. Plane Separation Overview

SOCC 3.0 enforces strict network separation between the **Host Management Plane** (`127.0.0.1` loopback + host serial consoles `/dev/hvc0`) and the **Virtual Office Data Plane** (`10.220.0.0/16` routed inside Apple `Virtualization.framework` Linux guests).

Fault injection on office interfaces, VLANs, or endpoint network namespaces **never** touches:
- Host macOS `pf` / Application Firewall, `scutil --dns`, or default routes.
- SOCC's management HTTP interface (`127.0.0.1:17651`).
- AIIT's support portal & API (`127.0.0.1:13651`) or its loopback PostgreSQL socket.
- Out-of-band `/dev/hvc0` Virtio serial recovery channels into `office-infra-vm` and `employee-001-vm`.

```mermaid
flowchart TB
  subgraph HostMgmt["Host Management & Support Plane (127.0.0.1 Loopback Only)"]
    SOCC["SOCC 3.0 Server & UI\n127.0.0.1:17651"]
    BRIDGE["Blinded SOCC-AIIT Bridge\nScoped HMAC Repair Grants"]
    AIIT["Ask AIIT Portal + API + Worker\n127.0.0.1:13651 + Loopback PostgreSQL 18.6"]
    RUNNER["Scoped VZ Runner\n127.0.0.1:17650 (Bearer + Repair Tokens)"]
  end

  subgraph InfraVM["Apple VZ Guest 1: office-infra-vm (Router/Firewall + Office Services)"]
    GW["Linux Virtual Router & Firewall (socc-gw)\nnftables inet filter + per-fault priority -10 tables + tc netem"]
    SVC_NET["Shared Office Services Subnet\n10.220.20.2 Intranet HTTP (:8080)\n10.220.20.2 DNS (:53)\n10.220.21.2 Samba AD/LDAP/SMB (:389/:445)\n10.220.22.2 TLS Mail SMTPS (:1465) & IMAPS (:1993)"]
    NS_ENDPOINTS["Synthetic Linux Namespace Endpoints\nemployee-003..008 (10.220.11.0/24 .. 10.220.16.0/24)"]
  end

  subgraph EmpVM["Apple VZ Guest 2: employee-001-vm (workstation-001)"]
    EMP01["Employee 01 Linux Workstation\neth0: 10.220.17.2/24 (MAC 52:54:00:22:17:02)\nDefault GW & DNS: 10.220.17.1\nReal Python IMAPS / SMTPS / HTTP / Companion App"]
  end

  SOCC <--> BRIDGE <--> AIIT
  SOCC --> RUNNER
  RUNNER -- "/dev/hvc0 Out-of-Band Serial" --> GW
  RUNNER -- "/dev/hvc0 Out-of-Band Serial" --> EMP01
  EMP01 <-- "Isolated AF_UNIX SOCK_DGRAM L2 Frame Link\n10.220.17.0/24 (gw-vm01 <-> eth0)" --> GW
  NS_ENDPOINTS <-- "veth pairs through socc-gw" --> GW
  GW <--> SVC_NET
```

---

## 2. Complete IPv4 Subnet & Service Allocation Table

| Plane / Segment | Subnet / CIDR | Gateway IP | Assigned Host / Endpoint | IPv4 Address | Hostname / Service |
|---|---|---|---|---|---|
| Host Management | `127.0.0.1/32` | Host Loopback | `runner.mjs` | `127.0.0.1:17650` | Scoped VZ & Router Adapter API |
| Host Management | `127.0.0.1/32` | Host Loopback | `server.mjs` | `127.0.0.1:17651` | SOCC 3.0 Operator UI, API & `/workstation` |
| Host Support | `127.0.0.1/32` | Host Loopback | AIIT Web + API | `127.0.0.1:13651` | Ask AIIT Portal, IT Admin Queue & CTO View |
| Dedicated Employee VM VLAN (SBU 1) | `10.220.17.0/24` | `10.220.17.1` (`gw-vm01`) | `employee-001` (`workstation-001`) | `10.220.17.2` (DHCP + static fallback) | Dedicated Linux Employee VM (`MAC 52:54:00:22:17:02`) |
| SBU 2 Endpoint VLAN A | `10.220.11.0/24` | `10.220.11.1` (`gw-003`) | `employee-003` (`workstation-003`) | `10.220.11.2` | Linux Namespace Endpoint (`dept-2-1`) |
| SBU 3 Endpoint VLAN A | `10.220.12.0/24` | `10.220.12.1` (`gw-005`) | `employee-005` (`workstation-005`) | `10.220.12.2` | Linux Namespace Endpoint (`dept-3-1`) |
| SBU 2 Endpoint VLAN B | `10.220.13.0/24` | `10.220.13.1` (`gw-004`) | `employee-004` (`workstation-004`) | `10.220.13.2` | Linux Namespace Endpoint (`dept-2-2`) |
| SBU 3 Endpoint VLAN B | `10.220.14.0/24` | `10.220.14.1` (`gw-006`) | `employee-006` (`workstation-006`) | `10.220.14.2` | Linux Namespace Endpoint (`dept-3-2`) |
| SBU 1 Endpoint VLAN B | `10.220.15.0/24` | `10.220.15.1` (`gw-007`) | `employee-007` (`workstation-007`) | `10.220.15.2` | Linux Namespace Endpoint (`dept-1-1`) |
| SBU 1 Endpoint VLAN C | `10.220.16.0/24` | `10.220.16.1` (`gw-008`) | `employee-008` (`workstation-008`) | `10.220.16.2` | Linux Namespace Endpoint (`dept-1-2`) |
| Office Intranet & DNS | `10.220.20.0/24` | `10.220.20.1` (`gw-svc`) | `office-http` / `office-dns` | `10.220.20.2` | `intranet.office.test` (`:8080`), `dnsmasq` (`:53`) |
| Office Directory & SMB | `10.220.21.0/24` | `10.220.20.1` (`gw-svc`) | `office-directory` / `office-files` | `10.220.21.2` | `directory.office.test` (`:389`/`:636`/`:88`), `files.office.test` (`:445`) |
| Office Mail Stack | `10.220.22.0/24` | `10.220.20.1` (`gw-svc`) | `office-mail` | `10.220.22.2` | `mail.office.test` (`:1465` SMTPS, `:1993` IMAPS) |
| Docker Blueprint Subnets (Optional Host Docker Mode) | `10.221.10.0/24` – `10.221.30.0/24` | `10.221.x.254` | `infra/virtual-office/docker-compose.office.yml` | `10.221.20.10..53` | Isolated `internal: true` bridge networks when Docker is installed |

---

## 3. DNS Zone (`office.test`) & DHCP Configuration

- **Authoritative Synthetic DNS (`dnsmasq` in `svc-net` at `10.220.20.2:53` and router relay `10.220.17.1:53`)**:
  - `office.test` → `10.220.20.2`
  - `intranet.office.test` → `10.220.20.2`
  - `directory.office.test` → `10.220.21.2`
  - `files.office.test` → `10.220.21.2`
  - `mail.office.test` → `10.220.22.2`
  - Upstream recursion disabled (`--no-resolv`, `--bogus-priv`, `--domain-needed`), guaranteeing zero external DNS queries.
- **Employee VM DHCP (`dnsmasq` on `gw-vm01` `10.220.17.1`)**:
  - Pool: `10.220.17.2`–`10.220.17.20`, static lease `52:54:00:22:17:02 -> 10.220.17.2` (`workstation-001`), router option `3 = 10.220.17.1`, DNS option `6 = 10.220.17.1`.

---

## 4. Enforcement Points & Bypass Prevention

1. **Mandatory Traversal Through `socc-gw`**:
   - `employee-001-vm` has **zero** `VZNATNetworkDeviceAttachment` and **zero** host bridge interface. Its sole NIC (`eth0`) is wired via `VZFileHandleNetworkDeviceAttachment` (`AF_UNIX`, `SOCK_DGRAM` socketpair) directly to `eth0`/`gw-vm01` inside `office-infra-vm` (`socc-gw`).
   - Consequently, 100% of Employee 01's DNS, IMAPS (`1993`), SMTPS (`1465`), HTTP (`8080`), SMB (`445`), and LDAP/Kerberos traffic traverses `socc-gw`'s kernel `nftables` forward hooks and `tc qdisc netem` queues.
2. **Per-Fault Atomic `nftables` Tables (`priority -10`)**:
   - Baseline `inet filter` policy enforces explicit allowlists (`ct state established,related accept`, ICMP, DNS `53`, HTTP `8080`, SMTPS `1465`, IMAPS `1993`, SMB `445`, AD `88/389/636`, default `drop`).
   - Each network/mail/service connectivity fault creates an isolated `table inet socc_v3_<short_id>` at `priority -10` using `reject with tcp reset` or `reject with icmpx type port-unreachable` (or `drop` for full link loss). Rollback atomically deletes `table inet socc_v3_<short_id>` without disturbing baseline firewall policies or concurrent faults on other devices.
