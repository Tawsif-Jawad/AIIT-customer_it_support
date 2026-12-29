# Cold checkpoint restore evidence

**Passed on the existing macOS host.** Phase 5 restored the private Phase 4 cold archive into a new owner-only temporary fixture. SHA-256 matched before extraction and after shutdown. The original gateway was idle, original listeners were down, and only the clone used the retained enrollment. The original archive remains private and unchanged.

| Check | Readback |
| --- | --- |
| Filesystem | ext4 UUID `e4250bd0abea4bf79044f41eed24af88`, actual `ENOSPC`, 12,288 of 14,410,752 bytes free |
| Files | 524,288 and 248,832 bytes. Original hashes, inodes, ctime and mtime matched. Protected sentinel matched. |
| Enrollment | Device `device-33014a66-6a3c-4faa-9480-bad9c561ec67` resumed on a distinct measured boot. Boot-bound mTLS and signed job evidence verified. |
| Database | Original PostgreSQL system ID `7714671565823691340`, same device assignment, same incident `cd6241f8-3ca5-4f37-92b0-18492e5747be`, one incident-open audit and the same two notification records |
| Policy | Cleanup scope preserved on the retained device. HIGH allowlist empty. Zero repair jobs, approvals or repair dispatches. |
| Read-only manifest | `exec-193a6e9c-ba37-4b45-a811-a346dce4c6bf` succeeded with verified evidence, `NO_ELIGIBLE_FILES` and two too-recent exclusions. |
| Time | **3 December 2026, 11:47:39.139 UTC / 17:47:39.139 Bangladesh time** remains the earliest eligibility. Clocks and guest file timestamps were left intact. |

Initial startup exposed an extraction permission issue. Python's tar data filter admitted a PostgreSQL directory at mode 0755. The clone's extracted permissions were corrected to owner-only, the restore script now applies this fix, and the same clone then booted and verified successfully. The cloned guest was flushed and stopped, followed by the isolated API and PostgreSQL. Cross-host recovery and power-loss recovery remain untested.

## Reproduce the controlled recovery

1. Use PostgreSQL 18, the pinned app runtime and the reviewed Phase 4 helper checkout `cad58c6e3391e45eddf01ff86dab150bfe75c6be`. Keep the original guest, API and database stopped.
2. Set `AIIT_CHECKPOINT` to the protected original archive and `AIIT_HELPERS` to the reviewed helper checkout. Run the following from the repo root.

   ```sh
   AIIT_RESTORE="$(mktemp -d /tmp/aiit-persistent.XXXXXX)"
   AIIT_DIGEST="$(cat docs/development-reports/9e-phase5/evidence/original-checkpoint-sha256.txt)"
   python3 scripts/persistent-lab/restore.py "$AIIT_CHECKPOINT" "$AIIT_RESTORE" "$AIIT_DIGEST"
   ```

3. In separate supervised processes run `node scripts/persistent-lab/api.ts "$AIIT_RESTORE"` and `node "$AIIT_RESTORE/builder/endpoint-lab.mjs" serve "$AIIT_RESTORE" "$AIIT_RESTORE/image" http://127.0.0.1:13972`. Use the clone's private control socket and the reviewed guest boot procedure. Run `node scripts/persistent-lab/verify.mjs "$AIIT_RESTORE" resume "$AIIT_HELPERS"` for the persistence comparison. Use the fresh application procedure for acceptance after eligibility.
4. Flush and stop the guest before stopping the isolated API. Confirm the owned PostgreSQL listener and PID file are gone. Verify the original checksum again. Keep archive, PKI, state disks and database material private.

[Restore metadata](evidence/restore.json) · [Native readback](evidence/native-restored.json) · [Database before](evidence/database-before.json) · [Database after](evidence/database-after.json) · [Phase 4 lab procedures](../9e-phase4/PERSISTENT_NATIVE_REPAIR_LAB_REPORT.md)
