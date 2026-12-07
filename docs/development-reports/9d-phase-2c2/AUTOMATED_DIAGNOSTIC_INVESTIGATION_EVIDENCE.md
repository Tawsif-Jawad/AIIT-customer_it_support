# Automated diagnostic investigation

A fresh, measured Alpine arm64 guest ran the agent from `6dc3fa9a56eec6e4d339aedfc259cc25f4502c21`. The harness verified the Ed25519 attestation, measured image and embedded Git blobs, device certificate, and employee/SBU binding. The guest had no network device and used the existing scoped mTLS relay. The product paths have no SOCC imports or fault identifiers.

The guest reported healthy with 4,177,920 bytes free. The lab staged 4,173,824 bytes of bounded cache data and independently observed `ENOSPC` with 4 KiB remaining. That oracle was excluded from AIIT’s inputs. The scheduled heartbeat opened an incident about 20 seconds after the last healthy observation. Existing employee tickets remained at two. No operator called a diagnostic creation endpoint.

| Step | Native result |
|---|---|
| First signed diagnostic | `exec-5c0282cf-1320-435b-beb4-45ac05d1f331` ran disk capacity and reported 100% at `/var/lib/aiit-agent/tmp`. |
| Evidence-driven follow-up | `exec-6df22859-cf90-4cec-9fac-74186ee7c775` confirmed 4,096 bytes available of 4,194,304 in the approved cache path. |
| Integrity | Both jobs were scheduled as SYSTEM_SERVICE in automatic diagnostic mode. The device authenticated and verified the signed envelopes. The advisory validated the persisted evidence seals and freshness. |
| Assessment | Correlated mount and scoped filesystem pressure. The advisor selected `repair.system.cleanup_approved_temp@1.0.0` as `POLICY_RESTRICTED`. The conservative HIGH policy applies to proactive recommendations. |
| Boundary | Two diagnostic jobs, one incident route, zero repair jobs, zero terminal approvals and zero repair dispatches. Both signed jobs were ticketless and linked by the incident’s exact job IDs. |

An explicit SBU allowlist, health monitoring opt-in, the existing low-risk policy, live enrolled assignment, Linux scoped-diagnostic capability and the fixed versioned registry gate are all required. A maximum of two attempts per step and one active investigation step per device use existing terminal concurrency guards. Retries are restricted to failed, timed-out or interrupted jobs, with a configurable cooldown. Successful but unverifiable evidence routes to IT. Queue deadlines are 45 seconds per active job and five minutes per incident. A bounded API reconciliation pass materializes expired incidents and routes them even if the device has not reconnected. Recovery or loss of policy cancels active investigation jobs.

Unit tests simulated interrupted jobs, timeout, invalid seals, malicious output, absent recipients, stale and insufficient evidence, and recovery during investigation. The native endpoint completed both commands successfully. A process-kill replay of the proactive sequence and native storage recovery remain untested.

[Native JSONL](evidence/native.jsonl) · [Measured boot](evidence/attestation.json) · [Image manifest](evidence/image-manifest.json) · [Database audit readback](evidence/audit-readback.json)
