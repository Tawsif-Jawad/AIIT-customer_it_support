import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { onTopicText, polishAdvisory, splitSentences } from '../packages/connectors/src/advisory-polish.ts';
import { deviceSnapshotOf } from '../packages/connectors/src/deterministic-advisor.ts';
import { DeterministicMockAIOrchestrator } from '../packages/connectors/src/index.ts';
import type { SupportAdvisory } from '../packages/shared/src/ai-orchestrator-contract.ts';
import type { DeviceRootCauseSnapshot } from '../packages/shared/src/root-cause-telemetry.ts';

const scan = (figures: Partial<DeviceRootCauseSnapshot> = {}): DeviceRootCauseSnapshot => ({
  sampledAt: new Date(Date.now() - 42_000).toISOString(), cpuPercent: 37.4, memoryPercent: 89.6, swapPercent: null, ...figures,
  details: { topCpuProcesses: null, topMemoryProcesses: [{ name: 'llama-server', memoryMb: 1915.5, memoryPercent: 23.4 }],
    storageSummary: null, networkSummary: null, degradedServices: null },
});

// --- Fix 2: sentence splitting keeps decimals and host names whole --------------------------------------

test('splitSentences never splits decimals, versions or .local host names', () => {
  const text = 'Your Mac has 89.6% memory used, with llama-server holding 1915.5 MB. Gateway answered in 2.2 ms from Tawsifs-MacBook-Pro.local. Version 26.8.1 is fine!';
  assert.deepEqual(splitSentences(text), [
    'Your Mac has 89.6% memory used, with llama-server holding 1915.5 MB. ',
    'Gateway answered in 2.2 ms from Tawsifs-MacBook-Pro.local. ',
    'Version 26.8.1 is fine!',
  ]);
  assert.equal(splitSentences(text).join(''), text);
  assert.deepEqual(splitSentences('আমার Wi-Fi কাজ করছে না। আবার দেখুন।'), ['আমার Wi-Fi কাজ করছে না। ', 'আবার দেখুন।']);
  assert.deepEqual(splitSentences('First line\nSecond line... done?'), ['First line\n', 'Second line... ', 'done?']);
  assert.deepEqual(splitSentences(''), []);
});

test('onTopicText keeps 89.6% whole instead of clipping it to 6%', () => {
  const sentence = 'Your Mac has 89.6% memory used, with llama-server holding 1915.5 MB.';
  assert.equal(onTopicText(sentence, 'performance', 'My Mac is very slow'), sentence);
  assert.equal(onTopicText(`${sentence} Also restart your Wi-Fi router.`, 'performance', 'My Mac is very slow'), sentence);
  const host = 'Open Activity Monitor on Tawsifs-MacBook-Pro.local and sort by Memory; the gateway took 2.2 ms.';
  assert.equal(onTopicText(host, 'performance', 'My Mac is slow'), host);
});

test('polishAdvisory preserves decimals in answer and hypotheses and counts sentences correctly', () => {
  const advisory: SupportAdvisory = {
    category: null, severity: 'MEDIUM', disposition: 'READ_ONLY_CHECKS', language: 'en',
    answer: 'Your Mac has 89.6% memory used, with llama-server holding 1915.5 MB. Close llama-server if you do not need it.',
    confirmedFacts: ['Memory is at 89.6%.'], hypotheses: [{ statement: 'llama-server holds 1915.5 MB of RAM.', likelihood: 'HIGH' }],
    clarifyingQuestion: null, readOnlyChecks: ['RESTART_APPLICATION'], citedEvidence: [], confidence: 0.8,
  };
  let offTopic = -1;
  const polished = polishAdvisory(advisory, { employeeText: 'My Mac is slow', language: 'en' }, report => { offTopic = report.rawOffTopicSentences; });
  assert.equal(polished.answer, advisory.answer);
  assert.match(polished.answer, /89\.6%/);
  assert.doesNotMatch(polished.answer, /(?<![\d.])6% memory/);
  assert.equal(polished.hypotheses[0]!.statement, 'llama-server holds 1915.5 MB of RAM.');
  assert.equal(offTopic, 0);
});

// --- Fix 1: the readout moves into deviceSnapshot ---------------------------------------------------------

test('deviceSnapshotOf returns the formatted readout with its sample time and age', () => {
  const sample = scan();
  const snapshot = deviceSnapshotOf(sample, 'en');
  assert.equal(snapshot.sampledAt, sample.sampledAt);
  assert.ok(snapshot.ageSeconds >= 41 && snapshot.ageSeconds <= 60, String(snapshot.ageSeconds));
  assert.match(snapshot.text, /^Signed device sample/);
  assert.match(snapshot.text, /memory 89\.6%/);
  assert.match(snapshot.text, /llama-server 1,915\.5 MB/);
  assert.match(deviceSnapshotOf(sample, 'bn').text, /^স্বাক্ষরিত ডিভাইস নমুনা/);
});

test('deterministic conversation keeps the answer clean and returns the readout as deviceSnapshot', async () => {
  const outcome = await new DeterministicMockAIOrchestrator().converse({
    requestId: 'req-snapshot', sbuCode: 'SBU-TECH', message: 'Why is my Mac so slow?', history: [], evidence: [], deviceScans: [scan()],
  });
  assert.doesNotMatch(outcome.answer, /Signed device sample|89\.6%/);
  assert.match(outcome.answer, /Activity Monitor/);
  assert.match(outcome.deviceSnapshot!.text, /memory 89\.6%/);
  assert.equal(outcome.repairAuthorized, false);
  const noScan = await new DeterministicMockAIOrchestrator().converse({
    requestId: 'req-plain', sbuCode: 'SBU-TECH', message: 'Outlook will not open', history: [], evidence: [],
  });
  assert.equal(noScan.deviceSnapshot, undefined);
});

test('Ask AIIT web chat renders the snapshot as a collapsed text-only drawer', () => {
  const js = readFileSync('apps/web/public/assistant.js', 'utf8');
  assert.match(js, /node\('details', 'ask-source ask-device-snapshot'\)/);
  assert.match(js, /Live device snapshot \(' \+ snapshot\.ageSeconds \+ ' s ago\)/);
  assert.match(js, /লাইভ ডিভাইস নমুনা \(' \+ snapshot\.ageSeconds \+ ' সেকেন্ড আগে\)/);
  assert.match(js, /deviceSnapshot: snapshotView\(reply\.deviceSnapshot\)/);
  const drawer = js.slice(js.indexOf('function snapshotDrawer'), js.indexOf('function aiMessage'));
  assert.doesNotMatch(drawer, /innerHTML|insertAdjacentHTML|\bopen\b\s*=/);
  assert.match(readFileSync('apps/web/public/design.css', 'utf8'), /\.ask-snapshot-text\{white-space:pre-line/);
});
