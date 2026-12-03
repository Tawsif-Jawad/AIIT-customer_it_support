# Milestone 10 release candidate readiness

Local tag **`m10-rc.1`** identifies the reviewed source and this evidence. Runtime and test changes are in `7540d4d71299c9afdb4b48ce99f2e7973b6864cb`, based on preserved `m9e-phase5-rc.1` at `66aef9d08f7b4d0a2a774b8ae63d16181e298f2e`. Only the fixture launcher and standalone OIDC browser coverage changed. There are no product migration or Windows ZIP changes.

| Level | Verdict |
| --- | --- |
| Isolated demonstration and review | Ready to rehearse with tagged source, local deterministic advice, isolated identities and independently identified native or fixture output. |
| Functional corporate pilot | Pending authorized users and host, Windows native acceptance or owner-approved limited device scope, named operator and scoped operational qualification. |
| Corporate production | Blocked. The actual production PostgreSQL entrypoint refuses startup. Real identity/mail integrations, owned production profile, operational qualification and independent security review remain open. |

Use the [deployment guide](PRODUCTION_DEPLOYMENT_GUIDE.md) and the prior [release baseline](../9e-phase5/RELEASE_CANDIDATE_READINESS.md). For rollback in the isolated profile, quiesce writers and return to the preserved Phase 5 tag using a verified compatible database snapshot. Preserve audit history and review uncertain jobs before reopening intake. No public deployment or main merge occurred.

## Follow-up candidate `m10-rc.2` — 3 December 2026

Local tag `m10-rc.2` identifies tested source `bb05ae8bdec42929b282c508f817c58977c87565` on `codex/m10-runtime-qualification`. The documentation and evidence follow in a separate commit. The prior annotated tag `m10-rc.1` still resolves to `64e546f40e0a97a65c4c3be991df4ac0d5cef055`. There was no main merge or public deployment.

| Area | Verdict |
| --- | --- |
| A. Production PostgreSQL startup | **Blocked.** API and worker still reject the unsupported profile. Implicit production JSON now fails closed. |
| B. Durable application persistence | **Passed for exercised isolated paths.** Auth, tickets and linked data, approvals, workers and monitoring state have regression and restart evidence. |
| C. Database migration compatibility | **Passed in isolation.** All 24 migrations, populated initial schema upgrade preserving identifiers, Prisma schema parity, and already-current restored schema. Managed production PostgreSQL remains outside qualification. |
| D. Worker reliability | **Passed for tested jobs in isolation.** Duplicate delivery, stale claims, interrupted writes, concurrent SLA escalation, uncertain outbox and synthetic restart. Supported rehearsal topology uses one API and one worker. |
| E. Backup and restoration | **Passed in isolation.** 136 ms to dump and verify the catalog and digest; 384 ms for separate restore. All 37 table digests and counts matched. Restored API, portal and worker operated after controlled restart. |
| F. Production security configuration | **Partial.** Unsupported startup fails closed. Positive credentialed production DB, mandatory OIDC, production mail policy, secret rotation and independent security review remain open. |
| G. Standalone production-mode operation | **Blocked.** Standalone isolated API, worker and portal passed without SOCC. |
| H. Final demonstration rehearsal | **Partial.** Isolated browser flows and recorded native fallback covered technical segments. Fresh native readback and a timed stakeholder run remain open. |
| I. Native Linux repair readiness | **Pending.** The persistent checkpoint is preserved. Fresh evidence, recovery feasibility, HIGH allowlist, independent same-unit CTO approval and separate owner dispatch authorization are outstanding. |
| J. Gemini application acceptance readiness | **Pending.** Owner verification of same-project billing, model quota, key mapping and separate authorization is required. Keep live integration disabled. |
| K. Native Windows readiness | **Package verified, native acceptance pending.** All 32 file checks passed. Windows 11 operation needs an authorized endpoint. |
| L. Integrated regression | **Passed in isolated profiles.** Node/PostgreSQL 450 passed, 0 failed, 0 skipped. Chromium default 16 passed, 0 failed, 1 expected skip. Chromium PostgreSQL 30 passed, 0 failed, 0 skipped, including the default-profile skip. |
| M. Shared demonstration availability | **AIIT and default SOCC responded.** AIIT API and portal returned 200, and local SOCC on 7070 returned healthy. Historical listeners on 13963 and 13964 were unavailable on this host. Shared services were left untouched. |
| N. Functional corporate pilot | **Pending.** Needs stakeholder approval of organization, operator, users, device scope and Windows acceptance or a deliberately narrowed pilot. |
| O. Corporate production deployment | **Blocked.** Requires supported runtime, platform qualification, enterprise integration permissions and security sign-off. |

The first sanitized runs omitted `LC_ALL` and hit the Homebrew PostgreSQL startup failure. The affected candidate runs each recorded 326 Node passes and 25 harness-triggered failures and 30 Chromium PostgreSQL setup failures. Clean reruns with `LC_ALL=C` produced the results above. Offline frozen install, generation, build and targeted lint passed. No browser defect requiring a UI change was confirmed in the passing runs. [Candidate execution summary](evidence/rc2-execution-summary.txt)

## Owner actions

1. Name the pilot unit, employee, operator and independent CTO. Authorize the Windows 11 endpoint or agree on a narrower pilot, then schedule the timed demonstration.
2. For Linux, preserve the cold checkpoint. After legitimate eligibility and fresh verification, authorize dispatch separately only if the independent CTO, policy and feasibility gates are satisfied.
3. In Google AI Studio select the intended project, verify Free Tier and check the same project in Cloud Billing. On Rate Limit, verify active quota and available headroom for the approved `gemini-3.5-flash-lite` model. On API Keys, compare the key metadata and project number with the approved secret reference. Keep key material in its secret store. Separately authorize the [bounded two-request procedure](../9e-phase3/GEMINI_RUNTIME_ACCEPTANCE_PROCEDURE.md) only after the [redacted project evidence](../9e-phase5/LIVE_GEMINI_ACCEPTANCE_PREREQUISITES.md) is complete. [Google billing](https://ai.google.dev/gemini-api/docs/billing) · [Google rate limits](https://ai.google.dev/gemini-api/docs/rate-limits) · [Google key management](https://ai.google.dev/gemini-api/docs/api-key)
4. Designate platform, identity, DBA and independent security owners for production qualification and approve integration targets individually.

Native destructive repair dispatches **0**. External Gemini requests **0**. Gemini retries **0**.
