# Execution Security Model & Threat Model

## 1. Security Controls Implemented

| Control Domain | Implementation Reference | Enforcement Mechanism |
|---|---|---|
| **RBAC Enforcement** | `apps/api/src/app.ts`, `terminal-service.ts` | Only `IT_ADMIN` and `CTO` can access `/api/terminal/*` or `/stream`. `CUSTOMER` and `EMPLOYEE` attempts return `403 TERMINAL_FORBIDDEN` and write `UNAUTHORIZED_TERMINAL_ACCESS_BLOCKED` to `AuditLog`. |
| **Mode C Gate** | `DEFAULT_TERMINAL_POLICY.maintenanceModeCEnabled` | Mode C (Restricted Maintenance Terminal) is `false` (disabled) by default and rejected with `403 MODE_C_DISABLED`. |
| **Secure Enrollment** | `issueEnrollmentToken`, `enrollDeviceWithToken` | One-time `enr_*` token stored only as SHA-256 hash, bound to `expectedHostname`, `platform`, `sbuId`, and 30-minute TTL. Consumed atomically on first use. |
| **Agent Auth & Rotation** | `authenticateAgentRequest`, `rotateAgentCredential` | Constant-time (`secureEqual`) SHA-256 verification of `x-agent-secret` bound to `deviceId` and `credentialId`. Immediate invalidation on rotation or revocation. |
| **Command Injection Prevention** | `validateCommandParameters`, `resolvePlatformExecutionArgs` | Rejects shell metacharacters (`/[;&|`$<>\\!\n\r\0]/`), unknown parameter keys, and non-allowlisted hosts/services. Spawns with `shell: false`. |
| **Path Traversal Protection** | `executeStructuredRegistryCommand` (`builtin:cleanup-approved-temp`) | Allowlists only `aiit-agent-cache` / `aiit-diag-temp`, rejects `..`/`/`/`\`, and verifies `path.resolve` stays strictly inside temp root. |
| **Single-Use Approval Binding** | `createExecutionJob`, `onApprovalDecided` | Medium/High-risk actions hash `{actionType, deviceId, commandId, commandVersion, parameters, ticketId}` with SHA-256 (`actionParamsHash`). Approvals expire, bind exact parameters, and mark `consumedAt` to block replay (`409 APPROVAL_ALREADY_CONSUMED`). |
| **Secret Redaction & Escape Sanitization** | `sanitizeTerminalOutput` | Strips ANSI OSC/DCS/CSI escape sequences, normalizes line endings, truncates output at 64 KiB, and redacts passwords, API keys, Bearer tokens, AWS keys, card numbers, and PEM private keys. |
| **Prompt Injection Defense** | `frameUntrustedTerminalOutputForAI` | Strips override phrases (`ignore previous instructions`, `grant domain admin`) in device output and wraps output in explicit `<<<BEGIN_UNTRUSTED_DEVICE_OUTPUT>>>` data delimiters before logging/AI analysis. |
| **Cross-Device Output Isolation** | `/api/terminal/executions/:id` & `/stream` | Validates `deviceId` query parameter against job's `deviceId`; mismatches return `403 CROSS_DEVICE_MISMATCH` and audit `CROSS_DEVICE_STREAM_ACCESS_BLOCKED`. |
| **Emergency Stop & Revocation** | `setEmergencyStop`, `revokeDevice` | Halts dispatch immediately, cancels queued/running jobs, signals agents on next heartbeat/output chunk to `SIGKILL` process trees, and blocks new executions. |

---

## 2. Threat Model (STRIDE)

1. **Spoofing (Malicious process impersonating an enrolled workstation)**
   - *Mitigation:* 256-bit random `agsec_*` secret hashed at rest (`credentialHash`), paired with `deviceId` and `credentialId`, rotatable via `/api/terminal/agent/rotate-credential` and revocable via `/revoke`.
2. **Tampering (Modifying job parameters in transit or reusing an old approval)**
   - *Mitigation:* Per-device HMAC-SHA256 job signature + nonce replay cache in `DeviceAgentClient`; `actionParamsHash` + `consumedAt` check in `TerminalExecutionService`.
3. **Repudiation (Unattributed remote command execution)**
   - *Mitigation:* Every token issue, enrollment, job creation, approval request, dispatch, cancellation, completion, unauthorized attempt, and emergency stop records a structured `AuditLog` entry.
4. **Information Disclosure (Leaking environment secrets or tokens through stdout/stderr)**
   - *Mitigation:* Agent spawns child processes with a scrubbed minimal environment (`PATH`, `LANG=C`, `HOME=tmpdir` — never inheriting API keys or user shell secrets) and passes output through `sanitizeTerminalOutput()`.
5. **Denial of Service (Fork bombs, hung commands, or 100MB log floods)**
   - *Mitigation:* Per-device concurrency limit (`1`), global concurrency limit (`8`), per-command `maxExecutionTimeMs` timeout with process-group `SIGKILL` (`process.kill(-pid, 'SIGKILL')`), and 64 KiB stream truncation.
6. **Elevation of Privilege (Prompt injection in hostname/log tricking AI into running `rm -rf` or AD admin grant)**
   - *Mitigation:* AI can only select entries from `TERMINAL_COMMAND_REGISTRY` where `allowAiAutoSelection: true`; medium-risk repairs require human IT approval; high-risk commands are disabled; terminal output is sanitized and framed as untrusted data.
