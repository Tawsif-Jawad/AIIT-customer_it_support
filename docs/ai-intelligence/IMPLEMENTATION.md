# Advanced intelligence engineering record

## Package 0 — source and dependencies

The base for this work is PR 20 at 06a3d43b713da6a065e30f1614b903ca3127ce32. The independent architecture branch is claude/project-thread-u8btzx at d2ff327065415b1dfe1a27ebb10160fc7962b25c. Its parent matches the remote pull ref. The local release tag m10-rc.3 resolves to 39d1727c2d318d51d60f64467597aeec2951f6c8. PR 22's sign-in fix at 359f6fd2b29943fcfb68fbeacacfe26500a19687 is a separate change. PR 19 and the dependency override are already in the base.

The local reconciliation branch 5377c496446f8e6fc7dfd863d05a4af11c951279 documents the existing manual pair, AIIT 1c0777b2f937dbfd7b78b6653e83ea83547eb5ab and SOCC 13e529fe0825f7be84fe4248a54cfe9a5b6f5ff7. Use its home acceptance procedure only with explicit authorization. This branch is a separate engineering candidate. The network hold applies to every package.

| Capability | Existing integration | Baseline evidence and dependency |
| --- | --- | --- |
| Provider and diagnostics | evidence-runtime, gemini-transport, evidence-advisory, storage-advisory | PARTIAL. 24/24 local tests across evidence-runtime, storage-advisory and gemini-evaluation with Node 26.8.1. Historical Phase 2 ran two synthetic live requests. No current live authorization. |
| Evidence planning and tools | corporate-diagnostic-plan, command-registry, terminal-service | PARTIAL. Registry filtering and signed results exist. No reviewed durable cross-domain hypothesis catalog. |
| Monitoring and proactive incidents | device storage health, proactive investigation | PARTIAL. Storage monitoring exists. Broader signals and notice need owner approval. |
| Repair and verification | repair-policy, signed envelopes, verified storage recheck | PARTIAL. Per-runbook approval and endpoint checkpoint remain necessary. |
| Knowledge, conversation and role insights | existing knowledge articles, employee ticket context, IT and CTO portals | PARTIAL. No independent evidence of permission-aware enterprise retrieval or verified memory quality. |
| Reliability and data | PostgreSQL, worker, notifications, audit events | PARTIAL. Cross-process inference budget and restart recovery require design and tests. |
| Independent acceptance | Claude audit documents 18, 19 and 24 | BLOCKED pending evaluator-controlled cases. Historical Antigravity checkout f0fd3a1. No independent results for this candidate. |

Claude's 00–29 audit set is available on its dedicated branch. Its decision register marks proposals explicitly. Deterministic production mode, independent execution policy, existing signing, SBU isolation and default-disabled provider use remain binding. SOCC separation overlaps active work. Monitoring expansion, cloud data classes, production model use, vector extensions and new autonomy require their listed approvals. Review-only changes can proceed in isolation. No schema migration or change to deployed configurations is part of this baseline.

The earlier Gemini compatibility run retained HTTP status, usage and LOCAL_SCHEMA_INVALID. It did not retain the rejected model text. The comparative run's category code conflates an enum error and a cross-field mismatch. An exact cause cannot be reconstructed. The later two successful synthetic requests have a separate record in docs/development-reports/9e-phase2/LIVE_GEMINI_ACCEPTANCE_EVIDENCE.md. Google documents structured schema support and recommends application validation of semantic correctness. [Gemini structured outputs](https://ai.google.dev/gemini-api/docs/structured-output)

The synthetic-enterprise image gates were last documented red. No current clean image-scan attestation is available in this workstream. Release verdict is NO-GO.

## Package 1 — advisory runtime

The Gemini transport and storage advisory contract now live under packages/intelligence/gateway. Evaluation scripts retain their previous imports. Runtime dispatch checks the SBU allowlist, binds cached results to the SBU, incident, device, observations and current candidate, keeps the process request limit and accepts cancellation. Missing serving-model identity fails closed. Invalid advisory output yields up to eight field/code pairs with allowlisted field names and no rejected values. The existing approval grants zero automatic retries. Durable distributed budgeting, general task routing and current live compatibility remain open. The provider and storage regression run passed 30/30 mocked and local tests, and TypeScript passed. No database changes.

## Packages 2–6 and 8–9 — scoped diagnostic review

Staff ticket evidence responses optionally include diagnosticShadow under AIIT_DIAGNOSTIC_SHADOW=1 in test or development. The projection rebuilds from existing ticket and job records, recognizes overlapping English and Bangla symptom families, selects registry-filtered read-only diagnostics, waits on active jobs and stops at eight relevant jobs. It cannot enqueue a job. An unclear description produces CLARIFY. This is a deterministic shadow baseline for independent evaluation. Full semantic multilingual reasoning, multi-turn memory, a reviewed cause catalog and measured diagnostic accuracy remain open.

The ordinary storage advisory now recomputes findings from fresh sealed evidence before reporting low capacity. Cached incident labels alone cannot justify a finding. Only the reviewed bounded cleanup alias is eligible, and a policy-restricted candidate is withheld from provider suggestions. No change to endpoint execution or approval semantics. The local diagnostic, proactive and repair regression group passed 39/39.

## Package 7 — knowledge scope and provenance

Approved legacy articles retain organization-wide visibility. An optional KnowledgeArticle.sbuId restricts a row to a single business unit. The migration adds an indexed foreign key with restricted deletion. Authenticated portal queries and PostgreSQL ticket creation filter before returning articles. The deterministic ticket evaluator filters before ranking and emits at most two citations. Ticket audits retain the source ID and content-version digest. No article body enters a provider request. This adds a lexical retrieval baseline. Document ingestion, version history, semantic retrieval, employee-role ACLs beyond SBU, and model-versus-retrieval evaluation remain open.

Migration rollout is additive. Before introducing any scoped content, upgrade all readers. To revert to an older reader, keep it offline until scoped rows are archived with authorization or all readers retain the visibility predicate. An older binary treats every approved row as global. Do not remove the column with scoped rows present. Tested only on disposable PostgreSQL 18.6. Database migrations, source import, restore, JSON/PostgreSQL HTTP parity, foreign-unit exclusion, worker recovery and scoped retrieval passed 59/59. First run needed LC_ALL=C for macOS PostgreSQL startup. A subsequent parity test exposed timestamps differing between independently seeded stores. Audit source versions now use a deterministic content digest.

## Packages 5–6 and 12 — CPU and memory evaluation design

Owner scope is CPU and memory design for isolated evaluation. scripts/ai/monitoring/resource-pressure.ts consumes one synthetic device trace per invocation. Inputs are elapsed milliseconds and two percentages. No endpoint collector, scheduler, identifier, socket, alert sender or live agent is involved. A gap over 90 seconds resets consecutive observation windows. High pressure (at least 90% for two minutes) opens one episode per resource. At most 75% for one minute closes it. These are development thresholds. A gap neither opens nor resolves an incident. Exact duplicate samples deduplicate, conflicting samples at the same timestamp invalidate the trace. Buffered traces may arrive out of order.

Run from repository root:

```sh
node --permission --allow-fs-read='*' scripts/ai/monitoring/evaluate.ts < fixtures/ai/resource-pressure-dev.json
node --test tests/resource-pressure.test.ts
```

The CLI evaluates independent JSON using the same contract. A scored unit is an exact (trace, timestamp, resource, transition) tuple. Precision is correct / emitted, recall is correct / expected; zero denominators yield null. Four developer-authored traces yielded three matching transitions, zero extra and zero missed. Three separate regression tests passed, including duplicate replay, unordered delivery, invalid samples and interrupted observations. These small constructed cases support contract behavior only. Production thresholds, independent precision, false positives per device-hour, buffering on actual agents, notification latency, employee notice and device overhead remain unverified.

## Package 10 — requester feedback

The staff report now counts distinct in-scope tickets with an explicit requester confirmation or reopening from pending confirmation. A ticket can appear in both counts over its lifetime. Other actors, job success, model prose and duplicate events cannot add a confirmation. English and Bangla report labels describe these counts. There is no automatic policy or prompt update. Feedback about hypothesis corrections and promotion through independent evaluation remain open.

## Package 11 — provider observability

The authorized staff report exposes counters for the caller's enabled business unit and the current API process. It counts actual advisory attempts, validated recommendations, fallback outcomes, local schema rejections, metered responses, tokens and cumulative transport milliseconds. Replaying the same scoped advisory does not spend another attempt. Payloads, credentials and provider prose are absent. Process restarts reset counts. These counts cannot establish organization-wide spend, a durable quota, pricing, cost per incident or a latency percentile.

## Integrated local qualification — 6 December 2026

Runtime source tested at 5deaff609ea1879fb1a91f482bf70ced2b184241. Build, lint and diff checks passed. The selected 21 Node suites passed 174/174, with zero skips, on Node 26.8.1 and disposable loopback PostgreSQL 18.6. Suites covered migrations and restore, PostgreSQL HTTP parity, OIDC sessions, TLS production profile, worker recovery, dependency matcher regression, endpoint policy enforcement, mocked Gemini, offline evaluation and the isolated CPU/memory detector. Portal Playwright passed 14/14 on loopback Chromium, including the Ask AIIT credential-draft regression. In-flight Ask AIIT responses also check the active conversation before writing state. Full native endpoint, whole-suite CI, current dependency audit and image scan of this branch remain unverified.

| Dimension | Verdict and evidence |
| --- | --- |
| Architecture | PARTIAL. Claude's audit is available and reconciled. SOCC separation and owner-level deployment decisions remain open. |
| AI implementation and diagnostic intelligence | PARTIAL. Bounded shadow and storage evidence contract tested. General hypothesis engine, semantic multilingual reasoning, durable memory and independent accuracy remain open. |
| Live provider | NOT TESTED on this candidate. Historical synthetic success belongs to a prior source revision. |
| Monitoring and proactive detection | PARTIAL. Existing storage regression and CPU/memory fixture evaluation passed. Agent telemetry and proactive CPU/memory integration remain outside the approved fixture scope. |
| Enterprise knowledge | PARTIAL. SBU-aware lexical retrieval passed. Enterprise RAG and independent retrieval evaluation remain open. |
| Controlled remediation | PARTIAL. Existing approval and verification regression passed locally. Native execution and rollback acceptance require separately authorized environments. |
| Security | FAIL for release. PR 20 image-scan and samba-bookworm-candidate jobs failed in run 47051953284. This candidate has no clean image-scan attestation. |
| Independent evaluation | BLOCKED pending independent held-out execution. See [validation handover](INDEPENDENT_VALIDATION.md). |
| Real device and corporate operations | BLOCKED by network hold. See [home acceptance](../development-reports/milestone-10/HOME_NETWORK_ACCEPTANCE.md). |
| Production deployment | NO-GO. Container gates, independent evaluation and operational acceptance remain open. |
