import { model, requestEvidenceAdvisory } from '../../../scripts/ai/evidence-advisory.ts';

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
  let nextAt = 0;
  let busy = false;
  let consecutiveFailures = 0;
  return {
    allows: (sbuId: string) => enabled && units.has(sbuId),
    advise(scope: string, evidence: Evidence) {
      if (!enabled) return Promise.resolve(fallback('DETERMINISTIC'));
      const existing = attempts.get(scope);
      if (existing) return existing;
      if (busy || attempts.size >= cap || now() < nextAt || consecutiveFailures >= 2) {
        return Promise.resolve(fallback('DETERMINISTIC_BUDGET'));
      }
      busy = true;
      nextAt = now() + 6000;
      const result = Promise.resolve().then(async () => {
        try {
          const response = await requestEvidenceAdvisory(evidence, key!, fetcher);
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
          consecutiveFailures++;
          return fallback('DETERMINISTIC_FALLBACK');
        } finally {
          busy = false;
        }
      });
      attempts.set(scope, result);
      return result;
    },
  };
}
