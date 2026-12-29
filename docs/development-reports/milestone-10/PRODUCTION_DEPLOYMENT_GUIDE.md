# Production deployment guide

AIIT supports a restricted `single-host-v1` production-mode profile for isolated qualification. Use one API, one worker, one portal, one PostgreSQL database and an authenticated HTTPS edge. The allowed OIDC issuer and portal origin use literal loopback addresses. Local qualification exercises credentials, TLS and application behavior with synthetic identities and endpoint evidence. Corporate deployment requires wider ingress and identity qualification, approved enterprise integrations and independent security sign-off.

## Build and verify the exact source

Use Node 26.8.1, pnpm 9.15.0 and a clean checkout of the candidate listed in [release readiness](RELEASE_CANDIDATE_READINESS.md). Run:

```sh
corepack pnpm@9.15.0 install --frozen-lockfile
corepack pnpm@9.15.0 db:generate
corepack pnpm@9.15.0 build
```

Run the [production qualification test](PRODUCTION_PROFILE_QUALIFICATION.md) from a clean source export with no shared environment file. Keep production provisioning and test seeding separate.

## PostgreSQL and identities

Set up a dedicated database. Require PostgreSQL TLS and SCRAM password authentication at the server. Reject plaintext and trust-based network connections. Issue the server a certificate whose SAN matches the hostname in the credential reference. Use a server CA trusted by each Prisma client through `sslcert`. Provision separate migration owner and service login roles with independent secrets. Run `prisma migrate deploy --schema apps/api/prisma/schema.prisma` from the pinned source with the migration owner's TLS connection. Startup requires the exact applied migration ledger and the ticket and session runtime guards.

The application role requires CONNECT, schema USAGE and the application table privileges described below. Restrict it to the designated database. Grant the API and worker no ownership, PostgreSQL administrative role, schema CREATE, or DDL rights. Keep audit records insert-only for the application role.

```sql
REVOKE ALL ON DATABASE aiit_runtime FROM PUBLIC;
GRANT CONNECT ON DATABASE aiit_runtime TO aiit_app;
GRANT USAGE ON SCHEMA public TO aiit_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO aiit_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON "_prisma_migrations" FROM aiit_app;
REVOKE UPDATE, DELETE, TRUNCATE ON "AuditLog" FROM aiit_app;
```

Repeat reviewed grants following migrations that add tables. Provision each authorized identity from the approved issuer and its subject to an explicitly authorized role and business unit. The restricted OIDC client uses public authorization-code flows with PKCE S256 and signed RS256 ID tokens. Do not set a client secret for this profile. Admit only the exact redirect URI `APP_PUBLIC_URL/api/auth/oidc/callback`. Review the identity binding and access paths before enabling sign-in.

## Process configuration

Inject values with the supervisor from the approved secret facility. Use a dedicated service account and one shared owner-only runtime directory for the API and worker locks. Keep migration credentials out of runtime service environments. Keep the API hop credential, edge hop credential and terminal signing key separate and randomly generated. The schema below describes the required values. A blank value is a placeholder for operator provisioning.

```dotenv
NODE_ENV=production
AIIT_PRODUCTION_PROFILE=single-host-v1
AIIT_RUNTIME_DIR=
STORAGE_MODE=postgres
DATABASE_URL=
AUTH_MODE=oidc
OIDC_ISSUER_URL=
OIDC_CLIENT_ID=
APP_PUBLIC_URL=
OIDC_ALLOW_INSECURE_LOOPBACK=false
API_PUBLIC_ORIGIN=
API_TRUSTED_PROXY_IPS=127.0.0.1
API_PROXY_TOKEN=
WEB_TRUSTED_PROXY_IPS=127.0.0.1
WEB_PROXY_TOKEN=
WEB_API_PROXY_TOKEN=
TERMINAL_SIGNING_SECRET=
MAIL_PROVIDER=disabled
NEXT_PUBLIC_API_URL=http://127.0.0.1:4000
API_PORT=4000
WEB_PORT=3000
AI_PROVIDER=deterministic
AIIT_GEMINI_ENABLED=0
```

`DATABASE_URL` is a credentialed `postgresql://` URL. Percent-encode credentials and query values. Its mandatory parameters are `sslmode=require`, `sslaccept=strict`, an absolute `sslcert` CA path, and positive bounds for `connect_timeout` (at most 10 seconds), `pool_timeout` (at most 30 seconds), and `connection_limit` (at most 16 per pool). Budget capacity for both Prisma pools and operational connections. Supply the trusted issuer CA at Node launch when it uses a private CA. Treat current issuer, portal and database certificate renewal as separate operations and plan overlapping trust before switching certificates.

Set `APP_PUBLIC_URL` and `API_PUBLIC_ORIGIN` to the same literal-loopback HTTPS origin and `WEB_API_PROXY_TOKEN` to the API's hop secret. Bind both backend listeners to loopback. The HTTPS edge must present a valid certificate, set HSTS, replace incoming forwarded headers, and inject its own distinct hop token only toward the portal. The portal sanitizes forwarding and authenticates its hop to the API. Do not expose raw listener ports; direct requests are denied in this profile.

External email is disabled. Ticket and SLA notifications remain available in the portal, and enrolled agents can receive device alerts. The worker preserves existing portal notices from queued mail intents and records policy suppression. Previously uncertain transmissions go to review. Live AI, SOCC dependencies, scoped repair activation and native repair dispatch are excluded from this profile.

## Start, monitor, restart and recover

1. Verify certificates, database reachability and schema, publish the private HTTPS ingress configuration, and start `pnpm start:api`. Require `SERVER_LISTENING` after issuer discovery and terminal-job reconciliation. Start `pnpm start:web` and `pnpm start:worker` and require `WORKER_READY` with external mail disabled.
2. Check `/api/live`, `/api/ready` and `/app` through the trusted edge. Monitor structured startup errors, auth denial, readiness failures, worker backlog and uncertain jobs. Check the worker resumes after database interruption. Monitor issuer, database and edge certificate expiry outside the application.
3. Quiesce intake and endpoint claims before a scheduled full restart. Stop the worker, portal and API with SIGTERM. Start again after PostgreSQL is ready. A crash can leave a lock directory. Remove only the affected empty lock after proving the prior service is stopped and reviewing interrupted work. Keep all instances for the deployment on the same host and runtime directory.
4. Use certificate-verified `pg_dump` with an operator credential and a private service reference. Restrict, checksum and encrypt retained archives. Restore into a separate database transactionally, reapply target grants and compare identity, ticket, approval, device, job and audit data before switching traffic. Restore the compatible prior app and verified snapshot together when rolling back. Reconcile sessions, enrollment tokens, credentials and uncertain jobs before reopening intake.
5. For rotation, provision replacement credentials separately, test a deny of the old credential against the isolated instance, and coordinate API and worker restarts. Preserve incident and audit history. Set backup schedule, retention and recovery objectives with the DBA based on measured drills.

[Runtime profile qualification](PRODUCTION_PROFILE_QUALIFICATION.md) · [Earlier isolated restore drill](POSTGRESQL_DURABILITY_AND_RECOVERY_EVIDENCE.md) · [Release readiness](RELEASE_CANDIDATE_READINESS.md)
