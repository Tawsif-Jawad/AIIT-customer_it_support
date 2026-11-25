# Browser and regression evidence

The existing branch is `development`, based on `187ee3d02b1d6294241f12caad0503f772fd87b3`. The work is local and uncommitted. The earlier autonomous repair changes are preserved. Browser testing used an isolated PostgreSQL preview and a separate disposable JSON fixture for the customer and seeded equipment journeys.

- [Before home](screenshots/before-employee-home.png), [after home](screenshots/after-employee-home.png), [after Bangla mobile](screenshots/after-bn-390.png) and [after Bangla tablet](screenshots/after-bn-768.png) show the tested surfaces. The before captures include the observed missing-draft problem.
- [Before assistant](screenshots/before-assistant.png) and [after assistant](screenshots/after-assistant.png) show the new follow-up path. The [request matrix](02_EMPLOYEE_JOURNEYS.md) links all 23 request screenshots.
- [Customer and equipment evidence](evidence/customer-equipment.json) includes a Bangla customer request, no customer access to employee equipment, employee receipt acknowledgment, and submission of new, return and damaged equipment requests. A request submission does not perform a physical handover or return.
- [Autonomous employee journey](evidence/autonomous-employee-journey.json) records successful DNS recovery, a visible notice, opening the matching request, both response choices and actual closure using the requester UI. The [integrated regression](evidence/autonomous-regression.json) covers failed readback, duplicate delivery, privilege checks, restart and employee rejection. Existing browser coverage exercises the scoped IT and CTO handoff.

For regression commands, run the following from the AIIT workspace. The SOCC test and staging commands continue to use loopback fixtures.

```sh
verify() {
  env -i PATH="$PATH" HOME="$HOME" TMPDIR=/tmp LC_ALL=C PG_BINDIR=/opt/homebrew/opt/postgresql@18/bin "$@"
}
verify npm run build
verify npm run lint
verify npm test
verify npm run test:security
verify npm run test:db
verify env AIIT_E2E_PORT=4180 DB_REQUIRED=true npm run test:e2e -- --output=/tmp/aiit-usability-e2e-verified
verify env AIIT_E2E_PORT=4181 npm run test:e2e:postgres -- --output=/tmp/aiit-usability-pg-verified
verify npm run test:staging
verify node docs/development-reports/autonomous-repair-reconciliation/evidence/verify-socc-reconciliation.mjs
```

| Check | Result |
| --- | --- |
| Build, type check and lint | PASS |
| Full Node suite | 319 passed |
| Security | 55 passed |
| Database | 59 passed |
| SOCC from the SOCC directory with `npm test` | 22 passed |
| Chromium with disposable PostgreSQL automation enabled | 37 passed, 1 mode-specific skip |
| PostgreSQL Chromium | 22 passed, including the mode-specific skip |
| Staging rehearsal | 1 passed |
| Integrated DNS and requester UI | PASS |
| Employee, customer and equipment browser samples | PASS |

The [keyboard and form sample](evidence/mobile-keyboard.json) verified six combinations across the requested screen sizes and languages. Tab reached Review request, Enter opened the form, focus moved to the first missing field, and the typed text remained present. The request form had no horizontal overflow in any tested combination. [English mobile form](screenshots/after-form-en-390.png) · [Bangla mobile form](screenshots/after-form-bn-390.png)

The initial browser runs identified an assertion still expecting the old English equipment empty state. The assertion now verifies the replacement wording and continues to exercise the role restrictions.

## Reproduce the employee sample

Start a new [isolated preview launcher](evidence/start-employee-preview.mjs) using the same environment above and unused preview ports, then run the [walkthrough](evidence/employee-walkthrough.mjs) from the workspace. The live preview contains fictional verification data. Browser scripts write evidence files and screenshots under this report directory. The baseline artifacts predate the usability corrections.
