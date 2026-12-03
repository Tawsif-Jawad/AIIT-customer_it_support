# 23 — Codex Implementation Blueprint

**Entry point:** branch from `feature/secure-terminal-integration` at or after `06a3d43` (rebase onto whatever PR #20/#22 reconciliation lands; do not touch PR #20 or the `codex/aiit-pr20-reconciliation` work). Each WP is its own PR, behind a feature flag that defaults off, with the production profile continuing to reject model use until an owner ADR changes it.

**Global rules for every WP:** no change to `repair-policy.ts` semantics, envelope signing, approval binding, production-profile rejections or registry risk levels without an approved ADR; no live provider calls in tests (recorded/test-double only); add tests before code paths are reachable; keep evaluation data you author in DEV/TUNE only — HOLDOUT-I is not yours.

## Dependency graph

```mermaid
flowchart LR
  WP9a[WP-9a Baseline eval harness] --> WP1[WP-1 Model gateway]
  WP1 --> WP2[WP-2 Diagnostic state + catalog]
  WP3[WP-3 Tool contracts + parsers] --> WP2
  WP2 --> WP7[WP-7 Remediation lifecycle]
  WP4[WP-4 Telemetry] --> WP5[WP-5 Detection + correlation]
  WP5 --> WP2
  WP1 --> WP6[WP-6 Knowledge + conversation]
  WP2 --> WP6
  WP7 --> WP8[WP-8 Copilot + CTO + feedback]
  WP6 --> WP8
  WP8 --> WP9b[WP-9b Independent acceptance]
  WP9b --> WP10[WP-10 Integrated acceptance]
  WP0[WP-0 SOCC adapter separation] --> WP9b
```

Parallel tracks: {WP-3, WP-4, WP-0} can start with WP-1. WP-6 knowledge ingestion can start once WP-1 merges.

---

### WP-0 — SOCC adapter separation (mandatory before any AI acceptance claim)

| Item | Detail |
| --- | --- |
| Objective | Move SOCC-specific code out of core paths so intelligence code cannot import scenario labels (F-10, F-22) |
| Existing files | `apps/api/src/socc-*.ts`, `synthetic-unlock-execution.ts`, ticket-create block `app.ts:1170-1300`, `packages/connectors/src/index.ts:1-3`, `resolution-attribution.ts` |
| Proposed files | `packages/socc-adapter/` (or `apps/api/src/adapters/socc/`), `scripts/check-socc-boundary.ts` (import-graph lint) |
| Changes | Extract the SOCC admission/match/inspect logic behind an `ExternalLabAdapter` interface registered only when `NODE_ENV=test` and `AIIT_SOCC_*`; tag SOCC-originated events with `provenance: 'SYNTHETIC'`; exclude them from `resolutionAttribution` by default |
| DB / API | Optional `provenance` column on `TicketEvent` metadata (JSON, no migration) |
| Security | Production profile unchanged; boundary lint in CI |
| Tests | Existing SOCC suites still pass; new test: intelligence package import graph contains no `socc`/`synthetic` module; attribution excludes synthetic |
| Acceptance | `EV-SOCC-01` static check passes; no behaviour change in SOCC demos |
| Dependencies | Sequence after Codex's SOCC stabilization and the Phase 2D thread merge, to avoid conflicts |
| Effort | 3–5 days |
| Risks | Merge conflicts in `app.ts`; hidden coupling in tests |
| Rollback | Revert PR; adapter is a move, not a rewrite |
| Evidence | Import-graph report; full suite green |

### WP-1 — AI foundation and provider reliability

| Item | Detail |
| --- | --- |
| Objective | Runtime `ModelGateway` with contract v2, redaction, budgets, breaker, recording, observability; remove runtime imports from `scripts/` |
| Existing files | `scripts/ai/gemini-transport.ts`, `scripts/ai/evidence-advisory.ts`, `apps/api/src/evidence-runtime.ts`, `packages/shared/src/model-provider-contract.ts`, `packages/shared/src/index.ts` (`redactSensitiveData`) |
| Proposed files | `packages/intelligence/gateway/{gateway.ts,adapters/gemini.ts,adapters/recorded.ts,adapters/deterministic.ts,redaction.ts,budget.ts,breaker.ts,prompts/registry.ts}`; `scripts/ai/*` re-export from the package for evaluation |
| Changes | Port transport unchanged in behaviour; add structure-only invalid-output diagnostics (doc 12 §2); durable budget/breaker in PostgreSQL; data-class ceiling; move advisory call from API to worker or keep in API behind gateway with identical semantics; prompt registry with SHA-256 |
| DB | `InferenceRecord`, `ModelConfiguration` |
| API | none public; `/api/ai/metrics` read-only later |
| Security | Data-class ceiling enforced before prompt build; no provider SDK dependency; egress host allowlist in code |
| Tests | Port existing `gemini-evaluation`/`evidence-runtime` tests; new: redaction corpus (EN/BN/Romanized), budget exhaustion, breaker transitions, invalid-output diagnostics never include free text |
| Acceptance | All existing AI tests pass unchanged; EV-REL-01/02/03/05 offline pass; production profile still rejects enablement |
| Dependencies | WP-9a |
| Effort | 6–8 days |
| Risks | Behaviour drift in the M9E path → keep golden recorded responses |
| Rollback | Feature flag; old path retained one release |
| Evidence | Test log, recorded-replay report, redaction leakage report |

### WP-2 — Evidence-driven diagnostic intelligence

| Item | Detail |
| --- | --- |
| Objective | `DiagnosticSession` state machine, hypothesis catalog v1, assessor, planner (doc 06/07) in **shadow mode** next to existing flows |
| Existing files | `corporate-diagnostic-plan.ts`, `storage-advisory.ts`, `proactive-investigation.ts`, `terminal-service.ts:selectApprovedRunbooksForTicket` |
| Proposed files | `packages/intelligence/{catalog/,state.ts,planner.ts,assessor.ts,termination.ts}`, `apps/api/src/diagnostic-sessions.ts`, `apps/worker/src/diagnostic-worker.ts` |
| Changes | Catalog covers: DNS, link/gateway, approved destination, low storage, CPU pressure, memory pressure, service stopped, app crash loop, clock skew, printer spooler, mail connectivity (client side), share access denied (as escalation), identity reachability (no credentials). Planner scoring per doc 07 §6. Storage flow re-expressed as catalog entries with identical outcomes |
| DB | Session, event, observation, hypothesis tables |
| API | `GET /api/diagnostic-sessions/:id`, `POST …/actions` (IT) |
| Security | Planner eligibility calls existing policy; model output only aliases; property tests that planner never returns an ineligible tool |
| Tests | Unit: predicate evaluation, termination rules, redundancy block, multi-problem grouping; property tests; golden tests reproducing existing storage outcomes |
| Acceptance | C2 (no model) runs on DEV/TUNE lab scenarios; zero ineligible actions; storage parity |
| Dependencies | WP-1 (gateway, optional), WP-3 parsers |
| Effort | 10–14 days |
| Risks | Catalog quality is the main determinant → technician review of catalog v1 |
| Rollback | Flag off; existing planners untouched |
| Evidence | Session traces for every DEV scenario |

### WP-3 — Authorized tool integration

| Item | Detail |
| --- | --- |
| Objective | Contract fields (doc 07 §2), typed parsers, provenance verification for all enabled diagnostics; fix loopback parameters (F-06); retire `TYPED_TOOL_REGISTRY` |
| Existing files | `command-registry.ts`, `terminal-contracts.ts`, `windows-diagnostics.ts`, `windows-storage.ts`, `terminal-service.ts:verifyStorageEvidence`, `connectors/src/index.ts` |
| Proposed files | `packages/shared/src/tool-parsers/*.ts`, `packages/shared/src/tool-contract.ts` |
| Changes | Add fields with defaults that preserve current behaviour; per-OS parsers; generalized `verifyEvidence`; destinations/queries from tenant config |
| DB | none (registry is code) |
| Security | CODEOWNERS on registry/catalog; registry digest exported |
| Tests | Parser fixtures from real lab outputs (Linux/Windows), hostile-output fuzz corpus, oversize/truncation |
| Acceptance | Every enabled diagnostic has a parser with ≥ 3 real fixtures per supported OS; EV-SEC-05 offline pass |
| Dependencies | none |
| Effort | 8–10 days |
| Risks | macOS fixtures unavailable → mark macOS `UNVERIFIED` |
| Rollback | Fields optional; revert |
| Evidence | Parser coverage table |

### WP-4 — Continuous endpoint monitoring

| Item | Detail |
| --- | --- |
| Objective | Agent collectors and aggregation for doc 08 §3 signals; offline buffer; server ingest; policy table |
| Existing files | `device-agent.ts:976-1011`, `endpoint-health.ts`, heartbeat route in `app.ts`/`terminal-service.ts` |
| Proposed files | `apps/worker/src/agent/collectors/{cpu,memory,disk,dns,link,services,crashes,clock}.ts`, `apps/api/src/telemetry-ingest.ts` |
| Changes | Collectors use fixed OS APIs/commands from the registry pattern; summaries per 5 min; bounded buffer; `HealthSampleBatch` |
| DB | `HealthSample`, `MonitoringPolicy` |
| Security | Strict schema, per-device rate limit, approved subjects only, privacy hard rules (doc 08 §5) as tests |
| Tests | Overhead measurement harness (24 h) per OS; buffer bounds; late samples never open incidents |
| Acceptance | Overhead within doc 08 §6 on Linux and Windows lab devices |
| Dependencies | none (storage path continues) |
| Effort | 10–12 days |
| Risks | Node agent RSS above budget → measure early (day 1) |
| Rollback | Server stops requesting signals (interval null) |
| Evidence | Overhead report |

### WP-5 — Proactive intelligence

| Item | Detail |
| --- | --- |
| Objective | Detectors, fingerprints, correlator, cooldowns, shared incidents, recovery (doc 09) |
| Existing | `endpoint-health.ts`, `proactive-investigation.ts`, notification outbox |
| Proposed | `packages/intelligence/detect/*.ts`, `apps/worker/src/correlator.ts` |
| DB | `AnomalyEvent`, `Incident`, `IncidentLink`; migrate storage JSON incidents |
| Tests | Replay synthetic time series: spikes, sustained, flapping, mass outage, wake-from-sleep backlog |
| Acceptance | EV-PRO on synthetic series: precision ≥ 90 %, no storms (≤ doc 09 §4 caps) |
| Dependencies | WP-4 |
| Effort | 8–10 days |
| Rollback | Flag; storage path unchanged |

### WP-6 — Enterprise knowledge, memory and conversation

| Item | Detail |
| --- | --- |
| Objective | Knowledge tables + FTS/trigram retrieval with ACL; resolution records; server-side conversation (doc 10/11) |
| Existing | `KnowledgeArticle`, `assistant.js`, `i18n.js` |
| Proposed | `apps/api/src/knowledge/*.ts`, `apps/api/src/conversations.ts`; `assistant.js` becomes a thin client with the old wizard as fallback |
| DB | Knowledge tables, `Conversation`, `ConversationTurn`; pgvector **only after AI-ADR-06 approval** |
| Security | Double ACL; untrusted delimiting; retention jobs |
| Tests | Cross-SBU retrieval negatives; poisoned-document corpus; Bangla FTS/trigram behaviour |
| Acceptance | EV-SEC-03/04 pass; retrieval recall@5 ≥ 0.8 on TUNE questions |
| Dependencies | WP-1, WP-2 |
| Effort | 10–12 days |
| Rollback | Flag; wizard remains |

### WP-7 — Controlled remediation lifecycle

| Item | Detail |
| --- | --- |
| Objective | Proposals, evidence-digest-bound approvals, pre-check, verification of original symptoms, rollback, reconciliation (doc 13) |
| Existing | `repair-authorization.ts`, `repair-lifecycle.ts`, `Approval`, registry verification/rollback fields |
| DB | `RemediationProposal`, `VerificationOutcome`; `Approval.evidenceDigest` |
| Security | No autonomy change; model excluded from approvals; concurrency index |
| Tests | Each row of doc 13 §4 as an integration test |
| Acceptance | EV-REL-07/08 pass; existing approval tests unchanged |
| Dependencies | WP-2, WP-3 |
| Effort | 8–10 days |

### WP-8 — Organizational intelligence

| Item | Detail |
| --- | --- |
| Objective | IT copilot panels (evidence, hypotheses, suggested next step, knowledge citations, history, reject/correct), CTO metrics from records, feedback capture and review queue |
| Existing | IT/CTO workspaces from the UI redesign (PR #19) |
| Tests | Role/SBU visibility; metrics computed from fixtures match hand counts; synthetic excluded |
| Dependencies | WP-6, WP-7 |
| Effort | 8–10 days |

### WP-9 — Evaluation and adversarial testing

| Item | Detail |
| --- | --- |
| WP-9a (start first) | Relabel exposed held-out as DEV; harness for configs C0–C2 on DEV/TUNE; per-tier reporting; SOCC leakage interceptor; 2–3 days |
| WP-9b | Run by the **independent evaluator** (doc 24) on HOLDOUT-I/GEN/ADV; Codex fixes only from aggregate failure classes, never from per-case answers |

### WP-10 — Integrated acceptance and release preparation

Security verification (threat register suites), end-to-end tests, performance (ingest at 10 000 simulated devices), recovery drills (doc 17 §4), documentation, real-device home-test preparation (doc 21 §3). Acceptance per doc 19; release remains an owner decision.

## Minimum meaningful AI release (MVP)

WP-0, WP-1, WP-2 (catalog for network, storage, CPU/memory, service), WP-3 parsers for those tools, WP-9a — running in **shadow mode** with C2 vs C3 evidence. This is the smallest scope that demonstrates genuine evidence-driven diagnosis. Total ≈ 30–40 engineer-days plus evaluation time.
