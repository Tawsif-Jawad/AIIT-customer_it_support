# Stage 6B.1 test evidence

Checks ran against an isolated source archive using existing dependencies, with no application .env. The local pnpm 9.15.0 command prefix was `npm exec --offline --yes --package=pnpm@9.15.0 -- pnpm`. Commands ran with PATH, HOME, TMPDIR and locale set in a clean environment. Fixture tests used DB_REQUIRED=true, PG_BINDIR from pg_config, NODE_ENV=test, AUTH_MODE=dev_oidc and MAIL_PROVIDER=mock where applicable. Browser suites used distinct loopback ports.

| Command | Result |
| --- | --- |
| `pnpm typecheck` | Passed |
| `pnpm lint` | Passed |
| `pnpm build` | Passed typecheck and module/browser syntax checks |
| `pnpm test` | 293 passed |
| `pnpm test:unit` | 7 passed |
| `pnpm test:integration` | 9 passed |
| `pnpm test:security` | 55 passed |
| `pnpm test:db` | 59 passed |
| `pnpm test:e2e` | 35 passed, one PostgreSQL-only mobile case skipped |
| `pnpm test:e2e:postgres` | 22 passed, including the skipped mobile case |
| `pnpm ai:evaluate --out baseline` | Before changes, reproduced the exposed Stage 6A heldout baseline |
| `pnpm ai:evaluate --out hardened-final` | After changes, baseline proposals unchanged. Two additional assisted policy blocks. |
| `pnpm ai:evaluate --dataset fixtures/ai/aiit-multilingual-v2.json --split development --recording-input text-only --out multi-development-final` | 9 cases, repeat verified |
| `pnpm ai:evaluate --dataset fixtures/ai/aiit-multilingual-v2.json --split tuning --recording-input text-only --out multi-tuning-final` | 10 cases, repeat verified |
| `pnpm ai:evaluate --dataset fixtures/ai/aiit-multilingual-v2.json --split development --recording-input text-only --recording fixture-recording.json --out multi-replay` | One synthetic test-double output scored, eight missing. Genuine candidate NOT RUN. |

The final focused suite passed 63 checks. It covered the five runbooks, Stage 5B harness loss and recovery, operator reconciliation and all 11 AI tests. At baseline, `node --test` ran the same seven runbook/recovery files without the two AI test files and passed 50 checks.

```sh
pnpm exec node --test tests/ai-offline-evaluation.test.ts tests/ai-candidate-preparation.test.ts \
  tests/network-automation.test.ts tests/outlook-automation.test.ts tests/printer-automation.test.ts \
  tests/synthetic-unlock.test.ts tests/unlock-harness-recovery.test.ts \
  tests/synthetic-mailbox.test.ts tests/synthetic-handoff.test.ts
```

The Node permission smoke test confirmed a requested loopback socket fails asynchronously with ERR_ACCESS_DENIED.

```sh
node --permission --input-type=module -e 'import assert from "node:assert/strict"; import net from "node:net"; import {once} from "node:events"; const socket = net.connect(65535, "127.0.0.1"); await assert.rejects(once(socket,"connect"), {code:"ERR_ACCESS_DENIED"});'
```
