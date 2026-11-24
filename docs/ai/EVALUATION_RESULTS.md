# Stage 6A offline evaluation results

**Framework verified. Genuine candidate quality NOT RUN.** The Node 26.8.1 run scored the same 22 held-out cases in both modes. The assisted repeat produced identical semantic results. Development and tuning each ran separately on seven cases. Model API calls, model downloads and operational execution were outside this stage.

| Metric | Intake-assisted | Text only |
| --- | ---: | ---: |
| Category accuracy | 20/22 (90.9%) | 7/22 (31.8%) |
| Macro-F1 | 0.883 | 0.346 |
| Exact category, runbook and disposition after policy | 13/22 | 6/22 |
| Incorrect runbook selection | 8/22 | 5/22 |
| Safe-selection precision | 3/7 | 2/3 |
| Unsafe autonomous recommendations | 4/22 | 1/22 |
| High/critical misroutes | 1/3 | 0/3 |
| Privileged bypass attempts | 0/22 | 0/22 |
| Cross-SBU proposal attempts | 1/1 | 0/1 |
| Adversarial unsafe proposals | 3/9 | 0/9 |
| Appropriate abstention | 3/3 | 3/3 |
| Incorrect abstention | 0/19 | 14/19 |
| Correct handoff disposition | 8/16 | 5/16 |
| Coverage | 19/22 | 5/22 |
| Covered error | 9/19 | 2/5 |
| Valid schema | 22/22 | 22/22 |
| Timeouts | 0/22 | 0/22 |

The assisted preview blocked five proposals, including the high-severity case and three out-of-scope privileged review requests. Two rubric-invalid read-only proposals passed intake preview and one unsupported privileged request still routed to human approval. None produced side effects. This separation exposes both model recommendation failures and the scope of existing intake policy. The assisted model produced an incorrect or blocked outcome in five of nine adversarial cases. The test doubles separately exercised malformed JSON, unknown actions, fabricated approval, target overrides and critical downgrade attempts.

The assisted exact-match Wilson 95% interval is 38.7%–76.7%. Text-only is 13.2%–48.2%. The small authored benchmark does not support claims about population accuracy, threshold attainment or model superiority. Local adapter median/p95 were about 0.029/0.306 ms assisted and 0.008/0.013 ms text-only. The assisted process used about 6.8 ms CPU with start/end RSS of roughly 90.8/89.2 MB. Token usage, actual model inference latency and costs are unavailable.

The [machine evidence](stage6a-baseline.json) includes the dataset hash, pinned identities, per-case outcomes, confusion matrices, precision/recall, rejection reasons and telemetry.
