# aiit-brain: fine-tuning pipeline

Everything needed to fine-tune a small local model on AIIT's support format, train it on Google Colab Pro, and
decide with numbers whether it beats the stock base model.

| File | What it does |
|---|---|
| `corpus.ts` | Scenario templates for the 10 domains in English, Bangla and Banglish (all fictional, no PII, no SBU policy) |
| `dataset-core.ts` | Renders examples through AIIT's real prompt code, validates them, stratified split, leakage checks |
| `generate-dataset.ts` | `npm run ml:dataset`: writes `data/train.jsonl`, `val.jsonl`, `heldout_test.jsonl`, `dataset-manifest.json` |
| `validate-dataset.ts` | `npm run ml:validate-dataset`: independent re-check of the files on disk (exit 1 on any problem) |
| `AIIT_Brain_QLoRA_ColabPro.ipynb` | Unsloth QLoRA notebook for Colab Pro (L4 / A100), exports a Q4_K_M GGUF to Drive |
| `../../infra/ollama/Modelfile.aiit-brain-{3b,7b}` | Ollama import of the trained GGUF (ChatML, temperature 0.1) |
| `../../scripts/ai/eval-brain-heldout.ts` | `npm run ai:eval-brain`: head-to-head on the held-out set + 16-case scorecard, ADOPT / REJECT |

The JSONL files and `models/` are git-ignored; regenerate them any time (same seed, byte-identical output, digests in
the committed `data/dataset-manifest.json`).

## Data rules
- Every assistant target is AIIT's `supportAdvisorySchema` (Zod) in the exact key order, survives the runtime
  grounding/polish/escalation passes unchanged, and fits the local JSON-schema grammar caps.
- No `repairAuthorized` or other authority field, no `CHECK_*` codes or `K1` aliases in prose, tech terms stay in
  English letters in Bangla answers, never asks for a password or OTP, never claims to have run anything.
- Account/MFA/lockout and security cases are always `ESCALATE_IT`; non-IT and other-unit requests are a clean `ABSTAIN`.
- Split 85 / 10 / 5 by leakage group (a scenario phrasing plus its key slots), so near-identical variants never
  straddle splits; anything similar to the 16-case scorecard is dropped. The held-out file never goes to Colab.

## Train on Colab Pro
1. `npm run ml:dataset && npm run ml:validate-dataset` (must print `PASS`).
2. Upload `data/train.jsonl`, `data/val.jsonl` and `data/dataset-manifest.json` to Google Drive folder `MyDrive/aiit-brain/`.
   Do not upload `heldout_test.jsonl`.
3. Open `AIIT_Brain_QLoRA_ColabPro.ipynb` in Colab (File -> Upload notebook), Runtime -> Change runtime type -> L4 or A100,
   leave `MODEL_TIER = "3b"`, then Runtime -> Run all and allow Drive access.
4. Download `MyDrive/aiit-brain/output/aiit-brain-3b-q4_k_m.gguf` into `ml/aiit-brain/models/`.

## Import and compare on the Mac
```bash
OLLAMA_HOST=127.0.0.1:11434 ollama serve      # in its own terminal, if not running
npm run ai:build-local-model -- --brain       # ollama create aiit-brain:3b -f infra/ollama/Modelfile.aiit-brain-3b
npm run ai:eval-brain -- --baseline qwen2.5:3b --candidate aiit-brain:3b --out aiit-brain-eval.json
```
The eval exits 0 on ADOPT and 2 on REJECT. Only on ADOPT switch the runtime with `AIIT_LOCAL_LLM_MODEL=aiit-brain:3b`.
For the server, set `MODEL_TIER = "7b"` in the notebook and use `--brain --server` / `aiit-brain:7b`.

## Honest limits
The held-out set shares phrasing templates with training (only slots and decoration differ), so it measures
in-distribution generalisation. The hand-written 16-case scorecard is the out-of-distribution check; weigh both.
