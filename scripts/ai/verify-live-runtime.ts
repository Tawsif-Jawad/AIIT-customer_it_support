/**
 * Owner-run, single-request live check of the runtime advisory path.
 *   node scripts/ai/verify-live-runtime.ts --local --ask
 *
 *   GEMINI_API_KEY=... AIIT_GEMINI_MODEL_VERSION=<pinned> node scripts/ai/verify-live-runtime.ts
 *
 *   ... node scripts/ai/verify-live-runtime.ts --ask ["question"]
 *     --ask sends the Ask AIIT proactive-alert question (or the given text) with the approved
 *     proactive-alert guides as grounded evidence, exactly as POST /api/ai/ask would.
 *
 * Sends exactly one fictional, credential-free question through the same GeminiRuntimeOrchestrator the
 * API uses, with retries disabled and the deterministic fallback reported as a failure. Prints latency,
 * whether the served model version matches the pin, token usage, estimated cost and PASS/FAIL.
 * The API key is never printed; any text that could contain it is redacted before output.
 * Nothing is written to a database and no corporate system is contacted.
 */
import { createAIOrchestrator, newAIRequestId, readAIRuntimeConfig, type GeminiRuntimeDeps } from '../../packages/connectors/src/ai-runtime.ts';
import { DeterministicMockAIOrchestrator } from '../../packages/connectors/src/index.ts';
import { retrieveKnowledge } from '../../apps/api/src/knowledge-rag.ts';
import { PROACTIVE_HEALTH_GUIDES } from '../../apps/api/src/proactive-guides.ts';

export const DEFAULT_ASK = 'AIIT noticed on my device: Sustained memory or swap pressure. What can I safely check?';

export interface LiveCheckReport {
  result: 'PASS' | 'FAIL';
  reason: string | null;
  mode: 'basic' | 'ask'; fallback: boolean; disposition: string | null; citations: number;
  providerHttpStatus?: number | null; providerStatus?: string | null;
  provider: string; model: string; pinnedVersion: string; servedVersion: string | null; versionMatch: boolean;
  latencyMs: number; fetchCalls: number;
  usage: { inputTokens: number; outputTokens: number } | null;
  estimatedCostMicroUsd: number | null;
  grounded: boolean; answerChars: number; repairAuthorized: false;
  rejectedFields?: string[];
}

export async function verifyLiveRuntime(env: Record<string, string | undefined> = process.env, deps: GeminiRuntimeDeps = {},
  ask: string | null = null, local = env.AIIT_AI_PROVIDER === 'local-with-fallback'): Promise<LiveCheckReport> {
  const config = readAIRuntimeConfig({ ...env, AIIT_AI_PROVIDER: local ? 'local-with-fallback' : 'gemini', AIIT_AI_MAX_RETRIES: '0', AIIT_AI_CACHE_TTL_MS: '0' });
  const empty = { mode: ask === null ? 'basic' as const : 'ask' as const, fallback: true, disposition: null, citations: 0, provider: local ? 'local-llm-runtime' : 'gemini', model: local ? config.local.model : config.model, pinnedVersion: config.pinnedVersion, servedVersion: null, versionMatch: false,
    latencyMs: 0, fetchCalls: 0, usage: null, estimatedCostMicroUsd: null, grounded: false, answerChars: 0, repairAuthorized: false as const };
  if ((env.NODE_ENV === 'test' || process.env.NODE_ENV === 'test') && !deps.fetch) {
    return { ...empty, result: 'FAIL', reason: 'LIVE_INFERENCE_DISABLED_IN_TEST' };
  }
  if (local && !config.local.origin) return { ...empty, result: 'FAIL', reason: 'LOCAL_ENDPOINT_NOT_CONFIGURED' };
  if (config.configurationError) {
    return { ...empty, result: 'FAIL', reason: 'NOT_CONFIGURED: set GEMINI_API_KEY, AIIT_GEMINI_MODEL_VERSION and optionally AIIT_GEMINI_MODEL' };
  }
  const realFetch = deps.fetch ?? fetch;
  let fetchCalls = 0;
  const countedFetch: typeof fetch = async (input, init) => {
    fetchCalls++;
    if (fetchCalls > 1) throw new Error('SINGLE_REQUEST_LIMIT');
    return realFetch(input, init);
  };
  // Keep the provider's failure classification (no body text, no key) so a FAIL says what Gemini returned.
  let provider: { httpStatus: unknown; providerStatus: unknown } = { httpStatus: null, providerStatus: null };
  const orchestrator = createAIOrchestrator(config, new DeterministicMockAIOrchestrator(), { ...deps, ...(local ? { onLocalRequest: () => { fetchCalls++; if (fetchCalls > 1) throw new Error('SINGLE_REQUEST_LIMIT'); } }
      : { fetch: countedFetch }),
    log: (event, details) => { if (event === 'AI_PROVIDER_FALLBACK') provider = { httpStatus: details.httpStatus ?? null, providerStatus: details.providerStatus ?? null }; } });
  const started = performance.now();
  const message = ask ?? 'My fictional test laptop shows a printer offline message. What safe checks can I try first?';
  const evidence = ask === null ? [] : (await retrieveKnowledge({ sbuId: 'live-check', sbuCode: 'LIVE-CHECK' }, message, PROACTIVE_HEALTH_GUIDES)).evidence;
  const requestId = newAIRequestId();
  const outcome = local && ask === null
    ? await orchestrator.triage({ requestId, sbuCode: 'LIVE-CHECK', title: 'Printer offline', description: message,
      categorySlug: 'printer-queue-diagnostic', knowledgeBase: [], evidence })
    : await orchestrator.converse({ requestId, sbuCode: 'LIVE-CHECK', message, history: [], evidence });
  const disposition = 'disposition' in outcome ? outcome.disposition : outcome.advisory?.disposition ?? null;
  const answer = 'answer' in outcome ? outcome.answer : outcome.decision.suggestedResponse;
  const latencyMs = Math.round(performance.now() - started);
  const runtime = outcome.runtime;
  const servedVersion = runtime.modelVersion ?? null;
  const versionMatch = !local && servedVersion === config.pinnedVersion;
  const usage = runtime.usage ? { inputTokens: runtime.usage.inputTokens, outputTokens: runtime.usage.outputTokens } : null;
  const reason = runtime.fallback ? `FALLBACK:${runtime.fallbackReason ?? 'UNKNOWN'}` : fetchCalls !== 1 ? 'SINGLE_REQUEST_REQUIRED'
    : !local && !versionMatch ? 'MODEL_VERSION_MISMATCH' : !local && !usage ? 'USAGE_MISSING' : null;
  return {
    result: reason ? 'FAIL' : 'PASS', reason, mode: ask === null ? 'basic' : 'ask', fallback: runtime.fallback === true,
    disposition, citations: outcome.citations.length,
    providerHttpStatus: typeof provider.httpStatus === 'number' ? provider.httpStatus : null,
    providerStatus: typeof provider.providerStatus === 'string' ? provider.providerStatus.slice(0, 40) : null,
    provider: runtime.provider, model: local ? config.local.model : runtime.model, pinnedVersion: config.pinnedVersion, servedVersion, versionMatch,
    latencyMs, fetchCalls, usage, estimatedCostMicroUsd: runtime.estimatedCostMicroUsd ?? null,
    grounded: runtime.grounded === true, answerChars: answer.length, repairAuthorized: false,
    ...(runtime.rejectedFields.length ? { rejectedFields: runtime.rejectedFields } : {}),
  };
}

export function redactReport(text: string, secret: string | undefined) {
  return secret && secret.length >= 4 ? text.split(secret).join('[REDACTED]') : text;
}

if (import.meta.main) {
  const index = process.argv.indexOf('--ask');
  const ask = index === -1 ? null : (process.argv[index + 1] && !process.argv[index + 1].startsWith('--') ? process.argv[index + 1].slice(0, 2000) : DEFAULT_ASK);
  const report = await verifyLiveRuntime(process.env, {}, ask, process.argv.includes('--local') || process.env.AIIT_AI_PROVIDER === 'local-with-fallback').catch((error: unknown) => ({ result: 'FAIL' as const, reason: error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : 'UNEXPECTED_ERROR' }));
  console.log(redactReport(JSON.stringify(report, null, 2), process.env.GEMINI_API_KEY));
  process.exitCode = report.result === 'PASS' ? 0 : 1;
}
