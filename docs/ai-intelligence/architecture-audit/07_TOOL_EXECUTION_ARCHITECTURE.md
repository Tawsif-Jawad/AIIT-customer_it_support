# 07 — Tool Registry and Endpoint Intelligence

## 1. Existing boundary (preserve)

`TERMINAL_COMMAND_REGISTRY` (`packages/shared/src/command-registry.ts`) already carries most of what a tool contract needs: `id`, `version`, `kind`, `category`, per-OS adapters with fixed executables and argument templates, `requiresElevation`, `allowedParameters` with validation, `requiredPrivilege`, `riskLevel`, `requiresHumanApproval`, `requiredApprovalRole`, `allowAiAutoSelection`, `networkDisruptionRisk`, `idempotent`, `maxExecutionTimeMs`, pre-check / verification / rollback / manifest references, `enabled`. Execution uses `spawn(shell:false)` from trusted directories with HMAC-signed, expiring, nonce-protected envelopes and per-job output caps.

**Decision (AI-ADR-05): extend this registry; do not build a second one.** Retire the legacy `TYPED_TOOL_REGISTRY` in `packages/connectors` (planning hints with static text).

## 2. Contract additions (*PROPOSED*)

| Field | Purpose | Example |
| --- | --- | --- |
| `outputSchemaId` + `parser` | Typed normalization; unparsed output is never used for reasoning | `obs.dns_resolution.v1` |
| `maxOutputBytes` | Already in the envelope; make it per-entry | 16 384 |
| `sideEffects` | `NONE` / `LOCAL_CACHE` / `SERVICE_STATE` / `NETWORK_CONFIG` / `FILES` | `NONE` |
| `dataClasses` | What the output may contain (doc 16) | `[D2_DEVICE_TECHNICAL]` |
| `deviceScope` | `ASSIGNED_DEVICE` / `SHARED_POOL` / `NONE` | `ASSIGNED_DEVICE` |
| `evidencePredicates` | Predicates the parser can set | `dns.resolve_approved_name` |
| `costUnits` | Planner cost (time × intrusiveness) | 1 |
| `freshnessMs` | Result reuse window | 300 000 |
| `verificationOf` | For read-only tools usable to verify a repair | `repair.network.flush_dns` |
| `auditLevel` | `STANDARD` / `SEALED` (store digest + seal) | `SEALED` |
| `parameterSources` | Where each parameter may come from: `CONTRACT_CONSTANT`, `TENANT_CONFIG`, `DEVICE_CONTEXT` — **never `MODEL`** | `destination: TENANT_CONFIG.approvedProbeTargets` |

`parameterSources` fixes F-06: probe destinations come from a tenant-approved list (`APPROVED_DIAGNOSTIC_DESTINATIONS` already exists in `terminal-contracts.ts`), not from hardcoded loopback and not from the model.

## 3. How the model may reference tools

The planner offers the model a short list of **aliases** (`T1…Tn`) for already-eligible tools, each with a one-line purpose and the predicates it can resolve. The model may answer `{next: "T2"}` or `{next: "NONE"}`. The orchestrator maps the alias back, re-checks eligibility and policy, and builds parameters from `parameterSources`. The model never sees or emits a command line, executable, parameter value, device ID or registry ID. This is the pattern already proven in the M9E advisory (`R1` alias).

## 4. Output handling

1. Agent caps bytes and time (existing).
2. Server verifies provenance: job ↔ envelope ↔ device ↔ attempt ↔ seal (generalize `verifyStorageEvidence`).
3. Parser converts to typed observations; anything that does not parse becomes `UNPARSEABLE` (escalation evidence for humans only).
4. Injection-shaped content in output (instructions, URLs, base64 blobs) is irrelevant to the model because raw output is not forwarded. Technician views render output as text, escaped.
5. Parsers are fuzz-tested with hostile samples (EV-SEC-05).

## 5. Coverage review

| Signal | Windows | Linux | macOS | Gap / action |
| --- | --- | --- | --- | --- |
| CPU | `diag.windows.cpu_memory` | `diag.system.cpu_memory` | `diag.system.cpu_memory` | Parsers needed; add sustained-load sampling in agent (doc 08) |
| Memory | same | same | same | Parsers; commit/pressure metrics on Windows |
| Disk capacity | `diag.windows.fixed_storage` (sealed) | `diag.system.disk_storage` (sealed) | `diag.system.disk_storage` | macOS parser + seal |
| Disk health (SMART) | — | — | — | **Missing.** Usually needs elevation; plan a read-only helper or rely on OS health APIs; P2 |
| Network adapter / IP | yes | yes | yes | Parsers |
| DNS | yes | yes | yes | Must use approved names, not `localhost` |
| Gateway / connectivity | `connectivity_check` | `gateway_connectivity` | same | Approved targets only; no scanning |
| OS services | `service_status` | `diag.services.status` | `diag.services.status` | Approved service list per tenant |
| Application health / crashes | `application_errors` (not AI-auto-selectable) | — | — | Linux journald and macOS unified log readers, filtered by approved app list; P1 |
| Authentication availability | `diag.enterprise.identity_enrollment`, `directory_mail_check` | same | same | Must not handle credentials; check reachability of IdP/LDAPS endpoints and clock skew only |
| Clock sync | — | — | — | **Missing.** `w32tm /query /status`, `timedatectl show`, `sntp -d` (read-only); needed for Kerberos/OIDC failures; P1 |
| Endpoint connectivity | heartbeat | heartbeat | heartbeat | Server-side "agent silent" detector (doc 08) |
| System logs | `application_errors` | — | — | See application health |
| Update status | — | — | — | **Missing.** Read-only pending-reboot/update query; P2 |
| Security health | — | — | — | **Missing.** Read-only Defender/firewall status only, never configuration; P2; owner approval |

**Remediation tools remain separate** (`kind: 'REPAIR'`), are never auto-selected by the model, and stay governed by `evaluateRepairPolicy`.

## 6. Planner scoring (*PROPOSED*)

For each eligible tool *t* and the current hypotheses *H* with weights *w*:

- **Discrimination** `D(t) = Σ_h w_h · |P(outcome_t | h) − P(outcome_t | ¬h)|` using catalog likelihood tables (coarse values 0.1/0.5/0.9 until data allows estimation). This is a cheap proxy for expected information gain.
- **Score** `S(t) = D(t) / (costUnits_t · riskFactor_t) · freshnessPenalty_t`, where `freshnessPenalty = 0` if an equivalent fresh observation exists.
- Ask the employee instead when the best tool's `D` is below a floor and a catalog question has higher `D` (e.g. "Does this happen on other websites?").
- Stop when `max S < ε` or a termination rule fires (doc 06 §4).

The formula is deterministic, explainable and testable; the model can only reorder the top-k.

## 7. Least privilege and administrator assumptions

The agent runs as a standard service account; tools flagged `requiresElevation` are repairs only and need a scoped helper. Diagnostics must work without administrator rights; where an OS requires elevation for a signal (SMART, some event logs), that signal is marked unavailable rather than escalating privileges.
