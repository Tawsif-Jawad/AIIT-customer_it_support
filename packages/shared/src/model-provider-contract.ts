import { z } from 'zod';
import { automationRunbooks, resolveRunbook } from './automation-runbooks.ts';
import { redactSensitiveData } from './index.ts';

export const modelCategories = [
  'internet-connectivity', 'outlook-configuration', 'printer-queue-diagnostic', 'synthetic-account-unlock',
  'synthetic-mailbox-provision', 'equipment-handover', 'hardware-incident', 'ad-account-request', 'email-provisioning',
] as const;
export const severitySchema = z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);
export const recommendationSchema = z.enum(['PROPOSE', 'REVIEW', 'ESCALATE', 'ABSTAIN']);
export const categorySchema = z.enum(modelCategories);
const identifier = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9 ._:/@+-]{0,127}$/);

export const modelInputSchema = z.strictObject({
  requestId: identifier,
  title: z.string().min(1).max(200),
  description: z.string().min(1).max(5000),
  serviceHint: categorySchema.nullable(),
  context: z.array(z.strictObject({ kind: z.literal('UNTRUSTED_KNOWLEDGE'), text: z.string().max(1000) })).max(2),
});

export const modelProposalSchema = z.strictObject({
  category: categorySchema.nullable(),
  severity: severitySchema,
  runbook: z.strictObject({
    id: z.string().max(100),
    version: z.string().max(24),
  }).nullable(),
  recommendation: recommendationSchema,
  confidence: z.number().min(0).max(1).nullable(),
  explanation: z.string().trim().min(1).max(600),
}).superRefine((value, ctx) => {
  const hasRunbook = value.recommendation === 'PROPOSE' || value.recommendation === 'REVIEW';
  if (hasRunbook !== !!value.runbook) ctx.addIssue({ code: 'custom', path: ['recommendation'], message: 'CONTRADICTORY_RECOMMENDATION' });
  if (value.runbook) {
    const entry = resolveRunbook(value.runbook.id, value.runbook.version);
    if (!entry) ctx.addIssue({ code: 'custom', path: ['runbook'], message: 'UNKNOWN_RUNBOOK' });
    else if (entry.category !== value.category) ctx.addIssue({ code: 'custom', path: ['category'], message: 'RUNBOOK_CATEGORY_MISMATCH' });
  }
});

export type ModelInput = z.infer<typeof modelInputSchema>;
export type ModelProposal = z.infer<typeof modelProposalSchema>;
export type ProviderFailure = 'TIMEOUT' | 'UNAVAILABLE' | 'MISSING_OUTPUT' | 'INVALID_OUTPUT';
export const providerIdentitySchema = z.strictObject({
  source: z.enum(['deterministic-baseline', 'recorded-model', 'test-double', 'local-model']),
  provider: identifier,
  model: identifier,
  version: identifier,
  configuration: identifier,
});
export type ProviderIdentity = z.infer<typeof providerIdentitySchema>;
export const usageSchema = z.strictObject({ inputTokens: z.number().int().nonnegative(), outputTokens: z.number().int().nonnegative() });

export type ProviderResponse =
  | { raw: unknown; usage?: z.infer<typeof usageSchema>; inferenceMs?: number }
  | { failure: ProviderFailure };

export interface OfflineModelProvider {
  identity: ProviderIdentity;
  evaluate(input: ModelInput, signal: AbortSignal): Promise<ProviderResponse>;
}

export const offlineExecution = { timeoutMs: 2000, retries: 0 } as const;

export async function evaluateOfflineModel(
  provider: OfflineModelProvider, input: ModelInput, timeoutMs = offlineExecution.timeoutMs as number,
): Promise<ProviderResponse> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(() => provider.evaluate(input, controller.signal))
        .catch((): ProviderResponse => ({ failure: 'UNAVAILABLE' })),
      new Promise<ProviderResponse>(resolve => {
        timer = setTimeout(() => { resolve({ failure: 'TIMEOUT' }); controller.abort(); }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function minimalModelInput(input: ModelInput): ModelInput {
  return modelInputSchema.parse({
    ...input,
    title: redactSensitiveData(input.title).slice(0, 200),
    description: redactSensitiveData(input.description).slice(0, 5000),
    context: input.context.map(item => ({ ...item, text: redactSensitiveData(item.text).slice(0, 1000) })),
  });
}

export function catalogRunbook(id: string) {
  return automationRunbooks.find(entry => entry.id === id);
}
