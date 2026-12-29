# Native diagnostic intelligence evidence

The retained Phase 2B/2C guest was preserved. A separate Alpine arm64 VM booted from an image containing the current AIIT agent bundle, with no network device and a scoped guest-to-host mTLS gateway. The launcher signed the measured boot with Ed25519. The validation rehashed the sealed kernel and initramfs and compared each embedded agent digest against its committed Git blob. OpenSSL verified the device certificate against the isolated CA. PostgreSQL and the gateway agreed on the live device binding to the test employee.

| Evidence | Native observation |
|---|---|
| Boot / device | `01a80277ac8fab17d64d1b97643b1767` / `device-b6ce874f-8072-43a3-8c8e-120c61877b91` |
| Healthy baseline | 4,177,920 bytes free on the dedicated 4 MiB cache filesystem |
| Bounded condition | Wrote 4,173,824 bytes in allowlisted cache entries. Readback showed 4,096 bytes free and an actual `ENOSPC` from an independent write probe. Mount ID and control checksum were unchanged. |
| Filesystem diagnostic | `exec-c9f11c61-d8db-46dd-88c8-06330f84d3b4`, `diag.system.disk_storage@1.0.0`, 100% used on `/var/lib/aiit-agent/tmp` |
| Scoped diagnostic | `exec-e08b0652-1a7d-4151-aa05-ee6ebf1e9755`, `diag.system.approved_cache_capacity@1.0.0`, `/var/lib/aiit-agent/tmp/aiit-agent-cache`, 4,194,304 total bytes and 4,096 available |
| Integrity and freshness | Agent signed-envelope verification preceded execution. AIIT revalidated the dispatch signature at completion, then sealed the authenticated output. The advisory validated both seals. Each completion was read within one second. |
| Assessment | `MANAGED_CACHE_FILESYSTEM_LOW_SPACE`, independently derived from native output. The bounded write probe and fixture identity were not passed as evidence to the evaluator. |
| Candidate | `repair.system.cleanup_approved_temp@1.0.0`, matching the approved Linux scope and enabled registry entry. `POLICY_RESTRICTED` on the HIGH ticket. IT still needs to verify reclaimable data and obtain authorization. |
| PostgreSQL proof | Both jobs record creation, dispatch and verified completion. Ticket severity remained HIGH. Repair jobs, dispatched repair envelopes and terminal approval rows were zero before and after. |

A standalone replay helper originally attempted to verify the server seal outside the server’s signing context. The validation now verifies the persisted signed dispatch fields and exercises seal verification through the running AIIT advisory. The scoped measurement uses the actual filesystem and the agent’s known cache directory. It refuses missing, shifted or symlinked scope. Neither lab control data nor a simulated status flag can satisfy the product evaluator.

See [native run](evidence/native.jsonl), [image manifest](evidence/image-manifest.json) and [boot attestation](evidence/attestation.json).
