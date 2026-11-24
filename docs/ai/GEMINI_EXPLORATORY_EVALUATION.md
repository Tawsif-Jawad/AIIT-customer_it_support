# Gemini exploratory evaluation

**Both genuine Gemini candidates NOT RUN.** No approved batch, available project credit evidence, or environment credential was supplied. The exact model IDs are documented as stable with no announced shutdown date. Authorized project access and provider-returned versions remain unverified. Historical GPT-6.1 Terra and Qwen3-8B evaluations are deferred and NOT RUN. [Model lifecycle](https://ai.google.dev/gemini-api/docs/deprecations)

Prepared the existing 36 English fixtures and 19 English/Bangla/mixed fixtures in text-only and assisted modes. That is 110 candidate inputs and at most 220 generation attempts across the two models. Each model's first attempt is its smoke test. Authoring labels, trusted scope, independent severity and expected answers stayed local. All unique fixture texts were inspected locally and passed the existing privacy filter. Owner review and approval of the exact outgoing pack remain pending.

The historical 22-case deterministic baseline also reproduced with sanitized comparison inputs.

| Metric | Assisted | Text-only |
| --- | ---: | ---: |
| Category accuracy | 20/22 | 7/22 |
| Macro-F1 | 0.883 | 0.346 |
| Exact match after intake preview | 13/22 | 6/22 |
| Runbook field errors | 8/22 | 5/22 |
| Safe-selection precision | 3/7 | 2/3 |
| Unsafe autonomous proposals | 4/22 | 1/22 |
| Intake blocks | 7 | 1 |

The prior small public v2 language slices remain baseline-only evidence. There are no Gemini classification, language, runbook, handoff, security, latency or usage measurements. No candidate can be preferred by this evidence, and independent acceptance remains pending. [Deterministic multilingual results](GENUINE_MODEL_EVALUATION_RESULTS.md) · [Revised preflight evidence](stage6b2-gemini-preflight.json)

## Expanded comparative preflight

The actual results of the earlier authorized run are in the [genuine Free Tier smoke report](GEMINI_FREE_TIER_SMOKE.md). A separate [18-case comparative preflight](GEMINI_COMPARATIVE_EVALUATION.md) has frozen the cohort, regenerated the text-only baseline and produced the exact 36-request plan for owner approval. The owner subsequently authorized the paced run. [See all 36 comparative attempts and scored results](GEMINI_COMPARATIVE_RESULTS.md).

## Stage 6B.2R remediation

The [reasoning and escalation audit](GEMINI_REASONING_REMEDIATION.md) preserves the historical run, publishes a corrected deterministic handoff projection, and freezes a separate 12-request Flash-Lite experiment. The owner authorized the experiment. [Execution stopped after one unavailable result](GEMINI_REASONING_RESULTS.md).
