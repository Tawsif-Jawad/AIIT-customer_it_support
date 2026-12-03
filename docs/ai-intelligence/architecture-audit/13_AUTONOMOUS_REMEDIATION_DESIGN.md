# 13 — Controlled Autonomous Remediation

*PROPOSED.* **This design does not raise the currently authorized autonomy level.** Today: read-only diagnostics may run automatically under policy (`MODE_A_AI_AUTOMATIC` with `aiAutoLowRiskEnabled`, `allowAiAutoSelection`, proactive SBU allowlist); all enabled repairs are `MEDIUM` risk with `requiresHumanApproval: true`; HIGH-severity repairs need an owner allowlist and CTO; CRITICAL repairs are denied.

## 1. Autonomy levels mapped to existing policy

| Level | Proposed meaning | Existing equivalent | Status |
| --- | --- | --- | --- |
| 0 Observe | Telemetry and detection | `endpoint-health.ts` | Authorized (env-gated) |
| 1 Diagnose | Authorized read-only diagnostics | `evaluateRepairPolicy` → `READ_ONLY_DIAGNOSTIC`; proactive storage investigation | Authorized (policy-gated) |
| 2 Recommend | Evidence-based remediation proposal | Evidence advisory (`authorization: NOT_GRANTED`), terminal plan | Authorized |
| 3 Approved execution | Specific repair after independent human approval | `HUMAN_APPROVAL` path, approvals bound to job | Authorized for enabled repairs |
| 4 Policy-controlled automatic | Narrow, pre-approved, low-risk, verifiable | `LOW_RISK_AUTONOMOUS` branch exists in code but **no enabled repair is LOW risk** | **Not authorized in practice.** Any Level-4 runbook requires an owner ADR naming the runbook, scope and evidence |

The levels align with existing policy. Level 4 should additionally require: `idempotent: true`, `sideEffects ∈ {LOCAL_CACHE}`, a registered verification tool, rollback or harmless no-op on failure, ≥ 30 verified successful Level-3 executions of that runbook on the same OS with zero adverse outcomes, and a per-device daily cap.

## 2. Lifecycle

```mermaid
stateDiagram-v2
  [*] --> Proposed: assessor CONFIRMED/PROBABLE + catalog remediation
  Proposed --> EvidenceValidated: facts fresh (< freshnessMs), same device, sealed/authenticated
  EvidenceValidated --> PolicyEvaluated: evaluateRepairPolicy(entry, mode, severity, org)
  PolicyEvaluated --> Denied: DENY
  PolicyEvaluated --> AwaitingApproval: HUMAN_APPROVAL
  PolicyEvaluated --> Authorized: AUTONOMOUS / IT_CONTROLLED
  AwaitingApproval --> Authorized: independent approver, not expired, bound to job+params+device+evidence digest
  AwaitingApproval --> Expired
  Authorized --> PreCheck: re-read device state (preCheckCommandId)
  PreCheck --> Stale: state changed → re-propose
  PreCheck --> Executing: signed envelope
  Executing --> Ambiguous: agent lost / timeout without result
  Executing --> Executed
  Executed --> Verifying: verification tool + original symptom predicates
  Verifying --> Verified
  Verifying --> FailedVerification
  FailedVerification --> RollingBack: rollback available
  FailedVerification --> Escalated
  RollingBack --> Escalated
  Ambiguous --> Reconciling: query agent journal on reconnect
  Reconciling --> Verifying
  Reconciling --> Escalated
  Verified --> AuditComplete
  Escalated --> AuditComplete
  Denied --> AuditComplete
  Expired --> AuditComplete
```

## 3. Strengthened bindings

Existing approvals bind to job, command, version and parameters, are single-use and expire. Add:

1. **Evidence digest binding:** the approval records the digest of the facts shown to the approver; if the pre-check finds different facts, the approval is void (prevents approving based on stale state).
2. **Device state binding:** pre-check result must match the predicates that justified the repair.
3. **Concurrency:** one active remediation per (device, remediation class); enforced by a unique partial index (doc 22).
4. **Model exclusion:** approvals may be granted only through authenticated human routes; no code path accepts an approval from a model output, and the model receives no approval identifiers.
5. **Confidence irrelevance:** policy inputs do not include any model confidence. Confidence labels affect *whether to propose*, never *whether authorized*.

## 4. Safe behaviour table

| Situation | Behaviour |
| --- | --- |
| Partial completion | Treat as failed verification; run verification; rollback if registered; escalate with both states |
| Unexpected output | Parser marks `UNPARSEABLE`; no automatic next repair; escalate |
| Agent disconnects mid-run | Job `INTERRUPTED_NEEDS_REVIEW` (existing status); reconcile from agent journal on reconnect; never re-dispatch a non-idempotent repair automatically |
| Concurrent attempts | Second proposal rejected by unique constraint; joins existing session |
| Stale approval | Expired by time or voided by evidence-digest mismatch |
| Device state changed | Re-propose from new evidence |
| Expired authorization | Envelope expiry already enforced by the agent |
| Failed verification | `FailedVerification` → rollback or escalate; incident stays open |
| Rollback failure | Escalate HIGH to IT; block further repairs on device until a human clears |
| Ambiguous status | `Ambiguous` until reconciled; employee told "IT is checking" |

**Exit code 0 is never resolution.** Resolution = verification tool shows the cause predicates cleared **and** the original symptom predicates cleared **and** (for employee-reported problems) the employee confirms or does not reopen within the confirmation window.

## 5. Phase 2D note

The coordinator reports Phase 2D is blocked on owner approvals including enabling a cleanup runbook version. The registry at the baseline marks `repair.system.cleanup_approved_temp@1.2.0` disabled with no adapters and lists only `@1.3.0` in `SCOPED_ACTIVATION_ELIGIBLE` (`repair-policy.ts`). The owner should confirm which version the approval request refers to before deciding. This audit does not change either.
