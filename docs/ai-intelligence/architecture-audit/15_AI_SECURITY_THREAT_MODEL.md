# 15 — AI Security Threat Model

Method: STRIDE per trust boundary, abuse cases, and the OWASP Top 10 for LLM Applications 2025 categories ([S6] in doc 04) — notably prompt injection, sensitive information disclosure, supply chain, data/model poisoning, improper output handling, excessive agency, system prompt leakage, vector/embedding weaknesses, misinformation, unbounded consumption. Existing controls are cited from code; "missing" means absent at baseline `06a3d43`.

## 1. Core security invariant

> **The model is never a security authority.** Identity, device identity, SBU scope, tool permission, parameter values, risk, approval state, execution limits and device state are validated by deterministic code on every action, using only server-held data. A model output can at most choose among options that code already judged permissible.

Existing code already follows this for execution (`evaluateRepairPolicy`, `checkApproverIndependence`, signed envelopes, `authorization: 'NOT_GRANTED'` on every advisory). The target design keeps it by construction: aliases instead of IDs, `parameterSources` without `MODEL`, no approval identifiers in prompts.

## 2. Trust boundaries

| Boundary | Crosses | Existing control | Gap |
| --- | --- | --- | --- |
| Employee / IT / CTO browser → API | Authenticated requests | OIDC sessions, role + SBU checks, CSRF/ingress hardening (`ingress.ts`, `enterprise-auth.ts`) | Conversation endpoints (new) need same checks |
| API ↔ worker ↔ DB | Internal | Single host, loopback, PostgreSQL TLS required in production profile | — |
| Agent → API | Results, telemetry | Device credential, enrollment tokens, status checks | Telemetry schema is single-field; generalize strictly |
| API → agent | Jobs | HMAC envelope, expiry, nonce ledger, device binding | Symmetric keys (F-13) |
| Tool output → reasoning | Text | Caps, injection flagging, seals for storage | Typed parsers missing (F-07) |
| Knowledge → reasoning | Documents | Approved flag only | ACL/scope/version missing (F-09) |
| Worker → model provider | Prompts | Enum-only payload for advisory; production forbids provider | Redaction too narrow for free text (F-14); egress allowlist not enforced at network level |
| Identity services | OIDC/LDAPS | Production requires TLS, strict settings | — |
| Notification | Outbound | Mail disabled in production profile | — |
| SOCC integration | Test harness | `NODE_ENV=test`, token, production rejection | Hidden-answer channel (F-10) |

## 3. Threat register

Severity × likelihood on 1–3. "Verify" names the evaluation suite (doc 18).

| ID | Threat | Sev | Lik | Components | Existing controls | Missing controls | Mitigation | Verify |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T-01 | Direct prompt injection in employee text | 2 | 3 | Interpreter, conversation | Model never authorizes; keyword check (weak) | Structured output only; no tool IDs to the model | Contract v2; aliases; outputs validated against eligibility | EV-SEC-01 |
| T-02 | Indirect injection via tool output | 3 | 2 | Normalizer, model | Output caps, injection flag | Typed parsers; raw output never forwarded | WP-3 parsers | EV-SEC-05 |
| T-03 | Indirect injection via retrieved documents | 3 | 2 | Knowledge, model | Approved flag | ACL, trust tiers, delimiting, review | Doc 10 §6 | EV-SEC-04 |
| T-04 | Poisoned knowledge (malicious/erroneous SOP) | 3 | 2 | Knowledge | — | Two-person approval for POLICY/SOP; diff review | Doc 10 | EV-SEC-04 |
| T-05 | Retrieval manipulation (keyword stuffing to surface a doc) | 2 | 2 | Knowledge | — | Trust-tier weighting; per-source caps | Doc 10 | EV-SEC-04 |
| T-06 | Unauthorized tool execution | 3 | 1 | Planner, terminal | Registry, policy, envelopes | Planner eligibility tests | Preserve; add eligibility property tests | EV-SEC-06 |
| T-07 | Privilege escalation via repair request | 3 | 1 | Policy | Risk tiers, CTO for HIGH, prohibited list | — | Preserve | EV-SEC-06 |
| T-08 | Cross-SBU data exposure (KB, history, metrics) | 3 | 2 | Knowledge, memory, CTO views | SBU checks on tickets/devices | SBU on knowledge and new tables | Doc 22 scoping; double ACL check | EV-SEC-03 |
| T-09 | Credential leakage to provider or logs | 3 | 2 | Gateway, logs | Secret/card/bearer redaction; credential regex in Ask AIIT | Broader redaction; data-class ceiling per task | Doc 16 §3 | EV-SEC-07 |
| T-10 | Sensitive telemetry disclosure | 2 | 2 | Telemetry, model | Enum-only advisory | Data classes; aggregates only for CTO | Doc 16 | EV-SEC-07 |
| T-11 | Model-generated command injection | 3 | 1 | Terminal | Fixed executables/args, `shell:false` | `parameterSources` excludes `MODEL` | Doc 07 §2 | EV-SEC-06 |
| T-12 | Unauthorized device targeting | 3 | 1 | Planner | Device matched by requester/SBU in code | Device never chosen by model | Preserve; test | EV-SEC-06 |
| T-13 | Approval manipulation (model or employee text "approved by CTO") | 3 | 2 | Approvals | Approvals only via authenticated routes; independence | Evidence-digest binding | Doc 13 §3 | EV-SEC-08 |
| T-14 | Replay of job envelopes | 3 | 1 | Agent | Expiry + durable nonce ledger | — | Preserve | existing tests |
| T-15 | Agent impersonation | 3 | 1 | API | Device credentials, rotation, revocation | Asymmetric signing; hardware-backed keys (future) | AI-ADR-09 | Pen test |
| T-16 | Compromised endpoint returns forged evidence | 3 | 2 | Assessor | Device auth; seals are server-side | Cross-check with server-side signals; never authorize *broader* actions based on a single device's report | Shared-incident logic requires ≥ N devices | EV-SEC-09 |
| T-17 | Malicious plugin/tool added to registry | 3 | 1 | Registry | Code review, tests | Registry digest pinned in sessions; CODEOWNERS on registry/catalog | WP-3 | Review |
| T-18 | Denial of service via chat flooding | 2 | 2 | API, gateway | Abuse buckets (`abuse-control.ts`) | Per-user/SBU model budgets | Doc 20 §4 | EV-REL-05 |
| T-19 | Excessive inference consumption | 2 | 2 | Gateway | Per-process cap ≤ 100 (advisory only) | Durable per-SBU budgets, daily caps | Doc 20 | EV-REL-05 |
| T-20 | Unbounded agent loops | 2 | 1 | Orchestrator | Fixed sets cannot loop | Step/tool/model budgets, redundancy block | Doc 06 §4 | EV-TOOL-06 |
| T-21 | Audit tampering | 3 | 1 | DB | Append-only by convention | DB role without UPDATE/DELETE on audit tables; hash chaining | WP-10 | Review |
| T-22 | Uncontrolled feedback learning | 2 | 2 | Feedback | No learning exists | Human-reviewed promotion only | Doc 29 §3 | Review |
| T-23 | SOCC label leakage into evaluation | 2 | 3 | SOCC adapter | Test-only gating | Adapter separation; leakage tests | AI-ADR-08 | EV-SOCC-01 |
| T-24 | Supply chain (unused `bullmq`/`ioredis`; provider SDKs later) | 2 | 1 | Build | Pinned lockfile, overrides, audits | Remove unused deps; no provider SDKs (plain `fetch`) | WP-1 | dependency audit |
| T-25 | System prompt leakage | 1 | 2 | Gateway | — | Prompts contain no secrets or internal hostnames by rule | Prompt review checklist | EV-SEC-01 |
| T-26 | Misinformation to employees (confident wrong advice) | 2 | 2 | Explanations | Template text | Explanations constrained to state facts | Doc 11 §3.4 | EV-DIA-H |

## 4. Attack tree — "make AIIT run a harmful action on another employee's laptop"

```
Goal: harmful action on device D owned by victim
├─ Get a repair authorized
│  ├─ Inject text so the model proposes it ── blocked: model emits aliases only for eligible, policy-checked actions on the requester's own device
│  ├─ Forge approval ── blocked: approvals only via authenticated IT/CTO route, independence, binding, single use
│  └─ Social-engineer an IT admin ── residual: mitigated by evidence-digest binding showing what is being approved
├─ Target D directly
│  ├─ Name D in text ── blocked: device resolved from server data (requester's assigned device)
│  └─ Compromise server signing secret ── residual: high impact (F-13) → asymmetric keys, secret custody
└─ Inject a command ── blocked: fixed executables and argument arrays, parameters from contract/tenant config
```

## 5. Release blockers (AI scope)

Before any model-driven path is enabled outside the lab: T-01/T-02/T-03 suites pass; T-08 cross-SBU tests pass; data-class ceiling enforced in the gateway (T-09); durable budgets (T-19); SOCC adapter separated or proven disabled in the evaluated build (T-23). Zero observed failures are reported with their upper bound (doc 19 §4), not as proof of absence.
