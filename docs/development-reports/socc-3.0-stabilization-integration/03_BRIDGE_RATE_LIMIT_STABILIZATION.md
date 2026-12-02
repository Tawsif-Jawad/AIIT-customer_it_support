# 03 — Bridge Rate-Limit Stabilization Audit & Verification Report

**Audited Commits:** `969a417` and `a198b36` (from `feature/socc-ui-simplification` `0c7fab9`, reconciled into `ad1d0cb`)  
**Verdict:** **PASS** (Rate limits preserved intact; bridge polling stays well within `API_RATE_LIMIT=250/60s`).

---

## 1. Audit of Claude's Bridge Throttling Fixes (`bridge/bridge.mjs`)

1. **Commit `969a417`:**
   - Enforces a **30-second throttle** on open request-link refreshes.
   - Applies a **6-hour cutoff** on stale open request-link polling.
   - Limits receipt relearning to **one relearn per receipt**, preventing tight retry loops.
2. **Commit `a198b36`:**
   - Adds a **2-minute throttle** on `ended` / `expired` live candidates, eliminating redundant status fetches after incidents close.
3. **Compatibility with `ffea85c` (`codex/socc-core-stabilization`):**
   - Merged cleanly with **zero conflicts** into `integration/socc3-stabilization-candidate` (`21dac9c` → `ad1d0cb`).

---

## 2. Security & Rate-Limit Integrity Verification

- **No Rate-Limit Weakening:** AIIT's `API_RATE_LIMIT=250/60s` middleware was **not** disabled, raised, or bypassed.
- **Newly Executed Verification on `ad1d0cb` + `fd004ec` (`evidence/candidate_concurrent_acceptance.json`):**
  - **Normal Concurrent Load:** `60` concurrent authenticated API reads + `3` concurrent `bridge.tick()` cycles → **`0` unexpected HTTP `429` responses**.
  - **Deliberate Over-Budget Burst:** `280` simultaneous requests to `/api/tickets` → **`115` HTTP `429` responses** enforced by AIIT (`rateLimitEnforcement.pass = true`).
  - **Unit Regression (`live-lab/stabilization.test.mjs`):** Confirmed bridge throttling bounds in `52/52 PASS`.
