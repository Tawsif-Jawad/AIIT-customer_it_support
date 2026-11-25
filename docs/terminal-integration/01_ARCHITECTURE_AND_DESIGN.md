# AIIT Secure Terminal Integration — Architecture & Design Decisions

**Last Updated:** 25 November 2026  
**Branch:** `feature/secure-terminal-integration`  
**Scope:** Main AIIT Application (`apps/api`, `apps/web`, `apps/worker`, `packages/shared`). SOCC remains untouched.

---

## 1. Architectural Overview

The AIIT Secure Terminal Integration transforms AIIT from a guidance-only IT desk into an authorized, policy-governed execution system capable of running real diagnostics and controlled repairs on enrolled workstations while maintaining strict isolation boundaries.

```mermaid
flowchart TD
  Emp["Employee / Ticket Intake"] --> API["AIIT Backend API (apps/api)"]
  Admin["IT Admin / CTO (Terminal & Automation UI)"] --> Web["Web Portal Proxy (apps/web)"]
  Web --> API
  API --> Engine["TerminalExecutionService (Policy & Signing Engine)"]
  Engine --> Registry["Central Command & Runbook Registry (packages/shared)"]
  Engine --> Approvals["Single-Use Bound Approval Engine"]
  Engine --> Store["Transactional Persistence (JSON Default + Prisma PostgreSQL)"]
  Agent["Lightweight Device Agent (apps/worker/src/device-agent.ts)"] -- "Outbound Poll / Heartbeat / Claim" --> Engine
  Agent -- "spawn(executable, args, {shell: false})" --> OS["Authorized Workstation OS (macOS / Linux / Windows)"]
  Agent -- "Sanitized Output Chunks + Verification" --> Engine
  Engine -- "Authenticated SSE (/stream)" --> Admin
```

## 2. Core Design Decisions

### ADR-T1: Outbound-Only Device Agent Communication
- **Decision:** Device agents never open listening ports on employee or corporate workstations. Instead, enrolled agents initiate authenticated outbound HTTPS/loopback-HTTP connections (`/api/terminal/agent/heartbeat`, `/claim`, `/output`, `/complete`).
- **Rationale:** Eliminates lateral movement exposure, inbound firewall holes, and unauthenticated remote-execution surfaces on endpoints.

### ADR-T2: Zero Arbitrary Shell Execution (`shell: false`)
- **Decision:** Neither the AI orchestrator nor IT administrators can submit raw shell strings. Every execution references a versioned `commandId` in `TERMINAL_COMMAND_REGISTRY`, validates typed parameters against strict allowlists, and invokes `child_process.spawn(executable, argsArray, { shell: false })`.
- **Rationale:** Structural elimination of command injection (`;`, `&&`, `$(...)`, backticks).

### ADR-T3: HMAC-SHA256 Signed Device-Bound Job Envelopes
- **Decision:** When an agent claims a queued job, `TerminalExecutionService` derives a per-device signing key from the server secret and the device's active credential digest, issuing a short-lived `SignedAgentJobEnvelope` containing `deviceId`, `commandId`, `commandVersion`, `validatedParams`, `expiresAt`, and a unique `nonce`. The agent independently verifies the signature, device identity, expiry, and local registry membership before spawning any process.
- **Rationale:** Defense-in-depth against API response tampering, replay attacks, and cross-device job misrouting.

### ADR-T4: Zero Backend Host Fallback
- **Decision:** If a target device is `OFFLINE`, `REVOKED`, or `PENDING_ENROLLMENT`, `createExecutionJob` immediately rejects the request (`409 DEVICE_OFFLINE` / `403 DEVICE_REVOKED`). The backend server never executes an employee's command on the AIIT API host as a fallback.

### ADR-T5: Native XSS-Safe Terminal Viewport over Third-Party Terminal Dependencies
- **Decision:** Evaluated `xterm.js` against the portal's strict Content Security Policy (`default-src 'none'; script-src 'self' 'nonce-...'`), zero-bundler native ES execution model, and frozen lockfile governance. Implemented a native accessible monospace viewport (`apps/web/public/terminal.js`) backed by authenticated Server-Sent Events (`EventSource`), ANSI control-sequence stripping, and `Node.textContent` rendering.
- **Rationale:** Preserves locked dependency integrity, avoids terminal emulator escape-sequence vulnerabilities, satisfies strict CSP without `unsafe-eval`, and streams genuine output in real time.

### ADR-T6: Crash & Restart Safety for Non-Idempotent Repairs
- **Decision:** On API startup, `reconcileInterruptedJobsOnStartup()` transitions any job stranded in `DISPATCHED`, `RUNNING`, or `VERIFYING` to `INTERRUPTED_NEEDS_REVIEW` with `rollbackStatus: 'NOT_REVERSIBLE'` for non-idempotent repairs, preventing unsafe automatic replay.
