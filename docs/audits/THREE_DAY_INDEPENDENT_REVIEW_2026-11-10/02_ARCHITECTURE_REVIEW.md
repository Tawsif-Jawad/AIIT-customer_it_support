# 02 — Repository, Git & Architecture Review

**Audit Date:** November 10, 2026  
**Audited Branch / Commit:** `codex/day4-enterprise-auth-security` (`5d42b59`)  

---

## 1. Repository & Git Topology Audit

### 1.1 Branch Ancestry & Pull Request Chain
All completed development across Days 1–4 forms a strictly linear, fast-forwardable commit chain:

```mermaid
flowchart LR
  M["main (b322477 / origin b6fae62)"] --> D2["feature/day2-data-integrity-security (2d6c4db)"]
  D2 --> PR2["fix/day2-closure-severity-ci (755ca60) [PR #2]"]
  PR2 --> PR3["audit/day1-day2-full-functional-review (4dfe635) [PR #3]"]
  PR3 --> PR4["codex/day3-transactional-postgres (e8145e2) [PR #4]"]
  PR4 --> PR5["codex/day4-enterprise-auth-security (5d42b59) [PR #5 - HEAD]"]
```

| Branch | Head Commit | Associated PR | Status | Milestone Scope |
|---|---|---|---|---|
| `main` | `b322477` (`origin/main`: `b6fae62`) | PR #1 (Merged) | Merged baseline | Day 1 baseline audit, UI redesign, initial recovery |
| `feature/day2-data-integrity-security` | `2d6c4db` | — | Intermediate local branch | Initial Day 2 data integrity & RBAC fixes |
| `fix/day2-closure-severity-ci` | `755ca60` | PR #2 (Open / Draft) | Blocked on GitHub Actions billing lock | Day 2 closure: locked pnpm 9.15, Zod validation, text-ID migration, 25 security regressions |
| `audit/day1-day2-full-functional-review` | `4dfe635` | PR #3 (Open) | Blocked on GitHub Actions billing lock & independent review | Day 1–2 functional audit, AU01–AU11 fixes, public privacy review |
| `codex/day3-transactional-postgres` | `e8145e2` | PR #4 (Open) | Blocked on GitHub Actions billing lock & independent review | Day 3 transactional PostgreSQL repository, outbox, triggers, escalation policy parity |
| `codex/day4-enterprise-auth-security` | `5d42b59` | PR #5 (Open) | Blocked on GitHub Actions billing lock & independent review | Day 4 OIDC Authorization Code + PKCE adapter, session binding migration, 21 OIDC security tests |

---

## 2. Actual vs. Declared Architecture

### 2.1 Declared vs. Executing Stack
A major architectural observation first identified in Day 1 (`F16`/`F19`) and still present in `package.json` is the divergence between **manifest-declared frameworks** and the **actual executing runtime**:

| Layer | Declared in `package.json` / Docs | Actual Executing Runtime (`5d42b59`) | Audit Assessment |
|---|---|---|---|
| **Web Frontend & Proxy** | `next@15.5.15`, `react@19.0.0`, `tailwindcss@3.4.17` (`apps/web/app/page.tsx`) | Native Node `http` server (`apps/web/src/server.ts`, `landing.ts`) + vanilla browser JS (`portal.js`, `public.js`) + plain CSS (`design.css`) | `apps/web/app/page.tsx` is dead scaffolding. The native HTTP server + vanilla JS UI is clean, fast, and passes 20 E2E tests, but `server.ts` embeds ~500 lines of inline JS/HTML. |
| **Backend API** | `@nestjs/common@10.4.15`, `@nestjs/core@10.4.15`, `@nestjs/swagger@8.0.7` | Single-file native Node `http` router (`apps/api/src/app.ts`, 1,244 lines) with in-process `.inject()` test dispatcher | Works deterministically without framework overhead, but `app.ts` is a monolith mixing routing, auth, AI orchestration, and JSON persistence. |
| **Persistence Layer** | `@prisma/client@6.19.3` + PostgreSQL 16 (`STORAGE_MODE=auto`) | **Split Architecture:** `app.ts` uses `EnterpriseDataStore` (`.data/enterprise-db.json`). `PostgresRepository` (`postgres-repository.ts`) is only used in `tests/database.test.ts`. | **HIGH (`DEF-001`):** `STORAGE_MODE` in `.env` is never read by application code. PostgreSQL is not wired to the API. |
| **Background Queue & Worker** | `bullmq@5.34.3`, `ioredis@5.4.2` (`QUEUE_MODE=auto`) | **Split Architecture:** `app.ts` uses `NotificationQueueProcessor` (`queue.ts`, inline JSON). `PostgresOutbox` (`postgres-outbox.ts`) is only used in `tests/database.test.ts`. `apps/worker/src/main.ts` exits with code `1`. | **HIGH (`DEF-001`):** Redis/BullMQ is completely unused; `PostgresOutbox` is a solid SQL outbox implementation but has no running worker entrypoint. |
| **Authentication** | `openid-client@6.8.9` (`AUTH_MODE=dev_oidc` or `oidc`) | Dual-mode: `auth.ts` (HMAC `dev_oidc`) + `enterprise-auth.ts` (OIDC Code + PKCE + opaque cookie sessions) | Well-separated and fail-closed, but `JsonAuthenticationRepository` is the only `AuthenticationRepository` implementation (no `PostgresAuthenticationRepository` yet). |

### 2.2 Current Runtime Component Diagram (`5d42b59`)

```mermaid
flowchart TB
  subgraph Browser["Browser Client"]
    Landing["Public Landing (/) - landing.ts + public.js"]
    Portal["Workspace Portal (/app) - server.ts + portal.js"]
  end

  subgraph WebTier["apps/web (Port 3000)"]
    WebServer["Node HTTP Server & /api/* Reverse Proxy"]
  end

  subgraph ApiTier["apps/api (Port 4000)"]
    Router["Monolithic HTTP Router (app.ts)"]
    DevAuth["Dev HMAC Auth (auth.ts)"]
    OidcAuth["Enterprise OIDC Adapter (enterprise-auth.ts)"]
    JsonAuthRepo["JsonAuthenticationRepository"]
    JsonStore["EnterpriseDataStore (.data/enterprise-db.json)"]
    JsonQueue["NotificationQueueProcessor (queue.ts)"]
  end

  subgraphConnectors["packages/connectors"]
    MockAI["DeterministicMockAIProvider"]
    MockAD["MockActiveDirectoryAdapter (Writes Blocked)"]
    MockMail["DevelopmentEmailTransport (In-Memory Mock)"]
  end

  subgraph IsolatedDay3Slice["Isolated PostgreSQL Vertical Slice (Tested in tests/database.test.ts ONLY)"]
    PgRepo["PostgresRepository (postgres-repository.ts)"]
    PgOutbox["PostgresOutbox (postgres-outbox.ts)"]
    PgDB[("PostgreSQL 18.6 / Prisma Schema")]
  end

  Landing --> WebServer
  Portal --> WebServer
  WebServer -->|"Proxies /api/* (127.0.0.1)"| Router
  Router --> DevAuth
  Router --> OidcAuth
  OidcAuth --> JsonAuthRepo
  JsonAuthRepo --> JsonStore
  Router --> JsonStore
  Router --> JsonQueue
  JsonQueue --> MockMail
  Router --> MockAI
  Router --> MockAD
  PgRepo -.->|"NOT WIRED TO app.ts"| Router
  PgOutbox -.->|"NOT WIRED TO worker/main.ts"| ApiTier
  PgRepo --> PgDB
  PgOutbox --> PgDB
```

---

## 3. Architectural Answers to the 15 Mandatory Audit Questions

1. **What is the actual current state of the AIIT project?**
   - AIIT is a well-tested local prototype with hardened domain rules, RBAC/SBU guards, a responsive web portal, an isolated transactional PostgreSQL vertical slice, and a standards-compliant OIDC Code+PKCE adapter. It is **not** yet an integrated enterprise application because the HTTP API still runs exclusively on flat-file JSON storage and simulated integrations.
2. **Which parts are genuinely complete and trustworthy?**
   - Shared RBAC and ticket state-machine transitions (`packages/shared/src/index.ts`), prompt-injection/redaction guards, JSON single-host crash-safe persistence (`apps/api/src/store.ts`), the 4 additive PostgreSQL migrations (`apps/api/prisma/`), `PostgresOutbox` lease/fencing logic (`apps/api/src/postgres-outbox.ts`), and `EnterpriseAuthAdapter` PKCE/JWKS/cookie security (`apps/api/src/enterprise-auth.ts`).
3. **Which parts are simulated, partial, unverified or missing?**
   - **Simulated:** AI classification (`DeterministicMockAIProvider`), Active Directory (`MockActiveDirectoryAdapter`), Email transport (`DevelopmentEmailTransport`), and Mailbox provisioning (`UnconfiguredMailboxProvisioningAdapter`).
   - **Partial:** `PostgresRepository` (implements 6 of 14 required API operations and lacks AI triage/approval creation in `createTicket`), `ServiceCategory.formSchema` (defined in seed data, ignored by UI and API validation), Asset management (read + acknowledge only; no create/assign/return API), Knowledge Base (read/search only; no authoring/approval API).
   - **Unverified:** Real Keycloak container integration, real LDAPS connectivity, real SMTP delivery, and GitHub Actions hosted CI (blocked by account billing lock).
4. **Is the current architecture sound for the December 10 target?**
   - The monorepo boundaries (`apps/web`, `apps/api`, `apps/worker`, `packages/shared`, `packages/connectors`) and native TypeScript execution are sound, **provided** the team immediately unifies the storage layer by completing `PostgresRepository` + `PostgresAuthenticationRepository` and wiring them into `app.ts` and `apps/worker/src/main.ts`.
5. **What defects or vulnerabilities exist right now?**
   - 13 findings documented in `11_DEFECT_REGISTER.md` (`DEF-001` through `DEF-013`), led by `DEF-001` (unwired PostgreSQL repository/outbox), `DEF-002` (`PostgresRepository.createTicket` bypassing AI triage/severity floor/approvals), and `DEF-003` (`PostgresRepository` CTO escalation notifying the requester instead of the CTO).
6. **Do any Day 1–4 implementations need modification before Day 5?**
   - **Yes.** Day 3's `PostgresRepository` (`DEF-001`, `DEF-002`, `DEF-003`) and Prisma schema (`DEF-004`, `DEF-005`) and Day 4's `EnterpriseAuthAdapter` (`DEF-008` pending login slot cap and missing `PostgresAuthenticationRepository`) **must** be modified before runtime database cutover.
7. **Is the PostgreSQL layer ready to become the runtime store?**
   - **No (`NO-GO` for immediate switch).** While the PostgreSQL schema, migrations, triggers, and `PostgresOutbox` are solid, `PostgresRepository` lacks 8 read/list/analytics methods, lacks `PostgresAuthenticationRepository`, bypasses AI triage and approval creation in `createTicket`, and misroutes CTO escalation notifications.
8. **Is the OIDC/Keycloak layer ready for real Keycloak validation?**
   - **Yes, with minor hardening.** `EnterpriseAuthAdapter` implements RFC-compliant Authorization Code + PKCE (`S256`), `state`, `nonce`, and JWKS verification. Before production use, fix `DEF-004` (`@@unique([oidcIssuer, oidcSubject])`), `DEF-008` (rate-limit/evict pending OIDC login slots), and reconcile `infra/keycloak/upstra-enterprise-realm.json` (`DEF-012`, disable `directAccessGrantsEnabled` and align client config).
9. **Are RBAC and SBU isolation enforced everywhere they must be?**
   - **Yes** for the current 4-role model (`CUSTOMER`, `EMPLOYEE`, `IT_ADMIN`, `CTO`) and blocked `SYSTEM_SERVICE`. `CUSTOMER` and `EMPLOYEE` are strictly scoped to `requesterId === user.id && ticket.sbuId === user.sbuId` for tickets and `assignedUserId === user.id && asset.sbuId === user.sbuId` for assets. Multi-SBU support scoping for `IT_ADMIN` and multi-user customer organizations remain future schema/policy extensions (`F11`).
10. **Is the UI/UX functional, responsive, accessible and truthful?**
    - **Yes** on the `5d42b59` codebase (verified across 320px, 390px, 768px, 1024px, 1440px, and 1920px with zero horizontal overflow, proper `MOCK MODE` banners, and stale-response guards), **except** that `#create-ticket-form` does not render category-specific `formSchema` inputs (`DEF-006`) and the live localhost processes on ports 3000/4000 are running stale pre-Day-2 code (`DEF-009`).
11. **Are AI and infrastructure actions safely governed?**
    - **Yes.** Prompt injection is deterministically intercepted (`SECURITY_POLICY_VIOLATION_ATTEMPT`), secrets/PII are redacted before AI logging, and AD/mailbox writes are hard-blocked (`isProductionEnabled = false`).
12. **What is blocking PR merges and hosted CI?**
    - External GitHub account billing lock (`The job was not started because your account is locked due to a billing issue`) causing all 4 required checks (`quality`, `tests`, `database`, `browser`) to fail with 0 executed steps, plus lack of an independent non-author human PR review.
13. **What must the project owner do vs what must engineering do?**
    - **Owner:** Resolve the GitHub Billing/Support lock (or authorize CircleCI Free equivalence), classify public repository seed identities (`tawsif.zawad@upstra.com`), approve the 13-item remediation plan, and provide staging AD/SMTP/Keycloak parameters when ready.
    - **Engineering:** Fix `DEF-001` through `DEF-010` before cutting over `app.ts` to PostgreSQL, restart local services from `5d42b59`, and validate against a live local Keycloak instance.
14. **What is the safest step-by-step plan from November 11 to December 10?**
    - See `13_UPDATED_ROADMAP_RECOMMENDATION.md`: Phase 1 (Nov 11–13: Fix P1 DB/Auth parity defects `DEF-001`–`DEF-004` & cut over API/worker to PostgreSQL), Phase 2 (Nov 14–18: Live Keycloak + Mailpit SMTP verification + `formSchema` UI/API enforcement), Phase 3 (Nov 19–25: Admin CRUD for Assets/KB/Ticket Assignment + SLA worker), Phase 4 (Nov 26–Dec 3: Staging deployment, TLS/CSP, backup/restore drills), Phase 5 (Dec 4–10: UAT, security sign-off, production go-live).
15. **Is the project GO, CONDITIONAL GO, or NO-GO for the next development phase?**
    - **CONDITIONAL GO** for Phase 1 remediation and PostgreSQL runtime integration; **NO-GO** for immediate production deployment or unmediated database cutover until `DEF-001`, `DEF-002`, and `DEF-003` are fixed.
