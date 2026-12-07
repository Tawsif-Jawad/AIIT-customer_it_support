# Repair, authorization and recovery evidence

| Scenario | Isolated evidence |
| --- | --- |
| A — verified DNS repair | Direct lookup failed during the fault. SOCC accepted one repair and DNS lookup resumed. AIIT advanced the ticket without an IT update. The worker sent the notice and the employee closed the request. |
| B — negative verification | A parallel synthetic power fault blocked DNS even though the repair command completed. Live readback remained negative, the ticket went to IT, and its notice said that verification failed. |
| C — duplicate receipt | Concurrent delivery and later replay left one transition, one audit, one notification and one durable job. |
| D — unauthorized action | Privileged directory incident rejected by the dedicated DNS endpoint. SOCC regression also verifies generic approved records cannot authorize privileged operations. |
| E — interrupted reconciliation | The response was dropped after SOCC committed. SOCC restarted from the same scratch state. A new bridge instance recovered the receipt with one total physical fixture action. |
| F — wrong association | Wrong ticket, incident, stale proof, unrelated device, mismatched action and fabricated verification fields rejected. A deliberately superseded ticket version also rejected an otherwise valid receipt. Source credential and scoped authenticated session are required. |
| G — requester rejects | Existing requester reopen routed to IT. Replayed evidence did not restore the earlier pending-confirmation status. |
| H — notifications | English and Bangla both passed with successful and failed readback using the real PostgreSQL outbox and local transport. |
| I — human escalation | An unsupported synthetic power problem followed the IT Support path. A scoped IT account escalated it to the CTO through the existing policy. |

A durable notification job is created once per reconciled outcome. External SMTP delivery can be retried and can have an ambiguous acceptance boundary. The staging fixture explicitly exercises that boundary.

Application regressions exercise bound approval, expiry, consumption, replay and scoped access for the existing fictional unlock/mailbox paths. The SOCC DNS path cannot invoke these operations. Evidence for older privileged workflows is separate from DNS readback.

[Machine-readable integrated results](evidence/integrated-result.json) · [Executable integrated scenario](evidence/verify-socc-reconciliation.mjs)

[Browser preview evidence](evidence/preview-browser-result.json) and its [reproduction script](evidence/verify-preview-browser.mjs) exercise the actual notification and closure controls.
