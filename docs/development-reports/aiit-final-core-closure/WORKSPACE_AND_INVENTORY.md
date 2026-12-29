# Workspace audit and retained request inventory

Audit date 1 December 2026, Asia/Dhaka. The assignment used separate managed worktrees for AIIT and SOCC. The active office continued using its original source and retained runtime.

| Source inspected | Branch or state | Initial revision | Initial working state |
| --- | --- | --- | --- |
| AIIT primary | `codex/aiit-native-enrollment-readiness` | `d5161d800d3fc828f45114afb9e7b401f372b813` | Unstaged roadmap, README and SOCC documentation. Untracked closure evidence and pre-existing images. Empty index. |
| AIIT integration worktree | `codex/aiit-release-integration` | `d5161d800d3fc828f45114afb9e7b401f372b813` | Four staged embed files. Index content matched Git tree `8abfc0eac1b37b7fa3dec9a587b159827777e2d8`. |
| AIIT feature worktree | `feature/workstation-aiit-embed` | `fd004ecd634bca9d2edb4b75b834e594d0a7332a` | Clean. Reviewed commits `8e1ffdb`, `99d329b` and `fd004ec`. |
| Standalone SOCC primary | `codex/socc-core-stabilization` | `ffea85c6ef40b775c85998abecf5bd51a317fb00` | Unstaged bridge and workstation code plus existing visual and journey evidence. |
| SOCC consolidation | `codex/socc-release-integration` | `7fb5f50772583ec092dabe51fa3fecd8eaa480b4` | Clean. This checkout supplied the standalone SOCC source baseline. |
| Claude worktrees | `claude/dreamy-leavitt-6f7783`, `claude/intelligent-vaughan-bcb42e` | `b6fae621ad52d3fc6b633ad923db6df1a8de1fb8` | Clean. |
| Terminal TC-3R.1 | `codex/aiit-tc3r1` | `9b44bb5a99cba3c219d770d37b23ed1f48727283` | Clean. |
| Antigravity worktree | Detached `day7_argon_review_v2` | `f0fd3a1fb682e7eec17b0345280a19207678f02a` | Clean. Separate QA evidence is still due for this pair. |

The baseline AIIT checkout also contains a vendored `socc/` tree. The accepted standalone repository supplied the paired SOCC candidate. Existing milestone reports record earlier lab verification for real mail, workstation UX and terminal prerequisites. Those results remain historical evidence for their respective builds. [AIIT integration acceptance](../../socc-integration/FINAL_ACCEPTANCE_REPORT.md) · [Native terminal readiness](../native-enrollment-9b/REPORT.md)

## Open synthetic test requests

Verified against the running synthetic preview's retained PostgreSQL database over its local socket. The retained manifest and PostgreSQL system identifier matched before a read-only query retrieved request status, current assignee role, scenario summary and ticket events. No ticket write was performed.

| Request | Current route | Stored assignee role | Synthetic scenario | Recorded reason it remains open | Disposition for authorized review |
| --- | --- | --- | --- | --- | --- |
| REQ-2026-1002 | CTO review | IT administrator | Shared mail server unreachable | Shared infrastructure outage escalated for visibility, followed by SLA resolution breach | CTO assesses service-wide recovery evidence and disposition. |
| REQ-2026-1003 | CTO review | IT administrator | Mail account rejects password | Hands-on IT referral followed by SLA resolution breach | CTO reviews the breach and routes any follow-up account evidence to IT. |
| REQ-2026-1004 | CTO review | IT administrator | Inbox sync fails on workstation-001 | Hands-on IT referral followed by SLA resolution breach | CTO reviews the breach and requests verified sync evidence from IT. |
| REQ-2026-1007 | CTO review | IT administrator | Incoming mail fault | Recovery could not be verified, followed by SLA resolution breach | CTO reviews service readback and the prior reconciliation. |
| REQ-2026-1010 | CTO review | IT administrator | Generic Outlook email problem | Specialist referral followed by SLA resolution breach | CTO requests a specific symptom and IT diagnosis before disposition. |
| REQ-2026-1013 | CTO review | IT administrator | Incoming mail fault | Recovery could not be verified, followed by SLA resolution breach | CTO reviews service readback and the prior reconciliation. |
| REQ-2026-1015 | IT queue | IT administrator | Workstation cannot reach its inbox service | Repair verification did not establish recovery | Scoped IT reviews the existing attempt and rechecks delivery with approved evidence. |
| REQ-2026-1016 | IT queue | IT administrator | Workstation cannot reach its inbox service | Repair verification did not establish recovery | Scoped IT reviews the existing attempt and rechecks delivery with approved evidence. |

A staff account in the authorized workflow role and separate owner authorization are required before mutating requests in the running office. Any successful resolution still requires workflow-appropriate recovery evidence and confirmation.
