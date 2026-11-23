# Run and ticket state machines

Stage 5 uses the existing privileged waiting, execution and reconciliation states. A verified mailbox updates evidence and notifies the employee while IT retains ownership.

Stage 4B retains the factual NEEDS_RECONCILIATION outcome independently of any [operator disposition](OPERATOR_RECONCILIATION.md).

Stage 4 persists AWAITING_APPROVAL before the scoped decision and NEEDS_RECONCILIATION after an uncertain claimed write. Tickets remain with IT. See [privileged recovery](PRIVILEGED_EXECUTION_RECOVERY.md).

> Stage 1 design baseline. See the [Stage 2 implementation report](STAGE2_IMPLEMENTATION_REPORT.md) for the implemented scope and refinements.

For the Stage 3 Outlook runbook, GUIDANCE_DELIVERED moves the ticket to RESOLVED_PENDING_CONFIRMATION with resolvedAt unset. Only requester confirmation sets the resolution timestamp for this pending guidance; rejection uses the existing IT handoff. See the [Outlook runbook](OUTLOOK_GUIDANCE_RUNBOOK.md).

Stage 3B printer recovery uses RESOLVED_PENDING_CONFIRMATION with resolvedAt unset. Only requester confirmation sets resolvedAt for this disposition. Initial health, mismatched recovery and unresolved diagnostics go to IT. See the [printer runbook](PRINTER_DIAGNOSTIC_RUNBOOK.md).

## Automation lifecycle

| State | Allowed next states and guard |
| --- | --- |
| CREATED | VALIDATING under admission transaction |
| VALIDATING | PLANNED for an exact eligible definition and bound target; BLOCKED on denial |
| PLANNED | QUEUED for read-only allow; AWAITING_APPROVAL for future supported writes; BLOCKED on policy denial |
| AWAITING_APPROVAL | QUEUED upon acceptable human decision; BLOCKED on denial or expiry; CANCELLED on allowed cancellation |
| QUEUED | RUNNING on exclusive claim; CANCELLED on allowed cancellation |
| RUNNING | SUCCEEDED on complete verified observation; FAILED on permanent or exhausted failure; RETRY_PENDING on safe transient failure or for the single scheduled recovery observation; BLOCKED on dispatch denial; NEEDS_RECONCILIATION on ambiguous external side effect |
| RETRY_PENDING | RUNNING when due; CANCELLED on allowed cancellation |
| NEEDS_RECONCILIATION | SUCCEEDED or FAILED by verified reconciliation; remains held if proof is insufficient |
| SUCCEEDED, FAILED, BLOCKED, CANCELLED | Terminal; no dispatch |

Admission states may occur in a single transaction and appear in audit rather than as separately visible snapshots. A denied request without resource visibility produces restricted audit and no public run. A confirmed fault can be a successful diagnostic with an unresolved ticket. A running read may expire into retry; a running write with a committed dispatch intent expires into reconciliation. Step states are CLAIMED, DISPATCHING, OBSERVED, RETRYABLE_ERROR, TERMINAL_ERROR, DENIED, ABANDONED and AMBIGUOUS. A new attempt appends a row. Terminal history is retained.

## Ticket correspondence

| Ticket status | Automation behavior |
| --- | --- |
| NEW / TRIAGED | Existing intake and classifier transitions. Admit only after reaching AI_HANDLING in the same transaction. |
| AI_HANDLING | Eligible enabled network intake remains here while run is queued, active or retrying. Known fault, unknown evidence, terminal failure or cancellation → ASSIGNED_TO_IT. Evidence meeting the runbook criteria → RESOLVED_PENDING_CONFIRMATION. |
| ASSIGNED_TO_IT / IN_PROGRESS | IT owns disposition. Late automation evidence may be recorded without changing ticket status. |
| AWAITING_APPROVAL | Existing human queue continues. Future write handling requires a dedicated reviewed policy. Stage 2 never creates a privileged request. |
| FAILED_RETRY | Existing ticket state retained. New read retries stay in the run timeline and do not set this status. |
| RESOLVED_PENDING_CONFIRMATION | Existing owner accepts through CLOSED or rejects through REOPENED, which the route immediately assigns to IT. Record the related run ID. |
| ESCALATED_TO_CTO | Existing IT escalation and dedicated SLA worker paths apply. CTO review guards remain effective. |
| CLOSED | Preserve closure. Late results can append run evidence without touching ticket state or timestamps. |

The existing SYSTEM_SERVICE validator already allows AI_HANDLING → ASSIGNED_TO_IT or RESOLVED_PENDING_CONFIRMATION. Stage 2 requires no new service transition or public service authentication. Under the finalization transaction compare ticket version/generation, requester scope and status against the bound admission snapshot. If a human or SLA has changed the relevant state, record the run outcome and a suppressed transition event. Any approval, escalation, or reopen path stays under existing authority. Normal JSON intake and disabled-feature behavior retain existing triage.
