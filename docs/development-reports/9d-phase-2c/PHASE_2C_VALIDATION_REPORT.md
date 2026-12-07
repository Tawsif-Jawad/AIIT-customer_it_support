# Milestone 9D Phase 2C validation

**Overall verdict — partial.** Evidence-based interpretation correctly recognized a real saturated Linux filesystem. The versioned candidate selection and authorization separation passed deterministic tests. Native two-observation candidate validation and live AI provider validation remain open.

## Why Phase 2B produced no repair

The ticket persisted at HIGH severity. The existing terminal planner’s independent severity guard returned before registry selection and suppressed both automated diagnostic and repair suggestions. This was the intended security behavior. The planner also evaluated ticket text, category and approved knowledge without reading the completed terminal job. That prevented evidence-based follow-up even when IT already had a valid result. A registry incompatibility or Gemini response did not cause the observed decision. The recorded terminal provider was a deterministic mock.

## Implementation and observed behavior

- Added an IT/CTO storage advisory API at `POST /api/terminal/ai/storage-advisory`. The existing troubleshoot response also exposes the advisory. It reports findings, uncertainty, follow-up diagnostics, and any policy-restricted candidate. The execution guard still determines dispatch.
- Added a Linux, read-only approved-cache capacity command using the existing registry, signed claim and authenticated completion paths. The planner combines mount pressure with the approved scope’s observed capacity. The old storage keyword branch now suggests a diagnostic only.
- Added a server HMAC seal to newly persisted disk and scope completions, bound to job, ticket, device, signed dispatch and output. The seal protects persisted evidence integrity. It reflects authenticated agent reporting and does not attest the endpoint kernel or independently prove an uncompromised agent.
- Reused the retained boot and original ticket, and captured a fresh read-only diagnostic. The native run showed the cache mount at 100% with 4 KiB free. The offline evaluator confirmed pressure and asked for a scoped diagnostic. The retained image runs the prior source and lacks the new scoped adapter and completion seal, so the live incident yielded no applicable runbook. The current build selected `repair.system.cleanup_approved_temp@1.0.0` from two corroborating sealed test observations and flagged it `POLICY_RESTRICTED` for HIGH. The reserved pilot version 1.1.0 was not selected or enabled by this change.
- Audit and policy readback for the retained incident showed **zero repair authorizations and zero repair dispatches** before and after. Shared AIIT returned READY on PostgreSQL and shared SOCC returned healthy. The retained fault and Phase 2B artifacts remain in place.

## Tests and limitations

The bounded suite passed **55 tests**, with zero failures and zero skips across both commands. It covered deterministic assessment, API authorization, duplicate requests, endpoint TLS and signing, failure paths, PostgreSQL regression, and offline Gemini schema and transport checks. Build, typecheck and lint of changed source passed. A preliminary Node test run used a name exclusion that unexpectedly also ran the existing repair fixtures, including disposable local cleanup and test-only repair dispatch. Those ran against disposable test data and hosts only. The reproducible suite uses an explicit terminal test allowlist. The retained incident had zero repair activity.

| Area | Verdict |
|---|---|
| Native Linux filesystem-pressure diagnosis | Passed on persisted endpoint output |
| Deterministic candidate selection and escalation | Passed in tests. Partial for the retained native incident pending genuine sealed scope evidence |
| Security boundary | Passed for retained incident and bounded suite |
| Live AI-provider validation | Untested and outside current authorization. Offline negative checks passed |
| Windows 10/11 | Source preflight complete. Managed endpoint tests blocked by the absence of an authorized host |
| Shared demo | Healthy on the checked readiness endpoints |

See [native replay output](evidence/native-replay.json), [test output](evidence/test-output.txt), [build output](evidence/build-output.txt), [case matrix](DIAGNOSTIC_INTELLIGENCE_EVIDENCE.md), and [Windows preflight](WINDOWS_ENDPOINT_PREFLIGHT.md).

Reproduction from the project checkout with the existing isolated lab and PostgreSQL test binaries available:

```sh
M9D_LAB="$PWD/../m9d-endpoint-lab" node docs/development-reports/9d-phase-2c/evidence/replay-native.mjs
PG_BINDIR=/opt/homebrew/opt/postgresql@18/bin sh docs/development-reports/9d-phase-2c/evidence/run-tests.sh
npm run build
```

## Exact source and changes

| Source | Commit |
|---|---|
| AIIT development baseline | `d5161d800d3fc828f45114afb9e7b401f372b813` |
| Retained AIIT lab runtime | `c2de2e830852a617b771fe8fab1a5c5d0c16722a` |
| Retained SOCC reviewer | `f5878291e3022d2989be7d8e09f7964e34c9abe0` |
| Retained launcher fix | `cad58c6e3391e45eddf01ff86dab150bfe75c6be` |

Uncommitted product changes are in `apps/api/src/app.ts`, `apps/api/src/storage-advisory.ts`, `apps/api/src/terminal-service.ts`, `apps/worker/src/device-agent.ts`, `packages/shared/src/command-registry.ts` and `tests/storage-advisory.test.ts`. Added report files are this report, the diagnostic evidence, Windows preflight and roadmap. Added reproducibility files are `evidence/replay-native.mjs`, `evidence/run-tests.sh`, `evidence/native-replay.json`, `evidence/test-output.txt` and `evidence/build-output.txt`. Phase 2B and concurrent roadmap edits were preserved.

The next milestone is to collect both sealed observations on a reviewed isolated Linux image, then qualify the read-only Windows path on owner-approved managed systems. [Roadmap update](ROADMAP.md)
