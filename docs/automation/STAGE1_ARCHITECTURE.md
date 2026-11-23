# Stage 1 architecture

AIIT adds a deterministic, in-process runbook engine and a PostgreSQL worker entry point within the existing TypeScript monorepo. The API and portal remain native Node HTTP. The database is the system of record. The first release covers one read-only, fixture-backed network runbook. Stage 1 implements a pure observation classifier and leaves runtime integration to Stage 2.

## Source audit

Local `development` and its local upstream ref `origin/development` both started at `ebc0ca1de7405cc3cc6ee8374ba804105750711e`. Tracked files were clean. Existing untracked images, audit material and a risk-exception verification document were preserved. An active local `.env` required a clean verification copy. No remote freshness claim is made.

| Integration | Observed behavior | Stage 1 decision |
| --- | --- | --- |
| A. Approval | The decision route records `decidedAt` and `consumedAt` together and increments `expectedVersion`. | Keep legacy decision semantics. A distinct single-use execution claim is required for future writes. |
| B. Binding | The original payload binds action, ticket number/ID and severity. The legacy JSON replacer allowlists keys at every depth, which can omit nested fields. | Use the legacy hash only for its original purpose. Define a separately versioned execution binding and scoped target catalog. |
| C. Ticket status | Intake can add `AI_PROPOSED_RESOLUTION` and set `resolvedAt` from deterministic advice. Rejection reopens and immediately routes to IT. The SLA worker has its own escalation path. | For enabled network intake, gate pending confirmation on evidence and retain the existing confirmation, IT and CTO paths. |
| D. Persistence | `PostgresRequestStore` uses a request-local serializable snapshot and targeted changes. Notification jobs use lease tokens and at-least-once processing. | Use direct repository transactions, fenced claims and a separate side-effect reconciliation protocol. |
| E. Simulator | The tool registry returns a hard-coded healthy gateway result. `createOfficeNetwork()` is an in-memory fault set in the harness; the scenario inspects Wi-Fi separately from ticket handling. The directory mock and isolated enterprise lab are separate integration surfaces. | Use a harness-owned fixture adapter with scoped targets and atomic snapshots. Keep directory, SMTP and real network access outside the engine. |

Sources include [SRS](../SRS.md), [implementation status](../IMPLEMENTATION_STATUS.md), [architecture](../ARCHITECTURE.md), [connectors](../../packages/connectors/src/index.ts), [ticket workflow](../../apps/api/src/ticket-workflow.ts), [API](../../apps/api/src/app.ts), [request store](../../apps/api/src/postgres-store.ts), [outbox](../../apps/api/src/postgres-outbox.ts), [office fixture](../../scripts/synthetic/office.ts) and [scenarios](../../scripts/synthetic/scenarios.ts).

## Module boundaries

All interfaces are proposed. The policy input is populated from server-side state. The only executable operation registered in Stage 2 is the fixture snapshot read.

| Module / proposed entry point | Input → output and dependencies | Authorization, failure and test |
| --- | --- | --- |
| Orchestrator `admit(tx, request)`, `complete(tx, result)` | Ticket snapshot + candidate or verified result → run and guarded ticket decision. Uses registry, policy and repository. | Requires authorized ticket context. Conflict rolls back; stale ticket suppresses automation ticket updates. Test dedupe and human/worker race. |
| Registry `get(id, version)` | Exact version → immutable definition and input/output schemas. Uses code-owned catalog. | Only enabled entries; unknown versions deny. Test mismatched versions and extra params. |
| Policy `evaluate(context, phase)` | Fresh identity, ticket, target, policy version and plan → allow/deny code. Uses authoritative DB and fixture target catalog. | Default deny on missing/mismatched scope or risk; checks at admission and dispatch. Test ownership, severity, revocation and scope. |
| Executor `readConnectivity(input, signal)` | Typed fixture target + deadline → validated observations. Uses injected fixture adapter only. | Requires fenced claim and dispatch decision. Unknown or failed evidence stays explicit. Test timeouts, bad responses and no egress. |
| Repository `claim()`, `finish(lease, result)` | Due work → fenced claim; current claim + result → committed rows. Uses Prisma/PostgreSQL. | Restricted internal entry points. Serialization conflicts may retry DB work; stale leases reject. Test competing workers and recovery. |
| Approval coordinator `verifyAndClaim(tx, binding)` | Exact plan + human decision → one claim or denial. Uses existing authority and execution receipt. | Future privileged contract only. Fail on expired, reused or mismatched binding. Test formal cases in approval design. |
| Worker `processOne()` | Claim → dispatch, record result, retry or hand off. Uses executor, repository and policy. | Internal process identity; no public SYSTEM_SERVICE token. Bound concurrency, deadlines and retries. Test crash and takeover. |
| Audit/evidence recorder `append(tx, event)` | Structured identifiers and sanitized observations → policy decisions, attempts, audit and ticket event references. | Scoped reads; append-only history for runtime role. Failed audit rolls back associated state changes. Test rollback and secret redaction. |
| AI adapter `suggest(ticket)` | Scoped ticket classification → candidate ID or abstention. Uses existing deterministic triage as baseline. | Advisory output only. Failure or ambiguity falls to IT. Test hostile descriptions and malformed proposals. |

## Stage 2 implementation sequence

1. Add additive PostgreSQL schema and direct repository. Verify migrations, idempotency, claim fencing and atomic finalization on disposable DBs.
2. Add the versioned read-only registry and admission policy. Wire intake, run creation and audit into a single transaction. Keep the feature disabled unless the harness owns PostgreSQL and injects the fixture.
3. Inject a scoped snapshot adapter into the worker, add gateway-specific fixture state and run bounded fault, timeout and restart cases. Keep fixture state alive across a worker restart.
4. Expose scoped run progress, evidence and the existing feedback actions. Verify employee rejection, IT handling, CTO policy and races using disposable fixtures. Use the test plan as the acceptance matrix.
5. Record workflow evidence and limitations. Obtain a separate decision before any privileged simulator runbook, retention rollout, expansion to additional audiences or enterprise integration.

The [office isolation policy](../security/OFFICE_INFRASTRUCTURE_ISOLATION_POLICY.md) and [Day 14 entry gate](../development-reports/day13/risk-exception/DAY14_ENTRY_GATE.md) apply throughout.
