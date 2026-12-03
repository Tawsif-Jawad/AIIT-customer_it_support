# 17 — Reliability and Operational Resilience

Principle: **the AI subsystem is optional at runtime.** Ticketing, approvals, deterministic triage, diagnostics and notifications continue if every model call fails.

## 1. Failure handling

| Failure | Detection | Response |
| --- | --- | --- |
| Provider outage / 5xx | Transport codes `PROVIDER_ERROR`, `UNAVAILABLE`, `NETWORK_ERROR` | Deterministic fallback; breaker opens after 3 failures in 60 s per provider+model; half-open probe after 120 s with one synthetic D0 request |
| Invalid model response | `INVALID_OUTPUT`, `LOCAL_SCHEMA_INVALID` | Fallback; record structure-only diagnostic (doc 12 §2); counts toward breaker only if > 20 % of last 50 |
| Rate limit (429) | `QUOTA` + `Retry-After` | Open breaker until `Retry-After`; never tight-loop |
| Excess latency | Deadline per task (interpret 4 s, advise 6 s, explain 4 s) | Abort and fallback; the employee is never blocked waiting for a model |
| Context exhaustion | Token budget pre-check (inputs are bounded by construction) | Truncate lowest-priority context (knowledge first), never evidence |
| Database failure | Existing fail-closed behaviour | No action dispatch without durable state |
| Worker interruption | Lease expiry on `DiagnosticSession` / jobs | Resume from last durable transition; in-flight model calls simply re-run (they are side-effect free) |
| Endpoint disconnection | Heartbeat gap | Session waits with timer; escalate after deadline |
| Queue backlog | Outbox age metric | Shed proactive investigations first; employee-initiated sessions keep priority |
| Duplicate messages | Idempotency keys (existing pattern `corporate-check:${ticket}:${tool}:${bucket}`) | Return existing result |
| Concurrent diagnostics | Unique partial index per device + tool + freshness bucket | Join existing |
| Partial remediation | Doc 13 §4 | Verify / rollback / escalate |
| Notification failure | Outbox retry (existing) | Bounded retries; IT digest of undelivered |
| Retrieval failure | Timeout 1 s | Continue without knowledge; mark explanation as not knowledge-backed |

## 2. Retry policy

- Model calls are side-effect free and may be retried **once** with jitter only for `TIMEOUT`/`NETWORK_ERROR`/`503`, within the task deadline and budget.
- Read-only diagnostics: retry once if the job never reached the agent; otherwise reuse the result.
- Repairs: **never** automatically retried. Status after interruption is determined by reconciliation (agent journal + verification tool) into `COMPLETED`, `FAILED`, or `UNCERTAIN → human`.

## 3. Durable state transitions

`DiagnosticSession.status` changes are single-row compare-and-set updates with a `version` column (optimistic concurrency, as the ticket workflow already uses `expectedUpdatedAt`). Every transition writes an event row. A startup reconciler (generalizing `reconcileOfflineInvestigations`) moves sessions whose lease expired in `COLLECTING`/`REMEDIATING` to `NEEDS_REVIEW` or resumes them if the referenced job finished.

## 4. Recovery procedures

1. Provider breaker stuck open → IT sees "AI assistance paused" banner; deterministic path continues; no action needed for correctness.
2. Budget exhausted → same as above until the next budget window.
3. Corrupt catalog or registry digest mismatch → API refuses to start (fail closed), as the production profile already does for unsafe configuration.
4. Mass agent disconnection → single site-level incident (doc 09), no per-device storms.
