# 04 & 05 — Unified Candidate Source Manifest & Concurrent Workload Acceptance

## Deliverable 4 — Unified Candidate Source Manifest

| Component | Unified Commit | Constituent Commits | Merge Result |
|---|---|---|---|
| **SOCC 3.0 Unified** | **`13e529f`** | `ad1d0cb` (Antigravity) + `33c096a` (Codex) + `f587829` (Claude) | **Zero conflicts**; `npm test` → **`54/54 PASS`** (`7,605 ms`) |
| **AIIT Unified** | **`5f005e1`** | `f66d94a` (Codex) + `e108846` (Claude) | **Zero conflicts** (`fd004ec` superseded by `f66d94a`'s newer signed workstation embed `2b2fc1b`) |

---

## Deliverable 5 — Full Concurrent Workload Acceptance (`13e529f` + `5f005e1`)

**Executed:** 2026-12-01T08:23:07Z on isolated disposable ports (`17762` / `13762`, disposable PostgreSQL 18 cluster).  
**Evidence:** [evidence/unified_candidate_acceptance.json](./evidence/unified_candidate_acceptance.json)

| Check / Metric | Measured Result | Verdict |
|---|---|---|
| Unified SOCC Startup (`13e529f`) | `292.6 ms` (`HTTP 200`) | **PASS** |
| Unified AIIT + PostgreSQL 18 Startup (`5f005e1`) | `2,351.2 ms` (`READY`, `storageMode: postgres`) | **PASS** |
| Concurrent Multi-User OIDC Sign-Ins (`employee1..3` + `cto`) | `4/4` valid `itsupport_session` cookies issued | **PASS** |
| 60-Request Concurrent Office Workload + 3 Bridge Ticks | **`60/60` `200 OK`** + `3/3` `bridge.tick()` | **PASS** |
| Unexpected HTTP `429` Under Normal Load | **`0`** | **PASS** |
| Concurrent Latency (`p50` / `p95` / `p99` / `max`) | `67.69 ms` / `108.12 ms` / `111.13 ms` / `111.13 ms` | **PASS** |
| Deliberate Over-Budget Burst (`280` reqs) | **`102` HTTP `429` responses** enforced | **PASS** |
| Harness Resource Usage (RSS / Heap Used) | `179.6 MiB` / `60.7 MiB` | **PASS** |
| SOCC 300-Fault Concurrent Stress (`npm test`) | `300` active faults created/reset/archived in `2,293 ms` (`54/54 PASS`) | **PASS** |
