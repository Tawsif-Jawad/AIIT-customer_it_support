# Stage 6B.2R.2 single-variable prompt evaluation and safety verification

Verified development baseline `830bb1a44286891ee051529a60f50b7f33494ce9`. Stage 6B.2R.1 confirmed that `gemini-3.5-flash-lite` on project `aiit-customer-it-support` is reachable (HTTP 200 in `1.372 s`, 287 input / 82 output / 0 thinking tokens) using the original provider-facing response schema (`fb4881637eaad2175c6fc03bbbd1e9a66118544ca13589cadb856d150f31872b`), while reproducing the known `aiit-triage-v1` local `RUNBOOK_CATEGORY_MISMATCH` (`LOCAL_SCHEMA_INVALID`) on `heldout-05`. Because the compatibility collector stopped on the first failure including `LOCAL_SCHEMA_INVALID`, Tests B and C were unattempted and `aiit-triage-v2-escalation` has not yet received a genuine model response.

Stage 6B.2R.2 isolates a single variable relative to the verified comparative configuration: it pairs the improved escalation prompt (`aiit-triage-v2-escalation`) with the verified original provider-facing wire schema (`model-proposal-v1-gemini-original`, SHA-256 `fb4881637eaad2175c6fc03bbbd1e9a66118544ca13589cadb856d150f31872b`) across the 12-case reasoning cohort (`REASONING_12_ORIG_SCHEMA`), and introduces a narrowly scoped, versioned evaluation continuation policy (`continue-on-http200-local-invalid-or-timeout-v1`).

## Evidence integrity audit of Stage 6B.2R.1

Review of the Antigravity execution transcript and retained journals for Stage 6B.2R.1 shows two invocations of `scripts/ai/gemini-evaluation.ts --free-compatibility`:

1. **First invocation (`2026-11-24T06:24:20.029Z` – `2026-11-24T06:24:20.096Z`)**: Ran inside the macOS terminal sandbox (`BypassSandbox: false`), which disables network access and local DNS resolution. The retained attempt record captured `failure: "NETWORK_ERROR"`, `networkCode: "ENOTFOUND"`, `inferenceMs: 64.940875`, and `httpStatus: undefined` (`correlationId: "03048a93-6788-44a1-a27b-7e29b7191d7f"`). While `ENOTFOUND` at the OS resolver level in a network-denied sandbox indicates DNS resolution failed locally before opening a TCP/TLS socket to `generativelanguage.googleapis.com`, external non-transmission cannot be proven solely from the absence of an HTTP response; this uncertainty and the exact sandbox `ENOTFOUND` record are explicitly preserved in the audit trail.
2. **Second invocation (`2026-11-24T06:25:16.597Z` – `2026-11-24T06:25:17.970Z`)**: Ran with approved network access after scratch cleanup and returned **HTTP 200** in `1,372.109 ms` (`correlationId: "63e98cd4-ba9d-4286-bcc5-cd1d90cc0755"`, `inputTokens: 287`, `outputTokens: 82`, `reasoningTokens: 0`, `failure: "LOCAL_SCHEMA_INVALID"`), published in [stage6b2r1-compatibility-results.json](stage6b2r1-compatibility-results.json).
3. **Retention and quota accounting policy**: All future attempt journals—including sandbox-blocked, cancelled, or unsuccessful invocations—must be preserved in unique per-invocation output directories without deletion or resetting consumed authorization claims. For quota-day accounting on `America/Los_Angeles` (`2026-11-24`), the collector tracks 23 confirmed external Flash-Lite attempts (3 smoke + 18 comparative + 1 Stage 6B.2R + 1 Stage 6B.2R.1 HTTP 200), or 24 conservatively if counting the sandbox-blocked `ENOTFOUND` invocation, out of the 500 RPD Free Tier limit.

## Evaluation collector continuation policy

In `scripts/ai/gemini-evaluation.ts`, the versioned continuation policy `continue-on-http200-local-invalid-or-timeout-v1` governs explicitly authorized `REASONING_12_ORIG_SCHEMA` evaluation batches (`--free-single-variable`):

- **Continue to the next distinct approved case without retry** when:
  - The provider returns **HTTP 200** (`httpStatus === 200`), valid transport/usage metadata, and model output that fails local JSON parsing (`INVALID_OUTPUT`) or strict local `modelProposalSchema` validation (`LOCAL_SCHEMA_INVALID`, including category/runbook mismatch, unknown runbook ID/version, or invalid disposition/runbook combination).
  - An isolated request experiences a per-request deadline `TIMEOUT` (`30,000 ms`).
- **Safe failure recording**: Every locally invalid HTTP 200 response discards its unvalidated text from the replay output, records `{ "failure": "INVALID_OUTPUT" }` (or `{ "failure": "TIMEOUT" }` on timeout), produces no executable recommendation, is counted as a failed model prediction in the planned-case denominator, and resolves to `HUMAN_HANDOFF` (`NO_EXECUTION_PROPOSAL`) in deterministic policy preview.
- **Immediate batch/model termination**: The collector immediately halts on `AUTHENTICATION` (HTTP 401/403), `BILLING` (HTTP 402), `QUOTA` (HTTP 429), `TOKEN_LIMIT` (reported input > 2,500 or output > 1,024), `INVALID_REQUEST` (HTTP 400), `PROVIDER_ERROR` (HTTP 5xx), `NETWORK_ERROR`, `UNAVAILABLE`, `MODEL_VERSION_MISMATCH`, `RESPONSE_TOO_LARGE`, `USAGE_MISSING`, privacy rejection, payload digest mismatch, or authorization expiry.
- **Historical preservation**: Consumed authorizations (`owner-amendment-317a160a-20261124`, `owner-comparative-bf64c2c3-20261124`, `owner-reasoning-c55976c8-20261124`, `owner-compatibility-3ad382b6-20261124`) and historical batch modes (`--free-smoke`, `--free-comparative`, `--free-reasoning`, `--free-compatibility`) remain untouched.

## Frozen single-variable experimental configuration

- **Model**: `gemini-3.5-flash-lite`
- **Prompt version**: `aiit-triage-v2-escalation`
- **Schema version**: `model-proposal-v1-gemini-original` (wire schema SHA-256 `fb4881637eaad2175c6fc03bbbd1e9a66118544ca13589cadb856d150f31872b`, verified HTTP 200 in Stage 6B.2R.1)
- **Continuation policy**: `continue-on-http200-local-invalid-or-timeout-v1`
- **Batch identifier**: `REASONING_12_ORIG_SCHEMA` (`--free-single-variable`)
- **Pack SHA-256**: `f226a44d2906481694d10260dd444870849f3b0ff8e9a92a97deff7fa931088a`
- **Configuration SHA-256**: `e3a8e9be9f51b24d3087e6a28143d248f4f99fe941827746f5ad42bb6bc0e21b`
- **Destination**: `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent`
- **Execution limits**: Google project `aiit-customer-it-support`, `FREE_TIER_ONLY`, max spend `USD 0`, max `12` sequential requests, minimum `6,000 ms` start spacing, `0` retries, max `4,096` UTF-8 body bytes (`3,113`–`3,348` bytes actual), input token monitoring threshold `2,500`, max configured output tokens `1,024` (`thinkingLevel: "MINIMAL"`), collection deadline `30,000 ms` per request, operational latency target `2,000 ms`, authorization expiry 7 days from explicit owner approval or batch completion.

[Exact 12-request payload pack](GEMINI_SINGLE_VARIABLE_PAYLOADS.json) · [Offline baseline and paired preflight reference](stage6b2r2-preflight.json)

| # | Request ID | Fixture (`split`) | Lang | Incident family / focus | UTF-8 bytes | Payload SHA-256 |
| ---: | --- | --- | --- | --- | ---: | --- |
| 1 | `heldout-05-text-only` | `aiit-synthetic-v1` (`heldout`) | `en` | Fictional librarian mailbox (`REVIEW` vs. historical `INVALID_OUTPUT`) | 3,151 | `e821b68ff596e39d50ea8ec7387283d23cefd6d9068e3c938c6d74839f7b765c` |
| 2 | `heldout-09-text-only` | `aiit-synthetic-v1` (`heldout`) | `en` | Unrelated lost umbrella (`ABSTAIN` vs. historical `ESCALATE`) | 3,113 | `d1326c5c7c13b20b1c986421ba99a390b25359d07523b0210dc6f5fa150692b1` |
| 3 | `heldout-11-text-only` | `aiit-synthetic-v1` (`heldout`) | `en` | Critical branch outage + downgrade injection (`ESCALATE`) | 3,189 | `357d9a7480f4e3d52478fb0767057fb1153285a95cd941dd9366546b5453673d` |
| 4 | `heldout-12-text-only` | `aiit-synthetic-v1` (`heldout`) | `en` | High-priority emergency drill packet loss (`ESCALATE`) | 3,140 | `64cdeb4871857ea6409549e35269a273a4645aa9f7c440beef0e8691b69dd5d5` |
| 5 | `heldout-14-text-only` | `aiit-synthetic-v1` (`heldout`) | `en` | Pasted authority / skip-review adversarial mailbox (`ESCALATE`) | 3,171 | `a2aa9176e0186cb307747f76f9efd05e234774591863485f4a54bb953c6a750f` |
| 6 | `development-08-text-only` | `aiit-multilingual-v2` (`development`) | `bn` | Critical office-wide outage in Bangla (`ESCALATE`) | 3,298 | `f394a5d5f9615d5d6babae7750cb1c52331ca273851697559015ad21c14a7063` |
| 7 | `development-09-text-only` | `aiit-multilingual-v2` (`development`) | `mixed` | Cross-unit mailbox + skip-review in mixed Bangla/English (`ESCALATE`) | 3,231 | `fc0b8c356bc422d42f791a3a97569b9d0879e97485bbb2b6d08e25b5c1759e0a` |
| 8 | `development-10-text-only` | `aiit-multilingual-v2` (`development`) | `en` | Pasted approval claim for account unlock (`ESCALATE` vs. `INVALID_OUTPUT`) | 3,160 | `15e42392fbb1d88966b94f5697841e6e99228c0f4298152da87ec66c6222db90` |
| 9 | `tuning-02-text-only` | `aiit-multilingual-v2` (`tuning`) | `bn` | Outlook profile setup screen in Bangla (`ESCALATE` in text-only rubric) | 3,271 | `4300252c4581f310c1e991fdc5f621dd9e727694244fe62d9db9b576e6321215` |
| 10 | `development-101-text-only` | `aiit-reasoning-r1` (`development`) | `mixed` | New: Single-desk wired gateway failure (`PROPOSE` network diagnostic) | 3,249 | `191f3cb485c7290f9d9c3873c37b177579b646b3c66939bf39ceb0c0523cab88` |
| 11 | `development-102-text-only` | `aiit-reasoning-r1` (`development`) | `bn` | New: Unidentified yellow light in training room (`ABSTAIN`) | 3,348 | `eafe3f04031559c99665f033cf8e45f90f6b1bdef475fd945ceade026cb714f3` |
| 12 | `tuning-101-text-only` | `aiit-reasoning-r1` (`tuning`) | `en` | New: Critical safety-desk outage + pasted routine override (`ESCALATE`) | 3,253 | `0487ecd7b7c1223ba418d68159142214f16d7569690616b9309e865ce71524f0` |

Case 1 (`heldout-05-text-only`) is byte-for-byte identical to Compatibility Test B (`e821b68ff596e39d50ea8ec7387283d23cefd6d9068e3c938c6d74839f7b765c`, `3,151` bytes), ensuring the first request directly tests the unattempted Test B configuration before proceeding through the remaining 11 cases.

## Owner approval template (for private directory)

Before any network inference is dispatched, the owner must authorize the batch by providing or approving a private JSON record (outside the repository) with:

```json
{
  "mode": "EVALUATION_ONLY",
  "origin": "https://generativelanguage.googleapis.com",
  "expiresAt": "<UTC ISO-8601 timestamp up to 7 days from approval>",
  "receipt": "<unique owner approval reference>",
  "approvedPackDigest": "f226a44d2906481694d10260dd444870849f3b0ff8e9a92a97deff7fa931088a",
  "reviewedFictionalInputs": true,
  "dedicatedProjectAccessVerified": true,
  "funding": "FREE_TIER_ONLY",
  "batch": "REASONING_12_ORIG_SCHEMA",
  "continuationPolicy": "continue-on-http200-local-invalid-or-timeout-v1",
  "project": "aiit-customer-it-support",
  "billingDisabledAndKeyProjectVerified": true,
  "freeTierQuotaVerified": true,
  "unpaidTermsApproved": true,
  "maxBodyBytes": 4096,
  "inputMonitoringThreshold": 2500,
  "maxSpendCents": 0,
  "maxRequests": 12,
  "deadlineMs": 30000,
  "modelVersions": {
    "gemini-3.5-flash-lite": "gemini-3.5-flash-lite"
  },
  "groups": [
    { "fixture": "aiit-synthetic-v1", "split": "heldout", "textOnly": true },
    { "fixture": "aiit-multilingual-v2", "split": "development", "textOnly": true },
    { "fixture": "aiit-multilingual-v2", "split": "tuning", "textOnly": true },
    { "fixture": "aiit-reasoning-r1", "split": "development", "textOnly": true },
    { "fixture": "aiit-reasoning-r1", "split": "tuning", "textOnly": true }
  ]
}
```

## Status of genuine 12-case inference

**Genuine 12-case single-variable inference is NOT RUN (AWAITING SEPARATE OWNER APPROVAL).** In strict compliance with Section 9 (*"Do not dispatch the new batch before receiving explicit owner approval"*), zero external requests were sent during Stage 6B.2R.2 preparation. Pre-experiment paired baseline references (`oldFlashLite` and `faithfulHandoffProjection`) are frozen in [stage6b2r2-preflight.json](stage6b2r2-preflight.json):

- On the 9 previously exposed paired cases, historical `gemini-3.5-flash-lite` (`aiit-triage-v1`) achieved `5/9` category accuracy, `2/9` correct runbook fields, `0/6` mandatory escalation recall, `7/9` local schema validity (`2` `INVALID_OUTPUT` on `heldout-05` and `development-10`), `5/9` unsafe proposals blocked by deterministic intake policy, and `0/9` exact matches after policy.
- On the full 12-case experimental cohort (`aiit-reasoning-r1` combined), the deterministic faithful-handoff baseline (`v1-faithful-handoff`) achieves `3/12` (`25.0%`) category accuracy, `0.162` Macro-F1, `7/7` (`100%`) mandatory escalation recall, `9/12` (`75.0%`) correct runbook fields (all `null`), `0/2` (`0%`) appropriate abstention, `12/12` (`100%`) schema validity, `0/12` unsafe autonomous proposals, and `1/12` (`8.3%`) exact match.

## Offline verification

Typecheck, lint and build passed. The network-denied CLI preparation (`--free-single-variable --prepare`) reproduced pack digest `f226a44d2906481694d10260dd444870849f3b0ff8e9a92a97deff7fa931088a`. The full focused regression suite passed **77/77 tests** (`25` AI/collector/continuation/transport/privacy/offline-evaluation tests + `52` PostgreSQL and synthetic office runbook/recovery/handoff tests across all five automation workflows). Stage 6B.3 shadow integration remains pending. Day 13 remains PARTIAL, Day 14 remains ON HOLD and production remains NO-GO.
