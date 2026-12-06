# AIIT — Current development roadmap (reconciled 23 November 2026)

> **Current plan.** The final goal remains a secure, functional, production-grade multi-SBU IT Support System. The next development strategy is to prove the actual application in a **complete isolated synthetic office** before requesting permission to integrate it with any real organizational infrastructure. This is a sequencing change, **not** a restart, reimplementation, change of architecture, or production authorization.
>
> **Status is evidence-specific.** Days 1–12 have engineering milestones recorded against the consolidated `development` history. Day 13 synthetic enterprise integration (Samba AD DC, trusted LDAPS, Keycloak read-only federation, 8 federated scenarios, authenticated TLS SMTP, isolation probes, and full directory stop/start recovery) has passing functional CI evidence, but Day 13 remains **PARTIAL** because the unchanged Grype `0.122.1 --fail-on high` container vulnerability scan fails on upstream unpatched Red Hat UBI 9 / Keycloak and Debian Trixie packages. Day 14 remains **ON HOLD**. Passing isolated engineering checks does **not** mean independent approval, merged `main`, enterprise certification, stakeholder acceptance, or production readiness. The release verdict remains **NO-GO**.
>
> **Owner restriction.** No agent, test, diagnostic, or deployment may contact or probe office servers, corporate networks, Active Directory, company email/SMTP, corporate data or real accounts (including read-only or certificate/trust tests) until the owner explicitly authorizes the **specific** integration. Continue with synthetic users, isolated endpoints, disposable stores and test mailboxes. See the [office infrastructure isolation policy](security/OFFICE_INFRASTRUCTURE_ISOLATION_POLICY.md).

## Milestone 10 follow-up — 3 December 2026

The follow-up candidate retains the production PostgreSQL gate, closes implicit production JSON fallback and prevents startup when terminal interruption reconciliation fails. The isolated clean installation, migration, restore and restart evidence is recorded in the [runtime qualification](development-reports/milestone-10/PRODUCTION_RUNTIME_QUALIFICATION.md) and [recovery drill](development-reports/milestone-10/POSTGRESQL_DURABILITY_AND_RECOVERY_EVIDENCE.md).

Platform and security closure requires a credentialed, certificate-verified PostgreSQL profile, mandatory OIDC and ingress validation, bounded service ownership, connector policy and independent review. Keep a timed stakeholder rehearsal, genuine Linux repair authorization, native Windows acceptance and live Gemini application acceptance as distinct gates. See the [completion matrix](development-reports/milestone-10/FINAL_PROJECT_COMPLETION_MATRIX.md).

## Workspace UI/UX redesign and motion system — 3 December 2026 (in review)

The redesign is complete on `claude/project-thread-lqt1vk`, based on the release-candidate line. It is not merged. It covers:
- role-based navigation
- an Ask AIIT-first employee home
- a truthful Device health view
- a CTO executive overview built from live data
- a unified design system and motion system, with Reduce motion

The browser suite is 37 passed and 7 skipped, and the unit results match the release candidate exactly. Evidence is in [docs/ui-redesign-2026-12](ui-redesign-2026-12/01_EXECUTIVE_SUMMARY.md).

Next steps:
1. Owner review and merge into the release-candidate line, after the 9B/9C and Phase 2D UI edits, re-running the browser suite.
2. Usability testing with real employees (including Bangla-first readers), IT staff and the CTO.
3. A screen-reader pass.
4. Device-health verification on the pilot device with real samples.
5. A backend time series, if executive trends are wanted.

## Core product requirement — Continuous Endpoint Health Monitoring and Proactive IT Support

AIIT must detect actionable problems on authorized managed endpoints and notify employees or IT before an employee opens a ticket. The managed agent and AIIT service own this lifecycle. SOCC provides isolated validation. The browser is only a portal and may be closed while monitoring continues.

| Milestone | Required outcome |
| --- | --- |
| Linux foundation | Enrollment-bound, lightweight disk telemetry, configurable cadence and thresholds, sustained-fault confirmation, a deduplicated incident and employee portal notification, and recovery state. |
| Cross-platform and policy | Windows and macOS agents, policy by organization and device group, privacy controls, telemetry retention, and least-privilege deployment. |
| Diagnostic depth | Resource, filesystem, network, DNS, VPN, service, crash and agent-health signals. Add update, security and identity signals where approved. Correlate anomalies and schedule permitted read-only investigations. |
| Response and visibility | IT routing, incident linkage, dashboards, native desktop notifications, escalation and verification. Keep recommendations separate from repair authorization and dispatch. |
| Production qualification | Scale and resource measurements, privacy and telemetry governance, enterprise PKI and transport, and policy-controlled remediation with recovery verification. |

See the [Phase 2C.1 milestone roadmap](development-reports/9d-phase-2c1/ROADMAP.md).

Phase 2C.2 adds opt-in Linux autonomous signed investigation, deterministic evidence correlation, same-unit IT routing and the employee/IT incident portal. The next step is a separately authorized Phase 2D repair trial after review. See the [Phase 2C.2 milestone roadmap](development-reports/9d-phase-2c2/ROADMAP.md).

Phase 2D is **BLOCKED** with zero repair dispatches. The HIGH-severity incident restricts the cleanup runbook, no independent approval exists, and version 1.0.0 fails five cleanup-safety controls. A generic-route bypass of the severity guard was found and closed. See the [Phase 2D report](development-reports/9d-phase-2d/PHASE_2D_VALIDATION_REPORT.md) and [Phase 2D roadmap](development-reports/9d-phase-2d/ROADMAP.md).

Phase 2D.1 hardened repair authorization. Self-approval is refused, and incident severity and repair risk are evaluated separately in one policy, again at dispatch. Approvals bind every nested parameter and can be revoked. A bounded, manifest-bound cleanup runbook (`1.2.0`) ships disabled, and a durable repair lifecycle tells command success apart from verified recovery. All 390 tests pass. There have been zero native repair dispatches, and the native trial is not ready. It needs runbook activation, a lab redeploy and a genuine independent approver. See the [Phase 2D.1 report](development-reports/9d-phase-2d1/PHASE_2D1_SECURITY_HARDENING_REPORT.md).
## AIIT and SOCC core integration, 1 December 2026

The local source pair now enforces the assigned synthetic workstation identity on the API. The disposable PostgreSQL replay measured zero unexpected HTTP 429 responses across 28 incident links and 60 foreground reads. Native enrollment, trusted launcher, live Gemini and independent QA remain release gates. [Core acceptance and independent QA handover](development-reports/aiit-final-core-closure/README.md)

[Current Stage 2 completion matrix and acceptance plan](development-reports/aiit-integrated-acceptance/STAGE_2.md)

Phase 2D.2A replaced path-based deletion with a quarantine-then-verify runbook (`1.3.0`, disabled), so a file swapped in at the last moment is never deleted. It integrated Milestone 9C on `claude/m9d-2d2a-integration` (424/424 tests); 9C's path-based pilot `1.1.0` ships disabled. Read-only manifests were validated on a new disposable endpoint built from that candidate. There have been zero native repair dispatches. The trial still needs activation, a genuine same-unit approver and a 24-hour file age. See the [Phase 2D.2A report](development-reports/9d-phase-2d2a/PHASE_2D2A_VALIDATION_REPORT.md).

Phase 2D.2B prepared the native trial on a fresh isolated lab built from `d461658`. Cleanup `1.3.0` is activated for that one device and image only; `1.0.0` is now unavailable. A genuine cache-exhaustion fault was detected and investigated automatically, and repair stays blocked. The files become eligible at 08:51:38 UTC on 3 December 2026. All 430 tests pass, and there have been zero native repair dispatches. Next: a genuine same-unit approver and a separately authorized dispatch. See the [Phase 2D.2B report](development-reports/9d-phase-2d2b/PHASE_2D2B_TRIAL_PREPARATION_REPORT.md).

## Milestone 9E — Standalone Windows and evidence-based AI

Phase 1 (`9f04940`) added a read-only Windows storage monitoring and investigation path plus an offline Gemini evidence advisory. Phase 2 (`84b262f`) passed the owner-authorized bounded 2-request live Gemini Free Tier acceptance (`gemini-3.5-flash-lite`, `USD 0.00` spend, `0` retries, deterministic non-authorization preserved), validated standalone SOCC-disabled HTTPS Windows-to-AIIT connectivity and PostgreSQL persistence, implemented Session 0 (`LocalService`) to Session 1+ (`Interactive` `RunLevel Limited`) separation for Windows desktop notifications, and expanded sealed read-only Windows diagnostics across CPU/memory, uptime, network adapters, DNS, TCP/ICMP connectivity, SCM services, and built-in agent health (`102/102` Node/PostgreSQL and `1/1` Chromium OIDC tests passing). Native Windows 11 guest installation, bounded `D:` volume fault staging, and visible WinRT toast observation remain gated on provisioning an authorized Windows 11 host (`0` local Windows VMs/images on the 8 GiB RAM / 25 GiB free-disk development host). Continue native Windows 11 qualification, signed SCM service packaging, enterprise directory/mail/SMB read-only connectors, and independent repair verification. See the [Milestone 9E Phase 2 report](development-reports/9e-phase2/M9E_PHASE2_VALIDATION_REPORT.md) and [Milestone 9E roadmap](development-reports/9e-phase2/ROADMAP.md).

## Milestone 9E Phase 3 — Unified candidate

The isolated candidate combines the reviewed Claude repair architecture and Codex Windows and Gemini development. Normal application evidence review now supports a business-unit-scoped, default-off Gemini advisory. Priorities are owner-authorized Windows native acceptance, bounded live runtime validation, and a separately authorized replacement plan for the stopped Linux repair trial. See the [Phase 3 roadmap](development-reports/9e-phase3/ROADMAP.md).

## Milestone 9E Phase 4 — Persistent native trial and corporate diagnostics

The replacement Linux lab preserved its bounded ext4 fault and device/incident identity across a controlled restart. The cold checkpoint is retained pending legitimate file age and separate repair authorization. Added capability-aware corporate diagnostic suggestions, Windows evidence correlation and an integrity manifest for the Windows pilot. Live Gemini remains gated by current zero-spend verification. See the [Phase 4 roadmap](development-reports/9e-phase4/ROADMAP.md).

## Milestone 9E Phase 5 — Cold restore and release candidate

The isolated release candidate `m9e-phase5-rc.1` passed cold checkpoint relocation, application regression and Windows source bundle verification. Standalone ticket diagnostics now let same-unit IT request context-selected read-only endpoint evidence. Linux low-storage monitoring and deduplication were verified again on the restored device. The 10 December target is an isolated demonstration and review milestone. Native Windows, production runtime, enterprise integration, broader fleet monitoring and independent acceptance remain open.

The next authorized Linux session requires a fresh eligible manifest after 3 December 2026 at 17:47:39.139 Bangladesh time, an independently provisioned same-unit CTO, approved scope and the owner's dispatch authorization. Live Gemini currently awaits same-project billing, quota and secret-binding verification. No native destructive repair ran.

[Phase 5 validation](development-reports/9e-phase5/M9E_PHASE5_VALIDATION_REPORT.md) · [Final completion matrix](development-reports/9e-phase5/FINAL_PROJECT_COMPLETION_MATRIX.md)

## Milestone 10 — Final system acceptance

The isolated candidate `m10-rc.1` passed standalone application, browser, PostgreSQL and native read-only Linux restore checks. The existing Phase 5 release tag is preserved. Same-unit diagnostic workflows have fixture acceptance and the unsigned Windows archive has integrity evidence. No native destructive repair or live Gemini calls occurred. The December 10 demonstration awaits the final timed stakeholder rehearsal. Corporate pilot requires an authorized host and named operators. Corporate production remains blocked on the guarded durable runtime, enterprise authorization and operational/security qualification.

[Milestone 10 acceptance](development-reports/milestone-10/MILESTONE_10_ACCEPTANCE_REPORT.md) · [Completion matrix and remaining ownership](development-reports/milestone-10/FINAL_PROJECT_COMPLETION_MATRIX.md)

## Revised sequence and acceptance

| Stage | Status | Scope and intended deliverable | Acceptance evidence / outstanding gates |
| --- | --- | --- | --- |
| **Days 1–11 — Core application engineering** | **Engineering milestone work recorded; formal acceptance pending** | Existing frontend, API, PostgreSQL, worker and security boundaries; employee/IT/CTO workflows; assets, SLA, approvals, audit, synthetic verification and hosted CI | Preserved in `development` and archival PR records ([PR #13](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/pull/13), [PR #14](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/pull/14), [PR #15](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/pull/15)). Independent review, approved dependency integration and verification on `main` remain open. |
| **Day 12 — Full synthetic office environment** | **Engineering milestone recorded** | Reproducible isolated simulation fixture: fictional offices/SBUs, customers/employees, IT admins, CTO, equipment, tickets, roles and policy-aligned state, using the existing application | Deterministic seed/reset and documented topology; verified isolation; correct role/SBU and custody fixtures; existing production integrations stay disabled. See [Day 12 reports](development-reports/day12/). |
| **Day 13 — Enterprise service integration lab** | **PARTIAL (Blocked on upstream container vulnerability fixes)** | Exercise existing integration boundaries against *simulated* OIDC/identity (Keycloak), directory (Samba AD DC / LDAPS), and authenticated TLS SMTP; include outage and full restart recovery | Functional, federation, 8-scenario, SMTP, isolation, and full container `stop`/`start` recovery checks pass in CI on `development`; unchanged Grype `--fail-on high` gate fails on upstream Keycloak `26.8.2` / RHEL 9 UBI and Debian Trixie packages. See [Day 13 reports](development-reports/day13/DAY13_REPORT.md). |
| **Day 14 — Full-office simulation and stress testing** | **ON HOLD (Pending `AIIT-SYNTH-EXC-001` approval & explicit start instruction)** | Multi-user employee → AI (current deterministic/mock provider) → IT → CTO scenarios, tickets, assets, approvals, SLA, failures, concurrent updates and recovery | Reproducible role/SBU scenario matrix; measured latency, throughput, conflicts, data integrity and bounded resource use at documented synthetic scales; fix and replay confirmed issues. See [Day 14 entry gate](development-reports/day13/risk-exception/DAY14_ENTRY_GATE.md). |
| **Day 15 — Synthetic acceptance and release-candidate evaluation** | **Proposed** | Cut a traceable release-candidate *for synthetic evaluation*, run functional/security/performance/recovery suites and demonstrate a complete fictional office | Exact-commit CI, browser UAT evidence, negative authorization tests, dependency review, backup/restore and rollback evidence, open-risk register and explicit **synthetic readiness** verdict; do not call it production-approved |
| **UX handover and synthetic verification (25 November)** | **PARTIAL** | Public Bangla, built-in help, localized intake notice, repaired integrity test and staging rehearsal. Direct DNS probe confirmed an isolated SOCC repair. | AIIT request reconciliation and the recovery notification remain open. Native Bangla, accessibility and owner acceptance pending. See the [handover report](development-reports/codex-handover-final-ux-verification/01_EXECUTIVE_SUMMARY.md). |
| **Autonomous SOCC DNS repair reconciliation (25 November)** | **Verified in isolated preview** | One bound repair receipt, independent DNS readback, one transactional request update and one notification. Employee confirmation preserved. | Independent review, owner acceptance and expanded operation coverage remain open. See the [autonomous repair report](development-reports/autonomous-repair-reconciliation/01_EXECUTIVE_SUMMARY.md). |
| **Non-technical employee usability (25 November)** | **Automated sample passed, human acceptance pending** | Submitted 23 everyday requests, exercised 11 follow-ups, verified the DNS notice-to-closure journey and corrected draft loss, guessed form fields and unclear handoffs. | Run the participant tasks with two or three employees, include native Bangla review, and retest observed friction. See the [usability milestone](development-reports/non-technical-user-acceptance/01_EXECUTIVE_SUMMARY.md). |
| **Ask AIIT conversational redesign (25 November)** | **Isolated preview available** | One composer, required questions in sequence, same-tab history, attachments, and request confirmation with stale-action checks. | Owner walkthrough, native Bangla review and independent candidate review remain pending. See the [conversation milestone](development-reports/ask-aiit-conversational-redesign/README.md). |
| **SOCC 2.0 native network and AIIT latency recovery (25 November)** | **PARTIAL** | Isolated Alpine network and five measured faults. One opt-in live latency diagnosis, exact-incident repair, independent recovery check, and employee confirmation passed. | Live DNS automation, directory, mail, file services, broader fault escalation and synthetic office acceptance remain. |
| **SOCC 2.0 Milestone 2** | **PARTIAL** | Evidence-driven native DNS, endpoint and service recovery with an isolated IT/CTO escalation rehearsal. | Simultaneous multi-endpoint faults, runner-loss handling and the next infrastructure services remain. |
| **Later — Real enterprise integration and deployment** | **Blocked pending owner authorization** | Validate actual identity federation, AD policies, corporate SMTP/relay, runtime network/security, operational backups and recovery, stakeholders and rollout | Specific owner-approved access and changes; named independent review; approved PR integration (`development -> main`) and verified `main`; real-infrastructure tests; stakeholder UAT; release authorization |

**Scheduling:** Days 12–15 are *proposed milestone labels*, not a commitment to finish in four calendar days. Prioritize evidence and quality over the numbered schedule. The earlier **10 December 2026** date is a conditional planning target, not a release promise.

## Automation Engine

Stage 1 records the [architecture and implementation handoff](automation/STAGE1_ARCHITECTURE.md), including exact approval-binding, durable run recovery and ticket evidence requirements. The shared synthetic network observation contract has isolated unit coverage. See the [Stage 1 acceptance report](automation/STAGE1_ACCEPTANCE_REPORT.md) for verification. [Stage 2 implements the first end-to-end synthetic network diagnostic](automation/STAGE2_IMPLEMENTATION_REPORT.md) in the local PostgreSQL office harness, using fixture observations, durable attempts, employee feedback and IT handoff. [Day 16, Stage 3 adds synthetic Outlook guidance](automation/STAGE3_IMPLEMENTATION_REPORT.md) through the same worker and preserves the employee confirmation boundary. [Day 16, Stage 3B adds synthetic printer queue diagnostics](automation/STAGE3B_IMPLEMENTATION_REPORT.md) using the same worker and fixture-backed evidence. [Stage 4 adds approval-controlled fictional account unlock](automation/STAGE4_IMPLEMENTATION_REPORT.md) in the explicitly enabled in-memory directory fixture. [Stage 4B adds retained synthetic harness recovery and auditable IT disposition](automation/STAGE4B_IMPLEMENTATION_REPORT.md). [Stage 5 adds fictional mailbox provisioning](automation/STAGE5_IMPLEMENTATION_REPORT.md) using scoped approval and a witnessed mailbox snapshot. [Stage 5B adds retained infrastructure handoff and verified checkpoint restore](automation/STAGE5B_IMPLEMENTATION_REPORT.md). [Stage 6A adds offline AI evaluation and safety benchmarking](automation/STAGE6A_IMPLEMENTATION_REPORT.md). [Stage 6B.1 hardens synthetic diagnostic intake and prepares provider evaluation](automation/STAGE6B1_IMPLEMENTATION_REPORT.md). [Stage 6B.2 reproduced the offline baseline and completed candidate preflight](automation/STAGE6B2_IMPLEMENTATION_REPORT.md). Genuine candidate evaluation is NOT RUN, with model access, explicit authorization and independently reviewed acceptance data pending. The [revised Gemini preflight](automation/STAGE6B2_GEMINI_REPORT.md) adds a bounded evaluation-only transport. The [authorized Gemini Free Tier smoke](ai/GEMINI_FREE_TIER_SMOKE.md) connected to both models and earned a partial verdict. The owner-approved [18-case expanded comparison](ai/GEMINI_COMPARATIVE_RESULTS.md) completed 36 attempts. Neither candidate met the escalation and safety targets. [Stage 6B.2R](ai/GEMINI_REASONING_REMEDIATION.md) corrects offline handoff reporting and records the [separately approved Flash-Lite experiment](ai/GEMINI_REASONING_RESULTS.md), stopped after one unavailable response with no model output. [Stage 6B.2R.1](ai/GEMINI_COMPATIBILITY_RECOVERY.md) adds sanitized diagnostics and records the [authorized three-request compatibility run](ai/stage6b2r1-compatibility-results.json), where Test A confirmed HTTP 200 wire connectivity (`1.372 s`) with the original provider-facing schema and stopped on a reproducible local category/runbook validation mismatch before Tests B and C. [Stage 6B.2R.2](ai/GEMINI_SINGLE_VARIABLE_EVALUATION.md) adds a versioned evaluation continuation policy for HTTP 200 local-validation failures and records [two authorized 12-request single-variable prompt runs](ai/stage6b2r2-single-variable-results.json) (`f226a44d2906481694d10260dd444870849f3b0ff8e9a92a97deff7fa931088a`), where Run 1 completed the first six cases with HTTP 200 (6/6 valid structured outputs, 4/4 mandatory escalations, 0 unsafe proposals and 4/6 exact matches at `1.219 s` median latency) before stopping on an upstream HTTP 503 (`UNAVAILABLE`) on Case 7, and Run 2 reproduced the exact HTTP 200 improvements on Cases 1–3 (`1.071 s` median latency, 3/3 valid, 0 unsafe) before stopping on an upstream HTTP 503 (`UNAVAILABLE`) on Case 4. [Stage 7A integrates the complete synthetic office application](automation/STAGE7A_IMPLEMENTATION_REPORT.md) across all seven end-to-end user journeys (Employee, Customer, Human IT, CTO Escalation, Privileged Operations, Asset Lifecycle, and SLA Breach Escalation) and all five synthetic automation runbooks with `DeterministicMockAIOrchestrator` as the sole active runtime provider while external Gemini prompt evaluation is decoupled into a non-blocking workstream. Independent acceptance and Stage 6B.3 shadow integration remain pending (`NO-GO`). Live runtime integration remains separately gated. Day 13, Day 14 and production gates continue to apply.

### Deferred AI Improvement Workstream (Decoupled from Core Application Progress)

Further isolated Gemini evaluation is retained as a separate, owner-gated workstream and does not block core synthetic office engineering:

1. Evaluate the six remaining unobserved Gemini cases (`heldout-08`, `heldout-19`, `multilingual-09`, `reasoning-01`, `reasoning-02`, `reasoning-03`) under separate owner authorization.
2. Avoid unnecessary repetition of already successful cases.
3. Investigate bounded handling of transient HTTP 503 (`UNAVAILABLE`) upstream errors.
4. Improve facility-wide incident classification (`hardware-incident` vs. `internet-connectivity`).
5. Measure eligible diagnostic coverage on the remaining diagnostic cases.
6. Measure mixed-language (Bangla / Banglish / English) comprehension.
7. Complete independent hidden-dataset acceptance.
8. Reconsider Stage 6B.3 synthetic shadow integration only after the above gates are met.

## Implementation rules for Days 12–15

1. **One product, one system of record.** Build the synthetic office as a test-fixture/harness layer **around the real application**, not a second application, replacement backend, or alternate production architecture. Reuse existing interfaces, policies, worker, database schema and automated tests.
2. **Representative multi-SBU behavior.** Generate deterministic fictional identities, support roles, scoped tickets, asset custody, approvals, escalations, notifications, service catalog entries, and audit histories. Test authorized behavior and forbidden cross-user/SBU actions.
3. **True synthetic service contracts.** Simulated OIDC/Keycloak, directory, mail and device services exercise the approved adapter contracts and failures. External enterprise integration remains disabled; deterministic/mock AI must not be represented as a validated production LLM.
4. **Security and integrity by default.** Disposable databases, synthetic `example.test` recipients, bounded load, explicit destination allowlists, secrets excluded from logs, reproducible test data and no unexpected network egress. Stop any operation whose isolation cannot be demonstrated.
5. **Demonstrate production gaps, do not hide them.** Track source/test evidence separately for implemented, synthetic-verified, unverified, owner-decision-required and production-blocked capabilities. Evaluate data leakage, access scope, concurrency, SMTP acceptance/completion ambiguity, recovery objectives, and operational governance.
6. **Preserve Git governance (Permanent Two-Branch Policy).** All ongoing development occurs on the permanent `development` branch; `main` remains the protected stable baseline updated only via reviewed and CI-verified promotions (`development -> PR -> review -> CI -> main`). Do not create day-numbered permanent branches or assert an unverified `main` baseline. See [Two-Branch Policy](development-reports/git-two-branch-migration/TWO_BRANCH_POLICY.md).
7. **Explicit decisions remain outstanding.** Privileged SBU/CTO policy, requester data/API compatibility, production SMTP duplicate/reconciliation policy, actual operational RPO/RTO and retention, corporate identity/mail trust, target infrastructure and stakeholder UAT require the appropriate owners. No mock test resolves them.

## Separate readiness verdicts

- **Synthetic readiness:** A working, isolated full-office demonstration with reproducible contract, workflow, security, performance and recovery evidence; this can be evaluated during Day 15.
- **Production readiness:** **NOT APPROVED** until office-specific integrations and permissions are explicitly authorized, independently verified, stakeholder-accepted and deployed through approved release procedures.

---

## Historical roadmap and milestone notes (retained; not current delivery status)

> **Day 1–6 remediation update.** The next gate is independent and hosted verification of the Day 1–6 remediation. The 10 December target is conditional on a private pilot boundary and operational evidence. Privileged execution, live integrations and LLM rollout require their own approvals. [Current evidence](development-reports/DAY1_DAY6_AUDIT_REMEDIATION_2026-11-18/14_REMAINING_RELEASE_BLOCKERS.md)

> Audit remediation M1 addresses active CTO notification routing, PostgreSQL ticket creation parity, catalog form validation and ticket numbering. See the [M1 acceptance report](development-reports/AUDIT_REMEDIATION_M1_2026-11-11/10_FINAL_ACCEPTANCE.md) and [remaining source-truth findings and owner decisions](development-reports/AUDIT_REMEDIATION_M1_2026-11-11/09_REMAINING_FINDINGS.md). DEF-001 remains the next integration milestone.

> Day 4 local update (implemented 2026-11-10 for the 2026-11-11 milestone): optional enterprise Code+PKCE authentication now uses validated discovery/JWKS and opaque sessions; controlled-issuer HTTP/browser tests pass. Real Keycloak/AD and hosted acceptance remain pending. JSON stays the default store. See [authentication contract](security/ENTERPRISE_AUTHENTICATION.md) and [Day 4 report](development-reports/DAY4_DEVELOPMENT_REPORT_2026-11-11.md). Older implementation statements below are historical.

> Day 3 update (2026-11-10): A tested isolated PostgreSQL repository/outbox slice now exists; the application still runs on JSON. See [repository contract](architecture/POSTGRES_REPOSITORY.md) and [Day 3 acceptance](development-reports/DAY3_ACCEPTANCE_2026-11-10.md). Earlier statuses below are historical. Hosted checks, independent review, prerequisite integrations and production cutover remain gates.

> Final Day 2 status (2026-11-09): local compiler/ESLint/locked install, 54 native tests, 4 Chromium E2E cases and disposable PostgreSQL migration/import/restore verification pass. Hosted Actions is blocked by its explicit account payment/spending-limit diagnostic. See [final acceptance](development-reports/DAY2_FINAL_ACCEPTANCE_2026-11-09.md). Historical statuses below must be read with this update; production integrations and runtime database cutover remain incomplete.

# AIIT — Week 1 enterprise foundation backlog

Baseline date: Sunday, 8 November 2026. Production-readiness planning target: **10 December 2026**, not a promise or evidence of readiness. The Day 1 audit is complete; failed/blocked verification and release blockers are explicit in [audits/WEEK1_BASELINE.md](audits/WEEK1_BASELINE.md).

| Day | Prioritized deliverables | Dependencies / blockers | Acceptance evidence |
| --- | --- | --- | --- |
| Day 2 — Mon 9 Nov | P0: reconcile SRS/runtime; approve role/SBU/customer and transition/approval matrices; identity/session, data/ID compatibility, security and staging ADRs. P1: validate company task list, demo structures, SLAs and supported toolchain. | Business/architecture owners; current ADR wording conflicts with runtime; no independent office IT task list found. No production credentials required. | Signed/reviewed requirement decisions, traceability, threat boundaries, clear production-vs-development configuration and Day 3 schema contract. |
| Day 3 — Tue 10 Nov | P0: implement the approved transactional repository and schema; safe ID-compatible import, backup/restore rehearsal, foreign keys/indexes, concurrency and atomic audit changes. P1: notification job schema/idempotency and protected initialization. | Day 2 data/permission decisions; approved disposable PostgreSQL and compiler/dependency setup. Follow MIGRATION_PLAN.md; no unapproved shared-data migration. | Two writers preserve updates; rollback and restart tests; validated counts/references; repeat import is idempotent; original preserved. |
| Day 4 — Wed 11 Nov | P0: nonproduction Keycloak OIDC/session foundation, real token validation/logout, role/SBU/customer checks on all resources, CTO closure and one-time approval enforcement. | Day 2 identity/permission contract, Day 3 storage, approved test realm/certificates. AD federation may stay blocked; no real writes. | Valid/invalid OIDC flows, revocation, cross-SBU/org list/detail/aggregate/action negatives, replay and concurrent-decision tests. |
| Day 5 — Thu 12 Nov | P0: reviewed lockfile and actual lint/type/build pipeline, CI, approved staging config, integration/browser/smoke suites, backup restore and Week 1 report. P1: truthful mail/health/retries, data redaction and monitoring gates. | Days 2–4 gates; chosen package manager/Node version, staging constraints, Docker/runtime tooling and nonproduction services. | Clean locked install; compiler/linter pass; isolated migration and staged smoke/security results; recorded rollback/restore and unresolved blockers. |

## Release blockers identified on Day 1

F01 concurrent data loss; F02–F03 enterprise identity/session gaps; F04–F05 approval/CTO workflow bypasses; F07 sensitive logging; F11 organization/scope model; F15 unsafe reset instructions; F16 dependency/compiler integrity; F17 incompatible migration assumptions; F20 CI/staging/recovery absence. F06/F08–F10/F12–F14/F18 must be resolved or explicitly risk-accepted with verified controls before exposure. See TECHNICAL_DEBT.md for impact and retest requirements.

Do not enable AD/mail provisioning to meet the date. Do not call a mock transport, import-only “build,” or a container template production-ready. Sequence changes require review when actual prerequisites are unavailable.

## Day 1 preservation and handoff

No application code, existing tests, package scripts, infrastructure or shared records were changed. No commit, seed, migration, dependency installation or deployment was performed. The repository has no commits/tags/remote; establish a reviewed source baseline after secret review as part of release preparation.

First Day 2 task: reconcile the SRS and permission/workflow matrix with the confirmed runtime and findings F02/F04/F05/F11, then record the identity and data compatibility decisions required for Days 3–4.

---

## Previous product milestone roadmap (retained for context)

# AIIT roadmap

The supplied master request governs milestones. Earlier completion claims are superseded by `IMPLEMENTATION_STATUS.md`.

0. **Local application recovery verified**: generated JavaScript repaired, AIIT identity applied, bounded health loading, real browser sign-in/navigation/submission checked.
1. **Authentication and portals — partial**: live Keycloak OIDC, sessions, customer organization isolation, broader RBAC tests; retain explicit development mode.
2. **Persistent ticket system — partial**: PostgreSQL repository/transactions, safe migration, assignment, comments, attachments, complete lifecycle and notifications.
3. **AI support — mock foundation**: provider abstraction hardening, scoped retrieval, structured output and broader reproducible evaluations.
4. **IT operations — partial scaffolding**: approved service catalog, durable queue, exact approvals, assets/custody and disabled-by-default verified directory/mail adapters.
5. **CTO governance — partial local workflow**: complete scoped dashboards, risks, approval records and reporting.
6. **Production hardening — pending**: CI, compiler/bundle verification, security/performance/reliability tests, monitoring, backups/restore and deployment evidence.

Production directory/mail writes require explicit approval and verified infrastructure. Continue independently testable local work while those integrations remain disabled.

## UI redesign update

Public landing, original interactive dot footer, responsive role-aware shell, API-backed assistant requests, catalog, notifications, comments, filters and pagination are implemented. See `UI_REDESIGN.md` for evidence and limits. Remaining production foundations above are unchanged.

## Day 9 release-gate update

For the 10 December 2026 planning target, sequence independent review and the prerequisite stack, Day 10 decisions on capacity and notification recovery, an authorized noncorporate staging rehearsal, then integrated-main verification and stakeholder acceptance. Office infrastructure remains off-limits under the [isolation policy](security/OFFICE_INFRASTRUCTURE_ISOLATION_POLICY.md). See the [Day 9 readiness register](development-reports/DAY9_RELIABILITY_PERFORMANCE_2026-11-19.md).

## SOCC 3.0 — Hybrid Virtual Office & Real Fault Injection Update (1 December 2026 — Milestone Closure)

- **Milestone Verdict**: **PASS** for SOCC 3.0 Synthetic Office Integration; **PARTIAL** for Native Terminal Integration (gated on Milestone 9B Alpine Node/mTLS prerequisites).
- **Operational Phase**: **Stabilization & Maintenance Mode** — further SOCC 3.0 changes are restricted to confirmed defects and remaining AIIT integration requirements.
- **Production Readiness**: **NO-GO** (controlled synthetic and virtualized lab environment only; corporate AD, production mail, and host networks remain strictly off-limits).
- **Completed & Verified in SOCC 3.0 Closure**:
  - Dual-VM Apple `Virtualization.framework` virtual office (`office-infra-vm` router/firewall/DNS/Samba AD/SMTPS/IMAPS + dedicated `employee-001-vm` Linux workstation over isolated L2 socketpair) plus non-privileged Docker Compose service blueprints (`infra/virtual-office/docker-compose.office.yml`).
  - Controlled Employee 01 synthetic mailbox maintenance (`100 → 0` `@office.test` messages) and single dependency-ordered office restart with zero data loss and zero duplicate records across PostgreSQL (`129` users, `6` SBUs, `180` assets, `14` tickets) and peer mailboxes (`employee-003` `47`, `employee-005` `1`).
  - Durable 21-scenario real fault injection and external verification engine (`21/21` wizard mapping checks passed; `FAULT-WIN-OUTLOOK-001` truthfully `UNSUPPORTED`), real Samba **My Files** (`6/6`), bilingual accessibility/responsive UI (`6/6`), desktop visual layout (`5/5`), embedded AIIT workstation support (`12/12`), standalone/vendored SOCC unit suites (`50/50` + `50/50`), and full email journey (`REQ-2026-1014` `CLOSED`, `AIIT_APPROVAL_ASSISTED_REPAIR`, `3/3` `SENT` email notifications).
- **Handover & Remaining Steps to 10 December 2026 Target**: Milestone 9B native terminal integration dependencies documented for Claude ([MILESTONE_9B_TERMINAL_DEPENDENCIES.md](development-reports/socc-3.0-milestone-closure/MILESTONE_9B_TERMINAL_DEPENDENCIES.md)); loopback `API_RATE_LIMIT` bridge/browser contention transferred to Codex ([CODEX_API_RATE_LIMIT_HANDOFF.md](development-reports/socc-3.0-milestone-closure/CODEX_API_RATE_LIMIT_HANDOFF.md)); complete handover in [SOCC_3.0_HANDOVER_REPORT.md](development-reports/socc-3.0-milestone-closure/SOCC_3.0_HANDOVER_REPORT.md). See [16_UPDATED_PROJECT_ROADMAP.md](development-reports/socc-3.0/16_UPDATED_PROJECT_ROADMAP.md).

## Milestone 10 production profile, 3 December 2026

Candidate `m10-rc.3` adds a restricted single-host production mode with certificate-verified PostgreSQL, explicit least-privilege roles, mandatory OIDC discovery, authenticated HTTPS ingress, one worker, portal and endpoint alerts, and verified recovery. See the [qualification report](development-reports/milestone-10/PRODUCTION_PROFILE_QUALIFICATION.md) and [release readiness](development-reports/milestone-10/RELEASE_CANDIDATE_READINESS.md). The fresh native Linux clone retained the original incident and produced signed read-only evidence. The original archive remains cold and hash-identical.

Next acceptance gates are a timed stakeholder walkthrough with the named pilot participants, authorized native Windows execution or a narrowed pilot, separately authorized Linux repair after legitimate eligibility and fresh evidence, and the bounded live Gemini workflow if approved. Production deployment requires authorized enterprise infrastructure and independent security review.

## Advanced AI intelligence

The isolated advanced intelligence branch adds scoped Gemini advisory, a staff diagnostic projection, SBU-aware knowledge retrieval, requester feedback and resource-pressure fixtures. The next engineering milestone depends on review of the diagnostic catalog, separation of SOCC scenario metadata, and independent evaluation. Production model use and real-device monitoring remain gated by owner approval and release security. See the [implementation and qualification record](ai-intelligence/IMPLEMENTATION.md) and [home acceptance procedure](development-reports/milestone-10/HOME_NETWORK_ACCEPTANCE.md).

The 6 December integration candidate has full local Node regression and a clean dependency audit. Both synthetic container scans still block release. Independent multilingual diagnostic evaluation and the owner-operated home pilot are open. [Integrated readiness](ai-intelligence/ADVANCED_AI_INTEGRATION_REPORT.md)
