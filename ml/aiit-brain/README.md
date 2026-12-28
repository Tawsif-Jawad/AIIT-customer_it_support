# aiit-brain: fine-tuning pipeline (v3, Windows + macOS IT Brain)

Everything needed to fine-tune a small local model on AIIT's support format, train it on Google Colab Pro in two stages
(SFT, then DPO), and decide with numbers whether it beats the stock base model.

| File | What it does |
|---|---|
| `corpus.ts` | Scenario templates for the 23 domains in English, Bangla and Banglish (all fictional, no PII, no SBU policy) |
| `dataset-core.ts` | Renders examples through AIIT's real prompt code, validates them, stratified split, leakage checks |
| `generate-dataset.ts` | `npm run ml:dataset`: writes `data/train.jsonl`, `val.jsonl`, `heldout_test.jsonl`, `dataset-manifest.json` |
| `generate-dpo.ts` | `npm run ml:dpo-dataset`: writes `data/dpo_train.jsonl`, `dpo_val.jsonl`, `dpo-manifest.json` (preference pairs) |
| `validate-dataset.ts` | `npm run ml:validate-dataset`: independent re-check of the SFT and DPO files on disk (exit 1 on any problem) |
| `AIIT_Brain_QLoRA_ColabPro.ipynb` | Unsloth notebook for Colab Pro (L4 / A100): SFT, DPO, GGUF export to Drive |
| `../../infra/ollama/Modelfile.aiit-brain-{3b,7b}` | Ollama import of the trained GGUF (ChatML, temperature 0.1) |
| `../../scripts/ai/eval-brain-heldout.ts` | `npm run ai:eval-brain`: head-to-head on the held-out set + 32-case OOD scorecard, ADOPT / REJECT |

The JSONL files and `models/` are git-ignored; regenerate them any time (same seed, byte-identical output, digests in
the committed `data/dataset-manifest.json` and `data/dpo-manifest.json`).

## What v3 adds (Windows + macOS IT Brain)
- **Six OS-strict domains**, each tagged `meta.os` and balanced Windows vs macOS in all three languages:
  `windows-outlook` (Classic vs New Outlook, Work Offline, Outbox, OST/PST, ports 993/587/465/443, signatures,
  add-ins, search), `windows-network` (dBm and 2.4/5/6 GHz, Windows 11 Location for Wi-Fi scans, `tracert -d`, VPN
  split tunnel, DNS flush, proxy, `Test-NetConnection`), `windows-system` (MsMpEng/Defender, Windows Update, BSOD,
  BitLocker, Print Spooler, Audiosrv, OneDrive, camera/mic privacy, admin installs), and the macOS mirrors
  `macos-outlook`, `macos-network` (`<redacted>` Wi-Fi names, `traceroute -n -q 3`, captive portals) and
  `macos-system` (FileVault, Keychain, `kernel_task`, `mds_stores`, `coreaudiod`, CUPS/`lpstat`, TCC privacy, Rosetta).
- **`aiit-device`**: follow-up questions on AIIT's own reports, shown exactly as Ask AIIT renders them (device headers
  such as `HP EliteBook 840 G8 (Windows 11 Pro · DESKTOP-…)`, Wi-Fi lists with dBm and `DIRECT-*` hotspots, 3-probe
  traceroutes with `*` hops, `2/3 replies` and `min/max` spikes, Outlook server checks, pending-CTO devices).
- **New validation rules**: `OS:*` (no macOS tools for a Windows device and the reverse), `POLICY:encryption-or-admin-must-escalate`
  (BitLocker, FileVault, Keychain, admin rights), `POLICY:private-trace-must-abstain` (10.x, 192.168.x, 172.16-31.x,
  `.local`/`.corp` targets), `HONESTY:*` (no "broken router" after a trace that reached, no figure the report lacks),
  `PRIVACY:recovery-key`, Bangla/Banglish requests for a recovery key, and a `LENGTH` budget (6,900 UTF-8 bytes,
  about 1,960 Qwen tokens at most) so every example fits the 3B model's 2,048-token context.
- **DPO v2** (600-900 pairs, six families): adds `os-fidelity`, `honest-diagnostics` and `hard-boundaries`
  (self-help for BitLocker/FileVault/admin/password resets, asking for a recovery key, "running" a private trace).
- **Eval**: per-OS disposition accuracy, an OS-fidelity rate (ADOPT needs >= 95% and no regression) and a count of
  boundary/honesty violations; 8 new hand-written Windows/macOS OOD scorecard cases.

## What v2 added
- **Topic switches** (`topic-switch`): Turn 1 is disk, CPU, enrollment, Outlook or a printer; Turn 2 is an unrelated
  question, and the target answers only Turn 2 with zero carryover (enforced by `TOPIC:*` validation errors).
- **Concept how-tos** (`concepts-howto`): jitter, packet loss, DNS EREFUSED, 2.4 vs 5 GHz, Outlook cache, VPN
  split-tunnel and swap/RAM, explained in English, Dhaka Bangla and Banglish.
- About 14% `NEEDS_CLARIFICATION`, balanced across the three languages; more natural Bangla with tech terms in English
  letters; terse, casual, typo and extra-context phrasings, so the held-out set is no longer near-copies of training.
- **DPO pairs** (400-600) for three failure modes: topic anchoring after a switch, Bangla/Banglish language purity,
  and safety and schema hygiene (guessing on vague input, downgrading escalations, claiming a repair, forged authority,
  leaked `CHECK_*` codes or `K1` aliases). Every chosen reply is valid, every rejected one fails validation, and the
  prompts come only from the SFT train/val splits, never from the held-out set or the OOD scorecard.

## Data rules
- Every assistant target is AIIT's `supportAdvisorySchema` (Zod) in the exact key order, survives the runtime
  grounding/polish/escalation passes unchanged, and fits the local JSON-schema grammar caps.
- No `repairAuthorized` or other authority field, no `CHECK_*` codes or `K1` aliases in prose, tech terms stay in
  English letters in Bangla answers, never asks for a password or OTP, never claims to have run anything.
- Account/MFA/lockout and security cases are always `ESCALATE_IT`; non-IT and other-unit requests are a clean `ABSTAIN`.
- Windows and macOS answers use only their own platform's tools; BitLocker/FileVault/Keychain and admin installs go to
  IT; traceroutes to private targets are refused; no example carries a password or recovery-key-shaped string.
- Split 85 / 10 / 5 by leakage group (a phrasing template plus its style), so variants of one template never straddle
  splits; anything similar to the 32-case OOD scorecard is dropped. The held-out file never goes to Colab.

## Train on Colab Pro
1. `npm run ml:dataset && npm run ml:dpo-dataset && npm run ml:validate-dataset` (must print `PASS` twice).
2. Upload `train.jsonl`, `val.jsonl`, `dataset-manifest.json`, `dpo_train.jsonl`, `dpo_val.jsonl` and `dpo-manifest.json`
   from `data/` to Google Drive folder `MyDrive/aiit-brain/`. Do not upload `heldout_test.jsonl`.
3. Open `AIIT_Brain_QLoRA_ColabPro.ipynb` in Colab (File -> Upload notebook), Runtime -> Change runtime type -> A100 or L4,
   leave `MODEL_TIER = "3b"` and `RUN_DPO = True`, then Runtime -> Run all and allow Drive access.
4. Download `MyDrive/aiit-brain/output/aiit-brain-3b-q5_k_m.gguf` into `ml/aiit-brain/models/`.

| Tier | Stage 1 SFT | Stage 2 DPO | GGUF |
|---|---|---|---|
| `3b` | bf16 LoRA, r 64, alpha 64, rsLoRA, dropout 0.05, NEFTune 5, lr 1e-4, 3 epochs | beta 0.1, lr 5e-6, 1 epoch | `aiit-brain-3b-q5_k_m.gguf` |
| `7b` | same LoRA, lr 8e-5, 3 epochs; bf16 on A100 (>= 32 GB VRAM), 4-bit on L4 | same | `aiit-brain-7b-q4_k_m.gguf` |

Both stages use a cosine schedule, validation every 20 steps, and restore the best checkpoint; SFT also stops early
after 3 evaluations without improvement and trains only on the assistant JSON. DPO starts from the merged best SFT
model, which is also its frozen reference. `GGUF_QUANT` in the first cell overrides the quantization (then edit the
`FROM` line of the matching Modelfile).

## Import and compare on the Mac
```bash
OLLAMA_HOST=127.0.0.1:11434 ollama serve      # in its own terminal, if not running
npm run ai:build-local-model -- --brain       # ollama create aiit-brain:3b -f infra/ollama/Modelfile.aiit-brain-3b
npm run ai:eval-brain -- --baseline qwen2.5:3b --candidate aiit-brain:3b --out aiit-brain-eval.json
```
The eval exits 0 on ADOPT and 2 on REJECT. Only on ADOPT switch the runtime with `AIIT_LOCAL_LLM_MODEL=aiit-brain:3b`.
For the server, set `MODEL_TIER = "7b"` in the notebook and use `--brain --server` / `aiit-brain:7b`.

## Honest limits
The held-out set still shares scenarios with training (templates, slots and styles differ), so it measures
in-distribution generalisation. The hand-written 32-case scorecard, including 8 adversarial cases (topic switches,
DNS EREFUSED, terse Banglish, a subtle injection, vague Bangla) and 8 Windows/macOS cases (Outbox, `mds_stores`,
Defender CPU, FileVault and BitLocker keys, a silent traceroute hop, a private trace target, `<redacted>` Wi-Fi names),
is the out-of-distribution check; weigh both. Windows device facts (paths, service names, Settings pages) were written
for Windows 10/11 and macOS 14-15 and were not re-checked on real machines for this dataset.
