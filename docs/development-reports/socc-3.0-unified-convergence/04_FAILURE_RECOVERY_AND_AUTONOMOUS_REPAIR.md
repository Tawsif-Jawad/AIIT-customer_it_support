# 06 & 07 — Failure & Recovery Acceptance + Native Autonomous Repair Acceptance

## Deliverable 6 — Failure & Recovery Acceptance Report

### 1. Live Disposable Runtime Evidence (`13e529f` + `5f005e1`)
- **SOCC Process Interruption & Controlled Restart (`evidence/unified_candidate_acceptance.json`):**
  - Sent `SIGTERM` to disposable SOCC (`17762`).
  - Bridge immediately detected disconnection (`disconnectDetected: true`) without reporting false success.
  - Restarted disposable SOCC (`17762`) → bridge reconnected cleanly and completed `bridge.tick()` in **`814.6 ms`**.
- **PostgreSQL & State Persistence:** Disposable PostgreSQL 18 cluster started cleanly (`2,351.2 ms`) and shut down cleanly via `office.close()` with zero orphaned processes.

### 2. Automated Unit/Contract Failure-Recovery Evidence (`54/54 PASS` on `13e529f`)
- Lost reply reconciliation with matching guest witness & independent readback exactly once: **PASS** (`6.27 ms`).
- Runner loss durability & clean reboot insufficiency to prove repair: **PASS** (`0.98 ms`).
- Runner unavailable before dispatch treated as timeout with no accepted repair: **PASS** (`0.93 ms`).
- Operator restoration cannot validate an acknowledged-but-unverified repair: **PASS** (`0.57 ms`).
- Duplicate fault injection & ambiguous creation stopped without retry: **PASS** (`33.47 ms`).
- Stale/expired approval & wrong-account fencing: **PASS** (`2,026.30 ms`).

---

## Deliverable 7 — Native Autonomous Repair Acceptance Report (Milestone 9B)

Independently verified against Claude's live M9B lab artifacts in `/Users/tawsifjawad/Documents/Work/m9b-endpoint-lab/` and commits `e108846` / `f587829`:

| Journey / Boundary | Status | Verified Evidence |
|---|---|---|
| **Boot Identity & mTLS Enrollment** | **PASS (Live M9B Lab)** | `boot-cd3b3dd683d39eead86b50bb1c22dcd1/{attestation,binding}.json`, `gateway-probes-from-guest.jsonl`, `rejections-api-gateway.json` |
| **Pre-Window / Scope Refusal** | **PASS (Live M9B Lab)** | `cache-run1/run-0-refused-before-window.json` & `observe-4b-after-refusal.json` |
| **Successful Autonomous Cache Repair (`INC-2026-1241`)** | **PASS (Live M9B Lab)** | `cache-run1/{authorization-approved,run-autonomous-repair,observe-5-post-repair,employee-confirmation,postgres-records}.json` |
| **Unsuccessful Autonomous Repair & IT Escalation** | **PARTIAL (Unit/Integration PASS; Live Run Pending)** | Verified in `e108846` (`tests/terminal-native-endpoint.test.ts`); live `cache-run2` currently contains dry-run + proposed authorization |
