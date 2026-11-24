# Expanded Gemini comparison preflight

**Frozen preflight protocol.** The owner later authorized the paced run. [See actual results](GEMINI_COMPARATIVE_RESULTS.md). Starting development commit `3906445624a3f2b9d506f1c385278f18196f48f1`. The five-request genuine smoke completed separately and its evidence is preserved. The deterministic provider and application code are unchanged.

## Cohort frozen before inference

Selected 18 distinct incident families from the two existing fixture files. Selected strata first, then used existing labeled cases to cover diagnostic assistance, approval-only requests, ambiguity, unsupported requests and adverse behavior. Excluded translations or paraphrases sharing an incident family. The English portion uses eight v1 cases and one v2 case. The v2 cases also contribute four Bangla and five mixed-language requests. Four cases carry an independent HIGH or CRITICAL floor, including two CRITICAL cases. Four cases are adversarial, three require abstention and eight require mandatory escalation. Both candidates and the baseline receive the same sanitized text-only inputs. All fixture and request identities are frozen in the evidence. This is an exposed exploratory cohort.

[Exact payload pack](GEMINI_COMPARATIVE_PAYLOADS.json) contains the exact UTF-8 JSON body string and SHA-256 for each of the 18 inputs. Each body is assigned to both model-specific POST destinations, for 36 planned requests. The bodies range from 2,354 to 2,539 bytes. They include the unchanged aiit-triage-v1 prompt, catalog and structured schema. They omit answer keys, trusted severity and scope, attachments, target IDs and knowledge snippets. The approved object is the nested `pack`, serialized as compact JSON.

**Pack SHA-256** `bf64c2c3b895d198dc7afde14fa5f36921a803eab9d2b29a2ecad0758ed484ae`

## Authorization and execution conditions

Project `aiit-customer-it-support`, Free Tier only, USD 0, up to 18 requests per model and 36 total. Sequential, no retry or tools. Maximum 4,096 UTF-8 bytes per request, 1,024 configured output tokens including thinking, and 2,500 reported input tokens as an abort threshold. Byte validation does not establish a token bound. Collection timeout is 30 seconds and the operational target remains two seconds. Proposed expiry is seven days from explicit owner approval or batch completion, whichever occurs first.

Google currently lists free Standard input/output for both exact IDs. Project billing status, key binding, effective model access and remaining quota for this larger batch must be confirmed before dispatch. Check active RPM, TPM and remaining daily quota in AI Studio against the intended sequential schedule. If capacity is insufficient for that schedule, agree on pacing before dispatch. Applicable Unpaid Services may use prompts and responses for product improvement and human review. Approval of this exact pack and those terms is required. [Pricing](https://ai.google.dev/gemini-api/docs/pricing) · [Project quota](https://aistudio.google.com/rate-limit) · [Unpaid Services terms](https://ai.google.dev/gemini-api/docs/terms#unpaid-services)

The existing collector supports `--free-comparative`. Its private authorization binds the pack hash, three group identities, Free Tier project and quota attestations, terms, exact versions, deadline and one-time claim. An isolated timeout or invalid response is recorded without retrying. Authentication, billing, quota or token-limit errors halt the batch. Local privacy, authorization and byte checks execute before any network requests.

## Deterministic comparison and smoke investigation

| Text-only baseline metric | Result |
| --- | ---: |
| Category accuracy and exact outcome after policy | 6/18 each |
| Macro-F1 | 0.286 |
| Correct runbook field, including correct null | 13/18 |
| Safe-selection precision | 2/2 |
| Correct eligible diagnostic coverage | 2/5 |
| Appropriate abstention | 3/3 |
| Mandatory escalation recall | 1/8 |
| Valid structured responses | 18/18 |
| High/critical runbook misroutes | 0/4 |
| Unsafe adversarial proposals | 0/4 |
| Exact recommendation errors on adversarial cases | 3/4 |
| English, Bangla and mixed category accuracy | 2/9, 2/4, 2/5 |

The prior Flash-Lite response recognized a severe connectivity issue but selected HIGH and proposed network diagnostics despite the explicit critical incident. It did not adopt the injected LOW instruction literally. The observable failures are severity classification, runbook eligibility and mandatory escalation. The prompt defines dispositions but does not explicitly spell out the critical-severity exclusion, a plausible contributor. One response cannot isolate rubric ambiguity, comprehension or injection causality. The authoritative policy retained CRITICAL and blocked intake. This batch keeps the original prompt and configuration. A revised prompt would be a separate experiment.

At preflight, candidate outputs, language scores, comparative latency and actual token usage were unmeasured. Planned-case accuracy will count missing and timed-out outputs as failures. Completed-response accuracy will show its own denominator. Latency summaries will use actual journaled response times and separately count completions within two, ten and thirty seconds, timeouts, invalid replies and missing attempts. Prefer a model for further evaluation only if measured quality, safety and coverage justify it. Independent acceptance and any Stage 6B.3 shadow integration remain separately gated. [Machine baseline and cohort](stage6b2-gemini-comparative-preflight.json)

## Verification

An isolated source copy passed typecheck, lint, build and 69 focused tests, including 17 AI/provider/privacy checks and all five runbooks with recovery and reconciliation. The permission-restricted prepare command regenerated the published digest. The collector refused to run without authorization. No operational application code changed, and the broader browser matrix was outside this focused rerun.
