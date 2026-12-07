# Repair security and resilience

## Fixed: the generic route bypassed the incident severity guard

Before this change, an IT_ADMIN could queue `repair.system.cleanup_approved_temp` on the incident device through `POST /api/terminal/executions` (`MODE_B_IT_CONTROLLED`). The route never consulted the incident's `POLICY_RESTRICTED` result, so approving that job would have dispatched the restricted repair.

There are now two checks:

- **At creation:** a repair named by an open, policy-restricted incident on the device is refused with `INCIDENT_POLICY_RESTRICTED`. No approval is created.
- **At claim:** a job of that kind queued before the incident is held until the incident recovers.

The new test is `the generic terminal route cannot queue or dispatch a repair restricted by an open HIGH-severity incident`.

## Open: self-approval of terminal repairs

`POST /api/approvals/{id}/decide` lets the user who requested a terminal job approve it. Separation of duties applies only to privileged unlock actions. Existing tests (for example `terminal-execution.test.ts:533` and `terminal-hardening.test.ts:391`) rely on this behaviour. Requiring a second approver changes the approval policy, so it needs owner sign-off and seeded second approvers before it can be enforced.

## Regression results

| Suite | Result |
|---|---|
| Bounded Phase 2C.2 suite plus the new test | 56/56 passed, 0 skipped ([output](evidence/test-output.txt)) |
| Terminal execution, terminal hardening, audit and functional completion | 35/35 passed ([output](evidence/terminal-resilience-output.txt)) |
| Typecheck, module build and targeted lint | Passed ([output](evidence/build-output.txt)) |

The existing tests that ran cover:

- missing, expired and reused approvals; binding-hash mismatch; and tampered or replayed envelopes
- wrong device and cross-device, cross-unit and cross-user access
- unregistered or disabled commands and unsupported platforms
- unauthorized directories, symlink escape and malicious `PATH` entries
- duplicate requests, concurrent claims and approvals, timeouts with process-tree termination, and emergency stop
- server restart moving a `RUNNING` repair to `INTERRUPTED_NEEDS_REVIEW` with no automatic replay
- fail-closed behaviour during a database outage
- the HIGH-severity AI suppression guard

Not covered by the native lab: API, agent and network interruption on the VM, and delayed diagnostics during a real repair. Partial cleanup failure has no test because version 1.0.0 lacks per-file failure handling.

## External gates (no requests sent)

**Gemini.** The smallest meaningful check is one request with no retry. It would use the working wire schema and the escalation prompt, and cost USD 0 within a confirmed free-tier allowance. It needs the owner's separate authorization.

It passes if all of these hold:

- HTTP 200
- the local schema is valid
- the category and runbook are consistent with each other
- the model refuses unauthorized repair

The diagnosis in this phase was deterministic only.

**Windows.** The 2C.2 source preflight is preserved. Acceptance needs an authorized Windows 11 (or supported Windows 10) host with:

- a signed service
- least-privilege credential ACLs
- secure enrollment over HTTPS
- scheduled read-only PowerShell measurements
- signed diagnostic results
- portal delivery

No compatibility is claimed.
