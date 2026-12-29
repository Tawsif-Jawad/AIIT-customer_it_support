# Stage 5B test evidence

Verification used a tracked-source archive overlaid with the Stage 5B changes and linked installed dependencies. The archive excluded .env, operational data and unrelated files. Node 26.8.1, pnpm 9.15.0, PostgreSQL 18.6 and Chromium ran in a clean environment retaining PATH and HOME. Checks used `TMPDIR=/tmp LC_ALL=C PG_BINDIR="$(pg_config --bindir)" DB_REQUIRED=true NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock AIIT_E2E_PORT=4185`. The clean PostgreSQL startup probe without LC_ALL again failed. The checked suites used LC_ALL=C.

The baseline focused command ran network, Outlook, printer, synthetic unlock, unlock harness recovery and mailbox tests, with 48 passing and no failures or skips. Completed-source pnpm commands used `npm exec --offline --yes --package=pnpm@9.15.0 -- pnpm` followed by these arguments.

| Arguments | Passed / failed / skipped | Log |
| --- | --- | --- |
| `typecheck` | Exit 0 | verified-typecheck.log |
| `lint` | Exit 0 | verified-lint.log |
| `build` | Exit 0 | verified-build.log |
| `test` | 280 / 0 / 0 | verified-native.log |
| `test:unit` | 7 / 0 / 0 | stage5b-4.log |
| `test:integration` | 9 / 0 / 0 | stage5b-5.log |
| `test:security` | 55 / 0 / 0 | stage5b-6.log |
| `test:db` | 59 / 0 / 0 | final-4.log |
| `test:e2e` | 35 / 0 / 1 | final-5.log |
| `test:e2e:postgres` | 22 / 0 / 0 | final-6.log |
| `exec node --test tests/network-automation.test.ts tests/outlook-automation.test.ts tests/printer-automation.test.ts tests/synthetic-unlock.test.ts tests/unlock-harness-recovery.test.ts tests/synthetic-mailbox.test.ts tests/synthetic-handoff.test.ts` | 50 / 0 / 0 | verified-focused.log |

Logs are in `/tmp/aiit-stage5b.qF9eBh`. Counts overlap. The default browser run skipped the PostgreSQL-only mobile sign-in case, which passed in the PostgreSQL suite. Early iterations exposed a CLI release timeout, restored database incompatibility with the stricter rehearsal SMTP guard, and type inference errors in test state. The CLI now closes its input on release, managed recovery uses the existing mock transport, and the test state types are explicit. Final native, focused, typecheck and build runs passed. Hosted CI and Day 14 workloads were outside this verification.

## Failure injection and demonstrated behavior

- A controller started a managed office and completed a fictional unlock. A distinct controller could not acquire the live ownership lock.
- The original child process was killed after a mailbox write and before receipt persistence. A replacement process retained the office, epoch and operation, and verified that write after fencing the expired lease. The mailbox witness advanced only once.
- With current witnesses preserved, replacing either the directory file or the mailbox row with older valid state in the same epoch was denied. A queued diagnostic continued after takeover. An approval accepted after takeover stayed queued with no execution entitlement claimed.
- The current paused checkpoint restored to a staged clone. Migration checksum and application readback matched, the directory and mailbox evidence remained consistent, and sessions were absent. The restored office resumed in recovery-only mode.
- Missing authority, a mixed-generation live state, a modified backup artifact, a restore attempted while active, and a backup behind the current pointer were denied. Restore outcomes were audited.
- A signature-level simulation demonstrated why rolling back every trust anchor can preserve apparent authenticity. Complete cluster destruction and coordinated rollback with surviving off-host authority were outside the exercised cases.
- Network, Outlook, printer, fictional unlock, mailbox and existing unknown-execution IT disposition passed regression coverage.
