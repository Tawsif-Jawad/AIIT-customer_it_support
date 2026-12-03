> **Phase 4 update.** The original tmpfs fixture is historical. See the [replacement trial readiness](../9e-phase4/NATIVE_REPAIR_TRIAL_READINESS.md) for the measured new eligibility and authorization gates.

# Native repair trial readiness (Phase 2D.2)

*Updated in Phase 2D.2B, 2 December 2026. Supersedes the 2D.1 and 2D.2A versions.*

**Verdict: prepared, stopped at the authorization boundary.** There have been zero native destructive repair dispatches. Three things remain:

1. the files reach their legitimate age;
2. a genuine independent same-unit approver exists;
3. the owner separately authorizes the one dispatch.

## Trial environment

| Item | Value |
|---|---|
| Source | `claude/m9d-2d2a-integration` at **`d461658f69ea4677c8455915334b0dd0d0b79b62`** (9C and 9D integrated) |
| Lab | `/tmp/aiit-2d2b.yjYl6Y`. AIIT runs at **http://127.0.0.1:13971/app** with its own PostgreSQL and issuer. The endpoint VM has no network device and reaches AIIT only through the launcher's mTLS gateway. |
| Endpoint | `workstation-001` → **`device-7ea477dd-56b0-4917-9a01-970f61a925c6`**, assigned to `FIC-001` (employee1), unit **`office-sbu-0`**. Boot `a08d7b90…`, certificate bound to that boot and image. |
| Image | Kernel `4eb5c878…`, initramfs `818fa8f2…`. Agent bundle tree `3a18fa0f…`, whose file hashes match `git show d461658`. The supervisor differs from the reviewed one only by the image-scoped activation line ([diff](../9d-phase-2d2b/evidence/endpoint-supervisor-activation.diff)). |
| Activation | Server side: owner-held `/tmp/aiit-2d2b.yjYl6Y/repair-policy.json` (mode 0600) lists only `…@1.3.0@device-7ea477dd-…`. Agent side: this image's agent environment lists only `…@1.3.0`. **The allowlist is empty.** |
| Retained 2C.2 lab (13964) | Unchanged |

## Fault and eligibility (native measurements)

- **Staged** at 2026-12-02 08:50 UTC on the 4,194,304-byte cache tmpfs (agent-owned root, mode 0750). The cache consumer (uid 1501) wrote eight entries: `entry-001`…`entry-007` at 524,288 bytes each and `entry-008` at 503,808 bytes.
- **State after staging:** 4,096 bytes free (0.1%), filesystem 100% used, and the probe write fails with `ENOSPC`. The protected control file's hash `d8bd3972…` is unchanged.
- **Last entry written:** 2026-12-02 08:50:37.886 UTC.
- **Earliest legitimate eligibility:** **2026-12-03 08:51:38 UTC = 14:51:38 Bangladesh time (UTC+6)**. A manifest before then returns `NO_ELIGIBLE_FILES` (it currently shows `tooRecent: 8`).
- **Expected recovery from these measurements:** the limits admit `entry-001` and `entry-002`, 1,048,576 bytes. That gives about 1,052,672 bytes free (25.1%) and the mount about 75% used, passing the existing criterion (free space above 1%, mount below 99%). This is an expectation, not a result; the trial manifest's projection must confirm it.

## Independent approver provisioning (owner action)

- **Requester:** `it1@example.test` (FIC-121), IT_ADMIN, `office-sbu-0`.
- **Approver:** a new account in this lab's issuer:
  - role **CTO**, business unit **`office-sbu-0`**;
  - held by a **different real person** who sets their own password and signs in from their own browser;
  - no shared demo password, and no cross-unit permission.

  The lab's existing CTO, `FIC-129`, is in `office-sbu-2`, so policy refuses it. Claude does not create or operate this account.
- **Authority:** the approver may approve or reject this repair, and either person may revoke it before dispatch. The approver cannot be the requester; the backend enforces this at decision time and again at dispatch.
- **Record:** the approver's name and an out-of-band confirmation go in the trial report. Passwords never go in reports.

## Steps for the separately authorized trial

1. **No earlier than 08:51:38 UTC on 3 December,** the owner adds `"repair.system.cleanup_approved_temp@1.3.0"` to `highSeverityRepairAllowlist` in the lab policy file. It is re-read on every evaluation, so no restart is needed. This is a policy setting, not an approval.
2. **Requester:** at http://127.0.0.1:13971/app go to **Notifications → Device health incidents**, open incident **`1d8f0121-55b4-40cb-ad78-de20716e3089`**, and select **Run read-only manifest**. Expect `MANIFEST_READY` with 2 files, 1,048,576 bytes, and a projection that meets the recovery criterion. Otherwise stop.
3. **Requester:** select **Request approval for this manifest** and give a justification. The approval requires **CTO**, expires after **30 minutes**, and the manifest is valid for **15 minutes**. Dispatch must happen within both windows, or the dispatch check blocks it.
4. **Approver (second person, own session):** review the device id, incident id, runbook `1.3.0`, the manifest digest, the 2 files and their bytes, the limits and the projection. Then select **Approve this exact cleanup**. Either person can select **Revoke before it runs** until the agent claims the job.
5. **AIIT dispatches once:**
   - the agent moves each listed entry to quarantine, verifies it there and removes it;
   - AIIT queues sealed `disk_storage` and `approved_cache_capacity` checks;
   - expected end state: `RECOVERY_VERIFIED`, and one notification each to the employee and IT.
   Confirm independently with the SOCC observer (`/guest/cache-observe`) and the control-file hash.
6. **Any other outcome:** stop. Never dispatch again. Reconcile read-only.

[Acceptance checklist](../9d-phase-2d2b/NATIVE_REPAIR_ACCEPTANCE_CHECKLIST.md) · [Phase 2D.2B report](../9d-phase-2d2b/PHASE_2D2B_TRIAL_PREPARATION_REPORT.md)
