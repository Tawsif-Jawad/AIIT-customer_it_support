# Actual repository architecture

Audited `Tawsif-Jawad/AIIT-customer_it_support`, branch `codex/day4-enterprise-auth-security`, at `5d42b59ce0484512c851ee78c0ee24f0b77c3ad8`. Local tracking and the advertised remote head agree, with zero commits ahead or behind. All six local branch names exist on origin. Local main is two behind and no local branch is ahead of its configured upstream. One worktree and no stashes were listed. The named remediation branch and remediation report directory are absent in the inspected scope. The tracked diff was empty. Six pre-existing Colab images and two audit directories were untracked. These observations concern the current checkout and advertised refs. [Git evidence](evidence/git.txt)

| Component | Executing implementation |
|---|---|
| API | `apps/api/src/main.ts:4-9` binds native Node HTTP to loopback, default 4000. `apps/api/src/app.ts:59-81` constructs the store, optional enterprise auth and mock queue. |
| UI | `apps/web/src/server.ts:872-948` renders the portal and landing and proxies API traffic. Default web port is 3000. Browser code and styles live under `apps/web/public/`. |
| Persistence | `apps/api/src/store.ts` validates JSON snapshots, serializes commits with a local lease and uses atomic replacement. PostgreSQL uses Prisma and SQL in a separately tested slice. |
| Shared policy and connectors | `packages/shared/src/index.ts` owns domain types and access/transition policy. `packages/connectors/src/index.ts` owns mock adapters and deterministic AI governance. |
| Worker | `apps/worker/src/main.ts:1-4` exits intentionally. The API owns mock processing. Durable PostgreSQL outbox primitives are separate. |
| Toolchain | `package.json:15-55` uses native TypeScript start scripts. Build type-checks and verifies module/browser syntax. Next/React/Nest/BullMQ/Redis/Tailwind declarations and the Next scaffold do not define the executing runtime. |

## Documentation reconciliation

- Use `docs/DECISIONS.md` ADR-005, ADR-006, ADR-008, `docs/ARCHITECTURE.md` runtime correction, and Day 2 final acceptance for the native/JSON containment model. Older architecture and deployment passages describe Docker-backed framework targets. Starting Compose or setting STORAGE_MODE does not switch the API.
- `docs/SRS.md` Day 2 requirements, `docs/REQUIREMENTS_TRACEABILITY.md`, `docs/IMPLEMENTATION_STATUS.md`, and the role matrix distinguish tested local capabilities from target integrations. Retained Day 1 status rows predate the Day 2 lease, Day 3 repository and Day 4 validated OIDC flow.
- `docs/architecture/DATABASE_DESIGN.md`, `docs/architecture/PERSISTENCE_RECOVERY.md`, `docs/MIGRATION_PLAN.md`, and `docs/architecture/POSTGRES_REPOSITORY.md` distinguish synthetic migration and recovery from operational cutover. The Day 3 escalation policy closure covered transition policy, history and atomic intent, with notification recipient parity still open.
- `docs/security/ENTERPRISE_AUTHENTICATION.md`, `docs/security/ROLE_PERMISSION_MATRIX.md`, `docs/security/KEYCLOAK_LOCAL_SETUP.md`, and Day 4 development/test/acceptance reports describe an opt-in single issuer. `docs/SECURITY.md` retains earlier dev cookie language. Use the enterprise-specific settings for enterprise behavior.
- `docs/AD_INTEGRATION.md` and `docs/EMAIL_INTEGRATION.md` describe production targets alongside mock behavior. The real directory, mail delivery and provisioning require separate evidence and authorization.
- `docs/ROADMAP.md` is a milestone plan. Its Day 5 scope includes CI/staging and verification. This audit's PostgreSQL readiness gate concerns enabling a new storage authority. `docs/LOCAL_DEVELOPMENT_POLICY.md`, `docs/ci/NO_COST_VERIFICATION.md`, and the Day 4 acceptance report distinguish local evidence from formal acceptance.

Day 3 head `e8145e258e848e5c98e8a6e9b769259040a27f70` already contains shared escalation policy closure. Day 4 added auth in `71427ff` and repaired the session tuple constraint in `b17bf01`. PostgreSQL repository and outbox code are identical across the Day 3 head and audited Day 4 head. Both audit reports identify the same audited SHA. The reports' differences do not correspond to an intervening source revision. [Source inventory](SOURCE_INVENTORY.json)
