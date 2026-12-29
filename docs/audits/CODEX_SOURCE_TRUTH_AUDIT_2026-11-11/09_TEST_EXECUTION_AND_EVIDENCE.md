# Test execution and evidence

Revision `5d42b59ce0484512c851ee78c0ee24f0b77c3ad8`. Node 26.8.1, pinned pnpm 9.15.0, PostgreSQL 18.6, Prisma 6.19.3 and Playwright 1.65.0. Tests used a Git archive, a clean process environment, no operational .env, mock integrations and disposable JSON/PG fixtures. Chromium used the installed test browser. The browser harness owns loopback port 4173 and disallows reuse. The PostgreSQL test requires binaries, initializes a temporary cluster and overrides inherited database targets.

| Command | Exit | Result | Exact combined output |
|---|---|---|---|
| `npm exec --yes --package=pnpm@9.15.0 -- pnpm install --frozen-lockfile --ignore-scripts` | 0 | Completed | [01-install.log](evidence/local/01-install.log) |
| `npm exec --yes --package=pnpm@9.15.0 -- pnpm db:generate` | 0 | Completed | [02-db-generate.log](evidence/local/02-db-generate.log) |
| `npm exec --yes --package=pnpm@9.15.0 -- pnpm typecheck` | 0 | Completed | [03-typecheck.log](evidence/local/03-typecheck.log) |
| `npm exec --yes --package=pnpm@9.15.0 -- pnpm lint` | 0 | Completed | [04-lint.log](evidence/local/04-lint.log) |
| `npm exec --yes --package=pnpm@9.15.0 -- pnpm build` | 0 | Completed | [05-build.log](evidence/local/05-build.log) |
| `npm exec --yes --package=pnpm@9.15.0 -- pnpm test` | 0 | 134 passed, 0 failed, 0 skipped | [06-test.log](evidence/local/06-test.log) |
| `npm exec --yes --package=pnpm@9.15.0 -- pnpm test:security` | 0 | 46 passed, 0 failed, 0 skipped | [07-test-security.log](evidence/local/07-test-security.log) |
| `npm exec --yes --package=pnpm@9.15.0 -- pnpm test:db` | 0 | 29 passed, 0 failed, 0 skipped | [08-test-db.log](evidence/local/08-test-db.log) |
| `npm exec --yes --package=pnpm@9.15.0 -- pnpm test:e2e` | 0 | 20 passed, 0 failed, 0 skipped | [09-test-e2e.log](evidence/local/09-test-e2e.log) |
| `npm exec --yes --package=pnpm@9.15.0 -- pnpm audit --audit-level=moderate` | 0 | No known vulnerabilities found | [10-audit.log](evidence/local/10-audit.log) |

The 46 security and 29 database results overlap the 134 native Node cases. Playwright's 20 cases run separately. Local dependency audit reflects its registry response at execution. The native build verifies type and module/syntax compatibility. [Machine-readable command summary](evidence/local/summary.json)

## Supplemental reproduction

- Original probe, copied unchanged to its original relative path in the archive. Run `env -i HOME="$HOME" PATH="$PATH" TMPDIR=/tmp LC_ALL=en_US.UTF-8 node docs/audits/THREE_DAY_INDEPENDENT_REVIEW_2026-11-10/evidence/independent-audit-probes.ts`. It first exited 1 at disposable PostgreSQL startup in the initial environment. With the verifier's locale settings the unchanged retry exited 0 and recorded all seven original assertions as true. Probe limitations are documented separately. [Initial error](evidence/original-probe-initial-stderr.log) · [Rerun output](evidence/original-probe-rerun.json)
- Independent probe. Copy the supplied evidence harness to the isolated archive root as reproduce.ts after pinned install and Prisma generation. Ensure no .env or .data in the archive. Run `env -i HOME="$HOME" PATH="$PATH" TMPDIR=/tmp LC_ALL=en_US.UTF-8 node reproduce.ts`. The final run exited 0. It uses seed fixtures, controlled OIDC issuer, loopback HTTP, synthetic credentials and disposable PostgreSQL with the committed migrations. The collision assertion initially expected 503, then used the observed 500 and verified rollback. An initial supplemental PostgreSQL startup failure was resolved with the verifier environment and explicit PostgreSQL executable paths. [Harness](evidence/reproduce.ts) · [Initial assertion](evidence/initial-probe-assertion.log) · [Initial DB startup error](evidence/initial-database-probe-startup.log) · [Final observations](evidence/independent-probes.jsonl)

| Finding | Fixture and expected behavior | Observed result |
|---|---|---|
| DEF-001 | Current entrypoints and route dispatch should have one backing authority | JSON exclusively owns runtime. PostgreSQL test execution targets the isolated slice. |
| DEF-002 | Same LOW privileged AD request should preserve behavior at storage switch | JSON ASSIGNED_TO_IT/MEDIUM with 1 approval, 1 AI action and 4 events. PostgreSQL NEW/LOW, 0 approvals, 0 AI actions, 1 event and 1 job. |
| DEF-003 | An allowed CTO escalation should address CTO intent | JSON CTO EMAIL_AND_IN_APP. PostgreSQL requester IN_APP_ONLY, 1 QUEUED job, 0 CTO intents. |
| DEF-004 | Same subject across distinct issuers only admissible under a future multi-issuer policy | Prisma P2002. |
| DEF-005 | Parent deletes should preserve protected history | Both tested DELETE statements rejected, rows preserved. |
| DEF-006 | AD input with no required fields should be rejected | 201 with empty payload and two required fields missing. |
| DEF-007 | Clients through a trusted proxy need independent limits | Distinct synthetic forwarded addresses share one bucket; request 251 returns 429. |
| DEF-008 | Legitimate login should remain possible during abandoned initiations | 1,024 redirects then 503 over five simulated rate windows; expired slots released and next initiation 302. No production load. |
| DEF-009 | Compare default live endpoints to baseline if available | No relevant listener, HTTP 000. [Listener check](evidence/listeners.txt) |
| DEF-010 | Portal strict CSP and headers | Inline script, no CSP/HSTS on HTTP, DENY and nosniff present. |
| DEF-011 | Package start/build and scaffolding should be represented accurately | Verified native runtime and separate framework scaffold from pinned package/build and source inspection. |
| DEF-012 | Deployment blueprint should enforce reviewed OIDC settings | Source review shows legacy Compose realm grants and wildcard redirect. Keycloak was not started. |
| DEF-013 | Diagnostic provenance and numbering should be unambiguous | UI advice labels simulation, raw nested output omits flag, year is 2026 and valid sparse fixture collides with HTTP 500, unchanged ticket count. |
| CODEX-AUDIT-001 | Disabled CTO should be ineligible for new notification intent | 200 and mock EMAIL_AND_IN_APP intent addressed to disabled CTO. |

## Preservation

The real .env and .data/enterprise-db.json were compared by SHA-256 before and after testing. Source branch, tag and remote refs and the tracked binary diff matched. Codex desktop turn-diff metadata refs changed during the audit. Both original report directories matched file-by-file. Evidence records equality without publishing operational file digests or contents. No source modifications or service restarts were performed. [Preservation results](evidence/preservation.json)

GitHub diagnostics sampled quality-job annotations on the current heads of PRs #2–#5 and confirmed the billing lock. The review connector returned an acknowledgment without review records, so current review approvals could not be independently established from that response. Historical Day 4 evidence recorded no independent approval on its sampled revision. [Hosted evidence](evidence/hosted-checks.json)
