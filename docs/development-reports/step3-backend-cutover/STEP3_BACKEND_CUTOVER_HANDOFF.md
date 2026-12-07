# Step 3: Backend cutover, bug fixes and API polish (handoff)

Branch `claude/step3-backend-cutover`, based on `claude/step2-minimal-ui` @ `4b63f8a`.
Changes are limited to `apps/api/`, `packages/`, `scripts/` and backend tests. `apps/web/` and `apps/worker/` are unchanged.
There were no live Gemini calls (the tests mock `fetch`) and no contact with corporate infrastructure.

## 1. Root causes and fixes

**Sign-in failure.** `npm run start:api` and `npm run dev:api` start `node apps/api/src/main.ts`, and nothing in the API reads `.env`.
- With the API started that way, `AUTH_MODE` and `NODE_ENV` are unset. `GET /api/auth/config` then returns `mode: "unconfigured", ready: false` and gives no reason, so the portal cannot sign anyone in.
- The same silent outcome happens in three other cases:
  - `AUTH_MODE=dev_oidc` without `NODE_ENV=development|test`.
  - Enterprise OIDC settings rejected by the isolation policy, such as a non-loopback issuer. The constructor error was swallowed.
  - A typo in `AUTH_MODE`.
- With the variables loaded (`NODE_ENV=development AUTH_MODE=dev_oidc`), sign-in, `/api/auth/me` and ticket creation all worked, both through the web proxy and directly. That was reproduced on JSON storage.

Fix (no guard was loosened):
- New `apps/api/src/integration-diagnostics.ts` returns a stable code and a plain hint for each problem:
  - `AUTH_MODE_UNSET`
  - `DEV_AUTH_REQUIRES_DEVELOPMENT_NODE_ENV`
  - `OIDC_NOT_CONFIGURED`, `OIDC_DESTINATION_DENIED`, `OIDC_UNSAFE_URL`, `OIDC_TEST_CLIENT_SECRET_DENIED`
  - `AUTH_MODE_UNKNOWN`
- `GET /api/auth/config` adds `diagnostic: {code, hint}` only when `ready` is false. This field is additive, and the existing fields are unchanged.
- At startup, `main.ts` logs one `INTEGRATION_DIAGNOSTIC` JSON line for each warning or error.
- To run with your `.env`: `node --env-file=.env apps/api/src/main.ts`. I chose not to auto-load `.env`. Test and e2e processes spawn `main.ts` from the repo root, and auto-loading would hand them your `GEMINI_API_KEY`.

**Stuck workflow.** I could not reproduce a stuck workflow in JSON mode. The checks I made:
- The OIDC busy counters are decremented in `finally`.
- The JSON serial slot is released before the external AI call.
- Serializable retries stay bounded at 3.

The one stuck-looking state I found is the unconfigured sign-in above. If the stuck workflow is something else, I need the screen or the request that hangs.

**`m9c-persistence-contention` flake.**
- Cause: `mock.timers.enable({apis:['Date']})` freezes `Date`, so all three dry-run jobs get the same `createdAt`. As a result, `ORDER BY createdAt` cannot order them.
- Fix: the test now compares the job IDs as a set, which is test-only. The test passed 3 times in a row (see §4).

## 2. Cutover audit (SOCC and synthetic coupling)

The SOCC and synthetic paths are already isolated to test or harness modes. Each one needs an explicit opt-in:

| Path | Gate |
| --- | --- |
| `socc-recovery.ts` (`configuredSoccRecovery`) | `NODE_ENV=test` plus `AIIT_SOCC_RECOVERY_PORT` and `AIIT_SOCC_RECOVERY_TOKEN`; PostgreSQL with automation only |
| `socc-lifecycle.ts`, `socc-enrollment.ts` | PostgreSQL with automation; enrollment also needs `AUTH_MODE=oidc` over HTTPS |
| Office diagnostics (`socc-enterprise.ts`, `socc-system-health.ts`, `socc-reasoning.ts`) | `AIIT_SOCC_DIAGNOSTICS=1` with `AUTH_MODE=oidc`; `AIIT_SOCC_SCOPED_MAIL_REPAIR` and `AIIT_SOCC_ASYNC_DIAGNOSTICS` are separate flags |
| `synthetic-unlock-execution.ts` | Fictional fixture IDs only, reached through the automation repository |
| `/api/live-enterprise/*` | Denied (`SOCC_PROBE_DENIED`) unless SOCC recovery is configured |

These are the integration diagnostics. All of them are offline, and none echoes a configured value:

| Integration | Behaviour |
| --- | --- |
| OIDC | The codes above, and sign-in reports the reason instead of failing silently |
| LDAPS | When a directory is requested (`AD_ENABLED=true` or `AD_PROVIDER` is not `mock`), it reports one of `LDAPS_URL_MISSING`, `LDAPS_REQUIRES_TLS` (for `ldap://`) or `LDAPS_BRIDGE_NOT_ENABLED`. It does not block, and the mock adapter stays active |
| SMTP | `MAIL_ENABLED_WITH_MOCK_PROVIDER` and `SMTP_HOST_IGNORED` (a non-loopback host in mock mode) are warnings |
| SMTP, real provider | `MAIL_PROVIDER` other than `mock` still refuses startup (`JSON_MODE_REQUIRES_MOCK_MAIL` or `MOCK_MAIL_REQUIRED`). That is the existing tested isolation guard, which I kept. The diagnostic `SMTP_PROVIDER_DENIED` explains it |

The new endpoint is `GET /api/integrations/diagnostics`, for IT_ADMIN and CTO only. It returns `{checkedAt, network: "not-contacted", findings[]}`.

## 3. Schema and API additions

| Item | Detail |
| --- | --- |
| `GET /api/tickets/{id}` | Adds `citedArticles: [{articleId, version, title, current}]`, built from the `AI_HANDLING_STARTED` cited versions. The title is `null` when the article is outside the ticket's business unit, unapproved or deleted. `current` is false when the cited version is no longer the live one. Existing fields are unchanged |
| `KnowledgeArticle.sbuScope` | `TEXT[] NOT NULL DEFAULT '{}'`. Migration `20261206100000_knowledge_article_sbu_scope` is one additive `ADD COLUMN`. An empty array means organisation-wide. Retrieval uses the union of `sbuScope` and the `sbu:` tags, so existing tags keep working |
| `GET /api/analytics/ai` | IT_ADMIN and CTO only. All-time totals from the audit log (`AI_ASSIST_CONVERSATION` and `TICKET_CREATED` AI metadata): conversations, triaged requests, audited runs, grounded, fallback and live-model counts and shares, average latency, and token usage. It also returns `ownBusinessUnit` and `bySbu`. In PostgreSQL the route loads every matching row, not the latest 100 |
| Workstation allowlist | **Held.** `/api/ai/*` and `/api/device-health` stay denied in workstation embed mode. Ask AIIT already re-checks the signed workstation context (`matchesWorkstation`). Device health has no proven mapping yet from the signed workstation `device` to a `ManagedDevice`, so allowing it could show a different device's posture. Enabling it needs that mapping and a test that filters by device and business unit. `workstation-embed.test.ts` is unchanged |

File map:

| File | Change |
| --- | --- |
| `apps/api/src/integration-diagnostics.ts` | New: offline OIDC, LDAPS and SMTP diagnostics |
| `apps/api/src/ai-analytics.ts` | New: `aiReliabilityTotals`, `citedArticleTitles` |
| `apps/api/src/app.ts` | Auth config `diagnostic`, the two new routes, `citedArticles`, OpenAPI entries |
| `apps/api/src/main.ts` | Startup diagnostic log lines |
| `apps/api/src/postgres-store.ts` | Loads all AI audit rows for `/api/analytics/ai` |
| `apps/api/src/persistence-schema.ts` | Optional `sbuScope` on knowledge articles |
| `apps/api/prisma/schema.prisma`, `apps/api/prisma/migrations/20261206100000_knowledge_article_sbu_scope/` | The new column |
| `packages/shared/src/index.ts` | Optional `sbuScope` on `KnowledgeArticle` |
| `scripts/ai/verify-live-runtime.ts` | New owner live-check script |
| `tests/step3-backend-cutover.test.ts` | 7 new tests |
| `tests/m9c-persistence-contention.test.ts` | Set comparison instead of order |

The invariants are unchanged:
- Business-unit isolation at retrieval, API and dispatch.
- Gemini is called outside `$transaction`.
- Serializable retries stay bounded at 3.
- Credential redaction, the pinned model check and strict Zod validation.
- `repairAuthorized: false` and the policy wall.

## 4. Verification (2026-12-06)

- `npm run typecheck`, `npm run lint` and `npm run build` pass, and `npx prisma validate` passes.
- `LC_ALL=C LANG=C TMPDIR=/tmp npm test`: 465 of 465 pass. That is 458 before this step plus the 7 new tests, and it includes the PostgreSQL migration parity test.
- `m9c-persistence-contention` passed 3 runs in a row.
- **Playwright did not run.** Port 4173 was already in use by another `scripts/e2e-server.ts` process (PID 58568), which this step did not start. I left it running, because it may be another session's.
  - No `apps/web/` file changed, and every API change is additive, so the 41 browser tests should be unaffected. That is not verified.
  - Rerun `npx playwright test` once the port is free.

## 5. Owner live check (one real request, only when you choose)

```bash
GEMINI_API_KEY=... AIIT_GEMINI_MODEL_VERSION=<pinned version> node scripts/ai/verify-live-runtime.ts
```

The script sends one fictional printer question through the API's own Gemini orchestrator, with retries off and the cache off. A second network call is refused.
- It prints JSON with `result` (PASS or FAIL), `reason`, `latencyMs`, `pinnedVersion`, `servedVersion`, `versionMatch`, `usage`, `estimatedCostMicroUsd`, `fetchCalls` and `repairAuthorized: false`.
- The key is redacted from all output.
- The exit code is 0 only on PASS.
- `AIIT_GEMINI_MODEL` is optional.

## 6. Permanent runtime AI rule: real Gemini by default

This was added after the first handoff, at the owner's request. It replaces the "no automatic `.env` load" choice in §1.

- **Default provider:** when `AIIT_AI_PROVIDER` is unset, the default is `gemini-with-fallback` whenever `NODE_ENV !== 'test'`. Under `NODE_ENV=test` it is `deterministic`. An explicit `AIIT_AI_PROVIDER` still wins. The code is `defaultAIProvider()` in `packages/connectors/src/ai-runtime.ts`.
- **`.env` loading:** `apps/api/src/load-env.ts` loads `.env` at API startup unless `NODE_ENV=test` or `AIIT_SKIP_DOTENV=1`. Shell variables always win. Test and e2e processes run with `NODE_ENV=test`, so they never pick up the real key.
- **No silent mock:** `aiProviderStatus()` reports one of `live-gemini`, `fallback-missing-key`, `fallback-misconfigured`, `deterministic-test` or `deterministic-explicit`.
  - The value appears as `aiProviderMode` in `GET /api/health`.
  - When the key is missing or the settings are invalid, startup prints an `AI_PROVIDER_NOT_LIVE` JSON line and a `*** WARNING ***` banner. I checked this by starting the API without a key: health reported `fallback-missing-key` and the banner printed.
- **`npm run dev:live`** runs `scripts/dev-live-server.ts`. It loads `.env` and starts the API (port 4000) and the web app (http://127.0.0.1:3000/app).
  - It defaults to `NODE_ENV=development`, `AUTH_MODE=dev_oidc`, mock mail and `gemini-with-fallback`.
  - It refuses to run under `NODE_ENV=test`.
  - It prints whether the key is present, never the key itself.
- **Playwright harness:** `scripts/e2e-server.ts` is unchanged. It still forces `NODE_ENV=test`, which means deterministic answers and no `.env`.
- **Fallback:** live Gemini still falls back to the deterministic provider on an upstream outage, a timeout, an open circuit breaker or an exhausted budget. When that happens, the response's `aiRuntime.fallback` is true.
- **Tests:** `npm test` now runs 466 of 466, all passing.

## 7. Step 3B: combined branch `feat/aiit-realworld-integrated`

- **Merge:** `codex/aiit-guided-workspace` (117d979) is merged into Step 3. The merge had no conflicts.
- **Device-status intent** (`apps/api/src/device-status-intent.ts`):
  - It recognises questions such as "Please check my device status" in English, Bangla and Banglish. A described fault ("won't turn on") is still treated as a support problem.
  - The answer comes from the signed telemetry of the requester's own enrolled devices, and only devices with the same business unit and owner are read. The model is never called, and the request is never abstained or escalated.
  - When the requester has no enrolled device, the reply says so plainly.
  - The response adds `intent` and `deviceStatus` fields.
- **Ask AIIT** (`apps/web/public/assistant.js`):
  - An answer no longer starts the ticket intake questions. The employee gets quick replies instead: "Open an IT Support request", "Check my device status" and "Ask another question".
  - Only an escalation, or a failed AI call, continues straight into the request flow.
  - "Contact IT Support" uses the pending question. The "Ready for you to check" flow is unchanged.
- **Verification:**
  - Typecheck, lint and build pass.
  - `npm test`: 468 of 468 pass.
  - `AIIT_E2E_PORT=4183 npx playwright test`: 44 passed and 7 skipped (the same Postgres-only tests). Two existing browser tests were updated for the quick replies, and one new device-status test was added.
- **Not covered by a test:** an enrolled device that belongs to another business unit. The device filter is a plain owner and business-unit check, but no test builds such a device.
