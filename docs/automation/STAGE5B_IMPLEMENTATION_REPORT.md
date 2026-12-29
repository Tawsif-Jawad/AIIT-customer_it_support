# Stage 5B implementation report

Stage 5B started on `development` at `5bbd9786678c7d58d8fb7d5dfa35764b9ba5d347` with local upstream ref `ebc0ca1de7405cc3cc6ee8374ba804105750711e`. The tracked tree was clean. All 48 baseline focused automation and recovery tests passed before editing.

The managed synthetic harness can now survive loss of the original orchestration process. A same-UID replacement validates its signed authority, takes the exclusive controller lock and discovers the retained PostgreSQL and directory authority. No new database migration or runbook is required. The managed fixture adds a file-backed directory witness and reuses the existing mailbox witness. The replacement resumes read-only work and reconciliation, with privileged dispatch held.

The checkpoint workflow pauses services, verifies the witnesses and writes a signed lineage manifest and archive. Current-lineage restore verifies the original retained state and promotes only a verified disposable database clone. A fresh local ingress secret replaces excluded runtime state. The active pointer is stored outside backup artifacts. Tests used an actual killed controller process and a replacement CLI, including recovery of a mailbox write with no receipt. Mixed generation, older checkpoint, missing anchor and stale directory state were denied.

See [handoff](HARNESS_HANDOFF_CONTRACT.md), [backup and restore](BACKUP_LINEAGE_AND_RESTORE.md), [security review](STAGE5B_SECURITY_REVIEW.md), [test evidence](STAGE5B_TEST_EVIDENCE.md) and [remaining gaps](STAGE5B_REMAINING_GAPS.md).
