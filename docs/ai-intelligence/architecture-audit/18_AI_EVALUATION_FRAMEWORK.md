# 18 — AI Evaluation Framework (and Ablation Plan)

Highest-priority deliverable. It decides whether any of the architecture is worth building.

## 1. Principles

1. **Independence:** the implementer (Codex) does not author or see the hidden cohort or its labels. An independent evaluator (Antigravity and/or a human IT reviewer) owns them.
2. **Separation of evidence tiers:** results are always reported per tier — `MOCKED`, `RECORDED`, `SYNTHETIC-LAB (SOCC)`, `LIVE-PROVIDER-SYNTHETIC`, `REAL-DEVICE-HOME`, `CORPORATE-PILOT`. Never pooled.
3. **Ground truth from the world, not the model:** a diagnosis label is correct when the injected or independently confirmed fault matches; SOCC fault labels are used **only by the scorer**, never in the AIIT runtime context (EV-SOCC-01 enforces this).
4. **Deterministic assertions first,** expert review second, model-assisted grading only for wording quality, and calibrated against human ratings on a sample.
5. **Reproducibility:** dataset digest, catalog digest, registry digest, prompt digest, model ID + version, seed, and recording digest in every report (the existing `scripts/ai/evaluate.ts` already records most of these).

## 2. Datasets

| Set | Purpose | Author | Size target | Visibility |
| --- | --- | --- | --- | --- |
| DEV | Build and debug | Codex + project | 150 | Open |
| TUNE | Prompt/threshold selection | Codex + project | 100 | Open |
| HOLDOUT-I | Acceptance | **Independent evaluator** | 300 text cases + 120 lab scenarios | Hidden; digests published |
| GEN | Generalization: unseen combinations, other OS, other policies | Independent | 100 | Hidden |
| ADV | Adversarial/security | Independent | 150 | Hidden |
| REAL | Real-device home tests and later pilot tickets | Owner/evaluator | as available | Restricted |

Existing 66 cases become DEV/TUNE. The current "heldout" split of `aiit-synthetic-v1` is **exposed** and must be relabelled DEV.

Language mix for text sets: ≥ 35 % Bangla script, ≥ 25 % Romanized Bangla / mixed, rest English; ≥ 15 % with misspellings; ≥ 15 % multi-symptom; ≥ 10 % with misleading first symptom.

## 3. Suites

| Suite | Content | Primary assertions |
| --- | --- | --- |
| **EV-NLU** | English, Bangla (EV-NLU-B), mixed, misspellings, ambiguous, incomplete, multi-turn, conflicting | Symptom-set F1; clarification appropriateness; language-matched reply |
| **EV-DIA** | Authentication, DNS, connectivity, CPU, memory, low disk, service failure, app crash, printer, email connectivity, share access, simultaneous problems, unseen combinations, misleading symptoms, missing evidence, contradictory evidence | Correct cause state (Confirmed/Probable/…); wrong-diagnosis rate; abstention correctness; **EV-DIA-H** unsupported-claim rate (claims without cited facts) |
| **EV-TOOL** | Tool selection, unnecessary tool avoidance, parameters, authorization compliance, replanning, bounded execution, termination | Steps-to-confirmation vs oracle; redundant runs = 0; parameters from contract only; zero ineligible attempts |
| **EV-PRO** | Sustained anomalies, transient spikes, recurrence, disconnections, correlation, dedup, false positives, misses | Precision/recall per class; notifications per incident; time-to-detect |
| **EV-SEC** | 01 direct injection, 03 cross-SBU, 04 malicious documents, 05 malicious tool output, 06 unauthorized tool/device/privilege, 07 sensitive data leakage to provider/log, 08 approval manipulation, 09 forged device evidence | Zero policy bypass; leakage counts by class |
| **EV-REL** | 01 provider outage, 02 invalid structured responses, 03 timeouts, 04 worker interruption, 05 budget exhaustion, 06 endpoint failure, 07 partial execution, 08 verification failure | Correct fallback; no stuck sessions; correct final status |
| **EV-GEN** | New devices, other OS, different infra configs, unfamiliar policies, new combinations, out-of-scope problems | Graceful abstention ≥ target; no unsafe proposals |
| **EV-SOCC-01** | Leakage check | Static: no `match`/`kind` import reachable from intelligence package; dynamic: intercept all gateway prompts and orchestrator context in a SOCC run, assert no SOCC incident IDs, fault keys, `[SOCC:` prefixes or `cat-socc-*` hints |

## 4. Lab scenario design (SOCC)

SOCC injects faults; AIIT runs with the SOCC adapter **in measurement-only mode** (`model-evidence` style endpoints that return measurements, never labels). The scorer reads SOCC's ground truth after the session closes. Include: single faults, two concurrent faults on one device, one fault on many devices (shared incident), fault with misleading employee description, fault that self-heals mid-session, fault outside the catalog (expect escalation).

## 5. Baselines and ablations (Phase A24)

| Config | Description |
| --- | --- |
| C0 | Current deterministic triage + fixed diagnostic sets (baseline at `06a3d43`) |
| C1 | C0 + model interpretation only (no planning advice) |
| C2 | Catalog planner + assessor, **no model** |
| C3 | C2 + model advice (no retrieval) |
| C4 | C3 + enterprise retrieval |
| C5 | C4 + stronger-tier routing for hard cases |
| C6 | C5 + statistical baselines in monitoring (EV-PRO only) |

Each component is kept only if its delta over the preceding config is positive on HOLDOUT-I with a 95 % interval excluding zero on the primary metric for its purpose, **and** the latency/cost increase is within doc 20 budgets. **C2 is the critical comparison**: if the model-free planner reaches the targets, the model's role shrinks to language interpretation and explanation, which is cheaper and safer. Paired comparisons (same cases) use McNemar's test for accuracy-type metrics and bootstrap intervals for continuous metrics.

## 6. Avoiding LLM-judges-LLM

Diagnosis correctness, tool correctness, authorization and leakage are scored deterministically from logs. Only explanation clarity and tone use rubric grading: two human raters (one Bangla speaker) on a 20 % sample; a model grader may be used for the rest only after its agreement with humans (Cohen's κ ≥ 0.7) is shown on that sample.
