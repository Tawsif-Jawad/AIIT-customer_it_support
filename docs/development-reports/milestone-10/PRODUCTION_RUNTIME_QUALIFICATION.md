# Production runtime qualification

**3 December 2026, Bangladesh time. Production PostgreSQL remains blocked.** Qualification used an isolated source export of `bb05ae8bdec42929b282c508f817c58977c87565`, based on `m10-rc.1` at `64e546f40e0a97a65c4c3be991df4ac0d5cef055`.

## Startup and historical decision

Commit `2c5b1b0dd9ef01ef290715a71d2a01812042c17d` introduced the development/test gate with the initial PostgreSQL API and durable session wiring. Both `apps/api/src/main.ts` and `apps/worker/src/main.ts` use `apps/api/src/postgres-runtime.ts`. Explicit PostgreSQL under production exits 1 with `POSTGRES_REQUIRES_DEVELOPMENT_OR_TEST` before constructing Prisma. The next guard requires a disposable destination. `packages/shared/src/isolation.ts` admits only literal IPv4 loopback with the test database and role naming convention, no password, and two allowed connection options. Both API and worker also depend on mock mail, with a separate isolated SMTP rehearsal adapter. This is an intentional runtime boundary. Prisma applies migrations independently of API startup.

The follow-up source change also rejects production JSON, auto and unset storage. Those cases previously selected the JSON runtime. PostgreSQL startup now propagates failed reconciliation of in-flight terminal jobs instead of opening readiness with an unknown job state. Successful reconciliation marks interrupted jobs for review and does not replay them. Sanitized entrypoint probes observed the new API denial and the existing API and worker PostgreSQL denials. The portal rejected missing HTTPS ingress with `PRODUCTION_REQUIRES_HTTPS_INGRESS`.

## Durable data and execution

| Area | Implementation and qualification boundary |
| --- | --- |
| Organization, units, permissions and employee identities | Prisma SBU, User and Role records, persistent OIDC sessions, revocation trigger, and shared abuse/flow state. Employee profile attributes are on User. The rehearsal uses synthetic identity bindings. |
| Support, assets, conversation and reporting | Tickets, events, comments, assets, approvals, notifications and audit history are modeled and used by the PostgreSQL request store. Dashboards query these records. Persisted ticket comments and AI action history cover the exercised support conversation. Durable restoration of an unsent Ask AIIT browser transcript was outside the drill. |
| SLA and worker state | SLA and notification jobs are stored in PostgreSQL. The SLA/version fence and outbox lease and dispatch fence protect concurrent claims. Uncertain delivery has its own disposition. The rehearsal transports are mock or dedicated fixtures. |
| Enrollment, health, incidents and repair | Managed devices, enrollment tokens, terminal jobs, policies and authorization are stored in PostgreSQL. Health and incident data also use device and ticket records. Signed endpoint tests and stored lifecycle outcomes are fixture-qualified. Native Linux observations come from the separate recorded checkpoint trial. |
| Request consistency | The request store uses serializable transactions and buffers the response until commit. Business changes, audit and outbox intent are coupled. Conflict handling distinguishes serialization abort from ambiguous or nonretryable failures. |

## Remaining production requirements

Add an explicit operator-approved deployment profile that enforces credentialed, certificate-verified PostgreSQL, separate scoped migration and service roles, verified schema readiness, mandatory healthy OIDC and authenticated HTTPS ingress. Today API construction can tolerate invalid enterprise auth configuration and report OIDC unavailable. Make production auth and connector configuration mandatory before readiness. Explicitly disable email delivery or qualify an approved transport, including dispatch ambiguity and reconciliation. Qualify privacy-safe advice and remove fixture adapters from the production selection path. Keep live Gemini off.

Use one API and one worker in the isolated supported topology. Lease and transaction tests establish specific concurrent operation behavior. API startup updates all in-flight terminal jobs and has no process-ownership fence for another active API. A multi-API deployment and rolling restarts require a separate ownership design and qualification. Instance fencing, runtime loss and reconnection under the production profile, service supervision, secret rotation, real integration operation and independent security review remain open.

[Operational and recovery evidence](POSTGRESQL_DURABILITY_AND_RECOVERY_EVIDENCE.md) · [Deployment guide](PRODUCTION_DEPLOYMENT_GUIDE.md)
