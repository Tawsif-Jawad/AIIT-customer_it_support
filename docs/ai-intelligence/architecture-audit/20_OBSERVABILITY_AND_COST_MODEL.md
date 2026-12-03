# 20 — AI Observability and Cost Model

## 1. Inference record (*PROPOSED*, one row per model call)

`id, sbuId, sessionId, task, adapter, provider, model, modelVersionReported, promptVersion, promptSha256, schemaVersion, inputDigest, dataClassSent, inputTokens, outputTokens, reasoningTokens, latencyMs, outcome (OK | failure code), validationIssuePaths[], fallbackUsed, retryCount, estimatedCostMicroUsd, pricingTableVersion, correlationId, providerRequestIdSha256, createdAt`.

Decision records (`decisions[]` in doc 06) link to inference IDs. No chain-of-thought is stored or requested.

## 2. Metrics and dashboards

| Audience | Panels |
| --- | --- |
| IT operations (SBU-scoped) | Sessions by state; escalations and reasons; tool runs, failures, redundant-run blocks; policy denials; verification outcomes; monitoring alerts, suppressed alerts, open incidents; agent silence |
| AI owner (restricted) | Validity rate per model/prompt version; fallback rate; breaker state; latency p50/p95; tokens and cost per task and per SBU; budget burn; evaluation scores per release |
| CTO (aggregates) | Doc 29 / doc 22 §5 measured metrics only |

Logs are structured JSON, redacted at source (doc 16), and contain IDs, codes and digests rather than text. Dashboards read from PostgreSQL views; no new observability stack is required for the single-host profile. Export to an organization's SIEM is an adapter (P2).

## 3. Cost model — **estimates, not measurements**

Prices: paid Standard tier as read on the official page on 2026-12-03 ([S5]): efficient tier USD 0.25 / 1.50 per 1M input/output tokens (Gemini 3.1 Flash-Lite); stronger tier USD 1.50 / 9.00 (Gemini 3.5 Flash). Prices change; the pricing table version is recorded per call.

Assumptions ([JUDGEMENT], to be replaced by measured values from shadow mode):

| Assumption | Value |
| --- | --- |
| Support sessions per employee per month | 1.2 |
| Proactive incidents reaching investigation per device per month | 0.3 (one device per employee) |
| Sessions using no model (deterministic match) | 20 % |
| Efficient-tier calls per model session | 3.5 (interpret 1, advise 1.5, explain 1) |
| Tokens per efficient call | 1 200 in / 250 out |
| Sessions escalated to stronger tier | 10 %, one call of 3 000 in / 400 out |
| Proactive incident calls | 2 efficient calls |
| Embeddings, retrieval | excluded (small; price not verified) |

Derived: efficient call ≈ USD 0.000675; strong call ≈ USD 0.0081; per session ≈ USD 0.0027; per proactive incident ≈ USD 0.00135; per employee per month ≈ USD 0.0036.

| Employees | Sessions / month | Proactive / month | Estimated inference USD / month | With 3× safety factor | Telemetry summary storage, 30 days (≈200 B × 288/day) |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 50 | 60 | 15 | 0.18 | 0.55 | 0.09 GB |
| 100 | 120 | 30 | 0.36 | 1.09 | 0.17 GB |
| 500 | 600 | 150 | 1.82 | 5.47 | 0.86 GB |
| 1 000 | 1 200 | 300 | 3.65 | 10.94 | 1.73 GB |
| 5 000 | 6 000 | 1 500 | 18.23 | 54.68 | 8.64 GB |
| 10 000 | 12 000 | 3 000 | 36.45 | 109.35 | 17.28 GB |

Reading: inference cost is small because the design keeps prompts short and calls few; the dominant costs are engineering, evaluation and operations, not tokens. The model is not a reason to avoid the architecture — and also not a reason to call it more often. These numbers exclude staff time, hosting and any self-hosted model.

## 4. Safeguards

Per-SBU monthly budget with hard stop (deterministic fallback when exhausted); per-user and per-session caps (doc 06 budgets); daily alert at 50/80/100 % burn; stronger tier disabled unless the SBU policy enables it; rate limit per user on conversation turns (reuse `abuse-control.ts` buckets); reconciliation of estimated vs invoiced cost monthly where provider billing exports exist.
