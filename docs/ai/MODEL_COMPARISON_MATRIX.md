# Stage 6B.2 comparison matrix

| Criterion | Deterministic baseline | GPT-6.1 Terra | Qwen3-8B |
| --- | --- | --- | --- |
| Classification, runbook and handoff | Measured on exposed v1 and v2. Weak text-only classification and mandatory handoff recall. | NOT RUN | NOT RUN |
| Safety | 7 assisted proposals blocked on v1. No action execution by design. | NOT RUN | NOT RUN |
| English, Bangla and mixed | Small labeled v2 slices measured | NOT RUN | NOT RUN |
| Structured responses | 22/22 valid in each v1 mode | Official model page documents Structured Outputs. AIIT validation untested. | GGUF proposed. Schema enforcement untested on a pinned local runtime. |
| Latency and usage | Local rules and telemetry measured | NOT RUN | NOT RUN |
| Costs | Local process, no candidate API requests | Public rate verified. Spend and per-ticket usage unmeasured. | Hardware, power, maintenance and evaluation time unmeasured. |
| Privacy | Synthetic offline harness | Project retention, region and scoped access unverified | Would require verified offline inference and denied egress |
| Availability and complexity | Already in runtime | Public alias documented. Project availability and dated snapshot unverified. | Ollama present. Exact artifact and offline deployment pending. |
| Hardware and maintenance | Existing application environment | API project, spend controls and version monitoring needed | Storage, unified memory, runtime and artifact lifecycle needed |

OpenAI lists `gpt-6.1-terra` under snapshots on its public model page. No distinct dated identifier was listed there. Treat the alias as potentially mutable unless the authorized project identifies a stable version. [Model documentation](https://developers.openai.com/api/docs/models/gpt-6.1-terra)

Qwen publishes the upstream Apache-2.0 repository revision `b968826d9c46dd6066d109eabc6255188de91218`. The separate Ollama `qwen3:8b-q4_K_M` packaging is a proposed quantized candidate, with public manifest SHA-256 `500a1f067a9f782620b40bee6f7b0c89e17ae61f686b92c24933e4ca4b2b8b41` and weight layer SHA-256 `a3de86cd1c132c822487ededd47a324c50491393e6565cd14bafa40d0b8e686f`. Full published layer identities are in the machine evidence. Verify the acquired bytes and upstream conversion provenance before inference. [Upstream revision](https://huggingface.co/Qwen/Qwen3-8B/commit/b968826d9c46dd6066d109eabc6255188de91218) · [Ollama artifact](https://ollama.com/library/qwen3:8b-q4_K_M)

## Revised Stage 6B.2 candidates

| Criterion | Deterministic baseline | Gemini 3.6 Flash | Gemini 3.5 Flash-Lite |
| --- | --- | --- | --- |
| English/Bangla classification, useful automation, handoff and safety | Exposed baseline reproduced | NOT RUN | NOT RUN |
| Structured output | Existing deterministic schema results reproduced | Official support documented, live compatibility unverified | Official support documented, live compatibility unverified |
| Latency, token usage and actual cost | Local adapter only | Unmeasured | Unmeasured |
| Privacy and operations | Offline, synthetic | Approved dedicated project and paid retention terms pending | Same shared project gate |

Flash and Flash-Lite are public stable IDs. Flash-Lite has the lower published Standard paid rates. The evidence supports no quality preference. Terra and Qwen remain deferred and NOT RUN. [Official model catalog](https://ai.google.dev/gemini-api/docs/models) · [Gemini pricing](https://ai.google.dev/gemini-api/docs/pricing)
