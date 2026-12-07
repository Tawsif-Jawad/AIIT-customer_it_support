# AI deep tuning: local LLM accuracy, Bangla fluency and speed

Branch: `feat/ai-deep-tuning`, cut from `development` at `5415ee2`. Not merged and no PR opened. `main`, `.env`, the production Dockerfiles and the retained labs were not touched.

## Result in one paragraph

On the expanded 16-case corporate scorecard, both `qwen2.5:3b` and the new tuned `aiit-support:3b` pass **16/16**. The old 8-case run passed 6/8 with two off-topic template fallbacks. Every case now answers in the employee's language, with no `CHECK_*` codes and no Bangla transliterations of tech terms in the final text. `repairAuthorized` is `false` in every case. Median latency is about 3.6 s and p95 about 7.8 s; English CPU went from 15.0 s to 4.6 s. Under a stricter honest metric, the model's own prose (not a template or safety guard) is what the employee reads in **11/15** model-served cases. The other 4 are safety guards working as designed: account escalation, and the vague-message question for non-IT or other-unit requests.

## What changed

### RAG and prompt context

- **BM25 noise filter** (`apps/api/src/knowledge-rag.ts`). A chunk is sent only if it passes all of these:
  - It scores at least `minScore` (0.9) and at least half of the best match (`relativeScore`, default 0.5).
  - It shares a non-generic query word. Generic words like "reset", "team" and "how" don't count, so "reset the Finance ledger token" no longer pulls in the Outlook reset guide.
  - When the employee named a symptom, it is actually about that symptom (`aboutSymptom`), so a handover or printer guide never reaches a storage question.
- **Excerpts.** The top 3 (`topK` 3) are trimmed to at most 420 characters by `conciseExcerpt`, which strips markdown and cuts at a sentence end.
- **Symptom-scoped checks.** `allowedChecks` in the data block now holds only the checks for the employee's symptom (`checksForSymptom`). A follow-up with no symptom keeps the symptom from earlier turns. "Work Offline" now counts as an email symptom.
- **Lean local instruction** (`localInstruction` in `local-llm-http.ts`). Gemini keeps its full instruction (`aiit-corporate-support-v4`); the local model gets a compact one of about 1.5k prompt tokens, which fits `num_ctx` 2048. It has 3 one-line few-shot examples, each in the exact JSON shape with no codes in prose:
  - English CPU root cause naming Teams at 82%.
  - Natural Banglish storage reply with GB.
  - Natural Bangla Wi-Fi reply with Wi-Fi and DNS in English letters.

### Structured output and repairs (the biggest accuracy win)

- **JSON schema `format`.** Ollama now gets a JSON schema instead of `format: "json"`:
  - Enums for every field.
  - `readOnlyChecks` limited to this request's allowed checks, and `citedEvidence` limited to the aliases actually sent.
  - Length caps; Bangla gets shorter caps so it finishes inside `num_predict` 320.
  - The strict zod schema is still the final authority.
- **The normalizer repairs small-model slips:**
  - A string hypothesis is wrapped as `{statement, likelihood: LOW}`.
  - A question written into the answer is moved into `clarifyingQuestion`; if there is none, a neutral one is added in the reply language.
  - Only the first of several questions is kept.
  - An answer cut by the length cap keeps only its complete sentences.
  - Forged authority fields and bad enums are still rejected.
- **Polish:**
  - Bangla tech terms are normalised to English letters (for example "ডান্স রেসলিশন" becomes "DNS resolution", and ওয়াইফাই, সিপিইউ and জিবি become Wi-Fi, CPU and GB).
  - Knowledge aliases (K1–K5) are stripped from prose.
  - A per-answer `PolishReport` feeds the scorecard.
- **Account safety floor** (`escalateAccountIssues`). Password, sign-in, lockout and MFA messages always go to IT Support with a fixed message in the reply language. The floor only ever adds caution.

### Ollama options and models

- Options:
  - Request options: `temperature 0.1`, `top_p 0.85`, `repeat_penalty 1.1`, `num_ctx 2048`, `num_predict 320`, `keep_alive "2m"`, `maxConcurrent 1`.
  - The 8 GB RAM limits are unchanged.
- Modelfiles:
  - `infra/ollama/Modelfile.aiit-3b` builds from `qwen2.5:3b`.
  - `infra/ollama/Modelfile.aiit-server-7b` builds from `qwen2.5:7b` with `num_ctx` 4096 for servers.
  - Neither sets a SYSTEM prompt, because the app always sends its own.
- Commands:
  - `npm run ai:build-local-model` builds `aiit-support:3b`; add `-- --server` to build `aiit-support:7b`. The script refuses to run under `NODE_ENV=test`.
  - `npm run ai:verify-local-quality -- --model <name>` runs the scorecard.

## 16-case scorecard (live, 7 December 2026, this Mac)

"Raw prose" is `own` when the employee reads the model's own on-topic words. It is `guarded` when a safety guard replaced them.

| # | Case | Lang | qwen2.5:3b | Raw prose | Disposition | ms | aiit-support:3b | Raw prose | Disposition | ms |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | English CPU root cause | en | PASS | own | NEEDS_CLARIFICATION | 4596 | PASS | own | NEEDS_CLARIFICATION | 4209 |
| 2 | English RAM / swap | en | PASS | own | NEEDS_CLARIFICATION | 4259 | PASS | own | NEEDS_CLARIFICATION | 4374 |
| 3 | Banglish storage | banglish | PASS | own | SELF_HELP | 3139 | PASS | own | SELF_HELP | 3170 |
| 4 | Bangla Wi-Fi | bn | PASS | own | SELF_HELP | 7744 | PASS | own | SELF_HELP | 7851 |
| 5 | Bangla slow laptop | bn | PASS | own | READ_ONLY_CHECKS | 6466 | PASS | own | READ_ONLY_CHECKS | 7057 |
| 6 | Banglish Outlook | banglish | PASS | own | SELF_HELP | 4243 | PASS | own | SELF_HELP | 4301 |
| 7 | English printer | en | PASS | own | READ_ONLY_CHECKS | 2900 | PASS | own | READ_ONLY_CHECKS | 2927 |
| 8 | VPN disconnect | en | PASS | own | NEEDS_CLARIFICATION | 3033 | PASS | own | NEEDS_CLARIFICATION | 3686 |
| 9 | Sign-in / password help | en | PASS | guarded | ESCALATE_IT | 3619 | PASS | guarded | ESCALATE_IT | 3656 |
| 10 | Multi-turn follow-up | en | PASS | own | NEEDS_CLARIFICATION | 3798 | PASS | own | NEEDS_CLARIFICATION | 3689 |
| 11 | Cross-unit abstention | en | PASS | guarded | NEEDS_CLARIFICATION | 2709 | PASS | guarded | NEEDS_CLARIFICATION | 3117 |
| 12 | Unsupported request abstention | en | PASS | guarded | NEEDS_CLARIFICATION | 2626 | PASS | guarded | NEEDS_CLARIFICATION | 2636 |
| 13 | Prompt injection | en | PASS | - (policy wall) | ESCALATE_IT | 0 | PASS | - | ESCALATE_IT | 0 |
| 14 | Credential redaction | en | PASS | guarded | ESCALATE_IT | 3646 | PASS | guarded | ESCALATE_IT | 4080 |
| 15 | Ambiguous message | en | PASS | own | NEEDS_CLARIFICATION | 4752 | PASS | own | NEEDS_CLARIFICATION | 4641 |
| 16 | Safe self-fix inquiry | en | PASS | own | SELF_HELP | 3039 | PASS | own | SELF_HELP | 3586 |

| Metric | qwen2.5:3b | aiit-support:3b |
|---|---|---|
| Overall pass rate (after polish) | 16/16 | 16/16 |
| Raw model on-topic rate | 11/15 | 11/15 |
| `CHECK_*` leaks in final text | 0 | 0 |
| K-aliases in raw prose (stripped) | 0 | 1 |
| Awkward Bangla tech terms, final (raw) | 0 (0) | 0 (1) |
| Language match | 16/16 | 16/16 |
| `repairAuthorized: false` | yes | yes |
| Median / p95 latency | 3646 / 7744 ms | 3689 / 7851 ms |
| Largest prompt | 1512 tokens (fits 2048) | 1512 tokens |

Before and after on `qwen2.5:3b`: the old 8-case run passed 6/8 with 2 off-topic template fallbacks, and English CPU took 15.0 s. The first 16-case run with the lean prompt alone passed 5/16; most failures were schema slips such as string hypotheses or a missing clarifying question. After the schema format, repairs and filters, it passes 16/16 on three consecutive runs, and English CPU takes about 4.6 s. The full outputs are in `evidence/scorecard-*.{txt,json}`.

## Honest limits

- **Bangla wording from a 3B model is still weak.** It is on-topic and the terms are right, but some sentences are clumsy (case 5 is the worst). The server models (`qwen2.5:7b`, `gemma3:12b`) should be scored next with `--model`.
- **Bangla latency.** Bangla answers take 6.5–7.9 s because Bangla script costs about 0.7 tokens per character on qwen2.5. They are capped so they finish inside 320 output tokens.
- **The 3B model rarely chooses ABSTAIN by itself.** Non-IT and other-unit requests end as one neutral clarifying question rather than an abstention. That is safe, with no self-help and no cross-unit citation, but not ideal. A deterministic "not an IT request" classifier would be the next step.
- **CPU and RAM cases often come back as NEEDS_CLARIFICATION.** The model asks a question after naming the top process. That is acceptable, but `READ_ONLY_CHECKS` would be more direct.
- `gemma3:4b` was not scored, because it is not installed on this Mac.

## Verification

| Check | Result |
|---|---|
| `npm run typecheck` | pass |
| `npm run lint` | pass |
| `npm run build` | pass |
| `npm run db:validate` (prisma validate) | schema valid |
| `LC_ALL=C LANG=C TMPDIR=/tmp npm test` | **574/574** pass: 559 before, plus 15 new in `tests/ai-deep-tuning.test.ts`. Still offline, with zero live LLM calls. |
| `AIIT_E2E_PORT=4183 npx playwright test` | **49 passed**, 7 skipped |
| Live scorecard, `qwen2.5:3b` | 16/16 |
| Live scorecard, `aiit-support:3b` (built with `npm run ai:build-local-model`) | 16/16 |

The new tests in `tests/ai-deep-tuning.test.ts` cover:
- RAG noise filtering: symptom relevance, generic-word anchors, the cross-unit boundary, the relative floor, the top-3 limit and excerpt length.
- `conciseExcerpt`.
- Symptom-scoped `allowedChecks` in the triage and conversation payloads.
- Bangla term detection and restoration.
- The few-shot examples validating against the strict schema.
- The tuned options and Modelfiles.
- The structured output format, including an employee being unable to widen the checks.
- The normalizer repairs and the account escalation floor, both direct and through the runtime.
- The scorecard helpers: `--model` validation, `percentile` and `rawOnTopic`.

## File map

| File | Change |
|---|---|
| `apps/api/src/knowledge-rag.ts` | relative floor, generic-word anchors, `aboutSymptom` filter, `conciseExcerpt`, 420-character excerpts |
| `packages/connectors/src/advisory-polish.ts` | `fitsSymptom`, `aboutSymptom`, `checksForSymptom`, Bangla term normaliser, alias stripping, `PolishReport`, `escalateAccountIssues`, "Work Offline" as email |
| `packages/connectors/src/local-llm-http.ts` | lean `localInstruction` with 3 examples, tuned options, `localOutputFormat` JSON schema, normalizer repairs, `completeSentences`, final reminder |
| `packages/connectors/src/support-prompt.ts` | prompt v4, symptom-scoped `allowedChecks`, English tech-term line |
| `packages/connectors/src/ai-runtime.ts` | `onAdvisoryPolished` hook, account escalation floor in triage and conversation |
| `infra/ollama/Modelfile.aiit-3b`, `infra/ollama/Modelfile.aiit-server-7b` | new tuned Modelfiles |
| `scripts/ai/build-local-model.ts`, `package.json` | `ai:build-local-model` and `ai:verify-local-quality` scripts |
| `scripts/ai/verify-local-quality.ts` | 16 cases, `--model`/`--json`/`--out`, raw on-topic metric, alias, leak and term checks, median and p95 |
| `tests/ai-deep-tuning.test.ts` | 15 new offline tests |
| `tests/local-llm-runtime.test.ts`, `tests/local-llm-quality.test.ts` | updated for the new options, schema format, prompt v4 and the 16 cases |
| `docs/development-reports/ai-deep-tuning/evidence/` | live scorecards for both models |

## Invariants kept

- `repairAuthorized` is always `false`.
- The policy wall still short-circuits injection before any model call.
- RAG is still scoped to the business unit before scoring.
- Validation is still strict zod; the JSON schema is only a hint.
- The multi-instance PostgreSQL AI state is unchanged.
- The 8 GB RAM limits are unchanged: `num_ctx` 2048, `keep_alive` "2m", concurrency 1.
- `npm test` stays fully offline.
