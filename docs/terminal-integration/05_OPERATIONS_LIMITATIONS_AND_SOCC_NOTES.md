# Rollback, Emergency Stop, Known Limitations, Deployment & Future SOCC Requirements

## 1. Rollback & Emergency Stop Procedures

### Global Emergency Execution Stop
- **UI Trigger:** Click **Emergency Execution Stop** at the top right of **Terminal & Automation** (available to `IT_ADMIN` and `CTO`).
- **API Trigger:**
  ```bash
  curl -X POST http://127.0.0.1:4000/api/terminal/emergency-stop \
    -H "Authorization: Bearer <IT_OR_CTO_TOKEN>" \
    -H "Content-Type: application/json" \
    -d '{"active": true, "reason": "Emergency operational halt"}'
  ```
- **Effect:** Immediately sets `emergencyStopActive = true`, blocks all new enrollments and executions (`409 EMERGENCY_STOP_ACTIVE`), transitions all `AWAITING_APPROVAL`, `QUEUED`, `DISPATCHED`, and `RUNNING` jobs to `CANCELLED`, and instructs every connected agent on its next heartbeat or output chunk to terminate active child process trees (`SIGKILL`).

### Per-Device Revocation & Rollback Semantics
- **Device Revocation:** `POST /api/terminal/devices/:id/revoke` permanently invalidates a compromised or retired endpoint's credentials and cancels its jobs.
- **Reversibility Reporting:**
  - Read-only diagnostics (`diag.*`) modify no state (`rollbackStatus: 'NOT_APPLICABLE'`).
  - Idempotent cache operations (`repair.network.flush_dns`, `repair.system.cleanup_approved_temp`) report documented cache repopulation behavior.
  - Non-idempotent service/network repairs (`repair.services.restart_approved`, `repair.network.recover_config`) interrupted mid-flight or across server restarts explicitly report `rollbackStatus: 'NOT_REVERSIBLE'` and transition to `INTERRUPTED_NEEDS_REVIEW` rather than silently re-running.

---

## 2. Platform Compatibility & Known Limitations

| Platform | Implementation Status | Verification Status | Known Limitations |
|---|---|---|---|
| **macOS** | Implemented (`zsh` / BSD utilities: `ifconfig`, `networksetup`, `ping`, `scutil`, `netstat`, `sw_vers`, `uptime`, `vm_stat`, `df`, `launchctl`, `id`, `dscacheutil`) | **VERIFIED LIVE** on local macOS development host (unit, integration, SSE stream, and Chromium E2E) | Privileged `launchctl` system service restarts require an authorized root LaunchDaemon helper not enabled in least-privilege mode (`builtin:scoped-service-helper` restricts unprivileged restarts to `aiit.local.test-worker`). |
| **Linux** | Implemented (`ip`, `ping`, `getent`, `uname`, `uptime`, `free`, `df`, `systemctl`, `id`, `resolvectl`) | **CONTRACT / ADAPTER VERIFIED ONLY** (not executed on a live Linux kernel in this session) | Live execution on Ubuntu/Debian/RHEL endpoints must be validated on a Linux VM/container prior to rollout; `systemctl restart` requires scoped `polkit` or `sudoers` rules. |
| **Windows** | Implemented (`powershell.exe -NoProfile -NonInteractive`, `ping.exe`, `whoami.exe`, `ipconfig.exe`, `Get-Service`, `Restart-Service -Name Spooler`) | **CONTRACT / ADAPTER VERIFIED ONLY** (not executed on a live Windows OS in this session) | Live execution of PowerShell cmdlets and Print Spooler recovery requires validation on a Windows 10/11 workstation with a Windows Service wrapper for elevated service restarts. |
| **Active Directory & Corporate Mail** | Isolated readiness check (`diag.enterprise.directory_mail_check`) implemented; `highrisk.ad.account_modification` disabled | **MOCK / ISOLATED VERIFIED** | Per the **Office Infrastructure Isolation Policy**, live corporate AD LDAPS and live mail servers are strictly untouched and require explicit owner authorization before enabling live adapters. |

---

## 3. Production Deployment Requirements

Before promoting terminal execution to any production environment:
1. **Mutual TLS (mTLS) / HTTPS Ingress:** Terminate TLS 1.3 at a verified reverse proxy; never transmit enrollment tokens or agent credentials over plaintext HTTP outside loopback testing.
2. **Hardware-Backed Secret Management:** Supply a high-entropy 256-bit `TERMINAL_SIGNING_SECRET` from Vault/KMS (never default development secrets) and store agent credentials in OS Keychain / Windows DPAPI / Linux systemd-creds.
3. **PostgreSQL Runtime Cutover:** Run against dedicated HA PostgreSQL (`STORAGE_MODE=postgres`) with `20261125010000_terminal_execution_engine` applied, continuous WAL archiving, and immutable audit log shipping.
4. **Native OS Testing Gate:** Complete live agent soak testing on physical/VM Windows 11 and Ubuntu LTS hosts.
5. **Mode C Security Gate:** Keep `maintenanceModeCEnabled: false` unless short-lived PTY session recording, dual-person approval, and bastion isolation are separately authorized.

---

## 4. Future SOCC Integration Requirements (SOCC Unchanged)

Per mandatory scope restrictions, **zero changes were made to SOCC, the SOCC bridge, or existing `socc-recovery.ts` contracts**. When the owner lifts the SOCC hold in the future:
1. Simulated SOCC office containers can enroll lightweight `DeviceAgentClient` instances using standard one-time enrollment tokens (`POST /api/terminal/devices/enrollment-tokens`) without modifying AIIT's execution engine.
2. Existing `x-aiit-socc-incident` / `SOCC_DNS_ADMITTED` / `SOCC_DNS_RECONCILED` workflows in `apps/api/src/socc-recovery.ts` remain 100% intact and compatible alongside `TerminalExecutionService`.
3. Any bridge between SOCC synthetic faults and `TerminalExecutionJob` records should use the public `/api/terminal/executions` contract rather than coupling internal state stores.
