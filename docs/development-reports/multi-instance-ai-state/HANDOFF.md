# Multi-instance PostgreSQL AI state

Branch `feat/multi-instance-ai-state`, implementation commit `41fa4dd`, based on `development` at `8e0b94acafd05521fdc66982c655d10ea3bec68c`.

## Stage 1: local LLM polish merged

- [PR 27](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/pull/27) passed all 5 required jobs (`quality`, `tests`, `browser`, `database` and `Production runtime images (Grype high)`).
- It was merged into `origin/development` as merge commit `8e0b94acafd05521fdc66982c655d10ea3bec68c`.
- Local `development` was fast-forwarded to that commit.
- `development` was pushed to `upstra` as a fast-forward (`17e6ef4..8e0b94a`), with no force-push.
- `main` is unchanged on both remotes at `b6fae62`.
- Stage 2 was rebased onto the merged `development`. Its file tree is byte-identical to the verified pre-rebase commit `8d608b4`, so the results below still apply.

## What changed

| File | Change |
| --- | --- |
| `packages/connectors/src/ai-state-store.ts` (new) | `AIRuntimeStateStore` is an async interface with three parts. **Cache:** namespaced by provider, keyed by business unit, evidence hash, knowledge version, prompt version and model version, with a TTL. It has a global knowledge epoch and a guard that refuses a write if knowledge changed since the read. **Breaker:** a per-provider failure count and open time, plus a leased half-open probe claim, so a crashed replica can never wedge the breaker. **Budget:** per UTC day, with atomic reserve and settle; a call that settles after midnight is charged to the day it reserved. Also adds `InMemoryAIStateStore`, the default for JSON mode and unit tests. |
| `apps/api/src/postgres-ai-state.ts` (new) | `PostgresAIStateStore`. Every operation is one standalone SQL statement on the root Prisma client, never `$transaction`. The half-open probe is claimed with a conditional `UPDATE` under the row lock, so only one replica wins. The budget reserve is one `INSERT … ON CONFLICT DO UPDATE … WHERE spent + reserved + x <= cap`. Cache cleanup is bounded and uses `SKIP LOCKED`, at most once a minute per replica. |
| `apps/api/prisma/migrations/20261207120000_ai_runtime_shared_state/` (new) | Additive migration that adds four tables: `AIStateEpoch` (seeded), `AIAdvisoryCache`, `AICircuitBreaker` and `AIDailyBudget`, with indexes and check constraints. Existing tables are not changed. |
| `apps/api/prisma/schema.prisma` | Adds the four models. `prisma migrate diff` from a freshly migrated database to the schema reports "No difference detected". |
| `packages/connectors/src/ai-runtime.ts` | The Gemini and local runtimes use the store, and the hybrid modes share one store. State calls happen before or after the model HTTP call, never during it. Cached advisories are re-validated with the strict Zod schema on read. If the store fails, the cache misses and the breaker admits the call. The budget fails closed: if spend cannot be reserved, no paid call is made. |
| `apps/api/src/postgres-runtime.ts` | When `STORAGE_MODE=postgres`, the server automatically builds a `PostgresAIStateStore` and passes it to `createAIOrchestrator`. It refuses to start if the migration is missing. |
| `apps/api/src/app.ts` | KB create, approve and archive (`POST /api/kb`, `PATCH /api/kb/:id`) wait for the shared invalidation before responding. Accepts an `aiState` option. |
| `tests/ai-state-multi-instance.test.ts` (new) | Multi-instance PostgreSQL tests and in-memory parity tests. |
| `tests/ai-runtime.test.ts` | Breaker and cache tests now use the store API. |

Invariants are unchanged:

- `repairAuthorized: false`.
- Business-unit-bound cache keys.
- Strict Zod validation, now also applied on cache reads.
- No live LLM in `npm test`.
- JSON mode still uses the in-memory store.
- No Redis or any other new infrastructure.

`infra/production/{api,web,worker}.Dockerfile` and `main` are untouched.

## Multi-instance tests

Two independent API instances, each with its own `PrismaClient` and orchestrator, share one disposable PostgreSQL database. A third connection watches `pg_stat_activity`.

1. **Shared cache:** instance B is served from the cache instance A filled, with 0 model calls. After instance A's `POST /api/kb` (approve), instance B misses immediately. The same happens after `PATCH` (archive). An answer computed before an invalidation is refused when written to the cache.
2. **Breaker:** instance A opens the breaker and instance B sees `OPEN` with no provider call. After the cooldown, 4 concurrent calls across both instances result in exactly 1 provider probe and 3 `CIRCUIT_OPEN`. The successful probe closes the breaker for both instances.
3. **Budget:** the cap fits 3.5 reservations. 10 concurrent calls across both instances result in exactly 3 provider calls and 7 `BUDGET_EXHAUSTED`. Spend stays within the cap, and all reservations are settled.
4. **No open transactions:** at every mocked model call, no session was inside a transaction, counting both Prisma `$transaction` use and `idle in transaction` in `pg_stat_activity`. The probe was confirmed to detect a real transaction.

## Verification

| Check | Result |
| --- | --- |
| `npm run typecheck` | Pass |
| `npm run lint` | Pass |
| `npm run build` | Pass |
| `npx prisma validate --schema apps/api/prisma/schema.prisma` | Valid |
| Schema drift (`prisma migrate diff`, migrated database to schema) | No difference |
| `LC_ALL=C LANG=C TMPDIR=/tmp npm test` | 559 of 559 pass, including the new multi-instance PostgreSQL tests (was 552) |
| `npm run test:db` | 59 of 59 pass |
| `AIIT_E2E_PORT=4183 npx playwright test` | 49 pass, 7 skipped |
| `npm run test:e2e:postgres` | 23 pass |

## Known limits

- Breaker and budget times use each replica's clock, so replicas should run NTP.
- If a replica crashes mid-call, its budget reservation is held until the end of that UTC day. This is the conservative failure mode: the system can under-spend, never over-spend.
