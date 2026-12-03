import { createHash } from 'node:crypto';
import { model, requestEvidenceAdvisory } from '../../../packages/intelligence/gateway/evidence-advisory.ts';

type Evidence = Parameters<typeof requestEvidenceAdvisory>[0];
type Recommendation = { candidate: {id:string;version:string} | null; uncertainty: string; evidence: string[] };
const fallback = (mode: string) => ({
  mode, explanation: 'IT can review the verified device findings and identify the next safe step.', authorization: 'NOT_GRANTED', recommendation: null as Recommendation | null,
});

export function createEvidenceRuntime(env = process.env, fetcher = fetch, now = Date.now) {
  const key = env.GEMINI_API_KEY?.trim();
  const cap = Number(env.AIIT_GEMINI_PROCESS_BUDGET);
  const enabled = env.AI_PROVIDER === 'gemini' && env.AIIT_GEMINI_ENABLED === '1' &&
    Boolean(key) && Number.isInteger(cap) && cap > 0 && cap <= 100;
  const units = new Set((env.AIIT_GEMINI_SBUS ?? '').split(',').map(item => item.trim()).filter(Boolean));
  const attempts = new Map<string, Promise<ReturnType<typeof fallback>>>();
  const emptyUsage = () => ({requests:0,validated:0,fallbacks:0,inputTokens:0,outputTokens:0,
    meteredRequests:0,inferenceMs:0,schemaRejections:0});
  const usageByUnit = new Map<string,ReturnType<typeof emptyUsage>>();
  let nextAt = 0;
  let busy = false;
  let consecutiveFailures = 0;
  return {
    usageFor: (sbuId:string) => ({...usageByUnit.get(sbuId) ?? emptyUsage()}),
    allows: (sbuId: string) => enabled && units.has(sbuId),
    advise(sbuId: string, scope: string, evidence: Evidence, signal?: AbortSignal) {
      if (!enabled || !units.has(sbuId) || signal?.aborted) return Promise.resolve(fallback('DETERMINISTIC'));
      const keyParts = [sbuId, scope, evidence.platform, evidence.symptom, evidence.observations,
        evidence.eligibleCandidate?.id, evidence.eligibleCandidate?.version];
      const cacheKey = createHash('sha256').update(JSON.stringify(keyParts)).digest('hex');
      const existing = attempts.get(cacheKey);
      if (existing) return existing;
      if (busy || attempts.size >= cap || now() < nextAt || consecutiveFailures >= 2) {
        return Promise.resolve(fallback('DETERMINISTIC_BUDGET'));
      }
      const usage = usageByUnit.get(sbuId) ?? emptyUsage();
      usageByUnit.set(sbuId,usage);
      usage.requests++;
      busy = true;
      nextAt = now() + 6000;
      const result = Promise.resolve().then(async () => {
        try {
          const response = await requestEvidenceAdvisory(evidence, key!, fetcher, signal);
          usage.inferenceMs += Math.round(response.inferenceMs);
          if (response.usage && response.status !== 'TOKEN_LIMIT') {
            usage.inputTokens += response.usage.inputTokens;
            usage.outputTokens += response.usage.outputTokens;
            usage.meteredRequests++;
          }
          if (response.status === 'LOCAL_SCHEMA_INVALID') usage.schemaRejections++;
          if (response.advisory.mode === 'VALIDATED_PROVIDER_ADVISORY') usage.validated++;
          else usage.fallbacks++;
          if (response.status === 'OK') consecutiveFailures = 0;
          else {
            consecutiveFailures++;
            if (response.status === 'QUOTA' || response.status === 'AUTHENTICATION' || response.status === 'BILLING') consecutiveFailures = 2;
          }
          return {
            mode: response.advisory.mode === 'VALIDATED_PROVIDER_ADVISORY' ? 'GEMINI_VALIDATED' : 'DETERMINISTIC_FALLBACK',
            explanation: response.advisory.explanation, authorization: 'NOT_GRANTED',
            provider: model, outcome: response.status,
            recommendation: { candidate: response.advisory.candidate, uncertainty: response.advisory.uncertainty,
              evidence: response.advisory.evidence },
          };
        } catch {
          usage.fallbacks++;
          consecutiveFailures++;
          return fallback('DETERMINISTIC_FALLBACK');
        } finally {
          busy = false;
        }
      });
      attempts.set(cacheKey, result);
      return result;
    },
  };
}
