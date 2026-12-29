# Stage 4B implementation report

Stage 4B extends fictional unlock recovery on `development` from `6147d800ab9974d35ca673b7465d11760578ac4f`. The local upstream ref was `ebc0ca1de7405cc3cc6ee8374ba804105750711e`. The tracked tree started clean. All 35 focused automation tests passed before editing.

Stage 4 required a surviving in-memory fixture. Stage 4B persists fictional state and the operation journal as one atomic snapshot in the disposable cluster directory. A retained restart reopens the same epoch, and a missing snapshot creates an isolated replacement epoch. The worker can correlate evidence from the retained authority, or leave a factual unknown outcome on epoch loss even if the replacement account appears unlocked.

The existing worker fences interrupted runs and performs bounded read-only reconciliation. It never retries a claimed unlock. PostgreSQL adds retry tracking, fresh-session provenance and an immutable one-per-run operator disposition. Committed claim identity and recorded receipts cannot be rewritten through subsequent updates. Scoped IT review uses the same authentication and ticket UI and preserves the underlying factual result.

See [harness recovery](HARNESS_LOSS_RECOVERY.md), [operator reconciliation](OPERATOR_RECONCILIATION.md), [security review](STAGE4B_SECURITY_REVIEW.md), [test evidence](STAGE4B_TEST_EVIDENCE.md) and [remaining gaps](STAGE4B_REMAINING_GAPS.md).
