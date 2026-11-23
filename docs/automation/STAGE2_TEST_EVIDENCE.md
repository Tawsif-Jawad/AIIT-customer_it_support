# Stage 2 test evidence

Checks ran against a clean tracked-source copy with the Stage 2 changes overlaid and the already-installed dependencies linked. The working checkout's .env, operational data and unrelated untracked files were excluded. The environment was cleared with env -i and set explicitly for local synthetic fixtures. Node 26.8.1, pnpm 9.15.0, PostgreSQL 18.6 and the installed Playwright Chromium were used.

The environment prefix retained PATH and HOME and set `TMPDIR=/tmp LC_ALL=C PG_BINDIR="$(pg_config --bindir)" DB_REQUIRED=true NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock`. Each pnpm command used `npm exec --offline --yes --package=pnpm@9.15.0 -- pnpm`. Browser runs used alternate loopback ports 4175–4177. A clean disposable startup probe without a locale reproduced the PostgreSQL startup failure. The locale-controlled tests passed. The initial lint run found a type-only import issue, corrected in the final source. An early targeted run exposed Node's strip-only restriction on constructor parameter properties, corrected with regular fields.

| Arguments after pnpm | Passed / failed / skipped | Local evidence |
| --- | --- | --- |
| `typecheck` | Exit 0 | final-0.log |
| `lint` | Exit 0 | final-1.log |
| `build` | Exit 0 | final-2.log |
| `test` | 240 / 0 / 0 | final-3.log |
| `test:db` | 59 / 0 / 0 | final-4.log |
| `exec playwright test network-automation.spec.ts` | 1 / 0 / 0 | final-5.log |
| `test:e2e` | 30 / 0 / 1 | final-browser-default.log |
| `test:e2e:postgres` | 22 / 0 / 0 | final-browser-postgres.log |
| `test:unit` | 7 / 0 / 0 | stage2-3.log |
| `test:integration` | 9 / 0 / 0 | stage2-4.log |
| `test:security` | 55 / 0 / 0 | stage2-5.log |

The shorter unit, integration and security commands also ran before the final type-import and intake guard edits. Their tests ran again as part of the final full native suite. The default browser mode skips the PostgreSQL-only mobile sign-in test; that test passed in the PostgreSQL browser run. Counts overlap across suites. Local logs are in `/tmp/aiit-stage2.gjxxiK`. No hosted run was measured.

## Workflow evidence

- Native tests observed healthy, DNS failure and gateway failure on the shared fixture; healthy initial and sustained faults entered IT handling.
- Matched recovery persisted fault and healthy snapshots with increasing revisions. Existing HTTP feedback closed one ticket and routed a rejected resolution back to IT.
- Injected database constraint failures rolled back intake and finalization. Two simultaneous claims produced one lease. Worker shutdown and replacement, expired claim, late completion, policy denial, duplicate requests and duplicate finalization were exercised.
- Chromium submitted an eligible employee ticket, displayed queued status and both observations, showed the confirmation action, and routed rejection to IT.
- A bounded smoke run started `startOffice(0, true, false, undefined, true)`, submitted an employee request, and observed automatic processing to SUCCEEDED / HEALTHY / ASSIGNED_TO_IT. Evidence appears in auto-worker-smoke.log.

The tests exercised small, isolated workflow fixtures. Day 14 stress workloads, real office connectivity, and production release checks were outside this verification.
