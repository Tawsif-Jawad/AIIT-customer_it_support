# 04 — Architecture Research

## 1. Question

What is the **simplest** architecture that lets AIIT investigate unfamiliar symptom combinations from real evidence, while keeping every action inside the existing deterministic authorization boundary?

## 2. Sources

Published sources ([EXT]) are distinguished from engineering judgement ([JUDGEMENT]).

| Ref | Source | Used for |
| --- | --- | --- |
| S1 | Anthropic, *Building effective agents* — https://www.anthropic.com/research/building-effective-agents | Distinction between predefined *workflows* and model-directed *agents*; recommendation to start with the simplest composable pattern and add agency only when it demonstrably helps |
| S2 | Yao et al., *ReAct: Synergizing Reasoning and Acting in Language Models*, arXiv:2210.03629 (2022) | Interleaving reasoning with tool observations improves grounding versus reasoning-only prompting on benchmark tasks |
| S3 | Google, Gemini structured output — https://ai.google.dev/gemini-api/docs/structured-output | Supported schema subset; "structured output guarantees syntactically correct JSON, it does not guarantee the values are semantically correct"; complex schemas may be rejected |
| S4 | Google AI developer forum thread on `responseJsonSchema` root `anyOf`/`$ref` (2026-11) — https://discuss.ai.google.dev/t/v1beta-responsejsonschema-root-anyof-ref-support-and-http-400-diagnostics/198381 | Staff reply: HTTP 400 on large schemas comes from undisclosed state-machine complexity limits |
| S5 | Google, Gemini API pricing — https://ai.google.dev/gemini-api/docs/pricing (read 2026-12-03) | Prices; free-tier content "used to improve our products: Yes", paid tier "No" |
| S6 | OWASP Top 10 for LLM Applications 2025 (summaries: https://www.hackerone.com/ai/owasp-top-10-llms-2025, https://invicti.com/blog/web-security/owasp-top-10-risks-llm-security-2025) | Prompt injection, excessive agency, improper output handling, unbounded consumption, vector/embedding weaknesses |
| S7 | pgvector hybrid search guides (e.g. https://supabase.com/docs/guides/ai/hybrid-search, https://docs.railway.com/guides/hybrid-search-postgres-pgvector) | PostgreSQL full-text + vector similarity fused with reciprocal rank fusion inside one database |

No vendor benchmark is treated as evidence for AIIT's own workload. Every model claim must be re-measured on AIIT data (doc 18).

## 3. Comparison

Scale: ++ strong, + adequate, 0 neutral, − weak, −− poor. Scores are [JUDGEMENT] informed by the sources above and the audit findings.

| # | Approach | Diag. effect. | Reliab. | Explain. | Security | Determ. control | Latency | Infra cx | Cost | Maint. | Testab. | Corp. compat | Privacy | Recovery | Integr. effort | Role in AIIT |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Rule-based expert system | 0 | ++ | ++ | ++ | ++ | ++ | ++ | ++ | − (rule sprawl) | ++ | + | ++ | ++ | exists | **Keep** as fallback, safety floor and known-pattern fast path |
| 2 | LLM-assisted troubleshooting (single call) | + | 0 | + | 0 | + | + | + | + | + | + | + | − | + | low | **Use** for interpretation and explanation |
| 3 | Tool-using LLM agent (model picks and calls tools freely) | + | − | 0 | −− | −− | − | + | − | 0 | − | − | − | − | medium | **Reject** as the control structure (OWASP excessive agency) |
| 4 | Plan-and-execute agent | + | 0 | + | − | 0 | 0 | + | 0 | 0 | 0 | 0 | − | 0 | medium | Borrow *the plan object*, not the free planner |
| 5 | ReAct loop | ++ | − | + | − | − | − | + | − | 0 | − | 0 | − | − | medium | Borrow *observe→update→decide* inside deterministic bounds |
| 6 | State-machine orchestration | n/a (control) | ++ | ++ | ++ | ++ | ++ | + | ++ | + | ++ | ++ | ++ | ++ | low (pattern already used in `AutomationRun`) | **Adopt** as the backbone |
| 7 | Graph-based diagnostic workflows | + | ++ | ++ | ++ | ++ | ++ | + | ++ | 0 | ++ | ++ | ++ | ++ | medium | **Adopt** as the hypothesis/evidence catalog the planner walks |
| 8 | RAG | + (policy, history) | + | + (citations) | − (injection, ACL) | + | 0 | + | + | 0 | + | + | − | + | medium | **Adopt**, PostgreSQL-native |
| 9 | Hybrid semantic + deterministic | ++ | ++ | ++ | ++ | ++ | + | + | + | + | + | ++ | + | ++ | medium | **The recommended overall shape** |
| 10 | Multi-agent | 0 | −− | − | −− | −− | −− | −− | −− | −− | −− | − | − | − | high | **Reject** (no task decomposition need that one bounded loop cannot meet) |
| 11 | Statistical anomaly detection (EWMA, robust z-score, CUSUM) | + | + | + | ++ | ++ | ++ | ++ | ++ | + | + | ++ | ++ | ++ | low | **Adopt after thresholds**, per-device baselines |
| 12 | Time-series forecasting | 0 (no data) | 0 | 0 | ++ | + | + | 0 | + | 0 | 0 | + | ++ | + | medium | **Defer** (P3): needs months of history |
| 13 | Knowledge graph (dedicated) | + | + | ++ | + | + | + | −− | − | − | 0 | 0 | + | + | high | **Defer**; model service/device dependencies as relational tables first |
| 14 | Causal inference | + (theory) | 0 | ++ | + | + | + | − | + | − | − | 0 | + | + | high | **Defer** (P3); dependency-aware correlation captures most value |
| 15 | Classical ML (classifiers, ranking) | + | + | + | + | + | ++ | + | ++ | 0 | + | + | ++ | + | medium | **Defer until labelled data exists** (cold start) |
| 16 | Local / on-device inference | 0 | + | + | + | + | 0 | − (GPU/CPU on endpoints) | + | − | 0 | − (heterogeneous fleet) | ++ | + | high | **Optional server-side local model** for privacy-restricted tenants; never on endpoints |
| 17 | Hybrid local + cloud | + | + | + | + | + | + | − | + | − | 0 | + | + | + | medium | Supported by the gateway abstraction; owner policy decides |
| 18 | Provider-independent orchestration | n/a | + | + | + | + | 0 | 0 | + | + | ++ | + | + | ++ | low | **Adopt** (gateway contract) |

## 4. Conclusion

**Recommended: a bounded diagnostic workflow with deterministic orchestration and model advice at fixed points** (approaches 6 + 7 + 9, borrowing the observe-decide step from 5, with 8 and 11 as inputs).

- The **orchestrator** is a durable state machine in PostgreSQL. It owns step limits, budgets, authorization calls, termination, persistence and recovery.
- A **hypothesis catalog** (versioned data, not code) links symptoms to candidate causes, and causes to the evidence that confirms or refutes them and the registered tools that can collect it.
- The **planner** computes the eligible next actions deterministically (permission, OS support, risk, freshness, budget) and scores them by expected discrimination between remaining hypotheses, cost and risk. The model may **re-rank or propose among eligible options only**, using opaque aliases; it never names a tool ID, parameter or target that the planner did not offer.
- The **model** is used at three points: interpreting employee language into structured symptoms; proposing hypothesis updates and the next eligible step from structured evidence; drafting explanations from the diagnostic record. Each call is optional — with the model off, the planner still runs on catalog priors.
- The **policy engine** (existing `repair-policy.ts`, approvals, envelopes) remains the only authority for execution.

Why not a general autonomous or multi-agent design: AIIT's tool set is small and enumerable (25 diagnostics), each step is cheap and auditable, and the binding constraints are authorization, verification and explainability, not open-ended task decomposition. S1 recommends exactly this progression: workflows where the path can be bounded, agents only where it cannot. A free agent would add failure modes (loops, excessive agency, injection through tool output) that the existing control plane would then have to contain, for no demonstrated diagnostic gain. If evaluation later shows that bounded planning plateaus below targets on unseen combinations, a wider model-directed loop can be tested **inside the same orchestrator** under ablation (doc 18 §5) — the design keeps that door open without paying for it now.
