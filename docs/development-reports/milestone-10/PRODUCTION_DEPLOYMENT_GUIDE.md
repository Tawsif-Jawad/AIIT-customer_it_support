# Production deployment guide

**Production deployment is blocked.** In sanitized subprocesses the API and worker refused PostgreSQL startup under `NODE_ENV=production` with `POSTGRES_REQUIRES_DEVELOPMENT_OR_TEST`. The existing API also restricts PostgreSQL to disposable destinations with mock mail. The follow-up candidate also rejects production JSON and implicit storage fallback. An isolated test or demonstration profile is supported today. See [runtime qualification](PRODUCTION_RUNTIME_QUALIFICATION.md). Procurement, external exposure and enterprise integrations need their own authorization.

## Reproducible isolated rehearsal

1. Check out the local release tag. Use Node 26.8.1 and pnpm 9.15.0. Set `LC_ALL=C` for the Homebrew PostgreSQL fixture tooling on macOS. Run `pnpm install --frozen-lockfile`, `pnpm db:generate` and `pnpm build`. The clean offline build passed from an exported source tree.
2. Provision an owner-controlled disposable loopback PostgreSQL database. Use `NODE_ENV=development` or `test`, `STORAGE_MODE=postgres`, `MAIL_PROVIDER=mock` and a secret-injected `DATABASE_URL`. Run `pnpm exec prisma migrate deploy --schema apps/api/prisma/schema.prisma` against that database. Runtime checks cover migration guards, ticket counter, auth and outbox tables.
3. Use an independently controlled OIDC issuer and test tenant. Scope identities to explicit SBU roles. For the executable local OIDC rehearsal, use the standalone PostgreSQL browser suite in the acceptance report. This suite starts its own database, issuer, API and portal.
4. For a supervised isolated profile start `pnpm start:api`, then `pnpm start:web` with `NEXT_PUBLIC_API_URL` targeting that loopback API. Launch `pnpm start:worker` with the same explicit disposable database and mock mail profile. Require `WORKER_READY` and review pending, failed and uncertain outbox counts. Check `/api/live`, `/api/ready`, portal and callback paths and role policy. Exercise a scoped one-use enrollment over trusted HTTPS before checking agent jobs.
5. For the supported isolated topology, run one loopback API, one loopback portal and one PostgreSQL worker supervised as separate services. Keep the database separate from shared demonstrations. Do not overlap API instances during a restart. Stop intake and quiesce agent dispatch before stopping the worker, API and portal. Keep PostgreSQL online when taking a logical dump. Restart PostgreSQL first, then API, portal and worker. Review interrupted terminal jobs, worker backlog and uncertain deliveries before reopening intake. See the [measured restore and rollback drill](POSTGRESQL_DURABILITY_AND_RECOVERY_EVIDENCE.md).

## Target production environment template

This template records the **intended** guarded settings after the production runtime gate is implemented. An empty or placeholder value must fail deployment preflight. Do not copy values or seeded credentials from the development environment.

```dotenv
NODE_ENV=production
AUTH_MODE=oidc
STORAGE_MODE=postgres
DATABASE_URL=
OIDC_ISSUER_URL=
OIDC_CLIENT_ID=
OIDC_CLIENT_SECRET=
APP_PUBLIC_URL=
OIDC_ALLOW_INSECURE_LOOPBACK=false
API_PUBLIC_ORIGIN=
API_TRUSTED_PROXY_IPS=
API_PROXY_TOKEN=
WEB_API_PROXY_TOKEN=
WEB_TRUSTED_PROXY_IPS=
WEB_PROXY_TOKEN=
AI_PROVIDER=
AIIT_GEMINI_ENABLED=0
AIIT_SOCC_DIAGNOSTICS=0
AIIT_SOCC_ASYNC_DIAGNOSTICS=0
AIIT_SOCC_SCOPED_MAIL_REPAIR=0
MAIL_PROVIDER=
MAIL_ENABLED=false
AD_ENABLED=false
MAIL_PROVISIONING_ENABLED=false
```

Production engineering must implement a supported explicit durable runtime, reject unapproved modes/destinations and fixture-only configuration, and qualify migrations and migrations rollback against a representative managed database. Keep unsupported outbound connectors and repair activation absent. Provision an organization’s identity-to-role bindings from authoritative sources. Build least-privilege API, migration and worker service identities. Protect secrets in the production secret manager and grant each process only its own keys. Qualify rotation and revocation.

Terminate HTTPS at the approved reverse proxy, preserve the configured external origin, use an exact trusted peer allowlist, sanitize forwarding headers and isolate the backend network. Keep the API/WEB hop token equal and out of logs. Validate cookie/CSP/CSRF behavior, readiness under database loss, access log redaction and audit correlation. Alert on auth errors, latency, worker lag, stuck jobs, enrollment failures, offline agents and incident volume. Schedule access-restricted, encrypted off-host backups at an interval approved by the data owner. Test restore on a separate database at a documented cadence and after schema or database-engine changes. Establish retention and measured RPO/RTO with the DBA. Cover N-1 rollback using snapshots and release-pinned binaries. Re-run advisory and image scanning using approved current databases. Historical synthetic image findings and independent security review remain open.

[Existing deployment runbook](../../DEPLOYMENT.md) · [Persistence recovery](../../architecture/PERSISTENCE_RECOVERY.md) · [Release readiness](RELEASE_CANDIDATE_READINESS.md)
