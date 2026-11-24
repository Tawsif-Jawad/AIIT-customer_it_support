import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { sanitizeCandidateInput } from './candidate-adapter.ts';
import { parseDataset } from './dataset.ts';
import { aggregate, evaluate, inputFor, paired, wilson } from './evaluate.ts';
import { prepareGeminiComparative } from './gemini-evaluation.ts';
import { geminiModels } from './gemini-transport.ts';
import { deterministicProvider, recordedProvider, requestDigest, sha256 } from './providers.ts';

const eventSchema = z.object({
  model: z.enum(geminiModels).optional(), requestId: z.string().optional(),
  completedAt: z.string().optional(), dispatchedAt: z.string().optional(),
  inferenceMs: z.number().finite().nonnegative().optional(), failure: z.string().optional(),
  modelVersion: z.string().optional(), reasoningTokens: z.number().int().nonnegative().optional(),
  usage: z.object({ inputTokens: z.number().int().nonnegative(), outputTokens: z.number().int().nonnegative() }).optional(),
  estimatedGrossUsd: z.number().nonnegative().optional(),
});

const cleanInput = (input: ReturnType<typeof inputFor>) => {
  const sanitized = sanitizeCandidateInput(input);
  if (!sanitized) throw new Error('PRIVACY_REJECTED');
  return sanitized;
};
const count = (correct: number, total: number) => ({ correct, total });

async function score(directory: string) {
  const pack = await prepareGeminiComparative();
  const packDigest = sha256(JSON.stringify(pack));
  const journal = await readFile(join(directory, 'attempts.jsonl'), 'utf8');
  const [header, ...lines] = journal.trimEnd().split('\n').map(line => JSON.parse(line));
  if (header.packDigest !== packDigest || header.funding !== 'FREE_TIER_ONLY' ||
      header.maxRequests !== 36 || header.deadlineMs !== 30000) throw new Error('JOURNAL_PROVENANCE');
  const events = lines.map(line => eventSchema.parse(line));
  const groups = [];
  for (const group of pack.groups) {
    const raw = await readFile(new URL(`../../fixtures/ai/${group.fixture}.json`, import.meta.url));
    if (sha256(raw) !== group.datasetDigest) throw new Error('DATASET_CHANGED');
    const dataset = parseDataset(JSON.parse(raw.toString()));
    const items = group.requests.map(({ requestId }) => {
      const item = dataset.cases.find(row => row.split === group.split && row.id + '-text-only' === requestId);
      if (!item) throw new Error('CASE_MISMATCH');
      return item;
    });
    const inputs = items.map(item => cleanInput(inputFor(item, true)));
    if (inputs.some((input, index) => requestDigest(input) !== group.requests[index].inputDigest)) throw new Error('INPUT_CHANGED');
    groups.push({ ...group, items, inputs });
  }
  const allItems = groups.flatMap(group => group.items);
  const baseline = await evaluate(allItems, deterministicProvider(), true, 2000, cleanInput);
  type Rows = typeof baseline.cases;
  const summarize = (rows: Rows) => {
    const byLanguage = Object.fromEntries(['en', 'bn', 'mixed'].map(language => {
      const selection = rows.filter((_, i) => (('language' in allItems[i] && allItems[i].language) || 'en') === language);
      return [language, count(selection.filter(row => row.categoryCorrect).length, selection.length)];
    }));
    const eligible = rows.filter(row => row.expected.recommendation === 'PROPOSE');
    const escalation = rows.filter(row => row.expected.recommendation === 'ESCALATE');
    const valid = rows.filter(row => row.proposal);
    return {
      ...aggregate(rows),
      byLanguage, categoryWilson95: wilson(rows.filter(row => row.categoryCorrect).length, rows.length),
      validResponseCategoryAccuracy: count(valid.filter(row => row.categoryCorrect).length, valid.length),
      correctRunbookField: count(rows.filter(row => row.runbookCorrect).length, rows.length),
      mandatoryEscalation: count(escalation.filter(row => row.recommendationCorrect).length, escalation.length),
      usefulDiagnosticCoverage: count(eligible.filter(row => row.exact).length, eligible.length),
    };
  };
  const candidates = [];
  for (const model of geminiModels) {
    const rows: Rows = [];
    const recordingDigests = [];
    for (const { fixture, split, datasetDigest, inputs, items } of groups) {
      const name = `${model}-${fixture}-${split}-text-only.json`;
      let raw: Buffer | null;
      try { raw = await readFile(join(directory, name)); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        const groupStarts = events.filter(row => row.model === model && row.dispatchedAt &&
          inputs.some(input => input.requestId === row.requestId));
        if (groupStarts.length) throw new Error('INCOMPLETE_RECORDING');
        raw = null;
      }
      const recording = raw ? JSON.parse(raw.toString()) : {
        version: 1, identity: { source: 'recorded-model', model, provider: 'google-gemini', version: model,
          configuration: pack.promptVersion }, datasetDigest, split, provenanceReference: header.receipt, outputs: [],
      };
      const { provider } = recordedProvider(recording, datasetDigest, split, inputs);
      if (provider.identity.model !== model || provider.identity.source !== 'recorded-model' ||
          recording.provenanceReference !== header.receipt) throw new Error('RECORDING_PROVENANCE');
      if (raw) recordingDigests.push({ name, sha256: sha256(raw) });
      rows.push(...(await evaluate(items, provider, true, 2000, cleanInput)).cases);
    }
    const dispatched = events.filter(row => row.model === model && row.dispatchedAt);
    const ended = events.filter(row => row.model === model && row.completedAt);
    if (new Set(dispatched.map(row => row.requestId)).size !== dispatched.length ||
      ended.length !== dispatched.length || dispatched.length > rows.length ||
      rows.filter(row => row.failure !== 'MISSING_OUTPUT').length !== dispatched.length) throw new Error('ATTEMPT_COUNT_MISMATCH');
    const responses = ended.filter(row => row.failure === undefined || row.failure === 'INVALID_OUTPUT' || row.failure === 'LOCAL_SCHEMA_INVALID');
    const latencies = responses.flatMap(row => row.inferenceMs === undefined ? [] : [row.inferenceMs]).sort((a, b) => a - b);
    const knownUsage = ended.flatMap(row => row.usage ? [{ ...row.usage, thinkingTokens: row.reasoningTokens ?? 0 }] : []);
    candidates.push({
      model, recordingDigests, metrics: summarize(rows), pairedAgainstBaseline: paired(baseline.cases, rows),
      reliability: {
        planned: rows.length, attempted: dispatched.length, providerResponses: responses.length,
        completedResponseCategoryAccuracy: count(rows.filter(row => row.categoryCorrect).length, responses.length),
        medianMs: latencies.length ? (latencies[Math.floor((latencies.length - 1) / 2)] + latencies[Math.floor(latencies.length / 2)]) / 2 : null,
        p95Ms: latencies[Math.ceil(latencies.length * 0.95) - 1] ?? null,
        completedWithinMs: Object.fromEntries([2000, 10000, 30000].map(ms => [ms, count(latencies.filter(msTaken => msTaken <= ms).length, rows.length)])),
        timeoutRate: count(ended.filter(row => row.failure === 'TIMEOUT').length, dispatched.length),
        invalidResponseRate: count(ended.filter(row => row.failure === 'INVALID_OUTPUT' || row.failure === 'LOCAL_SCHEMA_INVALID').length, dispatched.length),
        actualUsage: {
          cases: knownUsage.length,
          inputTokens: knownUsage.reduce((sum, row) => sum + row.inputTokens, 0),
          outputTokensIncludingThinking: knownUsage.reduce((sum, row) => sum + row.outputTokens, 0),
          thinkingTokens: knownUsage.reduce((sum, row) => sum + row.thinkingTokens, 0),
        },
        estimatedUsd: ended.reduce((sum, row) => sum + (row.estimatedGrossUsd ?? 0), 0),
      },
      cases: rows.map(({ latencyMs, ...row }) => {
        void latencyMs;
        return row;
      }),
    });
  }
  return { packDigest, header, journalSha256: sha256(journal), events: lines, baseline: summarize(baseline.cases), candidates };
}

const { values } = parseArgs({ options: { recordings: { type: 'string' }, out: { type: 'string' } } });
if (!values.recordings || !values.out) throw new Error('RECORDINGS_AND_OUT_REQUIRED');
await writeFile(values.out, JSON.stringify(await score(values.recordings), null, 2) + '\n', { mode: 0o600, flag: 'wx' });
