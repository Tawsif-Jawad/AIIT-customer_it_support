# 03 — AI Maturity Assessment

## 1. Method

A single completion percentage would hide the difference between code that exists, code that is tested, and behaviour that is proven in an office. Each level is therefore scored against **explicit criteria**, and each criterion carries the **strongest evidence grade** that exists for it:

| Grade | Meaning |
| --- | --- |
| — | Absent |
| I | Implemented in code at the baseline |
| T | Exercised by repository tests (offline, deterministic or recorded) |
| L | Demonstrated in the controlled lab/SOCC or a live-provider run on synthetic data |
| O | Demonstrated in real operation on real devices with independent ground truth |

A level is **achieved** only when every criterion reaches at least T and the core criterion reaches L. Optional numeric summary (not used for decisions): criterion score I=1, T=2, L=3, O=4, averaged per level; uncertainty is dominated by sample size (doc 19) and is reported qualitatively.

## 2. Assessment

| Level | Criteria | Grade | Verdict |
| --- | --- | --- | --- |
| **0 Conventional IT software** | Ticketing, SLA, assets, approvals, notifications, roles | T/L (Playwright, PostgreSQL suites reported; [DOC]) | **Achieved** |
| **1 Rule-based automation** | Registry-bound diagnostics, approval-gated repairs, verification, emergency stop | T, L (Linux lab; Windows partly gated) | **Achieved** (strongest area) |
| **2 Conversational intelligence** | (a) semantic NLU beyond keywords — **—** (b) multi-turn context — **—** (c) bilingual employee text — I/T (templates) (d) clarification — I (fixed form questions) | Mostly absent | **Not achieved.** Bilingual UX exists; understanding is keyword-based. |
| **3 Evidence-driven diagnostic intelligence** | (a) dynamic tool selection — **—** (b) hypotheses — **—** (c) evidence citation and contradiction check — T/L for storage only (d) recognises insufficient evidence — T/L for storage (`UNCONFIRMED`) | One narrow vertical | **Not achieved.** A correct, narrow storage prototype exists. |
| **4 Controlled agentic troubleshooting** | (a) adaptive planning — **—** (b) authorized remediation — T/L (c) outcome verification — T/L (command re-check) (d) bounded loops — I (fixed sets cannot loop) | Execution side ready, reasoning side absent | **Not achieved.** The *control plane* for Level 4 is largely present; the *planner* is not. |
| **5 Proactive enterprise intelligence** | (a) continuous monitoring — I/T (storage only) (b) incident correlation — **—** (c) proactive intervention — T (storage investigation) (d) organizational knowledge — **—** | Seed only | **Not achieved** |
| **6 Verified adaptive organizational intelligence** | Feedback capture, measured improvement, independent evaluation | **—** | **Not achieved** |

**Overall:** AIIT is a **mature Level 1 system with a Level 4-grade safety control plane and a Level 3 prototype in one domain (storage).** That is a good foundation — most projects build the reasoning first and the controls last.

## 3. Implemented vs tested vs operationally ready

| Area | Implemented | Tested | Operationally ready |
| --- | --- | --- | --- |
| Deterministic triage | Yes | Yes (66 synthetic cases) | Not for real corporate language (no independent data) |
| LLM advisory | Storage only | Yes (offline + 2 live synthetic) | No (production profile forbids) |
| Diagnostics execution | 25 diagnostics × up to 3 OS | Yes; Linux lab; Windows environment-gated | Not accepted on real corporate endpoints |
| Repairs | 4 enabled + scoped cleanup 1.3.0 | Yes | Owner-gated (Phase 2D blocked on approvals) |
| Monitoring | Storage | Yes | Not accepted on real devices |
| Correlation, RAG, memory, learning | No | — | — |

## 4. What AIIT can and cannot do today

**Can:** route a ticket by keyword to the right queue; refuse or escalate high-severity, privileged, cross-unit and injection-looking requests; run signed, bounded read-only diagnostics on enrolled devices; execute a few approval-bound repairs with verification; detect sustained low disk space and investigate it; explain storage findings with evidence citations; fall back safely when anything fails.

**Cannot:** understand a description it has no keyword for; handle two problems in one message; choose the next diagnostic based on the last result; consider and rule out competing causes; read its own diagnostic output for anything but storage; detect CPU, memory, service, connectivity or crash problems proactively; recognise that ten employees share one outage; retrieve policy or past resolutions; learn from outcomes.
