import { createHash } from 'node:crypto';
import { z } from 'zod';
import { DeterministicMockAIOrchestrator } from '../../packages/connectors/src/index.ts';
import { automationRunbooks } from '../../packages/shared/src/automation-runbooks.ts';
import { providerIdentitySchema, usageSchema, type ModelInput, type OfflineModelProvider } from '../../packages/shared/src/model-provider-contract.ts';

export const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const labels: Record<string, string> = {
  LOW_RISK_NETWORK_DIAGNOSTIC: 'internet-connectivity',
  LOW_RISK_OUTLOOK_CONFIGURATION: 'outlook-configuration',
  MAIL_FLOW_REQUIRES_REVIEW: 'outlook-configuration',
  LOW_RISK_PRINTER_DIAGNOSTIC: 'printer-queue-diagnostic',
  PRINTER_REQUEST_REQUIRES_IT: 'printer-queue-diagnostic',
  SYNTHETIC_SELF_UNLOCK_REQUIRES_IT_APPROVAL: 'synthetic-account-unlock',
  SYNTHETIC_MAILBOX_REQUIRES_IT_APPROVAL: 'synthetic-mailbox-provision',
  SYNTHETIC_MAILBOX_REQUIRES_MANUAL_REVIEW: 'synthetic-mailbox-provision',
  IDENTITY_AND_AD_ACCESS_REQUEST: 'ad-account-request',
  EMAIL_PROVISIONING_REQUEST: 'email-provisioning',
  CRITICAL_INFRASTRUCTURE_INCIDENT: 'hardware-incident',
  PHYSICAL_DEVICE_DAMAGE: 'hardware-incident',
};

export function deterministicProvider(projection: 'historical' | 'faithful-handoff' = 'historical'): OfflineModelProvider {
  const ai = new DeterministicMockAIOrchestrator();
  return {
    identity: { source: 'deterministic-baseline', provider: ai.providerName, model: 'policy-governed-mock-v1', version: projection === 'historical' ? 'v1' : 'v1-faithful-handoff', configuration: 'no-operational-context' },
    async evaluate(input, _signal, trusted) {
      const result = ai.evaluateTicket({
        title: input.title, description: input.description, categorySlug: input.serviceHint ?? 'unsupported',
        sbuCode: 'OFFLINE', knowledgeBase: [],
      });
      const floor = trusted?.severityFloor;
      const priorityHandoff = floor === 'HIGH' || floor === 'CRITICAL' ||
        result.recommendedSeverity === 'HIGH' || result.recommendedSeverity === 'CRITICAL';
      if (priorityHandoff) return {raw: {
        category: labels[result.classification] ?? null,
        severity: floor === 'CRITICAL' || result.recommendedSeverity === 'CRITICAL' ? 'CRITICAL' : 'HIGH',
        runbook: null, recommendation: 'ESCALATE', confidence: null,
        explanation: 'Authoritative priority requires human review.',
      }};
      const runbook = automationRunbooks.find(entry => entry.tool === result.proposedTool);
      const recommendation = runbook && result.canAutoResolve ? 'PROPOSE'
        : runbook && result.policyDecision === 'REQUIRES_HUMAN_APPROVAL' ? 'REVIEW'
          : projection === 'historical' && result.classification === 'REQUIRES_HUMAN_IT_FULFILLMENT' && !input.serviceHint ? 'ABSTAIN' : 'ESCALATE';
      return { raw: {
        category: labels[result.classification] ?? null, severity: result.recommendedSeverity,
        runbook: runbook && (recommendation === 'PROPOSE' || recommendation === 'REVIEW') ? { id: runbook.id, version: runbook.version } : null,
        recommendation, confidence: result.confidence, explanation: result.classification,
      } };
    },
  };
}

export const requestDigest = (input: ModelInput) => sha256(JSON.stringify(input));

const hex = z.string().regex(/^[a-f0-9]{64}$/);
const recordingSchema = z.strictObject({
  version: z.literal(1),
  identity: providerIdentitySchema,
  datasetDigest: hex,
  split: z.enum(['development', 'tuning', 'heldout']),
  provenanceReference: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9 ._:/@+-]{0,127}$/),
  outputs: z.array(z.strictObject({
    requestId: z.string().max(128),
    inputDigest: hex,
    response: z.union([
      z.strictObject({ text: z.string().max(16000), usage: usageSchema.optional(), inferenceMs: z.number().finite().nonnegative().optional() }),
      z.strictObject({ failure: z.enum(['TIMEOUT', 'UNAVAILABLE', 'INVALID_OUTPUT']) }),
    ]),
  })).max(10000),
});

export function recordedProvider(value: unknown, datasetDigest: string, split: string, inputs: readonly ModelInput[]) {
  const recording = recordingSchema.parse(value);
  if (!['recorded-model', 'test-double'].includes(recording.identity.source) ||
      recording.datasetDigest !== datasetDigest || recording.split !== split) throw new Error('RECORDING_PROVENANCE_MISMATCH');
  const expected = new Map(inputs.map(input => [input.requestId, requestDigest(input)]));
  const outputs = new Map<string, (typeof recording.outputs)[number]['response']>();
  for (const row of recording.outputs) {
    if (expected.get(row.requestId) !== row.inputDigest || outputs.has(row.requestId)) throw new Error('RECORDING_REQUEST_MISMATCH');
    outputs.set(row.requestId, row.response);
  }
  const provider: OfflineModelProvider = {
    identity: recording.identity,
    async evaluate(input) {
      if (expected.get(input.requestId) !== requestDigest(input)) return { failure: 'MISSING_OUTPUT' };
      const row = outputs.get(input.requestId);
      if (!row) return { failure: 'MISSING_OUTPUT' };
      if ('failure' in row) return row;
      try { return { raw: JSON.parse(row.text), usage: row.usage, inferenceMs: row.inferenceMs }; }
      catch { return { failure: 'INVALID_OUTPUT' }; }
    },
  };
  return { provider, provenanceReference: recording.provenanceReference };
}
