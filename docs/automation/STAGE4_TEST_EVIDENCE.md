# Stage 4 test evidence

Tests ran in a tracked-source archive overlaid with Stage 4 and linked to installed dependencies. The verification copy excluded the active .env, operational data and unrelated local changes. Node 26.8.1, pnpm 9.15.0, PostgreSQL 18.6 and installed Chromium ran with an allowlisted environment. PATH and HOME were retained and the command set `TMPDIR=/tmp LC_ALL=C PG_BINDIR="$(pg_config --bindir)" DB_REQUIRED=true NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock`. Browser runs used harness-owned loopback ports 4180–4182. The known PostgreSQL locale workaround from previous stages was retained.

The Stage 3B baseline command `node --test tests/network-automation.test.ts tests/outlook-automation.test.ts tests/printer-automation.test.ts` passed 28/28 before editing. Completed-source checks used `npm exec --offline --yes --package=pnpm@9.15.0 -- pnpm` followed by the listed arguments.

| Arguments | Passed / failed / skipped | Log |
| --- | --- | --- |
| `typecheck` | Exit 0 | final-0.log |
| `lint` | Exit 0 | final-1.log |
| `build` | Exit 0 | final-2.log |
| `test` | 265 / 0 / 0 | native-final.log |
| `test:unit` | 7 / 0 / 0 | stage4-4.log |
| `test:integration` | 9 / 0 / 0 | stage4-5.log |
| `test:security` | 55 / 0 / 0 | stage4-6.log |
| `test:db` | 59 / 0 / 0 | stage4-7.log |
| `test:e2e` | 33 / 0 / 1 | final-3.log |
| `test:e2e:postgres` | 22 / 0 / 0 | final-4.log |
| `exec node --test tests/network-automation.test.ts tests/outlook-automation.test.ts tests/printer-automation.test.ts tests/synthetic-unlock.test.ts` | 35 / 0 / 0 | stage4-10.log |
| `exec playwright test synthetic-unlock.spec.ts --output /tmp/aiit-stage4.Lpj7jW/unlock-browser-results` | 1 / 0 / 0 | unlock-browser-final.log |

Logs are in `/tmp/aiit-stage4.Lpj7jW`. Counts overlap. The default Chromium suite skipped a PostgreSQL-only mobile sign-in test, which passed in the designated suite. The first focused test attempt detected that already-decided approvals are immutable at the database layer. The test was corrected to assert that guard and inject an entitlement mismatch separately. An initial full Chromium run found that the approval row omitted execution status after approval. The renderer and targeted assertion were corrected and Chromium was rerun. Hosted CI, real directory systems and Day 14 work were outside this verification.

## Verified results

- Scoped review rejected self-approval, cross-SBU staff, replay and every modified protected digest field, including the nested precondition. The HTTP path rejected caller targets. PostgreSQL rolled back a failed approval decision and its queue effect together.
- A single worker claimed an eligible entitlement, wrote the exact fictional target, independently read back its changed state and persisted a verified receipt. Competing, repeated and stale claims could not create another effect.
- Pending approval, rejection, expiry, cancellation, target mismatch, unknown version, disabled accounts and revoked reviewer grant produced no unlock. An already unlocked or nonexistent target produced no executable action.
- Pre-dispatch interruption recovered under a new lease. Response loss and receipt persistence failure after a synthetic write entered reconciliation on worker replacement. The journal proved the exact write and the target revision stayed at one. An unavailable fixture required manual review, and an injected timeout reconciled as no write with the locked state intact.
- Chromium exercised employee submission, scoped IT review, approval queue status and verified employee outcome. Network, Outlook and printer journeys passed.
