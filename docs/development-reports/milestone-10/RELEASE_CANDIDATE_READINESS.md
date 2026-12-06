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

## Candidate `m10-rc.3` — 3 December 2026

The source commit is listed in the [production profile qualification](PRODUCTION_PROFILE_QUALIFICATION.md). This tag covers restricted production-mode operation on one host. The `m9e-phase5-rc.1`, `m10-rc.1` and `m10-rc.2` tags remain at their prior commits. Corporate production deployment and external integrations require separate approval and qualification.

| Area | Verdict |
| --- | --- |
| A. Credentialed PostgreSQL | **Passed.** SCRAM fixture, separate migration and runtime roles, verified positive and negative credentials, and no runtime DDL or audit rewrites. |
| B. Database certificate and hostname | **Passed.** Trusted CA and correct identity accepted, untrusted CA and wrong identity rejected. |
| C. Mandatory OIDC | **Passed on isolated public PKCE client.** Positive mapped roles, negative token claims and signature, logout revocation, development login rejected. |
| D. HTTPS ingress | **Passed on loopback.** Trusted edge, enforced proxy hops, CSP, HSTS, secure cookies and agent connectivity. |
| E. Worker policy | **Passed for single-worker scope.** Duplicate startup refused, restart and database interruption recovery passed; existing lease and retry regression passed. |
| F. Mail and notification policy | **Passed for explicit external mail disabled.** Portal and agent notifications retained. Authorized SMTP remains outside the production profile. |
| G. Supported production-mode startup | **Passed on `single-host-v1`.** API, portal and worker ready without SOCC. |
| H. Insecure configuration rejection | **Passed.** Includes legacy JSON, insecure OIDC, blocked certificates, proxy settings, mock/SMTP mail and live AI flags. |
| I. Operational recovery | **Passed in isolation.** Verified migration state, separate restore with nine matching table digests, service and DB restart, and database credential and leaf certificate rotation. |
| J. Standalone application acceptance | **Passed for exercised paths.** Production HTTPS workflow test and isolated browser regression. Identity and synthetic endpoint evidence came from fixtures. |
| K. Native Linux repair | **Fresh read-only acceptance passed.** Actual repair remains pending. The new manifest still excluded both files for age; no recovery was projected. |
| L. Gemini application acceptance | **Pending.** Same-project owner verification and separate authorization required. |
| M. Windows pilot | **Package verified 32/32.** Native Windows 11 execution remains pending. |
| N. Timed demonstration | **Technical rehearsal passed.** Stakeholder participation remains open. The native evidence was fresh this session. |
| O. Integrated regression | **Passed.** Node/PostgreSQL 451 passed, 0 failed, 0 skipped. Default Chromium 16 passed, 0 failed, 1 expected skip. PostgreSQL Chromium 30 passed, 0 failed, 0 skipped. See the [execution summary](evidence/rc3-execution-summary.txt). |
| P. Shared service availability | **AIIT and SOCC healthy on checked local endpoints.** Shared services were not restarted or reconfigured. |
| Q. Functional corporate pilot | **Pending.** Requires named pilot participants and approved endpoint, ingress and identity scope. |
| R. Corporate production | **Not authorized.** Enterprise integrations, broader operation and independent security review remain open. |

An intermediate run had one failure because the old test expected to open the JSON API in production. The final candidate checks for refusal before any store opens, and the production HTTPS test verifies that development routes cannot sign in. The complete release rerun passed.

### Minimum owner actions

1. Name the pilot unit, employee, IT operator and independent CTO. Schedule the timed stakeholder walkthrough and authorize a Windows 11 endpoint or agree to a narrower scope.
2. After **3 December 2026, 17:47:39.139 Bangladesh time**, require a fresh eligible signed manifest and verified recovery feasibility. Set the applicable HIGH allowlist and obtain independent same-unit CTO approval before separately authorizing any dispatch. Require independent post-repair verification.
3. In AI Studio Projects confirm the intended project and billing tier. Verify the linked Cloud Billing state, then select the same project under Rate Limit and check current free-tier headroom for the approved model. In API Keys confirm the project association and restrictions against the approved secret reference without exposing the key. Keep live Gemini disabled until the owner separately authorizes the bounded procedure. [Billing](https://aistudio.google.com/docs/billing) · [Rate limits](https://aistudio.google.com/docs/rate-limits) · [API keys](https://aistudio.google.com/docs/api-key) · [Bounded application procedure](../9e-phase3/GEMINI_RUNTIME_ACCEPTANCE_PROCEDURE.md)
4. Assign owners for operational and independent security acceptance. Approve corporate OIDC, mail and other enterprise targets individually.

Native destructive repair dispatches **0**. External Gemini requests **0**. Gemini retries **0**.

## 6 December integration qualification

The advanced intelligence integration is staged in draft PR 24. Runtime source 0f4bfe9da5a0e717dc69fca0672d6a2c00e834f7 passed the full local Node suite and registry dependency audit. The synthetic-enterprise image gates remain red after supported Debian updates. Production remains NO-GO. [Security evidence](../../ai-intelligence/SECURITY_REMEDIATION_REPORT.md) · [Integrated verification](../../ai-intelligence/ADVANCED_AI_INTEGRATION_REPORT.md)
