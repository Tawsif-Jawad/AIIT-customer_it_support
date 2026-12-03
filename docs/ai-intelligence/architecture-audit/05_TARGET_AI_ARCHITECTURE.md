# 05 — Target AI Architecture

*PROPOSED.* Extends the existing modular monorepo (ADR-001). No new services are required; new logic lives in `packages/intelligence` (pure, testable) and is hosted by the existing `apps/api` and `apps/worker` processes.

## 1. Principles

1. **Deterministic spine, model advice.** The orchestrator, planner eligibility, policy and verification are code; the model contributes interpretation, ranking and wording.
2. **Evidence before conclusions.** Every claim about a device cites an execution record or telemetry sample; model text never becomes a fact.
3. **Policy is independent.** Nothing the model outputs can widen what the policy engine allows.
4. **Works with the model off.** Every path has a deterministic fallback and a human-escalation exit.
5. **SOCC is an adapter.** Simulation code lives outside the core and can be disabled entirely.
6. **Reuse.** Command registry, envelopes, approvals, repair policy, outbox, audit log, `TerminalExecutionJob` are preserved.

## 2. System context

```mermaid
flowchart LR
  EMP[Employee browser\nAsk AIIT] --> API
  ITS[IT Support browser\ncopilot] --> API
  CTO[CTO browser\nintelligence] --> API
  API[AIIT API\napps/api] <--> DB[(PostgreSQL)]
  WRK[AIIT worker\napps/worker] <--> DB
  AGT[Endpoint agent\nenrolled devices] -->|heartbeat, telemetry,\nsigned job results| API
  API -->|signed job envelopes| AGT
  API -->|OIDC| IDP[Identity provider\nKeycloak / Entra ID]
  API -.->|LDAPS read| AD[Directory]
  WRK -->|redacted, budgeted\nstructured requests| LLM[Model provider\nGemini today; others via gateway]
  WRK --> NOTIF[Notifications\nin-app / desktop / mail]
  SOCC[SOCC\nsimulation] -.->|test-only adapter| API
```

## 3. Components

| # | Component | Responsibility | Inputs → Outputs | Security boundary | Failure behaviour | State | Integration | Priority |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | **Diagnostic orchestrator** | Runs a diagnostic session state machine: intake → plan → collect → assess → decide → (remediate) → verify → close/escalate | Ticket or detected incident → session transitions, actions | Server-side only; calls policy before every action | Durable; resumes or marks `NEEDS_REVIEW` after restart | `DiagnosticSession` rows (doc 22) | Generalizes `AutomationRun` and `proactive-investigation.ts` | P0 |
| 2 | **Model gateway** | One interface for all model calls: prompt registry, redaction, budgets, timeouts, circuit breaker, schema validation, recording, usage accounting | `ModelTask` → validated typed result or typed failure | Outbound egress boundary; tenant policy decides provider | Fails closed to deterministic; never retries non-idempotent work | `InferenceRecord` rows; breaker state | Replaces `scripts/ai/*` runtime imports | P0 |
| 3 | **Language interpreter** | Free text (English, Bangla, mixed) → structured symptom set, entities, urgency cues, unanswered questions | Redacted text → `SymptomSet` | Text is untrusted; output is enums | Fallback: existing keyword classifier | Stateless | Ask AIIT, inbound mail, comments | P1 |
| 4 | **Conversation manager** | Server-side bounded conversation; decides when to ask, when to diagnose, when to submit | Messages + session → next turn | Per-user scope | Degrades to the current wizard | `Conversation`, `ConversationTurn` (short retention) | `assistant.js` becomes a thin client | P1 |
| 5 | **Hypothesis catalog** | Versioned data: symptoms ↔ causes ↔ evidence predicates ↔ tools; OS applicability | Reviewed YAML/JSON → loaded catalog | Change-controlled like the registry | Invalid catalog fails startup | Code-reviewed files + digest | New `packages/intelligence/catalog` | P0 |
| 6 | **Evidence normalizer** | Parses tool output and telemetry into typed observations with provenance; rejects unparseable or oversized data | Raw job result → `Observation[]` | Treats output as hostile; never forwards raw text to the model | Unparseable → `Observation{status:'UNPARSEABLE'}` | `Observation` rows | Extends `windows-storage.ts`/storage parsers | P0 |
| 7 | **Planner** | Computes eligible next actions and scores them (doc 07 §6); applies stopping rules | Session state → ranked `Action[]` | Calls policy for eligibility; never invents tools | Deterministic scoring if model absent | Stateless | — | P0 |
| 8 | **Assessor** | Updates hypothesis status from observations (rules first; model may propose); computes confidence labels (doc 14) | Observations + hypotheses → `Assessment` | Model proposals validated against cited evidence | Rules-only fallback | `HypothesisRecord` | Generalizes `evaluateStorageAdvisory` | P0 |
| 9 | **Knowledge service** | Ingest, version, ACL-filter and retrieve approved documents and verified resolutions | Query + principal → cited passages | ACL before ranking; content marked untrusted | Empty result, never unfiltered | `KnowledgeDocument/Version/Chunk` | Replaces tag matching | P1 |
| 10 | **Telemetry ingest** | Accepts agent samples, validates, rate-limits, stores summaries | Signed heartbeat payload → `HealthSample` | Device credential; schema-strict | Drop and count invalid samples | Rolling tables with retention | Extends `/api/terminal/agent/heartbeat` | P0 (storage exists) / P1 (signals) |
| 11 | **Detectors** | Thresholds with hysteresis, then robust baselines; emit `AnomalyEvent` | Samples → events | Server-side | Detector errors raise an internal alert | Per-device detector state | Generalizes `endpoint-health.ts` | P1 |
| 12 | **Incident correlator** | Fingerprint, deduplicate, group by shared dependency and time window; open/update/recover incidents | Events → `Incident` changes | SBU-scoped | Fail-open to per-device incidents (never merge on doubt) | `Incident`, `IncidentLink` | Extends storage incident record | P1/P2 |
| 13 | **Remediation planner** | Maps confirmed causes to registered repairs; builds proposals with preconditions and verification plan | Assessment → `RemediationProposal` | Proposal only | No proposal → escalate | `RemediationProposal` | Feeds existing approvals | P1 |
| 14 | **Policy engine (existing)** | Single authority for identity, scope, risk, severity, approval state, emergency stop | Action request → allow/deny/approval | Independent of model | Default deny | Existing tables | `repair-policy.ts`, `terminal-service.ts` | Preserve |
| 15 | **Tool execution (existing)** | Signed envelopes, agent claim, bounded execution, sealed results | Authorized job → result | Existing | Existing reconciliation | `TerminalExecutionJob` | Preserve | Preserve |
| 16 | **Verifier** | Confirms the original symptom is gone, not just exit code 0 | Pre/post observations + employee confirmation → `VerificationOutcome` | Independent read-only tools | `UNVERIFIED` → escalate | `VerificationOutcome` | Extends `repair-lifecycle.ts` | P1 |
| 17 | **Escalation and notification** | Deterministic routing, cooldowns, suppression; model may only draft text | Session/incident → notifications | Existing outbox | Retry via outbox | Existing | Existing queue/outbox | P0 |
| 18 | **Feedback processor** | Captures technician corrections and outcomes; proposes catalog/threshold/KB changes for review | Outcomes → review items | Human approval required to promote | None automatic | `FeedbackRecord` | New IT review screen | P2 |
| 19 | **Evaluation harness** | Offline replay, ablations, held-out suites, calibration reports | Datasets + recordings → reports | No production data without approval | — | Files + `EvaluationRun` | Extends `scripts/ai/evaluate.ts` | P0 (baseline) |
| 20 | **Observability** | Structured inference/decision/action telemetry, cost, dashboards | All of the above → metrics | Redacted; role-restricted | — | Existing audit + new tables | — | P0 |

## 4. Component view

```mermaid
flowchart TB
  subgraph API[apps/api]
    INTAKE[Intake & conversation]
    ORCH[Diagnostic orchestrator]
    PLAN[Planner]
    ASSESS[Assessor]
    POLICY[Policy engine\nexisting]
    TERM[Terminal service\nexisting]
    KNOW[Knowledge service]
    TEL[Telemetry ingest]
  end
  subgraph WORKER[apps/worker]
    GW[Model gateway]
    DET[Detectors]
    CORR[Incident correlator]
    VER[Verifier]
    OUTBOX[Outbox / notifications\nexisting]
  end
  CAT[(Hypothesis catalog\nversioned files)]
  REG[(Command registry\nexisting)]
  INTAKE --> ORCH
  ORCH --> PLAN --> POLICY
  PLAN --> CAT
  PLAN --> REG
  ORCH --> TERM
  TERM --> NORM[Evidence normalizer] --> ASSESS --> ORCH
  ORCH -. advisory .-> GW
  INTAKE -. interpret .-> GW
  ORCH --> KNOW
  TEL --> DET --> CORR --> ORCH
  ORCH --> VER
  ORCH --> OUTBOX
```

## 5. Deployment (restricted single-host profile preserved)

```mermaid
flowchart LR
  subgraph HOST[Single host · single-host-v1]
    PROXY[TLS reverse proxy] --> WEB[apps/web]
    PROXY --> APIp[apps/api\n127.0.0.1]
    WORKERp[apps/worker]
    PG[(PostgreSQL TLS\n+ optional pgvector)]
    APIp --> PG
    WORKERp --> PG
  end
  AGENTS[Endpoint agents] -->|HTTPS| PROXY
  WORKERp -->|HTTPS egress allowlist\nonly if tenant policy permits| PROVIDER[Model provider]
```

No new process. Egress to a provider is a worker-only capability behind an explicit allowlist; the API process never calls a provider directly (today `evidence-runtime.ts` calls from the API — moving it is part of WP-1).

## 6. Trust boundaries

```mermaid
flowchart LR
  subgraph U[Untrusted]
    B1[Browsers]
    TXT[Employee text, email]
    OUT[Tool output, telemetry]
    DOCS[Knowledge documents]
    MODEL[Model responses]
    SOCCx[SOCC]
  end
  subgraph T[Trusted control plane]
    AUTHN[OIDC session]
    POL[Policy engine]
    ORC[Orchestrator]
    REGx[Registry + catalog]
    SIGN[Envelope signing]
    AUD[Audit log]
  end
  B1 -->|authenticated| AUTHN --> ORC
  TXT -->|redact, classify as data| ORC
  OUT -->|normalize, schema check, provenance| ORC
  DOCS -->|ACL filter, mark untrusted| ORC
  MODEL -->|schema + evidence-citation validation| ORC
  ORC -->|every action| POL --> SIGN
  SOCCx -.->|adapter, test-only, never into reasoning context| ORC
```

## 7. Main sequence — employee reports "Wi-Fi connected but internet kaj korche na"

```mermaid
sequenceDiagram
  participant E as Employee
  participant C as Conversation
  participant G as Model gateway
  participant O as Orchestrator
  participant P as Planner
  participant Y as Policy
  participant A as Agent
  E->>C: message
  C->>G: interpret(redacted text) [optional]
  G-->>C: SymptomSet{NETWORK_PARTIAL, LANG=mixed}
  C->>O: open session(ticket, device)
  O->>P: next actions?
  P->>Y: eligible(diag.network.adapter_status, dns_resolution, gateway_connectivity)
  Y-->>P: allowed (read-only, low risk)
  P-->>O: run dns_resolution first (best discrimination)
  O->>A: signed envelope
  A-->>O: result → normalizer → Observation{DNS_FAIL}
  O->>P: next? (DNS hypothesis strengthened)
  P-->>O: run gateway_connectivity to rule out link/gateway
  A-->>O: Observation{GATEWAY_OK}
  O->>G: advise(evidence aliases) [optional]
  G-->>O: {cause: H2, support:[E1,E2]}
  O->>O: validate citations, label PROBABLE
  O->>Y: propose repair.network.flush_dns
  Y-->>O: HUMAN_APPROVAL (MEDIUM risk)
  O-->>E: plain explanation + "IT will approve a fix"
```

## 8. Data flow and classification

```mermaid
flowchart LR
  RAW[Raw text / output] -->|D3-D4| RED[Redactor + normalizer]
  RED -->|D2 structured| STORE[(Evidence store)]
  STORE -->|D1 enums + aliases| GW2[Model gateway] -->|egress only if tenant policy allows| EXT[Provider]
  STORE --> UI[Role-scoped views]
  STORE -->|aggregates only| CTOv[CTO metrics]
```

Data classes D0–D4 are defined in doc 16. Only D0/D1 may leave by default.
