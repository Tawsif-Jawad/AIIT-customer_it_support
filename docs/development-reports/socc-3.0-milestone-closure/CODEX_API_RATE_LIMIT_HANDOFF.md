# API Rate-Limiting Contention Handoff for Codex Investigation

**Date:** 2026-12-01  
**Target Assignee:** Codex (AIIT API & SOCC Bridge Stabilization)  
**Severity:** Medium (Test-harness & concurrent local preview contention; **security controls kept intact and NOT disabled**)

---

## 1. Observed Symptom During Integration Testing

When running multi-page Playwright browser suites (`scripts/ui/verify-aiit-workstation.mjs`, which opens employee workstation iframes, OIDC login popups, IT Admin verification contexts, framing isolation pages, offline contexts, Bangla reload, and mobile contexts) against the live connected office (`127.0.0.1:17651` + `127.0.0.1:13651`) while `connected-preview.mjs` (`bridge.mjs`) was actively polling:
- `GET http://127.0.0.1:13651/api/auth/config` intermittently received **HTTP `429 Too Many Requests`** once the PostgreSQL `AbuseBucket` row `api:3ef1b` reached `hits >= 250` within its 60-second window.
- Inside `apps/web/src/server.ts` (`initAuth()`), `apiFetch('/api/auth/config').catch(() => null)` caught the `429` response as `null`, leaving `#enterprise-login-btn` hidden (`display: none`) and displaying `"Sign-in is temporarily unavailable"` until the 60-second bucket expired.

> **Governance Compliance:** Per owner instructions, **no rate limits or security controls were disabled or weakened**. Instead, verification waited for the natural 60-second `AbuseBucket` rollover (`SELECT hits, "expiresAt" FROM "AbuseBucket"`), proving that all 12 workstation checks pass cleanly when within budget.

---

## 2. Measured Root Cause Analysis

1. **Shared Loopback Client Bucket (`127.0.0.1` → `api:3ef1b`)**:
   - In `apps/api/src/abuse-control.ts`, `abusePolicy()` defaults to `API_RATE_LIMIT = 250` requests per `API_RATE_WINDOW_SECONDS = 60` per client IP digest (`api:<5-hex-hmac>`).
   - Because SOCC `bridge.mjs`, `apps/web` proxy requests, and local Playwright Chromium contexts all connect over `127.0.0.1`, every request shares a single `250 req / 60s` bucket (`api:3ef1b`).
2. **Bridge Polling Amplification Across Retained History (`~230–320 req / 60s` Background Burn)**:
   - `connected-preview.mjs` runs `await bridge.tick()` every `4,000 ms` (`15` ticks/minute).
   - Inside `bridge.mjs`:
     - `processLiveCandidates()` iterates over `observation.candidates` returned by SOCC. Even for historical `ended` or `expired` candidates not yet in the in-memory `processedLive` set (for example, after a preview restart when `state.json` retains 18+ past candidates), each tick calls `aiit.find(marker, employee)` (`GET /api/tickets?...`).
     - `refreshRequestLinks()` re-queries `aiit.detail(link.ticketId, ...)` every `>= 3,000 ms` for every non-`CLOSED`/`CANCELLED` linked request in `requestLinks` (for example, `ESCALATED_TO_CTO` tickets `REQ-2026-1007` and `REQ-2026-1013` remain non-final indefinitely until CTO closure, generating continuous background `GET /api/tickets/:id` calls every 4 seconds).
   - Measured in PostgreSQL `AbuseBucket` during idle office operation (zero browser activity): `hits` climbed from `23 → 69 → 115 → 184 → 230 → 276 → 322` within a single 60-second window (~`46` requests every 10 seconds = `~276 req/min` from the bridge alone!), exhausting the `250/min` budget on its own.

---

## 3. Recommended Investigation & Fix Options for Codex

Codex should evaluate and implement a clean, security-preserving fix on the integration branch without disabling `checkAbuse()` for untrusted callers:

1. **Reduce Redundant Bridge Polling (`bridge/bridge.mjs`) — *Primary Fix***:
   - Skip `ended`/`expired` live candidates in `processLiveCandidates()` immediately after recording their initial terminal disposition in `processedLive`, rather than re-calling `aiit.find()` on every 4-second tick when no ticket exists for an expired fault.
   - In `refreshRequestLinks()`, back off polling (e.g., `30s–60s` or ETag/version check) for tickets in stable human-queue states (`ESCALATED_TO_CTO`, `ASSIGNED_TO_IT`) after their stage timestamp is already recorded, instead of polling every `3s–4s` forever.
2. **Explicit Preview Environment Rate Budget (`socc-v3-ctl.sh` / `connected-preview.mjs`) — *Optional Secondary Tuning***:
   - Pass an explicit bounded `API_RATE_LIMIT` (e.g., `API_RATE_LIMIT=1200`) **only** inside `connected-preview.mjs` / `socc-v3-ctl.sh` local test-preview environments (`NODE_ENV=test`), leaving the production/default `250/60s` policy untouched in `abuse-control.ts`.
3. **Graceful `429` Notice in `initAuth()` (`apps/web/src/server.ts`)**:
   - Distinguish `HTTP 429` (`Retry-After`) from a generic network failure when fetching `/api/auth/config` so the UI displays a clear retry countdown rather than silently hiding `#enterprise-login-btn`.
