# 26 — Risk Register

Security threats are in doc 15 (T-nn). This register covers delivery, technical and organizational risks.

| ID | Risk | Likelihood | Impact | Mitigation | Owner |
| --- | --- | --- | --- | --- | --- |
| RK-01 | Catalog quality limits diagnosis more than model choice | High | High | Technician review of catalog v1; feedback-driven catalog updates; C2 measured first | Project |
| RK-02 | Evaluation contaminated by implementer-authored or exposed data | High (today) | High | Independent HOLDOUT-I; relabel exposed split | Owner + validator |
| RK-03 | SOCC labels leak into reasoning | Medium | High | WP-0; EV-SOCC-01 | Codex |
| RK-04 | Free-tier provider receives real data | Low | High | Data-class ceiling; free tier synthetic-only rule | Owner |
| RK-05 | Provider model IDs/prices change or deprecate | High | Medium | Model registry with review dates; adapter abstraction; schema probes | AI owner |
| RK-06 | Agent overhead exceeds budget on Node.js | Medium | Medium | Measure first; reduce sampling; consider native collector later | Codex |
| RK-07 | Monitoring perceived as surveillance | Medium | High | Hard privacy rules; notice; aggregates for CTO | Owner |
| RK-08 | Alert fatigue from new signals | Medium | Medium | Cooldowns, shared-incident suppression, precision gate | Codex |
| RK-09 | `app.ts` (4 138 lines) refactors conflict with parallel agents | High | Medium | Sequence WP-0 after current merges; small PRs | Coordinator |
| RK-10 | December 10 date pressures scope | High | High | MVP-shadow definition (doc 25 §3) | Owner |
| RK-11 | Bangla quality unmeasured | High | Medium | ≥ 35 % Bangla in HOLDOUT-I; native-speaker review | Validator |
| RK-12 | Symmetric signing secret compromise | Low | High | Custody controls now; AI-ADR-09 later | Owner |
| RK-13 | Repair worsens incident | Low | High | Pre-check binding, verification, rollback, no autonomy change | Codex |
| RK-14 | Unused `bullmq`/`ioredis` dependencies flagged by scanners | Medium | Low | Remove after owner approval | Codex |
| RK-15 | Release tags absent from remote hamper independent review | High | Low | Push tags when owner agrees | Owner |
| RK-16 | Historical reports overstate evidence (e.g. heldout-05 pairing) | Medium | Medium | Correction notes; this audit's evidence labels | Project |
