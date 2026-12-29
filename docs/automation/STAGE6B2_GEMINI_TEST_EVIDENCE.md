# Revised Stage 6B.2 Gemini test evidence

Verification used an isolated source archive and existing local dependencies, with no application .env or Gemini credential. The pnpm prefix was `npm exec --offline --yes --package=pnpm@9.15.0 -- pnpm`. PostgreSQL fixture tests used `DB_REQUIRED=true`, `PG_BINDIR` from pg_config and mock local transports.

| Command | Result |
| --- | --- |
| `pnpm typecheck` | Passed |
| `pnpm lint` | Passed |
| `pnpm build` | Passed typecheck and module/browser syntax checks |
| Focused command below | 67 passed, covering all five runbooks, recovery and reconciliation, and 15 AI tests |
| `pnpm ai:evaluate --out baseline` | Historical 22-case deterministic baseline reproduced |
| `pnpm ai:evaluate --sanitized --out sanitized` | Sanitized deterministic comparison reproduced |
| `node --permission --allow-fs-read='*' --allow-fs-write=/tmp scripts/ai/gemini-evaluation.ts --prepare NEW_PACK` | 110 sanitized payloads prepared in ten groups. Byte-identical repeat. |
| `node --permission --allow-fs-read='*' scripts/ai/gemini-evaluation.ts` | Refused a run without authorization |

```sh
pnpm exec node --test --test-concurrency=1 \
  tests/gemini-evaluation.test.ts tests/ai-offline-evaluation.test.ts \
  tests/ai-candidate-preparation.test.ts tests/network-automation.test.ts \
  tests/outlook-automation.test.ts tests/printer-automation.test.ts \
  tests/synthetic-unlock.test.ts tests/unlock-harness-recovery.test.ts \
  tests/synthetic-mailbox.test.ts tests/synthetic-handoff.test.ts
```

For both `development` and `tuning`, and both `text-only` and `assisted`, ran the offline scorer with `--sanitized --dataset fixtures/ai/aiit-multilingual-v2.json --split SPLIT --recording-input MODE --out NEW_DIR` under Node permissions without network. All four commands completed.

Transport tests used labeled stubs. The broader PostgreSQL and Chromium suites were verified in the preceding preflight and were not repeated for these evaluation-script-only changes. No hosted CI status or genuine execution is claimed. [Historical preflight verification](STAGE6B2_TEST_EVIDENCE.md)
