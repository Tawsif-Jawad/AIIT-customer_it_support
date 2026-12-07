# Step 1: Real runtime AI and business-unit-scoped RAG (handoff)

Branch `claude/project-thread-cabv1p`, based on `feat/endpoint-health-proactive-monitoring` @ `8f113b0`.
No live Gemini call was made; every Gemini test uses a mocked `fetch`.

## 1. Goal and file map

Goal: replace the API's synchronous, mock-only AI with an async `AIOrchestrator` that can use Gemini at runtime,
falls back to the deterministic engine on any failure, retrieves only knowledge the requester's business unit may
see, cites it, and never lets model output authorize a repair or bypass policy.

Created

| File | Purpose |
| --- | --- |
| `packages/shared/src/ai-orchestrator-contract.ts` | Async `AIOrchestrator` interface; advisory output schema v2 (no tool/runbook fields); runtime metadata; language detection; credential redaction; request body schema for Ask AIIT |
| `packages/shared/src/support-lexicon.ts` | English / Bangla / Banglish symptom lexicon for query expansion and deterministic reasoning |
| `packages/connectors/src/gemini-http.ts` | Hardened Gemini transport promoted from `scripts/ai/gemini-transport.ts` (same checks) plus structure-only rejection diagnostics |
| `packages/connectors/src/support-prompt.ts` | Production corporate IT support prompt `aiit-corporate-support-v1` and payload builders |
| `packages/connectors/src/deterministic-advisor.ts` | Deterministic triage and multi-turn conversation (fallback and default provider) |
| `packages/connectors/src/ai-runtime.ts` | `GeminiRuntimeOrchestrator`, config from env, retry/backoff/jitter + Retry-After, circuit breaker, budget, evidence-bound cache, policy-wall merge, factory |
| `apps/api/src/knowledge-rag.ts` | Scope-first BM25 retrieval with chunking, poisoning filter, pluggable embedding/vector interface, citations, abstention, dispatch re-verification |
| `apps/api/src/ai-advisory.ts` | Preflight types, dispatch-time verification, endpoint diagnostics for Ask AIIT |
| `tests/ai-runtime.test.ts`, `tests/ai-runtime-postgres.test.ts` | 19 new tests |

Modified

| File | Change |
| --- | --- |
| `packages/connectors/src/index.ts` | `DeterministicMockAIOrchestrator` implements the async contract (`triage`, `converse`, `external=false`); `evaluateTicket` unchanged |
| `scripts/ai/gemini-transport.ts` | Delegates to the promoted transport; evaluation API and behaviour unchanged |
| `apps/api/src/app.ts` | Runtime provider from env; AI preflight outside transactions; `POST /api/ai/ask`; additive `aiRuntime`, `aiCitations`, `aiFollowUpQuestion` on ticket creation; health reports provider |
| `apps/api/src/ticket-workflow.ts` | Real provider actor labels; runtime metadata in `AI_HANDLING_STARTED` event and `TICKET_CREATED` audit; credential redaction of persisted drafts/prompts |
| `apps/api/src/postgres-repository.ts` | Inference before the write transaction; re-verification inside; bounded create retry (3) |
| `apps/api/src/postgres-store.ts` | Read scopes for `/api/ai/ask` and the preflight |
| `apps/api/src/postgres-runtime.ts` | Optional AI runtime injection |
| `apps/api/src/store.ts` | Seed actor label no longer hard-codes the mock |
| `.env.example` | Runtime AI variables |

## 2. Architecture

**Orchestrator flow.** `createAIOrchestrator(readAIRuntimeConfig())` returns the deterministic orchestrator
(default) or `GeminiRuntimeOrchestrator`. For triage, the deterministic policy engine always runs first and is the
authority. Security-policy blocks (`BLOCKED_BY_POLICY`) never reach the model. Otherwise the model returns an
advisory (disposition, wording, facts vs hypotheses, one clarifying question, read-only check aliases, citation
aliases K1-K5). The merge can only add caution: raise severity, force escalation, remove auto-resolution and the
low-risk tool. It cannot add a tool, change an approval requirement, or replace wording on approval- or
security-bound decisions. Unsafe wording (commands, disabling security tools, asking for passwords) is rejected.

**RAG scoping.** Articles are filtered to approved and visible-to-business-unit before chunking or scoring
(`sbuScope` field or `sbu:<code|id>` tags; untagged = organisation-wide). Chunks that address the AI with
instructions are dropped. BM25 ranks heading-aware chunks with Bangla/Banglish expansion; an optional embedding
store is fused by RRF and re-filtered. Below the grounding threshold the result abstains. Versions are content
hashes (or an explicit `version`), so citations carry `articleId`, `version`, `title`, `excerpt`. At dispatch the
API re-verifies every cited article is still approved, in scope and the same version; otherwise it uses the local
deterministic result (`SCOPE_CHANGED`).

**Circuit breaker and fallback.** Transient failures (503/UNAVAILABLE, network, timeout) retry with exponential
backoff + jitter, honouring `Retry-After`, within a total deadline, at most 3 retries. Consecutive upstream
failures open the breaker; after the cooldown one half-open probe is admitted. Version mismatch, local schema
failure, unknown citation, quota, budget and token limits fall back immediately. `gemini-with-fallback` answers
with deterministic reasoning; `gemini` routes to IT. Only structure-only diagnostics (`path:code`) are kept.

**Transaction boundary.** For `POST /api/tickets` and `POST /api/ai/ask`, the API runs a preflight before the
request transaction: a read-only transaction (rolled back) gathers user, category and scoped evidence; inference
then runs with no transaction and, in JSON mode, without the serial-queue slot. The request transaction then
re-verifies and persists atomically. The PostgreSQL repository does the same and retries a conflicted write up to
3 times. Tests prove no `$transaction` is open during the mocked Gemini call.

## 3. Running locally

Deterministic (default, no key, CI-safe):

```bash
AIIT_AI_PROVIDER=deterministic npm run start:api
```

Gemini with fallback (key from your shell or secret store):

```bash
export GEMINI_API_KEY=...            # never commit
export AIIT_AI_PROVIDER=gemini-with-fallback
export AIIT_GEMINI_MODEL=gemini-3.5-flash-lite
export AIIT_GEMINI_MODEL_VERSION=... # the exact serving modelVersion to pin
export AIIT_AI_DAILY_BUDGET_USD=1
npm run start:api
```

Ask AIIT: `POST /api/ai/ask` with `{ "message": "...", "history": [{"role":"user","text":"..."}], "ticketId"?: "..." }`.

Tests on this Mac need `LC_ALL=C TMPDIR=/tmp` for the disposable PostgreSQL suites:

```bash
LC_ALL=C TMPDIR=/tmp npm test
```

## 4. Verification (2026-12-06)

- `typecheck`, `lint`, `build`: pass (npm and pnpm 9.15.0 via corepack)
- `npm test`: 458 / 458 pass (baseline before this step: 439 / 439; 19 new)

## 5. Known limitations

- Budget, breaker and cache are per API process and in memory; a multi-process deployment needs a shared store.
- Business-unit scope uses `sbuScope` or `sbu:` tags; there is no Prisma column yet, and no knowledge authoring UI.
- Embeddings are an interface only; no embedding provider or vector store is wired.
- Pricing defaults come from the existing repo table; confirm current Gemini prices and the pinned
  `modelVersion` before enabling a live key.
- Terminal runbook selection (`selectApprovedRunbooksForTicket`) intentionally stays on the deterministic engine;
  model output never selects runbooks.
- SOCC lab intake paths keep the deterministic engine.
- The web UI does not show the new citations or the Ask AIIT endpoint yet (Step 2/UI work).
- No live Gemini run was performed; wire compatibility of the new schema with the pinned model is unverified.
