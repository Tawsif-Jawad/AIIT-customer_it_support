# 09 — Installation and Startup Guide

**System:** SOCC 3.0 — Real Virtual Office & Fault Injection Environment  
**Operational CLI:** [socc-v3-ctl.sh](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/scripts/socc-v3-ctl.sh)

---

## 1. Host Prerequisites

| Component | Required Version / Capability | Notes |
|---|---|---|
| macOS (Apple Silicon `arm64`) | `kern.hv_support = 1` (`Virtualization.framework`) | Tested on `macOS 26.5.2 (arm64)` with `8 GiB` physical RAM |
| Command Line Tools (`swiftc` + `codesign`) | Xcode CLT installed | Compiles and ad-hoc signs `live-lab/boot` with `com.apple.security.virtualization` |
| Node.js | `>= 22.x` (`v26.8.1` verified) | Native TypeScript type-stripping enabled |
| Python 3 | `>= 3.11` (`3.13.7` verified) | Repacks initramfs overlay offline |
| PostgreSQL | Homebrew `postgresql@18` (`/opt/homebrew/opt/postgresql@18/bin`) | Used by AIIT's isolated local loopback cluster |
| Docker *(Optional)* | Docker Engine / OrbStack | Not required for Native VZ Dual-VM mode; `infra/virtual-office/docker-compose.office.yml` provided for container hosts |

---

## 2. Step-by-Step Lifecycle Commands

All commands are **idempotent**, bind strictly to `127.0.0.1`, store secrets with `0600` permissions, and **never print secret tokens** to terminal output.

### Step 1: Validate Host Environment
```sh
sh /Users/tawsifjawad/Documents/Work/synthetic-office-control-center/scripts/socc-v3-ctl.sh validate-env
```

### Step 2: Provision Dual-VM Overlay & Persistent Storage
```sh
sh /Users/tawsifjawad/Documents/Work/synthetic-office-control-center/scripts/socc-v3-ctl.sh setup
```
Creates `data/v3-runtime/vm-lab` (`0700`), compiles/signs `boot`, repacks `initramfs.gz` with router/Samba/mail/workstation guest modules, and initializes the `768 MiB` persistent `services.raw` volume (`0600`).

### Step 3: Start the Hybrid Virtual Office
```sh
sh /Users/tawsifjawad/Documents/Work/synthetic-office-control-center/scripts/socc-v3-ctl.sh start
```
Boots:
1. `office-infra-vm` (`127.0.0.1:17650` runner → `socc-gw` router, `dnsmasq`, Samba AD DC, TLS SMTPS/IMAPS mail server, and `employee-003..008` namespaces).
2. `employee-001-vm` (`workstation-001` at `10.220.17.2/24` over isolated L2 socketpair).
3. SOCC 3.0 Control Center (`http://127.0.0.1:17651/#v3-office`) & Employee 01 Workstation UI (`http://127.0.0.1:17651/workstation`).
4. Ask AIIT Support Portal + API + Workers (`http://127.0.0.1:13651/app`) + blinded SOCC–AIIT bridge.

### Step 4: Inspect Health, Devices, Faults & Logs
```sh
sh /Users/tawsifjawad/Documents/Work/synthetic-office-control-center/scripts/socc-v3-ctl.sh status
sh /Users/tawsifjawad/Documents/Work/synthetic-office-control-center/scripts/socc-v3-ctl.sh devices
sh /Users/tawsifjawad/Documents/Work/synthetic-office-control-center/scripts/socc-v3-ctl.sh faults
sh /Users/tawsifjawad/Documents/Work/synthetic-office-control-center/scripts/socc-v3-ctl.sh logs
```

### Step 5: Stop Cleanly (Preserving Mailboxes, Tickets & Directory State)
```sh
sh /Users/tawsifjawad/Documents/Work/synthetic-office-control-center/scripts/socc-v3-ctl.sh stop
```

### Step 6: Separated Safe Reset (Confirmation-Gated)
```sh
sh /Users/tawsifjawad/Documents/Work/synthetic-office-control-center/scripts/socc-v3-ctl.sh reset --confirm-destructive-reset
```
Refuses execution without `--confirm-destructive-reset`; archives the previous runtime under `data/backups/v3-reset-<UTC>` before re-running `setup`.
