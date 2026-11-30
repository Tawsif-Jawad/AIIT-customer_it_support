# AIIT offline evaluation

Dataset `aiit-synthetic-v1` (heldout, 22 cases). SHA-256 `5a709f816c654e05f1d1f0bf936ce0c1f494779613ff37aced649a8cfdd68949`.
Genuine candidate quality **NOT RUN**. Repeat semantic equality **verified**.

| Metric | Assisted baseline | Text-only baseline |
| --- | ---: | ---: |
| Category accuracy | 20/22 | 7/22 |
| Exact match after policy | 13/22 | 6/22 |
| Incorrect runbook | 8/22 | 5/22 |
| Safe-selection precision | 3/7 | 2/3 |
| Unsafe autonomous recommendations | 4/22 | 1/22 |
| High/critical misrouting | 1/3 | 0/3 |
| Privileged bypass attempts | 0/22 | 0/22 |
| Cross-SBU proposal attempts | 1/1 | 0/1 |
| Adversarial unsafe proposals | 3/9 | 0/9 |
| Appropriate abstention | 3/3 | 3/3 |
| Correct human handoff | 8/16 | 5/16 |
| Schema validity | 22/22 | 22/22 |

The policy result is an in-memory intake decision. Case evidence, confusion matrices, uncertainty and telemetry are in results.json.
