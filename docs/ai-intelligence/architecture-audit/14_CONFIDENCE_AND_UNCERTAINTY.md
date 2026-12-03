# 14 — Confidence and Uncertainty

## 1. Today

Confidence values are constants in the keyword classifier (0.62–1.0) and are persisted in `AIActionLog.confidence` (F-20). Gemini evaluation schemas allow a model-reported `confidence` number. Neither is calibrated. The M9E advisory uses `HIGH`/`LOW` only as an input to a deterministic gate — the right direction.

## 2. Diagnostic states (replace numbers in all UI and metrics)

| State | Rule (deterministic) |
| --- | --- |
| **Confirmed** | All `confirm` predicates of the cause observed from ≥ 1 sealed/authenticated tool result within freshness; no `refute` predicate observed; ≥ 1 competitor with overlapping symptoms explicitly refuted |
| **Probable** | All `confirm` predicates observed but ≥ 1 competing cause untested, or one confirm predicate is employee-reported only |
| **Possible** | Some `confirm` predicates observed; others untested |
| **Insufficient evidence** | No `confirm` predicate observed for any cause, or required tools unavailable (offline, unsupported OS, policy) |
| **Contradictory evidence** | Mutually exclusive predicates both observed within the freshness window |
| **Requires human investigation** | Contradictory after one re-check, out-of-catalog, high severity, or budget exhausted |

A model may *suggest* moving a cause between Possible and Probable only by citing observation IDs; the assessor re-evaluates the rule. Nothing reaches Confirmed without the rule.

## 3. Decisions requiring deterministic evidence regardless of any model

Proposing any repair; claiming resolution; employee message stating a cause; notifying an SBU of a shared incident; suppressing alerts; closing an incident. All require Confirmed (repairs/resolution) or Probable with explicit hedged wording (employee messages: "it looks like…").

## 4. Abstention and escalation

Abstain (ask or escalate) when the state is Insufficient, Contradictory or Requires-human; when the top two causes are both Possible with no eligible discriminating tool; when severity ≥ HIGH; when the request is privileged or out of scope. The system prefers "I don't know yet; IT will check" over guessing — EV-DIA measures both wrong diagnoses and unnecessary abstentions.

## 5. Calibration, once data exists

When ≥ 300 independently labelled sessions exist per major cause family, estimate empirical accuracy per state (e.g. "Probable is correct 85 % [CI]") with reliability diagrams and expected calibration error over the state's implied probabilities, and use **selective prediction** curves (coverage vs accuracy) to set the abstention point. Model-reported probabilities may be recorded as a feature but are never displayed or used for authorization. Re-calibrate per model version and catalog version; calibration does not transfer.
