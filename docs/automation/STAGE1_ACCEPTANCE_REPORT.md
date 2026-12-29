# Stage 1 acceptance report

**Verdict: PASS for architecture and contracts.** The [source audit and architecture](STAGE1_ARCHITECTURE.md) record the verified baseline and resolve the five integration issues at design level. The implemented code is a versioned, pure synthetic observation classifier with three tests. The API, database migration, worker, runtime fixture adapter, and end-to-end workflow are Stage 2 work. The privileged approval cases are formal contract cases.

## Verification record

Tests ran against a tracked-baseline archive overlaid with the Stage 1 TypeScript changes. The copy contained no active .env or operational JSON store and reused the locally installed dependencies. Node 26.8.1 and pnpm 9.15.0 were used. The shell cleared inherited integration variables with `env -i` and retained PATH, HOME, a temporary directory and the local PostgreSQL binary path. Test settings were `DB_REQUIRED=true NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock`. The PostgreSQL retry used `TMPDIR=/tmp LC_ALL=C` and Homebrew PostgreSQL 18.6 with disposable harness clusters on loopback.

| Command | Result | Passed / failed / skipped |
| --- | --- | --- |
| `npm exec --offline --yes --package=pnpm@9.15.0 -- pnpm typecheck` | Exit 0 | Compiler |
| `npm exec --offline --yes --package=pnpm@9.15.0 -- pnpm lint` | Exit 0 | Linter |
| `npm exec --offline --yes --package=pnpm@9.15.0 -- pnpm test:security` | Exit 0 | 55 / 0 / 0 |
| `npm exec --offline --yes --package=pnpm@9.15.0 -- pnpm test:integration` | Exit 0 | 9 / 0 / 0 |
| `npm exec --offline --yes --package=pnpm@9.15.0 -- pnpm exec node --test tests/automation-contract.test.ts tests/functional-completion.test.ts tests/escalation-parity.test.ts` | Exit 0 | 19 / 0 / 0 |
| `npm exec --offline --yes --package=pnpm@9.15.0 -- pnpm test:db` | Exit 0 with `LC_ALL=C` | 59 / 0 / 0 |
| `git diff --check` | Exit 0 | Whitespace |

Two initial database runs without an explicit locale each had 1 passing and 4 failing tests. A disposable startup probe reproduced the PostgreSQL postmaster multithreading error and locale hint. The successful locale-controlled retry required no source changes. The executed regressions covered employee, customer, IT and CTO authorization, existing ticket transitions, approval binding/expiry/replay, PostgreSQL/JSON parity and worker recovery. These checks do not exercise proposed automation endpoints or privileged authorization. Browser and hosted CI checks were outside this contract-only change. Day 14 workloads were not started.

## Gates and owner decisions

Day 13 remains PARTIAL due to the Grype gate. Day 14 remains ON HOLD under the existing entry conditions and exception. Production remains NO-GO. Owner decisions before expanding scope include named privileged reviewer grants and segregation-of-duties rules, evidence retention, production operational objectives, and separate office-integration authorization. No commit was created.

## Handoff

Implement [Stage 2 in order](STAGE1_ARCHITECTURE.md#stage-2-implementation-sequence) with the [network runbook](NETWORK_DIAGNOSTIC_RUNBOOK.md) and [acceptance matrix](STAGE1_TEST_PLAN.md). Acceptance requires durable, scoped ticket-to-evidence execution, an observed failure and recovery, safe worker restart, and employee confirmation or IT handoff.
