# Stage 5B security review

- The only discoverable office is a same-UID private root inside the local disposable namespace. The controller verifies signed metadata and the PostgreSQL and fixture identity before serving an attached office. Its loopback listener is an ownership lock, with no management protocol on that socket.
- Attach and restore run in recovery-only mode. Privileged claims remain consumed and uncertain writes cannot replay. A held privileged run may remain queued while reads and verified reconciliation proceed.
- The directory witness rejects incompatible bytes or epoch. Mailbox generation and digest validation remains active. Backup signature checks are distinct from checking freshness against a surviving current authority.
- Restore uses a staged clone and validates readback before promoting it. Credentials for active ingress and synthetic OIDC sessions and pending flows are excluded. Artifact manifests contain digests and correlation IDs. Restore decisions are auditable.
- All verification used synthetic fixtures and owned loopback services. No release governance, Grype gate, or Day 14 controls were changed.
