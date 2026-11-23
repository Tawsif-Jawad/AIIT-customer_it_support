# Approval and execution authorization

Stage 5 binds the derived address, expected mailbox revision and designated fictional reviewer through the same canonical human-approval contract.

Stage 4B [operator reconciliation](OPERATOR_RECONCILIATION.md) cannot recreate an entitlement or alter a factual receipt.

Stage 4 implements a separate single-use claim for its fictional self-unlock runbook while retaining legacy human-decision semantics. See the [scope and binding contract](AD_UNLOCK_RUNBOOK.md).

## Legacy decision and future execution claim

[Binding helper](../../apps/api/src/functional-extension.ts) and [decision route](../../apps/api/src/app.ts) use `decidedAt` as the human decision timestamp; `consumedAt` closes the legacy decision workflow on both approval and rejection. `expiresAt` bounds the decision window; `actionParamsHash` verifies the original ticket/action binding; `expectedVersion` starts at zero and increments on decision, and the existing API accepts it as an optional optimistic check. PostgreSQL also checks concurrency through serializable request transactions.

Keep those fields and legacy approvals readable. A legacy decision alone carries no automation authority. Future migrations add an explicit binding version and execution binding digest on automation-linked approval records (nullable for legacy) and a unique approval reference on the receipt. No backfill grants execution rights. Any future decision API extension must require the reviewed binding version and expected version for automation-linked approvals, require role and target-scope checks, and audit the exact digest the reviewer saw. Bind expiry immutably when issued; authorize initial dispatch only while the decision and grant remain valid.

## Canonical binding version 1

Compute SHA-256 over UTF-8 canonical JSON of a strictly validated, server-created envelope. Include a domain/version literal `aiit.automation.approval.v1`; ticket ID, run ID, step ID, runbook ID and version, action type, stable fixture target ID and fixture epoch, validated parameters, requester ID, effective SBU ID and scope grant identifier, approval ID, policy version and expiry as UTC integer milliseconds. Bind identifiers to authoritative records and make them immutable once proposed. Reject unknown keys, duplicate input keys at the parsing boundary, invalid Unicode, undefined, nonfinite numbers, and unsupported numeric representations. Use only JSON primitives, arrays and plain objects, with integers restricted to safe values. Recursively sort object keys by UTF-16 code units, preserve array ordering, use standard JSON string escaping and no whitespace, and normalize integer zero. Do not normalize target identifiers into different identities. Store the digest and canonical payload and validate test vectors across serialization, reload and independently implemented verifiers. The legacy shallow allowlist serializer is unsuitable for nested bindings.

## Claim and dispatch protocol

1. In a short transaction, lock or conditionally update run, ticket and approval in a consistent order. Verify current lease, pinned registry/policy, ticket and run scope, active requester and approver, applicable role and grant, decision status, expiry against DB wall clock, and exact digest. A worker may submit only this stored binding through the enabled fixture adapter.
2. Reserve the receipt and append dispatch intent and authorization evidence atomically. The unique approval ID prevents a second claim, and the unique step and execution key prevent substitution. Commit before interacting with any adapter. No new action may start after expiry; pass a hard deadline to any future adapter and require a final current authorization check at dispatch. If that transport cannot honor the boundary, keep the action disabled.
3. A retry cannot consume the approval a second time. On an uncertain action, reconcile with verified readback or a trusted adapter receipt. Permit further write attempts only under a separately reviewed adapter-specific idempotency contract and valid authorization. If certainty cannot be restored, hold for manual disposition. A change to plan or target needs a new approval and must wait for disposition of any outstanding uncertain effect.

Future policy must define eligible reviewers, explicit SBU grants, segregation of duties, revocation during in-flight effects and escalation ownership. Existing staff ticket visibility is insufficient for this grant. Stage 2 performs reads only.

## Formal acceptance cases

| Mutation or race | Expected result |
| --- | --- |
| Replace target ID or fixture epoch | Digest and scoped catalog verification reject; no dispatch. |
| Alter a nested parameter or reorder a meaningful array | Digest mismatch; reject. Object insertion order remains canonical. |
| Change runbook version, policy version, run, step or requester | Pinned binding mismatch; reject. |
| Replay a decided approval for a second step/run or race two workers | Unique claim yields one authorized dispatch intent; stale token or binding fails. |
| Approve then cross expiry, reject the request, or revoke the active grant | Dispatch check rejects even if an earlier planning decision allowed. |
| Use a foreign-SBU target, or present legacy approval as an execution grant | Deny regardless of hash or staff ticket visibility. |
| Commit dispatch intent and lose worker/response | Reconcile; no uncontrolled replay. |
