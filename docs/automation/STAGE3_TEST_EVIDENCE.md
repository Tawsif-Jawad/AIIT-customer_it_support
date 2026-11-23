# Stage 3 test evidence

Verification ran in a tracked-source archive overlaid with the Stage 3 source and linked to locally installed dependencies. The copy excludes the operational .env, data and unrelated untracked files. Node 26.8.1, pnpm 9.15.0, PostgreSQL 18.6 and installed Chromium were used. Commands ran with an allowlisted environment using `env -i`, PATH and HOME, and `TMPDIR=/tmp LC_ALL=C PG_BINDIR="$(pg_config --bindir)" DB_REQUIRED=true NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock AIIT_E2E_PORT=4178`. PostgreSQL and OIDC were disposable and bound to harness-owned loopback listeners.

Before implementation, `node --test tests/network-automation.test.ts` passed 10/10 on Stage 2. The completed source used `npm exec --offline --yes --package=pnpm@9.15.0 -- pnpm` followed by the arguments below.

| Arguments | Passed / failed / skipped | Log |
| --- | --- | --- |
| `typecheck` | Exit 0 | stage3-0.log |
| `lint` | Exit 0 | stage3-1.log |
| `build` | Exit 0 | stage3-2.log |
| `test` | 249 / 0 / 0 | stage3-3.log |
| `test:unit` | 7 / 0 / 0 | stage3-4.log |
| `test:integration` | 9 / 0 / 0 | stage3-5.log |
| `test:security` | 55 / 0 / 0 | stage3-6.log |
| `test:db` | 59 / 0 / 0 | stage3-7.log |
| `test:e2e` | 31 / 0 / 1 | stage3-8.log |
| `test:e2e:postgres` | 22 / 0 / 0 | stage3-9.log |
| `exec node --test tests/network-automation.test.ts tests/outlook-automation.test.ts` | 19 / 0 / 0 | stage3-10.log |

Logs are in `/tmp/aiit-stage3.x1jobW`, including `baseline-network.log`. Counts overlap. The default Chromium configuration skips one mobile sign-in test that requires the PostgreSQL browser mode. It passed there. Both runbook browser journeys passed in the default suite using separately provisioned PostgreSQL fixtures. An initial compiler check exposed inference of the empty synthetic KB fixture as never[]. The fixture now builds a typed replacement before import; final compiler and build checks succeeded. No hosted CI or Day 14 workloads were run.

## Verified results

- Network diagnostics still exercised healthy, faulted, recovered, unavailable, interrupted, and policy-denied cases.
- Outlook delivered all four approved topics and persisted source and version. Requester confirmation set the resolution timestamp; staff closure was denied. Rejection entered IT handling.
- Unapproved, altered, and revoked knowledge and unsupported requests routed to IT. Execution errors retried without guidance and eventually handed off. Disabled identities and high/critical cases never dispatched.
- Outlook admission and finalization rolled back on injected database failures. Competing workers produced a single claim. A replacement worker completed an interrupted attempt; stale and repeated finalization could not duplicate the ticket event.
- Chromium showed queued Outlook guidance, then the approved source and requester feedback action. The ticket had no resolution timestamp until the employee confirmed.
