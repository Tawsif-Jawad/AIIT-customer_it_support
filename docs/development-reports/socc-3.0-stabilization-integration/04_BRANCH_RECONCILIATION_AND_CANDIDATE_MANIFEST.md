# 04 & 05 — Branch Reconciliation Matrix & Candidate Integration Build Manifest

**Date:** 2026-12-01  
**Policy:** Isolated candidate reconciliation only. **No merges into `development`, no pushes, no history rewrites, no branch deletions, and no modifications to Codex/Claude active worktrees.**

---

## 1. Branch Reconciliation Matrix

| Source Branch | Repository | HEAD SHA | Included in Candidate? | Merge Result | Notes |
|---|---|---|---|---|---|
| `codex/socc-core-stabilization` | `synthetic-office-control-center` | `ffea85c` | **Yes (Base)** | Clean base | Core SOCC 3.0 stability & live-lab foundation |
| `feature/socc-ui-simplification` | `socc-ui-branch` | `0c7fab9` | **Yes (Merged)** | **Zero conflicts** (`21dac9c`) | Brings in `969a417`, `a198b36` (bridge rate-limit fixes), `1d364b3`, `0c7fab9` (UI simplification) |
| Priority A Stabilization Patch | Isolated candidate | `ad1d0cb` | **Yes (Committed)** | Clean commit | `live-lab/guest.py` HTTP `409` per-endpoint isolation + `live-lab/stabilization.test.mjs` |
| `feature/workstation-aiit-embed` | `AIIT-workstation-embed` | `fd004ec` | **Yes (Paired AIIT)** | Clean checkout | Includes reload-to-clean-sign-in fix; tested connected to `ad1d0cb` |
| `codex/aiit-native-enrollment-readiness` | `Cutomer_IT_Support_System` | `d5161d8` | **Reference / Docs** | Untouched | Active Codex development branch; not merged |

---

## 2. Candidate Integration Build Manifest

- **Candidate Worktree Path:** `/tmp/socc3-integration-candidate/socc`
- **Candidate Branch:** `integration/socc3-stabilization-candidate`
- **Candidate HEAD:** **`ad1d0cb`**
- **Parent Merge Commit:** `21dac9c` (`Merge branch 'feature/socc-ui-simplification' into integration/socc3-stabilization-candidate`)
- **Diff Summary (`ffea85c..ad1d0cb`):**
  1. `bridge/bridge.mjs` — Bridge request-link & ended-candidate throttling (`969a417`, `a198b36`).
  2. SOCC UI simplification assets from `feature/socc-ui-simplification` (`0c7fab9`).
  3. `live-lab/guest.py` — Per-endpoint `probe()` exception isolation with stage-specific reporting (`dns`, `http`, `application`, `link`, `gateway`) and top-level `failureStage` / `failureType`.
  4. `live-lab/stabilization.test.mjs` — Automated regression tests for HTTP `409` isolation and bridge throttling.
- **Verification on `ad1d0cb`:**
  - `npm --prefix /tmp/socc3-integration-candidate/socc test`: **`52/52 PASS`** (`5,861 ms`).
  - Isolated connected-system startup & concurrent benchmark (`ad1d0cb` + `fd004ec` on disposable ports `17761` / `13761`): startup, PostgreSQL readiness, bridge sync, concurrent reads (`0` unexpected `429`s), and over-budget `429` enforcement verified.
