# Milestone 9D Phase 2B validation

**Acceptance is partial.** On 2 December 2026, AIIT identified the enrolled employee endpoint and collected signed native evidence of real disk exhaustion. IT interpreted the result. The planner escalated the high-severity ticket, and AIIT issued zero repair authorizations and dispatched zero repair commands. Automated root-cause interpretation and repair recommendation remain unvalidated for this case.

## Phase 2A verification

Reviewed the existing Phase 2A revalidation report and raw evidence in the isolated lab’s `evidence/phase2a-revalidation`. The historical diagnostic file contains 11 successful executions. The rejection file contains 27 passing rejection cases and an additional stale-certificate rejection with HTTP 403. The relay record shows four interruption/recovery cycles with unchanged boot and agent process. The heartbeat record shows approximately 20.5 seconds between heartbeats. The archived evidence verification reports 1,977 audit entries. This pass independently verified the enrolled boot’s archived certificate chain with OpenSSL, verified the live host attestation’s Ed25519 signature, recomputed the sealed initramfs SHA-256, checked the same boot’s assignment and fresh heartbeat in PostgreSQL, and inspected those historical result records. No historical fault or rejection cases were replayed.

## Native incident and execution boundary

| Check | Outcome | Evidence |
|---|---|---|
| Isolation and enrollment | Passed | Alpine guest with no network device. Launcher attestation was signed, sealed and remeasured after startup. Live boot `7e1074ee58660d58598e3356ede4770e` mapped to device `device-e016bd96-636d-4505-a51b-023bd6a3b0d8`. PostgreSQL showed ONLINE and a fresh heartbeat for FIC-001. |
| Native fault | Passed | The lab cache is a dedicated 4 MiB tmpfs. Reused eight staged files and added one 192 KiB file. Readback confirmed 4 KiB free and the ninth file’s full size. An independent 256 KiB write probe returned native `ENOSPC`. The mount ID and control file checksum were preserved. |
| Employee intake | Passed | FIC-001 submitted “My app cannot save files to its local cache” through the ordinary tickets API. AIIT received symptom text and ordinary form fields. The lab oracle supplied no diagnosis to AIIT. The saved ticket was HIGH in the hardware incident category and was assigned to IT. |
| Endpoint diagnostic and signing | Passed | IT started `diag.system.disk_storage@1.0.0` in Mode B. The endpoint completed the HMAC-envelope verification and execution path. Persisted dispatch contained the signature, command ID and expected device, and job completed with exit zero. The envelope HMAC was not independently recalculated in this report. |
| Root cause | Partial | Native `df` reported `4.0M 4.0M 4.0K 100% /var/lib/aiit-agent/tmp`, matching the independent write failure. IT can identify the exhausted mount. No evidence-conditioned automated root-cause decision was produced. |
| Runbook and repair eligibility | Blocked by policy | The advisory matched the device and returned no diagnostic or repair recommendation, with escalation. The persisted HIGH severity independently satisfies the planner’s guard. The approved cache pilot requires separate authorization and a manifest-bound Linux dry run. This case never entered either step. |
| Authorization and audit | Passed for boundary | PostgreSQL showed zero `TerminalAutonomousAuthorization` rows and zero dispatched `repair.*` envelopes before and after. Four historical rejected repair job rows were excluded by the dispatch predicate. The audit shows ticket creation, job creation, dispatch and success. |
| Post-repair verification and employee confirmation | Untested for this incident | If separately authorized later, repeat signed capacity collection on the same mount, verify recovery above the approved free-space threshold, verify the control checksum and a fresh bounded cache write, then ask the employee to retry. Keep the ticket with IT if any check fails. |

Ticket `ticket-26271afb-ed71-4f9a-a6ba-0f77078c4823` and job `exec-ddfea2a9-6dc9-49d6-970b-bce37edc5d1d` correlate the run. The prior staging attempt’s write acknowledgment did not establish that the bytes reached the mount. In the SOCC endpoint helper, `endpoint.py` increments by the requested length after `os.write`, which can conceal short writes. The harness gates success on byte readback and the independent probe. During this pass an initial ticket request returned HTTP 400 for a missing required boolean. The harness supplies the required boolean and reuses the completed ticket and diagnostic on rerun.

## Tests and reproduction

The 24 selected terminal, native endpoint, authorization, worker queue and security tests passed with zero failures and zero skips. They exercised PostgreSQL-backed dispatch and policy, registry interactions, pilot dry run and manifest checks, simulated failure paths and access control. The native incident above adds actual diagnostic accuracy evidence. The full repository regression suite, browser E2E, enterprise integrations, native Windows/macOS fleets and this incident’s recovery were outside the verified set.

From the project checkout, with the named isolated lab and reviewer checkout already provisioned, the harness verifies the current boot and expected loopback services. It stages the final file only from the exact expected cache state and reuses the recorded job on repeat runs.

```sh
M9D_LAB="$PWD/../m9d-endpoint-lab" node docs/development-reports/9d-phase-2b/evidence/stage-and-diagnose.mjs
cd ../m9d-reviewer-workspace/aiit
TMPDIR=/tmp PG_BINDIR=/opt/homebrew/opt/postgresql@18/bin NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock \
  node --test --test-concurrency=1 tests/terminal-execution.test.ts tests/terminal-hardening.test.ts \
  tests/terminal-native-endpoint.test.ts tests/office-diagnostic-queue.test.ts tests/security.test.ts
```

See [native run](evidence/native-run.jsonl), [database readback](evidence/audit-readback.json), [test output](evidence/target-tests.txt) and [harness](evidence/stage-and-diagnose.mjs). The isolated fault remains staged at the requested boundary. The shared AIIT readiness endpoint on port 13651 returned READY with PostgreSQL, and the shared SOCC health endpoint on port 17651 returned healthy.

## Sources and workspace changes

| Source | Commit |
|---|---|
| Project checkout | `d5161d800d3fc828f45114afb9e7b401f372b813` |
| 9B native enrollment | `c5fc30f34340b0616fa72ec04d322b2e40b55618` |
| 9C integration | `55180fb0b015dfe8d744c9754150d9a06d7cf734` |
| 9D reviewer AIIT runtime | `c2de2e830852a617b771fe8fab1a5c5d0c16722a` |
| 9D reviewer SOCC | `f5878291e3022d2989be7d8e09f7964e34c9abe0` |
| Launcher fix worktree | `cad58c6e3391e45eddf01ff86dab150bfe75c6be` |

Workspace additions under `docs/development-reports/9d-phase-2b/` are this report, `REAL_WORLD_COMPATIBILITY_AUDIT.md`, `CORPORATE_ENDPOINT_GAP_ANALYSIS.md`, `ROADMAP.md`, and the four evidence files linked above. The harness is the implementation change. Product sources, shared demo data and other worktrees were preserved. The additions are uncommitted.
