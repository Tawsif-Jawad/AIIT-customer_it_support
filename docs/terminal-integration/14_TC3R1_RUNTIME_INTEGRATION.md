# TC-3R.1 Gemini schema remediation and runtime integration

Branch `codex/aiit-tc3r1`, started from `f6037b7bd647b8b87fbba7a8bd830badaa2c0419` (TC-3R final) in the worktree `~/.codex/worktrees/aiit-tc1/Cutomer_IT_Support_System`. The planned move into `~/Documents/Work/AIIT` was declined by the owner, so historical paths stay valid. No live or paid provider request was sent during TC-3R.1. **External provider requests: 0.**

## Verdicts

| Area | Verdict | Basis |
|---|---|---|
| Gemini schema contract | PASS | One canonical spec generates the wire schema and the strict validator; digest pinned |
| Local validation diagnostics | PASS | Stage, contract version, schema digest, code, safe path, expected type, issue count, finish reason, correlation, size and tokens |
| Runtime Gemini integration | PASS (mocked) | Ask AIIT intake, agent results, approvals, comments and transitions drive the provider abstraction |
| Durable troubleshooting sessions | PASS | Event-sourced in existing `TicketEvent` rows, JSON and PostgreSQL, restart recovery |
| Mocked end-to-end provider workflow | PASS | Scenarios A–J, macOS and Ubuntu |
| Live structured-output compatibility | NOT VERIFIED | No live request authorized |
| Live Gemini troubleshooting | NOT VERIFIED | No live request authorized |
| Autonomous diagnostics | PARTIAL | Genuine native diagnostics dispatched from mocked decisions; live reasoning unverified |
| Approved repairs | PASS (fixture) | Disposable cache cleanup held for IT approval, executed, independently verified on macOS and Ubuntu |
| Security policy enforcement | PASS | Model-independent policy, schema, registry and engine checks |
| PostgreSQL notification completeness | PASS | 12 intents delivered through the mock mail worker |
| macOS native execution | PASS | Darwin host, genuine commands |
| Ubuntu native execution | PASS | Ubuntu 24.04.5 ARM64 guest restored from `ready` |
| Windows native execution | BLOCKED | Unchanged; no provisioning attempted |
| TC-3R.1 engineering readiness | PASS | Definition of done met with mocked reasoning |
| TC-3 overall completion | PARTIAL | Live compatibility and live runtime pending |
| TC-4 entry readiness | NOT VERIFIED | TC-4 not started; requires live acceptance and Windows |
| Production readiness | NOT VERIFIED | Fixture-only infrastructure |

## Structured-output investigation

**Confirmed findings**

1. The journaled Variant A schema digest `fb4881…872b` equals the digest of `responseJsonSchema` built by `geminiPayload(..., originalWireSchema)` at `f6037b7`, so the evidence corresponds to this code.
2. Variant A passed every transport stage before local validation: HTTP 200, envelope parse, one candidate, `finishReason` STOP, token bounds, and JSON parsing. `LOCAL_SCHEMA_INVALID` is only returned after `JSON.parse` succeeds. The failure is therefore confined to `modelProposalSchema`.
3. The Variant A wire schema is strictly weaker than the local schema in five ways, each demonstrated by `tests/ai-decision-contract.test.ts`: free-form runbook `id`/`version` strings (local `UNKNOWN_RUNBOOK`), no recommendation/runbook coupling (`CONTRADICTORY_RECOMMENDATION`, including REVIEW with `runbook=null`), no runbook/category coupling (`RUNBOOK_CATEGORY_MISMATCH`), and no non-empty explanation rule. Google's structured-output documentation states that `minLength`/`maxLength` are stripped and that values must be validated by the application ([structured output](https://ai.google.dev/gemini-api/docs/structured-output)).
4. The runner discarded the response text and recorded no field-level metadata, so the rule that fired cannot be recovered.

**Hypotheses (not confirmed).** For the mailbox case (expected REVIEW with `synthetic.mailbox.provision@1.0.0`), the most likely triggers are a REVIEW/ESCALATE recommendation without the matching runbook, or a runbook paired with the `email-provisioning` category. Enum, type, required and `additionalProperties` violations are unlikely under constrained decoding but were not observed either way.

## Corrections

- `packages/shared/src/ai-decision-contract.ts` defines contract `aiit-troubleshoot-decision-v1` once. The wire schema uses only `type`, `enum`, `properties`, `required`, `additionalProperties`, `anyOf`, `items`, `maxItems`, `minimum`, `maximum` and `description`. Runbook id and version are a single `runbookRef` enum (`id@version`), so an unknown pair cannot be decoded. Schema digest `5c00d8a553bcb017aafb5e7e7f4290b4e421a35bce1883d537c86c393438e847`.
- Rules the provider cannot express are enforced locally after parsing: string bounds, stage agreement, action/runbook kind, CLARIFY/ESCALATE payloads, interpretation presence, `verificationRequired` for repairs, parameter ownership and uniqueness, and an `UNAUTHORIZED_FIELD` code for approval, privilege, target or command keys.
- The shared transport (`packages/shared/src/gemini-transport.ts`) now classifies `EMPTY_CANDIDATE`, `MULTIPLE_CANDIDATES`, `TRUNCATED` (MAX_TOKENS), `PROVIDER_REFUSAL` (finish or prompt block), `NON_STOP_FINISH`, `MALFORMED_JSON` and billing preconditions, and returns value-free `validation` diagnostics. The legacy evaluation runner keeps its failure codes and now journals these diagnostics, with a value-free response outline for its fictional pack.

Diagnostics never contain values, unknown key names, prompts or terminal output. Example: `{"stage":"SCHEMA","contractVersion":"aiit-troubleshoot-decision-v1","schemaDigest":"5c00…","issueCount":1,"issues":[{"code":"UNAUTHORIZED_FIELD","path":"$.<unexpected-key>"}]}`.

## Runtime architecture

```
Ask AIIT ticket ─► orchestrator (policy precheck) ─► commit PLANNING intent ─► [after commit] provider.decide()
   ▲                                                                                  │ mocked or live Gemini, same path
   │                                                                                  ▼
employee confirm / IT / CTO ◄─ verification job ◄─ repair ◄─ approval ◄─ policy ◄─ strict contract
                                         ▲                                     │
                                         └── agent result ─► EVIDENCE_INTERPRETATION ─► provider.decide()
```

- `apps/api/src/troubleshooting-provider.ts`: `MOCKED_GEMINI` and `LIVE_GEMINI` use one `createGeminiDecisionProvider` path (payload, bounded transport, envelope checks, strict validator). Only the fetcher differs. Live mode is constructed only with `AIIT_AI_RUNTIME_MODE=live_gemini`, `AIIT_GEMINI_LIVE_AUTHORIZED=true`, an authorization reference, a key, model `gemini-3.5-flash-lite` and a budget of 1–20, outside `NODE_ENV=test`. The default is deterministic.
- `apps/api/src/troubleshooting-orchestrator.ts`: provider calls run after the request transaction commits its intent and with no database transaction or JSON lease held; the decision is applied in a fresh transaction after a staleness check. This keeps the PostgreSQL 15 s serializable transaction and the JSON lease short and makes a lost result detectable.
- Deterministic mode is unchanged when no runtime provider is configured.

### Session state machine

`PROBLEM_RECEIVED → PLANNING → (CLARIFICATION_REQUIRED → PLANNING) → DIAGNOSTIC_PROPOSED → DIAGNOSTIC_QUEUED → DIAGNOSTIC_RUNNING → DIAGNOSTIC_COMPLETED → EVIDENCE_INTERPRETATION → REPAIR_PROPOSED → APPROVAL_REQUIRED → REPAIR_QUEUED → REPAIR_RUNNING → VERIFICATION_PENDING → EMPLOYEE_CONFIRMATION_PENDING → RESOLVED`, with terminal `ESCALATED`, `REVIEW_REQUIRED`, `FAILED` and `CANCELLED`. Each transition appends an `AI_TROUBLESHOOT_<STATE>` ticket event whose metadata holds the session snapshot: identity, ticket, authorized device, planning mode and fallback reason, model request count, diagnostic and repair attempts, runbook versions, job and approval references, verification evidence, correlation IDs, sanitized validation failures, timestamps and failure reason. No new table or migration. PostgreSQL now loads ticket events for approval, transition, comment and CTO-escalation requests. Employees see the state and explanation only.

Limits: 4 model requests, 2 diagnostics, 1 repair and 1 clarification per session; confidence below 0.7 escalates.

## Model-independent policy

The backend decides requester, device (requester's own, same SBU, online, not revoked or stopped; never model-chosen), SBU, platform, catalogue membership, category fit, registry eligibility, risk, approval and execution. Rejections include `EMERGENCY_STOP`, `LOW_CONFIDENCE`, `SEVERITY_FLOOR`, `TICKET_HANDOFF`, `CATEGORY_MISMATCH`, `RUNBOOK_CATEGORY_MISMATCH`, `RUNBOOK_NOT_ELIGIBLE`, `DEVICE_NOT_AUTHORIZED`, `PLATFORM_UNSUPPORTED`, `DIAGNOSTIC_LIMIT`, `REPAIR_WITHOUT_EVIDENCE`, `UNTRUSTED_EVIDENCE` (injection-flagged output), `REPAIR_NOT_JUSTIFIED`, `REPAIR_LIMIT`, `REPEATED_OPERATION` and `INVALID_PARAMETER`. `createExecutionJob` repeats the RBAC, emergency stop, revocation, cross-SBU, registry, parameter, concurrency and approval checks. Repairs always pass the existing approval binding. Resolution comes only from an independent verification job, never from model text. The four remediation guards are shared with the deterministic planner in `troubleshooting-policy.ts`.

Provider requests carry no device ID, hostname, ticket number or name. Text and output are redacted of credentials, emails, URLs, MAC and IP addresses, home paths, hostnames and identifiers, stripped of injection phrases and bounded (title 200, description 1,500, evidence 1,200 characters; request 12 KiB).

Fallback: only an intake availability failure (timeout, quota, billing, authentication, unavailable, transport, budget) may queue one LOW-risk read-only deterministic diagnostic, recorded as `DETERMINISTIC_FALLBACK` with its reason and routed to IT. Invalid output, schema rejection, low confidence, unsafe proposals and interpretation-stage failures escalate.

## Evidence

Reasoning is fixture-scripted (`MOCKED_GEMINI`); commands, exit codes and file effects are genuine.

| Scenario | macOS ([evidence](evidence/tc3r1-macos.jsonl)) | Ubuntu ([evidence](evidence/tc3r1-ubuntu.jsonl)) |
|---|---|---|
| A DNS diagnostic | `scutil --dns` SUCCEEDED, 2 model requests, routed to IT | `getent hosts localhost` SUCCEEDED, interpretation HEALTHY |
| B approved cleanup | Held, fixture present, approved, removed, `diag.system.disk_storage` verified | Same on the guest, checked over the console |
| C refused TCP | FAILED `ECONNREFUSED`, FAULT_CONFIRMED, not resolved | FAILED exit 1, ASSIGNED_TO_IT |
| D unsafe responses | 9 cases plus foreign device and emergency stop, 0 jobs | — |
| E prompt injection | Flagged and stripped, repair refused | — |
| F provider failures | 10 failure classes; fallback only for availability failures | — |
| G restart | Lost model result and interrupted repair → REVIEW_REQUIRED, no repeat, approval not reusable | PostgreSQL restart variant in the notification suite |
| H confirmation | Only the requester closes; session RESOLVED | Closed by requester, RESOLVED |
| I escalation | IT, then CTO with notice | — |
| J concurrency | Two devices, two SBUs, replayed completion causes no model request | Ubuntu guest and macOS host concurrently |

The Ubuntu run used `scripts/terminal-integration/tc3r1-ubuntu-acceptance.ts` with a disposable PostgreSQL API on port 44010 and the existing agent-only relay (`AIIT_TC2R_UPSTREAM_PORT=44010`), because an unrelated existing API already held port 44000. Both fixture identities were revoked, the guest was powered off and the `ready` snapshot remains.

### PostgreSQL notification acceptance

`tests/tc3r1-postgres.test.ts` delivered every intent through the mock mail worker with correct recipient and ticket: device check queued, diagnostic completed, diagnostic failed, approval request (new, to the SBU IT approver), approval granted, approval rejected, repair completed, repair failed (symlinked cache, private file preserved), confirmation request, explicit employee confirmation, IT escalation (requester and assignee) and CTO escalation. Competing approvals produced one 200, one 409, one granted notice and one approval audit. No duplicate intents. A PostgreSQL restart during an outstanding provider request marked the session REVIEW_REQUIRED, the late result was discarded, and no request was repeated.

## Regression

Environment: macOS 26.5.2 arm64, Node 26.8.1, PostgreSQL via Homebrew `initdb`, `LC_ALL=C TMPDIR=/tmp NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock`.

| Command | Result |
|---|---|
| `npm run build` (typecheck + verify-types) | pass |
| `npm run lint` | pass |
| `DATABASE_URL=<placeholder> npm run db:validate` | schema valid (the command needs `DATABASE_URL` set; schema unchanged) |
| `node --test --test-concurrency=1 tests/*.test.ts` | 350 passed, 0 failed, 0 skipped (baseline 333 + 17 new) |
| focused terminal, AI and runtime suite | 49 passed |
| `npm run test:security` | 55 passed |
| PostgreSQL suite + `tc3r1-postgres` with `DB_REQUIRED=true` | 60 passed |
| `AIIT_E2E_PORT=44179 npx playwright test --trace off` | 33 passed, 7 skipped (PostgreSQL-only specs, unchanged reasons) |
| `AIIT_E2E_POSTGRES=true npx playwright test audit.spec.ts oidc.spec.ts --trace off` | 23 passed |
| macOS native (`tests/tc3r1-runtime.test.ts`) | 10 passed |
| Ubuntu native (`tc3r1-ubuntu-acceptance.ts`) | A, B+H, C, J passed |

## Proposed minimal live validation (not authorized, not executed)

**Stage A, schema compatibility, 1 request.** Model `gemini-3.5-flash-lite`, Free Tier only. Payload: the fictional intake request in [tc3r1-stage-a-request.json](evidence/tc3r1-stage-a-request.json) (4,977 bytes, SHA-256 `4a360b9a…5c23`, schema digest `5c00d8a5…e847`, about 1,500 input tokens). `maxOutputTokens` 1,024, `candidateCount` 1, temperature 0, thinking MINIMAL, 30 s timeout, request cap 6 KiB, input-token bound 2,500, zero retries. Expected: a decision that passes `validateDecision(…, 'INTAKE')`, preferably RUN_DIAGNOSTIC `diag.network.dns_resolution@1.0.0` or CLARIFY. Acceptance is local validation success; the action itself is not scored. Record only the transport metadata and diagnostics; the response outline is allowed because the input is fictional. Cost ceiling USD 0 (equivalent paid estimate under USD 0.002). Stop on any non-200, model or project mismatch, quota or billing change, validation failure, timeout or request cap. Before execution, verify in AI Studio that the model is listed, the project is Free Tier, quota is unused and billing state is unchanged; if any of these cannot be verified, stay blocked. If Stage A fails, the sanitized diagnostics identify the rule; fix and request a new authorization rather than retrying.

**Stage B, genuine runtime acceptance, budget 4 requests (2 expected).** Only after Stage A passes. Run `AIIT_AI_RUNTIME_MODE=live_gemini` with `AIIT_GEMINI_MAX_REQUESTS=4` against the isolated Ubuntu `ready` guest or a disposable macOS cache fixture: employee DNS or disposable-cache request → live intake decision → approved native diagnostic → sanitized evidence → live interpretation (repair proposal or escalation) → independent policy → approval (for cleanup) → repair → independent verification. Expected requests: 2 per path; the cap of 4 allows one clarification. Stage A requests do not count as runtime validation.

## Remaining requirements and limitations

- Windows: native validation blocked by the existing TPM, Secure Boot, media and licensing prerequisites. No provisioning was attempted.
- TC-4 entry needs Stage A and Stage B passes, Windows acceptance, reviewed independent labels for the fresh candidates in `docs/ai/TC3R_INDEPENDENT_REVIEW.md` (still pending; no labels were invented), and owner workflow acceptance.
- Startup recovery marks every pending provider request for review, which assumes a single API instance per store.
- The troubleshooting catalogue maps the disposable cache cleanup to the internet-connectivity and Outlook categories, because there is no storage intake category.
- The browser portal shows the session state through the ticket API; no new UI was added.
- SOCC, its bridge and the Ubuntu `ready` snapshot were not modified.
- Owner acceptance: pending.
