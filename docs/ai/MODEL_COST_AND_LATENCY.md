# Stage 6B.2 cost and latency

The deterministic v1 assisted adapter measured 0.0205 ms median and 0.200 ms p95. Text-only measured 0.0063 ms median and 0.0112 ms p95. Assisted CPU time was about 7.2 ms across the pass and process RSS was approximately 95.5–95.9 MB. These are adapter measurements from the local run. Genuine inference latency, timeouts, throughput, token use and per-ticket costs remain unmeasured.

OpenAI lists Standard short-context Terra rates of USD 1 per million input tokens, USD 0.05 per million cached input tokens and USD 5 per million output tokens. For measured per-ticket averages U (uncached input), C (cached input), O (billable output), and any measured cache-write or service surcharge S in USD, multiply `(U + 0.05*C + 5*O)/1,000,000 + S` by the monthly ticket count. [Model pricing](https://developers.openai.com/api/docs/models/gpt-6.1-terra) · [Pricing details](https://developers.openai.com/api/docs/pricing)

| Monthly tickets | Terra inference estimate |
| ---: | --- |
| 1,000 | Pending measured usage |
| 5,000 | Pending measured usage |
| 10,000 | Pending measured usage |
| 50,000 | Pending measured usage |

Zero cloud inference requests were made and no model API spend was incurred by this run. The USD 5 proposed exploratory ceiling requires approval. A proposed ceiling of 38 requests, 95,000 total uncached input tokens and 19,456 total billable output tokens would cost about USD 0.1923 at those Standard rates, assuming no cache writes or surcharges. This is hypothetical cap arithmetic, not a forecast. Bound tokens before sending and account for reasoning tokens, timeouts, errors and unavoidable per-call overhead. No retries in the exploratory proposal.

The host is an Apple M3 (8 CPU cores, 10 GPU cores), with 8 GiB unified RAM and about 30 GiB free disk. Ollama app metadata reports version 0.40.17. The upstream files total 16.4 GB and exceed unified RAM before overhead. Ollama lists the proposed Q4_K_M artifact at 5.2 GB. As a planning estimate, a 4,096-token FP16 KV cache adds about 576 MiB from 36 layers, 8 KV heads and 128-dimensional keys and values. Weight plus KV footprint would be about 5.4 GiB before runtime, OS and workspace overhead. Disk looks sufficient for the quantized artifact. Memory headroom is tight on this machine. Measure cold and warm throughput, peak RSS, unified memory pressure, swap and electricity separately from hardware and maintenance costs on the authorized host. [Upstream files](https://huggingface.co/Qwen/Qwen3-8B/tree/main) · [Quantized model metadata](https://ollama.com/library/qwen3:8b-q4_K_M/blobs/a3de86cd1c13)

The two-second offline evaluator deadline remains unchanged and covers adapter/replay calls, not historical inference latency. Feasibility of a two-second live response remains unknown for both candidates. If authorized, use a separately recorded capped collection deadline, report exceedance of two seconds alongside timeout rate, and separate cold and warm measurements. No runtime deadline adjustment is proposed.
