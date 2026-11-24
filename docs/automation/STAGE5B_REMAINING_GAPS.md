# Stage 5B remaining gaps

- The verified trust boundary is the private filesystem and same OS user on one host. A coherent rollback of every relevant store and current authority is indistinguishable from an authentic older state. The signature test demonstrates this limit. A missing authority path is denied.
- Restore requires the current checkpoint and retained original database and directory witness to compare. Restore after full cluster destruction and off-host rollback protection would require a separately managed surviving authority and recovery process.
- The directory snapshot and witness are published separately. A crash between publications fails closed and requires review. Network and printer fault injection state stays process-local. The recovered worker never treats fresh process-local observations as proof of recovery for pre-handoff runs.
- A replacement controller keeps privileged dispatch disabled. An operator cannot use handoff or restore to enable a spent entitlement. Existing IT disposition remains available.
- Hosted CI is unverified. Day 13 remains PARTIAL, Day 14 remains ON HOLD, and production remains NO-GO.

## Stage 6 readiness

Stage 6 remains the planned AI model integration and evaluation milestone. Start with offline evaluation against the deterministic baseline and synthetic fixtures. Any live model access requires separate scope and authorization.
