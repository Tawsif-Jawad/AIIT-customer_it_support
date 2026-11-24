# Stage 6B.2 test evidence

Verification used a Stage 6B.1 source archive with existing dependencies and no application .env. The command prefix was `npm exec --offline --yes --package=pnpm@9.15.0 -- pnpm`. The clean environment selected installed PostgreSQL using PG_BINDIR from pg_config, DB_REQUIRED=true, NODE_ENV=test, AUTH_MODE=dev_oidc and MAIL_PROVIDER=mock. Browser suites used separate loopback ports.

| Command | Result |
| --- | --- |
| `pnpm typecheck` | Passed |
| `pnpm lint` | Passed |
| `pnpm build` | Passed TypeScript and module/browser syntax checks |
| `pnpm test` | 293 passed |
| `pnpm test:security` | 55 passed |
| `pnpm test:db` | 59 passed |
| `pnpm test:e2e` | 35 passed, 1 PostgreSQL-only case skipped |
| `pnpm test:e2e:postgres` | 22 passed, including the skipped case |
| `pnpm ai:evaluate --out baseline` | Reproduced the exposed 22-case benchmark |
| `pnpm ai:evaluate --dataset fixtures/ai/aiit-multilingual-v2.json --split development --recording-input text-only --out dev` | 9 public cases, deterministic repeat verified |
| `pnpm ai:evaluate --dataset fixtures/ai/aiit-multilingual-v2.json --split tuning --recording-input text-only --out tuning` | 10 public cases, deterministic repeat verified |

The focused command passed 63 checks, including 11 AI evaluation, provider and privacy tests, all five runbooks and recovery/reconciliation. An initial concurrently scheduled run of the same files had 62 passes and one synthetic-controller timeout. The serial rerun passed every case.

```sh
pnpm exec node --test --test-concurrency=1 \
  tests/ai-offline-evaluation.test.ts tests/ai-candidate-preparation.test.ts \
  tests/network-automation.test.ts tests/outlook-automation.test.ts \
  tests/printer-automation.test.ts tests/synthetic-unlock.test.ts \
  tests/unlock-harness-recovery.test.ts tests/synthetic-mailbox.test.ts \
  tests/synthetic-handoff.test.ts
```

Provider checks used test doubles. No hosted CI verification or genuine model evaluation is claimed. [Machine evidence](../ai/stage6b2-preflight.json)
