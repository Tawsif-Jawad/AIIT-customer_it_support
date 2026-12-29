# Regression and staging verification

Tested the working tree based on `development` at `187ee3d02b1d6294241f12caad0503f772fd87b3`, with Node 26.8.1 and Homebrew PostgreSQL 18.6. The [source hashes](evidence/source-sha256.txt) identify this candidate and the separate SOCC files. No candidate commit was created. Existing uncommitted handover changes were preserved. The SOCC directory has no Git metadata.

```sh
verify() {
  env -i PATH="$PATH" HOME="$HOME" TMPDIR=/tmp LC_ALL=C PG_BINDIR=/opt/homebrew/opt/postgresql@18/bin "$@"
}
verify npm run build
verify npm run lint
verify npm test
verify npm run test:security
verify npm run test:db
verify npm run test:staging
verify env AIIT_E2E_PORT=4175 DB_REQUIRED=true npm run test:e2e -- --output=/tmp/aiit-reconcile-browser-verified
verify env AIIT_E2E_PORT=4176 npm run test:e2e:postgres -- --output=/tmp/aiit-reconcile-pg-verified
verify node docs/development-reports/autonomous-repair-reconciliation/evidence/verify-socc-reconciliation.mjs
# From the SOCC directory
verify npm test
```

| Check | Result |
| --- | --- |
| Type check, build and lint | PASS |
| Full Node suite, including integration and added recovery tests | 319 passed |
| Security | 55 passed |
| Disposable PostgreSQL database and runtime | 59 passed |
| Chromium suite, PostgreSQL automation cases enabled | 36 passed, 1 mode-specific skip |
| PostgreSQL Chromium suite | 22 passed, including the mode-specific skip |
| SOCC | 22 passed |
| Staging rehearsal | 1 passed, no skips |
| Integrated DNS | PASS, including dropped response, SOCC restart, recreated bridge, concurrent delivery, wrong association, version fence, success and failure |
| Browser validation of the corrected preview | PASS, employee saw the actual DNS notice and confirmed closure using the portal |

The first final Chromium run exposed asynchronous development sign-in writing its default email while the input was being edited. The field showed the same address twice. The default now stays in the identity selector and is used at submit time when the field is empty. A focused regression verifies that fallback and the full Chromium rerun passed.

The staging rehearsal used isolated TLS/OIDC, PostgreSQL and local SMTP, and restored its database snapshot. The existing simulated SMTP crash test can produce two acceptances for one durable job with the same Message-ID. This is consistent with one durable intent and retryable delivery.

No corporate infrastructure or live AI provider was used.
