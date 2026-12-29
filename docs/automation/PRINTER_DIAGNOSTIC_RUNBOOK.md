# Synthetic printer queue diagnostic

`synthetic.printer.queue.diagnostic` v1.0.0 is a LOW_DIAGNOSTIC, SYNTHETIC_ONLY runbook. The isolated office adds catalog ID `cat-synthetic-printer-queue` with slug `printer-queue-diagnostic`. The deterministic triage tool selector is `diag_synthetic_printer_queue`. The selector records no observation.

## Admission and target

The existing policy requires an active employee, ownership, the employee's SBU, an eligible low- or medium-severity ticket, and the exact registered category and tool. The server derives one printer identity per fixture segment. Ticket text can select only a bounded availability or queue symptom. Unsupported, ambiguous and configuration requests route to IT at intake. Request payloads provide no printer identifier or transport destination.

## Observation

The existing authoritative synthetic fixture provides printer and queue state, fixture epoch, SBU, segment, printer ID, monotonic segment revision and observation time. It supports separate injected printer failure, confirmed queue failure, and unobservable queue state. When the printer is unavailable, the queue is unknown. The fixture models neither individual jobs nor spool depth. The attempt ties the evidence to the run and its dispatch authorization.

At completion the repository verifies exact target, schema, valid time within five seconds, and the current fixture revision. With a two-second adapter timeout, ten-second lease, one-second retry delay and 30-second deadline, a run has at most two attempts. An unknown snapshot and a timeout are separate outcomes. The worker can repeat a read when the existing policy permits.

| Outcome | Ticket disposition |
| --- | --- |
| PRINTER_HEALTHY | Initial healthy or unmatched recovery evidence goes to IT. |
| PRINTER_UNAVAILABLE | Record the unreachable printer and unknown queue. Retry within budget, then hand off if unresolved. |
| PRINT_QUEUE_UNAVAILABLE | Record that the printer responded while its queue was unavailable. Retry within budget, then hand off if unresolved. |
| UNKNOWN / TIMEOUT / SIMULATOR_UNAVAILABLE | Keep the failure reason and any valid partial observation. Retry within budget and hand off if the diagnostic remains inconclusive. |
| PRINTER_RECOVERED | Require a prior valid observation matching the ticket symptom and a fresh healthy observation on the same fixture and printer with a later revision and observation time. Await requester feedback. |

Recovery describes the synthetic fixture. It does not confirm that the employee's problem is resolved. The ticket uses RESOLVED_PENDING_CONFIRMATION with `resolvedAt` unset. The requester confirms through the existing close path, or rejects through the existing IT handoff path. No diagnostic alters a printer or queue.
