# Milestone 9C — native terminal integration into the AIIT candidate

1 December 2026 · local branches only (not pushed, not merged) · no native repair, office restart or boot activation

**The four Milestone 9B contracts are integrated into Codex's current AIIT candidate, and two 9B defects are fixed.** The candidate is Codex's Stage 5 head `318e88c`. Two of the four 9B commits were already on it, so only the other two were cherry-picked, and both applied cleanly. The 9B migration was renamed so it runs after the Stage 5 mailbox migrations. The transient `PERSISTENCE_FAILURE` (409) is reproduced and explained: an agent heartbeat aborts a concurrent terminal write under Serializable isolation. A bounded retry, limited to terminal writes and to serialization failures, removes it. The `free -m` card-redaction false positive is fixed. The full local regression passes: AIIT 377/377, PostgreSQL 59/59, security 55/55, Playwright 62 checks and SOCC 50/50 and 52/52. Native acceptance and production readiness stay **PENDING**. No candidate guest image was built or booted, and no native step was run against this candidate.

## 1. Candidate and exact source

| | Commit | Where |
|---|---|---|
| **Integrated candidate (AIIT)** | **`c2de2e830852a617b771fe8fab1a5c5d0c16722a`** (code). The report commit on top changes only docs. | branch `claude/m9c-integration`, worktree `~/Documents/Work/aiit-m9c-integration` |
| Base: Codex Stage 5 candidate | `318e88cca9835fc417da9253812bbf6676001f6e` (code `b10d3e8`) | branch `codex/aiit-stage5-mime` (Codex worktree `~/.codex/worktrees/aiit-core-final`, untouched) |
| 9B tested AIIT | `e10884675cb4f54259254bf80b5e65eb597f28b6`, report head `c5fc30f` | `claude/m9b-native-terminal`, `~/Documents/Work/aiit-m9b-native` |
| **SOCC for this candidate** | **`f5878291e3022d2989be7d8e09f7964e34c9abe0`** | branch `claude/m9c-integration` in `~/Documents/Work/socc-m9c-integration` (same commit as 9B). It is the accepted SOCC `33c096a` plus the five 9B commits, which only add files under `live-lab/endpoint/`. |
| Accepted launcher pair (unchanged) | AIIT `5c6973b`, SOCC `33c096a` | 8/8 historical PASS stays attached to that pair only |

Runtime: Node 26.8.1, pnpm lockfile unchanged (`7b40605c…0c71`), PostgreSQL 18.6, Prisma 6.19.3. Prisma schema SHA-256 at the candidate: `1ef9d00c65d951d2d91bf5675083d878c109518565425ca1515def6cd2464739`.

Note on the other unified branch: `unified-aiit-5f005e1` (AIIT `5f005e1`, the Antigravity source-review pair) merges `e108846` onto Stage 2 `f66d94a`. It predates Stages 3 to 5, so it is not the current candidate and was not used as a base.

## 2. Commit inventory

What the candidate already had (Phase A):

| 9B commit | Candidate equivalent | Status |
|---|---|---|
| `24e6d42` signed envelope foundation | `5c80a1d` (Stage 4) | Already integrated. Same patch. All files byte-identical to `e108846`. |
| `fa4349e` OIDC machine-agent gate | `6ff5724` (Stage 4) | Already integrated. Same patch. Not cherry-picked again. |
| `4074471` process diagnostic, pilot adapter, autonomous authorization | — | **Missing.** Cherry-picked. |
| `e108846` cancellation and revocation settlement | — | **Missing.** Cherry-picked. |

Commits added on `claude/m9c-integration` (oldest first):

| Commit | Summary | Files |
|---|---|---|
| `823e0d2` | cherry-pick of `4074471`. `schema.prisma` auto-merged with the Stage 3/5 mailbox models. No conflicts. | 13 files, +1125/−26 |
| `83f592b` | cherry-pick of `e108846` | `terminal-service.ts`, `terminal-native-endpoint.test.ts` |
| `bdb639d` | Renames migration `20261201000100_terminal_autonomous_authorization` → `20261201110000_…`, so it applies after `20261201090000_inbound_mail` and `20261201100000_inbound_mail_thread_key`. SQL unchanged. | 1 rename |
| `f1440b4` | Bounded replay of PostgreSQL serialization aborts on terminal writes; live output published only after commit; regression tests | `app.ts`, `postgres-store.ts`, `store.ts`, `terminal-service.ts`, `tests/m9c-persistence-contention.test.ts` |
| `c2de2e8` | Card redaction no longer joins aligned numeric columns | `packages/shared/src/index.ts`, `terminal-contracts.ts`, `tests/m9c-sanitizer.test.ts` |
| (report commit) | This report, the Antigravity handover and regression logs | `docs/development-reports/native-terminal-9c-integration/` |

After the cherry-picks, every terminal file (`terminal-service.ts`, `app.ts` terminal routes, `postgres-store.ts`, `device-agent.ts`, `command-registry.ts`, `terminal-contracts.ts`, `agent-envelope.ts`, `cleanup-pilot-manifest.ts`, the migration SQL) is byte-identical to the 9B tested source `e108846`. The only differences come from Stage 3 to 5 work in unrelated files. Codex can reproduce the integration with `git cherry-pick -x 4074471 e108846` onto `318e88c`, followed by `bdb639d`, `f1440b4` and `c2de2e8`.

### Agent bundle identity

The SOCC image builder bundles 7 AIIT files. Their tree digest, computed the same way as `build_endpoint_image.py`:

| AIIT source | Agent bundle tree SHA-256 |
|---|---|
| `4074471` (9B run 1 guest) and `e108846` (9B final guest) | `4f21378d5c1103f227dc4dbec5d120940f3a7f7a41838f9f29e9aae1874f8114` |
| `f1440b4` (candidate before the sanitizer fix) | `4f21378d…8114`, identical |
| **`c2de2e8` and later (candidate)** | **`70e61bb252c9791523262c1258b6ab19e1ea4919cea3a7a9e759a387c4209f3f`**. The sanitizer fix changes `index.ts` and `terminal-contracts.ts`. |

The guest initramfs also embeds the AIIT commit SHA (`BUNDLE.json`). So **any** candidate commit yields a new initramfs digest, and the 9B digest `a77b49fe…f677` is only reproducible at `e108846`. The candidate guest digest is **pending**: building it needs the Alpine package downloads, which this session did not do.

## 3. Migrations and Prisma

- `npm run db:validate` and `npm run db:generate` passed. The client was regenerated in the worktree's own `node_modules` (an APFS clone of Codex's Stage 5 install; same lockfile).
- Fresh chain plus upgrade-from-init plus Prisma parity: `tests/database.test.ts` on disposable PostgreSQL (see regression).
- **Stage 5 → candidate upgrade** on a disposable cluster: Stage 5 migrations from `318e88c` were deployed, a row was inserted, the candidate's migrations were deployed, and `prisma migrate diff --exit-code` showed no drift. A rerun was a no-op. Log: `evidence/regression/migration-upgrade.log`. **PASS:** 23 → 24 migrations, row preserved, no drift.
- Consequence of the rename: a database that already applied the 9B name `20261201000100_…` (only the disposable 9B lab database) cannot be upgraded in place. Recreate it. No shared or office database ever had it.

## 4. Defects (Phase C)

### 4.1 PostgreSQL `PERSISTENCE_FAILURE` (409): root cause, fix and proof

**Cause.** Each API request runs in one `Serializable` transaction. The agent heartbeat (about every 2 seconds in the 9B lab) updates the `ManagedDevice` row. A concurrent terminal write that read that row, such as `POST …/autonomous-authorizations/:id/run`, forms an rw-dependency cycle with it, and PostgreSQL aborts one side with SQLSTATE 40001 (Prisma `P2034`). The store mapped that to `PERSISTENCE_CONFLICT`, so the route returned 409 and committed nothing. The 9B gateway audit also shows **11 `409`s on `/api/terminal/agent/jobs/:id/output`** among 9,271 forwarded requests, which most likely have the same cause. The gateway does not record response bodies, so this is an inference.

**Reproduced.** The new test overlaps each autonomous run with 8 heartbeats on disposable PostgreSQL. Before the fix, round 2 returned `409 PERSISTENCE_FAILURE`. After the fix, three runs produced 26 to 30 serialization aborts each, all absorbed, with zero 409s.

**Fix (`f1440b4`).**
- The PostgreSQL store reports only serialization failures and deadlocks (`P2034`, raw `40001`/`40P01`) as `PERSISTENCE_CONFLICT_RETRYABLE`. Unique violations (`P2002`) and missing rows (`P2025`) remain `PERSISTENCE_CONFLICT` and are **never** replayed: they can be genuine duplicates.
- Only `POST /api/terminal/*` is replayed, at most **3 attempts in total**, with a 10–34 ms jittered backoff. Each attempt opens a new transaction on a fresh snapshot and re-runs the whole handler. That re-checks authentication, agent credentials and nonce, authorization status, window, revocation, generation, budgets, the in-flight check and idempotency keys. The buffered response (status, headers, body) is reset, so an aborted attempt's output, such as a signed envelope, a rotated credential or a job ID, is never sent. The client still receives `409` when attempts run out.
- Live terminal output (`emitChunk`) was the only in-memory side effect in terminal handlers, and it is now published **after commit**. Before this change, a rolled-back request could already publish output, or a premature completion event, for a job that never existed.
- All other routes keep the existing single-attempt contract.

**No duplicates.** PostgreSQL rolls back the whole aborted attempt (job, approval, reservation, audit, outbox and replay-nonce rows), so a replay is equivalent to a client retry that cannot race itself. Tests (`tests/m9c-persistence-contention.test.ts`):
1. Three autonomous runs, each overlapped by heartbeats during start, dry run and eviction: 3 dry runs plus 3 evictions, all `SUCCEEDED`, `usedExecutions=3`, `usedDryRuns=3`, 6 reservations each `CONSUMED`, one reservation per job, one authorization, one approval and three `AUTONOMOUS_REPAIR_STARTED` audits. The cache ended empty, with exactly the expired entries removed.
2. Fault injection runs the real handler, then aborts its transaction. Two aborts then success gives one job, one audit and one "created" output line (sequence 1). Persistent aborts give exactly 3 attempts, then 409, with nothing written. `P2002` gives 1 attempt. `POST /api/tickets` gives 1 attempt and no ticket. An agent claim aborted after signing an envelope returns only the committed envelope; the job records one dispatch attempt; the envelope verifies, executes once, and the settled job is never re-dispatched.

### 4.2 Diagnostic sanitizer false positive (`c2de2e8`)

The card pattern `\b(?:\d[ -]*?){13,16}\b` accepted any run of spaces between digits. As a result the `free -m` row in the 9B `cpu_memory` evidence became `Mem: [REDACTED_CARD] 295`. The new pattern matches contiguous 13–16 digits, or the printed groupings 4-4-4-(1..4) and 4-6-(4..5) with one consistent space or hyphen. It is applied in both the agent/server output sanitizer and `redactSensitiveData`. Tests check that `free`, `df` and `ps` output pass through unchanged, and that Visa/Amex numbers (contiguous, spaced, hyphenated) are still redacted. **Trade-off:** a card written with non-standard grouping (for example `41 11 11 11…`) is no longer redacted. Secret, token, private-key and AWS-key redaction is unchanged. This change alters the agent bundle (§2).

### 4.3 Gateway audit volume (assessed, not changed)

From the 9B hash-chained launcher and gateway audit: **9,431 records over 5 h 09 min. 9,079 of them (96.3 %) are successful heartbeats**, about 29 per minute per endpoint. The other 352 are boots, attestations, bindings, guest operations, 56 claims, 56 completions, 72 output posts, 11 TLS rejections and 25 denials. AIIT itself writes no `AuditLog` row per heartbeat.

Recommendation for a separately reviewed SOCC change: keep every non-heartbeat record and every non-200 heartbeat individually. Replace successful heartbeats with a chained summary record every N minutes (count, first and last timestamp, status histogram, `prev` hash). Every request stays accounted for, the hash chain is unchanged, and volume falls by about 95 %. Not implemented here, because the gateway is SOCC code that belongs to the independent acceptance scope.

### 4.4 Containment races and authorization replay (reviewed)

| Item | Finding |
|---|---|
| Authorization replay | `REVOKED`/`REJECTED` never return to `ACTIVE`: activation happens only from `PENDING_APPROVAL` on the bound approval's decision, and the gate re-checks `ACTIVE`, the terms hash, approval `APPROVED` with matching `termsHash`, window, emergency stop, device revocation and binding before **every** dispatch. Evidence `run-after-revocation.json` shows 403 after revocation. The new retry re-evaluates all of this per attempt. **No defect.** |
| Approval self-activation | `approverId !== requestedById` is enforced, and the CTO role is required. **No defect.** |
| Budget races | Serializable plus a generation fence on authorization updates. Reservations are per job. Cancel and revoke settle `RELEASED` (undispatched) or `UNCERTAIN` (dispatched; budget retained). **No defect.** A generation-fence violation surfaces as 503 rather than 409, which is harmless because Serializable aborts first in practice. |
| Boot binding | **Residual risk.** `terms.bootAttestation` (bootId, initramfs, cert fingerprint) is recorded and hashed, but AIIT does not compare it with the presenting connection. Binding is enforced transitively by the SOCC gateway: device ID pinned to the boot certificate, and a new boot needs re-enrollment and a new device ID, which fails the gate. An agent credential used outside the gateway would not be boot-checked. Recommendation: the gateway forwards a signed boot assertion that AIIT compares with the terms. |
| Eviction TOCTOU | **Accepted deviation, residual.** Per entry, the adapter re-checks lstat, inode, size, ctime, link count, realpath and SHA-256, then `unlink`s by path. Node has no `unlinkat(dirfd)` or `openat2`, so a principal able to write the cache directory (`aiitcache` or `aiitagent` through `aiitshared`) or rename inside the agent temp root could swap an entry between check and unlink. The blast radius is one directory entry, because `unlink` never follows a final symlink. The writer lease is cooperative. Narrowing option: re-lstat the directory's dev and inode before each unlink. Proper fix: a small native helper using `unlinkat`. Not changed, to keep the agent bundle limited to the reviewed sanitizer fix. |

## 5. Four-contract security review

| Contract | Verdict | Basis |
|---|---|---|
| **Signed envelope** (`24e6d42` = `5c80a1d`) | Integrated unchanged | Byte-identical module. Verification, signature, expiry and nonce tests pass. The agent rejects tampered or replayed envelopes (terminal hardening suites). |
| **OIDC machine-agent gate** (`fa4349e` = `6ff5724`) | Integrated unchanged; narrow | The exemption needs `POST`, **no Origin and no Cookie**, and a path of `/api/terminal/devices/enroll` or `/api/terminal/agent/*`. Browsers always send Origin on cross-site POSTs, so a browser cannot reach it. Those routes still require the one-time enrollment token or device credentials. Cookie- or Origin-bearing requests keep Origin and CSRF checks. `terminal-native-endpoint.test.ts` covers this. |
| **Pilot adapter 1.1.0 + `TerminalAutonomousAuthorization`** (`4074471`) | Integrated; residuals in §4.4 | `enabled`, `requiresHumanApproval`, `allowAiAutoSelection=false`, Linux only, parameter patterns enforced. AI-mode HTTP dispatch is refused. Only the engine path with an ACTIVE CTO-approved authorization dispatches it. The DB CHECK constraint mirrors the 9A ceilings (≤3 executions, ≤6 dry runs, ≤30 files, ≤3 MiB). Window ≤24 h, ending by 10 Dec 2026 18:00 Dhaka. 120 s minimum age and permission containment are confined to the synthetic pilot scope `aiit-agent-cache`. |
| **Cancellation and revocation settlement** (`e108846`) | Integrated unchanged | Undispatched work is released and escalated. Dispatched work becomes `UNCERTAIN`, keeps its budget and escalates. Emergency stop is covered. Unit tests plus 9B run 2 evidence. |

Not weakened: authentication, approval binding, device scoping, boot binding (gateway-enforced, unchanged), execution budgets, revocation and audit. The two changes in this milestone are the narrower retry (terminal writes, serialization only, attempt cap) and the narrower card pattern (§4.2 trade-off).

## 6. Regression (Phase D)

All runs at AIIT `c2de2e8` (code head) and SOCC `f587829`, on disposable state, with `TMPDIR=/tmp`. Logs are in `evidence/regression/`.

| Suite | Result | Log |
|---|---|---|
| Build (`tsc` plus module verification) and lint | **PASS** | `build.log`, `lint.log` |
| Prisma validate and generate | **PASS** | — |
| AIIT full serial (`node --test --test-concurrency=1 tests/*.test.ts`) | **377/377** (9B: 356 at `e108846`; Stage 3 to 5 and 9C tests account for the rest) | `serial.log` |
| ↳ first run under the session's default `TMPDIR` | 376/377. `synthetic-handoff` could not start PostgreSQL (Unix socket path >103 bytes). It passed in isolation with `TMPDIR=/tmp` and in the full rerun. Environmental. | `serial-session-tmpdir.log`, `synthetic-handoff-tmpdir.log` |
| ↳ 9C contention test diagnostic | `{"serializationAborts":27,"persistenceFailures":0}` | `serial.log` |
| PostgreSQL (`database`, `postgres-runtime`, `postgres-abuse`) | **59/59** | `postgres.log` |
| Security (`test:security`) | **55/55** | `security.log` |
| Stage 5 → candidate migration upgrade and Prisma parity | **PASS** | `migration-upgrade.log` |
| Playwright Chromium, JSON harness | **33 passed**, 7 skipped (covered by the next two rows) | `playwright.log` |
| Playwright Chromium, PostgreSQL (`audit`, `oidc`) | **23/23** | `playwright-postgres.log` |
| Playwright Chromium, disposable PostgreSQL automation (`network`, `outlook`, `printer`, `mailbox`, `unlock`, `unlock-reconciliation`) | **6/6** | `playwright-db-required.log` |
| SOCC vendored in AIIT (`socc/`) | **50/50** | `socc-vendored.log` |
| SOCC standalone at `f587829` | **52/52** | `socc-standalone.log` |

The SOCC standalone suite uses contract doubles and does not exercise the AIIT candidate over the bridge. A connected SOCC↔AIIT run on the candidate is part of the native acceptance in §8.

Area coverage: employee portal and Ask AIIT, IT portal, CTO dashboard and approvals, ticket lifecycle and SLA, incoming mail with MIME, threading and acknowledgement, assets and devices, native enrollment, signed diagnostic contracts, autonomous authorization lifecycle, successful and failed repair settlement, audit and notifications. These run in the AIIT serial suite (377 tests), the PostgreSQL and security suites, the SOCC suites and Playwright. Execution adapters are mocked or in-process: the cleanup pilot adapter runs against a temporary directory, and no native guest was involved.

## 7. Evidence reconciliation (Phase E)

Source: Claude's retained 9B evidence in `~/Documents/Work/aiit-m9b-native/docs/development-reports/native-terminal-9b-closure/evidence` (read only; nothing was copied or regenerated as candidate evidence).

### 7.1 What each piece of 9B evidence is bound to

| Item | Run 1: successful repair | Run 2a: failed repair (stalled writer) | Run 2b: successful repair |
|---|---|---|---|
| AIIT server source | Not recorded. The API instance at 06:45Z predates the `e108846` commit (06:48:45Z), so it is most likely `4074471` | API instance started 06:49:20Z from the 9B worktree (`e108846`) | same as 2a |
| Agent bundle tree | `4f21378d…8114` | `4f21378d…8114` | `4f21378d…8114` |
| Guest initramfs | `fb3dc881…` (boot `e7e4867b532085ac0319c06f46cf22fa`) | **`a77b49fe…f677`** (boot `cd3b3dd683d39eead86b50bb1c22dcd1`) | same |
| Kernel | `4eb5c878…0c29` | same | same |
| Device / cert fingerprint | `device-aba86876-3155-49b3-b475-896a93ca5a8d` / `6d50cd9e16ba2d38…` | `device-86c3c184-03bb-4cc8-bae7-67ae7dcce065` / `9107d60eb2b99bd1…` | same |
| Employee / asset / SBU | FIC-001 / office-asset-0 / office-sbu-0 | same | same |
| Authorization | `autoauth-df921367-e982-46c4-b1f9-e54b260e2d73`, approval `approval-445391b9…`, terms `24422655…`, window 06:45–12:00Z | `autoauth-d82452e1-f90a-4fbb-bfe1-8fff34c0caf1`, approval `approval-02933857…`, terms `fac2d61e…`, window 06:52–12:00Z | same; **revoked** after run 2b, and a later run returned 403 |
| Ticket | `ticket-719627f7-958f-4971-a2d1-f1a4eda4e49b` (INC-2026-1241 in database 1) | `ticket-c0881b3a-0ee3-4faa-bcb9-ecce8e5dd14f` (**also** INC-2026-1241, in database 2) | `ticket-e54b4022-f882-4553-8320-bac9f8baffca` (INC-2026-1242, database 2) |
| Jobs | dry run `exec-d7ddd6d6…` SUCCEEDED; eviction `exec-9d5ea931…` SUCCEEDED; `ALLOWED_AUTOMATIC`, no per-job approval | dry run `exec-1f2c62d0…` SUCCEEDED; eviction `exec-2358b8ea…` **FAILED** (lease held, refused before mutation) | dry run `exec-06bd53c7…`, eviction `exec-c70a9e9f…`, both SUCCEEDED |
| Reservations | dry_run CONSUMED, execute CONSUMED | execute **RELEASED**, budget returned | dry_run CONSUMED, execute CONSUMED |
| SOCC readback | root observer `observe-4/5`: ENOSPC before, write and read-back verified after, survivors unchanged | `observe-4/5`: nothing removed | `observe-6/7`: recovered |
| Ticket outcome | RESOLVED_PENDING_CONFIRMATION → **CLOSED** by employee | ASSIGNED_TO_IT; `TERMINAL_EXECUTION_FAILED` event; status unchanged because intake had already routed it to IT | RESOLVED_PENDING_CONFIRMATION → **CLOSED** by employee |
| Retry note | — | first start returned 409 (`run-failure-attempt1-persistence-409.json`) and committed nothing; retry succeeded | — |

Shared evidence: the audit hash chain is intact (9,431 records, head `a9b58391…8d10`). All 6 attestations verify. No keys, tokens or secrets were found in the evidence. 11/11 native read-only diagnostics ran on device `device-86c3c184…` (final boot). There were 22/22 API and gateway rejections and 5/5 in-guest probes.

### 7.2 Acceptance matrix for the candidate

| Criterion | 9B (historical source) | **This candidate `c2de2e8`** |
|---|---|---|
| Contracts integrated, build, lint, Prisma | — | **PASS** (local) |
| Migration chain, Stage 5 upgrade, parity | — | **PASS** (disposable) |
| 409 contention fixed without duplicates | observed once, retried by hand | **PASS** (disposable PostgreSQL tests) |
| Sanitizer false positive | observed | **PASS** (unit tests) |
| Unit, integration, security and SOCC regression | PASS at `e108846` | **PASS** (local, §6) |
| Native guest artifact and digest | PASS at `e108846` (`a77b49fe`) | **PENDING**: image not built; new digest required (§2) |
| Boot, enrollment, mTLS on this candidate | PASS at `e108846` | **PENDING** |
| Native read-only diagnostics on this candidate | PASS at `e108846` (11/11) | **PENDING** |
| Successful autonomous repair on this candidate | PASS twice on 9B sources (run 1 server source not recorded) | **PENDING**: needs fresh owner authorization |
| Failed repair, safe escalation on this candidate | PASS once at `e108846` | **PENDING**: needs a separate authorization |
| Independent acceptance (Antigravity) | not done | **PENDING** |
| Production readiness | — | **BLOCKED** (see §8) |

Nothing in this report reclassifies 9B evidence as candidate evidence. The 9B CTO approvals were given by the 9B session with the synthetic CTO account, on the owner's instruction. An independent run should use a separately held CTO identity.

## 8. Remaining defects and blockers

1. **Candidate guest image not built.** It needs the Alpine v3.23 package downloads, so the digest is pending. Every new AIIT commit changes it (§2).
2. **Native acceptance on this candidate not run.** It needs a new boot, enrollment and authorization, plus fresh owner approval for one successful and one failed repair. These are out of scope here.
3. **Boot binding is gateway-enforced only** (§4.4). Recommend an AIIT-side check of a gateway-signed boot assertion.
4. **Eviction TOCTOU without `unlinkat`** (§4.4). Accepted pilot deviation; native helper recommended before any non-synthetic scope.
5. **Gateway heartbeat audit volume** (§4.3). SOCC change recommended.
6. **Retry covers terminal writes only.** Other routes can still return 409 under contention, and clients retry as before. Extending it needs a per-route side-effect review.
7. **Ticket numbers repeat across the two 9B databases.** Always cite ticket IDs.
8. 9B run 1's AIIT server commit was not recorded. Its attribution is partial.
9. Carried over from Stage 5: sealed independent AI evaluation, Gemini project verification, real mailbox provider and enterprise identity remain pending.

## 9. Recommended next milestone

**Milestone 9D — independent native acceptance of the integrated candidate.** (1) Owner approves the Alpine package download and the build of the candidate guest image. Record its digest twice for reproducibility. (2) Antigravity boots it in a separate lab (own directory, port and disposable PostgreSQL), enrolls `workstation-001`, and repeats the 11 read-only diagnostics and the 27 rejection checks. (3) With two separate owner authorizations and a separately held CTO account, run one successful and one stalled-writer repair, with ticket IDs, job IDs, receipts, SOCC readback and closure captured, and heartbeats running throughout to confirm zero 409s. (4) In parallel, as reviewed changes: gateway boot-assertion header checked by AIIT, heartbeat audit summarization, and the `unlinkat` helper.
