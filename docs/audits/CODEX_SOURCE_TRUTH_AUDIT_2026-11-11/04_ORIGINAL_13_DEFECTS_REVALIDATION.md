# Original defect revalidation

Audited revision `5d42b59ce0484512c851ee78c0ee24f0b77c3ad8`. See [independent reproduction](09_TEST_EXECUTION_AND_EVIDENCE.md) for commands, fixture outcomes and boundaries. No post-audit source delta was observed.

| ID | November 10 original | November 11 recheck | Verified repository truth | Classification | Day 5 integration |
|---|---|---|---|---|---|
| DEF-001 | PostgreSQL API, session and worker integration absent | Unwired JsonRepository singleton and exactly eight missing interface methods | Documented Day 3/4 boundary. Native API binds JSON directly, no runtime storage selector, no PostgreSQL session adapter and standalone worker exits. See full endpoint matrix. | VERIFIED | Yes, for integration |
| DEF-002 | Ticket creation misses JSON triage, severity, approval and audit parity | PostgreSQL OPEN versus JSON PENDING_APPROVAL, raw description mandated | PostgreSQL NEW with one event, no AI or approval, requested LOW. JSON ASSIGNED_TO_IT with a pending approval and classifier escalation for synthetic privileged input. Neither validates category-specific keys. PostgreSQL redacts description, JSON retains it and redacts AI prompt. | VERIFIED | Yes |
| DEF-003 | PostgreSQL escalation intent targets requester instead of CTO | Requester-only OutboxNotification with catastrophic SLA claim | PostgreSQL correctly transitions to CRITICAL and records escalation history but creates requester IN_APP_ONLY Notification and queued NotificationJob. JSON creates CTO EMAIL_AND_IN_APP intent under mock transport. | VERIFIED | Yes |
| DEF-004 | Global OIDC subject uniqueness across issuers | Global uniqueness collision, possible multi-IdP DoS | P2002 with distinct issuer and same subject. Day 4 intentionally retains global subject uniqueness and resolves an exact issuer/subject pair. No account takeover shown. | REQUIRES OWNER DECISION | Conditional on multi-issuer scope |
| DEF-005 | History guards conflict with referential delete actions | Cascade deletes tickets/history on user deletion | Ticket cascades to protected history are rejected. Audit actor SET NULL is rejected by the audit UPDATE guard. Ticket, events and audit actor remain intact. | REQUIRES OWNER DECISION | Conditional on deletion contract |
| DEF-006 | Category-required fields missing from UI and API validation | Static React TicketSubmission ignores JSON Schema | Native ticket and assistant forms omit category-specific fields. Direct POST with empty AD payload returns 201. Catalog schema is an array of typed fields. | VERIFIED | Yes, for accepting parity of create inputs |
| DEF-007 | Proxy collapses client IP rate-limit bucket | Express req.ip and trust proxy | Native API keys on socket peer and does not consume X-Forwarded-For. With real loopback web proxy, distinct forwarded header values share one 250/minute bucket. Limiter retains seen keys. | VERIFIED | No |
| DEF-008 | Unauthenticated OIDC pending-state exhaustion | Unbounded pendingStates map and passive expiry only | 1,024 slots, five-minute expiry with pruning on begin. Actual login endpoint returns 503 at request 1,025 with simulated time windows, then accepts after expiry. | VERIFIED | No |
| DEF-009 | Existing localhost processes serve stale code | Port confusion involving Vite and Express | No listeners on default ports 3000/4000 at inspection. Historical stale-process observation remains historical. | NOT REPRODUCED | No |
| DEF-010 | Inline portal script and CSP/HSTS absent | React window.__INITIAL_STATE__ hydration requires Helmet nonce | Native inline script and separate portal.js coexist. HTTP /app has no CSP or HSTS and has DENY and nosniff. No exploit demonstrated. | VERIFIED | No |
| DEF-011 | Declared frameworks and unused scaffold diverge from runtime | Untyped Prisma metadata | Native start commands do not invoke Nest, Next, React, Redis/BullMQ or Tailwind. Next scaffold remains tracked. | VERIFIED | No |
| DEF-012 | Legacy Keycloak realm permits password grant, broad redirect and no PKCE enforcement | Mock AI and missing live model integration | Compose mounts older realm with direct access grants enabled, wildcard redirect and no PKCE S256 setting. Local Day 4 realm hardens these settings. | VERIFIED | No, blocks deployment of legacy blueprint |
| DEF-013 | Mock diagnostics labeling and hardcoded JSON year | Missing live AD sync | Network recommendation explicitly labels simulation and dryRun is true, while nested tool output lacks simulated marker. JSON year hardcodes 2026. Sparse valid legacy numbers collide, returning 500 and rolling back. | PARTIALLY VERIFIED | Numbering before migration acceptance |

### DEF-001

Source and passing isolated DB tests. Complete the common repository and session contract and wire a durable worker before enabling storage selection. Confidence: High for scoped evidence. Source at audited revision: `apps/api/src/app.ts:59-81`, `apps/api/src/postgres-repository.ts:176-220`, `apps/worker/src/main.ts:1-4`.

### DEF-002

Independent paired JSON and PostgreSQL probe. Port policy/workflow and response contract as a single atomic operation. Confirm privacy policy separately. Confidence: High for scoped evidence. Source at audited revision: `apps/api/src/app.ts:613-847`, `apps/api/src/postgres-repository.ts:134-219`, `packages/shared/src/index.ts:361-408`.

### DEF-003

Independent paired escalation probe and rollback/concurrency suite. Resolve active CTO routing and missing-recipient handling and assert durable intent, recipient/channel, retries, and rollback. Confidence: High for scoped evidence. Source at audited revision: `apps/api/src/app.ts:210-274`, `apps/api/src/postgres-repository.ts:156-175`, `apps/api/src/postgres-repository.ts:281-378`, `apps/api/src/queue.ts:48-61`.

### DEF-004

Disposable database identity collision. Retain current policy until multi-issuer account model is approved. Confidence: High for scoped evidence. Source at audited revision: `apps/api/prisma/schema.prisma:92-93`, `docs/security/ENTERPRISE_AUTHENTICATION.md:27-33`.

### DEF-005

Disposable database parent delete probes. Define retention/erasure then express approved FK and role privileges in a forward migration if necessary. Confidence: High for scoped evidence. Source at audited revision: `apps/api/prisma/schema.prisma:155-197`, `apps/api/prisma/schema.prisma:234-293`, `apps/api/prisma/migrations/20261110000000_transactional_foundation/migration.sql:12-23`.

### DEF-006

Independent JSON API and template inspection. Validate by resolved category in both stores and render field-specific errors and reset or restore keyed state when switching categories. Confidence: High for scoped evidence. Source at audited revision: `apps/api/src/store.ts:415-422`, `apps/web/src/server.ts:292-311`, `apps/web/src/server.ts:711-727`, `apps/web/public/portal.js:41-44`, `packages/shared/src/index.ts:391-404`.

### DEF-007

Independent real loopback proxy HTTP probe. Identify clients only at an authenticated or explicitly trusted hop, bound limiter memory and isolate login limits. Confidence: High for scoped evidence. Source at audited revision: `apps/api/src/app.ts:277-282`, `apps/api/src/app.ts:311-324`, `apps/web/src/server.ts:904-923`.

### DEF-008

Independent bounded synthetic issuer HTTP probe with accelerated clock. Add dedicated initiation budgets and protect shared capacity without weakening one-time state or browser binding. Confidence: High for scoped evidence. Source at audited revision: `apps/api/src/enterprise-auth.ts:209-247`, `apps/api/src/app.ts:402-410`.

### DEF-009

Read-only socket inspection and HTTP requests. Include a non-secret runtime revision identifier and inspect process ownership during future live diagnostics. Confidence: High for listener observation, historical revision unverified. Source at audited revision: `apps/api/src/main.ts:4-9`, `apps/web/src/server.ts:934-948`.

### DEF-010

Independent HTTP header and markup probe. Extract inline handlers/script or use reviewed nonces, verify strict CSP with Chromium, and apply HSTS at approved HTTPS termination. Confidence: High for scoped evidence. Source at audited revision: `apps/web/src/server.ts:368-409`, `apps/web/src/server.ts:864-869`, `apps/web/src/server.ts:926-932`.

### DEF-011

Source imports, start/build commands and module verification. Document actual topology. Review dependency and scaffold removal separately. Confidence: High for scoped evidence. Source at audited revision: `package.json:15-55`, `apps/web/app/page.tsx`, `apps/web/src/server.ts:872-875`.

### DEF-012

Configuration inspection only. Update deployment blueprint and verify against an approved disposable Keycloak deployment before production. Confidence: High for scoped evidence. Source at audited revision: `infra/docker-compose.yml:37-52`, `infra/keycloak/upstra-enterprise-realm.json:20-30`, `infra/keycloak/aiit-local-realm.json:15-29`.

### DEF-013

Independent diagnostic and sparse fixture probes. Use UTC-year display and monotonic allocation compatible with legacy suffixes. Label machine-readable diagnostics explicitly. Confidence: High for scoped evidence. Source at audited revision: `packages/connectors/src/index.ts:291-303`, `packages/connectors/src/index.ts:565-582`, `apps/api/src/app.ts:626-630`, `apps/api/src/store.ts:156-159`.

### CODEX-AUDIT-001

**VERIFIED.** With the fixture CTO disabled, the live JSON escalation path still returns 200 and creates an EMAIL_AND_IN_APP mock intent addressed to that account. The lookup filters role only at `apps/api/src/app.ts:261-271`. This is a distinct finding in the current JSON path and belongs with recipient-parity remediation. No email delivery was measured. [Probe output](evidence/independent-probes.jsonl)
