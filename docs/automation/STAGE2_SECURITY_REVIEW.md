# Stage 2 security review

## Execution boundary

The single runbook pins a known ID/version, risk, category and diagnostic selector. The worker calls one typed adapter method that reads an in-memory snapshot. User requests and AI output cannot supply endpoints, expiry, targets, commands, shell text or executable tools. The SBU-to-segment map is built from the harness fixture. The ordinary API and standalone notification worker receive no fixture capability. The enabled office path rejects enterprise federation and authenticated relay options.

## Authorization and data

Admission and dispatch require an active employee, ownership, current SBU, eligible category, low or medium severity, and exact target and version. Finalization validates the same policy and current ticket version. Existing handoff and escalation policies apply. Staff retain existing ticket visibility while automation admission is employee-owner only. Invisible run and list reads return 404. The public projection excludes lease credentials and includes bounded, typed fixture evidence. Notification contents are fixed text, and runtime worker errors use generic messages.

The database limits each ticket to one run and each attempt number to one row. Composite ticket ownership is enforced by FK. Fenced claims deny stale result commits, and ticket disposition is version-guarded. Recovery requires a previously observed and symptom-matching failure and an increased fixture revision, with evidence validated for freshness and the authorized target. Closure stays in the ticket feedback flow.

## Verification and boundaries

Targeted tests cover cross-SBU visibility, caller-supplied target rejection, unavailable and timed-out fixtures, unknown version, high-severity routing, revocation, concurrent claims, restart and duplicate finalization. Browser evidence and exact regression results appear in the [test evidence](STAGE2_TEST_EVIDENCE.md).

No real infrastructure access, device changes or privileged connectors are enabled. The existing [office isolation policy](../security/OFFICE_INFRASTRUCTURE_ISOLATION_POLICY.md) and [Day 14 entry gate](../development-reports/day13/risk-exception/DAY14_ENTRY_GATE.md) remain in force.
