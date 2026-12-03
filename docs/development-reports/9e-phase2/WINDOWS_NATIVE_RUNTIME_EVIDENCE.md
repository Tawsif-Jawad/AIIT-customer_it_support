# Windows Native Runtime & Environment Readiness Evidence (Milestone 9E Phase 2)

**Verdict: ENVIRONMENT-GATED FOR NATIVE WINDOWS GUEST EXECUTION; PASS FOR STANDALONE SOCC-DISABLED HTTPS CONNECTIVITY & PROTOCOL VALIDATION.**

No authorized Windows 11 virtual machine, managed Windows physical endpoint, or local Windows installation image exists on the development host. Per Sections 7, 17, and 18, no OS images were downloaded, no hypervisors or `swtpm` packages were installed, no host networking was modified, and no native Windows execution claims are made.

## 1. Authorized Development Host Assessment

| Host Attribute | Measured Value | Windows 11 Virtualization Impact |
|---|---|---|
| **Operating System & Kernel** | macOS (`Darwin 25.5.0`, `arm64`) | Supports Apple Hypervisor.framework (`hvf`) for ARM64 guests. |
| **Processor Architecture** | Apple M3 (`arm64`, `8` logical cores) | Native hardware virtualization requires **Windows 11 for Arm (`ARM64`)**; `x86_64` TCG emulation is unsuitable. |
| **Physical Memory** | `8.0 GiB` total (`8,589,934,592` bytes; ~`2.55 GiB` wired, ~`2.91 GiB` compressed while running shared AIIT/SOCC services) | **Tight memory ceiling**: Windows 11 requires `4 GiB` minimum guest RAM, leaving `< 4 GiB` for macOS + PostgreSQL + AIIT API/Web. |
| **Available Disk Storage (`/`)** | `25 GiB` free (`460 GiB` APFS container, `39%` used) | **Tight storage ceiling**: A Windows 11 ARM64 ISO (`~5.5 GiB`) + system VHDX/QCOW2 (`~20–24 GiB` expanded) would nearly exhaust host free disk. |
| **Installed Virtualization Tools** | Homebrew `QEMU 11.1.3` (`/opt/homebrew/bin/qemu-system-aarch64`, `/opt/homebrew/share/qemu/edk2-aarch64-code.fd`) + macOS `Virtualization.framework` | `swtpm` (TPM 2.0 emulator required by Windows 11 setup) is **not installed**; UTM, Parallels, VMware Fusion, VirtualBox, Lima, and Docker are **not installed**. |
| **Existing Windows Installations** | `0` (`*.vhdx`, `*.qcow2`, `*.iso`, `*.utm`, `*.vmdk` search across authorized directories returned none) | Requires separate owner approval to obtain a genuine licensed Windows 11 ARM64 image or attach a managed corporate Windows 11 test workstation. |
| **Host Network & HTTPS Options** | `lo0`, `en0` (Wi-Fi), `bridge0`, `utun0–5`; `/opt/anaconda3/bin/openssl` available | Supports isolated QEMU user-mode NAT (`-nic user`) or host-only bridge connecting strictly to an internal HTTPS AIIT listener with private CA trust (`--use-system-ca` / `AIIT_AGENT_CA_FILE`). |

## 2. Standalone SOCC-Disabled HTTPS Connectivity Validation

Validated in `tests/m9e-phase2.test.ts` (`84b262fbb363f791c7c3f7e7f7d9635b9d897f5b`) using an isolated AIIT server (`AD_ENABLED=false`, `MAIL_ENABLED=false`, zero SOCC processes, routes, or bridges) wrapped in Node `https.createServer` (`minVersion: 'TLSv1.2'`, bound strictly to `127.0.0.1` ephemeral port):

1. **Strict TLS Certificate Verification**: Ephemeral Root CA + leaf certificate (`SAN = IP:127.0.0.1, DNS:localhost`). Enrolling without trusted CA failed closed with certificate verification error (`rejectUnauthorized: true` immutable; `NODE_TLS_REJECT_UNAUTHORIZED=0` explicitly rejected by `HttpLoopbackAgentTransport`).
2. **Identity-Bound One-Time Enrollment**: Token bound to `WIN11-DHAKA-01`, `platform: 'windows'`, `sbuId`, and `assignedUserId`. Wrong-hostname enrollment failed without consuming the token; valid enrollment succeeded (`201`) and persisted `0600` credentials; immediate token replay was rejected.
3. **Signed Read-Only Diagnostic & Evidence Sealing**: Dispatched `diag.windows.agent_health@1.0.0` over HTTPS, verified HMAC-SHA256 job signature on the agent, returned bounded runtime JSON, and confirmed server-side cryptographic seal (`verifyStorageEvidence === 'SEALED'`).
4. **Restart Nonce Replay Protection & Offline/Reconnect Recovery**: Reloaded agent from persisted `device.json`; replaying the previously executed signed envelope was rejected (`Replay nonce rejected by agent`). Stale `lastHeartbeatAt` transitioned viewer status to `OFFLINE`, and subsequent HTTPS `pollOnce()` restored `ONLINE`.
5. **Standalone JSON-Store & PostgreSQL Persistence Fixes**: Fixed `ipAddress: 'internal'` on system audit entries in `endpoint-health.ts` and `proactive-investigation.ts` (satisfying `persistence-schema.ts` `min(1)` validation on `store.persist()`) and added `/api/desktop-notifications` to `terminalScope` in `postgres-store.ts`.

## 3. Architectural Distinction: Windows Scheduled Startup Task vs. Windows Service

| Dimension | Implemented: Windows Startup Scheduled Task (`Register-AgentTask.ps1`) | Target Production Gate: Genuine Windows Service (SCM — **Not Yet Implemented**) |
|---|---|---|
| **Hosting Subsystem** | Task Scheduler (`Schedule` service) launching `powershell.exe` -> `node.exe` `-AtStartup` | Service Control Manager (`services.exe`) hosting a native/wrapped service binary implementing `ServiceMain` & `HandlerEx` |
| **Execution Identity** | `NT AUTHORITY\LocalService` (`S-1-5-19`, `RunLevel Limited`, Session 0) | Dedicated virtual service account `NT SERVICE\AIITAgent` (`SERVICE_SID_TYPE_UNRESTRICTED`) with service-SID NTFS ACLs |
| **Lifecycle & Health Signaling** | Process exit code + Task Scheduler `RestartCount 3` (`1 min` interval); no `STOP_PENDING` handshake | Explicit `SERVICE_START_PENDING` / `SERVICE_RUNNING` / `SERVICE_STOP_PENDING` transitions, SCM failure recovery actions, and Windows Event Log integration |
| **Packaging & Integrity** | Administrator-owned directory + PowerShell provisioning scripts | Code-signed MSI/MSIX package with atomic upgrade, rollback, and binary integrity enforcement |

## 4. Exact Setup Instructions for an Authorized Windows 11 Virtual Machine

Perform only after separate owner approval (recommended on a host with `>= 16 GiB` RAM and `>= 60 GiB` free SSD, or after freeing disk space and stopping non-essential local stacks):

1. **Install TPM 2.0 Emulator & VirtIO Drivers**:
   - Install `swtpm` (`brew install swtpm`), obtain a genuine licensed **Windows 11 Enterprise/Pro ARM64 ISO**, and download the signed Fedora `virtio-win.iso` driver image.
2. **Create Separate System and Disposable Test Volumes** (never fill `C:` during storage fault tests):
   ```sh
   mkdir -p ~/aiit-win11-lab/tpm
   qemu-img create -f qcow2 ~/aiit-win11-lab/win11-system.qcow2 32G
   qemu-img create -f qcow2 ~/aiit-win11-lab/win11-testvol-d.qcow2 2G
   cp /opt/homebrew/share/qemu/edk2-arm-vars.fd ~/aiit-win11-lab/
   ```
3. **Launch QEMU ARM64 with HVF, UEFI, and TPM 2.0 (Isolated Host-Loopback Networking)**:
   ```sh
   swtpm socket --tpm2 --tpmstate dir=$HOME/aiit-win11-lab/tpm \
     --ctrl type=unixio,path=$HOME/aiit-win11-lab/tpm/swtpm-sock &
   qemu-system-aarch64 \
     -M virt,highmem=on -accel hvf -cpu host -smp 4 -m 4096 \
     -drive if=pflash,format=raw,readonly=on,file=/opt/homebrew/share/qemu/edk2-aarch64-code.fd \
     -drive if=pflash,format=raw,file=$HOME/aiit-win11-lab/edk2-arm-vars.fd \
     -chardev socket,id=chrtpm,path=$HOME/aiit-win11-lab/tpm/swtpm-sock \
     -tpmdev emulator,id=tpm0,chardev=chrtpm -device tpm-tis-device,tpmdev=tpm0 \
     -device virtio-gpu-pci -device qemu-xhci -device usb-kbd -device usb-tablet \
     -drive if=virtio,format=qcow2,file=$HOME/aiit-win11-lab/win11-system.qcow2 \
     -drive if=virtio,format=qcow2,file=$HOME/aiit-win11-lab/win11-testvol-d.qcow2 \
     -cdrom /path/to/Windows11_Arm64.iso \
     -drive file=/path/to/virtio-win.iso,media=cdrom,readonly=on \
     -nic user,model=virtio-net-pci
   ```
4. **Configure Guest Volume, Enterprise Root CA Trust, Enrollment, and Notifier**:
   - Format the `2 GiB` second disk as NTFS fixed volume `D:` (`TestData`).
   - Import the isolated AIIT HTTPS Root CA into `Cert:\LocalMachine\Root` (so Node `--use-system-ca` and Edge/Chrome verify TLS without disabling verification).
   - Retrieve the interactive test employee's SID (`(Get-LocalUser -Name 'employee01').Sid.Value`) and run in an elevated PowerShell session:
     ```powershell
     .\scripts\windows\Initialize-AgentState.ps1 `
       -ApiUrl 'https://aiit-isolated.internal:14443' `
       -NodeExe 'C:\Program Files\nodejs\node.exe' `
       -AgentEntry 'C:\Program Files\AIIT\apps\worker\src\agent-cli.ts' `
       -AssignedUserSid $EmployeeSid
     .\scripts\windows\Register-AgentTask.ps1 `
       -ApiUrl 'https://aiit-isolated.internal:14443' `
       -NodeExe 'C:\Program Files\nodejs\node.exe' `
       -AgentEntry 'C:\Program Files\AIIT\apps\worker\src\agent-cli.ts' `
       -AlertsDirectory "$env:ProgramData\AIIT-Agent-Alerts"
     .\scripts\windows\Register-DesktopNotifierTask.ps1 `
       -PortalOrigin 'https://aiit-isolated.internal:14443' `
       -AssignedUserSid $EmployeeSid `
       -NotifierScriptPath 'C:\Program Files\AIIT\scripts\windows\Invoke-DesktopToastCycle.ps1'
     ```
   - Stage bounded low space **only on `D:`** (`fsutil file createnew D:\bounded-fill.bin 2040000000`) with the browser closed, verify sustained detection, `diag.windows.fixed_storage` CIM readout, single incident/portal notice, visible employee Windows toast, and same-unit IT routing, then delete `D:\bounded-fill.bin` to verify hysteresis recovery and recovery toast delivery.
