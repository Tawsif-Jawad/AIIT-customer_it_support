# Native repair trial readiness (Phase 2D.2)

*Updated in Phase 2D.2A, 2 December 2026.*

**Verdict: NOT READY.** The trial is blocked on a genuine independent same-unit approver, owner activation of 1.3.0, and the 24-hour age rule. The software path is in place and passes testing on fixtures and read-only native checks. There have been zero native repair dispatches.

## What changed since Phase 2D.1

- **New runbook version.** The trial runbook is now `repair.system.cleanup_approved_temp@1.3.0`, which moves files into an agent-only quarantine and verifies them there before deleting. Its manifest is `diag.system.cleanup_manifest@1.1.0`. Version 1.2.0 is a non-executable reservation.
- **The retained 2C.2 incident cannot be the trial target.** Its fault lives in a tmpfs inside the running VM, and that VM's sealed image predates 1.3.0. Booting a new agent image destroys the fault. The retained lab is preserved unchanged as evidence: device `ACTIONABLE`, incident `IT_REQUIRED`, candidate `POLICY_RESTRICTED`, 0 repair jobs and 0 terminal approvals, read again at 08:38 UTC ([record](../9d-phase-2d2a/evidence/retained-lab-readonly-state.json)).
- **A new disposable lab endpoint was prepared** with the integrated candidate. Its fault was staged at **08:38 UTC on 2 December**. Its entries become eligible **no earlier than about 08:40 UTC on 3 December 2026**. The agent on that image still refuses 1.3.0 because it ships disabled, so this staged fault demonstrates native ageing and manifests only.

## Prepared endpoint (read-only evidence: [native-readonly.json](../9d-phase-2d2a/evidence/native-readonly.json))

| Check | Result |
|---|---|
| Image | Built from candidate commit `69524b5`. Agent bundle tree `33ac0ba7…`. Kernel `4eb5c878…`, initramfs `e8d7486c…`. The launcher signed the attestation, network is `none`, and every bundle file hash matches `git show` at that commit. The guest reports the same bundle hash. |
| Lab | `/tmp/aiit-2d2a.3h3Pg5`. AIIT runs on loopback port 13970 with its own PostgreSQL cluster. Proactive monitoring is on for `office-sbu-0`. |
| Enrollment | `workstation-001` → `device-f319124d-…`, assigned to `FIC-001` in `office-sbu-0`, using a boot-bound client certificate. |
| Controlled root | The cache root is a tmpfs owned by the agent (uid 1500, mode 0750). The cache directory is owned by the cache consumer (uid 1501), group 1502, mode 2770. The dry run accepted this scope, so the 1.3.0 precondition holds natively. |
| Signed manifest (empty cache) | `SUCCEEDED`, sealed and verified: `NO_ELIGIBLE_FILES` |
| Fault | Eight entries written by the cache consumer: 7 × 524,288 bytes and 1 × 503,808 bytes, 4,173,824 bytes in all. The cache has 4,096 bytes free, and the probe write fails with `ENOSPC`. |
| Detection | A proactive incident `e20afe60-…` opened with status `ACTIONABLE` and `IT_REQUIRED`, routed to IT_ADMIN, with the candidate `1.0.0 POLICY_RESTRICTED` (unchanged classification). |
| Signed manifest (fault) | `NO_ELIGIBLE_FILES`, with `tooRecent: 8`: the 24-hour rule works natively. |
| Repair attempts | The generic route and the incident `repair-request` route both returned 403 `COMMAND_DISABLED_BY_POLICY`. 0 repair jobs, 0 dispatches. |

**Expected result after the files age:** 2 entries, 1,048,576 bytes, about 25% free afterwards. That meets the existing criterion without changing any limit.

## Conditions for the one authorized dispatch

1. **Activation, then a new 24-hour wait.** The owner approves a reviewed change setting `1.3.0` to `enabled: true` in the candidate. Then rebuild the endpoint image and restart this disposable lab's AIIT from that exact commit. The agent and the image are sealed, so this reboots the VM and clears the tmpfs fault. Stage it again and wait a further 24 hours.
2. **Organization policy on this lab only:** `AIIT_HIGH_SEVERITY_REPAIR_ALLOWLIST=repair.system.cleanup_approved_temp@1.3.0`. Do not set a cross-unit approver.
3. **A same-unit CTO who is a genuine second person** (see below).
4. **The trial itself.** Run the manifest; review it, including the projection; request; get independent approval; dispatch within 15 minutes of the manifest and within 30 minutes of the request; let automatic verification run. Confirm with the SOCC observer.

## Provisioning a genuine independent approver (owner action)

- **Who.** A person other than the requester (`it1`, FIC-121) and other than Claude.
- **Account.** A new identity in the lab issuer for this lab instance, with role CTO and unit `office-sbu-0`. That person sets their own credentials. It must not be a shared demo password, and nobody else may know it.
- **Separation.** The requester and the approver use separate browser sessions. Each person signs in only to their own account. Claude does not operate either approval account.
- **Record.** The approver's name and an out-of-band confirmation go in the trial report. The system records only principal ids.

If no such person is available, Phase 2D.2 stays **BLOCKED**.
