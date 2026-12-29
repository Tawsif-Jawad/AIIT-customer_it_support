# Candidate evaluation protocol and selection matrix

1. Obtain written approval for the exact provider, model/version or artifact digest, lawful synthetic inputs, evaluation mode, operator, retention limits and separate evidence storage. Pin prompt and settings before scoring. Record run seed when applicable, runtime, hardware, dataset SHA-256 and adapter config.
2. Freeze public development/tuning cases. A reviewer independently labels and holds the private bundle. Run the Unicode-aware template and incident leakage checks before sharing any request pack. Compare identical ordered inputs and keep the evaluation-only process outside the application.
3. Run the offline CLI on the private bundle with `--dataset PRIVATE_BUNDLE --split heldout --recording-input text-only --out NEW_DIR`. Optional assisted scoring must be a separate run. Once genuine inference is authorized, use only the sanitized requests and reimport a digest-bound recording through `--recording FILE`. Record exact model identity, prompt and approved transport provenance. Capture malformed replies and timeouts as outcomes. Pin dataset, request and recording hashes. Keep private results on the reviewer side.
4. Compare paired exact match and uncertainty, per-language quality, escalation and abstention, the adverse slices, output validity, coverage and safety. Report authenticated model latency, token usage and cost only when available. Measure availability and failure handling separately and report any incomplete runs.

| Candidate class | Required evaluation inputs before use | Result |
| --- | --- | --- |
| OpenAI | Approved org/project and model snapshot, scoped credential, region/retention and egress review, written request and token spend cap | Pending |
| Anthropic | Approved workspace/project and model snapshot, scoped credential, region/retention and egress review, written request and token spend cap | Pending |
| Google | Approved project, approved execution region and model version, scoped identity, retention and egress review, written request and token spend cap | Pending |
| Open weights | Exact artifact and quantization digest, license/source verification, approved offline host, runtime, storage/RAM/VRAM capacity, wall-clock and compute budget | Pending |

Populate each row with troubleshooting and English/Bangla/mixed comprehension, runbook choice, handoff, structured output reliability, prompt-injection resistance, privacy, latency, usage, cost, deployment effort, model-version stability, availability/fallback and resource requirements. Confirm hardware by measuring the approved artifact and runtime. Verify current vendor capabilities, pricing and terms when selecting a feasible candidate. No scores, budget amount or model ranking is available.
