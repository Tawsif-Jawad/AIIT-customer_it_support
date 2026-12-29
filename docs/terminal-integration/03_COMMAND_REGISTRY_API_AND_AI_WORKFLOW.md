# Command Registry, API Contracts & AI Execution Workflow

## 1. Approved Command & Runbook Catalogue (`packages/shared/src/command-registry.ts`)

| ID | Kind | Category | Risk | Platforms | Approval Required | AI Auto-Select | Verification / Notes |
|---|---|---|---|---|---|---|---|
| `diag.network.ip_config` | DIAGNOSTIC | NETWORK | LOW | Windows, Linux, macOS | No | Yes | `ifconfig -a` / `ip -brief addr` / `Get-NetIPConfiguration` |
| `diag.network.adapter_status` | DIAGNOSTIC | NETWORK | LOW | Windows, Linux, macOS | No | Yes | `networksetup -listallhardwareports` / `ip -stats link` / `Get-NetAdapter` |
| `diag.network.gateway_connectivity` | DIAGNOSTIC | NETWORK | LOW | Windows, Linux, macOS | No | Yes | Allowlisted `destination` (`127.0.0.1`, synthetic hosts) |
| `diag.network.dns_resolution` | DIAGNOSTIC | NETWORK | LOW | Windows, Linux, macOS | No | Yes | `scutil --dns` / `getent hosts` / `Get-DnsClientServerAddress` |
| `diag.network.routing_table` | DIAGNOSTIC | NETWORK | LOW | Windows, Linux, macOS | No | Yes | `netstat -rn -f inet` / `ip route show` / `Get-NetRoute` |
| `diag.network.approved_destination_check` | DIAGNOSTIC | NETWORK | LOW | Windows, Linux, macOS | No | Yes | Allowlisted loopback TCP handshake check |
| `diag.system.os_info` | DIAGNOSTIC | SYSTEM | LOW | Windows, Linux, macOS | No | Yes | `sw_vers` / `uname -srmo` / `Get-ComputerInfo` |
| `diag.system.hostname_uptime` | DIAGNOSTIC | SYSTEM | LOW | Windows, Linux, macOS | No | Yes | `uptime` / PowerShell `LastBootUpTime` |
| `diag.system.cpu_memory` | DIAGNOSTIC | SYSTEM | LOW | Windows, Linux, macOS | No | Yes | `vm_stat` / `free -m` / `Win32_OperatingSystem` |
| `diag.system.disk_storage` | DIAGNOSTIC | SYSTEM | LOW | Windows, Linux, macOS | No | Yes | `df -h` / `Get-PSDrive` |
| `diag.services.status` | DIAGNOSTIC | SERVICES | LOW | Windows, Linux, macOS | No | Yes | Allowlisted `serviceName` per OS |
| `diag.enterprise.identity_enrollment` | DIAGNOSTIC | ENTERPRISE | LOW | Windows, Linux, macOS | No | Yes | Least-privilege agent user identity (`id -un` / `whoami.exe`) |
| `diag.enterprise.directory_mail_check` | DIAGNOSTIC | ENTERPRISE | LOW | Windows, Linux, macOS | No | Yes | Isolated AD/Mail readiness adapter (respects Office Isolation Policy) |
| `repair.network.flush_dns` | REPAIR | REPAIR | MEDIUM | Windows, Linux, macOS | Yes (`IT_ADMIN`) | Yes | Pre-check & post-check: `diag.network.dns_resolution` |
| `repair.system.cleanup_approved_temp` | REPAIR | REPAIR | MEDIUM | Windows, Linux, macOS | Yes (`IT_ADMIN`) | Yes | Cleans `aiit-agent-cache` / `aiit-diag-temp`; pre/post `diag.system.disk_storage` |
| `repair.services.restart_approved` | REPAIR | REPAIR | MEDIUM | Windows, Linux, macOS | Yes (`IT_ADMIN`) | Yes | Restarts approved service via scoped helper; pre/post `diag.services.status` |
| `repair.windows.print_spooler_recovery` | REPAIR | REPAIR | MEDIUM | Windows | Yes (`IT_ADMIN`) | Yes | PowerShell `Restart-Service -Name Spooler`; Windows-only |
| `repair.network.recover_config` | REPAIR | REPAIR | MEDIUM | Windows, Linux, macOS | Yes (`IT_ADMIN`) | **No** (Disruption safeguard) | Pre/post `diag.network.gateway_connectivity` |
| `highrisk.ad.account_modification` | REPAIR | ENTERPRISE | HIGH | Windows | Yes (`CTO`) | No | **DISABLED (`enabled: false`)** |
| `highrisk.system.firewall_policy_change` | REPAIR | SYSTEM | HIGH | Windows, Linux, macOS | Yes (`CTO`) | No | **DISABLED (`enabled: false`)** |

---

## 2. REST & Streaming API Reference

All administrative routes require an authenticated `IT_ADMIN` or `CTO` session. Agent routes require `x-agent-device-id`, `x-agent-credential-id`, and `x-agent-secret` headers.

| Method & Path | Auth | Purpose |
|---|---|---|
| `GET /api/terminal/policy` | `IT_ADMIN`, `CTO` | Inspect current execution policy, concurrency caps, Mode C status, and Emergency Stop state. |
| `GET /api/terminal/commands` | `IT_ADMIN`, `CTO` | List approved Command & Runbook Registry entries (`?platform=macos&includeDisabled=true`). |
| `GET /api/terminal/devices` | `IT_ADMIN`, `CTO` | List enrolled managed devices with live computed `ONLINE`/`OFFLINE`/`REVOKED` status. |
| `POST /api/terminal/devices/enrollment-tokens` | `IT_ADMIN`, `CTO` | Issue a one-time expiring `enr_*` token bound to `expectedHostname` and `platform`. |
| `POST /api/terminal/devices/enroll` | One-Time Token | Consume `enrollmentToken` and return `deviceId`, `credentialId`, `credentialSecret`, and `jobVerificationKeyHex`. |
| `POST /api/terminal/devices/:id/revoke` | `IT_ADMIN`, `CTO` | Permanently revoke a device credential and cancel any queued/running jobs on that device. |
| `POST /api/terminal/executions` | `IT_ADMIN`, `CTO` | Create an execution job (`idempotencyKey`, `deviceId`, `commandId`, `parameters`, `executionMode`, optional `ticketId`/`approvalId`). |
| `GET /api/terminal/executions` | `IT_ADMIN`, `CTO` | List execution job history (`?deviceId=...&ticketId=...`). |
| `GET /api/terminal/executions/:id` | `IT_ADMIN`, `CTO` | Inspect job state, attempts, verification receipt, sanitized output, and buffered chunks. |
| `GET /api/terminal/executions/:id/stream` | `IT_ADMIN`, `CTO` | Server-Sent Events (`text/event-stream`) stream emitting `connected`, `chunk`, and `complete` events. |
| `POST /api/terminal/executions/:id/cancel` | `IT_ADMIN`, `CTO` | Cancel queued/running execution job and instruct agent to kill its process tree. |
| `POST /api/terminal/ai/troubleshoot` | `IT_ADMIN`, `CTO` | Run AI runbook planner for `ticketId` (`autoExecute: boolean`). |
| `POST /api/terminal/emergency-stop` | `IT_ADMIN`, `CTO` | Activate or clear global or per-device Emergency Execution Stop (`active`, `reason`, optional `deviceId`). |
| `POST /api/terminal/agent/heartbeat` | Device Agent | Report agent liveness, OS telemetry, and receive pending job count / cancel signals / emergency stop flag. |
| `POST /api/terminal/agent/claim` | Device Agent | Claim oldest `QUEUED` job for this device wrapped in an HMAC-SHA256 `SignedAgentJobEnvelope`. |
| `POST /api/terminal/agent/rotate-credential` | Device Agent | Atomically rotate `credentialId`, `credentialSecret`, and derived signing key. |
| `POST /api/terminal/agent/jobs/:id/output` | Device Agent | Push real-time stdout/stderr chunk; returns `{ continueExecution: boolean }`. |
| `POST /api/terminal/agent/jobs/:id/complete` | Device Agent | Submit final exit code, duration, sanitized output, and post-repair verification result. |

---

## 3. AI Execution & Escalation Workflow

1. **Ticket Intake (`POST /api/tickets`):** When an employee submits a low/medium-severity ticket eligible for low-risk AI handling (e.g., `internet-connectivity`) and has an `ONLINE` enrolled device in their account/SBU, AIIT automatically enqueues the matching low-risk diagnostic runbook (`MODE_A_AI_AUTOMATIC`) and logs `AI_TERMINAL_DIAGNOSTIC_QUEUED`.
2. **Execution & Sanitization:** The workstation's `DeviceAgentClient` claims the signed job, runs the OS diagnostic binary with `shell: false`, streams sanitized output, and completes verification.
3. **Outcome Framing & Ticket Update:** `TerminalExecutionService` frames output inside `<<<BEGIN_UNTRUSTED_DEVICE_OUTPUT>>>`, logs an `AIActionLog` and `TicketEvent`, updates `ticket.aiSuggestedFix` with plain-language findings, and moves verified resolutions to `RESOLVED_PENDING_CONFIRMATION`.
4. **Escalation Hierarchy:**
   - If no online device is available, or if the diagnostic/repair fails or times out, the ticket automatically transitions to `ASSIGNED_TO_IT` (never executing on the backend host).
   - If IT cannot resolve the issue, IT escalates via `POST /api/tickets/:id/escalate-cto` to `ESCALATED_TO_CTO` for CTO review.
