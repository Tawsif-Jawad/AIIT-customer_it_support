# Persistent native Linux repair laboratory

**Passed controlled restart persistence.** A fresh isolated Alpine arm64 endpoint was enrolled on loopback port 13972. Apple Virtualization used two 16 MiB ext4 disks. The first carried the bounded cache volume and non-repair ballast. The second carried protected device state, keys and credential material. The boot image used no network adapter. A scoped mTLS relay reissued a certificate bound to the new measured boot while retaining the device's original enrollment and signed-job identity. The builder verifies the signed Alpine index and package payloads. The previous offline 13971 lab was preserved.

| Check | Result |
|---|---|
| Native fault | Actual `ENOSPC` on an independent bounded write with 12,288 bytes free on a 14,410,752-byte filesystem. Outside-scope ballast and the protected marker were excluded from cleanup. |
| Native cache entries | Two files totaling 773,120 bytes. SHA-256, inodes, ctime and mtime matched across restart. The protected marker checksum and free capacity matched. |
| Restart | The guest was flushed and unmounted before shutdown. The API and PostgreSQL were stopped and relaunched under the owned fixture configuration. A distinct attested guest boot resumed the same device, database system ID and incident. There was exactly one incident-open audit record. |
| Evidence | Fresh signed manifest jobs passed before and after restart. Both were `NO_ELIGIBLE_FILES` with both files too recent. |
| Eligibility | **3 December 2026, 11:47:39.139 UTC / 17:47:39.139 Bangladesh time**, computed from the newest observed file ctime plus 24 hours. No clock or timestamp manipulation. |
| Capacity | Recovery projection from the unchanged two files is 785,408 free bytes, about **5.45%**. The runbook requires greater than 1%. This projection remains conditional on a fresh eligible manifest. |
| Policy | Cleanup 1.3.0 scoped only to the replacement device. HIGH allowlist empty. Zero repair jobs, terminal approvals and native repair dispatches. |
| Durability | Final state is intentionally stopped after an additional clean shutdown. A mode-0600 cold archive outside `/tmp` retains both disks, physical PostgreSQL cluster, bindings, build provenance, logs and host PKI. Its parent is private. |

The original volatile design placed the entire cache on guest tmpfs. The earlier SIGTERM destroyed that storage. No initiator was inferred. The new ext4 disks preserve metadata without reconstructing files. Controlled restart of the original working path was demonstrated. Unclean host power loss, restoring the cold archive onto a new host, backup corruption and automatic process recovery were not tested. There is no restart loop. The cold archive is private credential-bearing material and is excluded from this repository. If the original temporary path is lost, recover at that same validated path after authorization and checksum verification. Do not seed fresh records or assign a different cluster based only on port.

## Reproduce in a new isolated path

Run from the project root with the reviewed helper checkout at `cad58c6e3391e45eddf01ff86dab150bfe75c6be`, the archived Phase 2D.2B builder directory, pinned project Node dependencies and PostgreSQL 18. The tested guest bundle and API runtime were sourced from `32e7a2017881c61f6dda19663934928fd0d622f6` with the Phase 4 fixture ownership and launcher adaptations. The integration regression uses the newer Phase 4 product commit. Preserve this fixture's files and avoid reusing its working port for simultaneous runs.

1. Create a fresh `mktemp -d /tmp/aiit-persistent.XXXXXX` directory. Run `python3 scripts/persistent-lab/prepare.py "$LAB" "$REVIEWED_HELPERS" "$ARCHIVED_LAB" "$APK_CACHE"`.
2. Start `node scripts/persistent-lab/api.ts "$LAB"` and separately start `node "$LAB/builder/endpoint-lab.mjs" serve "$LAB" "$LAB/image" http://127.0.0.1:13972`. Boot using the new directory's Unix control socket. Wait for the measured guest.
3. Run `node scripts/persistent-lab/verify.mjs "$LAB" stage "$REVIEWED_HELPERS" > "$LAB/stage.json"`. The script proves the fault, records a manifest and stops the guest. The capture mode applies only to the exact staged profile and does not write new fault entries.
4. Send SIGTERM to the verified isolated API PID from its private instance file. Wait for the owned PostgreSQL PID file to disappear, then restart the same API command. Issue a new boot through the same private gateway and run `node scripts/persistent-lab/verify.mjs "$LAB" resume "$REVIEWED_HELPERS" > "$LAB/resume.json"`.
5. Stop the new guest via the flush-aware control route. Stop the isolated API and wait for database shutdown. Use `sh scripts/persistent-lab/checkpoint.sh "$LAB" "$PRIVATE_ARCHIVE"` with an absolute, nonexistent archive path in an owner-only durable directory. Retain the digest separately from the archive.

[Stage readback](evidence/staged.json) · [Restart readback](evidence/restarted.json) · [Cold checkpoint digest](evidence/cold-checkpoint.json)
