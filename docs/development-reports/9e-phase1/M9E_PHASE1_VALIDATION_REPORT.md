# Milestone 9E Phase 1 validation

**Partial acceptance.** The Windows read-only storage pathway and Gemini evidence contract passed offline and disposable regression tests. Live Gemini and managed Windows acceptance require separate owner authorization or equipment.

| Area | Verdict |
|---|---|
| A. Gemini compatibility | Offline integration ready. The historical category/runbook mismatch is understood. New advisory validates known evidence and registered candidate aliases. |
| B. Structured output | Passed mocked and archived-pattern tests covering invalid JSON, missing or unexpected fields, enum violations, contradiction, uncertainty, refusal, rate limiting and unauthorized suggestions. Existing Gemini tests covered timeout and transport failure. |
| C. Live Gemini | Prepared. Zero requests. Confirm project, active model, free quota, privacy terms and two-request zero-spend authorization. |
| D. Windows agent | Source foundation complete for interactive provisioning and limited startup task. Signed SCM installer is pending. |
| E. Windows enrollment | Reuses the verified contracts and adds a protected-state bootstrap. Windows ACL, trust and reboot behavior require native acceptance. |
| F. Windows diagnostics | Fixed-volume JSON passed fixture validation. Other registry diagnostics need Windows-native qualification. |
| G. Windows background monitoring | Implemented for disk space. Timing, process cleanup and browser-closed behavior still need a Windows run. |
| H. Proactive detection | Storage path feeds the existing sustained and deduplicated incident engine. Fixture coverage only. |
| I. Windows investigation | Signed Windows-shaped fixture completed one allowed diagnostic and routed to IT without a repair candidate. |
| J. Windows desktop | Architecture prepared. Portal is the available channel. Actual Windows toast delivery remains open. |
| K. Standalone operation | Added paths use the standalone AIIT agent, API and notification code. Native SOCC-disabled acceptance remains open. |
| L. Regression/security | 45 bounded Node tests and 1 Chromium OIDC regression passed. No failures or skips. Build, typecheck and targeted lint passed. |
| M. Shared demo | Shared AIIT returned PostgreSQL READY and SOCC returned healthy. Claude’s trial at port 13971 was left untouched. |
| N. Deployment blockers | Managed Windows host, service and ACL qualification, enterprise trust setup, live-provider approval and data handling, and remaining platform diagnostics. |

The development worktree was created from `b0d041ebb9551ef0a63a2dca6bda39cc0a4e405a`, the preparation commit above integrated candidate `d461658`. Implementation commit `a442e22fb115ce0341118af68d65b4ced511056b` contains the exact changed product files: API `app.ts`, `endpoint-health.ts`, `proactive-investigation.ts`, `terminal-service.ts`; worker `agent-cli.ts` and `device-agent.ts`; shared registry and `windows-storage.ts`; Gemini transport and evidence-advisory modules; two Windows provisioning scripts; and three test files. No earlier lab was used for a new trial, no repair was executed, and no changes were merged or deployed. Node dependencies were reused from the local checkout.

## Reproduction

Run from the 9E worktree with Node 26, project dependencies, a local PostgreSQL toolchain and Chromium installed. See the [captured Node output](evidence/node-tests.txt), [build output](evidence/build.txt) and [browser output](evidence/browser.txt).

```sh
export TMPDIR=/tmp NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock
export PG_BINDIR=/opt/homebrew/opt/postgresql@18/bin
node --test --test-concurrency=1 tests/m9e-foundation.test.ts tests/gemini-evaluation.test.ts \
  tests/endpoint-health.test.ts tests/proactive-investigation.test.ts tests/security.test.ts tests/office-diagnostic-queue.test.ts
node --test --test-concurrency=1 \
  --test-name-pattern='^(Command Registry|Sanitization|Scenario 4 & Security|Scenario 5 & Live SSE|enrollment rechecks|Phase 5 HTTPS|Phase 6 Adversarial)' \
  tests/terminal-execution.test.ts tests/terminal-hardening.test.ts
./node_modules/.bin/playwright test tests/e2e/oidc.spec.ts --grep 'enterprise sign-in restores' --workers=1
npm run build
```

[Gemini findings](GEMINI_COMPATIBILITY_REPORT.md) · [Bounded live procedure](LIVE_GEMINI_ACCEPTANCE_PROCEDURE.md) · [Windows implementation](WINDOWS_AGENT_IMPLEMENTATION_REPORT.md) · [Native acceptance guide](WINDOWS_NATIVE_ACCEPTANCE_GUIDE.md) · [Corporate problem coverage](CORPORATE_IT_PROBLEM_COVERAGE_MATRIX.md) · [Roadmap](ROADMAP.md)
