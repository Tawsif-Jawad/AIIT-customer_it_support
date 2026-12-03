# Post-repair verification evidence

**Not applicable. No repair ran.** I took no post-repair measurements, wrote no sentinel files and made no endpoint writes.

The planned verification reuses existing components and adds no new thresholds:

1. The runbook's `verificationCommandId`, `diag.system.disk_storage@1.0.0`, as a sealed result.
2. A fresh scoped `diag.system.approved_cache_capacity@1.0.0`.
3. The existing advisory recovery rule. The incident is no longer low when cache free space is above 1% of total (`storage-advisory.ts`, `low = freeBytes / totalBytes <= 0.01`) and the mount is below 99% used.
4. The existing monitoring recovery transition (`incident.recoveredAt` and `RECOVERED`), driven by authenticated heartbeats.

Gaps to close before a passing run:

- **A command that succeeds without recovering is not yet modelled as a failed repair.** The job keeps its own `verification` result, but the incident does not reopen as "repair failed" or "IT required".
- **No sentinel or out-of-scope integrity diagnostic exists.** A read-only, signed hash of protected paths is needed to prove that nothing outside the approved scope changed.
