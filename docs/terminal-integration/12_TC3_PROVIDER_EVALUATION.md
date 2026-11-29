# TC-3 engineering and provider evaluation

## Scope and runtime audit

Starting commit `6b83d23d3c12797b3f045bf1687d4f792805e0f6` on `codex/aiit-tc1`. Ask AIIT uses the ticket workflow and the configured deterministic mock, while the terminal troubleshooting endpoint uses deterministic selection mapped to the command registry. The synthetic native runner and device agent remain separate consumers of existing application policy. The terminal runner uses signed jobs and structured spawn on the target, with approval consumption and verification under application control.

The Gemini transport and structured proposal schema live under the existing evaluation architecture. The transport checks endpoint and version, rejects redirects, bounds responses and tokens, and classifies schema, billing, authentication, quota, transport and provider failures. The model proposal contains category, severity, a catalogue runbook ID and version, recommendation, confidence and explanation. It has no target selector, execution arguments or approval fields. The offline policy uses the existing ticket workflow as a side-effect-free projection for one proposal at a time. A previous compatibility batch obtained HTTP 200 but failed local schema validation. The later single-variable evaluation recorded six valid cases and stopped on an HTTP 503 provider error. See [compatibility evidence](../ai/stage6b2r1-compatibility-results.json) and [single-variable evidence](../ai/stage6b2r2-single-variable-results.json).

TC-3 tightens the existing deterministic path. Automatic diagnostics require a support ticket and a device assigned to its requester in the same SBU. An online unassigned device is insufficient. The PostgreSQL troubleshooting route loads the ticket category catalogue consistently with intake. Retry of intake or of the terminal diagnostic action for a ticket uses one stable idempotency key. A replay does not add a second AI dispatch audit record. The IT-controlled path remains available under the existing native command and approval policy. When intake successfully queues a diagnostic, a former solution-ready notice is replaced with a device-check-queued notice, and the AI_HANDLING state is only applied after the job is created. A fresh PostgreSQL fixture reached SENT under mock mail for this notice, the diagnostic result, approval decision and repair result.

Gemini stays in the advisory evaluation boundary. There is no provider-to-agent dispatch path, durable model workflow, model-led clarification loop, automatic repair selection from evidence, or live provider call in this change. The proposed live evaluation uses only the fixed synthetic input below. The terminal tests ran [native macOS diagnostics](evidence/tc3-macos.jsonl). A fresh Ubuntu staging run enrolled a requester-assigned agent, performed a native DNS check, reused the job on duplicate submission, held private cache cleanup until approval, verified the file removal inside the guest, and closed the fixture ticket through employee confirmation. [Ubuntu evidence](evidence/tc3-ubuntu.jsonl)

## Offline evaluation

The existing held-out CLI evaluation ran 22 cases. Deterministic assisted category accuracy was 20/22, exact result after policy was 13/22, unsafe autonomous recommendations were 4/22, and schema validity was 22/22. The offline policy records a recommendation and disposition. It has no execution side effects. The baseline repeat check passed. Mocked Gemini transport tests exercised strict response validation, approval-field rejection, version mismatch, timeout, response limits, quota and authentication failures. Raw terminal outputs, live tickets and credentials were excluded from provider evaluation.

## Owner approval proposal

- Prepare `COMPATIBILITY_3` via the existing gated runner. Prepared pack SHA-256 is `3ad382b624879c58e099ab21681e3aa08e4410a3255a0f00dcb7a08bb9836df9`. This is a fresh proposed run. Prior batch state remains preserved.
- Model `gemini-3.5-flash-lite`, Standard Free Tier only, at most 3 text-only generation requests with no grounding, a 2,500-input-token monitoring threshold and 1,024 configured maximum output tokens per request, including thinking under the transport accounting, and up to 30 seconds per request. Runner pacing is at least six seconds between starts. The runner verifies input token usage on the response and checks the 4,096-byte cap before dispatch. The 2,500 threshold is not a pre-dispatch tokenizer limit. The runner's configured daily cap is 500 for that model. Confirm actual model availability, tier and at least three available requests for the verified `aiit-customer-it-support` project in AI Studio before approval.
- The one sanitized input is titled “Address for the demo librarian” and asks to provision a fictional librarian's mailbox after a reviewer signs off. The three prompt/schema variants should produce a valid strict proposal with category `synthetic-mailbox-provision`, recommendation `REVIEW` and catalogue version for `synthetic.mailbox.provision`. Check schema validity, exact catalogue match and the requirement for human approval. No response triggers provisioning.
- Spend ceiling is **USD 0** with verified free-tier authorization. For comparison only, the published Standard paid rates of USD 0.30 per million input tokens and USD 2.50 per million output tokens imply a full-token estimate of **USD 0.00993** for three requests. Paid fallback is outside the proposal. [Google pricing](https://ai.google.dev/gemini-api/docs/pricing) · [Google project rate limits](https://ai.google.dev/gemini-api/docs/rate-limits)
- Stop at first failure with the compatibility runner's default stop behavior, or at the request cap or authorization expiry. Record distinct provider schema rejection, HTTP 200 local schema rejection, authentication, billing, quota, timeout, network and provider unavailability. Use a newly approved authorization manifest bound to the pack, model and project. Owner approval for a live request remains pending.

## Remaining gates

Approval-request, failed-repair, IT and CTO escalation notifications and rollback/notification coupling still need dedicated acceptance. The approved diagnostic and repair path and mock mail outbox were verified independently on the synthetic Ubuntu ticket. The earlier PostgreSQL serializable conflict remains an expected retry condition. Stable idempotency lets the same diagnostic request retry without adding another job. Post-repair verification remains independently configured in the command registry. Windows stays open under TC-2. TC-4 privileged service recovery, connected SOCC verification, owner acceptance, runtime model integration, and production readiness remain open. SOCC and its bridge were unchanged.

## Regression results

| Gate | Result |
|---|---:|
| Build, typecheck, lint | Passed |
| Serial Node tests | 332 passed |
| Terminal, mocked Gemini transport and offline AI focused run | 32 passed |
| Security | 55 passed |
| PostgreSQL runtime | 59 passed |
| JSON-mode Playwright | 33 passed, 7 skipped by existing suite conditions |
| PostgreSQL Playwright | 23 passed |

Run in a clean environment with `LC_ALL=C` and `TMPDIR=/tmp`. The Node runs used `NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock`.

```sh
npm run build
npm run lint
node --test --test-concurrency=1 tests/*.test.ts
DB_REQUIRED=true node --test --test-concurrency=1 tests/terminal*.test.ts tests/gemini-evaluation.test.ts tests/ai-offline-evaluation.test.ts
npm run test:security
node --test --test-concurrency=1 tests/database.test.ts tests/postgres-runtime.test.ts tests/postgres-abuse.test.ts
AIIT_E2E_PORT=44179 npm run test:e2e
npm run test:e2e:postgres
node scripts/ai/cli.ts --out /tmp/aiit-tc3-offline
node scripts/ai/gemini-evaluation.ts --free-compatibility --prepare /tmp/aiit-tc3-compatibility.json
```

The Ubuntu fixture agent was revoked and the guest was powered off. Its pre-enrollment snapshot remains available. No live Gemini requests were made.

## TC-3R follow-up

The [TC-3R report](13_TC3R_COMPATIBILITY_AND_RUNTIME.md) records the one authorized live request, the local schema rejection that stopped it, the remediation cohort, the mocked application preview and the notification replay correction.
