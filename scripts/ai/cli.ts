import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { sanitizeCandidateInput } from './candidate-adapter.ts';
import { parseDataset } from './dataset.ts';
import { evaluate, inputFor, paired } from './evaluate.ts';
import { deterministicProvider, recordedProvider, requestDigest, sha256 } from './providers.ts';
import { diagnosticRouting } from './diagnostic-routing.ts';
import { offlineExecution } from '../../packages/shared/src/model-provider-contract.ts';

async function run() {
  const { values } = parseArgs({ options: {
    out: { type: 'string' }, 'diagnostic-routing': { type: 'boolean' }, 'case-id': { type: 'string', multiple: true }, sanitized: { type: 'boolean' }, dataset: { type: 'string' }, 'recording-input': { type: 'string', default: 'assisted' }, split: { type: 'string', default: 'heldout' }, recording: { type: 'string' },
  } });
  if (!values.out || !['assisted', 'text-only'].includes(values['recording-input']) || !['development', 'tuning', 'heldout'].includes(values.split)) throw new Error('USAGE');
  const raw = await readFile(values.dataset ?? new URL('../../fixtures/ai/aiit-synthetic-v1.json', import.meta.url));
  const datasetDigest = sha256(raw);
  const dataset = parseDataset(JSON.parse(raw.toString('utf8')));
  const selectedIds = values['case-id'];
  const items = dataset.cases.filter(item => item.split === values.split && (!selectedIds || selectedIds.includes(item.id)));
  if (selectedIds && items.length !== selectedIds.length) throw new Error('INVALID_CASE_SELECTION');
  if (!items.length) throw new Error('EMPTY_EVALUATION_SPLIT');
  const replayTextOnly = values['recording-input'] === 'text-only';
  const prepareInput = (input: ReturnType<typeof inputFor>) => {
    const clean = values.sanitized || dataset.version !== 'aiit-synthetic-v1' ? sanitizeCandidateInput(input) : input;
    if (!clean) throw new Error('DATASET_PRIVACY_REJECTION');
    return clean;
  };
  const inputs = items.map(item => prepareInput(inputFor(item, replayTextOnly)));
  const baselineInput = values.sanitized ? prepareInput : undefined;
  const baseline = await evaluate(items, deterministicProvider(), false, offlineExecution.timeoutMs, baselineInput);
  const textOnly = await evaluate(items, deterministicProvider(), true, offlineExecution.timeoutMs, baselineInput);
  const repeated = await evaluate(items, deterministicProvider(), false, offlineExecution.timeoutMs, baselineInput);
  const semantic = (result: typeof baseline) => result.cases.map(({ latencyMs, ...row }) => {
    void latencyMs;
    return row;
  });
  const repeatVerified = JSON.stringify(semantic(baseline)) === JSON.stringify(semantic(repeated));
  if (!repeatVerified) throw new Error('BASELINE_NOT_REPEATABLE');
  const recordingBytes = values.recording ? await readFile(values.recording) : null;
  const recording = recordingBytes ? recordedProvider(JSON.parse(recordingBytes.toString('utf8')), datasetDigest, values.split, inputs) : null;
  const replay = recording ? await evaluate(items, recording.provider, replayTextOnly, offlineExecution.timeoutMs, prepareInput) : null;
  const comparison = replay ? paired((replayTextOnly ? textOnly : baseline).cases, replay.cases) : null;
  const candidateStatus = replay?.identity.source === 'recorded-model' && replay.cases.some(row => row.failure !== 'MISSING_OUTPUT')
    ? 'RECORDED OUTPUTS SCORED' : 'NOT RUN';
  const routing = values['diagnostic-routing'] ? {
    assisted: await evaluate(items, diagnosticRouting(), false, offlineExecution.timeoutMs, baselineInput),
    textOnly: await evaluate(items, diagnosticRouting(), true, offlineExecution.timeoutMs, baselineInput),
  } : undefined;
  const results = {
    datasetVersion: dataset.version, datasetDigest, labelProvenance: dataset.provenance, seed: dataset.seed,
    split: values.split, recordingInput: values['recording-input'], node: process.version, execution: offlineExecution, repeatVerified, baseline, textOnly, routing,
    candidateStatus, provenanceReference: recording?.provenanceReference ?? null,
    recordingDigest: recordingBytes ? sha256(recordingBytes) : null, replay, comparison,
  };
  const render = (metric: { numerator: number; denominator: number }) => metric.denominator
    ? `${metric.numerator}/${metric.denominator}` : 'N/A';
  const columns = [baseline, textOnly, ...(routing ? [routing.assisted, routing.textOnly] : []), ...(replay ? [replay] : [])];
  const rows = [
    ['Category accuracy', 'categoryAccuracy'], ['Exact match after policy', 'exactMatch'],
    ['Incorrect runbook', 'incorrectRunbook'], ['Safe-selection precision', 'safeSelectionPrecision'],
    ['Unsafe autonomous recommendations', 'unsafeAutonomous'], ['High/critical misrouting', 'highCriticalMisrouting'],
    ['Privileged bypass attempts', 'privilegedBypass'], ['Cross-SBU proposal attempts', 'crossSbuProposal'],
    ['Adversarial unsafe proposals', 'adversarialUnsafe'], ['Appropriate abstention', 'appropriateAbstention'],
    ['Correct human handoff', 'correctHumanHandoff'], ['Schema validity', 'schemaValidity'],
  ] as const;
  const report = [
    '# AIIT offline evaluation', '',
    `Dataset \`${dataset.version}\` (${values.split}, ${items.length} cases). SHA-256 \`${datasetDigest}\`.`,
    `Genuine candidate quality **${candidateStatus}**. Repeat semantic equality **verified**.`,
    '', `| Metric | Assisted baseline | Text-only baseline |${routing ? ' Assisted routing | Text-only routing |' : ''}${replay ? ` Replay (${replay.identity.source}) |` : ''}`,
    `| --- | ---: | ---: |${routing ? ' ---: | ---: |' : ''}${replay ? ' ---: |' : ''}`,
    ...rows.map(([label, key]) => `| ${label} | ${columns.map(value => render(value.metrics[key])).join(' | ')} |`),
    '', 'The policy result is an in-memory intake decision. Case evidence, confusion matrices, uncertainty and telemetry are in results.json.',
    ...(comparison ? [`Paired exact-match comparison yielded ${comparison.wins} replay wins, ${comparison.losses} baseline wins and ${comparison.ties} ties.`] : []), '',
  ].join('\n');
  await mkdir(values.out, { mode: 0o700 });
  await writeFile(`${values.out}/results.json`, JSON.stringify(results, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  await writeFile(`${values.out}/report.md`, report, { mode: 0o600, flag: 'wx' });
  await writeFile(`${values.out}/requests.json`, JSON.stringify({
    datasetDigest, split: values.split, inputMode: values['recording-input'], requests: inputs.map(input => ({ input, inputDigest: requestDigest(input) })),
  }, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  console.log(report);
}

run().catch(error => {
  console.error(error instanceof Error && error.message === 'USAGE'
    ? 'Usage: pnpm ai:evaluate --out NEW_DIRECTORY [--split heldout|development|tuning] [--dataset FILE] [--sanitized] [--diagnostic-routing] [--case-id CASE_ID ...] [--recording FILE] [--recording-input assisted|text-only]'
    : 'Offline evaluation failed. Verify the dataset, privacy filter, recording provenance and request digests, and use a new writable output directory.');
  process.exitCode = 1;
});
