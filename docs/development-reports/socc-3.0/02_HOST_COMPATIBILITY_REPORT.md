# 02 — Host Environment & Compatibility Report

**Audit Timestamp:** 29 November 2026 (`Asia/Dhaka`)  
**Audited Host:** Local Developer Mac (Owner Workstation)

---

## 1. Measured Hardware & OS Specifications

| Parameter | Observed Value | Engineering Impact |
| --- | --- | --- |
| **Operating System** | macOS `26.5.2` (Build `25F84`) | Supports native Apple `Virtualization.framework` (`VZVirtualMachine`, `VZLinuxBootLoader`, `VZVirtioBlockDeviceConfiguration`, `VZFileHandleNetworkDeviceAttachment`). |
| **CPU Architecture** | Apple Silicon `arm64` (8 logical cores) | Native hardware-accelerated `arm64` Linux virtualization (`kern.hv_support = 1`); x86_64 Windows/Linux guests would require slow software emulation. |
| **Physical RAM** | `8,589,934,592` bytes (**8.0 GiB**) | Strict memory budget required. Running macOS + IDE + Chromium + PostgreSQL + Node leaves ~1.5–2.0 GiB safely available for virtual machines without host swap thrashing. |
| **Disk Capacity (`/System/Volumes/Data`)** | `460 GiB` total, **7.3–7.9 GiB available** (`99%` capacity) | **Critical storage constraint**: Prohibits multi-gigabyte Docker Desktop VM images, Ubuntu Desktop GUI ISOs, or 20+ GiB Windows 11 ARM VHDX images without exhausting host storage. |

## 2. Installed Toolchain & Hypervisor Availability

| Software / Service | Status on Host | Details |
| --- | --- | --- |
| **Apple `Virtualization.framework`** | **AVAILABLE & VERIFIED** | Compiled via `swiftc` and signed with `com.apple.security.virtualization` entitlement (`live-lab/boot.swift`). Zero root privileges required. |
| **QEMU (`qemu-system-aarch64`)** | **INSTALLED (Fallback)** | `/opt/homebrew/bin/qemu-system-aarch64` + `qemu-img` present via Homebrew; native `Virtualization.framework` preferred for speed and persistent Virtio-Blk `fsync`. |
| **Docker / Docker Compose** | **NOT INSTALLED** | `docker`, `docker-compose`, `orbctl`, `colima`, `limactl`, and `podman` are absent on the host. Per constraint (*"Require explicit approval before installing host-level dependencies"* and 7.3 GiB free disk), Docker Desktop was not installed on the host; SOCC's `DockerServiceAdapter` truthfully reports `UNAVAILABLE` while blueprint configs are provided in `infra/virtual-office/`. |
| **UTM / VMware Fusion / Parallels / VirtualBox** | **NOT INSTALLED** | Absent in `/Applications` and CLI paths. Native `Virtualization.framework` (`boot.swift`) serves directly as the compatible macOS hypervisor. |
| **PostgreSQL** | **AVAILABLE & VERIFIED** | PostgreSQL `18.6` (`/opt/homebrew/opt/postgresql@18/bin/postgres` & `psql`). Supports isolated disposable/retained loopback clusters (`0700` socket directories). |
| **Node.js & Playwright** | **AVAILABLE & VERIFIED** | Node.js `v26.8.1`, TypeScript `5.7.2`, Playwright `1.65.0` (Chromium headless/headed). |
| **Email Clients on Host** | **Microsoft Outlook.app present (Untouched); Thunderbird absent** | Host `/Applications/Microsoft Outlook.app` belongs to the host environment and was strictly left untouched per isolation rules. Employee 01's Linux VM runs an isolated native Python TLS IMAP4rev1/SMTPS mail client (`workstation.py`) exposed via `/workstation`. |
| **Windows 11 ARM Guest & License** | **UNAVAILABLE** | No Windows ARM ISO/VHDX or license exists on the host, and 7.3 GiB free disk / 8 GiB RAM cannot safely host a Windows 11 VM alongside the Linux office stack. Windows/Outlook fault definitions deterministically return `UNSUPPORTED`. |

## 3. Port & Process Landscape

- Host PostgreSQL (`5432`), MySQL (`3307`), Ollama (`11434`), macOS Control Center (`5000`, `7000`), and prior Milestone 8 preview processes (`13609`, `17578`, `17579`, `3000`, `4000`, `7070`, `3120`) were active during inspection and left undisturbed.
- SOCC 3.0 defaults to clean, conflict-free loopback ports:
  - **VM Runner (`runner.mjs`)**: `127.0.0.1:17650`
  - **SOCC 3.0 Web & API (`server.mjs`)**: `127.0.0.1:17651` (includes `/workstation`)
  - **AIIT Portal & API (`connected-preview.mjs`)**: `127.0.0.1:13651`
