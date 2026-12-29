# Milestone 10 acceptance report

**2 December 2026, Bangladesh time.** The isolated AIIT candidate is ready for a final demonstration rehearsal. Corporate pilot and production deployment remain gated.

## Candidate and scope

The protected Phase 5 tag remains at `66aef9d08f7b4d0a2a774b8ae63d16181e298f2e`. Branch `codex/m10-final-acceptance` carries the subsequent local tag `m10-rc.1`. Source change `7540d4d71299c9afdb4b48ce99f2e7973b6864cb` fixes a macOS path mismatch between `/tmp` and its physical path in the cold lab launcher and adds a standalone employee/CTO OIDC browser case. The actual PostgreSQL migration history and product runtime are unchanged. The Windows source ZIP is pinned to its prior package commit, `d48bd1070f78998dcd97d2e482e13974f0fdc6b7`. No main merge or deployment occurred.

| Acceptance area | Result |
| --- | --- |
| Standalone application | Local portal, isolated OIDC and PostgreSQL passed without a SOCC backend. Browser evidence covers employee guidance, requests and status, IT assignment, employee restrictions and CTO metrics, assets, SLA and approvals. The audit browser suite also covers notifications, escalation and ticket follow-up. Existing identities and services are local test identities and fixtures. |
| Five corporate workflows | Passed employee intake through signed job claim, sealed Windows-shaped result, employee explanation, and permissions/escalation boundaries. Advice distinguishes observation, uncertainty and follow-up. Real identity, network and Windows validation remain pending. |
| Continuous monitoring | Restored native arm64 Linux agent reconnected and returned a signed manifest with no employee browser open. Physical ENOSPC, unchanged protected sentinel and the retained incident/audit demonstrate persistence. Separate fixtures exercised autonomous investigation, offline handling, reconnect, sustained-sample filtering, deduplication, notification isolation and recovery. Fresh native fault creation, native offline timeout and verified post-repair recovery were outside this rehearsal. |
| Native Linux repair | Read-only restore passed. The signed manifest excluded both files for age, with 12,288 bytes free. Both retained time and native identity readbacks matched. The cloned guest was stopped and the original archive digest matched afterward. The active same-unit CTO and HIGH allowlist gates remain unmet. Zero native destructive repair dispatches. |
| Recovery verification | Lifecycle fixture tests exercise sealed independent mount/capacity measurements, threshold evaluation, recovery notification and uncertain/partial outcomes without a destructive retry. Native write capability and the protected sentinel are independently checked during the eventual authorized acceptance. |
| Gemini | Existing injected-provider application suites passed. Live remains default-off pending current project, free-tier quota, disabled billing and key association. Zero Gemini requests and retries, USD 0. |
| Windows | 32/32 manifest members, manifest coverage and outer ZIP checksum verified. Extracted source imports again passed with pinned dependencies on macOS. The authorized Windows 11 host and native notification/reboot/retirement evidence are outstanding. |
| Security | Internal source review and regression covered SBU roles and identities, CSP/CSRF/OIDC, enrollment and signed diagnostics, stale/replayed jobs, restricted terminal actions, self-approval, recovery authorization, prompt injection, notification isolation and audit records. No new confirmed critical issue found in the reviewed paths. No independent assessment or current hosted vulnerability verdict. Production checks still reject guarded PostgreSQL startup. |
| Shared availability | AIIT returned PostgreSQL `READY` and SOCC returned healthy v3.0.0. No shared configuration or process was changed. |

## Current regression

Use Node 26.8.1, PostgreSQL 18, local Chromium and the pinned pnpm 9.15.0. Set `PG_BINDIR` to the authorized PostgreSQL binaries. Reports below are generated in this milestone.

| Run | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: |
| [Serial Node/PostgreSQL regression](evidence/node.txt) | 450 | 0 | 0 |
| [Default Chromium](evidence/browser-default.txt) | 16 | 0 | 1 |
| [PostgreSQL Chromium](evidence/browser-pg.txt) | 30 | 0 | 0 |

The default skip is the synthetic-office sign-in configured for PostgreSQL. It passed under PostgreSQL. An earlier PostgreSQL Chromium run produced one artifact-teardown failure when another invocation shared Playwright's default output directory. The full final rerun used separate artifact paths and passed the affected reconciliation case. Blocked native and enterprise cases are above and excluded from regression counts.

```sh
TMPDIR=/tmp NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock node --test --test-concurrency=1 tests/*.test.ts
AIIT_E2E_PORT=14191 pnpm exec playwright test tests/e2e/{oidc,portal,terminal}.spec.ts --workers=1 --output=/tmp/aiit-m10-default-artifacts
AIIT_E2E_PORT=14192 AIIT_E2E_POSTGRES=true DB_REQUIRED=true pnpm exec playwright test tests/e2e/{audit,oidc,network-automation,outlook-automation,printer-automation,synthetic-mailbox,synthetic-unlock,unlock-reconciliation}.spec.ts --workers=1 --output=/tmp/aiit-m10-pg-artifacts
```

Additional local evidence includes [offline frozen install, Prisma generation, build and targeted lint](evidence/build.txt), [process startup and controlled shutdown smoke](evidence/services.txt), [production guard](evidence/unsupported-production.txt), [native restore and signed manifest](evidence/native.json), [checkpoint digest after shutdown](evidence/checkpoint-after.txt), [Windows integrity](evidence/windows-integrity.json) and [shared readiness](evidence/shared.json).

## Remaining owner actions

1. Schedule the final demonstration rehearsal with the employee, IT and CTO reviewers.
2. Name the pilot organization, IT operator, test user and device. Provide an authorized Windows 11 endpoint, or explicitly agree to a narrower supported pilot scope.
3. For Linux repair, initiate a separate session after **3 December 2026, 17:47:39.139 Bangladesh time**. Provide approved scope, independently provision a same-unit CTO and give separate owner dispatch authorization only after fresh evidence establishes eligibility.
4. For live Gemini, supply redacted same-project quota, billing and key metadata for independent verification and separately authorize the bounded trial. Keep the secret in its approved store.
5. For production, designate platform, identity and security owners. Approve integration access individually and agree operational, privacy and recovery acceptance criteria.

## Minimum engineering closure

Run the timed demonstration from the tagged source. Complete native Windows checks or document the narrowed pilot with monitored rollback. Complete the independent Linux recovery trial once authorized. For corporate production implement and qualify a supported guarded PostgreSQL/worker profile, ingress, secret rotation, backup/restore, fleet monitoring, approved enterprise integrations and security sign-off. Live AI and unvalidated repairs stay disabled until their separate gates close.

[Demonstration](FINAL_DEMONSTRATION_GUIDE.md) · [Release readiness](RELEASE_CANDIDATE_READINESS.md) · [Pilot checklist](CORPORATE_PILOT_ACCEPTANCE_CHECKLIST.md) · [Deployment](PRODUCTION_DEPLOYMENT_GUIDE.md) · [Completion matrix](FINAL_PROJECT_COMPLETION_MATRIX.md)
