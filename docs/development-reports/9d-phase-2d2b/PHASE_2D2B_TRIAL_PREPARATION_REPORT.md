# Milestone 9D Phase 2D.2B: native repair trial preparation

**Preparation is complete, and work stopped at the authorization boundary.** There have been **zero native destructive repair dispatches**. No self-healing is claimed.

| | Verdict |
|---|---|
| A. Integrated candidate | **Ready for review.** `d461658` passes all 430 tests, typecheck, build and full lint. |
| B. Scoped activation | **Passed.** `1.3.0` is active only for `device-7ea477dd-…`, through an owner-held policy file, and only on this lab's sealed image through the agent environment. The registry default stays disabled. Versions 1.0.0, 1.1.0 and 1.2.0 cannot be activated. Activation is not approval, is not autonomous on a HIGH-severity incident, and does not release queued or legacy jobs (tested). |
| C. Quarantine safety | **Passed within the stated threat model.** 15/15 fixture tests, including two new ones: a restoration name collision (the file is held, nothing overwritten) and a pre-existing quarantine path (nothing removed). |
| D. Native fault staging | **Passed.** A genuine `ENOSPC` on the disposable 4 MiB tmpfs: 4,096 bytes free; protected control file unchanged. |
| E. Automatic investigation | **Passed with no complaint filed.** Monitoring detected the fault and opened incident `1d8f0121-…`. The employee notice and the IT notice were both sent. Two signed read-only diagnostics ran as `SYSTEM_SERVICE`. The finding was `/var/lib/aiit-agent/tmp` at 100%. The candidate is `1.3.0`, `POLICY_RESTRICTED`, because the allowlist is empty. The employee view hides runbook details. |
| F. File eligibility | **Correctly not yet eligible.** The manifest reports `tooRecent: 8`. Earliest eligibility is **2026-12-03 08:51:38 UTC (14:51:38 Bangladesh time)**. |
| G. Expected recovery | **Feasible within the unchanged limits, from native measurements:** 2 files, 1,048,576 bytes, about 25.1% free afterwards. This is an expectation only. |
| H. Independent approval | **Not ready.** It needs a same-unit CTO held by a genuine second person. The [procedure](../9d-phase-2d1/NATIVE_REPAIR_TRIAL_READINESS.md) is ready. |
| I. Native interruption | **Partial.** Agent stopped natively for 16 s and restarted: it went back online and a signed manifest succeeded. API, worker, network and PostgreSQL interruptions are covered by fixture tests and were not run natively. Restarting the trial API would recreate its disposable database and destroy the staged lab. |
| J. Shared demonstration | **Healthy.** Ports 13961, 13962 and 13964 return 200; the retained incident and its 0 repair jobs are unchanged. The 2D.2A lab (13970) and the trial lab (13971) are healthy. |
| K. Native repair readiness | **Not ready until** the age time passes, the approver is provisioned, the allowlist is set, and the owner separately authorizes the dispatch. See the [checklist](NATIVE_REPAIR_ACCEPTANCE_CHECKLIST.md). |

## Implementation (on `claude/m9d-2d2a-integration`)

- `e0f2f08`:
  - per-device and per-image scoped activation (`SCOPED_ACTIVATION_ELIGIBLE` lists only `1.3.0`);
  - **1.0.0 made unavailable** (unbounded deletion);
  - the advisory recommends only the scoped-active `1.3.0`;
  - a confirmed diagnosis with no active runbook routes to IT;
  - tests.
- `d461658`: the owner-held policy file `AIIT_REPAIR_POLICY_FILE`. It is re-read per evaluation and ignored unless it is owned by the service account and not group- or other-writable. It is used for scoped activation and the HIGH-severity allowlist.

**Changed files:**

- `packages/shared/src/{repair-policy,command-registry}.ts`
- `apps/api/src/{terminal-service,storage-advisory,proactive-investigation,app}.ts`
- `apps/worker/src/device-agent.ts`
- tests: `{bounded-cleanup,repair-authorization,storage-advisory,proactive-investigation,terminal-execution,terminal-hardening}.test.ts`

## Environment note

The first two suite runs failed 12 and then 24 PostgreSQL tests. The cause was macOS SysV shared-memory IDs at their 32-segment limit. I removed only the 19 unattached segments whose creator processes had exited ([record](evidence/ipc-reclamation.txt)). No running service was touched. The suite then passed 430/430.

## 9C autonomous cleanup (1.1.0)

It stays disabled, and its approval workflow and evidence are preserved.

**Migration path:** a new version `1.4.0` that runs the 1.3.0 quarantine adapter in the autonomous engine's dry-run then execute steps. It would keep the 9C terms, budgets and generation checks and the same-unit independent CTO, and it would still be denied on HIGH-severity incidents. It would need a fresh review and owner authorization, and must not broaden what the 9C pilot permitted.

## Remaining limitations

- A writer with an already-open descriptor can change bytes after verification, but cannot redirect the deletion.
- Foreign-owner and mount-crossing cases are not exercised without root.
- The lab's sealed images and tmpfs fault do not survive a reboot.
- External gates are unchanged: Windows, Gemini, native desktop notifications.

**Evidence:** [trial-preparation.json](evidence/trial-preparation.json), [runner](evidence/run-trial-preparation.mjs), [image manifest](evidence/image-manifest.json), [policy file as set](evidence/repair-policy.trial.json), [full suite](evidence/full-suite-summary.txt), [retained lab](evidence/retained-lab-readonly-state.json).

**Reproduce:**

1. In the integration worktree, build the image with the 2C.1 builder plus the three agent files and the supervisor activation line.
2. Start `aiit-instance.mjs 13971` with `AIIT_ENDPOINT_HEALTH=1 AIIT_ENDPOINT_HEALTH_INTERVAL_SECONDS=10 AIIT_PROACTIVE_DIAGNOSTIC_SBUS=office-sbu-0 AIIT_REPAIR_POLICY_FILE=<lab>/repair-policy.json`.
3. Run `endpoint-lab.mjs serve <lab> <lab>/image http://127.0.0.1:13971`.
4. Run `AIIT_2D2B_LAB=<lab> node docs/development-reports/9d-phase-2d2b/evidence/run-trial-preparation.mjs`.
