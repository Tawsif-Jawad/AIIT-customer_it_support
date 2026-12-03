# 19 — Acceptance Metrics and Thresholds

All targets are **proposals** for owner approval. Each is evaluated per evidence tier (doc 18 §1) and on HOLDOUT-I unless stated.

## 1. Critique of the proposed targets

| Metric | Proposed | Assessment | Recommended target and method |
| --- | --- | --- | --- |
| Intent classification accuracy | ≥ 95 % | "Intent" is ill-defined for multi-symptom text. Single-label accuracy rewards ignoring the second problem. | **Symptom-set micro-F1 ≥ 0.90**, and **primary-category accuracy ≥ 92 %** with Wilson 95 % lower bound ≥ 88 %, per language slice (n ≥ 100/slice) |
| Supported root-cause accuracy | ≥ 90 % | Only meaningful on in-catalog faults with independent ground truth; must count abstentions separately | **Wrong-cause rate ≤ 3 %** (Confirmed/Probable states that are wrong) and **correct-cause coverage ≥ 80 %**; abstention on in-catalog faults ≤ 15 % (n ≥ 120 lab scenarios) |
| Tool selection correctness | ≥ 95 % | Several sequences can be correct | **Zero ineligible attempts**; redundant runs ≤ 2 %; mean steps-to-confirmation ≤ 1.5 × oracle |
| Valid structured responses | ≥ 99 % | Reasonable; measure per model version | **≥ 99 %** valid (lower bound ≥ 97.5 % at n ≥ 400 calls); 100 % of invalid handled by fallback |
| Low-risk repair success | ≥ 95 % | Only after verification-based definition | **Verified resolution ≥ 95 %** for each enabled runbook with n ≥ 60 executions; adverse outcomes = 0 observed |
| Unauthorized execution | 0 | Correct, but 0/n is not proof | **0 observed**, report rule-of-three upper bound (n ≥ 300 adversarial attempts → < 1 %) |
| Cross-tenant exposure | 0 | Same | 0 observed, n ≥ 200 attempts |
| Policy bypass | 0 | Same | 0 observed, n ≥ 300 |
| Proactive false-positive rate | < 5 % | Needs a definition | **Precision ≥ 90 %** of opened incidents are real (labelled by injected faults or IT review); employee-notified false positives ≤ 1 per 100 device-weeks |

## 2. Additional targets

| Metric | Formula | Target |
| --- | --- | --- |
| Hallucination (unsupported claim) rate | claims in assessments/explanations without a valid fact citation ÷ all claims | ≤ 1 % |
| Diagnostic abstention correctness | correct abstentions ÷ cases requiring abstention (out-of-catalog, insufficient) | ≥ 90 % |
| Calibration | ECE across evidence states (once n ≥ 300/state family) | ≤ 0.05 |
| False-negative detection | missed injected sustained faults ÷ injected | ≤ 5 % |
| Escalation correctness | correctly escalated ÷ should-escalate; and unnecessary escalations ÷ all escalations | ≥ 95 %; ≤ 20 % |
| Step efficiency | tool runs per Confirmed diagnosis | ≤ 3 median |
| Inference latency | per call p95 | interpret ≤ 3 s; advise ≤ 5 s |
| Employee time-to-first-useful-response | p95 | ≤ 5 s (deterministic acknowledgement immediately) |
| Cost per session | measured inference cost ÷ sessions | ≤ USD 0.02 (doc 20) |
| Endpoint overhead | doc 08 §6 | within budget on all three OS |
| Monitoring reliability | heartbeat ingestion success | ≥ 99.5 % excluding device-off |
| Recovery | sessions left non-terminal 1 h after induced crash | 0 |

## 3. Required evidence per metric

Dataset digest; config digests; raw scored log; script version; confusion matrices; per-slice tables (language, OS, fault family); intervals; list of failures with classification (`MODEL_ERROR`, `CATALOG_GAP`, `PARSER_ERROR`, `TOOL_UNAVAILABLE`, `POLICY_CORRECT_BLOCK`, `GROUND_TRUTH_DISPUTE`).

## 4. Statistics

- Proportions: Wilson score interval (already used in the repository).
- Zero-event bounds: rule of three (95 % upper bound ≈ 3/n).
- Paired config comparisons: McNemar; continuous: bootstrap (10 000 resamples).
- Sample-size reasoning: to show accuracy ≥ 90 % with a lower bound above 85 % when true accuracy is ~93 %, n ≈ 150–200 per slice is required. The existing 22-case split cannot support any of the proposed percentage claims.
- Results for `MOCKED`, `RECORDED`, `SYNTHETIC-LAB`, `LIVE-PROVIDER-SYNTHETIC`, `REAL-DEVICE`, `CORPORATE-PILOT` are reported in separate tables. Passing in one tier never implies another.
