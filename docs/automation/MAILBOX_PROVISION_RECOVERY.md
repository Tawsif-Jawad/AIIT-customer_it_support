# Fictional mailbox recovery

Stage 5B integrates mailbox witness validation with [managed handoff and backup restore](BACKUP_LINEAGE_AND_RESTORE.md).

The mailbox simulator owns two PostgreSQL records per epoch. SyntheticMailboxSnapshot holds fictional account state and the operation journal. SyntheticMailboxWitness holds a monotonic generation and SHA-256 digest of the exact snapshot. An adapter read accepts evidence only when both generation and digest match. The witness rejects deletion and non-monotonic updates. The simulator commits the snapshot and witness together in a transaction separate from the application entitlement and receipt.

A recovered worker uses the existing lease and one-time entitlement rules. After dispatch, reconciliation can verify only a matching journal operation and independent mailbox readback. An existing mailbox created by a different operation cannot prove the current request succeeded. An unchanged authoritative no-mailbox state and absent matching operation can establish no write. A missing snapshot, stale generation/digest, missing evidence or foreign epoch preserves UNKNOWN_OUTCOME and exposes the case to independent IT disposition. Claimed entitlement remains consumed in every case.

The rollback test replaces the simulation snapshot with an older valid row with the same epoch, after the synthetic write and before receipt recording. The witness retains the newer generation and digest, which prevents reading the older row as evidence of no write. Restoring the matching current snapshot does not silently reopen an already-disposed investigation.

The shared disposable PostgreSQL instance is an implementation convenience. The witness is independent of a fixture-only snapshot restore. Rolling back the entire PostgreSQL cluster, including witness and application entitlement, is outside the proven threat model. Retained restarts use the existing harness handle. Automatic rediscovery after loss of that orchestration process remains outside this milestone.
