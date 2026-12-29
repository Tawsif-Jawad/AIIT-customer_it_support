# Stage 5 test evidence

Verification used a clean tracked-source archive with Stage 5 changes overlaid and locked dependencies linked. The archive excluded .env, operational data and unrelated files. Node 26.8.1, pnpm 9.15.0, PostgreSQL 18.6 and Chromium ran in an allowlisted environment. It retained PATH and HOME and set `TMPDIR=/tmp LC_ALL=C PG_BINDIR="$(pg_config --bindir)" DB_REQUIRED=true NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock AIIT_E2E_PORT=4184`. All listeners and data were owned by disposable fixtures. The clean startup probe without LC_ALL reproduced the PostgreSQL startup failure. The checked runs used LC_ALL=C.

Before editing, `node --test tests/network-automation.test.ts tests/outlook-automation.test.ts tests/printer-automation.test.ts tests/synthetic-unlock.test.ts tests/unlock-harness-recovery.test.ts` passed 40/40. Final commands used `npm exec --offline --yes --package=pnpm@9.15.0 -- pnpm` followed by the listed arguments.

| Arguments | Passed / failed / skipped | Log |
| --- | --- | --- |
| `typecheck` | Exit 0 | stage5-0.log |
| `lint` | Exit 0 | stage5-1.log |
| `build` | Exit 0 | stage5-2.log |
| `test` | 278 / 0 / 0 | stage5-3.log |
| `test:unit` | 7 / 0 / 0 | stage5-4.log |
| `test:integration` | 9 / 0 / 0 | stage5-5.log |
| `test:security` | 55 / 0 / 0 | stage5-6.log |
| `test:db` | 59 / 0 / 0 | stage5-7.log |
| `test:e2e` | 35 / 0 / 1 | stage5-8.log |
| `test:e2e:postgres` | 22 / 0 / 0 | stage5-9.log |
| `exec node --test tests/network-automation.test.ts tests/outlook-automation.test.ts tests/printer-automation.test.ts tests/synthetic-unlock.test.ts tests/unlock-harness-recovery.test.ts tests/synthetic-mailbox.test.ts` | 48 / 0 / 0 | stage5-10.log |

Logs are in `/tmp/aiit-stage5.OalJOq`. Counts overlap. The default Chromium suite skipped a PostgreSQL-only mobile sign-in case, which passed in the dedicated suite. An early typecheck rejected the fixture account interface at the Prisma JSON boundary. The final typecheck and build passed after the conversion was confined to that boundary. Hosted CI and Day 14 workloads were outside this verification.

## Verified results

- The employee, authorized reviewer and worker completed the fictional mailbox workflow. The receipt matched the derived address and stable mailbox ID against separate readback. Chromium verified the bound address during approval and the employee-facing outcome.
- Atomic admission and finalization failures rolled back application effects. Pending approval, rejection, expiry, invalid binding, unknown version, revoked reviewer, replay, unsupported requests, foreign-SBU reviewer and non-designated reviewer could not provision. Caller-selected targets and addresses were rejected.
- An unrelated accepted operation already owned the account mailbox when a second claimed action attempted execution. The second run remained unknown and produced no journal entry or second mailbox.
- Lost response and failed receipt persistence reconciled after retained PostgreSQL and harness restart without replay. Before-write interruption and a timeout reconciled as verified no-write only with matching original evidence.
- Restoring an older valid snapshot under the same epoch and deleting the snapshot with the witness intact both preserved uncertainty. Independent IT could close the stale-snapshot investigation as unresolved without modifying execution evidence.
- All four previous runbooks and Stage 4B recovery passed native regression coverage and browser journeys.
