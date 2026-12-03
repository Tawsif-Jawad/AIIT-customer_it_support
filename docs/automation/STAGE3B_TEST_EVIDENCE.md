# Stage 3B test evidence

Verification used a tracked-source archive overlaid with Stage 3B and linked to installed dependencies. The copy excluded .env, operational data and unrelated local files. Node 26.8.1, pnpm 9.15.0, PostgreSQL 18.6 and installed Chromium ran in a clean environment. The environment retained PATH and HOME and set `TMPDIR=/tmp LC_ALL=C PG_BINDIR="$(pg_config --bindir)" DB_REQUIRED=true NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock AIIT_E2E_PORT=4179`. PostgreSQL and OIDC used harness-owned disposable loopback listeners.

Before editing, `node --test tests/network-automation.test.ts tests/outlook-automation.test.ts` passed 19/19 on Stage 3. Completed-source checks used `npm exec --offline --yes --package=pnpm@9.15.0 -- pnpm` with the arguments below.

| Arguments | Passed / failed / skipped | Log |
| --- | --- | --- |
| `typecheck` | Exit 0 | stage3b-0.log |
| `lint` | Exit 0 | stage3b-1.log |
| `build` | Exit 0 | stage3b-2.log |
| `test` | 258 / 0 / 0 | stage3b-3.log |
| `test:unit` | 7 / 0 / 0 | stage3b-4.log |
| `test:integration` | 9 / 0 / 0 | stage3b-5.log |
| `test:security` | 55 / 0 / 0 | stage3b-6.log |
| `test:db` | 59 / 0 / 0 | stage3b-7.log |
| `test:e2e` | 32 / 0 / 1 | stage3b-8.log |
| `test:e2e:postgres` | 22 / 0 / 0 | stage3b-9.log |
| `exec node --test tests/network-automation.test.ts tests/outlook-automation.test.ts tests/printer-automation.test.ts` | 28 / 0 / 0 | stage3b-10.log |

Local logs are in `/tmp/aiit-stage3b.3OS4iD`, including `baseline.log`. Counts overlap. The default Chromium configuration skipped one PostgreSQL-only mobile sign-in test, which passed in the PostgreSQL suite. All three automation browser journeys passed in the default suite using their own disposable PostgreSQL fixtures. Hosted CI and Day 14 stress work were outside this verification.

## Verified results

- Injected unreachable printer, confirmed queue failure, unobservable queue state and adapter timeout produced distinct results. An initial healthy or mismatched recovery result went to IT.
- Matched queue recovery carried the same printer ID and newer revision, waited for requester feedback and left the resolution timestamp empty until confirmation. Rejection returned the ticket to IT. Chromium displayed both observations and verified rejection.
- Database fault injection verified atomic intake and finalization. A worker stopped during observation and left an expirable claim. Two replacements competed for one claim. Late and repeated finalization could not duplicate ticket effects. Terminal recovery created one in-app notification intent.
- Cross-SBU and invalid targets, arbitrary tool and version changes, revoked identities, high/critical tickets, injected instructions and printer administration requests were rejected or routed to IT.
- Existing network and Outlook execution and browser workflows passed.
