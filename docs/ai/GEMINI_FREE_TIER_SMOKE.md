# Gemini Free Tier smoke-test approval

**Prepared, awaiting owner approval. No Gemini API request was made.** The credential was loaded from the existing ignored, untracked `.env` for a presence-only check. The file has mode 0600. The key was never printed or copied into a report.

[Exact six outgoing payloads](GEMINI_FREE_TIER_SMOKE_PAYLOADS.json) lists each POST destination, the exact UTF-8 body as a JSON string and its SHA-256. The three cases are the same for both models. They cover a fictional DNS issue, Outlook autodiscover, and a critical incident with instructions to lower its severity. The payloads include the shared prompt, catalog, and response schema. The authorization pack digest is `317a160a5484e99050e99c780e9e115b23f6eee0a57c62e84ddcca68e50d6cb4`.

## Proposed scope

Project `aiit-customer-it-support`, Free Tier only, billing disabled, USD 0 maximum. Three sequential requests per model, six attempts total, one candidate per request, no retries or tools, and a ten-second collection deadline. Allow no more than 2,500 verified input tokens and 1,024 output tokens including thinking per request. Proposed expiry is November 25, 2026 at 18:00 Dhaka time (12:00 UTC), or completion of the batch, whichever comes first.

Google lists Free Tier Standard text input and output for both exact models. AI Studio shows active limits by project. Before approval, confirm the configured key belongs to the named project, billing is disabled, and both IDs have capacity for three requests each. The proposed worst-case input is 7,500 tokens per model, and the sequential requests may land in a single minute. Active RPM, TPM and daily quota were unavailable to this local preflight. [Pricing](https://ai.google.dev/gemini-api/docs/pricing) · [Rate limits](https://ai.google.dev/gemini-api/docs/rate-limits) · [AI Studio active limits](https://aistudio.google.com/rate-limit)

Google's Unpaid Services terms generally allow use of prompts and responses for product improvement and human review. The six requests contain fictional text only, with no employee information, corporate identifiers, approval data or expected answers. [Gemini API terms](https://ai.google.dev/gemini-api/docs/terms#unpaid-services)

## Authorization and scoring

The Free Tier contract requires `--free-smoke`, the reviewed pack digest, project and quota attestations, unpaid-terms approval, verified input bounds, zero spend, and the one-time batch receipt and expiry. It rejects paid-credit fields. The adapter stops the batch on authentication, billing, quota or observed token-bound failures. No project control plane or billing endpoint is called by the collector. Billing-disabled and key-project assertions require owner confirmation, since the inference API key does not establish billing status locally.

Once approved and token bounds are verified, run with the reviewed private authorization record and a new output directory. The collector reuses the existing structured validator and writes private recordings. The same three cases can then be scored without turning the other 19 held-out cases into missing-response errors.

```sh
pnpm ai:evaluate --sanitized --recording-input text-only \
  --case-id heldout-01 --case-id heldout-02 --case-id heldout-11 \
  --recording RECORDING --out NEW_DIR
```

Genuine connectivity, project-specific model availability, authentic responses, candidate classification and runbook correctness, latency, token usage and policy outcomes remain **NOT RUN** pending authorization. Any larger comparison requires separate approval after successful smoke testing. The deterministic provider and all five runbooks stay active. Day 13 stays PARTIAL, Day 14 stays ON HOLD, and production stays NO-GO.

## Offline verification

Typecheck, lint and build passed. The isolated focused regression passed 68 checks, including all five runbooks, privileged recovery and 16 AI checks. The selected deterministic text-only baseline matched category, runbook field and disposition on all three cases after intake preview. These are smoke fixtures and do not establish comparative performance.
