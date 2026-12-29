# Milestone 9E Phase 4 validation

**Partial acceptance.** The replacement Linux lab survived a controlled restart and was cold-checkpointed. Corporate diagnostic workflow improvements and the Windows pilot integrity manifest passed local verification. Both live Gemini scenarios remained gated by current billing verification.

| Area | Verdict |
|---|---|
| A. Live Gemini, Ask AIIT | Blocked before dispatch. Current project billing status and zero-spend quota could not be established. |
| B. Live Gemini, proactive | Blocked by the same prerequisite and first-request sequencing gate. |
| C. Requests and spend | **0 external requests, 0 retries and USD 0 actual expenditure.** |
| D. AI runtime reliability | Application fixture tests passed local schema and evidence handling, business-unit scoping, bounded execution and quota fallback. Runtime remains default-off in shared demos. |
| E. Persistent native lab | Passed measured Alpine boot, fixed ext4 disks, enrolled device, owner-bound PostgreSQL and controlled restart. |
| F. Native fault preservation | Passed. Two entries, file identities and timestamps, independent ENOSPC, enrollment and incident survived. |
| G. Eligibility | **3 December 2026 at 17:47:39.139 Bangladesh time / 11:47:39.139 UTC.** Fresh evidence still required. |
| H. Native repair readiness | Await eligibility, fresh manifest, genuine independent approval, applicable owner-reviewed policy and separate dispatch authorization. **Zero native destructive dispatches.** |
| I. Cannot sign in | Guided portal, corporate and Windows logon separation, with capability-aware local connectivity suggestions. Account-state diagnosis still requires enterprise authorization and connectors. |
| J. DNS and connectivity | Correlates nearby sealed DNS and approved-target connectivity observations. Fixture tested. |
| K. Slow computer | Separates one high sample from repeated pressure on the same resource. Fixture tested. |
| L. Apps and services | Bounded Windows event counts and allowed service probes routed for IT review. Native Windows execution pending. |
| M. Proactive monitoring | Existing deterministic storage monitoring and incident deduplication passed native restart and regressions. CPU/memory proactive generation was deferred. |
| N. Windows package | Unsigned source ZIP contains a verified 31-file integrity manifest and architecture/runtime declaration. |
| O. Native Windows | Blocked by the absence of an authorized Windows host. No VM or endpoint installation. |
| P. Integrated regression | **445 Node/PostgreSQL passes, zero failures or skips.** Chromium passed 15 with one mode-dependent skip, then passed that PostgreSQL case separately. Build and changed-source lint passed. |
| Q. Shared demos | AIIT PostgreSQL readiness and SOCC health passed. Historical trial and existing shared data preserved. |
| R. Deployment blockers | Current provider billing assurance, independent trial authorization, native Windows and authoritative identity, enterprise connectors, fleet-scale monitoring and shared production provider limits. |

The lab startup exposed an incompatible blank-disk probe, which was corrected before staging. The first manifest request collided with proactive diagnostics. The retry reused the staged files and waited for the existing job slot. A pre-heartbeat request after restart was likewise retried through normal readiness. No fault was refilled, and no fixture repair was submitted. The final lab is intentionally cold with a checksum-verified private archive outside the temporary directory. Restore from that archive was not rehearsed.

## Exact sources and reproduction

- Integrated baseline and measured agent `32e7a2017881c61f6dda19663934928fd0d622f6`.
- Phase 4 product and first lab automation `34f4159e345a3c5bc933d2058c2d2f41f5fac5ee`. Corporate changes are in the API app, evidence summary and diagnostic planner. Updated the Windows bundle builder, isolated synthetic-office persistent fixture option and evidence-runtime tests. Added the persistent-lab preparation, API, verification and checkpoint scripts.
- Reviewed launcher baseline `cad58c6e3391e45eddf01ff86dab150bfe75c6be`. Exact tested kernel, initramfs and agent digests are in the [image manifest](evidence/image-manifest.json). Retained and newly generated lab scripts are confined to isolated fixture paths. Product deployment configuration remained unchanged.

From the isolated worktree, set `TMPDIR=/tmp NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock` and `PG_BINDIR=/opt/homebrew/opt/postgresql@18/bin`. Run `node --test --test-concurrency=1 tests/*.test.ts`, `npm run build`, and the [recorded browser suite commands](../9e-phase3/M9E_PHASE3_VALIDATION_REPORT.md) with a free isolated test port. See [Node/PostgreSQL output](evidence/node-postgres-tests.txt), [Chromium](evidence/browser-tests.txt), [PostgreSQL browser replay](evidence/browser-postgres.txt) and [build](evidence/build.txt).

[Live Gemini evidence](LIVE_GEMINI_APPLICATION_EVIDENCE.md) · [Persistent lab and reproducible steps](PERSISTENT_NATIVE_REPAIR_LAB_REPORT.md) · [Repair readiness](NATIVE_REPAIR_TRIAL_READINESS.md) · [Corporate coverage](CORPORATE_IT_PROBLEM_COVERAGE_MATRIX.md) · [Windows pilot guide](WINDOWS_PILOT_DEPLOYMENT_GUIDE.md) · [Roadmap](ROADMAP.md)
