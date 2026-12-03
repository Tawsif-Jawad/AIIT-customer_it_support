# Stage 1 verification and Stage 2 acceptance cases

Stage 1 executable coverage is the shared observation contract plus existing compiler, lint, ticket, authorization, approval and PostgreSQL regressions. The tests use a standalone copy, a sanitized environment and harness-owned disposable fixtures. See the [acceptance report](STAGE1_ACCEPTANCE_REPORT.md) for results.

## Stage 2 required tests

| Area | Stimulus | Required evidence |
| --- | --- | --- |
| Intake and compatibility | Eligible employee submits network ticket with feature enabled, disabled and under JSON | Enabled PostgreSQL creates one run and remains AI_HANDLING. Disabled/JSON uses current workflow. |
| Authorization | Other employee, customer, another SBU, revoked user, forged target, wrong category, or HIGH/CRITICAL | No forbidden dispatch; scoped 401/403/404 cases; normal high/critical IT routing. Existing IT and CTO authorization intact. |
| Replay/concurrency | Same request key, different key for same generation, retry after response loss, two workers | One run, one current lease, same replay ID, no duplicate ticket change or notification. |
| Fixture evidence | Healthy, DNS failure, gateway failure, both faults, repaired fixture, unknown response | Compare persisted observations and fixture revision with injected state; healthy alone never proposes closure; only matching and observed recovery can offer confirmation. |
| Missing fixture and timeout | Lost fixture, unknown segment, stale epoch, slow adapter and retry exhaustion | Explicit outcomes, bounded retries and IT fallback; no fabricated evidence. |
| Crash and late response | Stop worker before result commit; expire lease; restart against same fixture; stale result arrives | Abandoned attempt is retained; new attempt uses fresh evidence; stale commit rejected. |
| Ticket races and feedback | Employee rejection, approval/assignment/SLA escalation during run, closure confirmation | Rejection routes to IT with evidence; stale automation cannot overwrite human/SLA state; service cannot close/CTO-escalate via ticket-transition route. |
| Finalization integrity | Transaction abort after preparing evidence, history or notification | No partial finalization or duplicate intents on retry; restored DB retains execution evidence. |
| UI | Existing employee, IT and CTO journeys plus network progress and evidence | Browser reads and feedback remain correctly scoped; unsupported routes disabled. |
| Isolation | Run with deny-by-default synthetic harness, monitor attempted adapter calls | Only scoped snapshot calls and harness-owned data paths. No endpoint accepted from ticket or AI. |

Future privileged cases are specified in [approval and execution authorization](APPROVAL_EXECUTION_SECURITY.md). They are design checks for Stage 1 and executable gates for any later privileged milestone. Day 14 workloads, scans and full-office readiness are outside this verification.
