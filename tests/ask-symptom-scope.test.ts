import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyQuestion, namesSubject, polishAdvisory, symptomOf } from '../packages/connectors/src/advisory-polish.ts';
import { localInstruction } from '../packages/connectors/src/local-llm-http.ts';
import { conversationPayload, scopeScanToSymptom, supportSystemInstruction } from '../packages/connectors/src/support-prompt.ts';
import type { SupportAdvisory } from '../packages/shared/src/ai-orchestrator-contract.ts';
import type { DeviceRootCauseSnapshot } from '../packages/shared/src/root-cause-telemetry.ts';

const scan = (storageUsed = 93.7): DeviceRootCauseSnapshot => ({
  sampledAt: new Date(Date.now() - 30_000).toISOString(), cpuPercent: 74, memoryPercent: 91.6, swapPercent: 18.8,
  details: {
    topCpuProcesses: [{ name: 'Chrome', cpuPercent: 61, memoryMb: 1200 }],
    topMemoryProcesses: [{ name: 'llama-server', memoryMb: 1915.5, memoryPercent: 23.4 }],
    storageSummary: { usedPercent: storageUsed, freeGb: 31.2, approvedCacheMb: null },
    networkSummary: { gatewayLatencyMs: 4.2, dnsLatencyMs: 11.5, packetLossPercent: 0, gatewayReachable: true, dnsReachable: true, interfaceType: 'wifi' },
    degradedServices: null,
  },
});

const scansInPrompt = (message: string, history: { role: 'user' | 'assistant'; text: string }[] = [], storageUsed?: number) => {
  const text = conversationPayload({
    requestId: 'req-scope', sbuCode: 'SBU-TECH', message, history, evidence: [], deviceScans: [scan(storageUsed)],
  } as Parameters<typeof conversationPayload>[0], 'banglish', 600, { maxPromptChars: 60_000 });
  assert.ok(text);
  const body = (JSON.parse(text) as { contents: { parts: { text: string }[] }[] }).contents[0]!.parts[0]!.text;
  const data = JSON.parse(body.slice(body.indexOf('{'))) as { deviceScans: Record<string, unknown>[] };
  assert.ok(Array.isArray(data.deviceScans), 'deviceScans present in the prompt');
  return { text: JSON.stringify(data), scans: data.deviceScans };
};

test('a storage question sends only the storage summary to the model', () => {
  const { text, scans } = scansInPrompt('Low disk space fix korbo kivabe?');
  assert.equal(scans.length, 1);
  assert.deepEqual(Object.keys(scans[0]!).sort(), ['details', 'sampledAt']);
  assert.deepEqual(scans[0]!.details, { storageSummary: { usedPercent: 93.7, freeGb: 31.2, approvedCacheMb: null } });
  for (const hidden of ['topMemoryProcesses', 'memoryPercent', 'cpuPercent', 'swapPercent', 'topCpuProcesses', 'networkSummary']) {
    assert.doesNotMatch(text, new RegExp(`"${hidden}"`), hidden);
  }
});

test('a network question sends only the network summary', () => {
  const { scans } = scansInPrompt('Wi-Fi bar bar disconnect hocche');
  assert.deepEqual(Object.keys(scans[0]!.details as object), ['networkSummary']);
  assert.equal(scans[0]!.cpuPercent, undefined);
});

test('a performance question sends CPU/memory figures and processes, and storage only when the disk is nearly full', () => {
  const full = scansInPrompt('My Mac is very slow').scans[0]!;
  assert.equal(full.memoryPercent, 91.6);
  assert.equal(full.swapPercent, 18.8);
  assert.deepEqual(Object.keys(full.details as object).sort(), ['storageSummary', 'topCpuProcesses', 'topMemoryProcesses']);
  const roomy = scansInPrompt('My Mac is very slow', [], 40).scans[0]!;
  assert.deepEqual(Object.keys(roomy.details as object).sort(), ['topCpuProcesses', 'topMemoryProcesses']);
});

test('the symptom falls back to earlier employee turns, and no symptom keeps every field', () => {
  const followUp = scansInPrompt('ekhon ki korbo?', [{ role: 'user', text: 'Disk full hoye geche' }, { role: 'assistant', text: 'Dekhchi.' }]);
  assert.deepEqual(Object.keys(followUp.scans[0]!.details as object), ['storageSummary']);
  const sample = scan();
  const all = { sampledAt: sample.sampledAt, cpuPercent: 74, memoryPercent: 91.6, swapPercent: 18.8, details: sample.details };
  assert.equal(scopeScanToSymptom(all, null), all);
  assert.equal(scopeScanToSymptom(all, 'email'), all);
});

test('the system instruction asks for 2 short sentences and natural Banglish used/free wording', () => {
  assert.match(supportSystemInstruction, /2 short, clear sentences/);
  assert.match(supportSystemInstruction, /use hocche/);
  assert.match(supportSystemInstruction, /50 GB khali ache/);
});

const advisory = (disposition: SupportAdvisory['disposition'], clarifyingQuestion: string | null): SupportAdvisory => ({
  category: null, severity: 'LOW', disposition, language: 'banglish',
  answer: 'Apnar disk 93.7% full, 31.2 GB khali ache. Downloads ar Trash theke purono file delete kore dekhte paren.',
  confirmedFacts: [], hypotheses: [], clarifyingQuestion,
  readOnlyChecks: disposition === 'NEEDS_CLARIFICATION' ? [] : ['CHECK_DISK_SPACE'],
  citedEvidence: disposition === 'SELF_HELP' ? ['K1'] : [], confidence: 0.8,
});
const context = { employeeText: 'Low disk space fix korbo kivabe?', language: 'banglish' as const };

test('polishAdvisory drops the generic clarifying banner under a complete SELF_HELP or READ_ONLY_CHECKS answer', () => {
  for (const disposition of ['SELF_HELP', 'READ_ONLY_CHECKS'] as const) {
    for (const question of [emptyQuestion.banglish, 'What do you see?', 'CHECK_DISK_SPACE', null]) {
      const polished = polishAdvisory(advisory(disposition, question), context);
      assert.equal(polished.clarifyingQuestion, null, `${disposition} / ${question}`);
    }
    const specific = 'Kon folder e beshi jayga nicche, Downloads na Desktop?';
    assert.equal(polishAdvisory(advisory(disposition, specific), context).clarifyingQuestion, specific);
  }
});

test('NEEDS_CLARIFICATION still falls back to the neutral question when stripping empties it', () => {
  const polished = polishAdvisory(advisory('NEEDS_CLARIFICATION', 'CHECK_DISK_SPACE'), context);
  assert.equal(polished.clarifyingQuestion, emptyQuestion.banglish);
});

test('a follow-up carries the earlier Tier 1 report into the prompt, with the do-not-contradict rule', () => {
  const report = { title: 'DNS check: google.com', text: 'Verdict: HEALTHY\nSystem DNS (103.248.12.62, 8.8.8.8): FAILED (EREFUSED)\nPublic DNS (1.1.1.1, 8.8.8.8): OK\nA (12.1 ms): 142.250.1.1' };
  const text = conversationPayload({
    requestId: 'req-follow', sbuCode: 'SBU-TECH', message: 'Why my network dns did not answer?', evidence: [], deviceScans: [scan()],
    history: [{ role: 'user', text: 'Investigate the system DNS failure' }], priorDiagnostics: [report],
  } as Parameters<typeof conversationPayload>[0], 'en', 600, { maxPromptChars: 60_000 });
  assert.ok(text);
  const body = (JSON.parse(text) as { contents: { parts: { text: string }[] }[] }).contents[0]!.parts[0]!.text;
  const data = JSON.parse(body.slice(body.indexOf('{'))) as { earlierDiagnostics: { title: string; lines: string[] }[] };
  assert.deepEqual(data.earlierDiagnostics, [{ title: 'DNS check: google.com', lines: report.text.split('\n') }]);
  assert.match(supportSystemInstruction, /EARLIER DIAGNOSTICS:.*never contradict a specific failure/);
  assert.match(localInstruction, /earlierDiagnostics.*never contradict/);

  const none = conversationPayload({ requestId: 'req-none', sbuCode: 'SBU-TECH', message: 'What is DNS?', evidence: [], history: [] } as Parameters<typeof conversationPayload>[0], 'en', 600, { maxPromptChars: 60_000 });
  assert.ok(none && !none.includes('earlierDiagnostics\\":'), 'no report, no field');
});

test('jitter, latency, ping, packet loss, bandwidth and throughput are network questions; topicless follow-ups name nothing', () => {
  for (const message of ['How to reduce jitter?', 'High latency on calls', 'ping is 300 ms', 'packet loss on Zoom', 'packetloss again', 'low bandwidth', 'throughput dropped']) {
    assert.equal(symptomOf(message), 'network', message);
  }
  assert.equal(namesSubject('How to reduce jitter?'), true);
  for (const message of ['Why?', 'How do I fix it?', 'What should I do next?']) assert.equal(namesSubject(message), false, message);
  assert.equal(symptomOf('My disk is full'), 'storage');
});
