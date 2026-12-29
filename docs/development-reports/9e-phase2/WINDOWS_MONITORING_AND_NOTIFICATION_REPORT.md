# Windows Monitoring, Diagnostics, and Desktop Notification Report (Milestone 9E Phase 2)

Source commit: `84b262fbb363f791c7c3f7e7f7d9635b9d897f5b`

## 1. Session Separation Architecture for Windows Desktop Notifications

Windows Session 0 Isolation prevents the `NT AUTHORITY\LocalService` (`S-1-5-19`) background agent from rendering UI on an employee's desktop, and privileged cross-session process injection (`CreateProcessAsUser` / modal `msg.exe`) introduces privilege-escalation and wrong-user disclosure risks. Phase 2 implements a strictly separated, one-way, SID-fenced architecture:

```
[AIIT Standalone HTTPS API]
   │  1. Heartbeat response (desktopAlerts) OR Employee GET /api/desktop-notifications
   ▼
[Session 0: AIIT Endpoint Agent (LocalService, RunLevel Limited)]
   ├── Reads/writes C:\ProgramData\AIIT-Agent\device.json (ACL: SYSTEM, Admins, LocalService ONLY)
   └── Atomically writes C:\ProgramData\AIIT-Agent-Alerts\alerts.json
         (ACL: SYSTEM/Admins Full, LocalService Modify, Assigned Employee SID ReadAndExecute ONLY)
               │
               ▼  2. One-way read (no credentials, no paths, no commands)
[Session 1+: AIIT Desktop Notifier (Assigned Employee SID, Interactive, RunLevel Limited)]
   ├── Checks Group Policy (NoToastApplicationNotification) & WinRT NotificationSetting (Focus Assist)
   ├── Deduplicates (incidentId:INCIDENT_OPENED / INCIDENT_RECOVERED) in %LOCALAPPDATA%\AIIT\
   └── Dispatches native WinRT ToastNotification with protocol launch https://<origin>/app?incident=<uuid>
```

### Security, Privacy, and Policy Guarantees Verified in Code & Tests

1. **Exact Per-User Association (`isSpecificWindowsUserSid` & NTFS ACLs)**:
   - Accepts only individual local/domain user SIDs (`S-1-5-21-...` with `RID >= 1000`) or Entra ID user SIDs (`S-1-12-1-...`).
   - Explicitly rejects `Everyone` (`S-1-1-0`), `Authenticated Users` (`S-1-5-11`), `Users` (`S-1-5-32-545`), `Domain Users` (`513`), `Domain Admins` (`512`), `Administrators` (`S-1-5-32-544`), `SYSTEM` (`S-1-5-18`), and `LocalService` (`S-1-5-19`).
   - `agent-cli.ts` and `Initialize-AgentState.ps1` reject overlapping `StateDirectory` and `AlertsDirectory` paths so interactive users never gain directory traversal or read access to `device.json`.
   - `GET /api/desktop-notifications` enforces `currentUser.roleName === 'EMPLOYEE'` and returns alerts strictly for online devices where `device.assignedUserId === currentUser.id && device.sbuId === currentUser.sbuId`.
2. **Strict Data Minimization (`desktopAlertItemSchema`)**:
   - Payloads contain only `alertId`, `incidentId` (UUID), `kind` (`INCIDENT_OPENED` | `INCIDENT_RECOVERED`), `occurredAt`, fixed allowlisted plain-language `title`/`body`, and `navigationPath`.
   - Extra fields (drive letters, capacities, `stdout`, employee emails, runbook IDs) fail schema validation and are never written to disk or XML.
3. **Deduplication & Recovery Lifecycle (`reconcileDesktopAlerts` & `Invoke-DesktopToastCycle.ps1`)**:
   - Persists up to 128 delivered `alertId` entries in `%LOCALAPPDATA%\AIIT\desktop-notifier-ledger.json` (atomic temp+move) and sets a deterministic 16-hex SHA-256 `ToastNotification.Tag` under `Group = 'AIIT-Endpoint'`.
   - Emits `INCIDENT_OPENED` at most once per incident and `INCIDENT_RECOVERED` at most once after sustained recovery hysteresis (`recoveryCount === 2`).
4. **Safe Incident Navigation (`buildSafeIncidentPortalUrl`)**:
   - Requires bare `https://` origin matching the configured portal origin and exact `/app?incident=<uuid>` path; rejects `http://`, `javascript:`, `file:`, `cmd:`, credentials in URL, extra query parameters, and open redirects; XML-escapes all attributes and text nodes.
5. **No Privileged Desktop Execution & Organizational Policy Compatibility**:
   - `Invoke-DesktopToastCycle.ps1` immediately aborts if invoked as `SYSTEM`, `LocalService`, `NetworkService`, or an elevated Administrator token.
   - Checks `HKCU` and `HKLM` `Software\Policies\Microsoft\Windows\CurrentVersion\PushNotifications\NoToastApplicationNotification` and WinRT `ToastNotifier.Setting == Enabled` (respecting Windows Focus Assist / Do Not Disturb without advancing the deduplication ledger while suppressed).

**Verification Boundary**: Outbox generation, symlink/reparse-point refusal, authenticated API isolation, deduplication, and XML generation passed automated HTTPS + PostgreSQL tests (`tests/m9e-phase2.test.ts`). **Actual visible Windows desktop toast rendering has not yet been observed because no graphical Windows 11 session is available on this host**; corporate rollout will also require registering a signed Start Menu shortcut / MSIX AppUserModelID (`AUMID`) for branded toast attribution.

## 2. Expanded Read-Only Windows Diagnostic Coverage

All eight Windows diagnostic capabilities reuse the signed HMAC-SHA256 job envelope, replay-nonce ledger, trusted executable path verification (`C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe` with `shell: false`, zero `Invoke-Expression`), cryptographic result sealing (`SEALED_RESULT_COMMANDS`), and strict Zod output parsers (`packages/shared/src/windows-storage.ts` and `packages/shared/src/windows-diagnostics.ts`):

| Capability | Registry Command (`@1.0.0`) | Mechanism & Parameter Scope | Validation Status |
|---|---|---|---|
| **Fixed-Volume Storage** | `diag.windows.fixed_storage` | `Win32_LogicalDisk` (`DriveType=3`) CIM JSON (`DeviceID`, `SizeMiB`, `FreeMiB`); zero caller params | Fixture & HTTPS workflow verified; native OS pending |
| **CPU Utilization & Memory Pressure** | `diag.windows.cpu_memory` | `Win32_Processor` + `Win32_OperatingSystem` CIM JSON (`CpuLoadPercent`, `LogicalProcessors`, physical & commit MiB); zero caller params | Parser & registry verified; native OS pending |
| **Device Uptime & OS Identity** | `diag.windows.uptime` | `Win32_OperatingSystem` CIM JSON (`Caption`, `Version`, `BuildNumber`, `Architecture`, `UptimeSeconds`, `LastBootUtc`); zero caller params | Parser & registry verified; native OS pending |
| **Network Adapter Status** | `diag.windows.network_adapters` | `Get-NetAdapter` bounded (`-First 32`) JSON (`Name`, `InterfaceDescription`, `Status`, `LinkSpeedMbps`, `Virtual`); zero caller params | Parser & registry verified; native OS pending |
| **DNS Resolution** | `diag.windows.dns_resolution` | Scriptblock `param([string]$Target)` with allowlisted `queryHost` (`APPROVED_DIAGNOSTIC_DESTINATIONS`); counts IPv4 resolvers + `Resolve-DnsName` | Allowlist, injection rejection & parser verified; native OS pending |
| **Network Connectivity** | `diag.windows.connectivity_check` | Scriptblock `param([string]$Target, [int]$Port)` (`APPROVED_DIAGNOSTIC_DESTINATIONS`, port `80..65535`); `.NET` `TcpClient` (`2.5s` cap) + 1-packet ICMP | Allowlist, port bounds & parser verified; native OS pending |
| **Relevant Service Status** | `diag.windows.service_status` | Scriptblock `param([string]$SvcName)` restricted to `APPROVED_SERVICE_NAMES.windows` (`Spooler`, `Dnscache`, `W32Time`, `Winmgmt`, `LanmanWorkstation`) | Allowlist & parser verified; native OS pending |
| **Endpoint Agent Health** | `diag.windows.agent_health` | Built-in `builtin:agent-health` runtime inspection (`AgentVersion`, `ProcessUptimeSeconds`, `MemoryRssMiB`, HTTPS/state/alerts booleans, `ReplayLedgerEntries`) | **Executed live over signed HTTPS & PostgreSQL (`SEALED`)** |
