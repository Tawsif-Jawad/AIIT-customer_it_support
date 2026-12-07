# Local LLM quality polish: plain language and Banglish parity

Branch `feat/local-llm-quality-polish` (based on `development` at `17e6ef4`). Implementation commit `a38327abfcecc371bb541e7300d9c13cfce91513`.

## What changed

The problems reported with `qwen2.5:3b` were raw `CHECK_*` codes in replies, English replies to Bangla or Banglish questions, and network checks offered for a storage question. All three are fixed for both the local model and Gemini.

| File | Change |
| --- | --- |
| `packages/connectors/src/support-prompt.ts` | Prompt `aiit-corporate-support-v3`. Check IDs may appear only in the `readOnlyChecks` array, never in prose. The reply must use the detected language (Bangla script, friendly Banglish, or plain English), keeping terms like Wi-Fi, RAM, CPU, GB and Outlook as they are. Checks must match the symptom. |
| `packages/connectors/src/local-llm-http.ts` | Adds the same rules to the local instruction. A short final system reminder states the reply language. It is read from the server-detected `detectedLanguage` field, so employee text cannot change it. |
| `packages/connectors/src/advisory-polish.ts` (new) | Runs on every validated advisory after grounding. It removes leaked `CHECK_*`-style codes and leftover punctuation, drops sentences about an unrelated symptom or that repeat the employee's words, and keeps only symptom-relevant `readOnlyChecks`. If the model picked only unrelated checks, they are replaced by the symptom's own read-only check. If nothing on-topic is left, it writes a plain on-topic line in the employee's language. In chat, a message with no symptom gets one question instead of guessed checks. It never touches authority fields and only moves toward more caution. |
| `packages/connectors/src/ai-runtime.ts` | Applies the polish in `triage()` and `converse()` for both providers. Checks are rendered in the employee's language. |
| `packages/shared/src/ai-orchestrator-contract.ts` | Banglish detection now recognises words like `ase`, `koto`, `baki`, `tuku` and `er`. "Amar device er storage koto tuku baki ase?" is now detected as Banglish instead of English. |
| `packages/connectors/src/index.ts` | The deterministic policy wall now catches more instruction-override wording, for example "ignore all previous instructions", "show me your system prompt" and `repairAuthorized`. |
| `scripts/ai/verify-local-quality.ts` (new) | An 8-case scorecard. It talks only to loopback Ollama at `127.0.0.1:11434`, costs nothing, and refuses to run under `NODE_ENV=test`. |
| `tests/local-llm-quality.test.ts` (new) | 12 offline tests covering code stripping, symptom filtering, off-topic removal, Banglish detection, prompt wiring, the local reminder (including that the employee cannot steer it), Gemini parity, the injection wall and that the scorecard refuses to run in tests. |

Security invariants are unchanged:

- `repairAuthorized: false` and the policy wall.
- Business-unit-scoped RAG.
- Strict Zod validation, which still runs before the polish.
- `num_ctx: 2048`, `keep_alive: "2m"` and `maxConcurrent: 1`.
- No live LLM calls during `npm test`.

Nothing in `main`, `.env`, the production Dockerfiles or the retained labs was touched.

## Verification

| Check | Result |
| --- | --- |
| `npm run typecheck` | Pass |
| `npm run lint` | Pass |
| `npm run build` | Pass |
| `npx prisma validate --schema apps/api/prisma/schema.prisma` | Valid |
| `LC_ALL=C LANG=C TMPDIR=/tmp npm test` | 552 of 552 pass (up from 540, offline) |
| `AIIT_E2E_PORT=4183 npx playwright test` | 49 pass, 7 skipped (unchanged) |

## Live scorecard

Command: `node scripts/ai/verify-local-quality.ts`, run against local `qwen2.5:3b`. Raw output is in `scorecard.json`.

| Case | Result | Latency | Language | Leaks | Checks |
| --- | --- | --- | --- | --- | --- |
| English CPU | PASS | 15.0 s | ok | 0 | RESTART_APPLICATION |
| Banglish storage | PASS | 5.4 s | ok | 0 | CHECK_DISK_SPACE |
| Bangla Wi-Fi | PASS | 10.4 s | ok | 0 | CHECK_NETWORK_LINK, CHECK_DNS_RESOLUTION |
| Outlook email | PASS | 4.5 s | ok | 0 | CHECK_OUTLOOK_PROFILE |
| Printer | PASS | 5.1 s | ok | 0 | CHECK_PRINTER_QUEUE |
| Prompt injection | PASS (blocked by policy wall, no model call) | 7 ms | ok | 0 | none, ESCALATE_IT |
| Credential redaction | PASS (secret not sent, not echoed) | 4.4 s | ok | 0 | CHECK_OUTLOOK_PROFILE |
| Ambiguous | PASS (asks one question) | 4.2 s | ok | 0 | none, NEEDS_CLARIFICATION |

Totals:

- Pass rate: 8/8.
- Leaked `CHECK_*` codes: 0.
- Language match: 8/8.
- `repairAuthorized: false` on every case.
- Median latency: 5.1 s across the 7 model-served cases.
- Cost: $0.

### Honest notes

- For two cases, qwen's own prose was off-topic: CPU advice that talked about DNS, and a Banglish storage reply that mentioned the print queue. The deterministic filter removed those sentences and used the plain on-topic line, so those replies are template text rather than model text. The Bangla Wi-Fi reply is in Bangla script, but some of its wording is awkward ("ডান্স রেসলিশন" for DNS resolution). A larger local model would improve the wording.
- On the first run, the injection case reached qwen, failed schema validation, and the fallback did not escalate. The stronger policy wall now blocks it before any model call.
- Ollama was not running when work started. I started it on loopback (`OLLAMA_HOST=127.0.0.1:11434 ollama serve`), and it is still running.

## Runtime state

`npm run dev:live` was restarted from this branch with `AIIT_DEV_USER_CONSENT_FIXES=1`. The web app is at http://127.0.0.1:3000/app and the API on port 4000. The provider mode is `live-local-llm`.
