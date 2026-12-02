# Native repair trial readiness (Phase 2D.2)

**Verdict: NOT READY. Blocked on owner actions and a genuine independent approver.** The code path exists and is tested on fixtures, but no native destructive repair has run.

## Native read-only check (2 December 2026, 08:19 UTC)

I sent read-only `GET` requests to the isolated lab instance on `127.0.0.1:13964` ([record](evidence/lab-readonly-state.json)). The retained incident `88d59ce7-…` was unchanged:

- device status `ACTIONABLE`: monitoring still reports the fault
- investigation `IT_REQUIRED`, candidate `1.0.0 POLICY_RESTRICTED`
- `/var/lib/aiit-agent/tmp` at 100% used
- routed to IT_ADMIN and acknowledged
- 0 repair jobs and 0 terminal approvals

The lab process loaded its code at start (07:32 UTC) and does not watch files, so this branch's edits did not change it. Nothing was stopped, reset or written.

## Blockers to clear before one dispatch

1. **Activation authorization.** The owner must approve a reviewed change that sets `repair.system.cleanup_approved_temp@1.2.0` to `enabled: true`. Then deploy this branch to the lab API and rebuild the endpoint agent image from the same commit. The running lab predates 1.2.0, and the agent independently rejects disabled commands.
2. **Organization policy on the lab instance only.** Set `AIIT_HIGH_SEVERITY_REPAIR_ALLOWLIST=repair.system.cleanup_approved_temp@1.2.0`.
3. **An eligible approver.** The policy requires a CTO in the device's unit (`office-sbu-0`). The lab's only CTO, `FIC-129`, is in `office-sbu-2`. Either add `FIC-129` to `AIIT_CROSS_UNIT_REPAIR_APPROVERS` (an explicit owner decision), or give a CTO account in `office-sbu-0` to the independent approver.
4. **A genuine independent human.** The lab accounts are fictional and share a demo password, so the system cannot prove that two different people acted. The requester (`it1@example.test`, `FIC-121`, IT_ADMIN, `office-sbu-0`) and the CTO approver must be **two different people**, each signing in with their own credentials. I must not operate the approver account. If no second person is available, Phase 2D.2 stays **BLOCKED**.
5. **Minimum file age.** The lab cache entries were written before the incident opened at 07:33 UTC on 2 December. I did not read their exact ctimes. Under the 24-hour rule they become eligible no earlier than about **07:35 UTC on 3 December 2026**. A dry run before then returns `NO_ELIGIBLE_FILES`, and the dry run reports the actual ages.

## Procedure for the owner and the independent approver

1. **Requester (IT, `office-sbu-0`).** Open AIIT, go to **Notifications → Device health incidents**, and expand the retained incident.
   - Confirm the findings: 100% used, candidate `POLICY_RESTRICTED`.
   - Select **Run read-only manifest**. Wait for `MANIFEST_READY`.
   - Expected manifest: 2 files of 512 KiB each, 1 MiB total, oldest first.
2. **Review the manifest.**
   - Check: the file and byte counts are within limits (at most 10 files, 1 MiB); the exclusion counts; and the digest.
   - Confirm with the SOCC root observer (`node scenario.mjs observe <dir> pre`) that the listed entries are expired cache-consumer entries.
   - Record protected sentinel hashes outside the cache.
3. **Requester:** select **Request approval for this manifest** and write a justification. The request must be made **within 15 minutes** of the manifest finishing.
   - Expected response: `requiredRole CTO`, and an expiry 30 minutes later.
   - The requester sees that self-approval is prohibited.
4. **Independent CTO approver** (a different person, signed in to their own account):
   - Review the device, the incident id, `1.2.0`, the manifest digest, the limits and the expected effect: frees 1 MiB on the 4 MiB cache tmpfs.
   - Select **Approve this exact cleanup** and give a rationale.
   - Dispatch must happen while **both** the manifest (15 minutes) and the approval (30 minutes) are fresh. Otherwise the dispatch check blocks it, and steps 1–4 must be repeated.
   - Either person can **Revoke before it runs**.
5. **Expected result after dispatch:**
   - Execution `COMPLETED`, 2 removed, 1,048,576 bytes freed.
   - AIIT queues sealed `disk_storage` and `approved_cache_capacity` checks.
   - `RECOVERY_VERIFIED` if cache free space is above 1% and the mount is below 99%. The expected free space is about 25%.
   - One employee notification and one IT notification.
   - Confirm independently with `scenario.mjs observe <dir> post`, which includes a probe write, and check the sentinel hashes.
6. **Any other outcome** (`PARTIAL`, `OUTCOME_UNCERTAIN`, `VERIFICATION_FAILED`): stop. Do not dispatch again. Reconcile with read-only diagnostics and the SOCC observer.

At most one repair dispatch is authorized. The fixture identities and approvals in this phase are not, and must never be reported as, genuine human approval.
