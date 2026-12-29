# 04 — Hybrid Virtual Office Architecture Diagram

## 1. Multi-Plane Logical & Physical Architecture

```mermaid
flowchart TB
  subgraph HostMgmt["Plane 1: Out-of-Band Management Plane (127.0.0.1 Loopback)"]
    SOCCUI["SOCC 3.0 Web UI (#v3-office)"] --> SOCCAPI["SOCC Management API (server.mjs :17651)"]
    SOCCAPI --> Engine["V3 Fault & Verification Engine\n(DRAFT→VALIDATED→INJECTING→ACTIVE→RECOVERING→RESOLVED)"]
    Engine --> Journal["Durable Recovery Journal\n(v3-recovery-journal.jsonl 0600)"]
    Engine --> Runner["Scoped VZ Runner (:17650)\nOperator vs Repair Bearer Tokens"]
    Engine --> DockerAdp["Scoped Docker Adapter\n(Truthful Status / Allowlist)"]
    Bridge["Blinded SOCC–AIIT Bridge\n(Zero Root-Cause Leakage)"] <--> SOCCAPI
  end

  subgraph AIITPlane["Plane 2: AIIT Support Application Services (127.0.0.1 Isolated)"]
    AskUI["Ask AIIT & Staff Portal (:13651/app)"] --> AIITAPI["AIIT REST API & Policy Engine"]
    AIITAPI --> PG["Isolated PostgreSQL 18.6\n(Serializable Tx + Append-Only Triggers)"]
    AIITAPI --> Worker["Notification & Automation Workers\n(Lease-Fenced Outbox)"]
    Bridge <--> AIITAPI
  end

  subgraph EmpVM["Plane 4A: Dedicated Employee 01 Linux VM (VZVirtualMachine #2)"]
    WSUI["Workstation Console (/workstation)"] -. "virtio-console hvc0\n(User-Plane Actions Only)" .-> WSVM["workstation-001 (Alpine arm64)\nemployee-001 / FIC-001 / OFFICE-ALDER\nMail Client (IMAPS/SMTPS) · Web · SMB · 2MiB tmpfs"]
    WSVM -- "eth0 (10.220.17.2/24)\nMAC 52:54:00:22:17:02" --> L2Link(("VZFileHandleNetworkDeviceAttachment\nUNIX SOCK_DGRAM L2 Wire"))
  end

  subgraph InfraVM["Plane 3 & 4B: Office Router, Firewall & Services VM (VZVirtualMachine #1)"]
    L2Link -- "gw-vm01 (10.220.17.1/24)" --> Router["socc-gw Virtual Router & Firewall\nnftables (forward policy drop + priority -10 fault tables)\ntc netem (latency / packet loss) · dnsmasq DHCP"]
    Router -- "10.220.20.0/24" --> SvcNS["socc-svc (10.220.20.2)\ndnsmasq DNS (*.office.test)\nIntranet HTTP (:8080)"]
    Router -- "10.220.21.0/24" --> AdNS["socc-ad (10.220.21.2)\nSamba 4.22.10 AD DC (LDAP 389)\nEncrypted Departmental SMB (445)"]
    Router -- "10.220.22.0/24" --> MailNS["socc-mail (10.220.22.2)\nTLS 1.2+ Mail Server (mail.office.test)\nSMTPS (:1465) & IMAPS (:1993)\nPersistent ext4 Virtio Block Volume"]
    Router -- "10.220.11..16.0/24" --> SynthEP["Synthetic Linux Endpoints\nworkstation-003..008 (SBU 1–3)\nWireGuard VPN · Virtual Printer"]
  end

  Runner == "virtio-console hvc0" ==> Router
  Runner == "virtio-console hvc0" ==> WSVM
  WSUI -. "Out-of-Band Host-Plane Link / Optional Loopback Embed (/app/workstation)" .-> AskUI
```

## 2. Plane Separation Guarantees

1. **Management Plane Independence**: `SOCCAPI` (`127.0.0.1:17651`) communicates with `Runner` (`127.0.0.1:17650`), which controls both Linux VMs strictly over `VZVirtioConsoleDeviceSerialPortConfiguration` (`/dev/hvc0`). Severing `gw-vm01` (`FAULT-NET-DISCONNECT-003`) or stopping `ip_forward` on `socc-gw` has zero effect on SOCC availability or emergency rollback. Furthermore, if macOS sleep/wake terminates the hypervisor child processes (`SIGTERM`), recycling `runner.mjs` independently restores both VMs without restarting SOCC, PostgreSQL, AIIT, or the bridge.
2. **Mandatory Router Traversal**: Neither `office-infra-vm` nor `employee-001-vm` possesses a `VZNATNetworkDeviceAttachment` or bridged host NIC. Every packet between `employee-001-vm` (`10.220.17.2`) and DNS (`10.220.20.2`), Samba AD/SMB (`10.220.21.2`), or Mail (`10.220.22.2`) physically crosses the L2 datagram link into `socc-gw` (`gw-vm01`), where `nftables` and `tc netem` enforce policies.
3. **Blinded AIIT Diagnostic & Approval Boundary**: Employee 01's `/workstation` interface strips `activeEndpointFaults` and holds zero SOCC operator credentials. When `AIIT_WORKSTATION_EMBED_ORIGIN` is explicitly set to the exact loopback SOCC origin (`http://127.0.0.1:17651`), the workstation's **IT Support** window embeds AIIT's employee-only `/app/workstation` view (`frame-ancestors http://127.0.0.1:17651`; staff sessions blocked; OIDC login via top-level popup; blinded symptom prefill via origin-verified `postMessage`, never auto-submitted). AIIT investigates solely through authorized, read-only protocol observations (`mail-probe`, `directory-probe`, `files-probe`, `network-probe`, `workstation-status`) and requires an `IT_ADMIN` approval (`SOCC_ENTERPRISE_APPROVED`) before issuing a 45-second single-use HMAC-SHA256 repair grant.
4. **Native Terminal Integration Boundary (`PARTIAL`)**: The AIIT terminal command registry, device enrollment token scoping, signed envelopes, and PostgreSQL replay/audit engine are verified in unit/PostgreSQL suites, while native Node terminal agent deployment inside the Alpine `employee-001-vm` initramfs remains gated on Milestone 9B architectural prerequisites (see [MILESTONE_9B_TERMINAL_DEPENDENCIES.md](../socc-3.0-milestone-closure/MILESTONE_9B_TERMINAL_DEPENDENCIES.md)).
