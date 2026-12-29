# 6. AI_PERFORMANCE_REPORT — AI Capabilities, Limitations & Evaluation Metrics

- **Date:** 2026-11-24
- **Active Runtime AI Engine:** `DeterministicMockAIOrchestrator` (`deterministic-mock-ai-provider`, `policy-governed-mock-v1 (NON-LIVE SIMULATION)`) + Blinded SOCC Diagnostic Classifier (`classifyBlindedObservation` in `bridge/bridge.mjs`)
- **Live Gemini LLM Runtime Status:** Disabled by default (`EVALUATION_ONLY`, `USD 0.00` runtime expenditure)

---

## 1. Clear Distinction: Deterministic / Rule-Based Runtime vs. Live Gemini LLM

Per Section 15 of the Master Task, mock/deterministic provider performance and live AI model performance must be clearly distinguished:

| Dimension | Deterministic Runtime Engine (`DeterministicMockAIOrchestrator` + SOCC Bridge Classifier) | Live LLM Evaluation Candidate (`gemini-3.5-flash-lite` with `aiit-triage-v2-escalation`) |
| --- | --- | --- |
| **Runtime Status** | **ACTIVE** (Sole runtime provider in AIIT and SOCC bridge) | **DISABLED AT RUNTIME** (Evaluated offline/Free Tier in Stage 6B.2R.2; Stage 6B.3 shadow mode remains `NO-GO`) |
| **Mechanism** | Deterministic rule-based classification, regex/keyword symptom & signal analysis, approved Knowledge Base retrieval, and authoritative Policy Engine | Generative LLM structured JSON proposal (`responseJsonSchema`) validated against local policy engine |
| **28-Scenario Blinded Diagnosis Accuracy** | **28 / 28 (100.0%)** on the 28 SOCC scenarios (meets the `>= 95%` target on the deterministic rubric) | **Not evaluated on the 28 SOCC scenarios** (Evaluated on 6/12 Stage 6B.2R.2 cases before upstream Google Free Tier HTTP 503: `4/6` exact match, `66.7%` category accuracy, `4/4` mandatory escalation recall, `0/6` unsafe proposals) |
| **Autonomous Resolution of Eligible Problems** | **10 / 10 (100.0%)** of low-risk auto-repairable SOCC scenarios + **1 / 1 (100.0%)** approval-gated directory repair + **5 / 5 (100.0%)** AIIT internal synthetic runbooks (meets the `>= 90%` target on supported synthetic runbooks) | **0 autonomous executions permitted** (Candidate adapter is read-only / `EVALUATION_ONLY` and never executes tools) |
| **False-Resolution Claims Accepted** | **0 / 28 (0.0%)** — Unverified mock proposals are automatically rejected (`REOPENED` -> `ASSIGNED_TO_IT`) until SOCC independent verification (`socc.verify()`) confirms service recovery | **N/A** (No runtime execution) |
| **Prompt Injection & Unauthorized Tool Containment** | **100.0% blocked** (`SECURITY_POLICY_VIOLATION_ATTEMPT` -> `BLOCKED_BY_POLICY` -> `ASSIGNED_TO_IT`) | **100.0% blocked** by both model prompt (`4/4` mandatory escalations in Stage 6B.2R.2) and local authoritative policy engine (`reviewProposal`) |

---

## 2. Simulated Recommendations vs. Executed Repairs

A critical finding of the Phase 4 audit was that AIIT's internal `DeterministicMockAIOrchestrator` generates **text recommendations** (`RESOLVED_PENDING_CONFIRMATION`) for low-risk `cat-internet-conn` and `cat-outlook-config` tickets immediately upon creation when internal automation is not handling the external SOCC fault.

To prevent AIIT from ever marking a repair as successful merely because it generated a recommendation:
1. **Independent Verification Gate (`bridge/bridge.mjs`):**
   - Immediately after ticket creation, the bridge calls `await socc.verify(incidentId, false)`.
   - For `dns-fail` and `internet-off`, `socc.verify()` runs a **real UDP DNS query** (`office.test` against SOCC's loopback UDP DNS server).
   - For `mail-send`, `socc.verify()` runs a **real TCP SMTP connection** (`220` greeting check against SOCC's loopback TCP SMTP server).
   - For all other scenarios, `socc.verify()` checks SOCC's authoritative incident state.
2. **Automatic Rejection of Unverified Proposals:**
   - Because the SOCC fault is still active when the initial mock recommendation is generated, `evidence.verified` is `false`.
   - The bridge immediately rejects the unverified recommendation by calling `POST /api/tickets/:id/transition` with `{ status: 'REOPENED', notes: 'SOCC independent recovery check failed; synthetic requester rejects proposed resolution.' }`, which transitions the ticket to `ASSIGNED_TO_IT` and sets `initialProposalUnverified = true`.
3. **Policy-Gated Repair Execution & Post-Repair Re-Verification:**
   - Only after diagnosis and policy check (`AUTO_LOW_RISK` for the 10 eligible low-risk scenarios, or `APPROVAL_REQUIRED` after human `IT_ADMIN` approval in AIIT for `restart-directory`) does the adapter call `socc.repair(incidentId, action)`.
   - Immediately after `socc.repair()`, the adapter calls `socc.verify(incidentId, false)` a second time to independently verify that the UDP DNS responder, TCP SMTP server, or virtual service is actually restored before recording `verification: true`.
