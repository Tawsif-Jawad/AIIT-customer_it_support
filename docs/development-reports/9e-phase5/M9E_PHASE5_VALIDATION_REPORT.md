# Milestone 9E Phase 5 validation

**2 December 2026, Bangladesh time.** Cold restore passed. The isolated release candidate is ready for review and demonstration. Final native repair, production deployment and the remaining external acceptance gates are open. **Native destructive repair dispatches: 0.**

| Workstream | Verdict |
| --- | --- |
| A. Cold checkpoint restoration | Passed. Original digest, cloned ext4 and PostgreSQL identities, signed device identity, incident and notifications reconciled. |
| B. Native Linux repair readiness | Read-only prerequisites passed. Both files were too young. Next owner-initiated session must capture a fresh eligible manifest. |
| C. Independent approval | Blocked. Restored business unit has zero active CTOs and an empty HIGH allowlist. Owner go-ahead must precede final approval. |
| D. Live Gemini application acceptance | Blocked on independent current billing, model quota and key/project proof. Both workflows covered with injected transport. |
| E. External acceptance requests and expenditure | Zero Gemini calls, zero retries, USD 0. Zero corporate endpoint or integration requests. |
| F. Cannot sign in | Application path passed with endpoint fixture. Real account status and organization identity policies remain unverified. |
| G. DNS and connectivity | Application path passed with sealed fixture data. Corporate DNS and destination validation pending. |
| H. Slow computer | Application path passed. Follow-up can distinguish repeated pressure from a single sample. Sustained native fleet evidence pending. |
| I. Application and service failures | Application paths passed for bounded app errors and printer status. Native Windows validation pending. |
| J. Continuous endpoint monitoring | Linux low-storage detection, durability and deduplication passed. Additional native proactive alert classes and fleet tuning open. |
| K. Broader repair | Registry/inventory reviewed. Existing authorization and verification contracts retained. Native execution and app/VPN additions open. |
| L. Windows pilot packaging | Fixed missing agent runtime source. Outer digest, 32/32 files and extracted agent source import verified. |
| M. Native Windows | Blocked on an authorized Windows 11 endpoint. No VM or install was attempted. |
| N. Standalone AIIT | Core workflows exercised through a local portal, API, isolated OIDC, disposable PostgreSQL and agent paths with SOCC absent. Synthetic-office suites exercised separately. |
| O. Deployment preparation | Versioned local candidate and rollback instructions prepared. Runtime/profile and operations gates remain for production. |
| P. Security and regression | 450 Node tests passed. 44 Chromium runs passed, one configuration-specific case skipped and subsequently passed in the intended PostgreSQL profile. Build and targeted lint passed. Hosted security and independent acceptance remain open. |
| Q. Shared environment | Existing AIIT returned PostgreSQL readiness and SOCC returned healthy v3.0.0. No shared restart or configuration change. [Health readback](evidence/shared-health.json) |
| R. Completion | Demonstration candidate prepared. Functional real-device pilot and production require separate acceptance. |

## Source and evidence

Baseline `a2da5241744fd442064afbd7ca929718a307b83c`. Application and restore changes `884ec03bccce656495f3c0961a189fa101c0bc2c`. Windows bundle fix `d48bd1070f78998dcd97d2e482e13974f0fdc6b7`. The versioned release candidate adds the Phase 5 reports and evidence to that product tree.

- `apps/api/src/app.ts`, `apps/api/src/corporate-diagnostic-plan.ts` and `apps/web/public/portal.js` add same-unit staff requests for server-selected read-only follow-up, ticket-bound evidence and cooldowns. `tests/corporate-workflow.test.ts` tests normal employee and IT paths.
- `scripts/persistent-lab/restore.py` verifies and restores the private archive, restrictive extraction permissions and fixture ownership. The first extracted clone needed a mode correction before PostgreSQL would start. The corrected helper was subsequently exercised against the same immutable checkpoint in a second extraction smoke test.
- `scripts/windows/build-pilot-bundle.sh` adds the missing transitive agent source to the archive. The extracted dependency graph import ran on macOS. The native installation remains pending.

## Reproduce regression

The run used Node 26.8.1, PostgreSQL 18, Chromium and isolated ports. Set `PG_BINDIR` to your approved local PostgreSQL binaries. The installed app dependencies were used during test runs. A fresh exported source tree separately passed offline frozen installation with pnpm 9.15.0, Prisma generation and build.

| Suite | Passed | Failed | Skipped | Evidence |
| --- | ---: | ---: | ---: | --- |
| All top-level Node tests with serial concurrency | 450 | 0 | 0 | [Node](evidence/node-regression.txt) |
| Chromium OIDC, portal, terminal with default storage | 15 | 0 | 1 | [Default](evidence/browser-default.txt) |
| Chromium audit and OIDC on PostgreSQL | 23 | 0 | 0 | [PostgreSQL](evidence/browser-postgres.txt) |
| Chromium network, Outlook, printer, mailbox, unlock and reconciliation on PostgreSQL fixtures | 6 | 0 | 0 | [Synthetic fixture contracts](evidence/browser-fixtures.txt) |
| Clean frozen install, Prisma client, application build and targeted lint | Pass | 0 | 0 | [Clean build](evidence/frozen-install.txt) · [Build](evidence/build.txt) · [Lint](evidence/lint.txt) |

```sh
TMPDIR=/tmp NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock node --test --test-concurrency=1 tests/*.test.ts
AIIT_E2E_PORT=14176 pnpm exec playwright test tests/e2e/{oidc,portal,terminal}.spec.ts --workers=1
AIIT_E2E_POSTGRES=true AIIT_E2E_PORT=14176 pnpm exec playwright test tests/e2e/{audit,oidc}.spec.ts --workers=1
AIIT_E2E_POSTGRES=true DB_REQUIRED=true AIIT_E2E_PORT=14177 pnpm exec playwright test tests/e2e/{network-automation,outlook-automation,printer-automation,synthetic-mailbox,synthetic-unlock,unlock-reconciliation}.spec.ts --workers=1
```

The single expected skip was synthetic-office sign-in in default storage. It passed in PostgreSQL. Node evidence covers migrations, security, outbox, AI integration, prompt injection, endpoint enrollment, monitoring, deduplication, repair authorization and cleanup fixtures. Native read-only cold recovery is measured separately. Blocked acceptance items are listed in the verdicts and excluded from executed totals.

[Cold restore](COLD_CHECKPOINT_RESTORE_EVIDENCE.md) · [Linux acceptance checklist](NATIVE_REPAIR_TRIAL_READINESS.md) · [Gemini prerequisites](LIVE_GEMINI_ACCEPTANCE_PREREQUISITES.md) · [Corporate workflows](CORPORATE_IT_WORKFLOW_ACCEPTANCE.md) · [Deployment readiness](RELEASE_CANDIDATE_READINESS.md) · [Completion matrix](FINAL_PROJECT_COMPLETION_MATRIX.md)
