# 08 — Continuous Endpoint Health Monitoring

*PROPOSED.* Monitors **enrolled, authorized** devices only. It is not network discovery and never probes anything except tenant-approved targets.

## 1. Existing foundation

The agent already attaches `healthSample {at, freePercent}` to its heartbeat when the server returns `healthSampleIntervalMs` (`device-agent.ts:982-1011`). The server validates freshness and ordering, applies 2-sample hysteresis, opens/recovers a storage incident, notifies the employee and audits (`endpoint-health.ts`). This pattern is sound; the design generalizes it.

## 2. Hierarchy

```mermaid
flowchart LR
  C[Agent: local collectors\nfixed APIs, no shell] --> A[Agent: local aggregation\nmin/avg/max/p95 per window]
  A --> B[Bounded offline buffer\n≤ 5 MB, ≤ 24 h, drop-oldest]
  B -->|signed heartbeat batch| I[Server ingest\nschema + rate limit]
  I --> S[(HealthSample summaries)]
  S --> D[Detectors\nthreshold → hysteresis → baseline]
  D --> E[AnomalyEvent]
  E --> X[Correlator\ndedupe, group, suppress]
  X --> N[Incident open/update/recover]
  N --> O[Orchestrator: optional read-only investigation]
  N --> M[Notification policy]
  O -. only for meaningful incidents .-> L[Model gateway]
```

No raw telemetry ever goes to a model. A model is consulted only from an investigation session, with normalized evidence aliases.

## 3. Signals and intervals

| Signal | Local sampling | Sent | Detector (initial) | Rationale |
| --- | --- | --- | --- | --- |
| Heartbeat / agent alive | — | 60 s | Silent > 3 intervals → `AGENT_SILENT`; > 30 min → `DEVICE_UNREACHABLE` | Distinguish agent failure from device off (check last shutdown reason when it returns) |
| CPU utilization | 15 s | 5-min summary (avg, p95, max) | p95 ≥ 90 % for 3 consecutive windows (15 min) | Avoid alerting on spikes |
| Memory pressure | 15 s | 5-min summary | available < 10 % (or commit > 90 % on Windows) for 3 windows | |
| Disk capacity | 5 min | 5 min | Existing: ≤ 5 % free twice; recover ≥ 10 % twice | Keep defaults (`AIIT_ENDPOINT_HEALTH_*`) |
| Disk health | 24 h | daily | Any OS-reported predictive failure | Where readable without elevation |
| Network availability | event-driven + 5 min | on change + 5 min | Link down > 2 min while user session active | |
| DNS resolution | 5 min to approved names | 5 min | 2 consecutive failures while gateway OK | |
| Critical services | event-driven where available, else 5 min | on change | Approved service stopped > 2 min | Tenant-approved list only |
| Application crashes | event-driven (Event Log / journald / unified log) | on event, counts only | ≥ 3 crashes of one approved app in 1 h | Process name + code only, no dumps |
| Authentication failure signals | event-driven | counts only | Repeated machine-level auth errors (e.g. clock skew, trust failure) | Never usernames' passwords or tokens |
| Uptime | on heartbeat | 60 s | Uptime > N days policy (informational) | |
| Recurrence | server-side | — | Same fingerprint ≥ 3 times in 7 days | Feeds "recurring" class (doc 09) |

All thresholds are per-SBU configurable within bounded ranges (as the existing env readers already do), stored as versioned `MonitoringPolicy` rows rather than environment variables in production.

## 4. Static thresholds vs statistical baselines

Start with thresholds plus hysteresis (explainable, no data needed). After ≥ 14 days of per-device history, add a **robust baseline** per signal (rolling median and MAD; flag when value > median + k·MAD for the sustained window). Use it only to **suppress** threshold alerts that are normal for that device (e.g. a build workstation) and to **raise** "unusual for this device" informational events. Promote baseline-driven alerting to notifications only after evaluation shows a lower false-positive rate than thresholds at equal recall on labelled data (EV-PRO-02). This is a measurable claim, not an assumption.

## 5. Privacy boundaries (hard rules)

Collect only numeric resource metrics, service states, approved app crash counts, and approved connectivity results. **Never** collect passwords, keystrokes, screenshots, clipboard, browser history, file names or contents in user folders, message content, window titles, or process command lines. Process lists, if ever used for diagnosis, are read on demand by an explicit diagnostic with names only and are not part of continuous telemetry. Employees are told what is monitored (doc 16).

## 6. Resource budgets and measurement

| Budget | Target | Measurement |
| --- | --- | --- |
| Agent CPU | ≤ 1 % of one core averaged over 1 h; no sample > 5 % for > 2 s | OS process accounting over 24 h on each OS |
| Agent memory | ≤ 60 MB RSS steady state | 24 h RSS series |
| Disk | Buffer ≤ 5 MB; state file unchanged | File sizes after 24 h offline |
| Network | ≤ 2 KB per heartbeat; ≤ 3 MB per device per day | Proxy byte counts |
| Server ingest | ≤ 5 ms p95 per sample at 10 000 devices / 60 s | Load test with synthetic samples |

The Node.js agent's baseline RSS must be measured first; if it alone exceeds the budget, the budget is revised with the owner rather than ignored.

## 7. Recovery after interruption

Agent buffers summaries offline (bounded, drop-oldest, counters for dropped samples). On reconnect it sends the backlog in time order; the server accepts late samples for history but **does not open incidents from samples older than 30 minutes** (existing freshness rule generalized), avoiding storms after a laptop wakes. Detector state is persisted per device so server restarts do not reset hysteresis.
