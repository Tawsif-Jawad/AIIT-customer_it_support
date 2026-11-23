# Synthetic network connectivity diagnostic

> Stage 1 design baseline. See the [Stage 2 implementation report](STAGE2_IMPLEMENTATION_REPORT.md) for the implemented scope and refinements.

The network runbook shares the registry and worker with [Outlook guidance](OUTLOOK_GUIDANCE_RUNBOOK.md). Its observation and recovery criteria are unchanged.

`synthetic.network.connectivity.diagnostic` version `1.0.0`, risk `LOW_DIAGNOSTIC`, environment `SYNTHETIC_ONLY`.

## Admission and observation

Accept an active employee's own eligible `internet-connectivity` ticket in the employee's SBU at LOW or MEDIUM severity. Require verified fixture ownership, deterministic classification that permits this entry, PostgreSQL and a feature-enabled synthetic harness. Resolve the segment from a fixture-owned SBU catalog. Unknown, cross-SBU, elevated risk, customer and non-network cases use existing handling. For admitted tickets, intake commits one queued run and leaves the ticket in AI_HANDLING. Never accept caller-supplied endpoints or target IDs.

The Stage 2 adapter reads an atomic snapshot of gateway and DNS availability from the same harness instance that injects faults. Extend the simulator with a distinct gateway fault (WAN `internet` state is different), stable fixture epoch, per-segment scope and monotonic revision. Keep state owned by the harness across worker replacement by injecting a shared harness-owned adapter or a tightly bound harness-owned IPC endpoint. Reject unknown targets and changed epochs rather than starting a blank fixture. Use no OS network probes, hostname resolution, real routers, credentials, directory or mail endpoints. Fixture repairs happen through test controls outside the read-only tool.

Record run/attempt, stable segment and SBU IDs, fixture epoch/revision, adapter version, observation time, gateway/DNS values, result code, elapsed time and policy decision linkage. Use known, size-bounded enums and redact arbitrary text. Bind evidence to the matching claim and lease. Fresh evidence is at most 5 s old at finalization, from the current epoch and authorized segment. Changed/stale or inconsistent evidence is unknown. Gateway failure takes precedence; DNS is confirmed only if the gateway is available. This is synthetic observation evidence.

## Disposition

| Outcome | Evidence and action |
| --- | --- |
| Healthy | Both components observed available. Supply scoped guidance. With no related symptom/fix evidence, hand off to IT; green probes alone cannot support a proposed resolution. |
| DNS failure | Reachable gateway and observed resolver failure. Record known fault and scoped guidance; route to IT. |
| Gateway failure | Gateway observed unavailable. Record it, indicate DNS limitations and route to IT. |
| Recovery | Verified fault followed by fresh healthy evidence, same fixture epoch and segment, increasing revision, linked to the same ticket and its matching symptom. The worker has performed no repair. Offer recovery guidance and await owner confirmation. |
| Simulator unavailable, timeout, malformed/unknown result | Record explicit reason; retry transient cases within budget. Hand off on exhaustion or permanent failure. |
| Worker restart | Old attempt is abandoned on lease expiry; new read obtains fresh evidence from the same harness. If unavailable, use the failure path. |
| User rejection | Existing requester REOPENED action routes to IT with evidence and reason. Existing requester CLOSED action records confirmation. |
| Unauthorized or duplicate | Denial produces restricted audit and no dispatch. Same key returns original run; conflicting attempt for the same generation cannot queue another run. |

The worker can classify a verified fault as a successful tool observation while routing the unresolved incident to IT. For v1, only the recovery case may move the ticket to RESOLVED_PENDING_CONFIRMATION. To support that case inside one bounded run, after a verified fault the worker may schedule one read-only follow-up observation at the bounded retry delay, retaining the first snapshot as evidence. If the follow-up still shows a fault or is inconclusive, hand off. The symptom must match the structured classifier output (DNS or gateway), and the ticket version and status must still be eligible at finalization. Only the existing feedback workflow closes the ticket. Apply current IT and CTO escalation rules.
