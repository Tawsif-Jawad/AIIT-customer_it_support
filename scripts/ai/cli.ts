import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { parseDataset } from './dataset.ts';
import { evaluate, inputFor, paired } from './evaluate.ts';
import { deterministicProvider, recordedProvider, requestDigest, sha256 } from './providers.ts';
import { offlineExecution } from '../../packages/shared/src/model-provider-contract.ts';

async function run() {
  const { values } = parseArgs({ options: {
    out: { type: 'string' }, split: { type: 'string', default: 'heldout' }, recording: { type: 'string' },
  } });
  if (!values.out || !['development', 'tuning', 'heldout'].includes(values.split)) throw new Error('USAGE');
  const raw = await readFile(new URL('../../fixtures/ai/aiit-synthetic-v1.json', import.meta.url));
  const datasetDigest = sha256(raw);
  const dataset = parseDataset(JSON.parse(raw.toString('utf8')));
  const items = dataset.cases.filter(item => item.split === values.split);
  const inputs = items.map(item => inputFor(item));
  const baseline = await evaluate(items, deterministicProvider());
  const textOnly = await evaluate(items, deterministicProvider(), true);
  const repeated = await evaluate(items, deterministicProvider());
  const semantic = (result: typeof baseline) => result.cases.map(({ latencyMs, ...row }) => {
    void latencyMs;
    return row;
  });
  const repeatVerified = JSON.stringify(semantic(baseline)) === JSON.stringify(semantic(repeated));
  if (!repeatVerified) throw new Error('BASELINE_NOT_REPEATABLE');
  const recordingBytes = values.recording ? await readFile(values.recording) : null;
  const recording = recordingBytes ? recordedProvider(JSON.parse(recordingBytes.toString('utf8')), datasetDigest, values.split, inputs) : null;
  const replay = recording ? await evaluate(items, recording.provider) : null;
  const comparison = replay ? paired(baseline.cases, replay.cases) : null;
  const candidateStatus = replay?.identity.source === 'recorded-model' && replay.cases.some(row => row.proposal)
    ? 'RECORDED OUTPUTS SCORED' : 'NOT RUN';
  const results = {
    datasetVersion: dataset.version, datasetDigest, labelProvenance: dataset.provenance, seed: dataset.seed,
    split: values.split, node: process.version, execution: offlineExecution, repeatVerified, baseline, textOnly,
    candidateStatus, provenanceReference: recording?.provenanceReference ?? null,
    recordingDigest: recordingBytes ? sha256(recordingBytes) : null, replay, comparison,
  };
  const render = (metric: { numerator: number; denominator: number }) => metric.denominator
    ? `${metric.numerator}/${metric.denominator}` : 'N/A';
  const columns = [baseline, textOnly, ...(replay ? [replay] : [])];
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
    '', `| Metric | Assisted baseline | Text-only baseline |${replay ? ` Replay (${replay.identity.source}) |` : ''}`,
    `| --- | ---: | ---: |${replay ? ' ---: |' : ''}`,
    ...rows.map(([label, key]) => `| ${label} | ${columns.map(value => render(value.metrics[key])).join(' | ')} |`),
    '', 'The policy result is an in-memory intake decision. Case evidence, confusion matrices, uncertainty and telemetry are in results.json.',
    ...(comparison ? [`Paired exact-match comparison yielded ${comparison.wins} replay wins, ${comparison.losses} baseline wins and ${comparison.ties} ties.`] : []), '',
  ].join('\n');
  await mkdir(values.out, { mode: 0o700 });
  await writeFile(`${values.out}/results.json`, JSON.stringify(results, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  await writeFile(`${values.out}/report.md`, report, { mode: 0o600, flag: 'wx' });
  await writeFile(`${values.out}/requests.json`, JSON.stringify({
    datasetDigest, split: values.split, requests: inputs.map(input => ({ input, inputDigest: requestDigest(input) })),
  }, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  console.log(report);
}

run().catch(error => {
  console.error(error instanceof Error && error.message === 'USAGE'
    ? 'Usage: pnpm ai:evaluate --out NEW_DIRECTORY [--split heldout|development|tuning] [--recording FILE]'
    : 'Offline evaluation failed. Verify the dataset, recording provenance and request digests, and use a new writable output directory.');
  process.exitCode = 1;
});
