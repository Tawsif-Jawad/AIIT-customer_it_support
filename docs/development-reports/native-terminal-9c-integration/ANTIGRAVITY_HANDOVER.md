# Milestone 9C — independent acceptance handover (Antigravity)

This is what to verify independently on the integrated candidate. It lists the exact sources, what was verified locally, and what nobody has verified yet. Nothing here is a PASS on your behalf.

## Sources under review

| | Commit | Read-only location on this Mac |
|---|---|---|
| AIIT candidate | `c2de2e830852a617b771fe8fab1a5c5d0c16722a` (code head; branch `claude/m9c-integration`) | `~/Documents/Work/aiit-m9c-integration` |
| AIIT base (Codex Stage 5) | `318e88cca9835fc417da9253812bbf6676001f6e` | branch `codex/aiit-stage5-mime` |
| SOCC | `f5878291e3022d2989be7d8e09f7964e34c9abe0` (branch `claude/m9c-integration`) | `~/Documents/Work/socc-m9c-integration` |
| 9B evidence (historical, different sources) | AIIT `e108846`, SOCC `f587829` | `~/Documents/Work/aiit-m9b-native/docs/development-reports/native-terminal-9b-closure/` |

Do not edit these worktrees. Clone or `git worktree add` your own copy, or create a bundle with `git bundle create`.

## 1. Source review (no execution)

1. `git diff 318e88c c2de2e8 -- apps packages tests` contains only: the two cherry-picks (`823e0d2` ← `4074471`, `83f592b` ← `e108846`), the migration rename `bdb639d`, the retry change `f1440b4`, and the sanitizer change `c2de2e8`.
2. Confirm that the terminal files at `83f592b` are byte-identical to `e108846`: `git diff e108846 83f592b -- apps/api/src/terminal-service.ts apps/worker packages/shared/src/agent-envelope.ts packages/shared/src/command-registry.ts packages/shared/src/cleanup-pilot-manifest.ts` should be empty.
3. Review the four contracts and the two residual risks in [REPORT.md §4.4–5](REPORT.md#44-containment-races-and-authorization-replay-reviewed). Record your own verdict.
4. Review the retry scope in `apps/api/src/app.ts` (search `PERSISTENCE_RETRY_ATTEMPTS`) and `apps/api/src/postgres-store.ts` (`isSerializationFailure`, `afterCommit`). Expect only `POST /api/terminal/*`, only `P2034`/`40001`/`40P01`, and at most 3 attempts.

## 2. Local regression (disposable state only)

```sh
cd <your copy of the candidate>
cp -Rc <a node_modules for lockfile 7b40605c…0c71> node_modules   # or pnpm install --frozen-lockfile
export DATABASE_URL=postgresql://x@127.0.0.1:1/x                   # only for prisma validate/generate
npm run db:validate && npm run db:generate && npm run build && npm run lint
export TMPDIR=/tmp NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock
node --test --test-concurrency=1 tests/*.test.ts                   # expect 377/377
node --test --test-concurrency=1 tests/database.test.ts tests/postgres-runtime.test.ts tests/postgres-abuse.test.ts
npm run -s test:security
node --test tests/m9c-persistence-contention.test.ts tests/m9c-sanitizer.test.ts
(cd socc && npm test)
```

`TMPDIR=/tmp` matters on macOS. Under the default `/var/folders/…` path, `tests/synthetic-handoff.test.ts` cannot start PostgreSQL, because the Unix socket path exceeds 103 bytes. That is environmental, not a product defect. Our first full run under the default TMPDIR was 376/377 for that reason. Logs are in `evidence/regression/`.

What to look for in `m9c-persistence-contention`: the diagnostic line `M9C_CONTENTION {"serializationAborts":N,"persistenceFailures":0}` with N > 0. The test fails if it provokes no aborts.

## 3. Native acceptance on the candidate (needs owner authorization first)

None of this has been run for the candidate. Ask the owner for authorization before each step that boots, enrolls or repairs, and bind each approval to the exact refs above.

1. **Build** (needs approval for the Alpine downloads): `python3 live-lab/endpoint/build_endpoint_image.py --aiit-root <candidate copy> --out <img> --cache <apk-cache>`. Build twice and compare. Record `initramfs.gz` SHA-256 and `BUNDLE.json` `treeSha256`. Expect the tree to be `70e61bb252c9791523262c1258b6ab19e1ea4919cea3a7a9e759a387c4209f3f` at the candidate. The initramfs digest will not be the 9B `a77b49fe…`, because the bundle embeds the commit SHA.
2. **Separate lab:** use your own lab directory, AIIT port and disposable PostgreSQL. `scenario.mjs` and `aiit-client.mjs` hard-code `~/Documents/Work/m9b-endpoint-lab`; change that path before use. Do not touch the running office or the 9B lab (AIIT on 13961).
3. **Boot, attest, enroll** `workstation-001` → FIC-001 / office-asset-0 / office-sbu-0 with an IT-issued token. Verify the attestation, the cert SAN `urn:socc:endpoint:workstation-001:boot:<bootId>:initramfs:<sha256>`, and the gateway binding.
4. **Read-only diagnostics:** 11 signed jobs, plus the 22 API/gateway rejections and 5 in-guest probes from 9B.
5. **Successful repair** under its own owner authorization and a CTO approval from a separately held CTO account. Capture: baseline observer, fault, employee ticket ID, authorization ID, terms hash and boot ID, dry-run and eviction job IDs, manifest digest, signed completion, observer readback, `RESOLVED_PENDING_CONFIRMATION`, employee closure, and the CTO view. Keep agent heartbeats running and confirm zero `PERSISTENCE_FAILURE`.
6. **Failed repair** under a **separate** authorization: stalled-writer fixture. Expect eviction `FAILED` with the lease reason, reservation `RELEASED`, a `TERMINAL_EXECUTION_FAILED` ticket event, IT handoff, and no files removed.
7. **Revocation and replay:** revoke, then run, and expect 403 `AUTONOMOUS_AUTHORIZATION_UNAVAILABLE`. Confirm that a revoked authorization cannot be reactivated.
8. Collect evidence with `collect-evidence.mjs`. Keep the success and failure evidence in separate directories. Always cite ticket IDs, not only numbers (9B reused INC-2026-1241 across two databases).

## 4. Known gaps to judge independently

- Boot binding is enforced by the SOCC gateway, not re-checked by AIIT.
- The eviction is path-based (no `unlinkat`), with a check-to-unlink window inside the approved directory.
- Gateway audit is about 96 % heartbeats.
- 9B run 1's AIIT server commit was not recorded.
