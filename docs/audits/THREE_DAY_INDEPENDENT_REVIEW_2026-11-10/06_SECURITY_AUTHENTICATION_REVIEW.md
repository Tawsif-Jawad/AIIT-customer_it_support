# 06 — Security, Authentication (Keycloak/OIDC), Session & RBAC Review

**Audit Date:** November 10, 2026  
**Audited Code Revision:** `codex/day4-enterprise-auth-security` (`5d42b59`)  

---

## 1. Authentication & Session Architecture Evaluation

### 1.1 Dual-Mode Authentication Separation (`dev_oidc` vs. `oidc`)
The application enforces a strict, fail-closed separation between development sign-in (`apps/api/src/auth.ts`) and enterprise OIDC sign-in (`apps/api/src/enterprise-auth.ts`):

- **Development Mode (`AUTH_MODE=dev_oidc`):**
  - Permitted **only** when `NODE_ENV` is `development` or `test` **and** `AUTH_MODE=dev_oidc` (`apps/api/src/auth.ts:19-30`).
  - In `NODE_ENV=production` or `AUTH_MODE=oidc`, `GET /api/auth/dev-users` and `POST /api/auth/login` immediately return `403 DEV_AUTH_DISABLED`, and bearer/cookie HMAC tokens are rejected (`tests/security.test.ts`, `tests/oidc-security.test.ts`).
  - Session digests (`SHA-256`) are persisted in `authSessions` (`AuthSession` table), checked on every request against `expiresAt`, and deleted on `POST /api/auth/logout`.
- **Enterprise OIDC Mode (`AUTH_MODE=oidc`, implemented on Day 4):**
  - Uses `openid-client@6.8.9` (`EnterpriseAuthAdapter`, `apps/api/src/enterprise-auth.ts:136-317`).
  - Requires HTTPS origins (`OIDC_ISSUER_URL` and `APP_PUBLIC_URL`) unless `NODE_ENV` is `development` or `test`, `OIDC_ALLOW_INSECURE_LOOPBACK=true`, and both URLs are loopback (`127.0.0.1`/`localhost`/`[::1]`).
  - **Discovery & JWKS Hardening:** `discover()` (`L160-209`) enforces a custom fetch guard that blocks redirects (`redirect: "error"`), rejects cross-origin metadata endpoints (`OIDC_ENDPOINT_ORIGIN_DENIED`), and requires `response_types_supported: ["code"]`, `id_token_signing_alg_values_supported: ["RS256"]`, and `code_challenge_methods_supported: ["S256"]`.
  - **Authorization Code + PKCE + State + Nonce:** `begin()` (`L210-237`) generates 32-byte random `flow` cookie token, `state`, `nonce`, and PKCE `S256` challenge, storing only `sessionDigest(flow)` in memory (`this.pending`) and setting `itsupport_oidc` cookie (`HttpOnly; SameSite=Lax; Path=/api/auth/oidc/callback; Max-Age=300`).
  - **Callback & Identity Binding:** `finish()` (`L238-315`) consumes the pending flow entry once (preventing replay), validates `state`, PKCE verifier, and RS256 ID token claims (`iss`, `aud`, `nonce`, `exp`, `nbf`, `iat` within 300s clock skew), and maps `(issuer, sub)` to an existing active non-`SYSTEM_SERVICE` application user in `JsonAuthenticationRepository.completeOidcLogin` (`L35-100`).
  - **Zero Trust of IdP Role/Email Claims for Authorization:** Neither email auto-provisioning nor IdP role claims are trusted; role (`RoleName`) and SBU (`sbuId`) are loaded exclusively from the application user record on every request (`L91-99`, `app.ts:300-335`).
  - **Opaque Session Cookie & Fixation Protection:** Upon callback success, a new 32-byte opaque session token (`itsupport_session`, `HttpOnly; SameSite=Strict; Path=/`) is issued, its SHA-256 digest is stored in `AuthSession` with `authMode: "oidc"`, `oidcIssuer`, and `oidcSubject`, and any `previousDigest` from an existing cookie is atomically deleted to prevent session fixation (`tests/oidc-security.test.ts:290-345`).

### 1.2 Controlled Test Issuer vs. Live Keycloak Status
- **What Was Tested:** All 21 native OIDC security tests (`tests/oidc-security.test.ts`) and 3 Chromium OIDC E2E tests (`tests/e2e/oidc.spec.ts`) execute against an in-process loopback OIDC test server speaking real HTTP Discovery, JWKS (2048-bit RSA `RS256`), Authorization, and Token endpoints.
- **What Was NOT Tested:** No live Keycloak container (`quay.io/keycloak/keycloak:26.0` on port `8080`) was started or tested (`docker` CLI is not installed on this workstation and port `8080` has no listener).

---

## 2. RBAC & Multi-SBU Isolation Audit

We audited all 720 `(RoleName, currentStatus, targetStatus, isOwner)` combinations in `packages/shared/src/index.ts:240-310` and every route handler in `apps/api/src/app.ts`:

| Role | Ticket Read/Write Scope | Asset Scope | Approvals Scope | Escalation Scope | Audit & AD Lookup |
|---|---|---|---|---|---|
| `CUSTOMER` | Own tickets in own SBU (`requesterId === user.id && sbuId === user.sbuId`). Can only confirm (`CLOSED`) or reopen (`REOPENED`) from `RESOLVED_PENDING_CONFIRMATION`. | Own assigned assets in own SBU (`assignedUserId === user.id && sbuId === user.sbuId`). | Denied (`403`). Analytics summary hides unrelated approvals (`F06`). | Denied (`403`). Cannot close `ESCALATED_TO_CTO` (`F05`). | Denied (`403`). |
| `EMPLOYEE` | Own tickets in own SBU (`requesterId === user.id && sbuId === user.sbuId`). Can only confirm (`CLOSED`) or reopen (`REOPENED`) from `RESOLVED_PENDING_CONFIRMATION`. | Own assigned assets in own SBU (`assignedUserId === user.id && sbuId === user.sbuId`). | Denied (`403`). | Denied (`403`). Cannot close `ESCALATED_TO_CTO` (`F05`). | Denied (`403`). |
| `IT_ADMIN` | All tickets across SBUs (per approved SRS global IT grant). Cannot resolve or close `ESCALATED_TO_CTO`. | Read/acknowledge all assets. | View all; decide `IT_ADMIN` approvals only (blocked from `CTO` approvals). | Can escalate to `ESCALATED_TO_CTO` with $\ge 5$-char reason. | AD lookup allowed; Audit logs denied (`403`). |
| `CTO` | All tickets across SBUs. Exclusive authority to transition `ESCALATED_TO_CTO` $\rightarrow$ `IN_PROGRESS` or `RESOLVED_PENDING_CONFIRMATION`. | Read/acknowledge all assets. | View all; decide both `IT_ADMIN` and `CTO` approvals. | Can escalate and resolve `ESCALATED_TO_CTO`. | Full access to `/api/audit-logs` and `/api/ad/users`. |
| `SYSTEM_SERVICE` | Blocked from interactive login (`403`) and blocked from all HTTP ticket/asset/approval routes (`403`). | Blocked (`403`). | Blocked (`403`). | Blocked (`403`). | Blocked (`403`). |

---

## 3. Confirmed Security & Authentication Vulnerabilities / Defects

1. **`DEF-004` (MEDIUM / P2) — `User.oidcSubject` Global `@unique` Constraint Breaks Multi-Issuer Identity Mapping in PostgreSQL:**
   - **File & Line:** [`apps/api/prisma/schema.prisma:92`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/prisma/schema.prisma#L92) (`oidcSubject String? @unique`).
   - **Impact:** While `store.ts:153-154` validates composite `(oidcIssuer, oidcSubject)` uniqueness, the PostgreSQL schema enforces a global unique constraint on `oidcSubject` alone (`User_oidcSubject_key`). Confirmed by `probe-results.json`: inserting two users with different `oidcIssuer` values and the same `oidcSubject` fails with `P2002`.
2. **`DEF-008` (MEDIUM / P2) — Unauthenticated `GET /api/auth/oidc/login` Pending Flow Map Exhaustion (Login DoS):**
   - **File & Line:** [`apps/api/src/enterprise-auth.ts:210-226`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/enterprise-auth.ts#L210-L226).
   - **Impact:** `this.pending` is an in-memory `Map` capped at `1024` entries with a 300-second (5-minute) expiration. Confirmed by `probe-results.json`: 1,024 unauthenticated calls to `begin()` fill the map, causing call #1,025 (and all legitimate user logins for up to 5 minutes) to fail with `OIDC_LOGIN_CAPACITY` (`HTTP 503 OIDC_UNAVAILABLE`).
3. **`DEF-007` (MEDIUM / P2) — Proxy-Collapsed IP Rate Limiting & Unbounded Memory Growth:**
   - **File & Line:** [`apps/api/src/app.ts:81-96, 284`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/app.ts#L81-L96).
   - **Impact:** Rate limiting uses `req.socket.remoteAddress`, which is always `127.0.0.1` for all requests arriving through the `apps/web` reverse proxy, allowing a single noisy client to rate-limit the entire office (`429`). Furthermore, expired keys in `rateLimitMap` are never deleted.
4. **`DEF-012` (LOW / P3) — Legacy `infra/keycloak/upstra-enterprise-realm.json` Enables Direct Access Grants & Missing PKCE Requirement:**
   - **File & Line:** [`infra/keycloak/upstra-enterprise-realm.json:20-30`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/infra/keycloak/upstra-enterprise-realm.json#L20-L30).
   - **Impact:** While Day 4 added a hardened `infra/keycloak/aiit-local-realm.json` (`directAccessGrantsEnabled: false`, `pkce.code.challenge.method: "S256"`), `infra/docker-compose.yml:45` still imports `upstra-enterprise-realm.json`, which has `directAccessGrantsEnabled: true`, `publicClient: false` without a configured secret, and no `S256` PKCE enforcement attribute.
5. **`DEF-010` (LOW / P3) — Missing `Content-Security-Policy` (CSP) and `Strict-Transport-Security` (HSTS) Headers:**
   - **File & Line:** [`apps/web/src/server.ts:13-35`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/web/src/server.ts#L13-L35) and [`apps/api/src/app.ts:132-153`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/app.ts#L132-L153).
   - **Impact:** Responses include `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `Referrer-Policy: strict-origin-when-cross-origin`, but lack CSP and (when HTTPS is enabled) HSTS.
