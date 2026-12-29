# AIIT core integration closure and independent QA handover

1 December 2026, Asia/Dhaka

**Engineering PARTIAL. Release BLOCKED. Production BLOCKED.**

| Area | Verdict | Verified scope |
| --- | --- | --- |
| Workstation identity | **PASS** | Fixed lab seat, signed launch and backend employee authorization in JSON and PostgreSQL. Chromium verified the actual SOCC iframe flow. |
| AIIT integration | **PASS** | Local source commit `5c6973b114bb4369f92e79e9e702cd34d65408bc` on `codex/aiit-core-final`, paired with standalone SOCC `33c096a0c3477ae70b7602b9bbc7759155b778cc` on `codex/socc-core-final`. |
| SOCC consolidation | **PASS** | Paired candidate descends from `7fb5f50772583ec092dabe51fa3fecd8eaa480b4`. Existing engine and accepted baseline were preserved. |
| API reliability | **PARTIAL** | Measured contention resolved for the controlled PostgreSQL workload. Simultaneous native service journeys and extended mixed workload acceptance remain due. |
| Offline Gemini compatibility | **PASS** | Existing wire contract, local validation, policy containment, error classification and versioned continuation covered in 13 targeted tests. Live behavior and diagnostic quality have their own gates. |
| AI quality | **PARTIAL** | Held-out and tuning results recorded. Multilingual coverage, independent labels and diagnostic quality remain open. |
| Live Gemini | **BLOCKED** | Fresh owner authorization, reviewed payload digest and verified Free Tier project required. |
| Terminal | **PARTIAL** | Browser enrollment failure corrected and rerun. Native guest enrollment and cleanup acceptance remain blocked. |
| Browser regression | **PASS** | Default JSON suite, selected PostgreSQL audit/OIDC/automation suites, and the isolated cross-repository Chromium check all passed. |
| Unified launcher | **BLOCKED** | The existing SHA allowlist refused the exact AIIT integration source commit. Positive verification requires separate approval. |
| Independent QA | **BLOCKED** | Replay package ready for Antigravity. Independent acceptance pending. |
| Release and production | **BLOCKED** | Remaining release gates and real-enterprise approval are listed below. |

[Workspace audit and open requests](WORKSPACE_AND_INVENTORY.md) · [Workstation design and threat model](WORKSTATION_IDENTITY.md) · [Gemini evidence and live plan](GEMINI.md)

## API reliability

Bridge polling and the browser share the loopback address's existing 250-request budget over 60 seconds. With a four-second tick, active candidates repeatedly queried the same ticket search and detail endpoints. The patched bridge checks active candidates with discovered requests at most once every 30 seconds, and candidates awaiting submission at most once every 15 seconds. Ended candidates retain their existing 120-second cadence. A lifecycle change can trigger an immediate lookup. The candidate and link-refresh paths avoid duplicate reads for the same active incident while reconciliation still uses the existing evidence and correlation checks. The OIDC pop-up waits for the same-origin callback redirect before its workstation verification request, eliminating repeated API polls during credential entry.

The replay ran the actual baseline and candidate SOCC bridge against AIIT HTTP with fresh disposable PostgreSQL stores and 28 seeded incident/ticket correlations. It drove 15 virtual four-second ticks and four concurrent foreground reads per tick. The PostgreSQL budget timestamps and request timings were real. The harness replayed one simulated minute into a single rate window and ran only read traffic plus fixture OIDC login. It measured the following outcomes.

| Measure | Baseline | Candidate |
| --- | ---: | ---: |
| Bridge HTTP requests | 564 | 112 |
| Bridge 429 responses | 332 | 0 |
| Foreground 200 responses | 16 of 60 | 60 of 60 |
| Foreground 429 responses | 44 | 0 |
| Unique correlated requests | 28 | 28 |
| Bridge p95 across all attempted HTTP requests | 8.09 ms | 7.72 ms |
| Foreground p95 across all attempted HTTP requests | 6.60 ms | 8.07 ms |

The baseline includes many quick rate-limit responses. The replay demonstrates about 80% fewer bridge requests and restored foreground availability. Separate successful-request latency and native VM soak measurements are pending. After measuring the candidate workload, the harness deliberately exhausted the same budget and received 429 with a positive Retry-After. The existing budget and trust policy stayed in force. The connected-preview deployment still shares a single address bucket. Representative native workflows, longer duration, multiple workstations and write/reconciliation recovery under sustained traffic still need independent evidence. [Machine-readable replay](evidence/api-budget-replay.json)

## Regression evidence

| Test | Actual result | Evidence in this worktree |
| --- | --- | --- |
| Build, TypeScript and lint | PASS | `.data/core-final-evidence/build.log`, `.data/core-final-evidence/lint.log` |
| AIIT Node including disposable PostgreSQL | 351 passed, 0 failed, 0 skipped | `.data/core-final-evidence/aiit-node.log` |
| SOCC Node including bridge link pacing | 52 passed, 0 failed, 0 skipped | `.data/core-final-evidence/socc-node.log` |
| Default Chromium | 33 passed, 0 failed, 7 PostgreSQL-gated skips | `.data/core-final-evidence/chromium.log` |
| PostgreSQL Chromium including the gated automation scenarios | 29 passed, 0 failed, 0 skipped | `.data/core-final-evidence/postgres-chromium.log` |
| Paired SOCC workstation Chromium | 6 checks passed, 0 observed 429 | [Cross-repository Chromium transcript](evidence/embedded-chromium.txt) |
| Gemini transport, schema and continuation | 13 passed | `.data/core-final-evidence/focused.log` |
| Deterministic AI evaluation | 22 held-out, 10 multilingual tuning, 1 reasoning tuning and 8 supplemental cases | `.data/core-final-evidence/offline-final`, `.data/core-final-evidence/multilingual-tuning`, `.data/core-final-evidence/reasoning-tuning`, `.data/core-final-evidence/core-development-final` and `.data/core-final-evidence/core-tuning-final` |
| Launcher trust denial | PASS for the negative case | `.data/core-final-evidence/launcher-negative.log` |

The original terminal browser test gave a 403 from Origin validation because the transport still sent port 4173 after Playwright moved to an isolated port. The test now derives Origin and the agent URL from its configured fixture. The IT-issued token, enrollment, heartbeat, allowlisted read-only diagnostic, output verification and audit assertions passed on port 43731. The API's authorization behavior stayed in place. The initial and focused-repeat logs are `.data/core-final-evidence/terminal-pre-fix.log` and `.data/core-final-evidence/terminal-replay.log`. Native target enrollment is a separate gate. [Terminal readiness and owner dependencies](../native-enrollment-9b/REPORT.md)

The seven default Chromium skips were the six disposable PostgreSQL automation/reconciliation scenarios and the mobile synthetic office sign-in. The PostgreSQL suite executed all seven. The 29 PostgreSQL checks also covered the employee, customer, IT and CTO workflows, RBAC, OIDC, CSRF and persistence. Postgres was run serially after concurrent startup attempts hit the macOS shared-memory ceiling. `LC_ALL=C` fixed the separate host locale startup error. Production deployment and live office fault injection were outside the verification used for this pair.

## Antigravity replay

Use the exact source commits in the verdict table and clean, isolated checkouts. The existing managed worktrees are named `aiit-core-final` and `socc-core-final`. Installing dependencies from the lockfile and Chromium via Playwright are standard prerequisites. Use Node 26.8.1, PostgreSQL 18.6 or the supported local fixture binaries, and an unused loopback port.

```sh
# In the AIIT source checkout
npm run build
npm run lint
LC_ALL=C PG_BINDIR=/path/to/postgres/bin NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock \
  node --test --test-concurrency=1 tests/*.test.ts
AIIT_E2E_PORT=43731 npm run test:e2e
LC_ALL=C PG_BINDIR=/path/to/postgres/bin DB_REQUIRED=true AIIT_E2E_POSTGRES=true \
  node_modules/.bin/playwright test audit.spec.ts oidc.spec.ts network-automation.spec.ts \
  outlook-automation.spec.ts printer-automation.spec.ts synthetic-mailbox.spec.ts \
  synthetic-unlock.spec.ts unlock-reconciliation.spec.ts
node tests/support/verify-workstation-browser.ts /path/to/socc-candidate
LC_ALL=C PG_BINDIR=/path/to/postgres/bin node tests/support/verify-workstation-budget.ts \
  /path/to/socc-baseline /path/to/socc-candidate
npm run ai:evaluate -- --out /path/to/new-private-evaluation-dir --split heldout --sanitized
# In the paired SOCC source checkout
node --test
```

For an owner-approved isolated native preview, point `SOCC_AIIT_ROOT` to the exact AIIT candidate. Use separate private `SOCC_LAB_DIR` and `SOCC_PREVIEW_DIR` with dedicated ports `SOCC_LAB_PORT`, `SOCC_LIVE_PREVIEW_PORT` and `AIIT_LIVE_PREVIEW_PORT`. Set `NODE_ENV=test` and `AIIT_LAB_WORKSTATION_ENABLED=true`. The preview generates a process-local key shared by the two servers, configures the exact `AIIT_WORKSTATION_EMBED_ORIGIN` and `SOCC_AIIT_PUBLIC_URL`, then uses the disposable office harness to configure `APP_PUBLIC_URL`, OIDC and storage. Direct fixture launches also need a dedicated 32-byte hex `AIIT_LAB_WORKSTATION_KEY` on both servers and exact matching loopback hosts. Allocate independent preview state, ports, VM volumes, keys and mailboxes.

The connected preview expects runner readiness from measured guest probes, starts SOCC, starts AIIT with PostgreSQL and its synthetic identity provider, then starts bridge polling. The existing shell confirms SOCC health and AIIT readiness. The preview closes the bridge, AIIT and its own SOCC child on normal shutdown. The SHA-guarded unified bridge launcher rejects an unreviewed AIIT commit before running the connected services. Positive launcher acceptance requires an explicitly authorized reviewed pair. Retest startup, port conflict, stale lock, service readiness and shutdown under its approved disposable configuration.

In the authorized native replay, verify the desktop embed at the assigned seat, sign-in and sign-out, employee mismatch and staff refusal, prepared drafts from Email, Files and Website, retained history, Bangla and small viewport layout. Execute the approved incoming-mail fault journey with independent repair readback, one ticket and one final disposition. Repeat along with foreground and bridge traffic under the unchanged request budgets, including reconnect and one lost-response scenario. Use the existing fault and approval contracts. Preserve separate Antigravity evidence for the exact pair.

## Remaining blockers and owners

| Blocker | Severity and owner | Dependency and acceptance | Owner approval |
| --- | --- | --- | --- |
| Native terminal enrollment and target cleanup | High · Claude / Milestone 9B | Reviewed Alpine agent artifact and measured boot, scoped trusted TLS route, exact enrollment and heartbeat, one authorized read-only terminal job. Cleanup requires its separate reviewed workload and activation gates. | Required before native artifact, transport or activation changes. |
| Unified launcher positive run | High · Integration owner | Joint review of the exact source pair and isolated launcher authorization. Normal startup, readiness, trust rejection and shutdown must pass under the intended trust policy. | Required for the trust-list and positive run. |
| Native mixed workload reliability | Medium · AIIT and SOCC integration owners | Approved isolated lab and authorized faults. No unexpected 429, duplicate tickets, lost outcomes or unverified success under the agreed traffic mix. | Required for connected native or live-office operations. |
| Live Gemini | High · AI owner | Fresh project and digest-bound batch authorization. Capture real HTTP, latency, token and local-validation evidence. | Required. |
| Diagnostic quality and independent data | Medium · AI owner and independent reviewer | Independent multilingual and reasoning cases, follow-up and escalation labels, and an approved quality threshold. Preserve zero unauthorized execution. | Required for any external model calls. |
| Independent release QA | High · Antigravity | Reproduce the exact pair, including the native email and launcher journeys, and record a separate verdict. | Required for gated native verification. |
| Production readiness | High · Project owner | Real enterprise federation, policy and transport validation, approved staging UAT, endpoint trust and separate release approval. | Required. |

The smallest next milestone is owner review of the exact AIIT/SOCC source pair, followed by an isolated positive launcher run and Antigravity's independent workstation and incoming-mail acceptance. Keep the open synthetic request inventory available for staff review and run the separately authorized Gemini compatibility batch alongside it.
