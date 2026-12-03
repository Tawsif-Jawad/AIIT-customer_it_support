# 00 — Executive Summary and Handover

Baseline `06a3d43` (release-candidate branch, PR #20 head). Audit branch `claude/project-thread-u8btzx`. Date 2026-12-03. Documentation only, plus one offline experiment.

## A. Executive verdict

AIIT has an **excellent deterministic control plane and very little intelligence.** No configuration accepted by the production profile performs any model inference; the "AI" employees and technicians see is a keyword decision tree with hardcoded confidence values, regex diagnostic plans and threshold monitoring. This is consistent with the approved operating decision and honestly labelled in code. The one runtime LLM path (storage evidence advisory) is safe, enum-only and narrow. The execution boundary — signed envelopes, registry-bound commands, repair policy, independent approvals, verification, emergency stop — is strong and should be preserved unchanged.

## B. Current AI maturity

Mature **Level 1** (rule-based automation) with a **Level-4-grade safety control plane** and a **Level 3 prototype in one domain** (storage). Not achieved: Level 2 conversational understanding, Level 3 dynamic diagnosis, Level 5 proactive correlation, Level 6 learning (doc 03).

## C. Most important findings

1. **F-01/F-04/F-05:** classification, Ask AIIT and diagnostic planning are keyword/regex based; no hypotheses, no replanning, one problem per message.
2. **F-10:** in the SOCC test profile, ticket creation asks SOCC which fault is active and uses that label to choose the repair — a hidden-answer channel. Production-gated, but **SOCC repair demonstrations that used it are not evidence of AI diagnosis.** SOCC's measurement endpoint, by contrast, returns measurements only (good).
3. **F-07:** most tool output is unparsed text; the AI cannot reason over it and it carries injection risk.
4. **F-08/F-09:** monitoring is storage-only; knowledge has no SBU scope, versioning or ACL.
5. **F-14:** redaction covers secrets, cards and bearer tokens only — insufficient before any free-text model call; free-tier Gemini content is used to improve Google's products.
6. **F-16:** 66 fixture cases, mostly implementer-authored; the "held-out" split has been reused. No independent evaluation exists.
7. **F-15:** the reported Gemini rejection was on the `category` path; the exact value is unrecoverable; the root cause is a contract design that asks the model to keep a cross-field invariant it cannot see.

## D. Recommended target architecture

A **bounded diagnostic workflow with deterministic orchestration** (doc 04/05): durable session state machine, versioned hypothesis catalog, deterministic eligibility and information-gain scoring, typed evidence with provenance, and model advice at three fixed points (interpretation, next-step re-ranking among offered aliases, explanation). Works with the model off. Rejected: free tool-using agents and multi-agent systems (excessive agency, loops, no demonstrated gain for an enumerable 25-tool set).

## E. Preserve unchanged

Command registry and adapters; `spawn(shell:false)` execution; HMAC envelopes with expiry/nonce ledger; `evaluateRepairPolicy` and approver independence; single-use bound approvals; emergency stop; production-profile rejections; OIDC hardening; PostgreSQL outbox; storage monitoring and investigation logic; the Gemini transport's failure taxonomy and bounded reads; evaluation harness with digests and Wilson intervals.

## F. Required improvements

Model gateway + contract v2 (WP-1); SOCC adapter separation (WP-0); tool contract fields and parsers (WP-3); diagnostic session, catalog, planner, assessor (WP-2); telemetry signals and detectors (WP-4/5); PostgreSQL knowledge with ACL and server-side conversation (WP-6); remediation lifecycle with evidence-digest binding and symptom verification (WP-7); copilot, CTO metrics and feedback (WP-8); independent evaluation (WP-9).

## G. Security verdict

Existing execution protections are strong and tested. Missing for any model-driven path: broad redaction and data-class ceiling, durable budgets, typed output parsing, knowledge ACL, SOCC separation, evidence-digest-bound approvals. Future: asymmetric signing. **AI release blockers:** doc 15 §5. Zero observed failures will be reported with upper bounds, not as proof of absence.

## H. Gemini verdict

Transport: rigorous and correct. Live evidence: HTTP 200 with locally valid structured outputs on a handful of synthetic free-tier requests (including the 2-request M9E advisory) — wire and schema compatibility only. The compatibility Test A failure (`LOCAL_SCHEMA_INVALID`) cannot be attributed to a value because the text was discarded; the same payload's earlier comparative record shows a `category`-path rejection, consistent with — but not proof of — a runbook/category mismatch. Fix with contract v2 and structure-only failure diagnostics. Pinned model IDs and price constants need re-verification against the official pages. Free tier must stay synthetic-only.

## I. Evaluation verdict

Offline deterministic tests are good engineering checks, not intelligence evidence. Needed: independent HOLDOUT-I (≥ 300 text + 120 lab scenarios, ≥ 60 % Bangla/mixed), suites EV-NLU/DIA/TOOL/PRO/SEC/REL/GEN/SOCC, ablations C0–C6 with **C2 (catalog planner, no model)** as the critical comparison, per-tier reporting, deterministic scoring (docs 18–19).

## J. Implementation roadmap

`WP-9a → WP-1 → (WP-3 ∥ WP-0) → WP-2 → independent run → owner shadow decision → WP-7 → WP-10`, with WP-4/5/6 in parallel after WP-1. December 10 realistically delivers the **MVP-shadow** slice only (doc 25 §3).

## K. Codex handover

Entry: branch from `feature/secure-terminal-integration` ≥ `06a3d43`; start with WP-9a then WP-1. References: docs 05–07, 12, 22, 23. Files: `scripts/ai/*`, `apps/api/src/evidence-runtime.ts`, `packages/shared/src/model-provider-contract.ts`, `packages/shared/src/index.ts`, `command-registry.ts`, `corporate-diagnostic-plan.ts`, `storage-advisory.ts`, `proactive-investigation.ts`, `endpoint-health.ts`. Gates: doc 25 §4 G1–G2. Do not touch PR #20, Codex reconciliation work or policy semantics.

## L. Antigravity handover

Doc 24: own HOLDOUT-I/GEN/ADV outside the repository; run EV suites per tier; owner authorization before any live provider call; stop conditions in §4.

## M. Git and workspace report

Branch `claude/project-thread-u8btzx` from `06a3d43`; worktree `/home/user/aiit-audit` (cloud container). Files added: `docs/ai-intelligence/architecture-audit/` (README, 00–29, `experiments/`). No production file modified; no branch, tag or worktree deleted. Owner's local checkouts were inspected read-only (doc 01 §3).

## N. Verification evidence

Typecheck exit 0; ESLint exit 0; Node 26.8.1 suite 352 tests: 322 pass, 4 fail (PostgreSQL absent ×2, container OS repair/ping behaviour ×2), 26 skipped (PostgreSQL); focused AI suites 78/78; experiment confirms `INVALID_CATEGORY` ambiguity. Not run: Playwright, PostgreSQL suites, real devices, live providers (doc 01 §4).

## O. Owner decisions required

Doc 29 §6 (12 items), chiefly: approve the bounded-orchestrator direction; data-class/cloud-AI policy and budget; appoint the independent evaluator; approve SOCC separation sequencing; confirm December 10 as MVP-shadow.

## P. Final readiness

| Architecture | Implementation | AI operational | Production |
| --- | --- | --- | --- |
| Ready for owner review | Ready for WP-9a/1/3/0 | Not ready | NO-GO (unchanged) |
