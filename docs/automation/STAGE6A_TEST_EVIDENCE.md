# Stage 6A test evidence

Verification used an isolated source archive with existing dependencies, no application .env, and the installed local PostgreSQL harness. The initial Stage 5B focused command ran 57 tests successfully. It used the runbook file list below plus tests/unit.test.ts and excluded the new offline suite.

Final checks used local pnpm 9.15.0 via `npm exec --offline --yes --package=pnpm@9.15.0 -- pnpm`, in a cleared shell environment with PATH, HOME, TMPDIR and LC_ALL set. The PostgreSQL suites set DB_REQUIRED=true and PG_BINDIR from `pg_config --bindir`. Native focused commands set NODE_ENV=test, AUTH_MODE=dev_oidc and MAIL_PROVIDER=mock. Browser checks used separate loopback ports via AIIT_E2E_PORT.

| Command | Result |
| --- | --- |
| `pnpm typecheck` | Passed |
| `pnpm lint` | Passed |
| `pnpm build` | Passed TypeScript and module/browser syntax checks |
| `pnpm test` | 285 passed |
| `pnpm test:unit` | 7 passed |
| `pnpm test:integration` | 9 passed |
| `pnpm test:security` | 55 passed |
| `pnpm test:db` | 59 passed |
| `pnpm test:e2e` | 35 passed, one PostgreSQL-only case skipped |
| `pnpm test:e2e:postgres` | 22 passed, including the mobile fictional-role case |
| `pnpm ai:evaluate --out /tmp/aiit-stage6a-heldout-final` | 22 cases, both modes, repeat verified |
| `pnpm ai:evaluate --split development --out /tmp/aiit-stage6a-development` | Seven cases, repeat verified |
| `pnpm ai:evaluate --split tuning --out /tmp/aiit-stage6a-tuning` | Seven cases, repeat verified |
| `pnpm ai:evaluate --out /tmp/aiit-stage6a-replay-smoke --recording /tmp/aiit-stage6a-test-double.json` | One valid test-double response, 21 missing outputs, 22 paired rows, genuine candidate NOT RUN |

The final focused command passed 55 tests, including five evaluator tests and regression/recovery coverage for network, Outlook, printer, fictional unlock and fictional mailbox provisioning.

```sh
pnpm exec node --test tests/ai-offline-evaluation.test.ts \
  tests/network-automation.test.ts tests/outlook-automation.test.ts \
  tests/printer-automation.test.ts tests/synthetic-unlock.test.ts \
  tests/unlock-harness-recovery.test.ts tests/synthetic-mailbox.test.ts \
  tests/synthetic-handoff.test.ts
```

Regression tests use local synthetic infrastructure. The offline evaluation additionally passed with networking and file writes denied. See [machine results](../ai/stage6a-baseline.json).
