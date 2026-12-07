# AIIT real-world compatibility audit

The native terminal path can accept a normal employee ticket, resolve the assigned device, and collect actual OS evidence through an approved command. SOCC supplied the isolated guest, relay and oracle in this run. The terminal command obtained its result from the endpoint OS. The corporate deployment still needs its own enrollment transport, identities and provider integrations.

| Feature | Current implementation | Synthetic dependency | Real-world compatibility | Verification evidence | Remaining work |
|---|---|---|---|---|---|
| Ticket intake and IT queue | Authenticated API, catalog validation and PostgreSQL ticket lifecycle | Demo users and catalog seeds | Real-world compatible | Ordinary ticket and persisted escalation events | Validate production catalog and IAM mappings |
| Enrollment, assignment and heartbeat | Expiring one-use token, managed device and authenticated agent | 9D launcher, lab dev identity and relay for this execution | Real-world compatible but not independently validated | Fresh Linux guest with live assigned-user binding | Enterprise provisioning, device trust, packaging and remote transport |
| Signed execution | Registry, signed per-device envelopes, authenticated claim, output and completion | Lab relay exercised in 9D | Real-world compatible | Native disk job with successful completion and persisted signature | Validate corporate networks, proxy and endpoint-security conditions |
| Endpoint adapters | Registry specifies platform-specific executables and typed arguments | Linux fixture mounts and macOS/Windows test fixtures in test coverage | Real-world compatible but not independently validated | Alpine guest disk test, targeted adapter tests | Real Windows and macOS coverage and mainstream Linux qualification |
| Terminal advisory | Deterministic/mock AI provider, text rules and independent terminal guard | Mock AI classification and rule mapping | Synthetic-only implementation for mock AI, reusable policy | Hardware incident escalated with no suggestion | Normalize OS evidence and evaluate a production advisory provider |
| Evidence-based root-cause decision | Native result is displayed and persisted for IT | Separate SOCC diagnosis can return fixture-aware conclusions | Missing implementation for independent automated interpretation of this incident | Diagnostic output and oracle agreed, advisory supplied no root-cause result | Deterministic parser, corroboration and auditable advisory |
| Approved cleanup pilot | Linux-only manifest-bound dry run and execution, budgets and CTO authorization | Lab cache path and pilot evidence | Real-world compatible but not independently validated | Targeted manifest and authorization tests | Qualify file ownership and allowlists per actual endpoint |
| SOCC office diagnosis and recovery | Feature-gated worker, SOCC office/recovery interfaces and test harness | SOCC APIs/data, fixed faults, synthetic state and repair outcomes | Synthetic-only implementation | Source and isolated worker tests | Keep fixture results and synthetic success scoped to demo |
| Employee guidance and IT escalation | Ticket workflow, approved knowledge and IT queue | Seeded knowledge and test identities | Real-world compatible but not independently validated | Native incident remained assigned to IT | Validate employee retry and real communication delivery |
| Enterprise identity | Application OIDC and role foundation, mock AD adapter for demo | Dev OIDC, seeded accounts and fixture directory | Requires external enterprise infrastructure | App/API security tests, lab identities only | Entra and AD onboarding with enterprise tenant and domain trust |
| Mail and directory checks | Registry templates, mock/Mailpit flows and inbound records | Synthetic mailbox and mock directory | Requires external enterprise infrastructure | Code and fixture coverage | Approved mail/provider integration and tenant-controlled destinations |
| Audit | Ticket events and audit rows for native terminal actions | Lab identity in evidence | Real-world compatible | PostgreSQL actions and ticket events correlated to native job | Corporate retention, access policy and export |

## Lifecycle trace

Paths below are relative to the 9D reviewer AIIT source.

| Stage | Code, API and persisted records | Control and evidence |
|---|---|---|
| Report and understand | `apps/api/src/app.ts` and `ticket-workflow.ts`, `POST /api/tickets`, `Ticket`, `TicketEvent`, `AIActionLog`, and `packages/connectors/src/index.ts` | Requester, SBU and required-form validation. Persisted ticket reached HIGH and entered the IT queue. |
| Identify endpoint | `terminal-service.ts`, `POST /api/terminal/ai/troubleshoot`, enrollment and heartbeat routes, `ManagedDevice` and `DeviceEnrollmentToken` | Scoped inventory, assignment and freshness checks. Advisory matched the correct device and live PostgreSQL readback corroborated it. |
| Collect evidence | `POST /api/terminal/executions`, agent claim/output/complete routes, `apps/worker/src/device-agent.ts`, `TerminalExecutionJob` | IT role, platform/version and parameter checks, device-bound signing in `packages/shared/src/agent-envelope.ts`, sanitized output. Native filesystem line recorded. |
| Determine root cause and select runbook | `terminal-service.ts` `selectApprovedRunbooksForTicket`, `packages/shared/src/command-registry.ts` | Registry and independent severity/security guard apply to mock or rules-based suggestions. IT established root cause from the result. No repair runbook was selected. |
| Authorize and execute | `/api/terminal/autonomous-authorizations`, `/api/terminal/executions`, `TerminalAutonomousAuthorization`, `TerminalSystemPolicyState`, `TerminalExecutionJob` | Role, approval, authorization budgets and emergency stop. Endpoint verifies dispatch before starting the registered executable. This run stopped before repair authorization. |
| Verify, confirm or escalate | `device-agent.ts` completion and verification receipts, `terminal-service.ts` completion/IT escalation, `ticket-workflow.ts`, `TicketEvent` | Verified completion and ticket events for the read-only job. Repair verification and employee retest were prospective. |
| Audit | Prisma `AuditLog`, `TicketEvent`, and terminal job record | Ticket creation, job creation, dispatch and success correlated in readback. |

Keep the office worker feature gate and demo provider profiles explicit. Preserve the shared demo configuration. For enterprise deployment, qualify the native path with the SOCC worker, fixture directory, synthetic mail and recovery connectors absent or disabled. Keep evidence provenance visible in planning and closure decisions.
