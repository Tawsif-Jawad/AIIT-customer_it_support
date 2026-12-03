# Stage 4B test evidence

Verification used a tracked-source archive with Stage 4B source overlaid and local dependencies linked. The copy excluded .env, operational data and unrelated local files. Node 26.8.1, pnpm 9.15.0, PostgreSQL 18.6 and Chromium ran in an allowlisted environment. The commands retained PATH and HOME and set `TMPDIR=/tmp LC_ALL=C PG_BINDIR="$(pg_config --bindir)" DB_REQUIRED=true NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock AIIT_E2E_PORT=4183`. All endpoints were harness-owned loopback listeners.

The baseline `node --test tests/network-automation.test.ts tests/outlook-automation.test.ts tests/printer-automation.test.ts tests/synthetic-unlock.test.ts` passed 35/35 before editing. Completed-source checks used `npm exec --offline --yes --package=pnpm@9.15.0 -- pnpm` with the following arguments.

| Arguments | Passed / failed / skipped | Log |
| --- | --- | --- |
| `typecheck` | Exit 0 | stage4b-0.log |
| `lint` | Exit 0 | stage4b-1.log |
| `build` | Exit 0 | stage4b-2.log |
| `test` | 270 / 0 / 0 | stage4b-3.log |
| `test:unit` | 7 / 0 / 0 | stage4b-4.log |
| `test:integration` | 9 / 0 / 0 | stage4b-5.log |
| `test:security` | 55 / 0 / 0 | stage4b-6.log |
| `test:db` | 59 / 0 / 0 | stage4b-7.log |
| `test:e2e` | 34 / 0 / 1 | stage4b-8.log |
| `test:e2e:postgres` | 22 / 0 / 0 | stage4b-9.log |
| `exec node --test tests/network-automation.test.ts tests/outlook-automation.test.ts tests/printer-automation.test.ts tests/synthetic-unlock.test.ts tests/unlock-harness-recovery.test.ts` | 40 / 0 / 0 | stage4b-10.log |

Logs are in `/tmp/aiit-stage4b.1BGOTQ`. Counts overlap. The PostgreSQL-only mobile sign-in test was skipped in the default Chromium suite and passed in the dedicated suite. The first focused restart run hit the retained database's login limit. The test now reuses its same-epoch reviewer session. A subsequent concurrent disposition test exposed a serialization conflict reported as HTTP 500. The route now preserves the existing transaction conflict mapping, and the final test observed one HTTP 201 and one HTTP 409. Hosted CI and Day 14 workloads were not run.

## Verified recovery and review

- The tests reopened the durable journal from a separate process, stopped all office components and PostgreSQL, and restarted against retained data. Verified receipts, epoch and revision survived.
- Loss of a successful write response and the worker lease triggered reconciliation after a retained restart. The journal established success without another unlock.
- A temporary outage performed bounded reads and then established no write after the original authority returned. Replacing a lost journal produced an unknown outcome even after a separate action unlocked the replacement account.
- Employee, customer, cross-SBU IT, original approver, disabled identity, stale session, stale version and attempted false-success acknowledgment were denied. A fresh independent IT user could record one immutable operational disposition. The unknown receipt and run outcome remained unchanged.
- Chromium exercised scoped review, the unknown evidence display and a successful unresolved disposition. Network, Outlook, printer and fictional unlock browser journeys passed.
