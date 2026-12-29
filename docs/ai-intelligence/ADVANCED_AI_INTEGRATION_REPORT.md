# Advanced AI integration report

PR 20 was verified at 06a3d43b713da6a065e30f1614b903ca3127ce32. The advanced branch head be9f06622c9c362e162c72576ba9dcd26bbe169a descends from that exact revision. PR 22 at 359f6fd2b29943fcfb68fbeacacfe26500a19687 shared that merge base and integrated cleanly at 1e2cae5bc01f68c88c83b0ee465f0101cd5077d3. The exact runtime qualification source is 0f4bfe9da5a0e717dc69fca0672d6a2c00e834f7. The draft targets the PR 20 branch. [Draft PR 24](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/pull/24)

## Coordinated knowledge upgrade

Stop all old readers and writers during the upgrade, take and verify a backup, apply the additive migration and deploy the new readers before resuming service. Confirm approved global, own-unit and foreign-unit behavior with disposable fixtures. Populate scoped articles only after confirming every active reader applies the scope. Old binaries can expose these rows as global. Any rollback after scoped rows exist requires a patched reader or an authorized export and removal of scoped rows before old readers resume. Migration, restore and cross-SBU runtime behavior passed in disposable PostgreSQL.

## Integrated verification

- All 461 Node tests passed with zero failures and zero skips. The run included isolated PostgreSQL 18.6, OIDC, strict HTTPS production profile, signed endpoint evidence, Windows fixtures, worker recovery, notification flow and scoped repair approvals.
- Default Chromium profile finished with 41 passed, zero failures and eight profile-gated skips. The skips cover monitored-device, synthetic network, Outlook, printer, mailbox and unlock workflows and mobile synthetic-office OIDC.
- Build, typecheck, lint and dependency audit passed. Container gate failed after the confirmed upgrades.
- Shared availability is unavailable at readback. The preserved status script found its retained manifest missing and the three expected loopback listeners were absent. No restart or recovery action was taken.

## Acceptance status

| Area | Verdict |
|---|---|
| A. Container security | FAIL |
| B. Dependency security | PASS for the audited lockfile |
| C. Advanced intelligence integration | PASS for isolated source integration |
| D. English and Bangla diagnostic performance | PARTIAL, developer-authored corpus |
| E. Evidence-grounded reasoning | PARTIAL, signed-evidence regression and fixture grounding |
| F. Knowledge-base security | PASS for tested SBU scope and version tracking. Independent stale and conflict handling remains open. |
| G. Continuous monitoring reliability | PARTIAL, storage regressions and deterministic CPU/memory fixtures |
| H. Independent evaluation | Pack prepared. Held-out execution BLOCKED pending independent reviewer. |
| I. Integrated regression | Application suites passed locally. Image scan gate failed. |
| J. Home acceptance | Procedure ready. Execution on hold. |
| K. Shared environment | Unavailable at readback. |
| L. Corporate production | NO-GO. |

The Gemini boundary remains evaluation-only for this work. Existing tests exercise SBU enforcement, evidence-bound reuse, output validation, budget/fallback behavior and separation from repair authorization. No live telemetry, provider acceptance, native repair, home or corporate validation was performed.

Hosted quality, database, application tests and browser jobs all passed for the runtime candidate. Synthetic Keycloak smoke and Samba LDAPS federation passed. The current-image scan and Bookworm scan failed independently. [Application CI](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/47607869904) · [Synthetic infrastructure CI](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/47607869881)

The required browser configurations are the default full suite and the explicit PostgreSQL audit/OIDC subset. An exploratory all-spec run with the PostgreSQL flag returned 24 pass, seven skip and 18 connection-refused failures. That flag suppresses the default browser web server and leaves the default-only portal and terminal specs without a fixture listener. The default run passed those same workflows. This harness mismatch is excluded from application pass totals.

The repository-supported PostgreSQL Chromium audit/OIDC subset passed 24/24 with no skips, including the mobile synthetic-office sign-in. This used a disposable local fixture. The results are reported separately from the default Chromium run and the unsupported all-spec PostgreSQL invocation.
