# Stage 6B.2R.1 Gemini compatibility recovery

Verified development baseline `ba9a3b12926613a3dcfaabe5236d8a80fca10c39`. The earlier Flash-Lite experiment stopped after the first request returned UNAVAILABLE at 1.248 seconds. That record did not identify HTTP status, provider error, or transport cause. Provider/schema rejection, transient unavailability and transport failure remain hypotheses. No new inference was dispatched.

## Diagnostics

The transport now classifies HTTP 400 as INVALID_REQUEST, 401/403 as AUTHENTICATION, 402 as BILLING, 429 as QUOTA, and 5xx including 500/503 as PROVIDER_ERROR. It distinguishes allowlisted network errors and timeout/cancellation from malformed model JSON and strict local schema errors. Completion journals capture duration, local correlation UUID, a digest of a provider request ID when available, parsed Retry-After duration, numeric provider code, allowlisted provider status, and SHA-256 digests of the exact body and serialized schema.

Error-body reads are bounded at 8 KiB. A message becomes a fixed diagnostic summary such as “Provider reported a structured schema problem.” Raw provider errors, arbitrary header values, cause text and credentials are excluded. Retry-After is recorded for investigation and never schedules a retry. For the compatibility run, invalid model text is discarded as well. The earlier attempt's missing metadata cannot be recovered by this change.

## Schema compatibility audit

Google documents the REST POST `v1beta/models/{model}:generateContent` with text `contents` and `generationConfig` for output settings. Its structured-output documentation describes a subset of JSON Schema and warns that schema complexity can cause rejection. It documents object properties, required keys, additionalProperties, enums, nullable types and numeric bounds. The REST schema reference also describes alternatives. Support for a keyword does not establish acceptance of an exact schema on a specific model or endpoint. [REST generateContent reference](https://aistudio.google.com/api-reference/generate-content/generate-content) · [Structured-output guide](https://ai.google.dev/gemini-api/docs/structured-output#limitations)

Both existing schemas require the same six top-level keys and prohibit extra fields. Both use the category enum with a null branch, severity and recommendation enums, a nullable runbook, and numeric or null confidence. The runbook object requires id and version. The experimental schema adds an ID enum from the fixed runbook catalog and a version enum inside the existing nullable runbook branch. There is no additional nesting depth. Enum branching is a plausible contributor to a provider rejection. No unsupported keyword or provider rejection has been confirmed. Local validation independently enforces exact runbook/version registration and category/disposition compatibility even under the original wire schema.

All three controls use the same JSON serialization, ticket text, model, endpoint, one candidate, JSON MIME type, 1,024-token output cap, MINIMAL thinking and disabled tools. Test A matches the original comparative mailbox body byte for byte. That historical call returned model text, although its category/runbook pairing failed local validation. Test C matches the earlier failed experimental body byte for byte. Test B changes only the prompt relative to A and only the schema relative to C.

## Frozen approval pack

**Pack SHA-256** `3ad382b624879c58e099ab21681e3aa08e4410a3255a0f00dcb7a08bb9836df9`

| Test | Prompt | Provider-facing schema | UTF-8 bytes |
| --- | --- | --- | ---: |
| A | Original | Original | 2,392 |
| B | Improved escalation | Original | 3,151 |
| C | Improved escalation | Experimental enums | 3,361 |

[Exact request bodies, endpoint and individual payload/schema digests](GEMINI_COMPATIBILITY_PAYLOADS.json)

Proposed execution uses Flash-Lite only, `aiit-customer-it-support`, Free Tier, USD 0, three sequential attempts at least six seconds apart, zero retries, and a 30-second deadline. Maximum serialized body size is 4,096 bytes. The input monitoring threshold is 2,500 reported tokens. Expiry is seven days after explicit owner approval or batch completion, whichever comes first. Google lists Standard Flash-Lite inference on the Free Tier. The most recent owner-confirmed limits were 15 RPM, 250,000 TPM and 500 RPD. Local journals show 22 Flash-Lite attempts on the same Pacific quota day at preflight. Current remaining quota is not visible in this environment. Verify at least three available requests and current billing/key binding before launch. Unpaid terms allow product-improvement use and potential human review. [Pricing](https://ai.google.dev/gemini-api/docs/pricing) · [Project quota dashboard](https://aistudio.google.com/rate-limit) · [Unpaid terms](https://ai.google.dev/gemini-api/docs/terms#unpaid-services)

After owner approval, use `--free-compatibility` and a private `COMPATIBILITY_3` Free Tier authorization. The collector sends A, B, C in order and stops on the first failure, including a strict local-validation failure. A successful HTTP response with invalid model output confirms transport connectivity only. Any later attempt requires its own approval. This is a compatibility experiment and one case cannot establish model quality.

## Decision rules

- A fails at transport or provider level. Investigate provider availability, transport and project configuration. A locally invalid response should be investigated separately.
- A passes and B fails. Inspect the prompt and request difference using the recorded failure class.
- A and B pass and C returns a confirmed schema error. Prefer the improved prompt with the original provider-facing schema for a separately approved experiment. Retain strict local validation.
- All three pass. Leave the prior error unresolved, with a transient failure plausible. Prepare a separate continuation for approval.

**Genuine compatibility results are NOT RUN.** The compatible improved configuration remains unverified, and Stage 6B.3 shadow integration remains pending. The deterministic runtime, five runbooks, severity and scope rules, approvals and recovery remain unchanged. Day 13 remains PARTIAL, Day 14 remains ON HOLD and production remains NO-GO.

## Offline verification

Typecheck, lint and build passed. The isolated focused suite passed 75 tests, including all five runbooks, authorization boundaries, privacy, recovery and reconciliation. Transport stubs exercised sanitized HTTP diagnostics, network and timeout classification, and local structured validation. A network-denied collector run with a stubbed HTTP 400 on Test A journaled exactly one attempt and skipped B and C. A separate network-denied preparation reproduced the published pack digest. No tests contacted Gemini.
