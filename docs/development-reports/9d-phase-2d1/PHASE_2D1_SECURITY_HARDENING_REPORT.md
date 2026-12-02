# Milestone 9D Phase 2D.1: repair security hardening

**Overall verdict: implementation PASSED on automated fixtures; native repair trial NOT READY.** There were zero native repair dispatches. The retained HIGH-severity incident is unchanged, and native self-healing is **not** accepted.

| Verdict area | Result |
|---|---|
| Implementation | Passed |
| Automated fixture validation | Passed: 390/390 full suite, including 24 new tests |
| Native read-only validation | Passed (read-only state readback; no new diagnostics dispatched) |
| Readiness for an actual repair | **Not ready**: see [readiness](NATIVE_REPAIR_TRIAL_READINESS.md) |

## Security weaknesses resolved

1. **Self-approval.** Terminal repair requesters could approve their own jobs. This is now refused at decision time and again at dispatch.
2. **Generic route bypass.** The generic terminal route ignored the open incident's severity. The repair policy now runs in one place for every route, and again at dispatch.
3. **Nested parameters were not bound.** The approval digest's JSON replacer dropped nested parameters, so an approval did not cover command parameters. Terminal approvals now use a deep canonical digest.
4. **Legacy jobs.** Queued jobs approved under the old rules could dispatch. Dispatch now repeats the full policy, the binding check, independence, expiry, revocation, incident state and manifest freshness.
5. **No revocation.** Approvals can now be revoked before dispatch, with a reason and an audit record.
6. **Unrelated ticket anchoring.** An incident repair approval could attach to, and notify, an unrelated ticket. It now gets a dedicated anchor ticket and no misleading notice.
7. **Wrong verification scope.** The agent's pre-check and verification steps ignored its approved temp root. Fixed.
8. **Unbounded 1.0.0 cleanup.** Superseded by `1.2.0`, a bounded, manifest-bound version that ships disabled. Version `1.0.0` is unchanged.

## New policy

[REPAIR_AUTHORIZATION_POLICY.md](REPAIR_AUTHORIZATION_POLICY.md). Severity and risk are evaluated separately, and the default is denial.

- HIGH-severity incidents never get autonomous repair. A human-authorized repair on one needs an `id@version` organization allowlist entry, incident binding, a fresh sealed manifest and an independent same-unit CTO.
- CRITICAL incidents and prohibited actions cannot be overridden.
- Medium-risk repairs always need an independent approver.

## Separation-of-duties evidence

- **HTTP** (`tests/repair-approval-http.test.ts`):
  - self-approval returns 403 `SELF_APPROVAL_PROHIBITED` and is audited;
  - a cross-unit CTO gets 403 until explicitly authorized;
  - the independent approver gets 200, and the agent executes once;
  - replay returns 409;
  - revocation works for pending and queued approvals; after dispatch it returns 409.
- **Dispatch-time** (`tests/repair-authorization.test.ts`): the following are blocked before any signed command exists:
  - self, IT-for-CTO and cross-unit approvals;
  - expired approvals;
  - changed parameters, version or device;
  - an expired manifest, a recovered incident, or a revoked approval.
- **Browser** ([evidence](evidence/browser/)): the requester sees no approve control and an explanation of why. The API refuses the requester (403). A different fixture CTO approves through the portal.

## Bypass regression results

All of these are denied:

- the generic route under a HIGH incident (both IT-controlled and autonomous);
- no incident binding, or a mismatched incident or manifest;
- a manifest-less or empty manifest;
- an inactive runbook (API 403, and the agent exits 126);
- direct queue insertion that reuses an approval;
- a legacy job queued before the incident.

## Replacement runbook and safety matrix

The replacement is `repair.system.cleanup_approved_temp@1.2.0`, disabled, plus the read-only `diag.system.cleanup_manifest@1.0.0`. The control matrix and the source of each limit are in [BOUNDED_CLEANUP_RUNBOOK_EVIDENCE.md](BOUNDED_CLEANUP_RUNBOOK_EVIDENCE.md).

## Lifecycle

[REPAIR_LIFECYCLE_VALIDATION.md](REPAIR_LIFECYCLE_VALIDATION.md). It is durable and transition-checked. Command success is kept separate from verified recovery, and the lifecycle never retries a repair.

## Test counts

| Suite | Result |
|---|---|
| New: authorization 9, HTTP 4, cleanup 11 | 24/24 |
| Phase 2C.2 bounded selection | 49/49 |
| Terminal, approval and remediation suites (including PostgreSQL restart and concurrency) | 57/57 |
| Full `tests/*.test.ts` | **390/390**, 0 skipped |
| Typecheck, module build, targeted lint, portal syntax | Passed |

Evidence: [targeted runner](evidence/run-tests.sh), [targeted output](evidence/test-output.txt), [full summary](evidence/full-suite-summary.txt), [build](evidence/build-output.txt).

## Remaining limitations

- **Path-based unlink.** Node cannot use `unlinkat`, so replacement is detected but not fully prevented (see the runbook evidence).
- **Root-only cases not exercised.** Foreign-owner files and real mount crossings need root.
- **Browser fixture on macOS.** Its verification ended `VERIFICATION_FAILED`, because the Linux disk diagnostic output does not parse on macOS. That outcome is correct behaviour, not a recovery.
- **No native interruption tests.** I did not re-run API, agent or network interruption on the VM. The existing PostgreSQL restart, timeout and claim-recovery tests pass.
- **Branch compatibility.** The 9C integration branch (`claude/m9c-integration`) has a different `1.1.0` pilot and autonomous authorizations. A trial merge (`git merge-tree`) conflicts in six files: `app.ts`, `postgres-store.ts`, `terminal-service.ts`, `device-agent.ts`, `command-registry.ts` and `ROADMAP.md`. These need a reviewed reconciliation before any merge.
- **Earlier approvals must be reissued.** Terminal approvals created before this change use the old digest.
- **External gates unchanged.** Live Gemini, Windows and native desktop notifications are still open.

## Counts

| Recommendations | Fixture approvals (automated) | Genuine human approvals | Native repair dispatches | Native successes | Native failures | Verified native recoveries | Unauthorized executions |
|---|---|---|---|---|---|---|---|
| 1 (retained, restricted) | Test-only | 0 | 0 | 0 | 0 | 0 | 0 |

## Shared services and sources

All three health endpoints returned HTTP 200: loopback ports 13961, 13962 and 13964. Nothing was stopped or reset, and the lab was only read.

| Source | Commit |
|---|---|
| Phase 2C.2 baseline | `a191912b66421e8c1145dacbf6b75bbb73439002` |
| Phase 2D (blocked trial and first fix) | `675a336a8aa456ad38ee6a89d5e47d272d280074` |
| Phase 2D.1 implementation | `53388cdf2ad0bf0a875a61e11296dc660b4afd05` |

**Changed files.**

- API: `apps/api/src/{app,postgres-store,proactive-investigation,storage-advisory,terminal-service}.ts`; new `apps/api/src/{repair-authorization,repair-lifecycle}.ts`.
- Agent: `apps/worker/src/device-agent.ts`; new `apps/worker/src/bounded-cleanup.ts`.
- Shared: `packages/shared/src/{command-registry,index,terminal-contracts}.ts`; new `packages/shared/src/{repair-policy,cleanup-contract}.ts`.
- Portal: `apps/web/public/portal.js`.
- Tests: `tests/{proactive-investigation,terminal-execution,terminal-hardening}.test.ts`; new `tests/{repair-authorization,repair-approval-http,bounded-cleanup}.test.ts`.

No merge and no deployment.

**Reproduce.** From the project root:

- `PG_BINDIR=<postgres bin> sh docs/development-reports/9d-phase-2d1/evidence/run-tests.sh`
- `npm run build`
- Browser fixture: `TMPDIR=/tmp NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock node docs/development-reports/9d-phase-2d1/evidence/run-browser-fixture.mts <outDir>`

[Readiness and approval procedure](NATIVE_REPAIR_TRIAL_READINESS.md) · [Milestone roadmap](ROADMAP.md) · [Master roadmap](../../ROADMAP.md)
