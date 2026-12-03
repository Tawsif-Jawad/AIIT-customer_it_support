# 22 — Database and API Blueprint

All contracts here are **PROPOSED** and not implemented. Migrations follow the repository's additive pattern (ADR-008): new tables and nullable columns first, backfill, then constraints. Every table carries `sbuId` and is queried through the server-side principal.

## 1. Reuse first

| Need | Reuse | New |
| --- | --- | --- |
| Tool execution records | `TerminalExecutionJob` (+ envelope, attempts, verification) | — |
| Approvals | `Approval`, `AutomationExecutionAuthorization` | `evidenceDigest` column |
| Audit | `AuditLog` | DB role hardening |
| Model call log | `AIActionLog` (legacy) | `InferenceRecord` replaces it for new paths; `AIActionLog` kept read-only for history |
| Proactive incident | `ManagedDevice.capabilities.storageHealth.incident` (JSON) | `Incident` table; storage JSON migrated |
| Knowledge | `KnowledgeArticle` | `KnowledgeSource/Document/Version/Chunk`; articles migrated as `DOCUMENT` v1 |
| Automation state machine | `AutomationRun`/`StepAttempt`/`PolicyDecision` | `DiagnosticSession` follows the same patterns (lease, version, events) |

## 2. New entities

```mermaid
erDiagram
  Ticket ||--o{ DiagnosticSession : has
  Incident ||--o{ DiagnosticSession : has
  ManagedDevice ||--o{ DiagnosticSession : about
  DiagnosticSession ||--o{ SessionEvent : logs
  DiagnosticSession ||--o{ Observation : collects
  DiagnosticSession ||--o{ HypothesisRecord : weighs
  DiagnosticSession ||--o{ RemediationProposal : proposes
  TerminalExecutionJob ||--o{ Observation : produces
  HealthSample ||--o{ Observation : produces
  RemediationProposal ||--o| Approval : requires
  RemediationProposal ||--o{ VerificationOutcome : verified_by
  DiagnosticSession ||--o{ InferenceRecord : uses
  ManagedDevice ||--o{ HealthSample : reports
  MonitoringPolicy ||--o{ AnomalyEvent : evaluates
  AnomalyEvent }o--|| Incident : groups_into
  Incident ||--o{ IncidentLink : parent_of
  KnowledgeSource ||--o{ KnowledgeDocument : owns
  KnowledgeDocument ||--o{ KnowledgeVersion : versions
  KnowledgeVersion ||--o{ KnowledgeChunk : chunks
  DiagnosticSession ||--o{ RetrievalRecord : cites
  DiagnosticSession ||--o| ResolutionRecord : yields
  DiagnosticSession ||--o{ FeedbackRecord : receives
  EvaluationRun ||--o{ EvaluationResult : contains
  ModelConfiguration ||--o{ InferenceRecord : governs
```

| Table | Key fields | Constraints / indexes | Retention |
| --- | --- | --- | --- |
| `DiagnosticSession` | id, sbuId, ticketId?, incidentId?, deviceId?, requesterId?, status, catalogVersion, registryDigest, policyVersion, budgets JSON, leaseOwner, leaseExpiresAt, version, terminationReason, createdAt, closedAt | CHECK(ticketId or incidentId); index (sbuId,status,updatedAt); index (deviceId,status) | ticket + 180 d |
| `SessionEvent` | id, sessionId, seq, kind, reasonCode, actor, inferenceId?, payload JSON (codes/IDs only) | UNIQUE(sessionId,seq) | with session |
| `Observation` | id, sessionId?, deviceId, sbuId, jobId?, sampleId?, predicate, valueJson, provenance, parserVersion, observedAt | FK job/sample; index (deviceId,predicate,observedAt DESC) | with session / telemetry |
| `HypothesisRecord` | id, sessionId, causeCode, status, supportingIds[], contradictingIds[], missing[], origin, updatedAt | UNIQUE(sessionId,causeCode) | with session |
| `RemediationProposal` | id, sessionId, deviceId, commandId, commandVersion, evidenceDigest, policyDecision, approvalId?, jobId?, state, createdAt | **Partial UNIQUE(deviceId, remediationClass) WHERE state IN active states** | 2 y |
| `VerificationOutcome` | id, proposalId, preObservationIds[], postObservationIds[], employeeConfirmation, result `VERIFIED/FAILED/UNVERIFIED`, at | — | 2 y |
| `HealthSample` | id, deviceId, sbuId, windowStart, windowEnd, signal, stats JSON, receivedAt, agentSeq | UNIQUE(deviceId,signal,windowStart); BRIN on windowStart | 30 d; daily aggregate 13 mo |
| `MonitoringPolicy` | id, sbuId, version, signal, thresholds JSON, enabled, approvedBy, effectiveFrom | UNIQUE(sbuId,signal,version) | permanent |
| `AnomalyEvent` | id, deviceId, sbuId, signal, detectorVersion, fingerprint, windowStart, severity, incidentId? | index (sbuId,fingerprint,windowStart) | 180 d |
| `Incident` | id, sbuId, scope `DEVICE/SHARED`, fingerprint, state, openedAt, recoveredAt, severity, notifyState JSON | Partial UNIQUE(sbuId,fingerprint,deviceId) WHERE state='OPEN' | 2 y |
| `IncidentLink` | parentId, childId | PK(parent,child) | with incident |
| `KnowledgeSource` / `KnowledgeDocument` / `KnowledgeVersion` / `KnowledgeChunk` | owner, trustTier, sbuScope[], classification, status, contentSha256, effectiveFrom/To, reviewBy, approvedBy; chunk: text, tsv, embedding?, embeddingModel? | GIN(tsv), GIN trigram, HNSW(embedding) partial on APPROVED | until retired + 90 d |
| `RetrievalRecord` | sessionId, chunkIds[], query digest, at | — | with session |
| `ResolutionRecord` | sessionId, sbuId, os, causeCode, predicates[], remediation, verified, reviewedBy | index (sbuId,causeCode) | 2 y |
| `FeedbackRecord` | sessionId, authorId, kind (`CAUSE_CORRECTION`, `FALSE_POSITIVE`, `MISSED`, `UNNECESSARY_STEP`, `BAD_EXPLANATION`), payload codes, reviewState | — | 2 y |
| `InferenceRecord` | doc 20 §1 | index (sbuId,createdAt); (provider,model,createdAt) | 180 d |
| `ModelConfiguration` | sbuId, task, adapter, model, promptVersion, dataClassCeiling, budgetMicroUsd, enabled, approvedBy, version | UNIQUE(sbuId,task,version) | permanent |
| `EvaluationRun` / `EvaluationResult` | dataset digest, config digests, tier, metrics JSON, report hash | — | permanent |

**Concurrency/idempotency:** session transitions use `version` compare-and-set; jobs keep `idempotencyKey`; telemetry uses `(deviceId, signal, windowStart)` uniqueness; proposals use the partial unique index.

**Migration order:** (1) `InferenceRecord`, `ModelConfiguration` (WP-1); (2) session, event, observation, hypothesis (WP-2/3); (3) health sample, monitoring policy, anomaly, incident (WP-4/5) with storage-incident backfill; (4) knowledge tables (WP-6); (5) proposal, verification (WP-7); (6) feedback, resolution, evaluation (WP-8/9). **Rollback:** each migration is additive; disabling the feature flag stops writes; down-migrations drop only new tables after export.

## 3. API contracts (*PROPOSED*)

| Method | Path | Role | Purpose |
| --- | --- | --- | --- |
| POST | `/api/conversations` | EMPLOYEE | Start; body `{text, deviceHint?:'MY_DEVICE'}` → `{conversationId, reply, nextExpected}` |
| POST | `/api/conversations/:id/turns` | owner | Add turn |
| GET | `/api/diagnostic-sessions/:id` | requester (summary) / IT (full) | State view, role-filtered |
| POST | `/api/diagnostic-sessions/:id/actions` | IT | `{kind:'RUN_SUGGESTED'|'ASK'|'ESCALATE'|'REJECT_HYPOTHESIS', ref}`; all policy-checked |
| POST | `/api/remediation-proposals/:id/approve` | IT_ADMIN/CTO | Existing approval semantics + `evidenceDigest` echo |
| POST | `/api/diagnostic-sessions/:id/feedback` | IT, requester | Feedback record |
| GET | `/api/incidents?scope=…` | IT (SBU) | Proactive incidents |
| GET/POST | `/api/knowledge/...` | IT_ADMIN (write), by ACL (read) | Knowledge lifecycle |
| GET | `/api/ai/metrics` | CTO/IT_ADMIN | Aggregates only |
| POST | `/api/terminal/agent/heartbeat` (existing) | device | Extended `healthSamples[]` (max 64 per call) |

Representative schema:

```ts
const HealthSampleBatch = z.strictObject({
  agentSeq: z.number().int().nonnegative(),
  samples: z.array(z.strictObject({
    signal: z.enum(['CPU', 'MEMORY', 'DISK', 'DNS', 'LINK', 'SERVICE', 'APP_CRASH', 'CLOCK']),
    windowStart: z.number().int(), windowEnd: z.number().int(),
    stats: z.record(z.enum(['avg','p95','max','min','count','freePercent','ok','fail']), z.number().finite()),
    subject: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/).optional(), // approved service/app/target alias only
  })).max(64),
  droppedSamples: z.number().int().nonnegative(),
});

const AdviseNextStepOutput = z.strictObject({            // model output, contract v2
  hypotheses: z.array(z.strictObject({ cause: CauseCode, support: z.array(ObsAlias).max(6), against: z.array(ObsAlias).max(6) })).max(5),
  next: z.enum(['T1','T2','T3','T4','T5','ASK_Q1','ASK_Q2','ESCALATE','STOP']),
  outOfCatalog: z.boolean(),
});
```

**Events** (outbox): `diagnostic.session.transitioned`, `incident.opened|updated|recovered`, `remediation.proposed|approved|verified|failed`, `inference.budget.threshold`. Payloads carry IDs and codes only.

## 4. Authorization rules

Every new route reuses `currentUser.sbuId` scoping and role checks as existing ticket routes do. Employees never see other employees' sessions, devices, incidents or knowledge outside their scope. The model receives none of the IDs above except opaque aliases.

## 5. CTO intelligence (measured from records only)

Recurring cause codes (from `ResolutionRecord`), device-health trends (aggregates of `HealthSample`), shared incidents, proactive detection precision (from `FeedbackRecord` false-positive labels), **verified** AI-assisted resolution rate (`VerificationOutcome = VERIFIED` and `origin` includes model advice) vs deterministic-only, autonomous repair rate (Level 4 only, currently 0), escalation rate, MTTR, recurrence, inference cost, knowledge hit rate, reliability. **Records with SOCC/synthetic provenance are excluded by default** (fixes F-11). No forecasts or savings are displayed unless labelled as estimates with their method.
