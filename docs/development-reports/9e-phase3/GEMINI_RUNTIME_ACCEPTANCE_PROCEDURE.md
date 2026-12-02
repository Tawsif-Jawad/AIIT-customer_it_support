# Gemini runtime acceptance

The prior live two-request approval is consumed. **No new external requests were sent in Phase 3.** The committed integration was exercised with an injected transport from the real ticket and proactive incident API routes. It verified sealed evidence, default and circuit fallback, per-scope deduplication, SBU opt-in and exclusion of identifying/raw diagnostic content. The browser regression used the default provider configuration.

## Bounded owner decision

Authorize one dedicated, isolated, single-instance process and a named test SBU. Confirm Gemini API key handling, active Flash-Lite availability, active free-tier quota and approval of the normalized data. Configure `AI_PROVIDER=gemini`, `AIIT_GEMINI_ENABLED=1`, `AIIT_GEMINI_SBUS=<test-sbu>` and `AIIT_GEMINI_PROCESS_BUDGET=2`. Supply `GEMINI_API_KEY` through the approved deployment secret facility. Leave the shared configuration alone.

Use two separate scopes with fresh known-good storage evidence. Open a ticket within Ask AIIT and click **Review device findings**. Wait at least six seconds after the first request started, open an independent proactive incident and click the same action. Confirm the provider running mode, expected normalized cause, one request per scope, no provider call on repeat clicks, and unchanged repair/authorization state. An insufficient-evidence review must remain local and consume zero provider requests. The UI shows only a safe explanation for employees.

Use `gemini-3.5-flash-lite`, one candidate per request, at most 2,500 input tokens and 1,024 output tokens per request including thinking, a 15-second deadline, no retries and no tools. The required expenditure is USD 0 on a confirmed Free Tier. The Phase 1 pricing estimate for those bounds was USD 0.00662 on paid tier and is useful only as historical context. Confirm project availability and current quota before authorizing. Stop on any unexpected response, usage, cost, timeout, quota or authorization signal. Record only safe mode, failure category, usage, evidence class and count.

The runtime cap, cache, spacing and breaker are per process. A process restart resets them. Multi-instance or recurring production deployments require a durable shared budget and an audited grant. Two consecutive failures open the breaker and quota/authentication/billing opens it immediately. A failed advisory falls back without requesting another call. No configuration here grants repair authority.

[Phase 2 live pack](../9e-phase2/M9E_PHASE2_VALIDATION_REPORT.md) · [Phase 1 schema and scope](../9e-phase1/LIVE_GEMINI_ACCEPTANCE_PROCEDURE.md)
