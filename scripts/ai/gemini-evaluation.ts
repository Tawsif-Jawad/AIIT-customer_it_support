import { appendFile, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { sanitizeCandidateInput, candidatePromptVersion } from './candidate-adapter.ts';
import { parseDataset } from './dataset.ts';
import { inputFor } from './evaluate.ts';
import { requestDigest, sha256 } from './providers.ts';
import { geminiModels, geminiOrigin, geminiPayload, geminiTransport, inputLimit, outputLimit, pricing, type GeminiModel } from './gemini-transport.ts';

const fixtures = ['aiit-synthetic-v1', 'aiit-multilingual-v2'] as const;
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const splitSchema = z.enum(['development', 'tuning', 'heldout']);
const groupNames = z.array(z.strictObject({ fixture: z.enum(fixtures), split: splitSchema, textOnly: z.boolean() })).min(1).max(10);
const authorizationSchema = z.strictObject({
  mode: z.literal('EVALUATION_ONLY'),
  origin: z.literal(geminiOrigin),
  expiresAt: z.iso.datetime(),
  receipt: z.string().regex(/^[A-Za-z0-9_-]{4,80}$/),
  approvedPackDigest: digest,
  reviewedFictionalInputs: z.literal(true),
  dedicatedProjectAccessVerified: z.literal(true),
  paidTermsAndRetentionApproved: z.literal(true),
  noOutOfPocketBillingVerified: z.literal(true),
  verifiedInputAndOutputBounds: z.literal(true),
  standardPricingVerified: z.literal(true),
  creditCoverageCents: z.number().int().min(1).max(100000),
  maxSpendCents: z.number().int().min(1).max(500),
  maxRequests: z.number().int().min(1).max(240),
  deadlineMs: z.number().int().min(1).max(30000),
  modelVersions: z.strictObject(Object.fromEntries(geminiModels.map(model => [model, z.string().regex(/^[a-zA-Z0-9._-]{1,128}$/)])) as Record<GeminiModel, z.ZodString>),
  inputBounds: z.array(z.strictObject({ model: z.enum(geminiModels), payloadDigest: digest, tokens: z.number().int().min(1).max(inputLimit) })).min(2).max(240),
  groups: groupNames,
});

export async function prepareGeminiPack(groups?: z.infer<typeof groupNames>) {
  const result = [];
  for (const fixture of fixtures) {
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
          const payload = geminiPayload(input);
          return { requestId: input.requestId, inputDigest: requestDigest(input), payload, payloadDigest: sha256(payload) };
        });
        result.push({ fixture, split, textOnly, datasetDigest: sha256(raw), requests });
      }
    }
  }
  if (groups && result.length !== groups.length) throw new Error('INVALID_GROUPS');
  return { promptVersion: candidatePromptVersion, groups: result };
}

type Pack = Awaited<ReturnType<typeof prepareGeminiPack>>;

export function verifyGeminiBatch(raw: unknown, pack: Pack, now = Date.now()) {
  const approval = authorizationSchema.parse(raw);
  const expiry = Date.parse(approval.expiresAt);
  if (expiry <= now || expiry - now > 7 * 86400000) throw new Error('AUTHORIZATION_EXPIRY');
  if (approval.approvedPackDigest !== sha256(JSON.stringify(pack)) ||
    approval.groups.length !== pack.groups.length ||
    pack.groups.some(group => !approval.groups.some(row => row.fixture === group.fixture && row.split === group.split && row.textOnly === group.textOnly))) {
    throw new Error('REVIEWED_PACK_MISMATCH');
  }
  const bounds = new Map(approval.inputBounds.map(row => [row.model + ':' + row.payloadDigest, row.tokens]));
  const requests = pack.groups.flatMap(group => group.requests);
  if (requests.length * geminiModels.length > approval.maxRequests ||
    bounds.size !== approval.inputBounds.length || bounds.size !== new Set(requests.map(row => row.payloadDigest)).size * geminiModels.length) throw new Error('REQUEST_LIMIT');
  let reservedUnits = 0;
  for (const model of geminiModels) for (const request of requests) {
    const tokens = bounds.get(model + ':' + request.payloadDigest);
    if (tokens === undefined) throw new Error('INPUT_BOUND_MISSING');
    reservedUnits += tokens * pricing[model].input + outputLimit * pricing[model].output;
  }
  if (reservedUnits > Math.min(approval.maxSpendCents, approval.creditCoverageCents) * 1_000_000) throw new Error('SPEND_LIMIT');
  return { approval, expiry, bounds, reservedUnits };
}

async function run() {
  const { values } = parseArgs({ options: { prepare: { type: 'string' }, approval: { type: 'string' }, out: { type: 'string' } } });
  if (values.prepare && !values.approval && !values.out) {
    const pack = await prepareGeminiPack();
    await writeFile(values.prepare, JSON.stringify(pack), { mode: 0o600, flag: 'wx' });
    console.log('Prepared for human review. Pack SHA-256 ' + sha256(JSON.stringify(pack)));
    return;
  }
  if (values.prepare || !values.approval || !values.out) throw new Error('AUTHORIZATION_REQUIRED');
  const approvalPath = await realpath(values.approval);
  const raw = authorizationSchema.parse(JSON.parse(await readFile(approvalPath, 'utf8')));
  const pack = await prepareGeminiPack(raw.groups);
  const { approval, expiry, bounds, reservedUnits } = verifyGeminiBatch(raw, pack);
  const key = process.env.GEMINI_API_KEY;
  if (!key?.trim()) throw new Error('CREDENTIAL_MISSING');

  // The authorization file and its sibling claim belong in the owner's trusted, private directory.
  await mkdir(values.out, { mode: 0o700 });
  await writeFile(approvalPath + '.consumed', approval.receipt + '\n', { mode: 0o600, flag: 'wx' });
  const journal = values.out + '/attempts.jsonl';
  const append = (row: unknown) => appendFile(journal, JSON.stringify(row) + '\n', { mode: 0o600 });
  await append({ receipt: approval.receipt, packDigest: approval.approvedPackDigest, promptVersion: pack.promptVersion,
    maxRequests: approval.maxRequests, reservedUnits, deadlineMs: approval.deadlineMs, origin: geminiOrigin });
  const requestGemini = geminiTransport();
  const states = geminiModels.map(model => ({
    model, stopped: false, groups: pack.groups.map(group => ({ ...group, outputs: [] as unknown[] })),
  }));
  async function dispatch(state: typeof states[number], group: typeof states[number]['groups'][number],
    row: typeof group.requests[number], smoke: boolean) {
    if (Date.now() + approval.deadlineMs >= expiry) throw new Error('AUTHORIZATION_EXPIRY');
    const { model } = state;
    await append({ model, phase: smoke ? 'SMOKE' : 'EVALUATION', fixture: group.fixture, split: group.split,
      textOnly: group.textOnly, requestId: row.requestId, payloadDigest: row.payloadDigest, dispatchedAt: new Date().toISOString() });
    const result = await requestGemini(model, approval.modelVersions[model], row.payload, key!, approval.deadlineMs,
      bounds.get(model + ':' + row.payloadDigest)!);
    const { text, ...metadata } = result;
    const flashPromotional = model === 'gemini-3.6-flash' && Date.now() < Date.parse('2027-01-01T00:00:00Z');
    const price = pricing[model];
    const estimatedGrossUsd = result.usage && (result.usage.inputTokens * price.input +
      result.usage.outputTokens * price.output) / (flashPromotional ? 200_000_000 : 100_000_000);
    await append({ model, requestId: row.requestId, completedAt: new Date().toISOString(), estimatedGrossUsd, ...metadata });
    const response = text !== undefined
      ? { text, usage: result.usage, inferenceMs: result.inferenceMs }
      : { failure: 'failure' in result && result.failure === 'TIMEOUT' ? 'TIMEOUT'
        : 'failure' in result && result.failure === 'INVALID_OUTPUT' ? 'INVALID_OUTPUT' : 'UNAVAILABLE' };
    group.outputs.push({ requestId: row.requestId, inputDigest: row.inputDigest, response });
    state.stopped = 'failure' in result && (smoke || result.failure !== 'INVALID_OUTPUT');
    return 'failure' in result && result.failure === 'TOKEN_LIMIT';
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
    for (const { model, groups } of states) for (const group of groups) {
      if (!group.outputs.length) continue;
      const name = [model, group.fixture, group.split, group.textOnly ? 'text-only' : 'assisted'].join('-');
      await writeFile(`${values.out}/${name}.json`, JSON.stringify({
        version: 1,
        identity: { source: 'recorded-model', provider: 'google-gemini', model, version: approval.modelVersions[model], configuration: pack.promptVersion },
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
