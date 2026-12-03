# 08 — Regression and test report

> **Update, 3 December 2026 (afternoon):** after merging the latest release candidate and the dependency fix, the integrated head was re-tested with PostgreSQL 16. The results are 448 / 451 unit tests passing, with only the 2 host-dependent terminal tests failing, as on the base. The browser suite has 38 passing, PostgreSQL and OIDC browser mode 24 / 24, reconciliation 1 / 1, and the audit is clean. See [12](12_INTEGRATION_AND_RELEASE_REPORT.md). The tables below are the first-pass results.

Environment:
- an isolated cloud container with Node 26.8.1 (the version `package.json` requires) and pnpm 9.15.0 (`--frozen-lockfile`)
- Playwright 1.65 with Chromium
- the Prisma client generated locally with `npm run db:generate`

No live AI provider was called, no endpoint repair ran, and nothing ran on a real company device.

## Like-for-like comparison

| Suite | Release candidate `64e546f` | This branch |
| --- | --- | --- |
| `npm test` (unit and integration) | 351 tests: 322 pass, 4 fail, 25 skipped | 351 tests: 322 pass, 4 fail, 25 skipped |
| `npx playwright test` (browser) | 41 tests: 34 pass, 7 skipped | 44 tests: 37 pass, 7 skipped |
| `npm run lint` | pass | pass |
| `npm run build` (typecheck and module verification) | pass once the Prisma client is generated | pass |

The same 4 unit failures occur on both commits. Each needs infrastructure this container does not have:
1. disposable PostgreSQL mailbox journey (needs a local PostgreSQL)
2. authenticated external SMTP submission (needs PostgreSQL and SMTP)
3. terminal execution "Scenario 1, 2, 3 & 6" (needs the native terminal-execution fixture)
4. terminal "Reliability: timeouts, process-tree termination…" (same fixture)

The 7 skipped browser tests are the Postgres-mode audit spec and the OIDC specs. They need `AIIT_E2E_POSTGRES=true` with a local PostgreSQL and an OIDC fixture.

## Tests added or changed

### New browser tests (`tests/e2e/portal.spec.ts`)

- The home composer starts an Ask AIIT conversation that asks one follow-up question at a time. The test also checks that the employee sees 4 navigation items and no staff metrics.
- Device health never reports a healthy device without monitoring data.
- Reduce motion is a persistent account setting, and the account menu closes with Escape and returns focus.

### Navigation helpers (`tests/support/navigation.ts`)

- `openView` opens a view the way a person would: from the sidebar, the account menu, or Home.
- `signOut` uses the account menu.

The specs now use these helpers instead of clicking buttons that are deliberately no longer in the employee sidebar.

### Changed assertions

| Spec | Change | Why |
| --- | --- | --- |
| `audit.spec` | "Retry health" becomes "Retry connection" | Plain-language rename |
| `audit.spec` | The assistant context label "Waiting for IT support" | New employee wording |
| `audit.spec`, `portal.spec` | Customers no longer have an Equipment view: the test asserts the button is hidden | Customers have no managed equipment, and the API scope is unchanged |

No assertion about authorization, data or API behaviour was relaxed.

### Unit test change

`tests/recovery.test.ts` checks that the AIIT name renders without JavaScript. The brand badge keeps the exact markup and is hidden visually with CSS.

### Test harness change (`scripts/e2e-server.ts`)

- **Problem:** every browser journey shares one loopback address. With 3 more tests, the suite crossed the default 250 requests a minute for that address, and a late spec received HTTP 429.
- **Fix:** the disposable harness now sets `API_RATE_LIMIT ??= '1000'`.
- **What is unchanged:** production defaults, the limiter itself and its unit tests.
- **Per-person cost:** for one person, a sign-in now costs at most 2 more API reads than before (see [09](09_PERFORMANCE_ASSESSMENT.md)).

## Issues found and fixed during verification

1. **Account menu could close by itself.** Background refreshes re-rendered the account menu and closed it between two clicks. The fix renders the menu once per person and language and keeps it open when the page refreshes.
2. **Overflow at 320–768 px.** The equipment and approvals tables, the request detail file input and the equipment form grids scrolled the page sideways. All are fixed. See [07](07_ACCESSIBILITY_ASSESSMENT.md).
3. **Unnamed equipment form fields.** Equipment form fields had no accessible names. They now have them.
4. **Repeated reads on Home.** Moving between views reread the same summaries. A 5–15 s shared read cache now serves them, keyed by user and session and cleared on sign-out. Full views always load fresh data.

## Blocked or partially verified journeys

| Journey | Status | Why |
| --- | --- | --- |
| Device health with a real monitored device (Everything looks good, Needs attention, Fix in progress) | **Not exercised end to end** | The browser harness has no enrolled agent that reports storage samples. The test covers the truthful "Monitoring unavailable" and "No managed device" paths. The other states are mapped directly from API states in `deviceHealthState`. |
| Enterprise OIDC sign-in, Postgres-mode audit journeys, mobile OIDC | Skipped | They need an OIDC provider and PostgreSQL. They were skipped on the baseline as well. |
| SOCC workstation embed inside the real SOCC window | Partially verified | `tests/workstation-embed.test.ts` passes, and the layout was checked by applying the embed stylesheet in a browser. The full `verify-workstation-browser.ts` needs the separate SOCC checkout. |
| Live AI answers in Ask AIIT | Not run (by instruction) | Ask AIIT uses the configured deterministic provider. No live provider calls were made. |
| Autonomous or approved endpoint repair | Not run (by instruction) | Repairs remain approval-gated, and none were executed. |
| Screen-reader pass and usability testing with real employees | Pending | It needs people. See [10](10_KNOWN_LIMITATIONS.md). |
