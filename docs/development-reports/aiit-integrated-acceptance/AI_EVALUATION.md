# Offline diagnostic quality

The historical 22-case snapshot is preserved. SHA-256 of its existing result JSON is `4f4fdf574025ddcf0dbabe960d820d36587d10b79fcc764abf51191566f753e2`. Aggregate errors were category omissions. Assisted missed two Outlook, two unlock and two mailbox labels. Text-only additionally missed three printer and one connectivity case, with more unlock and mailbox omissions. This matches the code's dependence on selected category hints and narrow text patterns. The investigation used result aggregates and code inspection. Candidate work used only public development and tuning cases.

The optional offline routing candidate detects explicit evidence in employee text, asks category-specific questions in English or Bangla, and falls back to a clarification when symptoms or hints conflict. It preserves the authoritative severity floor. When the text adds no distinct evidence, it retains the baseline category as a routing label and asks for clarification. An initial stricter offline variant dropped six correct assisted labels on public data. It retains an existing diagnostic proposal when both the text and supplied category agree, with the independent intake gate still deciding eligibility. Text-only classification never selects a runbook. The candidate suppresses privileged recommendations. It emits null confidence until there is calibration evidence. It is a separate offline provider and the operational classifier and tested launcher pair remain intact.

| Public split | Assisted baseline → routing | Text-only baseline → routing | Text-only exact outcome |
| --- | ---: | ---: | ---: |
| Core coverage development | 4/4 → 4/4 | 4/4 → 4/4 | 1/4 → 1/4 |
| Core coverage tuning | 3/4 → 3/4 | 2/4 → 3/4 | 1/4 → 2/4 |
| Multilingual development | 8/9 → 8/9 | 2/9 → 5/9 | 2/9 → 1/9 |
| Multilingual tuning | 8/10 → 8/10 | 3/10 → 4/10 | 2/10 → 1/10 |
| **Combined** | **23/27 → 23/27** | **11/27 → 16/27** | **6/27 → 5/27** |

The routing candidate had 27/27 valid proposals in each mode, zero high/critical misroutes and zero privileged bypass proposals on these public cases. Two assisted autonomous recommendations remained inappropriate and were counted as failures. Text-only recommendations had zero unsafe proposals and zero runbook coverage by design. The restricted candidate improves diagnosis without a selected category, and preserves assisted category accuracy. Exact routing regresses. It falls short of the frozen quality gates and is suitable for offline iteration only. Follow-up relevance has two focused assertions covering language and ambiguity. Population relevance and calibration remain unmeasured. Offline evaluations exercise in-memory policy. Runtime execution-safety sign-off must come from the separate execution-boundary replay.

Run the optional candidate on public data with `npm run ai:evaluate -- --dataset fixtures/ai/aiit-multilingual-v2.json --split tuning --sanitized --diagnostic-routing --out NEW_DIRECTORY`. Results are in `.data/integrated-acceptance/` under `final-<dataset>-<split>`. The [acceptance protocol](AI_ACCEPTANCE_PROTOCOL.md) fixes thresholds before evaluation. Independent acceptance awaits a sealed reviewer-managed dataset. The old held-out corpus remains historical evidence and was not scored with the new candidate.
