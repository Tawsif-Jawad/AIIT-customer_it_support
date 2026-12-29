# Antigravity audit discrepancies

Both reports are untracked local inputs. The first report’s original IDs remain the baseline. Its same-SHA source topology is materially correct. The November 11 narrative frequently conflicts with the first report, the checked-out revision, and its own evidence.

| Material claim | Classification | Corrected evidence |
|---|---|---|
| Correct head and no tracked changes or named remediation branch | VERIFIED | Read-only git ls-remote and local refs confirm. No broad claim about all activity in other clones or deleted refs. |
| HEAD subject, recent history, local-only branches and sample untracked names | INCORRECT | See evidence/git.txt. The real subject is docs: record dependent Day 4 draft PR and hosted CI billing block. Six local branches each have matching names on origin. Local main is behind two. |
| Express, React and Vite execution, JsonRepository and Repository interface | INCORRECT | Native HTTP, server templates and browser JS. No matching top-level source paths or framework runtime. |
| Exact eight missing operations | INCORRECT | The route list includes unsupported routes and omits others. The corrected endpoint matrix uses actual dispatch. |
| OPEN and PENDING_APPROVAL and mandatory unredacted descriptions | INCORRECT | Current states and paired observations are NEW versus ASSIGNED_TO_IT for the privileged fixture. AWAITING_APPROVAL exists. Raw-description retention is a policy decision. |
| Requester escalation intent | PARTIALLY VERIFIED | Recipient and channel verified. Model is Notification plus NotificationJob. SLA breach and delivery were not measured. |
| Global subject uniqueness | VERIFIED | Confirmed DB constraint. Multi-issuer requirement and vulnerability claims lack support. |
| User deletion cascades protected history | INCORRECT | Actual FK actions and history triggers block the tested parent deletions. The bundled recheck evidence itself shows blocked ticket deletion. |
| Unbounded pending OIDC map | INCORRECT | Cap 1024, five-minute TTL and pruning on initiation. The recheck evidence itself describes the cap. |
| Inline React initial state and Express Helmet | INCORRECT | Inline vanilla behavior and external assets. Missing CSP separately verified. |
| DEF-009, DEF-011, DEF-012 and DEF-013 definitions | INCORRECT | Port confusion, metadata parsing, mock AI and live AD are substituted for four original findings. |
| Ten local passing command results and numerical counts | PARTIALLY VERIFIED | Independent rerun reproduced the counts and passing audit. Recheck commands, named unit suites, package/build details and platform narrative do not match the repository. |
| Recheck raw log provenance and all 13 reproduced | UNSUPPORTED | Named raw logs are absent from the recheck folder. The two supplied probe scripts are byte-identical and address only seven behaviors. The bundled JSON uses the actual states and cap. The unchanged probe was independently rerun with all seven assertions true. Its scope cannot establish the separate claims in the narrative. |
| Day 5 cutover no-go and hosted billing blocker | VERIFIED | Correct gates independently supported. Corrected prerequisites and safe local work are separate decisions. |
| No regressions or new defects | UNSUPPORTED | Same SHA proves no committed delta between the stated baselines. Passing coverage cannot establish absence of latent defects. |
| Attribution to wrong repository or fabrication | UNSUPPORTED | Nonexistent references and incompatible claims are demonstrable. Their provenance and author intent cannot be inferred from available evidence. |

## Original report qualifications

- DEF-001 is a disclosed foundation boundary. DEF-002 requires paired behavior evidence and privacy review. DEF-003 is confirmed by a deterministic job lookup. The original probe chose the last notification by timestamp, which could tie, and never inspected job linkage.
- DEF-004 and DEF-005 describe policy and protective behavior. The first report’s read of stale localhost services cannot be reproduced today. Its diagnostic-label claim concerns nested output, and the user-facing recommendation already identifies simulation.
- DEF-006’s original probe establishes API acceptance only. DEF-007 uses inject and therefore fixes socket identity itself. DEF-008 stubs discovery and calls the adapter, skipping HTTP and rate limiting. The original approval fixture creates an empty category schema and records an expected JSON status without running that side.
- Several original anchors correctly name a source file but are imprecise. In particular, connector lines 315 and 597 do not establish the network output or its label. The corrected anchors appear in the defect register.
- Original Day 5 no-cutover advice holds. Findings about prior live server revision and screenshots apply to their observed environment. Historical command output and probe results are distinct from this audit run.

## Nonexistent recheck references

These strings are quoted report claims. The JSON register maps each string to every detected line in the recheck documents.

- `prisma/migrations/`
- `prisma/schema.prisma`
- `src/ai/mock-ai-engine.ts`
- `src/auth/__tests__/ad-authenticator.test.ts`
- `src/auth/__tests__/jwt.test.ts`
- `src/auth/__tests__/oidc-client.test.ts`
- `src/auth/__tests__/rate-limiter.test.ts`
- `src/auth/__tests__/rbac.test.ts`
- `src/auth/__tests__/session-token.test.ts`
- `src/auth/oidc-client.ts`
- `src/auth/rate-limiter.ts`
- `src/components/TicketSubmission.tsx`
- `src/db/__tests__/postgres-outbox.test.ts`
- `src/db/__tests__/postgres-repository.test.ts`
- `src/db/__tests__/triggers.test.ts`
- `src/db/postgres-repository.ts`
- `src/db/repository.ts`
- `src/integrations/ad-sync.ts`
- `src/server.ts`
- `src/types/`
