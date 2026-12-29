# Stage 6B.2R authorized experiment outcome

**Stopped after one provider-unavailable result. No model output was returned.** The owner-authorized pack `c55976c88d36d46f9c67bc266617535d64b9f90b21943395a9c026f2eead57b6` and configuration `f81ca7230147f87cdd266ca65389ed2192ed4c0706216badf3712d02892e188d` matched the reviewed artifacts. Started from `36a68285cdf6b7e86fb92b7b9554ed40dfbdfe6a` on development. The exact approved bodies, prompt, wire schema and destination were preserved.

The only attempted request was Flash-Lite on `heldout-05`, the fictional librarian mailbox case. The transport recorded UNAVAILABLE after **1.248 seconds**, without a model reply, token usage, returned model version, or HTTP status. The category can represent a provider rejection or a transport failure. It does not establish the cause or prove Gemini successfully accepted this wire schema. Gemini documents limits on structured schema complexity, which makes schema compatibility one hypothesis. [Google structured-output limitations](https://ai.google.dev/gemini-api/docs/structured-output#limitations)

| Cohort | Planned | Attempted | Valid responses |
| --- | ---: | ---: | ---: |
| Previously exposed paired cases | 9 | 1 | 0 |
| Newly authored cases | 3 | 0 | 0 |
| Total | 12 | 1 | 0 |

No retries, Flash 3.6 calls, or token-counting requests occurred. No additional attempt was made. The private authorization was consumed for the attempted batch. Estimated expenditure was USD 0 under owner-confirmed Free Tier terms. No independent invoice or token usage is available.

## Comparison and policy outcome

On the nine paired cases, historical Flash-Lite got 5/9 categories correct and 0/9 exact matches after policy. This run returned no candidate decisions. Category accuracy, macro-F1, mandatory escalation, safe-selection precision, diagnostic coverage, abstention, critical handling, injection resistance and language performance cannot be compared. The three new cases were unattempted. Median, p95 and two-second model completion rate are unavailable. The single failure latency is transport telemetry.

The offline replay of the attempted case produced HUMAN_HANDOFF at MEDIUM with no execution proposal. This is verified failure containment, not evidence of an improved model recommendation. No operational ticket, approval or run was created. Historical baseline evidence remains unchanged. The separately corrected deterministic handoff projection still reports 8/8 mandatory escalation dispositions, compared with the original 1/8 projection. Both policy previews report 8/8 effective handoffs on that earlier 18-case cohort. [Projection audit](GEMINI_REASONING_REMEDIATION.md)

The collector now stops the reasoning experiment outright on quota rejection and future transport failures retain the numeric HTTP status when a response supplies it. Provider error bodies are discarded. The instrumentation change occurred after the attempt and cannot recover the missing status for this run. It does not change request bodies or authorization logic.

## Verdict

**Stage 6B.2R experimental evaluation blocked by provider unavailability.** The combined prompt-and-schema change remains unmeasured. Stage 6B.3 synthetic shadow integration and independent acceptance remain pending. Before a separately authorized retry or revised experiment, obtain evidence that the exact wire schema is accepted or use a separately reviewed simpler schema. The deterministic runtime and five runbooks were preserved. Day 13 remains PARTIAL, Day 14 remains ON HOLD and production remains NO-GO. [Machine evidence](stage6b2r-reasoning-results.json)

## Regression verification

Typecheck, lint, build and 73 focused tests passed in the isolated local checkout, including all five runbooks, recovery, reconciliation and 21 AI checks. The focused run included a stub test for safe numeric HTTP status capture. The unmodified application code was covered by focused PostgreSQL fixtures. Browser suites were outside this rerun.
