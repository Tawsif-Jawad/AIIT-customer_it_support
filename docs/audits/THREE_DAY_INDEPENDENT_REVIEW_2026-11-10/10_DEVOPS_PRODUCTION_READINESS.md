# 10 — DevOps, CI/CD, Infrastructure & Production-Readiness Review

**Audit Date:** November 10, 2026  
**Audited Code Revision:** `codex/day4-enterprise-auth-security` (`5d42b59`)  
**Target Production-Readiness Date:** December 10, 2026  

---

## 1. CI/CD & Repository Governance Audit

### 1.1 GitHub Actions Hosted CI Status (`BLOCKED EXTERNALLY`)
- **Workflow Configuration (`.github/workflows/verify.yml`):**
  - Properly defines 4 isolated jobs on `ubuntu-24.04`: `quality` (`typecheck`, `lint`, `build`, `pnpm audit`), `tests` (`pnpm test`, `pnpm test:security`), `database` (`DB_REQUIRED=true pnpm test:db`), and `browser` (`playwright install --with-deps chromium && pnpm test:e2e`).
- **Actual Hosted Execution Status:**
  - All hosted runs across PR #2, PR #3, PR #4, and PR #5 fail before executing a single step (`steps: []`) with the GitHub account-level annotation:
    > `The job was not started because your account is locked due to a billing issue.`
  - Even though the repository is public and uses standard `ubuntu-24.04` runners, GitHub blocks runner provisioning at the account level until the owner resolves the billing lock or GitHub Support clears the hold (`docs/ci/GITHUB_SUPPORT_REQUEST.md`).
- **Alternative CI (`CircleCI` — `.circleci/config.yml`):**
  - Prepared in repository (`cimg/node:26.8.1@sha256:7f64b9...`), but **not connected or activated** (`alternativeCiActive: false`).

### 1.2 Local Verification Harness (`scripts/verify-local.ts`)
- Executes all 10 mandatory verification commands sequentially using pinned `pnpm@9.15.0`, enforces `DB_REQUIRED=true`, verifies that `.data/enterprise-db.json` and `.env` SHA-256 hashes remain untouched, and writes structured logs (`summary.json`).

---

## 2. Container, Runtime & Observability Readiness

| Infrastructure Area | Current Implementation (`5d42b59`) | Production-Readiness Gap |
|---|---|---|
| **Application Containerization** | `infra/docker-compose.yml` defines dependency containers (`postgres:16-alpine`, `redis:7.4-alpine`, `keycloak:26.0`, `axllent/mailpit:v1.21`), **not** application containers (`apps/api`, `apps/web`, `apps/worker` have no `Dockerfile`). Additionally, `docker` CLI is not installed on this workstation. | Author multi-stage non-root `Dockerfile`s for `api`, `web`, and `worker` and verify full container stack startup. |
| **Background Worker Process (`apps/worker/src/main.ts`)** | Hardcoded to throw `WORKER_DISABLED_IN_JSON_MODE` and exit `1` to prevent Day 1's dual-writer JSON corruption (`F01`). | Wire `apps/worker/src/main.ts` to `PostgresOutbox` (`apps/api/src/postgres-outbox.ts`) for PostgreSQL mode (`DEF-001`). |
| **Health, Liveness & Readiness (`GET /api/health`)** | Returns static/simulation flags (`status: "MOCK MODE"`). Does not execute `SELECT 1` against PostgreSQL, check worker outbox lag, or verify Keycloak JWKS reachability (`F13`). | Split `/api/health/live` and `/api/health/ready` with bounded dependency probes (`1.5s` timeout) when PostgreSQL and OIDC modes are active. |
| **Reverse Proxy & TLS / Security Headers** | `apps/web/src/server.ts` proxies `/api/*` to `127.0.0.1:4000` without forwarding verified client IP or setting `Content-Security-Policy` / `Strict-Transport-Security` (`DEF-007`, `DEF-010`). | Add trusted-proxy client IP extraction (`X-Forwarded-For` from trusted hop only), move inline script from `server.ts` to `portal.js`, and add CSP + HSTS headers. |
| **Dependency Tree Hygiene (`package.json`)** | `0` known vulnerabilities in `pnpm audit --audit-level=moderate`. However, `package.json` includes unused heavy frameworks (`@nestjs/*`, `next`, `react`, `react-dom`, `bullmq`, `ioredis`, `tailwindcss`) that are never imported at runtime (`DEF-011`). | Prune unused framework dependencies before production image packaging to minimize attack surface and image size. |
| **Public Repository Privacy Gate** | `docs/security/DAY1_DAY2_PUBLIC_PRIVACY_REVIEW_2026-11-09.md` confirmed zero leaked private keys/tokens, but flagged seed identities (`tawsif.zawad@upstra.com`, `upstra.local`) for owner classification. | Owner must formally approve retention of demo identities in public Git history or authorize anonymization. |
