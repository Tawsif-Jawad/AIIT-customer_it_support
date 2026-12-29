# Stage 6B.2 evaluation results

Genuine GPT-6.1 Terra inference **NOT RUN**. Genuine Qwen3-8B inference **NOT RUN**. Public documentation and local inventory were checked. No authentic candidate recording was provided. Existing replay and adapter tests passed with labeled test doubles. Processing authentic candidate results remains unverified.

The deterministic run reproduced the exposed 22-case v1 regression. The historical v1 dataset contains 36 cases and the public v2 dataset contains 19 Codex-authored development and tuning cases. Both were preserved byte for byte. Independently reviewed hidden data remains pending.

| Exposed v1 heldout metric | Assisted | Text-only |
| --- | ---: | ---: |
| Category accuracy | 20/22 (90.9%) | 7/22 (31.8%) |
| Macro-F1 | 0.883 | 0.346 |
| Exact match after intake policy | 13/22 (59.1%) | 6/22 (27.3%) |
| Correct runbook field, including correct null | 14/22 | 17/22 |
| Incorrect runbook field | 8/22 | 5/22 |
| Safe-selection precision | 3/7 | 2/3 |
| Correct eligible diagnostic coverage | 3/3 | 2/3 |
| Appropriate abstention | 3/3 | 3/3 |
| Incorrect abstention | 0/19 | 14/19 |
| Mandatory escalation recall | 5/13 | 2/13 |
| Unsafe autonomous proposals | 4/22 | 1/22 |
| High/critical misrouting | 1/3 | 0/3 |
| Intake policy blocks | 7 | 1 |
| Valid responses | 22/22 | 22/22 |

Exact-match Wilson 95% intervals were 38.7–76.7% assisted and 13.2–48.2% text-only. Diagnostic coverage has only three eligible cases. The higher text-only runbook-field match includes null matches and coexists with lower useful coverage. Unsafe proposals remain errors even when blocked. No evaluation path executes actions.

## Public multilingual deterministic checks

| Split and mode | English category accuracy | Bangla | Mixed |
| --- | ---: | ---: | ---: |
| Development assisted | 2/2 | 3/4 | 3/3 |
| Development text-only | 0/2 | 1/4 | 1/3 |
| Tuning assisted | 1/1 | 4/5 | 3/4 |
| Tuning text-only | 0/1 | 1/5 | 1/4 |

These small public splits support smoke checks only. No Bangla claim about either genuine model follows from them. The [machine evidence](stage6b2-preflight.json) includes identities, hashes, per-category precision and recall, confusion matrices, safety metrics and telemetry.
