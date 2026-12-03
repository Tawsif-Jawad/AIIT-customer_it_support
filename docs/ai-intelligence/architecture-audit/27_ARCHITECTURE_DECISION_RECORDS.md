# 27 — Architecture Decision Records (AI)

Numbering continues separately from `docs/DECISIONS.md` (ADR-001…009) to avoid collisions. **All records below are PROPOSED** unless marked "Preserves existing". None changes the AI provider, authentication, database engine, deployment profile, execution boundary or autonomy level without the listed approval.

| Field legend | |
| --- | --- |
| Reversibility | Easy (flag/revert) · Moderate (migration) · Hard |
| Approval | **Owner** = explicit project-owner approval required · Review = normal PR review |

---

### AI-ADR-01 Bounded diagnostic workflow with deterministic orchestration

- **Context / problem:** Diagnosis is regex → fixed set (F-05); goal is evidence-driven reasoning without uncontrolled agency.
- **Existing decision:** ADR-003 deterministic policy ahead of AI (preserved).
- **Alternatives:** free tool-using agent; plan-and-execute agent; multi-agent; rules only (doc 04).
- **Decision:** Durable state machine + hypothesis catalog + deterministic eligibility/scoring; model advice at fixed points via aliases.
- **Justification:** Small enumerable tool set; authorization and verification dominate; explainable and testable; works with model off.
- **Security:** Model cannot widen actions. **Performance:** ≤ 8 steps, deadlines. **Cost:** few short calls (doc 20). **Migration:** shadow alongside existing planners. **Testing:** C0–C3 ablations. **Risks:** catalog quality (RK-01). **Reversibility:** Easy. **Approval:** Review (design), Owner for leaving shadow mode.

### AI-ADR-02 Deterministic remains the production runtime provider until gates pass — *Preserves existing*

- **Context:** `MODEL_OPERATING_MODES.md`; production profile rejects model flags.
- **Decision:** Keep. Model paths run in shadow/evaluation until G3/G4 (doc 25) and an owner ADR enables a specific task, SBU and provider.
- **Approval:** Owner to change.

### AI-ADR-03 Runtime model gateway package

- **Problem:** Runtime imports evaluation scripts (F-03); provider logic is Gemini-specific; budget state in memory.
- **Alternatives:** keep `scripts/`; adopt a third-party LLM framework.
- **Decision:** `packages/intelligence/gateway` with adapters; plain `fetch`, no SDK dependencies.
- **Security:** data-class ceiling, egress allowlist. **Reversibility:** Easy. **Approval:** Review.

### AI-ADR-04 Model output contract v2 (aliases, no cross-field invariants for the model)

- **Problem:** `LOCAL_SCHEMA_INVALID` from coupled category/runbook fields (doc 12 §2).
- **Decision:** Model returns codes and offered aliases; server derives runbooks/tools; flat schemas; structure-only diagnostics for invalid outputs.
- **Testing:** offline recorded tests, then L1 probe. **Reversibility:** Easy. **Approval:** Review; live probe Owner.

### AI-ADR-05 Extend the command registry; retire the legacy tool registry

- **Decision:** Add contract fields (doc 07 §2); `parameterSources` never `MODEL`; remove `TYPED_TOOL_REGISTRY` static-advice tools.
- **Migration:** fields optional with defaults. **Approval:** Review.

### AI-ADR-06 PostgreSQL-native retrieval; pgvector only with demonstrated gain

- **Alternatives:** external vector DB; keyword only.
- **Decision:** FTS + trigram first; pgvector hybrid after EV shows recall gain; no external vector store.
- **Security:** one ACL model. **Approval:** **Owner** for the `vector` extension in production.

### AI-ADR-07 Data classes and cloud-AI policy

- **Decision:** D0–D4 (doc 16); default `DISABLED`; free tiers synthetic-only; gateway enforces ceiling per task.
- **Approval:** **Owner** for any level above `DISABLED`.

### AI-ADR-08 SOCC as an external lab adapter

- **Problem:** F-10/F-22 hidden-answer channel and simulation vocabulary in core.
- **Decision:** Move SOCC logic behind an adapter; measurement-only mode for evaluations; synthetic provenance excluded from metrics.
- **Migration:** after current SOCC/Phase 2D work merges. **Approval:** Review (coordinate with Codex).

### AI-ADR-09 Asymmetric job signing (future)

- **Problem:** Symmetric per-device HMAC (F-13).
- **Decision:** Plan Ed25519 server signing key (agent holds only the public key) with key IDs and rotation; dual-verify during migration.
- **Risk:** agent upgrade coordination. **Reversibility:** Moderate. **Approval:** **Owner** (security policy change).

### AI-ADR-10 Evidence states instead of numeric confidence

- **Decision:** Confirmed/Probable/Possible/Insufficient/Contradictory/Human (doc 14); stop displaying hardcoded confidences.
- **Approval:** Review (UI text change: Owner awareness).

### AI-ADR-11 Thresholds first, statistical baselines gated by evaluation

- **Decision:** doc 08 §4. **Approval:** Review.

### AI-ADR-12 No change to autonomy level

- **Decision:** Levels mapped (doc 13 §1); Level 4 requires a per-runbook owner ADR with evidence. **Approval:** **Owner** for any Level-4 runbook.
