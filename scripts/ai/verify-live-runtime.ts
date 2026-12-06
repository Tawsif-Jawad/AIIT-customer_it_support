/**
 * Owner-run, single-request live check of the runtime Gemini advisory path.
 *
 *   GEMINI_API_KEY=... AIIT_GEMINI_MODEL_VERSION=<pinned> node scripts/ai/verify-live-runtime.ts
 *
 * Sends exactly one fictional, credential-free question through the same GeminiRuntimeOrchestrator the
 * API uses, with retries disabled and the deterministic fallback reported as a failure. Prints latency,
 * whether the served model version matches the pin, token usage, estimated cost and PASS/FAIL.
 * The API key is never printed; any text that could contain it is redacted before output.
 * Nothing is written to a database and no corporate system is contacted.
 */
import { createAIOrchestrator, newAIRequestId, readAIRuntimeConfig, type GeminiRuntimeDeps } from '../../packages/connectors/src/ai-runtime.ts';
import { DeterministicMockAIOrchestrator } from '../../packages/connectors/src/index.ts';

export interface LiveCheckReport {
  result: 'PASS' | 'FAIL';
  reason: string | null;
  provider: string; model: string; pinnedVersion: string; servedVersion: string | null; versionMatch: boolean;
  latencyMs: number; fetchCalls: number;
  usage: { inputTokens: number; outputTokens: number } | null;
  estimatedCostMicroUsd: number | null;
  grounded: boolean; answerChars: number; repairAuthorized: false;
}

export async function verifyLiveRuntime(env: Record<string, string | undefined> = process.env, deps: GeminiRuntimeDeps = {}): Promise<LiveCheckReport> {
  const config = readAIRuntimeConfig({ ...env, AIIT_AI_PROVIDER: 'gemini', AIIT_AI_MAX_RETRIES: '0', AIIT_AI_CACHE_TTL_MS: '0' });
  const empty = { provider: 'gemini', model: config.model, pinnedVersion: config.pinnedVersion, servedVersion: null, versionMatch: false,
    latencyMs: 0, fetchCalls: 0, usage: null, estimatedCostMicroUsd: null, grounded: false, answerChars: 0, repairAuthorized: false as const };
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
  const orchestrator = createAIOrchestrator(config, new DeterministicMockAIOrchestrator(), { ...deps, fetch: countedFetch, log: () => {} });
  const started = performance.now();
  const outcome = await orchestrator.converse({
    requestId: newAIRequestId(), sbuCode: 'LIVE-CHECK',
    message: 'My fictional test laptop shows a printer offline message. What safe checks can I try first?',
    history: [], evidence: [],
  });
  const latencyMs = Math.round(performance.now() - started);
  const runtime = outcome.runtime;
  const servedVersion = runtime.modelVersion ?? null;
  const versionMatch = servedVersion === config.pinnedVersion;
  const usage = runtime.usage ? { inputTokens: runtime.usage.inputTokens, outputTokens: runtime.usage.outputTokens } : null;
  const reason = runtime.fallback ? `FALLBACK:${runtime.fallbackReason ?? 'UNKNOWN'}` : !versionMatch ? 'MODEL_VERSION_MISMATCH' : !usage ? 'USAGE_MISSING' : null;
  return {
    result: reason ? 'FAIL' : 'PASS', reason,
    provider: runtime.provider, model: runtime.model, pinnedVersion: config.pinnedVersion, servedVersion, versionMatch,
    latencyMs, fetchCalls, usage, estimatedCostMicroUsd: runtime.estimatedCostMicroUsd ?? null,
    grounded: runtime.grounded === true, answerChars: outcome.answer.length, repairAuthorized: false,
  };
}

export function redactReport(text: string, secret: string | undefined) {
  return secret && secret.length >= 4 ? text.split(secret).join('[REDACTED]') : text;
}

if (import.meta.main) {
  const report = await verifyLiveRuntime().catch((error: unknown) => ({ result: 'FAIL' as const, reason: error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : 'UNEXPECTED_ERROR' }));
  console.log(redactReport(JSON.stringify(report, null, 2), process.env.GEMINI_API_KEY));
  process.exitCode = report.result === 'PASS' ? 0 : 1;
}
