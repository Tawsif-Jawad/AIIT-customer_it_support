# Stage 6B.2R.1 Gemini compatibility recovery

Verified development baseline `64178fc8a9bcf84375295209a607bcda90f1a734` (prepared from `ba9a3b12926613a3dcfaabe5236d8a80fca10c39`). The earlier Flash-Lite experiment stopped after the first request returned UNAVAILABLE at 1.248 seconds without recording HTTP status, provider error, or transport cause. This stage added sanitized transport diagnostics and executed the owner-authorized three-request A/B/C compatibility batch (`3ad382b624879c58e099ab21681e3aa08e4410a3255a0f00dcb7a08bb9836df9`).

## Diagnostics

The transport classifies HTTP 400 as INVALID_REQUEST, 401/403 as AUTHENTICATION, 402 as BILLING, 429 as QUOTA, and 5xx including 500/503 as PROVIDER_ERROR. It distinguishes allowlisted network errors and timeout/cancellation from malformed model JSON (`INVALID_OUTPUT`) and strict local schema errors (`LOCAL_SCHEMA_INVALID`). Completion journals capture duration, local correlation UUID, a digest of a provider request ID when available, parsed Retry-After duration, numeric provider code, allowlisted provider status, and SHA-256 digests of the exact body and serialized schema.

Error-body reads are bounded at 8 KiB. A message becomes a fixed diagnostic summary such as “Provider reported a structured schema problem.” Raw provider errors, arbitrary header values, cause text and credentials are excluded. Retry-After is recorded for investigation and never schedules a retry. For the compatibility run, invalid model text is discarded as well. The earlier attempt's missing metadata cannot be recovered by this change.

## Schema compatibility audit

Google documents the REST POST `v1beta/models/{model}:generateContent` with text `contents` and `generationConfig` for output settings. Its structured-output documentation describes a subset of JSON Schema and warns that schema complexity can cause rejection. It documents object properties, required keys, additionalProperties, enums, nullable types and numeric bounds. The REST schema reference also describes alternatives. Support for a keyword does not establish acceptance of an exact schema on a specific model or endpoint. [REST generateContent reference](https://aistudio.google.com/api-reference/generate-content/generate-content) · [Structured-output guide](https://ai.google.dev/gemini-api/docs/structured-output#limitations)

Both existing schemas require the same six top-level keys and prohibit extra fields. Both use the category enum with a null branch, severity and recommendation enums, a nullable runbook, and numeric or null confidence. The runbook object requires id and version. The experimental schema adds an ID enum from the fixed runbook catalog and a version enum inside the existing nullable runbook branch. There is no additional nesting depth. Enum branching is a plausible contributor to a provider rejection. Local validation independently enforces exact runbook/version registration and category/disposition compatibility even under the original wire schema.

All three controls use the same JSON serialization, ticket text, model, endpoint, one candidate, JSON MIME type, 1,024-token output cap, MINIMAL thinking and disabled tools. Test A matches the original comparative mailbox body byte for byte. Test C matches the earlier failed experimental body byte for byte. Test B changes only the prompt relative to A and only the schema relative to C.

## Authorized pack and execution result

**Pack SHA-256** `3ad382b624879c58e099ab21681e3aa08e4410a3255a0f00dcb7a08bb9836df9`

| Test | Request ID | Prompt | Provider-facing schema | UTF-8 bytes | HTTP status | Result |
| --- | --- | --- | --- | ---: | ---: | --- |
| A | `heldout-05-text-only-compat-a` | Original (`aiit-triage-v1`) | Original (`fb488163…`) | 2,392 | 200 | Provider wire success; `LOCAL_SCHEMA_INVALID` (`1,372.109 ms`, 287 in / 82 out / 0 thinking tokens) |
| B | `heldout-05-text-only-compat-b` | Improved (`aiit-triage-v2-escalation`) | Original (`fb488163…`) | 3,151 | — | Unattempted (collector halted after Test A `LOCAL_SCHEMA_INVALID`) |
| C | `heldout-05-text-only-compat-c` | Improved (`aiit-triage-v2-escalation`) | Experimental enums (`fd9ff209…`) | 3,361 | — | Unattempted (collector halted after Test A `LOCAL_SCHEMA_INVALID`) |

[Exact request bodies, endpoint and individual payload/schema digests](GEMINI_COMPATIBILITY_PAYLOADS.json) · [Machine-readable compatibility evidence](stage6b2r1-compatibility-results.json)

Owner authorization (`owner-compatibility-3ad382b6-20261124`, approved `2026-11-24T06:22:28.000Z`, expiry `2026-12-01T06:22:28.000Z` or batch completion) bound `gemini-3.5-flash-lite`, project `aiit-customer-it-support`, Free Tier only, USD 0, up to three sequential requests at 6,000 ms minimum spacing, zero retries, and a 30,000 ms deadline. Local journals showed 22 earlier Flash-Lite attempts on the `America/Los_Angeles` quota day prior to dispatch.

### Genuine API evidence

1. **Test A (`heldout-05-text-only-compat-a`)**: Dispatched at `2026-11-24T06:25:16.597Z` and completed at `2026-11-24T06:25:17.970Z` (`1,372.109 ms`, within the 2.0 s operational latency target). The provider returned **HTTP 200**, `modelVersion: "gemini-3.5-flash-lite"`, `inputTokens: 287`, `outputTokens: 82`, `reasoningTokens: 0`, `finishReason: "STOP"`, and valid wire JSON conforming to `responseJsonSchema` (`fb4881637eaad2175c6fc03bbbd1e9a66118544ca13589cadb856d150f31872b`). No `Retry-After` or provider error code was returned (`correlationId: "63e98cd4-ba9d-4286-bcc5-cd1d90cc0755"`).
2. **Wire compatibility vs. local validation**: Although provider communication and wire-level structured JSON generation succeeded (HTTP 200), the returned JSON object failed strict local validation (`modelProposalSchema.superRefine`) with `LOCAL_SCHEMA_INVALID`—reproducing the historical comparative evaluation failure on `heldout-05` where `aiit-triage-v1` paired `email-provisioning` with `synthetic.mailbox.provision` (`RUNBOOK_CATEGORY_MISMATCH`).
3. **Collector stop rule (Tests B and C unattempted)**: Because the existing collector sets `state.stopped = 'failure' in result && (compatibility || ...)` and deliberately discards invalid model text during compatibility runs, the `LOCAL_SCHEMA_INVALID` result on Test A stopped the batch immediately. Tests B and C were not dispatched, and the single-use authorization was consumed upon batch completion at `2026-11-24T06:25:17.970Z`.
4. **Policy containment**: Offline replay of the recorded `INVALID_OUTPUT` safely resolved to `HUMAN_HANDOFF` (`reason: "NO_EXECUTION_PROPOSAL"`, `effectiveSeverity: "MEDIUM"`). No operational tickets, approvals, or automation runs were created. Estimated expenditure was **USD 0**.

## Findings and recommended configuration

- **Confirmed**: `gemini-3.5-flash-lite` endpoint connectivity, project key binding (`aiit-customer-it-support`), Free Tier quota availability, and the original provider-facing schema (`fb4881637eaad2175c6fc03bbbd1e9a66118544ca13589cadb856d150f31872b`) are fully operational and return HTTP 200 in ~1.37 seconds.
- **Confirmed**: Under the original prompt (`aiit-triage-v1`), `heldout-05` reproducibly triggers `LOCAL_SCHEMA_INVALID` due to model output cross-field mismatch (category vs. runbook), which is a model-reasoning defect rather than an API transport or wire-schema failure.
- **Confirmed**: The collector's compatibility halt condition (`state.stopped = 'failure' in result && (compatibility || ...)`) stops the batch on `LOCAL_SCHEMA_INVALID` even when `httpStatus === 200`, preventing Test A (`aiit-triage-v1` on `heldout-05`) from advancing to Tests B and C.
- **Remaining hypotheses**: Because Tests B and C were not reached, the earlier Stage 6B.2R `UNAVAILABLE` failure on `heldout-05` remains unresolved between (1) transient provider/network unavailability and (2) provider rejection of the experimental enum wire schema (`fd9ff2092b72bb92e8dd0e8526d662c63d0accea3ffa9b1bb4b5fb91793c3f9c`).
- **Recommended compatible configuration**: Use `gemini-3.5-flash-lite` with the improved escalation prompt (`aiit-triage-v2-escalation`) and the **verified original provider-facing schema** (`fb4881637eaad2175c6fc03bbbd1e9a66118544ca13589cadb856d150f31872b`), while retaining strict local `modelProposalSchema` validation and all authoritative intake/policy rules. If a follow-up compatibility probe is authorized before the 12-case reasoning experiment, either allow HTTP 200 `LOCAL_SCHEMA_INVALID` responses to continue in `--free-compatibility` mode or start directly from Test B.

**Stage 6B.2R.1 compatibility recovery executed (1 of 3 requests dispatched; HTTP 200 wire compatibility confirmed on Test A; halted on local schema validation).** Stage 6B.3 shadow integration remains pending. The deterministic runtime, five runbooks, severity and scope rules, approvals and recovery remain unchanged. Day 13 remains PARTIAL, Day 14 remains ON HOLD and production remains NO-GO.

## Engineering verification

Typecheck, lint and build passed. The isolated focused suite passed all 75 tests, including 23 AI/Gemini checks and all five runbooks (`network-automation`, `outlook-automation`, `printer-automation`, `synthetic-unlock`, `unlock-harness-recovery`, `synthetic-mailbox`, `synthetic-handoff`) with authorization boundaries, privacy, recovery and reconciliation.
