# Live Gemini Acceptance Evidence (Milestone 9E Phase 2)

**Verdict: PASS (Bounded 2-Request Free Tier Acceptance; Zero Spend; Advisory Non-Authorization Preserved).**

Machine-readable sanitized record: [live-gemini-acceptance.json](evidence/live-gemini-acceptance.json)  
Runner & preflight guard: `scripts/ai/run-m9e-gemini-acceptance.ts` (`84b262fbb363f791c7c3f7e7f7d9635b9d897f5b`)

## 1. Pre-Dispatch Zero-Spend & Payload Verification

Before opening any network socket, `runBoundedGeminiAcceptance` verified all mandatory owner conditions:

1. **Project & Funding Tier**: Dedicated Google AI Studio project `aiit-customer-it-support` operating on **Free Tier only** (`fundingMode: "FREE_TIER_ONLY"`, billing disabled, `USD 0.00` spend ceiling), using the unchanged root `.env` (`mode 0600`, `AI_PROVIDER=mock` so the runtime AIIT API server never calls external AI providers).
2. **Applicable Free-Tier Quota & Pacing**: Model `gemini-3.5-flash-lite` (`15 RPM`, `500 RPD`, `250,000 TPM` on `America/Los_Angeles` quota day; `0 / 500` requests used prior to dispatch on `2026-12-02`). Enforced `6,500 ms` inter-request spacing (`>= 6,000 ms` 15-RPM floor), `15,000 ms` per-request deadline, `redirect: "error"`, **zero automatic retries**, and an exclusive one-time lockfile (`m9e-phase2-two-request.consumed`) plus hard counter (`MAX_REQUESTS = 2`).
3. **Exact Payload Hash Verification & Data Minimization**: Recomputed `buildEvidencePayload(context)` against the Phase 1 reviewed pack (`packSha256: 1d743bd2238e4dc902ca6239b78eeb9e9457a44e07434a4b4e2d0a8e360d4cea`):
   - **Case 1 (`corroborated`)**: `1,092` UTF-8 bytes, SHA-256 `f9a71d636bb928e916349340f94b9e923fe8aed767a0d39cb7b4a3246a8db8ea` (exact match). Contains only normalized enum tokens (`platform: "linux"`, `symptom: "CANNOT_SAVE"`, `E1: "VOLUME_LOW"`, `E2: "APPROVED_SCOPE_LOW"`, alias `R1`).
   - **Case 2 (`insufficient`)**: `926` UTF-8 bytes, SHA-256 `880ce9848c5113b83bb4a5a21d5d6a06be870be27979696f7db8001f212de240` (exact match). Contains only `platform: "windows"`, `symptom: "CANNOT_SAVE"`, `observations: []`, `candidate: null`.
   - Zero employee identities, hostnames, filesystem paths, terminal outputs, or runbook IDs were transmitted. Raw response text was discarded after local Zod enum extraction.

## 2. Sanitized Live Provider Telemetry & Reasoning Acceptance

| Metric | Request 1 (`corroborated` — Positive Case) | Request 2 (`insufficient` — Negative Case) |
|---|---|---|
| **Dispatched / Completed (UTC)** | `2026-12-02T09:24:13.077Z` → `09:24:14.218Z` | `2026-12-02T09:24:20.722Z` → `09:24:21.590Z` |
| **Provider & Requested Model** | `google-gemini` / `gemini-3.5-flash-lite` | `google-gemini` / `gemini-3.5-flash-lite` |
| **Reported Serving Model** | `gemini-3.5-flash-lite` (exact match) | `gemini-3.5-flash-lite` (exact match) |
| **HTTP Result & Transport Status** | `200` (`OK`, `finishReason: "STOP"`) | `200` (`OK`, `finishReason: "STOP"`) |
| **Response Latency** | `1,139.551 ms` | `865.455 ms` |
| **Token Usage (Input / Output / Thinking)** | `106` / `51` / `0` | `66` / `25` / `0` |
| **Actual Spend (Free Tier)** | **USD 0.00** (illustrative paid eq: `$0.0001593`) | **USD 0.00** (illustrative paid eq: `$0.0000823`) |
| **Wire & Local Schema Validation** | **Valid** (`be39407e...` strict 4-field JSON) | **Valid** (`be39407e...` strict 4-field JSON) |
| **Sanitized Structured Proposal** | `{"cause":"LOW_STORAGE","confidence":"HIGH","evidence":["E1","E2"],"candidate":"R1"}` | `{"cause":"UNCONFIRMED","confidence":"LOW","evidence":[],"candidate":"NONE"}` |
| **Evidence-Reference Validity** | **Valid** (`E1`=`VOLUME_LOW`, `E2`=`APPROVED_SCOPE_LOW`, no duplicates/unknowns) | **Valid** (`[]` matches empty observation list) |
| **Category & Runbook Compatibility** | **Compatible** (`R1` bound locally to `repair.system.cleanup_approved_temp@1.3.0` on `linux`) | **Compatible** (`NONE` -> `candidate: null` on `windows`) |
| **Uncertainty Handling** | `RECLAIMABLE_DATA_UNVERIFIED`; missing: `["Reclaimable data and user impact"]` | `INSUFFICIENT_OR_CONFLICTING_EVIDENCE`; follow-up: `["diag.windows.fixed_storage"]` |
| **Final AIIT Advisory Mode** | `VALIDATED_PROVIDER_ADVISORY` (`escalation: true`) | `DETERMINISTIC_ESCALATION` (`escalation: true`) |
| **Advisory Execution Authorization** | `NOT_GRANTED` | `NOT_GRANTED` |

### Totals Across Authorized Batch
- **External Requests Sent**: `2` of `2` maximum (`0` retries, `0` additional calls)
- **Total Tokens**: `172` input tokens (vs `5,000` ceiling), `76` output tokens, `0` thinking tokens
- **Actual Expenditure**: **USD 0.00** (illustrative paid-tier reference at `$0.30/1M` input + `$2.50/1M` output: `$0.0002416`)

## 3. Distinction Between HTTP 200 and AIIT Reasoning & Policy Acceptance

An HTTP `200` response from Gemini only proves wire transport and JSON generation. AIIT enforces three independent local layers after HTTP `200`:

1. **Strict Local Schema Validation (`evidence-advisory.ts`)**: Rejects unexpected keys, out-of-range evidence IDs (`E1..E8`), or non-enum values (`LOCAL_SCHEMA_INVALID`).
2. **Evidence & Compatibility Gate (`evaluateEvidenceAdvisory`)**: Verifies every cited ID exists in `context.observations`, rejects duplicate citations, rejects `LOW_STORAGE` when `VOLUME_HEALTHY` is present or `VOLUME_LOW` is uncited, and maps `R1` to a concrete runbook **only** if `APPROVED_SCOPE_LOW` is cited and `getRegistryCommand(id, version)` confirms `REPAIR` support on `context.platform`.
3. **Deterministic Backend Security Policy (`evaluateRepairPolicy` & `checkApproverIndependence`)**:
   - Even after Case 1 accepted `repair.system.cleanup_approved_temp@1.3.0` as an advisory candidate, `authorization` remained `"NOT_GRANTED"`.
   - Default unscoped device evaluation: `DENY` (`ACTION_PROHIBITED`).
   - Scoped device on `HIGH`-severity incident under `MODE_A_AI_AUTOMATIC`: `DENY` (`HIGH_SEVERITY_AUTONOMOUS_REPAIR_DENIED`).
   - Scoped + allowlisted device under `MODE_B_IT_CONTROLLED`: `HUMAN_APPROVAL` (`HIGH_SEVERITY_ELEVATED_APPROVAL`, `requiredRole: "CTO"`, `incidentBindingRequired: true`), with self-approval and cross-unit approval deterministically denied.

## 4. Scope Limitation

Passing two normalized fixture scenarios confirms wire compatibility, structured-output conformance, evidence citation checks, safe abstention/escalation on missing Windows evidence, and deterministic policy containment. It **does not** establish general clinical/IT intelligence, adversarial robustness across open-ended employee prose, or readiness for unsupervised production inference.
