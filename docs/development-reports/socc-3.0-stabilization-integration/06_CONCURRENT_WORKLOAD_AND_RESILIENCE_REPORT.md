# 06 — Concurrent Workload & Resilience Test Report

**Executed:** 2026-12-01T07:51:33Z  
**Candidate Tested:** SOCC `ad1d0cb` (`127.0.0.1:17761`) + AIIT `fd004ec` (`127.0.0.1:13761`, disposable PostgreSQL 18 cluster) + Reconciled Bridge (`ad1d0cb`)  
**Evidence File:** [evidence/candidate_concurrent_acceptance.json](./evidence/candidate_concurrent_acceptance.json)

---

## 1. Newly Executed Isolated Connected-System Metrics

| Metric | Measured Result | Status |
|---|---|---|
| Isolated SOCC Startup (`17761`) | `304.2 ms` (`HTTP 200`, `simulationOnly: true`) | **PASS** |
| Isolated AIIT + PostgreSQL 18 Startup (`13761`) | `2,137.8 ms` (`/api/health` `200`, `/api/ready` `200`, `storageMode: postgres`) | **PASS** |
| Reconciled Bridge Initial Sync (`bridge.tick()`) | Connected cleanly to both SOCC and AIIT | **PASS** |
| OIDC Role Auth (Employee & CTO) | `employee1@example.test` & `cto@example.test` authenticated (`200 OK`) | **PASS** |
| Concurrent Authenticated Reads + Bridge Ticks | `60/60` reads + `3/3` concurrent `bridge.tick()` cycles succeeded | **PASS** |
| Unexpected HTTP `429` Under Normal Load | **`0`** | **PASS** |
| Concurrent Latency (`p50` / `p95` / `p99` / `max`) | `48.60 ms` / `126.26 ms` / `145.39 ms` / `145.39 ms` | **PASS** |
| Deliberate Over-Budget Burst (`280` reqs) | **`115` HTTP `429` responses** enforced (`rateLimitEnforcement: true`) | **PASS** |
| Duplicate Tickets / Notifications | `0` duplicates observed | **PASS** |
| Harness Process Memory (RSS / Heap Used) | `186.5 MiB` / `61.8 MiB` | **PASS** |
| SOCC Internal 300-Fault Concurrent Stress (`npm test`) | `52/52 PASS` (`300` faults in `2,014 ms`) | **PASS** |

## 2. Harness Caveats Observed (Non-Product)

- In the standalone Node benchmark script, `POST /api/tickets` and `POST /api/faults` returned validation/CSRF `403` because the harness did not fetch the per-session CSRF token / IT analyst seeded email (`it.analyst@example.test`). Full end-to-end ticket creation, IT resolution, notification delivery, and fault injection remain verified by the `52/52` SOCC test suite, `24/24` AIIT integration suite, and the live controlled-restart verification (`REQ-2026-1014`).
- **macOS `SHMMNI` Operational Note:** Running many concurrent disposable PostgreSQL 18 clusters on macOS can exhaust System V shared memory segments (`shmget: No space left on device`) if prior test clusters are not stopped cleanly with `office.close()`. All test harnesses should always invoke `office.close()` in `finally`.
