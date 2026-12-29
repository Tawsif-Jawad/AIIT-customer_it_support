# Milestone 9E Phase 3 validation

**Unified candidate ready for review. External acceptance remains partial.** Both reviewed development lines are present in one isolated branch. Gemini’s advisory is wired into the application behind a default-off deployment gate. Windows pilot source is packaged, and the original Linux repair trial is stopped.

| Area | Verdict |
|---|---|
| A. Unified candidate | Passed Git ancestry and build checks. Phase 2 already includes Claude’s preparation tree and bounded repair work. |
| B. Linux regression | Passed integrated automated and local diagnostic checks. Earlier native evidence remains historical. |
| C. Windows regression | Passed software fixtures and protocol coverage. Native Windows remains unverified. |
| D. Gemini runtime | Opt-in request and proactive-incident review implemented with verified evidence, SBU scoping, local validation, one invocation per scope, a bounded local process budget, deadline and fallback. Normal intake remains mock. |
| E. Mocked end to end | Passed actual application endpoint tests for ticket and incident review with injected provider transport. Requests excluded raw terminal output and identifying context. |
| F. Live readiness | Prepared for two newly authorized normal-path requests. Zero calls sent in this phase. |
| G. Corporate diagnostics | Evidence summaries for Windows DNS, TCP reachability, CPU/memory, service state and event counts. Added one bounded read-only Windows event diagnostic. |
| H. Cannot sign in | Signed-out and Ask AIIT guidance added. Enterprise account-state inference remains gated by authoritative connectors. |
| I. Windows pilot | Unsigned source ZIP and deployment guide available. Separate authorized host and TLS backend required. |
| J. Desktop security | Provisioned SID checked at notification time and stale outbox excluded. Real session, ACL, reassignment and toast acceptance pending. |
| K. Proactive monitoring | Integrated tests passed existing lifecycle and recovery. Gemini invokes only from review surfaces. |
| L. Employee, IT, CTO | Chromium portal, OIDC and IT terminal workflows tested. Provider mode exercised through the application API fixtures. |
| M. Repair security | Integrated authorization and repair safety fixtures passed. Retained lab remained read-only. No native dispatch or repair approval performed. |
| N. PostgreSQL | Disposable PostgreSQL worker, migration-backed tests, persistence, replay and authorization regressions passed. No migration added by Phase 3. |
| O. Integrated suite | 443 Node/PostgreSQL tests passed, zero failed or skipped. Chromium passed 15 with one mode-dependent skip, then passed the skipped PostgreSQL case separately. Build and targeted lint passed. |
| P. Shared demos | AIIT returned READY with PostgreSQL and SOCC returned healthy. |
| Q. Deployment blockers | Managed Windows environment, authoritative identity/SID binding, enterprise connectors, newly authorized Gemini acceptance and durable distributed budget for production. |

[Node/PostgreSQL output](evidence/node-postgres-tests.txt) · [Chromium output](evidence/browser-tests.txt) · [PostgreSQL browser replay](evidence/postgres-browser.txt) · [Build](evidence/build.txt)

## Commits and changed files

- Integrated baseline `e4aad3c43d53bfb1fec818951e2098c092371ced`, with Phase 2 implementation `84b262fbb363f791c7c3f7e7f7d9635b9d897f5b`, Claude integration preparation `b0d041ebb9551ef0a63a2dca6bda39cc0a4e405a` and scoped policy `d461658` in its ancestry.
- Phase 3 implementation `4cf5ca63e8f0fe05663a224221ee4c7004f296b9`. Changed API app, PostgreSQL scope, evidence runtime and corporate evidence modules. Updated Ask AIIT, Device Health, sign-in help, Windows diagnostics registry and parser, Windows notifier scripts and the bundle generator. Added the evidence-runtime regression test. Reports and both roadmaps accompany the implementation.

## Reproduce

From the isolated worktree with Node 26, project dependencies, Chromium and disposable PostgreSQL tools available:

```sh
export TMPDIR=/tmp NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock
export PG_BINDIR=/opt/homebrew/opt/postgresql@18/bin
node --test --test-concurrency=1 tests/*.test.ts
AIIT_E2E_PORT=14174 ./node_modules/.bin/playwright test tests/e2e/{oidc,portal,terminal}.spec.ts --workers=1
AIIT_E2E_POSTGRES=true ./node_modules/.bin/playwright test tests/e2e/oidc.spec.ts --grep 'three fictional roles' --workers=1
npm run build
```

[Integration and Linux lab](UNIFIED_AIIT_INTEGRATION_REPORT.md) · [Live Gemini procedure](GEMINI_RUNTIME_ACCEPTANCE_PROCEDURE.md) · [Windows deployment guide](WINDOWS_PILOT_DEPLOYMENT_GUIDE.md) · [Problem coverage](CORPORATE_IT_PROBLEM_COVERAGE_MATRIX.md) · [Roadmap](ROADMAP.md)
