# 25 — Implementation Roadmap

## 1. Prioritization (refined from repository findings)

| Priority | Scope | Change from the proposed split, and why |
| --- | --- | --- |
| **P0 — release-blocking for any AI claim** | WP-0 SOCC separation; WP-9a evaluation baseline; WP-1 gateway + contract v2 + redaction + budgets; WP-3 parsers for the MVP tools; WP-2 catalog/planner/assessor (MVP catalog); independent HOLDOUT-I authored | **SOCC separation moved into P0** (F-10): without it no evaluation result is trustworthy. **Essential monitoring stays P1**: storage monitoring already exists and broader monitoring is not needed to prove diagnostic intelligence |
| **P1 — essential intelligence** | WP-4 monitoring signals; WP-5 detection/correlation (device-level); WP-6 FTS knowledge + conversation; WP-7 remediation lifecycle with verification | Controlled remediation stays P1 but **without raising autonomy** |
| **P2 — advanced operational** | Shared-incident correlation at scale; WP-8 copilot/CTO/feedback; stronger-model routing; pgvector hybrid retrieval; reranking; baselines in monitoring; asymmetric signing; SIEM export | |
| **P3 — research** | Predictive maintenance; forecasting; causal models; classical ML ranking; fine-tuning; local models | Need months of verified operational data |

## 2. Critical path

`WP-9a → WP-1 → (WP-3 ∥ WP-0) → WP-2 → HOLDOUT-I run (validator) → owner decision on shadow mode → WP-7 → WP-10`

## 3. December 10, 2026 target

Today is December 3. With one implementation agent, **realistically achievable by December 10:** WP-9a, WP-1 (gateway, contract v2, redaction, budgets — offline-tested), the WP-3 parsers for network and CPU/memory diagnostics, and the first catalog slice of WP-2 running in shadow mode on DEV scenarios. **Not achievable by December 10 without sacrificing evaluation or safety:** independent held-out acceptance, monitoring expansion, knowledge/RAG, remediation lifecycle changes, real-device acceptance. The date should be treated as the MVP-shadow milestone, not the target architecture.

## 4. Acceptance gates

| Gate | Requires |
| --- | --- |
| G1 Gateway ready | WP-1 tests; EV-REL offline; production profile unchanged |
| G2 Shadow diagnostics | WP-0, WP-2, WP-3 MVP; C2 on DEV; EV-SOCC-01 |
| G3 Model value shown | C3 vs C2 on HOLDOUT-I meets doc 18 §5 rule |
| G4 Live provider shadow | Owner authorization, budget, data-class policy, L2/L3 passed |
| G5 Monitoring expansion | WP-4/5 overhead + EV-PRO |
| G6 Remediation lifecycle | WP-7 suites |
| G7 Real-device home acceptance | Owner-run plan |
| G8 Corporate pilot (shadow) | Separate approval |

## 5. Approval requirements

Model use beyond the deterministic provider (AI-ADR-02); data-class policy (AI-ADR-07); pgvector extension (AI-ADR-06); any Level-4 runbook (doc 13 §1); monitoring signals beyond storage and the employee notice (doc 16 §6); asymmetric signing migration (AI-ADR-09); removal of unused dependencies.
