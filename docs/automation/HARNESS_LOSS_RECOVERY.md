# Harness-loss recovery

Stage 5B adds [managed controller handoff](HARNESS_HANDOFF_CONTRACT.md) and [current-checkpoint restore](BACKUP_LINEAGE_AND_RESTORE.md). The in-process retained restart remains available.

The privileged synthetic harness stores fictional accounts, their revisions, the fixture epoch, reviewer fixture revocations and the keyed operation journal in a file inside its disposable cluster directory. Each unlock writes account state and journal together using a synced temporary file, atomic rename and directory sync. A PostgreSQL transaction advisory lock serializes adapter writes for the same fixture. The adapter still commits independently of AutomationRun and receipt finalization.

The enabled local CLI accepts `restart` while it owns the disposable cluster. It stops the portal, API, issuer, worker, mail sink and PostgreSQL, then reopens them against the same cluster and directory file. It rebinds fictional identities to the new local issuer and requires sign-in again. Use `reset` or `down` only when intentionally discarding disposable data. No automatic recovery path reuses a claimed write.

| Evidence after stop or restart | Classification |
| --- | --- |
| Original epoch, exact journal key and parameters, and matching independent unlocked revision | VERIFIED_SUCCESS |
| Original authoritative epoch, no operation entry and unchanged locked revision | VERIFIED_NO_WRITE |
| Original authority temporarily inaccessible | Up to three bounded read-only checks, then manual review if unresolved |
| Journal absent, invalid or inconsistent, foreign epoch or ambiguous state | UNKNOWN_OUTCOME with MANUAL_REVIEW_REQUIRED |

Deleting the authority file and restarting creates a new epoch. It cannot authenticate the original write even if a replacement account happens to be unlocked. A stale or missing pre-dispatch fixture blocks the old run. An already claimed run enters reconciliation once its stale lease can be fenced.

The journal store is scoped to disposable harness storage. This milestone verifies service teardown and rebuilding, PostgreSQL stop/start, retained data, subprocess readback and replacement after file loss. It does not implement portable production backup, retained cluster discovery after orchestration-process loss, or detection of a trusted operator restoring an older valid file under the same epoch. Any backup restore must use a new epoch unless its authority can be independently established.
