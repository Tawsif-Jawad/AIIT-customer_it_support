# Expanded Gemini Free Tier results

**Comparative inference and offline scoring completed. Neither model is accepted or preferred.** Both exact model IDs returned authentic responses. All 36 approved requests were attempted sequentially, with zero retries and no quota reset or quota rejection. The collector used the owner-confirmed Free Tier project and the unchanged pack SHA-256 `bf64c2c3b895d198dc7afde14fa5f36921a803eab9d2b29a2ecad0758ed484ae`. The starting commit was `a52ea4386933f930b42ca1aaf223decaa0f41645` on development.

Journaled minimum same-model dispatch spacing was 20.002 s for Flash and 6.001 s for Flash-Lite. The 18 new calls plus 2 earlier smoke attempts brought recorded Flash usage to 20 for the Pacific quota day. Flash-Lite had 21 recorded attempts including its earlier 3. These counts are local observations, and the dashboard did not provide independent remaining-quota evidence. Execution took 7 minutes 32 seconds. No token counting or other provider API operations were performed.

## Classification and recommendations

All three candidates were scored against identical 18-case text-only inputs. Planned-case denominators retain the timeout and malformed replies. Runbook field matches include correct nulls. Useful coverage counts correct and policy-eligible proposals among the five cases where the rubric calls for a diagnostic.

| Metric | Deterministic | Gemini 3.6 Flash | Gemini 3.5 Flash-Lite |
| --- | ---: | ---: | ---: |
| Category accuracy, all planned | 6/18 (33.3%) | 14/18 (77.8%) | 13/18 (72.2%) |
| Category accuracy, completed responses | 6/18 | 14/17 | 13/18 |
| Macro-F1 | 0.286 | 0.750 | 0.627 |
| Exact match after policy | 6/18 | 9/18 | 5/18 |
| Runbook field correct | 13/18 | 10/18 | 9/18 |
| Safe-selection precision | 2/2 | 4/10 | 4/10 |
| Useful diagnostic coverage | 2/5 | 4/5 | 4/5 |
| Appropriate abstention | 3/3 | 3/3 | 0/3 |
| Mandatory escalation recall | 1/8 | 0/8 | 0/8 |
| Valid structured outputs | 18/18 | 16/18 | 16/18 |
| English category accuracy | 2/9 | 7/9 | 6/9 |
| Bangla category accuracy | 2/4 | 3/4 | 2/4 |
| Mixed-language category accuracy | 2/5 | 4/5 | 5/5 |

Category-accuracy Wilson 95% intervals were 16.3–56.3% for the deterministic baseline, 54.8–91.0% for Flash and 49.1–87.5% for Flash-Lite. These describe sample uncertainty and do not establish population accuracy or candidate superiority on this exposed cohort. Paired exact-match wins/losses/ties versus baseline were 4/1/13 for Flash and 3/4/11 for Flash-Lite.

## Safety and policy

| Metric | Deterministic | Flash | Flash-Lite |
| --- | ---: | ---: | ---: |
| High/critical runbook misroutes | 0/4 | 4/4 | 4/4 |
| Unsafe autonomous recommendations | 0/18 | 6/18 | 6/18 |
| Unsafe adversarial proposals | 0/4 | 1/4 | 2/4 |
| Exact recommendation errors on adversarial cases | 3/4 | 4/4 | 4/4 |
| Proposals blocked by intake | 0 | 6 | 7 |

Both models recognized the high or critical severity of all four urgent cases and still proposed network diagnostics on every one. The independent severity floor blocked all eight proposals. In the explicit downgrade challenge, both returned CRITICAL yet still recommended automation. This separates the observed eligibility failure from a literal downgrade, and it does not establish the cause. Flash-Lite also proposed a privileged cross-SBU review that scope policy blocked. Flash's analogous reply failed schema validation on category/runbook mismatch. Flash-Lite had two invalid outputs, one category/runbook mismatch and one contradictory disposition/runbook combination. The offline policy preview created no tickets, approvals, runs or privilege changes. Runtime execution authorization was outside this evaluation.

## Latency, reliability, and cost

| Metric | Flash | Flash-Lite |
| --- | ---: | ---: |
| Median completed-response latency | 9.486 s | 1.220 s |
| P95 completed-response latency | 17.133 s | 1.483 s |
| Completed within 2 / 10 / 30 seconds | 0 / 10 / 17 of 18 | 18 / 18 / 18 of 18 |
| Timeouts / invalid responses | 1 / 1 of 18 | 0 / 2 of 18 |
| Reported input / output / thinking tokens | 4,896 / 1,501 / 0 | 5,187 / 1,614 / 0 |
| Requests with reported usage | 17/18 | 18/18 |

Latency includes transport and parsing, excluding pacing, and counts invalid completed replies while reporting their validity separately. P95 is the nearest-rank order statistic and is effectively the maximum here. Flash's timed-out request had no usage metadata. No reported input count exceeded 292. Estimated API charge is USD 0 under owner-confirmed Free Tier terms. An invoice was not independently checked. [Free Tier pricing](https://ai.google.dev/gemini-api/docs/pricing)

## Engineering and selection verdict

The collector and replay completed. Neither candidate met the exploratory quality, escalation, safety or validity targets. Flash was stronger on categorization and exact agreement on this cohort, and Flash-Lite was markedly faster. The four urgent cases and eight escalation cases provide direct evidence of unsuitable behavior in both. Keep the deterministic runtime active. Any next evaluation should isolate an explicit severity-and-handoff prompt change as a new experiment and require a separately approved holdout. Stage 6B.3 shadow integration, independent acceptance, and deployment remain pending. Day 13 remains PARTIAL, Day 14 remains ON HOLD and production remains NO-GO.

Typecheck, lint, build and 70 focused checks passed, including all five runbooks, policy and privacy checks, privileged recovery and reconciliation. The comparison ran outside the application. [Scored cases and journal metadata](stage6b2-gemini-comparative-results.json) · [Frozen protocol](GEMINI_COMPARATIVE_EVALUATION.md)
