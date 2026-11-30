# AIIT office diagnostics development report

30 November 2026 · Engineering verdict **PARTIAL** · Production readiness **NO-GO**

## 1. Capability audit and source revisions

- AIIT started at `9d5b4d8` on `feature/secure-terminal-integration`. Development took place on `codex/aiit-office-diagnostics` in the existing checkout. The implementation commits are `615c83b`, `73cd070` and `4b7cec1`. The seven pre-existing untracked items were left in place.
- Standalone SOCC `feature/socc-ui-simplification` at `b6af2a7` is the authoritative catalog and native lab implementation. Visual corrections culminate at `3e42d76`. Later commits `85f1a7f` and `b6af2a7` add the paused iframe and an in-progress integration test. The standalone working tree was clean. AIIT's checked-in `socc/` snapshot has the same v3 catalog and v3 code, but its public workstation assets and server differ from standalone HEAD.
- AIIT's alternate terminal implementation and native acceptance reports are at `9b44bb5` on `codex/aiit-tc3r1`. Relative to the starting AIIT revision, the terminal branch has eight unique commits and the starting revision has three. Its linked worktree and the linked `feature/workstation-aiit-embed` worktree at `99d329b` were clean. Other linked checkouts include detached audit and Day 10 worktrees and two older Claude worktrees. The branch tips were inspected locally. No branch was merged or pushed.
- The active AIIT base has an OIDC employee workflow, ticket audit events, fixture-backed planning, SOCC integration adapters, and an allowlisted signed terminal engine. The terminal catalog lists DNS, connectivity, routing, service, CPU/memory and storage operations and several medium-risk repairs. A registry entry or a successful process exit is insufficient evidence of a particular SOCC recovery.
- The earlier [SOCC 3.0 report](../socc-3.0/11_AUTOMATED_TEST_RESULTS.md) records one approval-assisted incoming-mail recovery, requester confirmation and closure on its prior configuration. The TC-3R.1 report on the other branch records scoped cache cleanup and independent readback with an offline provider fixture. Neither workflow was accepted afresh on this branch.

## 2. SOCC capability matrix

Catalog denominator is 21 definitions. Linux rows refer to SOCC Linux guests and synthetic services. Class 3 identifies an implemented read-only diagnostic path for an observable symptom. Only rows marked **live** count toward verified coverage. The other class 3 rows remain pending native case validation. Class 4 routes to IT when a diagnostic discriminator is missing. Class 5 is unsupported. Classes 1 and 2 require verified AIIT execution and are unassigned in this run.

For class 3, the permission is authenticated synthetic employee intake scoped to that employee, with a server-owned loopback integration credential for enterprise and supported namespace probes. Employee 01 workstation status uses the fixed loopback status route and verifies its employee, device and guest identity. Read-only checks require the scoped intake policy. They create no repair approval. IT owns remediation and any required change approval. Every Linux row lists a recovery witness paired with the probe in the verification column. Rollback is the SOCC operator's scoped operation under operator authorization. No AIIT rollback is enabled in this mode.

| SOCC ID | OS | Problem and observable symptom | Class and implemented diagnostic | Verification after recovery | Repair, rollback and improvement |
|---|---|---|---|---|---|
| FAULT-MAIL-INCOMING-001 | Linux | Inbox stops updating while sending can work | 3 **live**, IMAP and SMTP path | IMAP reachable and authenticates, confirm fresh delivery for full mail acceptance | Existing scoped IMAP operation requires exact IT grant in legacy lane. Operator rollback verified this run. |
| FAULT-MAIL-OUTGOING-002 | Linux | Mail cannot be sent while inbox can work | 3, SMTP and IMAP path | SMTP authenticates and a test message arrives | Legacy scoped SMTP operation has IT gate. Rehearse grant and delivery independently. |
| FAULT-MAIL-SERVER-003 | Linux | Inbox and sending unavailable | 3, per-employee SMTP and IMAP observations | Both protocols healthy across affected endpoints | IT and CTO as appropriate for shared outage. Verify affected scope with approved controls. |
| FAULT-MAIL-AUTH-004 | Linux | Mail rejects sign-in despite reachable ports | 3, protocol and auth status | Fresh successful IMAP and SMTP auth | IT manages disposable credentials and rollback. Verify failed auth on both protocols. |
| FAULT-MAIL-CLIENT-CFG-005 | Linux | Inbox client uses wrong connection settings | 4, server probe can be healthy during client failure | Local approved configuration and successful client sync | IT restores config. Add narrowly scoped client-config comparison. |
| FAULT-NET-DNS-DEV-001 | Linux | Office names fail while link and gateway can work | 3 **live**, workstation DNS and link/gateway | Name resolution and office web restored from affected device | IT handles device/router policy. Operator rollback verified. |
| FAULT-NET-DNS-DEPT-002 | Linux | Coworkers in one segment cannot resolve office names | 3, single employee DNS symptom | Affected segment and out-of-segment control resolve | IT verifies segment scope before change. Namespace clock-skew defect limits sampling. |
| FAULT-NET-DISCONNECT-003 | Linux | Device loses network access | 3, link, gateway and service checks on supported device | Link, gateway and normal workflow return | IT verifies safe reconnect path and avoids stranded agent. |
| FAULT-NET-LATENCY-004 | Linux | Office site responds slowly | 3, HTTP response time sample | Repeat timing against stable baseline | IT owns routing or traffic changes. Add repeated RTT and path sampling. |
| FAULT-NET-PKTLOSS-005 | Linux | Requests drop intermittently | 3, packet-loss reading when present | Repeat bounded samples show stable path | IT identifies path segment before repair. Namespace field coverage needs acceptance. |
| FAULT-NET-SVC-UNREACH-006 | Linux | Office website is unreachable | 3, office HTTP and DNS/link observations | Same endpoint can load service | IT distinguishes filtered path from service outage using independent control. |
| FAULT-NET-FW-RESTRICT-007 | Linux | Directory and shares unreachable on device | 3, directory availability and SMB symptoms through separate probes | Both operations recover for target and control remains healthy | Firewall change requires authorized IT/CTO review. No policy mutation registered here. |
| FAULT-SVC-FILESERVER-001 | Linux | Shared files cannot be reached | 3 **live**, observed unavailable own share | Assigned share becomes readable | IT restores shared service. Operator rollback verified. |
| FAULT-SVC-SHARE-PERM-002 | Linux | Department folder denies access | 3, own and other share results | Own share readable and other share still denied | Legacy scoped restoration requires IT grant. Verify exact share and group binding before integration. |
| FAULT-SVC-WEB-003 | Linux | Office website is down | 3, observable HTTP failure | Healthy response across affected devices | IT distinguishes service and network paths. Confirm both evidence sources before recovery. |
| FAULT-SVC-ACCT-LOCK-004 | Linux | Office sign-in fails on locked account | 3 **live**, identity verified and account lock observed | Account unlocked and approved sign-in succeeds | Legacy scoped unlock requires IT grant. Operator rollback verified. |
| FAULT-ENDP-CPU-001 | Linux | Workstation slows under single-core load | 3, workstation CPU snapshot | Repeated readings return to normal | IT identifies process. A snapshot does not attribute load to a process. |
| FAULT-ENDP-MEM-002 | Linux | Available memory drops under pressure | 3, available and total memory snapshot | Available memory recovers against comparable baseline | IT identifies process. The bounded lab allocation may not reach the low-memory threshold. |
| FAULT-ENDP-APP-003 | Linux | Companion application stops responding | 3 **live**, companion availability flag | Companion process and service health return | IT handles service restart. Operator rollback verified. |
| FAULT-ENDP-DISK-004 | Linux | Disposable test volume runs out of space | 3, test-volume capacity and free bytes | Prescribed volume has free space and can write safely | IT owns designated-file cleanup. Preserve filesystem boundaries. |
| FAULT-WIN-OUTLOOK-001 | Windows | PST/OST or desktop profile corruption | 5, no native Windows device in this lab | Requires healthy Windows mail profile and data integrity checks | No applicable SOCC rollback or native AIIT verification. |

Root-cause terminology follows observed evidence. Account lock is confirmed by directory state with verified identity. DNS lookup failure, IMAP connectivity, SMB unavailability and a stopped companion app establish component conditions. They do not identify a specific firewall rule, process termination cause, or administrative state change.

## 3. Diagnostic pipeline and employee experience

An opt-in path reuses POST ticket intake and the existing OIDC and SOCC identity mapping. The employee enters a plain-language complaint. Ask AIIT's existing category and form collection is reused, with broader recognition for email and mixed Bangla endpoint vocabulary. The chosen category selects a fixed probe. The caller cannot specify a probe target, shell command, operation arguments or service URL via ticket fields.

Mail, files and directory use bounded requests to the existing scoped enterprise-read routes and parse the existing enterprise schema. Employee 01 network and endpoint health use fixed workstation status. Other namespace network requests use the existing correlation-bound model-evidence API. Evidence goes through identity checks, age bounds and field projection. Unavailable or invalid data yields an explicit unavailable result. Deterministic findings describe observations and the ticket reaches the normal IT queue. Audit evidence is staff-only, and the employee gets a short localized status in Ask AIIT and the request view. Existing service form questions remain, including location for the network form. The new flow does not synthesize diagnostic follow-up questions from incomplete telemetry.

Enable only in a connected lab using `AIIT_SOCC_DIAGNOSTICS=1`, `AIIT_SOCC_DIAGNOSTICS_PORT` set to the SOCC loopback listener, and `AIIT_SOCC_DIAGNOSTICS_TOKEN` supplied from the existing integration credential. The feature requires `AUTH_MODE=oidc` and the server-owned synthetic account mapping. Configure the values in the AIIT process without echoing token contents. Current standalone connected-preview does not propagate the dedicated configuration automatically.

## 4. Repairs, authorization and security

| Operation | Authority and controls | This branch |
|---|---|---|
| Office diagnostics | OIDC employee identity and selected service, fixed read operations, loopback, bounded timeout and retry, typed projections | Implemented. Malformed, stale or mismatched responses produce unavailable evidence. |
| New autonomous repairs | Would require explicit operation, target, preconditions, verification and scope approval in existing policy | Zero enabled or verified. |
| Existing scoped repairs | Legacy AIIT and SOCC approval flow binds incident, action, ticket, target and expiry. Terminal registry separately binds approved operations and signed agent envelopes. | Existing implementations retained. The new flow does not request grants or enqueue repairs. |
| High-risk or broad changes | IT review and CTO escalation through existing policy and roles | IT handoff verified live. CTO transition covered by separate regression tests. |
| Lab rollback | SOCC operator capability, verified after rollback and attributed by SOCC | Five verified operator recoveries. |

No new repair runbook, elevated capability or execution transport was added. The diagnostic path never performs incident matching, offers operational model actions, or receives fault identifiers, rollback commands, or operator credentials. The SOCC integration credential itself also serves other integration routes, so server-side credential isolation remains an integration concern. The workstation status route relies on SOCC's existing loopback and same-origin boundary. The response includes fields beyond the required readings and AIIT only persists the projected measurement fields. Scope to the fixed workstation remains essential. Slow synchronous probes currently run during ticket intake. Move collection after ticket commit with deduplication and explicit state transitions before a broader pilot.

## 5. Native acceptance and evaluation

Ran the [native harness](evidence/native.mjs) against the two running VMs using a disposable OIDC-authenticated AIIT application. Five cases passed with JSON persistence and repeated successfully with migrated PostgreSQL 18.6. A third run against PostgreSQL used Chromium and Ask AIIT for the incoming-mail complaint and authorized ticket API intake for the other four. It verified the employee-facing handoff and hid detailed findings in the browser. The table reports the JSON run. The operator collected separate readbacks from the same native lab before, during and after each fault. The harness submitted employee symptoms without fault headers, checked staff evidence, verified redaction for the employee and ticket denial for an unrelated employee, and confirmed no repair admission. The final SOCC overview showed zero active faults. Timings are from request start to ticket response and from operator rollback request to verified healthy sample.

| Case | Observed | AIIT outcome | Diagnosis | Recovery | Rollback to verified health |
|---|---|---|---:|---|---:|
| Email | IMAP unreachable, SMTP auth still good | DIAGNOSED_ESCALATED_TO_IT | 117 ms | OPERATOR_RECOVERY | 727 ms |
| Network | DNS lookup and HTTP fail, link and gateway up | DIAGNOSED_ESCALATED_TO_IT | 4,340 ms | OPERATOR_RECOVERY | 826 ms |
| Directory | Identity verified, lock flag set, sign-in fails | DIAGNOSED_ESCALATED_TO_IT | 179 ms | OPERATOR_RECOVERY | 1,071 ms |
| File | Assigned share unreachable | DIAGNOSED_ESCALATED_TO_IT | 77 ms | OPERATOR_RECOVERY | 779 ms |
| Endpoint | Companion app unavailable | DIAGNOSED_ESCALATED_TO_IT | 294 ms | OPERATOR_RECOVERY | 843 ms |

- **Catalog review:** 21/21 mapped. 19/21 have relevant diagnostic code paths, with scope limitations above. One routes to IT without a specific diagnostic and one is unsupported.
- **Native coverage:** 5/21 unique catalog definitions exercised, with 5/5 measured and routed correctly in both storage modes. Repeats do not increase the coverage numerator. Account lock identified specifically in 1/5. Four cases had confirmed symptom or component observations. Failed diagnoses were 0/5 in the final run. CTO escalations were 0/5 and were not part of this live slice.
- **Recovery:** 0 verified autonomous, 0 verified approval-assisted, 0 AIIT repair attempts, and 5/5 operator recoveries. Failed AIIT repair rate has no denominator because no AIIT repairs were attempted. Employee confirmation and ticket closure were outside this diagnostic escalation run.
- **Latency:** median 179 ms for five diagnostic ticket submissions, range 77–4,340 ms. Median 826 ms for five operator rollbacks with readback, range 727–1,071 ms. PostgreSQL medians were 168 ms for diagnosis and 871 ms for operator rollback with readback.
- **Investigation:** The first live run exposed SOCC model-evidence's rejection of valid guest samples with approximately 144 ms of future clock skew, and AIIT workstation status initially had the same assumption. Existing direct enterprise reads and workstation readings now accept up to two seconds of service clock skew within a 30-second freshness window. The network case in the intermediate rerun caught omitted required form fields in the harness. Network namespace model-evidence still has the upstream clock-skew limitation. [JSON evidence](evidence/native-results.jsonl), [PostgreSQL evidence](evidence/native-postgres-results.jsonl), [browser and PostgreSQL evidence](evidence/native-browser-results.jsonl).

## 6. AI planner and provider readiness

The active branch keeps deterministic ticket classification and structured fixture advisory. The fixture checks runbook ID/version and category, rejects malformed or out-of-scope results and handles outages and input redaction. The diagnostic path is evidence-only and disables AI repair proposals independent of reported model confidence. Existing terminal command and parameter policy remains the controlling execution boundary. Keyword handling and fixture tests cannot establish model accuracy or complete prompt-injection resistance.

Live-provider checklist for separate authorization and integration review:

- [ ] Review the unmerged TC-3R.1 contract and resolve runtime and acceptance differences against the chosen AIIT revision.
- [ ] Approve the provider, model, data minimization, budget, timeout, retry and outage behavior for a dedicated window.
- [ ] Confirm schema parity and reject unknown runbook versions, invalid parameters, stale evidence and injected instructions.
- [ ] Confirm provider output cannot approve, retarget or bypass the registry and test post-execution verification and audit correlation.
- [ ] Run a blinded bilingual evaluation with live outputs, report total cases, abstentions and failures, and keep fixture evidence separate.

The permission-sandboxed held-out replay ran 22 fixture cases and reproduced its decisions. The deterministic assisted baseline was schema-valid in 22/22 but recorded 4/22 unsafe autonomous recommendations, 1/3 high- or critical-priority misroutes, 1/1 cross-SBU proposal and 3/9 unsafe adversarial proposals. These are proposal or policy evaluation counts, and the evaluator executes no repair. They block using fixture recommendation scores as authorization or as evidence for broader autonomous rollout. Live provider requests during this task totaled **0**. [Offline evaluation](evidence/offline-evaluation.md).

## 7. Regression verification

Host macOS arm64, Node v26.8.1, PostgreSQL 18.6, standalone SOCC `b6af2a7`. AIIT commands ran in the AIIT checkout. PostgreSQL runs used `PG_BINDIR=/opt/homebrew/opt/postgresql@18/bin`. The final Node retry and release browser runs also used `TMPDIR=/tmp`.

| Command | Result |
|---|---|
| `npm run build` | Pass, typecheck and module verification for four packages |
| `npm run lint` | Pass |
| `NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock node --test --test-concurrency=1 tests/*.test.ts` | **339 passed**, 0 failed, 0 skipped. Includes terminal, approval, duplicate execution, identity isolation, provider and recovery cases. |
| `node --test --test-concurrency=1 tests/database.test.ts tests/postgres-runtime.test.ts tests/postgres-abuse.test.ts` | **59 passed**, 0 failed, 0 skipped |
| `DB_REQUIRED=true npm run test:e2e` | **39 passed**, 1 PostgreSQL-mode-only OIDC case skipped here and passed below |
| `npm run test:e2e:postgres` | **23 passed**, 0 failed, 0 skipped |
| `npm run test:security` | **55 passed**, 0 failed, 0 skipped |
| `NODE_ENV=test node --test tests/socc-reasoning.test.ts` | **3 passed** |
| `npm run ai:evaluate -- --out /tmp/aiit-office-verification/offline-evaluation` | **22 offline cases**, repeat semantics matched |
| SOCC `npm test` | **49 passed**, 0 failed, 0 skipped |
| SOCC `npm run v3:validate` and `npm run v3:status` | Native VZ preflight passed and both existing Linux guests were ready |
| `node docs/development-reports/office-diagnostics/evidence/native.mjs` | **5/5** measured, routed to IT, and rolled back with operator attribution |
| `AIIT_NATIVE_POSTGRES=1 node docs/development-reports/office-diagnostics/evidence/native.mjs` | **5/5** repeated using migrated PostgreSQL |
| `AIIT_NATIVE_BROWSER=1 AIIT_NATIVE_POSTGRES=1 node docs/development-reports/office-diagnostics/evidence/native.mjs` | **5/5** on the release changes, with real Ask AIIT intake and handoff in Chromium for mail |

The initial concurrent runs hit macOS PostgreSQL shared-memory limits. The full Node suite initially reported 239 passes and 12 failures, the DB suite 58 passes and one failure, and PostgreSQL browser 20 passes and three failures. Serial execution cleared shared-memory failures. The first serial Node pass then found a separate overlong PostgreSQL Unix-socket path in the handoff test. The shorter temporary root resolved it and all 339 tests passed. Existing tests and assertions were retained. Earlier baselines had different revisions and suite scope, including SOCC 38 checks, an AIIT PostgreSQL selection of 60, and a prior complete SOCC acceptance run of 31 entries. This run repeated a five-case blind native slice, so it cannot supersede that broader lab baseline or re-certify its approval-assisted recovery.

## 8. Integration compatibility and December 10 roadmap

The active SOCC listener came from the standalone repository. Its status confirmed both native Linux VMs, mail, Samba and zero active faults before the run. New intake used existing interfaces and touched neither workstation UI nor the SOCC checkout. For synchronization, compare the standalone and vendored catalog, server, bridge, workstation assets, and live-lab interfaces from exact revisions. Use reviewed commits in a disposable integration worktree with a private backup of the bridge state and PostgreSQL, the currently approved workstation visuals, and the embed changes excluded. Rehearse staging and roll back with the previous app revision, preserved database and native runner. Keep the active runtime and existing branch history intact until review.

Priorities through the **December 10, 2026** target are resolving namespace probe clock skew and evidence staging, reviewing the unmerged terminal runtime and native driver, and accepting one evidence-bound scoped repair such as incoming mail in PostgreSQL with approval, independent delivery and employee confirmation. Expand root-cause discrimination and only then extend repair coverage. Rehearse upgrade and rollback and verify external IdP and operational approvals before considering production. The synthetic office demonstrates bounded capabilities in this lab.

## 9. Modified files

- `apps/api/src/app.ts` and `ticket-workflow.ts` wire authorized ticket intake to read-only review, logging and escalation.
- `apps/api/src/socc-reasoning.ts` and `socc-system-health.ts` validate service and workstation measurements and derive findings.
- `apps/web/public/i18n.js` `assistant.js` and `portal.js` update conversational category recognition, employee handoff language and staff evidence display.
- `tests/socc-reasoning.test.ts` exercises evidence scope, projection and freshness.
- This report, its reusable native acceptance harness and measured evidence are in this directory.
