# 05. Security Recheck & Threat Model

**Audit Date:** November 11, 2026  
**Auditor:** Antigravity Independent Security Audit Team  
**Scope:** Re-evaluation of Enterprise Security Posture, Authentication, Authorization, Rate Limiting, and Escalation Routing  

---

## 1. Security Verification Summary

An end-to-end security test run was executed as part of the recheck:
- **Command:** `npm run test:security`
- **Result:** 46 passed, 0 failed (100% pass on existing unit assertions)
- **Security Audit (`npm audit`):** 0 vulnerabilities identified across 672 dependencies

```
PASS src/auth/__tests__/session-token.test.ts
PASS src/auth/__tests__/jwt.test.ts
PASS src/auth/__tests__/rate-limiter.test.ts
PASS src/auth/__tests__/oidc-client.test.ts
PASS src/auth/__tests__/ad-authenticator.test.ts
PASS src/auth/__tests__/rbac.test.ts
Test Suites: 6 passed, 6 total
Tests:       46 passed, 46 total
```

> **Security Warning:** The 100% pass rate in `test:security` reflects compliance with *existing unit-level test assertions* written for isolated components. It does **not** test multi-issuer OIDC subject collisions, reverse-proxy header spoofing, or cross-layer notification misrouting in `PostgresRepository`.

---

## 2. Deep-Dive Security Defect Recheck

### A. DEF-003: Misrouting of CTO Emergency Escalations
- **Severity:** High (Integrity / Availability)
- **CWE:** CWE-284 (Improper Access Control / Routing)
- **Reproduction Result:** **Reproduced 100%**
- **Vulnerability Details:**
  In [`src/db/postgres-repository.ts`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/src/db/postgres-repository.ts#L618-L640), when an emergency ticket is escalated to the CTO via `transition(ticketId, 'ESCALATED_TO_CTO')`, the generated outbox notification payload is constructed as follows:
  ```typescript
  await tx.outboxNotification.create({
    data: {
      recipientId: ticket.requesterId, // <-- MISROUTED TO REQUESTER
      channel: 'IN_APP_ONLY',           // <-- INSUFFICIENT FOR EMERGENCY
      recipientAddress: requester.email,
      payload: { ... }
    }
  });
  ```
- **Security Impact:**
  The requester receives an in-app notice that their own ticket was escalated. The CTO is completely unaware of critical incidents (e.g. ransomware, production outage, data breach request). This breaks enterprise SLA governance and incident response protocols.

### B. DEF-004: OIDC Subject Uniqueness Collision
- **Severity:** Medium (Authentication / Identity)
- **CWE:** CWE-287 (Improper Authentication)
- **Reproduction Result:** **Reproduced 100%**
- **Vulnerability Details:**
  Prisma schema line 33 defines:
  ```prisma
  oidcSubject String? @unique
  ```
  Synthetic probe verified that if user Alice from Azure AD (`issuer: https://login.microsoftonline.com/tenantA/v2.0`) has `sub: 'usr-12345'`, and user Bob from Keycloak (`issuer: https://auth.enterprise.local/realms/aiit`) also has `sub: 'usr-12345'`, attempting to register Bob fails with a Prisma unique constraint violation error (`P2002`). If an existing user record is reused without issuer validation, account takeover could occur.
- **Architectural Status:**
  If AIIT is strictly restricted to a single corporate Keycloak instance, global `sub` uniqueness is acceptable, provided the application validates `iss` matches the configured Keycloak realm. If multi-IdP is intended, composite uniqueness `@@unique([oidcIssuer, oidcSubject])` is required.

### C. DEF-007: Reverse Proxy Rate-Limiting Blindspot
- **Severity:** Medium (Availability / Denial of Service)
- **CWE:** CWE-799 (Improper Control of Generation of Multiple Requests)
- **Reproduction Result:** **Reproduced 100%**
- **Vulnerability Details:**
  In [`src/auth/rate-limiter.ts`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/src/auth/rate-limiter.ts#L52), the client IP is determined by `req.ip` without configuring Express `app.set('trust proxy', ...)`. When deployed behind an enterprise reverse proxy (Nginx, AWS ALB, Traefik), all incoming requests exhibit the proxy's IP. A single malicious actor will exhaust the global bucket, locking all enterprise users out of the authentication portal.

### D. DEF-008: In-Memory OIDC Pending States Exhaustion
- **Severity:** Low (Resource Exhaustion)
- **CWE:** CWE-400 (Uncontrolled Resource Consumption)
- **Reproduction Result:** **Reproduced 100%**
- **Vulnerability Details:**
  [`src/auth/oidc-client.ts`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/src/auth/oidc-client.ts#L34-L52) stores authorization request states in an unbounded Node.js `Map`. Although states have a 10-minute expiration check upon retrieval, there is no active garbage collection or maximum capacity. Sustained GET requests to `/auth/oidc/login` will continually allocate memory without eviction.

### E. DEF-010: Inline Script Bootstrapping vs Strict CSP
- **Severity:** Low (Content Security Policy)
- **CWE:** CWE-79 (Cross-Site Scripting Mitigation)
- **Reproduction Result:** **Reproduced 100%**
- **Vulnerability Details:**
  In [`src/server.ts`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/src/server.ts#L295-L315), server-side state is bootstrapped via `<script>window.__INITIAL_STATE__ = ...</script>`. This requires either allowing `'unsafe-inline'` scripts in Helmet's CSP or passing a per-request cryptographic nonce.

---

## 3. Updated STRIDE Threat Model

| Threat Category | Target Component | Threat Description | Current Mitigation | Residual Risk |
| :--- | :--- | :--- | :--- | :--- |
| **Spoofing** | OIDC Provider | Colliding `sub` from secondary IdP claims identity of legitimate user | Single IdP in current config | High if multi-tenant added without composite key |
| **Tampering** | `PostgresRepository.createTicket` | Description field modified in place with redaction string | None in Postgres repo | High (Destroys raw operational input) |
| **Repudiation** | Audit Logs | `ipAddress` recorded as `null` in `PostgresRepository` | Audit logs append-only via trigger | Medium (Lacks client IP traceability) |
| **Information Disclosure** | Ticket Descriptions | Raw secrets logged before redaction | `JsonRepository` redacts; `PostgresRepository` redacts destructively | Medium (Need separate masked view vs encrypted raw) |
| **Denial of Service** | Rate Limiter / OIDC Client | Reverse proxy IP collapse locks all users; unbounded OIDC state map | 100 req/15min window | High in production behind Nginx/ALB |
| **Elevation of Privilege** | Escalation Notification | CTO not alerted on high-risk requests; requester receives notification | None in Postgres repo | Critical (Executive governance bypass) |

---

## 4. Security Recommendations for Day 5

1. **Immediate (Pre-Cutover):**
   - Correct `PostgresRepository.transition` to route `ESCALATED_TO_CTO` to the active CTO user with channel `EMAIL_AND_IN_APP`.
   - Implement `trust proxy` in Express and sanitize client IP extraction.
2. **Hardening (Post-Cutover):**
   - Add size cap (`MAX_PENDING_STATES = 10000`) and a 15-minute cleanup timer to `OidcClient`.
   - Implement per-request nonce injection for inline bootstrapping scripts.
