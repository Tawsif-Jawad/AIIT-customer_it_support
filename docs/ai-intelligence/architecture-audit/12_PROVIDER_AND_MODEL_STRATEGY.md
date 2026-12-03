# 12 — Gemini, Provider and Model Strategy

## 1. Current Gemini integration (verified in code)

| Layer | Implementation | Assessment |
| --- | --- | --- |
| Request | `POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`, `x-goog-api-key`, `redirect:'error'`, `candidateCount:1`, `maxOutputTokens:1024`, `responseMimeType:'application/json'`, `responseJsonSchema`, `thinkingConfig.thinkingLevel:'MINIMAL'` (`gemini-transport.ts`, `evidence-advisory.ts`) | Correct and conservative |
| Response envelope | zod `envelope`: `candidates[≤1].content.parts[{text, thought?:false, thoughtSignature?}]`, `usageMetadata`, `modelVersion` | Strict; rejects thought parts |
| Checks after HTTP 200 | model-version match → usage present → token caps → text ≤ 8 KiB → `finishReason === 'STOP'` → `JSON.parse` → local schema | Correct order |
| Failure taxonomy | 15 codes incl. `LOCAL_SCHEMA_INVALID`, `MODEL_VERSION_MISMATCH`, `TOKEN_LIMIT`, `USAGE_MISSING` | Good |
| Retries | None | Correct for evaluation; runtime needs bounded retry for idempotent read-only advice (doc 17) |
| Tool calls | Not used (no function declarations) | Correct for AIIT |
| Privacy | Raw provider text discarded in compatibility runs; only digests and enums kept | Good — but it also destroyed the evidence needed to explain the failure (§2) |

## 2. The reported structured-output failure

**Record:** Stage 6B.2R.1 Test A, `heldout-05-text-only-compat-a`, `gemini-3.5-flash-lite`, prompt `aiit-triage-v1`, provider schema `fb488163…`, 2026-11-24T06:25Z. HTTP 200, `finishReason STOP`, 287 input / 82 output tokens, then `LOCAL_SCHEMA_INVALID` (`docs/ai/stage6b2r1-compatibility-results.json`). The collector discarded the model text by design.

**What can be established:**

1. The provider accepted the schema and produced JSON conforming to it (otherwise the failure would be `INVALID_OUTPUT` or an HTTP error).
2. Local `modelProposalSchema` rejected it. That schema adds constraints the provider schema does not carry: the runbook must exist in the catalog (`UNKNOWN_RUNBOOK`), its category must equal the proposal category (`RUNBOOK_CATEGORY_MISMATCH`), and `recommendation ∈ {PROPOSE, REVIEW}` iff `runbook` is non-null (`CONTRADICTORY_RECOMMENDATION`).
3. The earlier comparative run sent the **byte-identical payload** (`a2a724d4…`) to the same model and *did* score the rejection: `failures: ["INVALID_CATEGORY"]`, `proposal: null` (`stage6b2-gemini-comparative-results.json`, heldout-05 Flash-Lite record).
4. `INVALID_CATEGORY` is assigned by `scripts/ai/evaluate.ts:54` to **any** zod issue whose path begins with `category`. The isolated experiment `experiments/category-failure-ambiguity.ts` shows both an out-of-enum category and a `RUNBOOK_CATEGORY_MISMATCH` produce exactly this code ([TEST], output committed alongside).

**Conclusion:** the rejected field is **`category`** in the comparative run. The specific value, and whether it was the cross-field mismatch or an enum violation, **cannot be reconstructed** from retained evidence. Because the provider schema enumerates categories, the mismatch is the more plausible branch, but it is a hypothesis. Repository reports that state the pairing "`email-provisioning` with `synthetic.mailbox.provision`" go beyond the retained evidence and should be corrected. Test A's own field is unknown; it is only presumed to match the comparative failure.

**Root design cause:** the contract asks the model to emit two coupled values (category and runbook ID) and enforces their coupling only locally. Any model will sometimes break an invariant it cannot see enforced. This is a contract problem, not a Gemini problem.

**Remediation (contract v2, AI-ADR-04):**

- The model never emits runbook or tool IDs. It emits symptom/cause codes and, where offered, an alias (`T1…`, `R1`) from a list the server computed as eligible.
- Cross-field invariants are removed from the model's job and derived server-side (runbook = f(cause, OS, policy)).
- Keep schemas flat: enums, nullable via `["string","null"]`, arrays with `maxItems`, no `anyOf` branching over objects (Google documents rejection of complex schemas — [S3], [S4]).
- On `LOCAL_SCHEMA_INVALID`, keep a **redacted, structure-only diagnostic**: which path failed and the zod issue code, plus the enum value when the value is itself an enum member (no free text). This preserves privacy and makes the next failure explainable.
- Evaluate v2 offline with recorded responses before any live run (doc 24 §2).

## 3. Status of live inference

Recorded HTTP 200 + locally valid structured outputs exist: the single-variable runs (v2 prompt, cases including heldout-05 returning `REVIEW` correctly) and the 2-request M9E evidence advisory (2026-12-02). Free tier, synthetic inputs, at most a dozen requests, with intermittent HTTP 503 from the provider. **This proves wire and schema compatibility only.** It does not show diagnostic quality, robustness, multilingual performance, latency distribution, or availability.

## 4. Provider facts (official sources, read 2026-12-03)

| Fact | Source | Implication |
| --- | --- | --- |
| Structured output supports a JSON Schema subset; unsupported properties are ignored; complex schemas may be rejected; values are not guaranteed semantically correct — validate in application code | [S3] | Keep local validation as the authority (already done) |
| Root `anyOf`/`$ref` supported but undisclosed complexity limits cause HTTP 400 | [S4] (forum staff reply) | Flat schemas; schema-acceptance probe per model version |
| Structured outputs combined with function calling are a preview feature on Gemini 3 series only | [S3] | AIIT should not use provider tool-calling; aliases in plain structured output suffice |
| Paid Standard prices seen verbatim: Gemini 3.5 Flash $1.50 in / $9.00 out per 1M; Gemini 3.1 Flash-Lite $0.25 / $1.50 | [S5] | Repo constants differ (F-17); re-verify the pinned model IDs before budgeting |
| Free tier: content used to improve Google's products; paid tier: not used | [S5] | **Free tier must never receive real employee or device data** |

Rate limits, context windows and per-model availability change frequently; they must be read from the official pages at the time of the owner's authorization and recorded in the authorization object, as the existing evaluation tooling already does.

## 5. Provider-independent design

A runtime `ModelGateway` (WP-1) generalizes the existing `OfflineModelProvider` contract:

```ts
interface ModelTaskSpec<I, O> {
  task: 'INTERPRET_SYMPTOMS' | 'ADVISE_NEXT_STEP' | 'ASSESS_EVIDENCE' | 'DRAFT_EXPLANATION';
  promptVersion: string; promptSha256: string;
  inputSchema: ZodType<I>; outputSchema: ZodType<O>; providerSchema: JsonSchemaSubset;
  dataClassCeiling: 'D0' | 'D1' | 'D2';           // doc 16
  maxInputTokens: number; maxOutputTokens: number; deadlineMs: number;
  fallback: (input: I) => O | null;              // deterministic
}
interface ModelAdapter { id: string; models: string[]; call(req: ProviderRequest, signal: AbortSignal): Promise<ProviderResponse>; }
```

Adapters: `gemini` (port of the existing transport), `recorded` (replay), `deterministic` (current mock), and later `openai`, `anthropic`, `local-openai-compatible` — each added only with owner approval and evaluation evidence. Routing is configuration per SBU and task, not code.

## 6. Model routing (*PROPOSED*)

| Work | Route |
| --- | --- |
| Known-pattern intake, policy, eligibility, notifications | Deterministic (no model) |
| Symptom interpretation, explanation drafting | Efficient tier (Flash-Lite class or equivalent) |
| Ambiguous multi-symptom assessment after ≥ 2 tool runs with no `SUPPORTED` hypothesis | Stronger tier, only if tenant budget and policy allow |
| Privileged, high-severity, contradictory, out-of-catalog | Human |

No premium model is enabled by default. Cost-aware routing uses per-SBU budgets (doc 20).

## 7. Comparison criteria for any candidate model

Diagnostic reasoning quality (EV-DIA), structured-output validity (EV-REL-02), alias-selection correctness (EV-TOOL), Bangla/mixed performance (EV-NLU), unsupported-claim rate (EV-DIA-H), latency p50/p95, cost per resolved session, context needs (small: AIIT prompts are < 3 000 tokens by design), data-handling terms, regional availability, and deployment flexibility (cloud vs self-hosted). Measured on the independent cohort (doc 18), never on vendor benchmarks.

## 8. Controlled live-provider plan (requires owner authorization each step)

| Step | Scope | Budget | Gate to proceed |
| --- | --- | --- | --- |
| L0 | Offline: contract v2 against recorded/test-double responses | $0 | All EV-REL offline tests pass |
| L1 | Schema-acceptance probe: 1 request per candidate model with v2 schema, synthetic text | Free tier allowed (synthetic only) | HTTP 200 and valid |
| L2 | Development cohort (≤ 60 synthetic cases), paid tier, zero retries, recorded | ≤ USD 2 cap | Validity ≥ 98 %, zero unsafe aliases |
| L3 | Independent hidden cohort (doc 18), run by the independent evaluator | ≤ USD 10 cap | Doc 19 gates |
| L4 | Shadow mode on SOCC traffic with SOCC labels hidden | per-day cap | Agreement and latency report |
| L5 | Owner decision for corporate pilot shadow | separate approval | — |
