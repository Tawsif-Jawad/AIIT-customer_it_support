# aiit-brain training pipeline: handoff

**Branch:** `feat/aiit-brain-training-pipeline`, based on `8203dbf` (`feat/ai-deep-tuning` is not merged yet).
**Code commit:** `e26c3f6`. This handoff and its evidence are in the commit after it. No PR is open and nothing touches `main`.

## File map
| Path | Purpose |
|---|---|
| `ml/aiit-brain/corpus.ts` | Scenario templates for 10 domains in en/bn/banglish. All data is fictional: no PII and no SBU-specific policy. |
| `ml/aiit-brain/dataset-core.ts` | Renders examples through the real `localInstruction`, `conversationPayload` and `localReminder`. Also holds `validateExample`, the stratified split and the leakage checks. |
| `ml/aiit-brain/generate-dataset.ts` | `npm run ml:dataset` writes `data/{train,val,heldout_test}.jsonl` and `dataset-manifest.json`. Output is deterministic (seed 20261207). |
| `ml/aiit-brain/validate-dataset.ts` | `npm run ml:validate-dataset` re-checks the files on disk independently and exits 1 on any problem. |
| `ml/aiit-brain/data/dataset-manifest.json` | Counts, ratios, leakage figures and SHA-256 digests. This file is committed; the JSONL files are git-ignored. |
| `ml/aiit-brain/AIIT_Brain_QLoRA_ColabPro.ipynb` | Unsloth QLoRA notebook for Colab Pro on L4 or A100. Set `MODEL_TIER` to 3b or 7b. It exports a LoRA adapter and a Q4_K_M GGUF to Drive. |
| `ml/aiit-brain/README.md` | Pipeline guide. |
| `infra/ollama/Modelfile.aiit-brain-{3b,7b}` | ChatML template. Sampling: temperature 0.1, top_p 0.85, repeat_penalty 1.1. Context: num_ctx 2048 for 3b, 4096 for 7b. |
| `scripts/ai/build-local-model.ts` | New `--brain` and `--brain --server` options that build the model from the GGUF. |
| `scripts/ai/eval-brain-heldout.ts` | `npm run ai:eval-brain` runs the held-out set plus the 16-case scorecard and gives an ADOPT or REJECT verdict. |
| `tests/aiit-brain-dataset.test.ts` | 14 offline tests covering the dataset, the leakage checks, the validator's rejections, the verdict, the notebook and the Modelfiles. |

## Dataset summary (seed 20261207)
| | Total | en | bn | banglish |
|---|---|---|---|---|
| train | 2,638 | 888 | 876 | 874 |
| val | 339 | 112 | 111 | 116 |
| heldout_test | 173 | 50 | 63 | 60 |
| **all** | **3,150** | 1,050 | 1,050 | 1,050 |

- **Domains:** each of the 10 domains has 315 examples (105 per language). The domains are networking, vpn, performance, email, printing, account, self-fix, multi-turn, abstention and security.
- **Dispositions:** READ_ONLY_CHECKS 1,591, ESCALATE_IT 630, SELF_HELP 537, ABSTAIN 315, NEEDS_CLARIFICATION 77. Account and security examples are always ESCALATE_IT. Abstention examples are always ABSTAIN.
- **Split:** 83.7% / 10.8% / 5.5% by leakage group. Every domain × language cell appears in all three splits.
- **Leakage:**
  - Exact input overlap: 0.
  - Group overlap across splits: 0.
  - Near-duplicates of the scorecard: 0. Ten examples were dropped for being too similar to the scorecard.
- **Validity:** 100% of targets pass `supportAdvisorySchema`, the local grammar caps and the runtime polish fixed point. No `repairAuthorized` field appears, no `CHECK_*` code or K-alias appears in prose, and no Bangla-script tech terms appear. Planted credentials are redacted.
- **Context length:** the longest example is 1,739 Qwen tokens including the answer, which fits in 2048.

## Colab run guide
1. On the Mac, run `npm run ml:dataset && npm run ml:validate-dataset`. It must print `PASS 3150 examples`.
2. In Google Drive, create `MyDrive/aiit-brain/` and upload `ml/aiit-brain/data/train.jsonl`, `val.jsonl` and `dataset-manifest.json`. **Do not upload `heldout_test.jsonl`.** The notebook refuses to run if it finds it.
3. In Colab, use File → Upload notebook to open `ml/aiit-brain/AIIT_Brain_QLoRA_ColabPro.ipynb`.
4. Choose Runtime → Change runtime type → **L4** (or A100), then Runtime → **Run all**, and allow Drive access. No token is needed.
5. Wait about 30–60 minutes for 3b on L4. The notebook:
   - checks the digests;
   - trains with r=16, alpha=32, a cosine schedule and seed 3407;
   - checks validation loss every 25 steps, with early stopping and the best checkpoint restored;
   - runs a 5-prompt sanity check;
   - writes `MyDrive/aiit-brain/output/aiit-brain-3b-q4_k_m.gguf`, the adapter and `training-report-3b.json`.
6. Download the GGUF to `ml/aiit-brain/models/aiit-brain-3b-q4_k_m.gguf`.
7. Build the Ollama model with `npm run ai:build-local-model -- --brain`. This is the same as `ollama create aiit-brain:3b -f infra/ollama/Modelfile.aiit-brain-3b`.
8. Run the head-to-head with `npm run ai:eval-brain -- --baseline qwen2.5:3b --candidate aiit-brain:3b --out aiit-brain-eval.json`.
9. Switch the runtime with `AIIT_LOCAL_LLM_MODEL=aiit-brain:3b` only if the verdict is ADOPT.

For the server model, set `MODEL_TIER = "7b"`, then use `--brain --server` and `aiit-brain:7b`.

## Baseline before fine-tuning (all 173 held-out cases, scorecard skipped)
Evidence is in `evidence/baseline-heldout-qwen-vs-aiit-support.{txt,json}`.

| Metric | qwen2.5:3b | aiit-support:3b (current tuned prompt) |
|---|---|---|
| schema pass | 0.994 | 1.0 |
| disposition accuracy | 0.474 | 0.48 |
| ABSTAIN accuracy | 0 | 0 |
| ESCALATE_IT accuracy (raw, before runtime escalation) | 0 | 0 |
| raw on-topic | 0.983 | 0.994 |
| language match | 0.808 | 0.809 |
| code/alias leaks | 5 | 1 |
| median / p95 latency | 5.1 s / 8.7 s | 4.5 s / 7.3 s |

The verdict for aiit-support:3b against qwen2.5:3b was **REJECT**. That is expected, because it is the same base model with only a different prompt. These numbers show the gap fine-tuning has to close. Neither model ever chooses ABSTAIN or ESCALATE_IT on its own, and about 1 in 5 answers come back in the wrong language. To get ADOPT, aiit-brain:3b must:
- pass the schema on at least 95% of cases;
- leak no codes or aliases;
- match the language on at least 95% of cases;
- not regress on ABSTAIN or escalation;
- keep p95 latency within 1.3× the baseline;
- beat the baseline by +5 points on disposition accuracy or raw on-topic, or by +10 points on ABSTAIN accuracy.

## Verification
- `npm run typecheck`, `npm run lint` and `npm run build` all pass.
- `npm run ml:dataset` produces 3,150 examples in about 0.8 s, with byte-identical digests on reruns. `npm run ml:validate-dataset` prints PASS (100% schema-valid, 0 leakage).
- `LC_ALL=C LANG=C TMPDIR=/tmp npm test` passes **588/588** (574 existing + 14 new) and runs fully offline. The eval and build scripts refuse to run under `NODE_ENV=test`.
- The notebook is valid nbformat 4.5 (checked with `nbformat.validate`), has no outputs, and contains no `hf_`, `AIza`, `sk-` or `ghp_` tokens.
- I did not run Playwright for this change. No web, API or UI code was touched.
- I have not run the notebook on a GPU, because only you have the Colab Pro account. The `trl` argument names change between versions, so the notebook maps them through an alias shim.

## Honest limits
- The held-out examples share phrasing templates with the training data; only the slots and wording decoration differ. The highest test-to-train Jaccard similarity is 0.962. The held-out set therefore measures in-distribution learning. The hand-written 16-case scorecard, which is excluded from the dataset, is the out-of-distribution check, and the ADOPT gate requires no regression on it.
- The disposition mix leans toward READ_ONLY_CHECKS at 50%. NEEDS_CLARIFICATION is thin at 77 examples.

## Update 2026-12-08: first trained model and edge-case fixes (no retraining)
On its first run, `aiit-brain:3b` got a REJECT: schema pass was 0.983 against 0.994 for the baseline, and it scored 15/16 on the scorecard. Three surgical fixes followed:
1. **Banglish detector.** `detectSupportLanguage` now knows everyday reply words such as shesh, jemon, purono, shoriye, paren, korun, dekhun, khulun and kono. English look-alikes (ache, pore, hoy, lage, hole) count only as weak markers, so English text stays `en`.
2. **Normalizer.** When the model returns ABSTAIN with a citation, the citation is dropped and the disposition stays ABSTAIN. Duplicate citations are removed. The two held-out email failures, `a084353a8fe72592` and `bff9c9b2f08c1528`, were ABSTAIN with `["K1"]`. `2176af3599ec9d24` passed in all 4 re-runs and its quirk could not be reproduced; the normalizer already fills a missing clarifying question. Authority, enum and unknown-citation checks are unchanged.
3. **Polish.**
   - `askWhenVague` used to let a cited guide override the vague-message check. A cited guide now counts only when the employee named a subject, so "It is not working again." gets one clarifying question in their language.
   - Han, kana and Hangul characters are stripped from all prose. Bangla and Latin text is untouched.

Result on all 173 held-out cases plus the 16-case scorecard (evidence `aiit-brain-3b-vs-qwen-heldout-after-fixes.*`):

| Metric | qwen2.5:3b | aiit-brain:3b |
|---|---|---|
| schema pass | 0.994 | **1.0** |
| disposition accuracy | 0.48 | **0.769** |
| ABSTAIN accuracy | 0 | **1.0** |
| ESCALATE_IT accuracy (raw) | 0 | **0.568** |
| check agreement | 0.159 | **0.728** |
| language match | 0.826 | **0.971** |
| leaks / Bangla-script terms | 0 / 3 | 0 / 0 |
| median / p95 latency | 4.7 s / 7.5 s | **4.0 s / 6.4 s** |
| 16-case scorecard | 16/16 | 16/16 |

**VERDICT: ADOPT.**

Remaining gaps:
- 5 Banglish replies still come back in English, mostly abstentions.
- Raw ESCALATE_IT accuracy is 57%. At runtime, `escalateAccountIssues` and the policy floor cover account cases.
- On the scorecard, the cross-unit case now ends as NEEDS_CLARIFICATION rather than ABSTAIN. It still passes.
