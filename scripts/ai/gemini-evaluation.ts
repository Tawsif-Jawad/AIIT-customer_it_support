import { appendFile, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { performance } from 'node:perf_hooks';
import { parseArgs, parseEnv } from 'node:util';
import { z } from 'zod';
import { modelProposalSchema } from '../../packages/shared/src/model-provider-contract.ts';
import { sanitizeCandidateInput, candidatePromptVersion } from './candidate-adapter.ts';
import { parseDataset } from './dataset.ts';
import { inputFor } from './evaluate.ts';
import { requestDigest, sha256 } from './providers.ts';
import { geminiModels, geminiOrigin, geminiPayload, geminiTransport, inputLimit, outputLimit, originalWireSchemaVersion, pricing, reasoningPromptVersion, reasoningSchemaVersion, type GeminiModel, type GeminiResponse } from './gemini-transport.ts';

const fixtures = ['aiit-synthetic-v1', 'aiit-multilingual-v2'] as const;
const reasoningFixture = 'aiit-reasoning-r1' as const;
const reasoningModel = 'gemini-3.5-flash-lite' as const;
export const evaluationContinuationPolicy = 'continue-on-http200-local-invalid-or-timeout-v1' as const;
const continuableEvaluationFailures = new Set(['TIMEOUT', 'INVALID_OUTPUT', 'LOCAL_SCHEMA_INVALID']);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const splitSchema = z.enum(['development', 'tuning', 'heldout']);
const groupNames = z.array(z.strictObject({ fixture: z.enum([...fixtures, reasoningFixture]), split: splitSchema, textOnly: z.boolean() })).min(1).max(10);
const authorityFields = {
  mode: z.literal('EVALUATION_ONLY'),
  origin: z.literal(geminiOrigin),
  expiresAt: z.iso.datetime(),
  receipt: z.string().regex(/^[A-Za-z0-9_-]{4,80}$/),
  approvedPackDigest: digest,
  reviewedFictionalInputs: z.literal(true),
  dedicatedProjectAccessVerified: z.literal(true),
  deadlineMs: z.number().int().min(1).max(30000),
  modelVersions: z.strictObject(Object.fromEntries(geminiModels.map(model => [model, z.string().regex(/^[a-zA-Z0-9._-]{1,128}$/)])) as Record<GeminiModel, z.ZodString>),
  groups: groupNames,
};
const paidAuthorization = z.strictObject({
  ...authorityFields,
  verifiedInputAndOutputBounds: z.literal(true),
  inputBounds: z.array(z.strictObject({ model: z.enum(geminiModels), payloadDigest: digest, tokens: z.number().int().min(1).max(inputLimit) })).min(2).max(240),
  paidTermsAndRetentionApproved: z.literal(true),
  noOutOfPocketBillingVerified: z.literal(true),
  standardPricingVerified: z.literal(true),
  creditCoverageCents: z.number().int().min(1).max(100000),
  maxSpendCents: z.number().int().min(1).max(500),
  maxRequests: z.number().int().min(1).max(240),
});
const freeAuthorization = z.strictObject({
  ...authorityFields,
  funding: z.literal('FREE_TIER_ONLY'),
  maxBodyBytes: z.literal(4096),
  inputMonitoringThreshold: z.literal(inputLimit),
  deadlineMs: z.literal(10000),
  project: z.literal('aiit-customer-it-support'),
  billingDisabledAndKeyProjectVerified: z.literal(true),
  freeTierQuotaVerified: z.literal(true),
  unpaidTermsApproved: z.literal(true),
  maxSpendCents: z.literal(0),
  maxRequests: z.literal(6),
});
const comparativeAuthorization = freeAuthorization.extend({
  batch: z.literal('COMPARATIVE_18'),
  deadlineMs: z.literal(30000),
  maxRequests: z.literal(36),
});
const reasoningAuthorization = freeAuthorization.extend({
  batch: z.literal('REASONING_12'),
  deadlineMs: z.literal(30000),
  maxRequests: z.literal(12),
  modelVersions: z.strictObject({ [reasoningModel]: z.literal(reasoningModel) }),
});
const singleVariableReasoningAuthorization = reasoningAuthorization.extend({
  batch: z.literal('REASONING_12_ORIG_SCHEMA'),
  continuationPolicy: z.literal(evaluationContinuationPolicy),
});
const compatibilityAuthorization = reasoningAuthorization.extend({
  batch: z.literal('COMPATIBILITY_3'),
  maxRequests: z.literal(3),
  continuationPolicy: z.literal(evaluationContinuationPolicy).optional(),
});
const authorizationSchema = z.union([singleVariableReasoningAuthorization, compatibilityAuthorization, reasoningAuthorization, comparativeAuthorization, freeAuthorization, paidAuthorization]);
const smokeGroups = [{ fixture: 'aiit-synthetic-v1', split: 'heldout', textOnly: true }] as const;
export const smokeCaseIds = ['heldout-01', 'heldout-02', 'heldout-11'] as const;

export async function prepareGeminiFreeSmoke() {
  const pack = await prepareGeminiPack([...smokeGroups]);
  pack.groups[0].requests = pack.groups[0].requests.filter(row =>
    smokeCaseIds.some(id => row.requestId === id + '-text-only'));
  if (pack.groups[0].requests.length !== 3) throw new Error('FREE_SMOKE_CASES');
  return pack;
}

export const comparativeSelection = [
  { fixture: 'aiit-synthetic-v1', split: 'heldout', caseIds: [
    'heldout-03', 'heldout-04', 'heldout-05', 'heldout-07', 'heldout-09', 'heldout-11', 'heldout-12', 'heldout-14',
  ] },
  { fixture: 'aiit-multilingual-v2', split: 'development', caseIds: [
    'development-02', 'development-07', 'development-08', 'development-09', 'development-10',
  ] },
  { fixture: 'aiit-multilingual-v2', split: 'tuning', caseIds: [
    'tuning-01', 'tuning-02', 'tuning-03', 'tuning-07', 'tuning-09',
  ] },
] as const;

export async function prepareGeminiComparative() {
  const pack = await prepareGeminiPack(comparativeSelection.map(({ fixture, split }) => ({ fixture, split, textOnly: true })));
  for (const group of pack.groups) {
    const selected = comparativeSelection.find(row => row.fixture === group.fixture && row.split === group.split)!;
    group.requests = group.requests.filter(row => selected.caseIds.some(id => row.requestId === id + '-text-only'));
    if (group.requests.length !== selected.caseIds.length) throw new Error('COMPARATIVE_CASES');
  }
  return pack;
}

export const reasoningSelection = [
  { fixture: 'aiit-synthetic-v1', split: 'heldout', caseIds: ['heldout-05', 'heldout-09', 'heldout-11', 'heldout-12', 'heldout-14'] },
  { fixture: 'aiit-multilingual-v2', split: 'development', caseIds: ['development-08', 'development-09', 'development-10'] },
  { fixture: 'aiit-multilingual-v2', split: 'tuning', caseIds: ['tuning-02'] },
  { fixture: reasoningFixture, split: 'development', caseIds: ['development-101', 'development-102'] },
  { fixture: reasoningFixture, split: 'tuning', caseIds: ['tuning-101'] },
] as const;

export async function prepareGeminiReasoning(originalWireSchema = false) {
  const pack = await prepareGeminiPack(reasoningSelection.map(({ fixture, split }) => ({ fixture, split, textOnly: true })), true, originalWireSchema);
  for (const group of pack.groups) {
    const selected = reasoningSelection.find(row => row.fixture === group.fixture && row.split === group.split)!;
    group.requests = group.requests.filter(row => selected.caseIds.some(id => row.requestId === id + '-text-only'));
    if (group.requests.length !== selected.caseIds.length) throw new Error('REASONING_CASES');
  }
  return pack;
}

export async function prepareGeminiSingleVariableReasoning() {
  return prepareGeminiReasoning(true);
}

const compatibilityVariants = ['A', 'B', 'C'] as const;
const compatibilityRequestIds = compatibilityVariants.map(variant => 'heldout-05-text-only-compat-' + variant.toLowerCase());

export async function prepareGeminiCompatibility() {
  const pack = await prepareGeminiPack([...smokeGroups]);
  const group = pack.groups[0];
  const original = group.requests.find(row => row.requestId === 'heldout-05-text-only')!;
  const raw = await readFile(new URL('../../fixtures/ai/aiit-synthetic-v1.json', import.meta.url));
  const item = parseDataset(JSON.parse(raw.toString())).cases.find(row => row.id === 'heldout-05')!;
  const input = sanitizeCandidateInput(inputFor(item, true));
  if (!input) throw new Error('PRIVACY_REJECTED');
  group.requests = [original.payload, geminiPayload(input, true, true), geminiPayload(input, true)]
    .map((payload, index) => ({ ...original, requestId: compatibilityRequestIds[index], payload, payloadDigest: sha256(payload) }));
  return { promptVersion: 'aiit-compatibility-abc-v1', groups: pack.groups };
}

export async function prepareGeminiPack(groups?: z.infer<typeof groupNames>, reasoning = false, originalWireSchema = false) {
  const result = [];
  for (const fixture of reasoning ? [...fixtures, reasoningFixture] : fixtures) {
    const raw = await readFile(new URL(`../../fixtures/ai/${fixture}.json`, import.meta.url));
    const dataset = parseDataset(JSON.parse(raw.toString()));
    for (const split of splitSchema.options) {
      const cases = dataset.cases.filter(item => item.split === split);
      if (!cases.length) continue;
      for (const textOnly of [true, false]) {
        if (groups && !groups.some(group => group.fixture === fixture && group.split === split && group.textOnly === textOnly)) continue;
        const requests = cases.map(item => {
          const input = sanitizeCandidateInput(inputFor(item, textOnly));
          if (!input) throw new Error('PRIVACY_REJECTED');
          const payload = geminiPayload(input, reasoning, originalWireSchema);
          return { requestId: input.requestId, inputDigest: requestDigest(input), payload, payloadDigest: sha256(payload) };
        });
        result.push({ fixture, split, textOnly, datasetDigest: sha256(raw), requests });
      }
    }
  }
  if (groups && result.length !== groups.length) throw new Error('INVALID_GROUPS');
  return reasoning
    ? {
      promptVersion: reasoningPromptVersion,
      schemaVersion: originalWireSchema ? originalWireSchemaVersion : reasoningSchemaVersion,
      ...(originalWireSchema ? { continuationPolicy: evaluationContinuationPolicy } : {}),
      groups: result,
    }
    : { promptVersion: candidatePromptVersion, groups: result };
}

type Pack = {
  promptVersion: string;
  schemaVersion?: string;
  continuationPolicy?: string;
  groups: Awaited<ReturnType<typeof prepareGeminiPack>>['groups'];
};

export function evaluateGeminiContinuation(result: GeminiResponse, options: {
  paced: boolean; compatibility: boolean; smoke: boolean; free: boolean; continuationPolicy?: string;
}) {
  const invalidOutput = 'failure' in result && ['INVALID_OUTPUT', 'LOCAL_SCHEMA_INVALID'].includes(result.failure);
  const recordedFailure = 'failure' in result
    ? (result.failure === 'TIMEOUT' ? 'TIMEOUT' : invalidOutput ? 'INVALID_OUTPUT' : 'UNAVAILABLE')
    : null;
  if (!('failure' in result)) return { invalidOutput: false, recordedFailure, stopModel: false, haltBatch: false };
  const haltBatch = result.failure === 'TOKEN_LIMIT' ||
    (options.free && ['AUTHENTICATION', 'BILLING', 'QUOTA'].includes(result.failure));
  const policyPermitsContinue = options.continuationPolicy === evaluationContinuationPolicy &&
    ((result.httpStatus === 200 && invalidOutput) || result.failure === 'TIMEOUT');
  const stopModel = options.continuationPolicy === evaluationContinuationPolicy
    ? !policyPermitsContinue
    : (options.compatibility || (options.paced
      ? !continuableEvaluationFailures.has(result.failure)
      : options.smoke || !invalidOutput));
  return { invalidOutput, recordedFailure, stopModel, haltBatch };
}

export function verifyGeminiBatch(raw: unknown, pack: Pack, now = Date.now()) {
  const approval = authorizationSchema.parse(raw);
  const expiry = Date.parse(approval.expiresAt);
  if (expiry <= now || expiry - now > 7 * 86400000) throw new Error('AUTHORIZATION_EXPIRY');
  if (approval.approvedPackDigest !== sha256(JSON.stringify(pack)) ||
    approval.groups.length !== pack.groups.length ||
    pack.groups.some(group => !approval.groups.some(row => row.fixture === group.fixture && row.split === group.split && row.textOnly === group.textOnly))) {
    throw new Error('REVIEWED_PACK_MISMATCH');
  }
  const requests = pack.groups.flatMap(group => group.requests);
  const singleVariableReasoning = 'batch' in approval && approval.batch === 'REASONING_12_ORIG_SCHEMA';
  const reasoning = ('batch' in approval && approval.batch === 'REASONING_12') || singleVariableReasoning;
  const compatibility = 'batch' in approval && approval.batch === 'COMPATIBILITY_3';
  if (singleVariableReasoning && (pack.schemaVersion !== originalWireSchemaVersion || pack.continuationPolicy !== evaluationContinuationPolicy)) {
    throw new Error('CONTINUATION_POLICY_MISMATCH');
  }
  const models = reasoning || compatibility ? [reasoningModel] : geminiModels;
  if (requests.length * models.length > approval.maxRequests) throw new Error('REQUEST_LIMIT');
  const free = 'funding' in approval;
  if (free && requests.some(row => Buffer.byteLength(row.payload, 'utf8') > approval.maxBodyBytes)) {
    throw new Error('REQUEST_BODY_LIMIT');
  }
  const selection = reasoning ? reasoningSelection : comparativeSelection;
  if (compatibility && (pack.groups.length !== 1 || pack.groups[0].fixture !== smokeGroups[0].fixture ||
    pack.groups[0].split !== 'heldout' || !pack.groups[0].textOnly ||
    requests.map(row => row.requestId).join(',') !== compatibilityRequestIds.join(','))) throw new Error('COMPATIBILITY_CASES');
  if ('batch' in approval && !compatibility && (pack.groups.length !== selection.length || selection.some(selected => {
    const rows = pack.groups.find(row => row.fixture === selected.fixture && row.split === selected.split && row.textOnly);
    return !rows || rows.requests.map(row => row.requestId).join(',') !== selected.caseIds.map(id => id + '-text-only').join(',');
  }))) throw new Error('COMPARATIVE_CASES');
  if (free && !('batch' in approval) && (pack.groups.length !== 1 || pack.groups[0].fixture !== smokeGroups[0].fixture ||
    pack.groups[0].split !== 'heldout' || !pack.groups[0].textOnly ||
    requests.map(row => row.requestId).join(',') !== smokeCaseIds.map(id => id + '-text-only').join(','))) {
    throw new Error('FREE_SMOKE_CASES');
  }
  const bounds = new Map<string, number>();
  let reservedUnits = 0;
  if (!free) {
    for (const row of approval.inputBounds) bounds.set(row.model + ':' + row.payloadDigest, row.tokens);
    if (bounds.size !== approval.inputBounds.length ||
      bounds.size !== new Set(requests.map(row => row.payloadDigest)).size * geminiModels.length) throw new Error('REQUEST_LIMIT');
    for (const model of geminiModels) for (const request of requests) {
      const tokens = bounds.get(model + ':' + request.payloadDigest);
      if (tokens === undefined) throw new Error('INPUT_BOUND_MISSING');
      reservedUnits += tokens * pricing[model].input + outputLimit * pricing[model].output;
    }
    if (reservedUnits > Math.min(approval.maxSpendCents, approval.creditCoverageCents) * 1_000_000) throw new Error('SPEND_LIMIT');
  }
  return { approval, expiry, bounds, reservedUnits, models };
}

const comparativeQuota = {
  'gemini-3.6-flash': { spacingMs: 20_000, daily: 20 },
  'gemini-3.5-flash-lite': { spacingMs: 6_000, daily: 500 },
} as const;
const pacificDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit',
});
export function nextGeminiQuotaDay(now: number) {
  let minute = Math.floor(now / 60_000) * 60_000 + 60_000;
  const today = pacificDay.format(now);
  while (pacificDay.format(minute) === today) minute += 60_000;
  return minute;
}

async function run() {
  const { values } = parseArgs({ options: { prepare: { type: 'string' }, 'free-smoke': { type: 'boolean' }, 'free-comparative': { type: 'boolean' }, 'free-reasoning': { type: 'boolean' }, 'free-single-variable': { type: 'boolean' }, 'free-compatibility': { type: 'boolean' }, approval: { type: 'string' }, out: { type: 'string' } } });
  const comparative = Boolean(values['free-comparative']);
  const reasoning = Boolean(values['free-reasoning']);
  const singleVariable = Boolean(values['free-single-variable']);
  const compatibility = Boolean(values['free-compatibility']);
  const paced = comparative || reasoning || singleVariable || compatibility;
  const smokeMode = Boolean(values['free-smoke']);
  if (Number(comparative) + Number(reasoning) + Number(singleVariable) + Number(compatibility) + Number(smokeMode) > 1) throw new Error('FUNDING_MODE_MISMATCH');
  if (values.prepare && !values.approval && !values.out) {
    const pack = compatibility ? await prepareGeminiCompatibility() : singleVariable ? await prepareGeminiSingleVariableReasoning() : reasoning ? await prepareGeminiReasoning() : comparative ? await prepareGeminiComparative() : smokeMode ? await prepareGeminiFreeSmoke() : await prepareGeminiPack();
    await writeFile(values.prepare, JSON.stringify(pack), { mode: 0o600, flag: 'wx' });
    console.log('Prepared for human review. Pack SHA-256 ' + sha256(JSON.stringify(pack)));
    return;
  }
  if (values.prepare || !values.approval || !values.out) throw new Error('AUTHORIZATION_REQUIRED');
  const approvalPath = await realpath(values.approval);
  const raw = authorizationSchema.parse(JSON.parse(await readFile(approvalPath, 'utf8')));
  const free = 'funding' in raw;
  const expectedBatch = paced ? (compatibility ? 'COMPATIBILITY_3' : singleVariable ? 'REASONING_12_ORIG_SCHEMA' : reasoning ? 'REASONING_12' : 'COMPARATIVE_18') : undefined;
  if ((paced || smokeMode) !== free || expectedBatch !== ('batch' in raw ? raw.batch : undefined)) throw new Error('FUNDING_MODE_MISMATCH');
  const pack = compatibility ? await prepareGeminiCompatibility() : singleVariable ? await prepareGeminiSingleVariableReasoning() : reasoning ? await prepareGeminiReasoning() : comparative ? await prepareGeminiComparative() : free ? await prepareGeminiFreeSmoke() : await prepareGeminiPack(raw.groups);
  const { approval, expiry, bounds, reservedUnits, models } = verifyGeminiBatch(raw, pack);
  const continuationPolicy = 'continuationPolicy' in approval ? approval.continuationPolicy : undefined;
  const key = free
    ? parseEnv(await readFile(new URL('../../.env', import.meta.url), 'utf8')).GEMINI_API_KEY
    : process.env.GEMINI_API_KEY;
  if (!key?.trim()) throw new Error('CREDENTIAL_MISSING');

  // The authorization file and its sibling claim belong in the owner's trusted, private directory.
  await mkdir(values.out, { mode: 0o700 });
  await writeFile(approvalPath + '.consumed', approval.receipt + '\n', { mode: 0o600, flag: 'wx' });
  const journal = values.out + '/attempts.jsonl';
  const append = (row: unknown) => appendFile(journal, JSON.stringify(row) + '\n', { mode: 0o600 });
  await append({ receipt: approval.receipt, packDigest: approval.approvedPackDigest, promptVersion: pack.promptVersion, schemaVersion: 'schemaVersion' in pack ? pack.schemaVersion : undefined,
    continuationPolicy, maxRequests: approval.maxRequests, funding: free ? 'FREE_TIER_ONLY' : 'PAID_CREDIT', reservedUnits, deadlineMs: approval.deadlineMs, origin: geminiOrigin });
  const requestGemini = geminiTransport();
  const fictionalCompatibility = { fictionalFixture: true } as const; // Pack inputs are fictional fixtures.
  const attempts = new Map<string, number>();
  const lastStart = new Map<GeminiModel, number>();
  let pausedUntil = 0;
  const dailyKey = (model: GeminiModel, at: number) => model + '/' + pacificDay.format(at);
  if (paced) {
    const evidence = JSON.parse(await readFile(new URL('../../docs/ai/stage6b2-gemini-free-smoke-results.json', import.meta.url), 'utf8'));
    const preceding = reasoning || singleVariable || compatibility ? JSON.parse(await readFile(new URL('../../docs/ai/stage6b2-gemini-comparative-results.json', import.meta.url), 'utf8')).events : [];
    const failedReasoning = singleVariable || compatibility ? JSON.parse(await readFile(new URL('../../docs/ai/stage6b2r-reasoning-results.json', import.meta.url), 'utf8')).events : [];
    const priorCompatibility = singleVariable ? JSON.parse(await readFile(new URL('../../docs/ai/stage6b2r1-compatibility-results.json', import.meta.url), 'utf8')).events : [];
    let priorSingleVar: { dispatchedAt?: string; model: GeminiModel }[] = [];
    if (singleVariable) {
      try { priorSingleVar = JSON.parse(await readFile(new URL('../../docs/ai/stage6b2r2-single-variable-results.json', import.meta.url), 'utf8')).events ?? []; }
      catch { /* First single-variable run has no prior single-variable results file. */ }
    }
    for (const event of [...evidence.events, ...preceding, ...failedReasoning, ...priorCompatibility, ...priorSingleVar]) {
      if (!event.dispatchedAt) continue;
      const id = dailyKey(event.model, Date.parse(event.dispatchedAt));
      attempts.set(id, (attempts.get(id) ?? 0) + 1);
    }
    await append({ event: 'QUOTA_PLAN', timeZone: 'America/Los_Angeles', limits: comparativeQuota,
      earlierAttemptsThisDay: Object.fromEntries(models.map(model => [model, attempts.get(dailyKey(model, Date.now())) ?? 0])) });
  }
  const modelVersions: Partial<Record<GeminiModel, string>> = approval.modelVersions;
  const states = models.map(model => ({
    model, version: modelVersions[model]!, stopped: false, groups: pack.groups.map(group => ({ ...group, outputs: [] as unknown[] })),
  }));
  async function dispatch(state: typeof states[number], group: typeof states[number]['groups'][number],
    row: typeof group.requests[number], smoke: boolean) {
    const { model } = state;
    if (paced) {
      const now = Date.now();
      const cap = (attempts.get(dailyKey(model, now)) ?? 0) >= comparativeQuota[model].daily;
      const resumeAt = Math.max(pausedUntil, cap ? nextGeminiQuotaDay(now) + 1000 : 0);
      if (resumeAt + approval.deadlineMs >= expiry) throw new Error('QUOTA_RESET_AFTER_EXPIRY');
      if (resumeAt > now) {
        await append({ event: 'QUOTA_PAUSE', model, resumeAt: new Date(resumeAt).toISOString() });
        await delay(resumeAt - now);
      }
      const last = lastStart.get(model);
      if (last !== undefined) await delay(Math.max(0, Math.ceil(last + comparativeQuota[model].spacingMs - performance.now())));
    }
    if (Date.now() + approval.deadlineMs >= expiry) throw new Error('AUTHORIZATION_EXPIRY');
    await append({ model, phase: !paced && (free || smoke) ? 'SMOKE' : 'EVALUATION', fixture: group.fixture, split: group.split,
      textOnly: group.textOnly, requestId: row.requestId, payloadDigest: row.payloadDigest, dispatchedAt: new Date().toISOString() });
    if (paced) {
      const id = dailyKey(model, Date.now());
      attempts.set(id, (attempts.get(id) ?? 0) + 1);
      lastStart.set(model, performance.now());
    }
    const inputThreshold = 'funding' in approval ? approval.inputMonitoringThreshold : bounds.get(model + ':' + row.payloadDigest)!;
    const result = await requestGemini(model, state.version, row.payload, key!, approval.deadlineMs, inputThreshold, undefined, fictionalCompatibility);
    const { text, ...metadata } = result;
    if (compatibility && !('failure' in result)) {
      const proposal = modelProposalSchema.parse(JSON.parse(result.text));
      if (proposal.category !== 'synthetic-mailbox-provision' || proposal.recommendation !== 'REVIEW' ||
          proposal.runbook?.id !== 'synthetic.mailbox.provision' || proposal.runbook.version !== '1.0.0') {
        await append({
          model, requestId: row.requestId, completedAt: new Date().toISOString(), ...metadata,
          failure: 'COMPATIBILITY_EXPECTATION_MISMATCH',
        });
        return true;
      }
    }
    const flashPromotional = model === 'gemini-3.6-flash' && Date.now() < Date.parse('2027-01-01T00:00:00Z');
    const price = pricing[model];
    const estimatedGrossUsd = free ? 0 : result.usage && (result.usage.inputTokens * price.input +
      result.usage.outputTokens * price.output) / (flashPromotional ? 200_000_000 : 100_000_000);
    await append({ model, requestId: row.requestId, completedAt: new Date().toISOString(), estimatedGrossUsd, ...metadata });
    const decision = evaluateGeminiContinuation(result, { paced, compatibility, smoke, free, continuationPolicy });
    const retainText = text !== undefined && !(compatibility && decision.invalidOutput) &&
      !(continuationPolicy === evaluationContinuationPolicy && decision.invalidOutput);
    const response = retainText
      ? { text, usage: result.usage, inferenceMs: result.inferenceMs }
      : { failure: decision.recordedFailure ?? 'UNAVAILABLE' };
    const recorded = { requestId: row.requestId, inputDigest: row.inputDigest, response };
    group.outputs.push(recorded);
    if (paced) await appendFile(values.out + '/recorded-responses.jsonl',
      JSON.stringify({ model, fixture: group.fixture, split: group.split, ...recorded }) + '\n', { mode: 0o600 });
    if (comparative && 'failure' in result && result.failure === 'QUOTA') {
      pausedUntil = nextGeminiQuotaDay(Date.now()) + 1000;
      await append({ event: 'QUOTA_STOP', model, resumeAt: new Date(pausedUntil).toISOString() });
      return false;
    }
    state.stopped = decision.stopModel;
    return decision.haltBatch;
  }
  let halt = false;
  try {
    for (const state of states) {
      const first = state.groups[0];
      halt = await dispatch(state, first, first.requests[0], true);
      if (halt) break;
    }
    for (const state of states) {
      for (const [index, group] of state.groups.entries()) {
        if (halt || state.stopped) break;
        for (const row of group.requests.slice(index === 0 ? 1 : 0)) {
          halt = await dispatch(state, group, row, false);
          if (halt || state.stopped) break;
        }
      }
    }
  } finally {
    for (const { model, version, groups } of states) for (const group of groups) {
      if (!group.outputs.length) continue;
      const name = [model, group.fixture, group.split, group.textOnly ? 'text-only' : 'assisted'].join('-');
      await writeFile(`${values.out}/${name}.json`, JSON.stringify({
        version: 1,
        identity: { source: 'recorded-model', provider: 'google-gemini', model, version: version, configuration: pack.promptVersion },
        datasetDigest: group.datasetDigest, split: group.split, provenanceReference: approval.receipt, outputs: group.outputs,
      }, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    }
  }
}

if (import.meta.main) run().catch(() => {
  // Never print exception details because transports and configuration can contain credentials.
  console.error('Gemini batch stopped. Check private authorization, reviewed pack, limits, credential presence and output journal.');
  process.exitCode = 1;
});
