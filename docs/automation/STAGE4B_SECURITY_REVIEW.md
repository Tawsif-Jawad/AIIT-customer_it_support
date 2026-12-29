# Stage 4B security review

- The durable journal remains in the harness-owned disposable directory. Account writes still require the existing bound approval, single-use claim, live fenced lease, matching epoch and exact target. Restart and review paths perform only reads of the synthetic directory.
- A new epoch has no authority to prove an older execution. The engine relies on the operation journal and exact revision or the unchanged original locked state. Metadata and current account state alone cannot establish success.
- Operator review requires current same-SBU IT scope. Disposition also requires a fresh OIDC session and an independent reviewer. Employees, customers, disabled accounts, out-of-scope IT and the original approver have no disposition capability.
- PostgreSQL protects the claim identity, execution receipt and operator disposition. Row locking, version checks and unique keys prevent duplicate or conflicting decisions. The operational disposition cannot promote unknown evidence to verified success or trigger a write.
- All tests use fictional identities and disposable loopback infrastructure. The existing office isolation policy, Grype gate, Day 14 authorization and production restrictions remain in effect.
