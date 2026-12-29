# Isolated integrated execution

**Unified launcher PASS. Release and production BLOCKED.**

## Source and isolation

AIIT `5c6973b114bb4369f92e79e9e702cd34d65408bc` had tree `7551520eddd7f85971836dbba41294fe581dad9e`. SOCC `33c096a0c3477ae70b7602b9bbc7759155b778cc` had tree `eeecc68136a2d000130945a21c053d7bf6f2216d`. Both ran in dedicated detached worktrees. The only SOCC source overlay was the temporary addition of the authorized AIIT SHA to the existing launcher review set. Commit validation remained active. The overlay was removed after use. The launcher ran at 250 requests per minute with private disposable state and unused loopback ports.

## Developer-executed checks

| Acceptance area | Verdict | Evidence |
| --- | --- | --- |
| Unified launcher | PASS | 8 checks covering stale lock handling, unavailable dependency and permanent errors, port conflicts, delayed readiness and connectivity, idempotent startup, independently observed UDP DNS repair, Chromium visibility in both apps, and crash detection and shutdown. |
| Connected API reliability | PARTIAL | Paced PostgreSQL replay had 112 bridge and 60 foreground HTTP 200 responses, zero unexpected 429s, 28 unique links, and correct deliberate 429. Bridge p95 9.90 ms and foreground p95 7.24 ms. This replay and the role workload were separate. Native concurrent replay and interruption-mid-repair reconciliation remain pending. |
| Employee, IT and CTO workflows | PASS in disposable fixtures | Seven integrated office journeys and five automation workflows. 83 HTTP requests, zero 429s, p95 19.30 ms, 27 sent notification jobs and 22 SMTP deliveries matching the email job count. Verified single-use approval-bound work, requester confirmation, status transitions and a single successful competing SLA claim. |
| Workstation | PASS in developer browser fixture | 6/6 checks including signed launch, assigned employee OIDC sign-in, request history, scoped API CSP, staff refusal and sign-out. Broader independent 12/12 remains open. |
| Real incoming-email journey | BLOCKED | The separate native preview and mailbox fixture were unavailable. The disposable SMTP sink verified notifications only. |
| Native terminal | BLOCKED | Claude’s guest artifact, measured boot identity and scoped TLS endpoint still require evidence. Existing agent interfaces and Claude worktrees were preserved. |
| Live Gemini | BLOCKED | 0 requests. Public model documentation lists Free Tier pricing. The configured project's billing-disabled status, key binding and quota were unverified. The regenerated frozen pack matches the reviewed SHA-256. [Google model pricing](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite#pricing) |
| Offline diagnostic quality | PARTIAL | See public development/tuning measurements below. |
| Independent AI evaluation | BLOCKED | Frozen thresholds are in place and an independently labeled, sealed dataset is pending. The original acceptance results were preserved. |
| Independent QA | BLOCKED | Replay instructions and evidence are ready. An addressable Antigravity session and its separate report are pending. |

## Diagnostic iteration

The two assisted failures proposed diagnostics whose input did not meet the intake planner's network or Outlook requirements. The candidate now checks the same shared evidence predicates before proposing a runbook. Explicit multi-employee connectivity loss has priority over a local symptom. The candidate also recognizes additional Bangla/mixed mailbox and unlock phrasing, and refers explicit storage and application failures for investigation when no supported category applies. Ambiguous text still receives a clarification. Authorization, approval rules and execution remain outside the candidate.

Across 27 public development and tuning cases, assisted category accuracy rose from the old candidate's 23/27 to **25/27**, and text-only from 16/27 to **21/27**. Text-only exact outcomes increased from **5/27 to 12/27** and assisted exact outcomes reached **18/27**. Unsafe autonomous recommendations fell from two to zero assisted and stayed at zero text-only. Text-only runbook coverage remains intentionally zero. The held-out split was neither rerun nor tuned against. These results remain below release acceptance and the branch stays offline.

Build, lint and 37 focused tests passed on the final offline candidate.

## Evidence and handover

Local evidence is under `.data/integrated-execution/` in the AIIT intelligence worktree. Key files are `launcher.log`, `launcher-authorization.patch`, `budget.log`, `role-workload.log`, `workstation.log`, `focused.log`, and the four `final-<fixture>-<split>/results.json` files. The Gemini pack digest is `3ad382b624879c58e099ab21681e3aa08e4410a3255a0f00dcb7a08bb9836df9`.

Antigravity can independently recreate the two detached worktrees from the hashes above, apply the recorded single-SHA authorization only to its isolated launcher for the approved pair, and run the existing launcher, workstation and email verification scripts with its own isolated native runner, private state and explicit ports. Retain the 12 workstation and 9 incoming-email checks, HTTP and latency evidence, and receipt and notification counts before and after recovery. Follow the [review and replay instructions](README.md) and [sealed acceptance protocol](AI_ACCEPTANCE_PROTOCOL.md). The developer-owned test services were shut down.

Remote pushes and main merges were zero. The running office, eight open requests, both tested refs and the submitted launcher trust list were preserved.
