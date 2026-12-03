# Stage 3 implementation report

Stage 3 adds the Outlook configuration guidance runbook to the existing isolated synthetic Automation Engine. The baseline was `development` at `74d97891b88c91b4f320175754c82cd88a02ae6d`, with `origin/development` locally at `ebc0ca1de7405cc3cc6ee8374ba804105750711e`. The Stage 1 commit was `de15bd97e9a75aecfd751ca90276e4ecbd45fa43`. The tracked working tree was clean at intake and the Stage 2 network regression suite passed before the implementation began.

## Registry and integration

The registry matches the authoritative service category and deterministic proposed tool. Entries pin the ID and version, employee role, synthetic scope, risk, input and output schema, execution budgets and disposition strategy. Repository admission, dispatch and finalization use the pinned entry. Outlook guidance shares the existing worker, scoped API, transaction boundaries, claims, attempts, decision history and notification path. The existing evidence JSON column and outcome field hold the Outlook evidence and result codes. No migration was needed. A single ticket still has one run.

The synthetic harness seeds four approved instruction sources. Ordinary application startup and the development database retain their existing behavior. The Outlook executor reads the scoped ticket and a pinned approved source, returns only reviewed instructions, and revalidates their identity, content, approval and version at finalization. Network evidence and recovery rules remain in force for network runs.

## Ticket and portal

GUIDANCE_DELIVERED records a successful execution. The existing pending-confirmation ticket state has an unset resolution timestamp until the requester confirms success. A rejection routes to IT and retains the guidance history. Missing, altered or unsupported knowledge hands off without instructions. Pending guidance is shown with its source and a requester-facing feedback action. Staff retain existing ticket and evidence visibility; the requester confirms successful guidance.

See the [Outlook runbook](OUTLOOK_GUIDANCE_RUNBOOK.md), [security review](STAGE3_SECURITY_REVIEW.md), [test evidence](STAGE3_TEST_EVIDENCE.md) and [remaining gaps](STAGE3_REMAINING_GAPS.md).
