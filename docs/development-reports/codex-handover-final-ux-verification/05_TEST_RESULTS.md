# Test results

Tested AIIT working tree based on `187ee3d02b1d6294241f12caad0503f772fd87b3` on macOS with Node 26.8.1, PostgreSQL 18, Chromium, disposable databases and loopback services. Commands below ran with an empty inherited environment and only the explicitly shown variables.

```sh
verify() {
  env -i PATH="$PATH" HOME="$HOME" LC_ALL=C TMPDIR=/tmp PG_BINDIR=/opt/homebrew/opt/postgresql@18/bin "$@"
}
verify npm run build
verify npm run lint
verify npm test
verify npm run test:security
verify npm run test:db
verify npm run test:staging
verify env AIIT_E2E_PORT=4175 DB_REQUIRED=true npm run test:e2e -- --output=/tmp/aiit-e2e-handover-verified
verify env AIIT_E2E_PORT=4176 npm run test:e2e:postgres -- --output=/tmp/aiit-pg-e2e-handover-verified
```

| Check | Result |
| --- | --- |
| Build and lint | PASS |
| Full Node suite, including integration and UX | 316 passed |
| Security suite | 55 passed |
| Database suite | 59 passed |
| Staging rehearsal | 1 passed |
| Browser with disposable PostgreSQL automation enabled | 35 passed, 1 mode-specific skip |
| PostgreSQL browser mode | 22 passed, including the mode-specific skip above |
| SOCC | 22 passed with `env -i PATH="$PATH" HOME="$HOME" LC_ALL=C TMPDIR=/tmp npm test` from the SOCC directory |
| Responsive QA | 15 viewport/surface combinations in English and Bangla |

The default run historically skipped the six PostgreSQL automation tests below unless `DB_REQUIRED=true`. The final automation-enabled run passed all six. The remaining synthetic sign-in case requires `AIIT_E2E_POSTGRES=true` and passed in the dedicated mode.

| Skipped under default flags | Required mode |
| --- | --- |
| employee sees fixture-backed diagnostic evidence and rejects a proposed recovery | Disposable PostgreSQL, `DB_REQUIRED=true` |
| printer queue evidence shows recovery and allows the requester to ask for IT | Disposable PostgreSQL, `DB_REQUIRED=true` |
| Outlook guidance shows its source and waits for employee confirmation | Disposable PostgreSQL, `DB_REQUIRED=true` |
| fresh scoped IT review closes an unknown investigation without changing the outcome | Disposable PostgreSQL, `DB_REQUIRED=true` |
| employee requests fictional mailbox, IT approves the bound address and readback verifies it | Disposable PostgreSQL, `DB_REQUIRED=true` |
| employee submits fictional unlock, scoped IT reviews exact action and verifies completion | Disposable PostgreSQL, `DB_REQUIRED=true` |
| synthetic office sign-in supports three fictional roles at mobile width | PostgreSQL browser mode, `AIIT_E2E_POSTGRES=true` |

Early runs without `LC_ALL=C` failed to start the macOS PostgreSQL fixture. The full suite also exposed an outdated footer VM test fixture that lacked browser URL and language globals. The test fixture now supplies those browser globals. Final runs used the isolated locale and updated test fixture.

No new commit was created. Review the tracked diff and the new localization file and reports alongside the separate SOCC source changes.
