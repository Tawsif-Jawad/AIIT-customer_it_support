# Privileged execution recovery

Stage 5B replacement controllers reconcile spent entitlements and keep privileged dispatch held. See [handoff](HARNESS_HANDOFF_CONTRACT.md).

Stage 5 mailbox recovery adds a [snapshot generation and digest witness](MAILBOX_PROVISION_RECOVERY.md) to detect a stale restore within the same epoch.

Stage 4B supersedes the in-memory-only lifetime limitation for retained disposable restarts. See [harness-loss recovery](HARNESS_LOSS_RECOVERY.md).

| Interruption | Disposition |
| --- | --- |
| Awaiting approval | No worker execution. Expiry blocks the run and retains approval history. The requester can cancel pending execution. |
| Worker lease expired before durable dispatch claim | Abandon the scheduling attempt. A new lease can claim once within the two-attempt scheduling budget. |
| Durable dispatch claim exists, outcome absent | Fence the expired worker, set NEEDS_RECONCILIATION and perform a read-only sweep. Never issue another write from this entitlement. |
| Matching fixture operation journal and independently read unlocked account with matching revision | Save a verified receipt. Commit the outcome, ticket history and notification intent together. |
| Same fixture confirms the original locked revision and no operation exists | Record NO_WRITE_VERIFIED and leave the ticket for IT. The original entitlement remains spent. |
| Fixture unavailable, data mismatch, or no evidence of which action performed a state change | Keep NEEDS_RECONCILIATION with a manual-review disposition. The ticket remains in the IT queue and cannot re-execute through this run. |

Dispatch occupies one unique authorization row per approval and run. The fencing token, attempt and claimed time are committed before the fixture call. The worker re-locks the run and holds compatible identity, ticket and approval locks while it checks the action and calls the synchronous in-memory fixture. A failed database recording transaction cannot undo the already-applied fixture change. Restarting the worker within the same fixture lets the sweep verify that change from the journal key, target and revisions. The final receipt is durable in PostgreSQL. The fixture journal lasts for the harness lifetime.

The readback contract does not infer authorship from an unlocked flag alone. Full harness loss has no verified replay or recovery path. The runtime only claims its own fixture epoch. There is no external exactly-once guarantee.
