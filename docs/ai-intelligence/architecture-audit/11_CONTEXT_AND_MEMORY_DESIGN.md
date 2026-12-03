# 11 — Context, Memory and Conversation Intelligence

*PROPOSED.* Covers Phase A12 (memory) and A13 (conversation).

## 1. Memory tiers

| Tier | Content | Store | Retention (default, owner-configurable) | Who reads | Authoritative? |
| --- | --- | --- | --- | --- | --- |
| M1 Short-term conversation | Last ≤ 10 turns, redacted | `ConversationTurn` | 30 days, then delete | Requester, assigned IT | No |
| M2 Active diagnostic state | `DiagnosticState` (doc 06) | `DiagnosticSession` + children | Life of ticket + 180 days | IT, requester (summary) | Facts yes; hypotheses no |
| M3 Durable incident history | Closed sessions: symptoms, cause code, evidence predicates, remediation, verification | `ResolutionRecord` | 2 years | IT, CTO (aggregate) | Only `VERIFIED` records |
| M4 Organizational knowledge | Approved documents, catalog, verified resolution summaries | Knowledge tables | Until retired | By ACL | Yes, after review |
| M5 Operational telemetry | Summaries | `HealthSample` | 30 days raw summaries, 13 months daily aggregates | IT | Measurements only |

Raw model prompts and responses are **not** stored by default. The gateway stores an `InferenceRecord` with prompt version, input digest, validated structured output, usage and outcome. Raw text retention is an explicit, time-limited debug switch per tenant (max 7 days, IT_ADMIN + CTO approval). `AIActionLog.redactedPrompt` (F-18) gets the M1 retention.

## 2. Rules

- The model receives context assembled by the orchestrator, never by itself: current state, ≤ 3 relevant `ResolutionRecord` summaries for the same device/cause, ≤ 5 knowledge passages, the employee's last turns.
- Prior model hypotheses are passed as *hypotheses with status*, never as facts. A session never inherits another session's `SUPPORTED` hypotheses — only verified facts younger than their freshness window.
- **Promotion to durable knowledge** requires: session closed `RESOLVED`, verification `VERIFIED`, employee confirmation or technician sign-off, and (for catalog or KB changes) review by a second person.
- Tenant isolation: every memory row carries `sbuId`; queries are scoped by the server-side session principal. All reads of M2–M3 by staff are audit-logged.
- Encryption: PostgreSQL TLS in transit (existing profile requirement); at-rest encryption via host/volume encryption (deployment responsibility; documented, not claimed).
- Deletion: per-employee erasure request deletes M1, pseudonymizes M2/M3 requester fields, keeps aggregate counts.

## 3. Conversation design for Ask AIIT

### 3.1 Flow

```mermaid
stateDiagram-v2
  [*] --> Understand
  Understand --> Clarify: symptom set ambiguous and no safe diagnostic can resolve it
  Understand --> Diagnose: device known and read-only diagnostics eligible
  Understand --> Route: privileged/out-of-scope request
  Clarify --> Understand
  Diagnose --> Explain
  Explain --> Confirm: proposed employee step or approved repair done
  Confirm --> Resolved: employee confirms + verification passes
  Confirm --> Escalate: still failing
  Route --> Escalate
  Escalate --> [*]
  Resolved --> [*]
```

### 3.2 Understanding without keyword dependence

1. The deterministic classifier runs first (instant, free, offline).
2. If the tenant permits model use, the interpreter returns a multi-label `SymptomSet` with language tag and up to two missing facts. Prompt includes few-shot examples in English, Bangla script and Romanized Bangla ("Amar laptop onek slow", "Wi-Fi connected but internet kaj korche na").
3. Disagreement between classifier and model → the union of symptom candidates goes to the planner; the planner's evidence decides.
4. Misspellings and transliteration: the model handles them; for the deterministic path, add a small normalization table (common Romanized Bangla tokens) — cheap and testable.

### 3.3 Ask less, measure more

Before asking the employee anything, the planner checks whether an eligible read-only diagnostic can answer it. Questions are reserved for facts only the person knows: when it started, what they were doing, whether colleagues are affected, the exact on-screen message.

### 3.4 Explanations

Employee text is generated from the diagnostic state by templates first (English and Bangla), with optional model rewording constrained to the facts in the state (validated: no device names, no numbers not present in facts, no promises of a fix before verification). Employees never see prompts, raw terminal output, registry IDs or confidence numbers. Example: "Your computer reaches the office network, but it cannot look up website names. IT can reset this with your approval." Bangla equivalents are reviewed by a native speaker before release (EV-NLU-B).
