# 29 — Self-Challenge, Feedback Design and Final Verdict

## 1. Self-challenge (internal review — not independent validation)

| Perspective | Challenge | Finding | Revision made |
| --- | --- | --- | --- |
| Corporate IT administrator | "Will this flood my queue or ask employees silly questions?" | Proactive signals could triple ticket volume | Cooldowns, shared-incident suppression, IT digests (doc 09 §4); ask only what diagnostics cannot measure (doc 11 §3.3) |
| Skeptical AI researcher | "The model adds little if the catalog does the reasoning." | Plausible | **C2 (no-model) made the critical baseline**; model kept only where ablation shows gain (doc 18 §5). Unresolved: we do not yet know the size of the gain |
| Skeptical AI researcher | "Your information-gain proxy uses invented likelihoods." | True at cold start | Coarse values labelled as priors; replaced from verified outcomes; planner choices remain explainable either way |
| Cybersecurity architect | "Aliases still let an injected model pick a harmful-but-eligible action." | True within eligible set | Eligible set already excludes repairs without approval; worst case is an unnecessary read-only diagnostic (bounded by budgets) |
| Cybersecurity architect | "Symmetric signing is a single point of failure." | Agreed | AI-ADR-09 (owner decision); not a blocker for lab work |
| Database reliability engineer | "Telemetry tables at 10 000 devices?" | ~0.6 GB/day summaries; fine for PostgreSQL with BRIN + retention | Retention jobs and partitioning by month in WP-4 |
| Endpoint engineer | "A Node.js agent may exceed 60 MB." | Unknown | Measure first; budget is revisable with the owner, not silently exceeded |
| Privacy officer | "Redaction is not anonymization." | Agreed | Default ceiling D1; D3 needs explicit approval |
| Support technician | "I need to overrule the AI quickly." | Needed | Reject/correct actions on hypotheses; feedback records |
| Non-technical employee | "Don't make me read jargon or answer ten questions." | Needed | Template-first plain language; ≤ 2 clarifying questions before escalation |
| Cost-conscious CTO | "Why pay for any model?" | Tokens are cheap (doc 20); engineering/evaluation is not | MVP scope limited; model optional per SBU |
| Independent QA engineer | "Who wrote the test data?" | Today: mostly Codex | Independent HOLDOUT-I is a P0 blocker |
| — | "Is a durable state machine over-engineering?" | No: existing `AutomationRun` already uses the pattern; diagnosis spans minutes and restarts | Kept |
| — | "Is RAG needed for MVP?" | No | Moved to P1 |
| — | "Where could evidence mislead?" | Stale samples, a compromised endpoint, self-healing faults, VPN-off states | Freshness windows; no broad action from one device's evidence; re-check before repair; VPN as context |
| — | "Where could a repair worsen things?" | Flush DNS during a resolver outage, service restarts during updates | Shared-incident suppression of device repairs; pre-check binding |

**Unresolved trade-offs:** (1) the marginal value of model advice over the catalog planner is unknown until G3; (2) Bangla quality cannot be judged without native-speaker evaluation; (3) whether customers will permit any cloud model is a business question.

## 2. Simpler deterministic solutions preferred where sufficient

Severity floors, eligibility, approvals, notification routing, cooldowns, thresholds, termination, redaction, metrics and SLA logic stay deterministic. The model is reserved for language and for ranking among bounded options.

## 3. Feedback and continuous improvement (Phase A21)

| Signal captured | Source | Improves | Promotion path |
| --- | --- | --- | --- |
| Diagnosis correct / corrected cause | Technician on session close | Catalog priors, likelihoods; evaluation sets | Weekly review → catalog PR (code review + version bump) |
| Repair effective / recurrence | Verification + recurrence detector | Runbook success stats; Level-4 eligibility evidence | Metrics only; Level 4 via ADR |
| Employee confirmation | Ask AIIT | Verification | Automatic (fact) |
| False-positive / missed alert | IT feedback; injected-fault runs | Monitoring thresholds | Policy version change with approval |
| Unnecessary diagnostic | Technician flag | Planner cost/likelihood tables | Catalog PR |
| Bad explanation | Technician/employee | Prompt/template versions | Prompt registry PR + eval run |
| Escalation outcome | Ticket resolution | Escalation rules | Rule PR |

Forbidden: online learning, automatic prompt/policy/code changes, unapproved training, promotion of model text to knowledge. Every promotion is a versioned, reviewed, reversible change evaluated on HOLDOUT-I before release.

## 4. Final architecture acceptance checklist

Two columns: whether the **architecture design** adequately addresses the item (design review), and whether the **capability** is implemented and verified at the baseline.

| Item | Design review | Capability at baseline |
| --- | --- | --- |
| Genuine AI intelligence beyond scripts | PASS | FAIL |
| Dynamic evidence-based diagnostic reasoning | PASS | FAIL (storage prototype only) |
| Robust model provider integration | PASS | PARTIAL (transport strong; evaluation-only) |
| Reliable structured outputs | PASS | PARTIAL (valid on tiny synthetic samples) |
| Controlled tool selection | PASS | PARTIAL (registry strong; selection is regex) |
| Continuous endpoint monitoring | PASS | PARTIAL (storage only) |
| Proactive problem detection | PASS | PARTIAL (storage only) |
| Enterprise knowledge retrieval | PASS | FAIL |
| Contextual intelligence | PASS | FAIL |
| Controlled autonomous remediation | PASS | PARTIAL (approval-gated; Phase 2D BLOCKED on owner approvals) |
| Independent security enforcement | PASS | PASS for execution paths (tests); NOT TESTED for future model paths |
| Repair verification | PASS | PARTIAL (command re-check, not symptom verification) |
| Human escalation | PASS | PASS (deterministic, tested) |
| Privacy | PARTIAL (needs owner data-class decision) | PARTIAL |
| Tenant isolation | PASS (SBU) | PARTIAL (knowledge unscoped) |
| Corporate compatibility | PARTIAL | NOT TESTED (home/corporate testing postponed — BLOCKED) |
| Failure recovery | PASS | PARTIAL |
| Observability | PASS | PARTIAL |
| Operational cost | PASS (estimates only) | NOT TESTED |
| Independent evaluation | PASS | BLOCKED (no independent hidden cohort) |
| Implementation traceability | PASS | — |
| Existing architectural preservation | PASS | — |
| SOCC independence | PASS | PARTIAL (production gated; hidden-answer path in test profile) |

A design PASS means the design addresses the item well enough to implement; it is not evidence that the capability works.

## 5. Readiness classifications

| Dimension | Classification |
| --- | --- |
| Architecture readiness | **READY FOR OWNER REVIEW** — complete proposal; ADRs needing approval listed |
| Implementation readiness | **READY FOR WP-9a, WP-1, WP-3, WP-0 (sequenced)**; WP-2 ready after catalog v1 review; others depend on owner decisions |
| AI operational readiness | **NOT READY** — no model-driven diagnosis in production; no independent evaluation |
| Production readiness | **NO-GO (unchanged)** — PR #20 container gates owned by Codex; this audit adds no production authorization |

## 6. Owner decisions required

1. Approve AI-ADR-01 (bounded orchestrator) as the target direction.
2. Data-class policy (AI-ADR-07): may anything above D0/D1 leave the organization; is a paid provider tier acceptable for shadow evaluation; budget cap.
3. Authorize the L1 schema probe and L2/L3 benchmark runs (doc 12 §8) when ready — none is requested now.
4. Appoint the independent evaluator and approve creation of HOLDOUT-I outside the implementation repository.
5. Approve SOCC adapter separation (AI-ADR-08) and its sequencing after current Codex/Phase 2D work.
6. Approve monitoring signals beyond storage and the employee notice text.
7. pgvector extension (AI-ADR-06), when retrieval evaluation justifies it.
8. Future asymmetric signing (AI-ADR-09).
9. Remove hardcoded confidence displays (AI-ADR-10) and unused `bullmq`/`ioredis` dependencies.
10. Push release tags (`m10-rc.*`) to the remote for independent reviewers.
11. Confirm the December 10 milestone as "MVP shadow" rather than the full target.
12. Clarify which cleanup runbook version the Phase 2D approval concerns.
