# AIIT AI Capability Audit and Intelligence Architecture

**Status:** Architecture proposal for owner review. Nothing in this folder changes runtime behaviour, security policy, provider configuration or autonomy level. Proposed contracts are marked *PROPOSED* and are not implemented APIs.

**Baseline audited:** `feature/secure-terminal-integration` at `06a3d43b713da6a065e30f1614b903ca3127ce32` (head of PR #20, includes PR #19 UI redesign and PR #21 dependency fix). Audit branch: `claude/project-thread-u8btzx`. Audit date: 2026-12-03.

## Reading order

| Order | Document | Read it for |
| --- | --- | --- |
| 1 | [00 Executive summary](00_EXECUTIVE_SUMMARY.md) | The verdict, in two pages |
| 2 | [01 Repository and baseline](01_REPOSITORY_AND_BASELINE_REPORT.md) | What was audited, what was run, workspace state |
| 3 | [02 AI capability audit](02_AI_CAPABILITY_AUDIT.md) | The capability matrix and the evidence behind every finding (F-01…F-24) |
| 4 | [03 Maturity assessment](03_AI_MATURITY_ASSESSMENT.md) | Where AIIT sits on Levels 0–6, and why |
| 5 | [04 Architecture research](04_ARCHITECTURE_RESEARCH.md) | 18 approaches compared; why a bounded deterministic orchestrator wins |
| 6 | [05 Target architecture](05_TARGET_AI_ARCHITECTURE.md) | Components, diagrams, contracts |
| 7 | 06–14 | Detailed designs: diagnostics, tools, monitoring, proactive, RAG, memory, providers, remediation, confidence |
| 8 | 15–17 | Threat model, privacy, reliability |
| 9 | 18–20 | Evaluation, acceptance metrics, observability and cost |
| 10 | 21–22 | Corporate compatibility, database and API blueprint |
| 11 | [23 Codex blueprint](23_CODEX_IMPLEMENTATION_BLUEPRINT.md), [24 Antigravity blueprint](24_ANTIGRAVITY_VALIDATION_BLUEPRINT.md) | Hand-overs |
| 12 | 25–28 | Roadmap, risk register, ADRs, traceability |
| 13 | [29 Final verdict](29_FINAL_ARCHITECTURE_VERDICT.md) | Self-challenge, acceptance checklist, readiness classifications, owner decisions |

`experiments/` holds one isolated offline experiment used to test a claim in the Gemini trace (no network, no production code touched).

## Identifier conventions

- **F-nn** audit findings (doc 02) · **R-nn** requirements (doc 28) · **T-nn** threats (doc 15) · **RK-nn** risks (doc 26)
- **AI-ADR-nn** architecture decisions (doc 27) · **WP-n** work packages (doc 23) · **EV-xx** evaluation suites (doc 18)
- Evidence labels used throughout: **[CODE]** read in source at the baseline commit · **[TEST]** exercised by a test run during this audit · **[DOC]** repository report, not re-executed · **[EXT]** external published source · **[JUDGEMENT]** engineering judgement, not measured.
