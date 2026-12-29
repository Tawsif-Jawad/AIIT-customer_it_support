# Stage 5 remaining gaps

- The simulated store uses the disposable PostgreSQL instance. Complete restoration of all trust stores, including the monotonic witness and execution authorization, is outside the proven threat model. Shared-cluster tests do not establish interoperability or recovery for a real external mail system.
- Retained-harness restart requires its existing cluster handle. Automatic recovery discovery following orchestration-process loss remains open. Missing or mismatched mailbox lineage fails closed.
- The synthetic reviewer nomination uses the first explicitly granted fixture IT identity per SBU. Enterprise nominations, delegation and backup approvers require separate governance.
- Day 13 remains PARTIAL at the vulnerability gate. Day 14 remains ON HOLD, and production remains NO-GO. Hosted CI is unverified.

## Stage 6 recommendation

Harden privileged recovery operations with an explicit retained-harness handoff and an independent backup-lineage contract before expanding the write catalog.
