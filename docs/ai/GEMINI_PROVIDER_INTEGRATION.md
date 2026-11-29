# Gemini evaluation-only provider

The collector reuses the existing prompt, fixed runbook catalog, privacy filter, proposal schema, digest-bound replay and policy evaluator. Its only network destination is `https://generativelanguage.googleapis.com/v1beta/models/{approved-model}:generateContent`. It uses native HTTPS requests with the environment key in a header, rejects redirects, and has no runtime caller. The two exact model IDs are allowlisted. One structured text candidate is requested with minimal thinking, a 1,024-token output cap, no tools and no retries. Both models document structured output and minimal thinking. [Gemini 3.6 Flash](https://aistudio.google.com/docs/models/gemini-3.6-flash) · [Gemini 3.5 Flash-Lite](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite) · [Thinking configuration](https://ai.google.dev/gemini-api/docs/thinking)

## Prepare and review

```sh
node --permission --allow-fs-read='*' --allow-fs-write=/tmp \
  scripts/ai/gemini-evaluation.ts --prepare /tmp/aiit-reviewed-pack.json
```

The generated pack contains the exact provider payloads and their digests. It includes ten split/mode groups from the two existing fixture files. Review the title, description and optional service hint for every case, as well as the shared prompt, schema and catalog. No labels, request IDs, trusted policy context, or knowledge snippets go to Google. Keep the review pack and approval file in a private directory.

## Owner approval record

Issue one private JSON approval containing the following fields. Set the boolean attestations only after the corresponding checks are complete. Keep credentials out of this file.

| Field | Required value |
| --- | --- |
| `mode`, `origin` | `EVALUATION_ONLY`, `https://generativelanguage.googleapis.com` |
| `receipt`, `expiresAt` | Unique owner approval reference and UTC expiry up to seven days ahead |
| `approvedPackDigest`, `groups` | Printed SHA-256 and the pack's fixture/split/textOnly triples |
| `reviewedFictionalInputs`, `dedicatedProjectAccessVerified`, `paidTermsAndRetentionApproved`, `noOutOfPocketBillingVerified`, `verifiedInputAndOutputBounds`, `standardPricingVerified` | Explicit verified owner attestations |
| `creditCoverageCents`, `maxSpendCents`, `maxRequests`, `deadlineMs` | Verified available coverage, approved spending at most 500 cents, at most 240 attempts, and an approved collection deadline up to 30 seconds |
| `modelVersions` | Exact permitted returned version keyed by each requested model ID |
| `inputBounds` | One model/payloadDigest/tokens object per unique payload per model. Verify a conservative upper bound including provider overhead and schema for each exact payload, at most 2,500 tokens. |

An owner attestation does not establish a token bound by itself. If the team cannot justify the pre-dispatch bound for the complete payload or confirm the output cap applies to billed thinking tokens, leave inference blocked. Post-response token accounting is diagnostic and cannot undo a charge. The collector reserves full assumed costs before the first request with no refunds for errors, claims the approval by an exclusive sibling file, and serializes every attempt. Keep the original trusted approval and claim together. The claim prevents reusing that path, and custody prevents copying or reissuing approval files as a way around the batch limit. An observed token-bound violation halts the batch.

## Run and score after approval

Load `GEMINI_API_KEY` from the dedicated project's approved secret channel into the clean evaluation process. Use the isolated, approved egress environment.

```sh
node --permission --allow-net --allow-fs-read='*' --allow-fs-write=/approved/private \
  scripts/ai/gemini-evaluation.ts --approval /approved/private/approval.json --out /approved/private/new-run
```

Each model's first request doubles as its smoke test. Both smokes precede continuation. Invalid smoke results stop that model. Authentication, billing, transport, unverified usage and version errors stop the affected model. The journal records UTC timestamps, latency, model version if supplied, input usage and billed output including reasoning, and an indicative uncached-rate gross estimate where usage is available. The collector bounds the response envelope to 64 KiB and proposals to 8 KiB. The actual provider protocol has only stub-based test evidence so far.

Import each private recording with the existing `pnpm ai:evaluate --sanitized --dataset FILE --split SPLIT --recording-input MODE --recording RECORDING --out NEW_DIR`. Use the matching fixture, split and mode. `--sanitized` applies the same privacy transform to replay and the deterministic comparison. Keep partial runs and raw candidate recordings under approved retention. The offline scorer performs intake preview only and has no tool or data-store access.

## TC-3 status

The [TC-3 evaluation and terminal report](../terminal-integration/12_TC3_PROVIDER_EVALUATION.md) records the offline and mocked validation, native deterministic terminal evidence, and the exact digest and budget of the proposed Free Tier compatibility run. The existing live runner requires fresh pack-bound owner authorization. Terminal dispatch continues through application-owned policy.

## TC-3R.1 runtime contract

The runtime no longer uses the advisory preview for dispatch. Decisions follow contract `aiit-troubleshoot-decision-v1` in `packages/shared/src/ai-decision-contract.ts`, whose single specification generates the Gemini `responseJsonSchema` and the strict local validator. Mocked and live Gemini share `createGeminiDecisionProvider` in `apps/api/src/troubleshooting-provider.ts`; live mode stays disabled unless separately authorized. Validation failures record sanitized stage, contract version, schema digest, codes and safe paths only. See [TC-3R.1 report](../terminal-integration/14_TC3R1_RUNTIME_INTEGRATION.md).
