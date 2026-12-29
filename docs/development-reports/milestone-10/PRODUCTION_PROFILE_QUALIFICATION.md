# Production profile qualification

**3 December 2026, Bangladesh time.** Isolated production-mode startup and exercised workflows passed for `single-host-v1` at `39d1727c2d318d51d60f64467597aeec2951f6c8`. The profile uses literal-loopback HTTPS, a local standards-based OIDC fixture, PostgreSQL 18.6 with TLS and SCRAM, and explicit disabled external mail. See the [deployment guide](PRODUCTION_DEPLOYMENT_GUIDE.md) for configuration.

| Control | Directly exercised |
| --- | --- |
| Database credentials and privileges | Separate migration owner and runtime role. The runtime role can serve application reads and writes. Incorrect credentials failed, the migration owner failed the runtime privilege check, and the runtime role could not perform DDL or modify the migration ledger or audit history. Database operators are responsible for requiring SCRAM in host authentication rules. |
| Database transport | Prisma connected using a trusted disposable root CA and a valid server DNS identity. Wrong DNS identity for the same listener, wrong CA and insecure SSL settings were rejected. The runtime additionally checked the connection's TLS state, role restrictions, applied migration ledger and required schema guards. Connection, pool and acquisition settings are bounded. Load and capacity were outside this profile's acceptance. [Prisma PostgreSQL TLS configuration](https://docs.prisma.io/docs/orm/v6/overview/databases/postgresql) |
| OIDC | Startup failed when the issuer CA was untrusted. The trusted issuer completed authorization code with PKCE for mapped employee, IT and CTO identities. Invalid signature, audience, expiry and nonce failed without a session. Secure HTTP-only cookies and logout revocation passed. The existing auth regression suite covers duplicate and invalid state, CSRF and scope. The fixture represents a public client; confidential-client and enterprise directory acceptance remain open. |
| HTTPS edge | An untrusted edge certificate failed. The trusted edge returned CSP and HSTS and supported loopback agent enrollment, heartbeat and signed diagnostics. Direct API and portal requests failed without authenticated hops. Browser forwarding and CSRF regression also ran separately. |
| Process ownership and interruption | A second worker sharing the same private runtime directory was refused. During a database stop the API reported unready and the worker reported unavailable. Both recovered after PostgreSQL restarted. Worker stop and restart and API and portal stop passed. The profile requires one host and one runtime directory per deployment. |
| Notification policy | New support and SLA notices remained visible in the portal with zero corresponding email jobs. Sustained synthetic low storage generated a desktop alert and a deduplicated incident audit. Explicit external-mail disablement is mandatory. Existing queued mail is downgraded to portal delivery with an audit, and earlier uncertain dispatches are referred to IT. Production SMTP remains unsupported. |
| Repair and AI | Startup rejects scoped repair configuration, SOCC activation and live AI. Production claims cannot dispatch repair commands. In-flight terminal jobs remain subject to startup reconciliation without replay. Browser and service fixture workflows cover approval policy separately. Advice is deterministic or fixture-provided. |
| Recovery | Backup used a verified PostgreSQL TLS connection and restore used a separate database. The verified dump and catalog check took 252 ms and the separate restore took 104 ms in the release regression. Digests matched for nine tables including migration, identity, ticket, approval, notification, device, diagnostic and audit records. The test kept the actual ticket and OIDC session after the database restart. The rotation drill replaced the PostgreSQL leaf and key and changed the runtime role credential. The old credential failed and the API, portal and worker restarted with the renewed certificate and credential in a 1,478 ms local rotation exercise. See the measured times in the [execution summary](evidence/rc3-execution-summary.txt). |
| Application acceptance | Same-profile HTTPS tests exercised employee support, IT enrollment, signed diagnostic response, synthetic proactive storage routing, SLA processing, portal notices, and CTO reporting, approvals and assets views. The full Chromium regression covers Ask AIIT, ticket assignment, approval and UX on the existing isolated browser profiles. The Linux checkpoint runs in a separate native lab. |

## Reproduce the acceptance test

Use a clean source export so other local environment files and services are excluded. Follow the frozen build and generation steps in the deployment guide. The test creates its own PostgreSQL databases, credentials, certificates, OIDC issuer and TLS edge, listens only on loopback, and tears down its owned production fixture.

```sh
env -i PATH="$PATH" HOME="$HOME" TMPDIR=/tmp LC_ALL=C \
  PG_BINDIR="$(pg_config --bindir)" DB_REQUIRED=true NODE_ENV=test \
  node --test tests/production-profile.test.ts
```

The dedicated test invokes production-mode API, web and worker subprocesses. The parent runner stays in test mode. Keep the isolated PostgreSQL fixture distinct from the shared demo. The dedicated user-owned Linux checkpoint is not part of the database backup drill.

**Qualification limits.** Corporate OIDC, non-loopback ingress, enterprise SMTP and other corporate connectors are open. Rollout of the supported profile to corporate users, issuer and edge rotation in service, larger load and recovery tests, independent security review and stakeholder acceptance remain separate gates.

During implementation a backup-tool invocation attempted the default local PostgreSQL socket and was rejected before opening a database. The corrected harness supplies an explicit private service entry and pins the fixture host and port. All recorded backup and restoration successes are from the corrected isolated path.
