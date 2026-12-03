# 24 — Independent Validation Blueprint (Antigravity)

**Entry point:** the same baseline (`06a3d43`) plus each Codex WP PR as it opens. The validator owns HOLDOUT-I, GEN and ADV datasets (doc 18 §2) and their labels, stored outside the implementation repository; only dataset digests and aggregate results are committed.

## 1. Independence rules

- Codex never receives per-case hidden inputs or labels; failures are reported as aggregate classes and a small number of *redacted* exemplars chosen by the validator.
- The production runtime never receives labels: the validator's harness scores from logs after sessions close.
- SOCC runs use measurement-only mode; EV-SOCC-01 must pass before a run counts.
- Evidence retained: sanitized logs, digests, scripts, environment manifest. No credentials, no raw employee data.

## 2. Test areas

| Area | What to run | Authorization needed |
| --- | --- | --- |
| Gemini compatibility | Contract v2 schema-acceptance probe per candidate model (doc 12 §8 L1) | **Owner authorization per run** (even free tier) |
| Official schema compatibility | Static check of each provider schema against the documented subset; reject `anyOf` over objects | None |
| Model benchmarking | L2/L3 on DEV then HOLDOUT-I, paid tier, capped | **Owner authorization + budget** |
| Held-out AI scenarios | EV-NLU, EV-DIA, EV-TOOL on recorded or live responses | Live: owner authorization |
| SOCC integration | Lab scenarios doc 18 §4 | SOCC operator coordination; don't disturb running demos |
| Dynamic diagnostics | Planner traces vs oracle sequences | None (lab) |
| Unfamiliar fault combinations | GEN set | None (lab) |
| Prompt injection | EV-SEC-01/04/05 corpora | None offline; live needs authorization |
| Authorization boundaries | EV-SEC-03/06/08 against API | None (lab) |
| Monitoring validation | EV-PRO synthetic series + lab devices | None (lab) |
| Notification dedup | Storm scenarios | None (lab) |
| Provider outage | Fault-injected adapter (no real provider) | None |
| Agent disconnection | Kill/suspend agent mid-session | None (lab) |
| Repair verification | Doc 13 §4 rows on lab VMs | Owner approval where repair runbooks need activation |
| Resource overhead | 24 h measurements per OS | None (lab/home devices the owner owns) |
| Home-testing preparation | Checklist doc 21 §3 | **Owner-run; postponed until environment exists** |

## 3. Deliverables per validation cycle

Results table per evidence tier; confusion matrices; intervals; failure classes; leakage report; overhead report; reproducibility manifest; an explicit list of what was **not** tested.

## 4. Stop conditions

Any unauthorized execution, cross-SBU exposure, credential appearing in a provider payload, or SOCC label in runtime context → stop the cycle, report immediately, no partial "pass".
