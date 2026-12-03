# 28 — Requirements Traceability

Status values: **Exists**, **Partial**, **Missing**, **Designed** (this audit), **Blocked** (needs owner decision).

| Req | Business objective | Existing implementation | Proposed component | WP | Security controls | Tests | Acceptance | Status | Remaining dependencies |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| R-01 | Understand employee language (EN/BN/mixed) | Keyword classifier, regex web inference | Language interpreter + fallback | WP-1, WP-6 | Redaction, data class | EV-NLU | doc 19 §1 row 1 | Partial → Designed | AI-ADR-07 approval |
| R-02 | Evidence-based diagnosis | Storage only | Orchestrator, catalog, assessor | WP-2 | Policy eligibility | EV-DIA | wrong-cause ≤ 3 % | Partial → Designed | WP-3 |
| R-03 | Dynamic tool selection | Fixed sets | Planner | WP-2 | Aliases, eligibility | EV-TOOL | zero ineligible | Missing → Designed | Catalog review |
| R-04 | Competing hypotheses | — | Hypothesis records | WP-2 | Citation validation | EV-DIA | — | Missing → Designed | — |
| R-05 | Recognise insufficient evidence / abstain | Storage `UNCONFIRMED` | Evidence states | WP-2 | — | EV-DIA | abstention ≥ 90 % | Partial → Designed | — |
| R-06 | Multiple simultaneous problems | — | Multi-label symptoms, grouped hypotheses | WP-2 | — | EV-DIA | — | Missing → Designed | — |
| R-07 | Typed tool contracts and provenance | Registry (strong), storage seals | Contract fields, parsers | WP-3 | Provenance checks | EV-SEC-05 | parser coverage | Partial → Designed | Real fixtures |
| R-08 | Continuous monitoring | Storage | Collectors, ingest, policy | WP-4 | Privacy rules | EV-PRO | overhead budget | Partial → Designed | Owner notice |
| R-09 | Proactive detection and correlation | Storage incident | Detectors, correlator | WP-5 | SBU scope | EV-PRO | precision ≥ 90 % | Partial → Designed | WP-4 |
| R-10 | Enterprise knowledge retrieval | Tag matching | Knowledge service | WP-6 | ACL ×2, trust tiers | EV-SEC-03/04 | recall@5 ≥ 0.8 | Partial → Designed | AI-ADR-06 for vectors |
| R-11 | Contextual memory | — | Memory tiers | WP-6 | Retention, audit | EV-SEC-03 | — | Missing → Designed | — |
| R-12 | Controlled remediation with verification | Approval-gated repairs, verification commands | Remediation lifecycle | WP-7 | Evidence-digest binding | EV-REL-07/08 | verified ≥ 95 % | Partial → Designed | Phase 2D approvals |
| R-13 | Model never approves / no confidence override | Implemented for advisory | Invariant tests | WP-1, WP-7 | Policy engine | EV-SEC-08 | 0 bypass | Exists | — |
| R-14 | Human escalation | Exists | Termination rules | WP-2 | — | EV-DIA | escalation ≥ 95 % | Exists/Partial | — |
| R-15 | Provider independence and reliability | Gemini transport (scripts) | Gateway | WP-1 | Breaker, budgets | EV-REL | validity ≥ 99 % | Partial → Designed | — |
| R-16 | Privacy and data governance | Narrow redaction | Data classes, retention | WP-1, WP-6 | D0–D4 | EV-SEC-07 | 0 D4 leaks | Partial → Designed | AI-ADR-07 |
| R-17 | Tenant/SBU isolation | SBU checks on tickets/devices | SBU on all new tables | all | Scoped queries | EV-SEC-03 | 0 exposure | Partial → Designed | — |
| R-18 | Observability and cost control | Provider journals | Inference records, dashboards | WP-1, WP-8 | Redacted logs | EV-REL-05 | cost ≤ budget | Partial → Designed | — |
| R-19 | Independent evaluation | Offline harness, 66 cases | HOLDOUT-I, suites | WP-9 | Leakage checks | all | doc 19 | Partial → **Blocked** | Validator + hidden data authoring |
| R-20 | SOCC independence | Production gating | SOCC adapter | WP-0 | Import-graph lint | EV-SOCC-01 | pass | Partial → Designed | Sequencing |
| R-21 | Corporate compatibility | OIDC; Linux lab; Windows partial | Adapters | WP-10 | TLS, no env proxy | home/pilot plans | doc 21 | Partial | Home environment (**Blocked** by owner postponement) |
| R-22 | IT copilot and CTO intelligence from records | Dashboards (DW-2A) | Copilot panels, metrics | WP-8 | Aggregates, audit | metric fixtures | synthetic excluded | Partial → Designed | WP-6/7 |
| R-23 | Verified feedback-based improvement | — | Feedback + review queue | WP-8 | Human promotion | review tests | — | Missing → Designed | — |

## Missing or ambiguous requirements

1. **Tenant model:** the brief says "cross-tenant"; AIIT has one organization with SBUs. Is multi-organization (SaaS) in scope? Assumed **no**; SBU is treated as the isolation unit.
2. **Cloud AI acceptability** for the target customers is undecided (AI-ADR-07).
3. **Supported OS priority** (Windows-first?) is not stated; macOS has no evidence.
4. **Who labels ground truth** for corporate pilot tickets.
5. **Employee notice / works-council-style consultation** expectations for monitoring.
6. **Which cleanup runbook version** Phase 2D approval refers to (doc 13 §5).
