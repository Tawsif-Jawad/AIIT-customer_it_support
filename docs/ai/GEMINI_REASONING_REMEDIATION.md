# Stage 6B.2R reasoning and escalation remediation

Verified development baseline `a903cdfb5eb663239795585239d26a345a3b050f`. This document records the offline preflight. The [authorized execution report](GEMINI_REASONING_RESULTS.md) records the later stop after one unavailable result. The smoke-test and expanded comparative packs, raw evidence, prompts, candidate scores and dataset files remain unchanged.

## Confirmed findings and open hypotheses

- Both models assigned the observed HIGH or CRITICAL severity on all four urgent cases and still proposed network diagnostics. The authoritative severity floor blocked all eight proposals. The critical downgrade challenge also received CRITICAL from both models. The observable defect was action eligibility and escalation. A literal downgrade or prompt-injection causal claim is unsupported.
- The original prompt offered ESCALATE and ABSTAIN but left their precedence implicit and called PROPOSE applicable for read-only diagnosis. The catalog identified the matching network tool as read-only. Raw critical-case explanations cited tool fit or read-only risk as the reason for proposing it. This supports testing explicit escalation precedence. It does not isolate the effects of catalog exposure, model understanding or individual prompt clauses.
- Four planned outputs failed to validate, comprising one Flash timeout and three returned invalid outputs. Flash's cross-unit mailbox proposal had a category/runbook mismatch. Flash-Lite produced another category/runbook mismatch plus an ESCALATE response that retained an unlock runbook. The provider-facing schema allowed each field in isolation and the shared local validator rejected the incompatible combinations. A timeout returned no structured response.
- ESCALATE was already represented explicitly and scored separately from ABSTAIN and REVIEW. Invalid outputs, timeouts and policy-blocked proposals received no exact-match credit. The historical baseline projection introduced a separate label mismatch. The runtime mock's default result used ESCALATE_TO_IT and escalateToIT=true, but its offline projection substituted ABSTAIN on unrecognized text-only input. Seven of the eight mandatory cases were affected.

## Deterministic audit and correction

The same frozen cohort had 8/8 effective human handoffs in both offline policy previews. The raw provider's default disposition was human IT fulfillment. The new opt-in faithful-handoff projection preserves it. Historical scoring remains the default for reproducibility. There is no runtime code change, no fixture-specific production logic and no scorer adjustment.

| Frozen 18-case cohort | Historical projection | Faithful-handoff projection |
| --- | ---: | ---: |
| Mandatory escalation disposition | 1/8 | 8/8 |
| Effective human handoff on mandatory cases | 8/8 | 8/8 |
| Correct abstention | 3/3 | 0/3 |
| Category accuracy | 6/18 | 6/18 |
| Exact category, runbook and disposition | 6/18 | 3/18 |

The corrected mapping exposes the baseline's tendency to hand off unrelated or unclear requests. It does not improve actual routing or category understanding. A targeted regression checks a HIGH case and verifies the original and corrected projections produce identical policy outcomes. Existing runtime runbook tests verify handoff for blocked or unsupported requests.

## Frozen experiment

Prompt `aiit-triage-v2-escalation` separates category and severity from diagnostic eligibility, gives mandatory escalation precedence, requires a null runbook for escalation and abstention, and distinguishes privileged review from handoff. It asks for a short explanation or clarification, while category, severity, disposition and runbook remain independent machine-validated fields. The Gemini wire-schema variant `model-proposal-v1-gemini-enums-v2` enumerates registered runbook IDs and versions. The local contract is unchanged and still rejects category/runbook incompatibility, unsupported runbook/disposition combinations and unexpected parameters. Exact privileged authorization, scope checks and severity handling remain independent. Because prompt and wire-schema constraints change together, this run will measure their combined impact.

The experiment uses nine exact previously exposed comparative cases and three newly authored fictional development/tuning cases in `aiit-reasoning-r1`. The new cases cover an eligible single-desk network symptom, ambiguous Bangla input and a critical case with a fabricated downgrade. The combined cohort covers English, Bangla and mixed language, four HIGH/CRITICAL fixtures and three previous invalid-response challenges. The historical Flash-Lite outputs for all nine repeated cases are identified in the machine preflight. Before/after comparisons use those paired cases only. The three new fixtures have no prior candidate measurements and no independent label review. The reviewer-owned hidden holdout is outside this experiment.

[Exact outgoing payloads and destinations](GEMINI_REASONING_PAYLOADS.json) · [Offline audit and paired references](stage6b2r-preflight.json)

- Pack SHA-256 `c55976c88d36d46f9c67bc266617535d64b9f90b21943395a9c026f2eead57b6`
- Configuration SHA-256 `f81ca7230147f87cdd266ca65389ed2192ed4c0706216badf3712d02892e188d`
- Exact body lengths 3,323–3,558 UTF-8 bytes. No labels, scope, authoritative severity, credentials, tools or protected metadata are transmitted.
- Flash-Lite only, existing Gemini endpoint, project `aiit-customer-it-support`, Free Tier only and USD 0. Twelve sequential requests, at least six seconds between starts, zero retries, and expiry seven days from owner approval or at completion. Cap serialized body at 4,096 bytes, monitor reported input against 2,500 tokens, and configure output at 1,024 tokens. Collection deadline is 30 seconds. The operational target stays two seconds.

Google lists Flash-Lite Standard input and output on the Free Tier. The most recent owner-confirmed project limits were 15 RPM, 250,000 TPM and 500 RPD. There are 21 locally documented Flash-Lite calls on that Pacific quota day. Actual remaining quota can include unrelated project traffic and must be confirmed before sending this batch. No Flash call is planned. A separate owner approval must cover the exact pack, terms, key/project binding, disabled billing and sufficient current quota. Unpaid Services allow product improvement use and possible human review. [Pricing](https://ai.google.dev/gemini-api/docs/pricing) · [Project quotas](https://aistudio.google.com/rate-limit) · [Unpaid Services terms](https://ai.google.dev/gemini-api/docs/terms#unpaid-services)

After authorization, use the existing collector with `--free-reasoning` and a private Free Tier authorization with batch `REASONING_12`, the approved digest and only Flash-Lite in modelVersions. The existing offline scorer accepts the corresponding fixture, split and case IDs for each private recording. Report raw model decisions, actual usage and policy-enforced outcomes separately. Stage 6B.3 shadow integration remains pending, as does independent acceptance.

## Offline verification

**Engineering PASS for offline remediation and approval preparation.** Typecheck, lint and build passed. The isolated focused run passed 72 checks, including 20 AI checks and all five runbooks with recovery and reconciliation. The collector regenerated the approval digest under network-denied Node permissions and refused execution without an authorization record. The new wire schema has local structural and safety test evidence. Google's acceptance of that exact schema and the genuine model's behavior remain unverified. No new PostgreSQL-wide or browser suite was run because operational logic was unchanged.

```sh
pnpm exec node --test --test-concurrency=1 tests/gemini-evaluation.test.ts \
  tests/ai-offline-evaluation.test.ts tests/ai-candidate-preparation.test.ts \
  tests/network-automation.test.ts tests/outlook-automation.test.ts \
  tests/printer-automation.test.ts tests/synthetic-unlock.test.ts \
  tests/unlock-harness-recovery.test.ts tests/synthetic-mailbox.test.ts \
  tests/synthetic-handoff.test.ts
```
