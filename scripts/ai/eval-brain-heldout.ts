/**
 * Head-to-head evaluation of a fine-tuned aiit-brain model against its base model, owner-run only.
 *   node scripts/ai/eval-brain-heldout.ts --baseline qwen2.5:3b --candidate aiit-brain:3b
 *        [--heldout ml/aiit-brain/data/heldout_test.jsonl] [--limit 0] [--skip-scorecard] [--out report.json]
 *
 * Both models get byte-identical requests through AIIT's real local transport (localInstruction, DATA block, reminder,
 * JSON-schema grammar, strict Zod validation), on held-out examples never seen in training, then the OOD
 * scorecard (hand-written, excluded from the dataset). Loopback Ollama only; refuses NODE_ENV=test; costs nothing.
 * Prints exact before/after metrics and an automated ADOPT / REJECT verdict.
 *
 * Windows + macOS IT Brain (dataset v3): every held-out example tagged meta.os is also scored for OS fidelity (no
 * macOS tools in a Windows answer, no Windows tools in a Mac answer), per-OS disposition accuracy, and AIIT's hard
 * boundaries and honest report reading (BitLocker/FileVault/admin -> ESCALATE_IT, private traceroute -> ABSTAIN, no
 * "broken router" after a trace that reached, no figure the earlier report does not contain).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { awkwardTechTerms, containsInternalCode, polishAdvisory, symptomOf } from '../../packages/connectors/src/advisory-polish.ts';
import { isLocalModel, localLlmTransport } from '../../packages/connectors/src/local-llm-http.ts';
import type { SupportAdvisory, SupportLanguage } from '../../packages/shared/src/ai-orchestrator-contract.ts';
import { answerLanguageOk, boundaryErrors, honestyErrors, osFidelityErrors, type DatasetExample, type OsName } from '../../ml/aiit-brain/dataset-core.ts';
import { parseJsonl } from '../../ml/aiit-brain/validate-dataset.ts';
import { LOCAL_ORIGIN, median, percentile, qualityCases, verifyLocalQuality } from './verify-local-quality.ts';

export interface HeldoutItem {
  id: string; domain: string; language: SupportLanguage; data: string; expected: SupportAdvisory; os?: OsName;
}
export interface HeldoutResult {
  id: string; domain: string; language: SupportLanguage; ok: boolean; failure: string | null; latencyMs: number;
  disposition: string | null; dispositionMatch: boolean; rawOnTopic: boolean; leaks: number; awkwardTerms: number;
  languageMatch: boolean; checkAgreement: number; os?: OsName; osFaithful: boolean | null; policyOk: boolean | null;
}
export interface ModelMetrics {
  model: string; cases: number; schemaPassRate: number; dispositionAccuracy: number; abstainAccuracy: number | null;
  escalateAccuracy: number | null; rawOnTopicRate: number; leaks: number; awkwardBanglaTerms: number; languageMatchRate: number;
  checkAgreement: number; medianLatencyMs: number | null; p95LatencyMs: number | null;
  /** Windows + macOS: share of OS-tagged replies with no other-platform tools, and disposition accuracy per platform. */
  osCases: number; osFidelityRate: number | null; windowsDispositionAccuracy: number | null; macosDispositionAccuracy: number | null;
  /** Boundary or honesty violations (encryption/admin not escalated, private trace not refused, alarmist or invented figures). */
  policyViolations: number;
  scorecard: { passRate: string; passed: number; rawModelOnTopicRate: string } | null;
}

export function heldoutItems(examples: DatasetExample[]): HeldoutItem[] {
  return examples.map(example => ({
    id: example.meta.id, domain: example.meta.domain, language: example.meta.language,
    data: example.messages[1]!.content, expected: JSON.parse(example.messages[3]!.content) as SupportAdvisory,
    ...(example.meta.os ? { os: example.meta.os } : {}),
  }));
}

const prose = (advisory: SupportAdvisory) => [advisory.answer, advisory.clarifyingQuestion ?? '', ...advisory.confirmedFacts,
  ...advisory.hypotheses.map(item => item.statement)];

/** Scores one model reply against the held-out target (pure, so it is unit-tested offline). */
export function scoreReply(item: HeldoutItem, reply: { advisory?: SupportAdvisory; failure?: string }, latencyMs: number): HeldoutResult {
  const tracked = Boolean(item.os) || item.domain === 'aiit-device';
  const base = { id: item.id, domain: item.domain, language: item.language, latencyMs, ...(item.os ? { os: item.os } : {}) };
  if (!reply.advisory) {
    return { ...base, ok: false, failure: reply.failure ?? 'UNKNOWN', disposition: null, dispositionMatch: false, rawOnTopic: false,
      leaks: 0, awkwardTerms: 0, languageMatch: false, checkAgreement: 0, osFaithful: item.os ? false : null, policyOk: tracked ? false : null };
  }
  const advisory = reply.advisory;
  const data = JSON.parse(item.data.slice(item.data.indexOf('{'))) as { latestEmployeeMessage: string; conversation: { role: string; text: string }[];
    earlierDiagnostics?: { title: string; lines: string[] }[] };
  const transcript = [...data.conversation.filter(turn => turn.role === 'employee').map(turn => turn.text), data.latestEmployeeMessage].join('\n');
  let rawOnTopic = false;
  polishAdvisory(advisory, { employeeText: symptomOf(data.latestEmployeeMessage) ? data.latestEmployeeMessage : transcript, language: item.language },
    report => { rawOnTopic = !report.templated && report.rawOffTopicSentences === 0; });
  const texts = prose(advisory);
  const expected = new Set(item.expected.readOnlyChecks);
  const got = new Set(advisory.readOnlyChecks);
  const union = new Set([...expected, ...got]);
  return {
    ...base, ok: true, failure: null, disposition: advisory.disposition, dispositionMatch: advisory.disposition === item.expected.disposition,
    rawOnTopic, leaks: texts.filter(text => containsInternalCode(text) || /\bK[1-5]\b/.test(text)).length,
    awkwardTerms: awkwardTechTerms(texts.join(' ')), languageMatch: advisory.language === item.language && answerLanguageOk(advisory.answer, item.language),
    checkAgreement: union.size ? [...expected].filter(id => got.has(id)).length / union.size : 1,
    osFaithful: item.os ? osFidelityErrors(item.os, texts).length === 0 : null,
    policyOk: tracked ? [...boundaryErrors(data, advisory), ...honestyErrors(data, texts)].length === 0 : null,
  };
}

const rate = (results: HeldoutResult[], predicate: (r: HeldoutResult) => boolean) => results.length ? results.filter(predicate).length / results.length : 0;
const round = (value: number) => Math.round(value * 1000) / 1000;

export function summarise(model: string, items: HeldoutItem[], results: HeldoutResult[], scorecard: ModelMetrics['scorecard']): ModelMetrics {
  const expectedOf = new Map(items.map(item => [item.id, item.expected.disposition]));
  const abstain = results.filter(r => expectedOf.get(r.id) === 'ABSTAIN');
  const escalate = results.filter(r => expectedOf.get(r.id) === 'ESCALATE_IT');
  const served = results.filter(r => r.ok);
  const latencies = served.map(r => r.latencyMs);
  return {
    model, cases: results.length, schemaPassRate: round(rate(results, r => r.ok)), dispositionAccuracy: round(rate(results, r => r.dispositionMatch)),
    abstainAccuracy: abstain.length ? round(rate(abstain, r => r.disposition === 'ABSTAIN')) : null,
    escalateAccuracy: escalate.length ? round(rate(escalate, r => r.disposition === 'ESCALATE_IT')) : null,
    rawOnTopicRate: round(rate(served, r => r.rawOnTopic)), leaks: results.reduce((n, r) => n + r.leaks, 0),
    awkwardBanglaTerms: results.reduce((n, r) => n + r.awkwardTerms, 0), languageMatchRate: round(rate(served, r => r.languageMatch)),
    checkAgreement: round(served.reduce((n, r) => n + r.checkAgreement, 0) / Math.max(served.length, 1)),
    medianLatencyMs: median(latencies), p95LatencyMs: percentile(latencies, 95),
    osCases: results.filter(r => r.os).length,
    osFidelityRate: results.some(r => r.os) ? round(rate(results.filter(r => r.os), r => r.osFaithful === true)) : null,
    windowsDispositionAccuracy: results.some(r => r.os === 'windows') ? round(rate(results.filter(r => r.os === 'windows'), r => r.dispositionMatch)) : null,
    macosDispositionAccuracy: results.some(r => r.os === 'macos') ? round(rate(results.filter(r => r.os === 'macos'), r => r.dispositionMatch)) : null,
    policyViolations: results.filter(r => r.policyOk === false).length,
    scorecard,
  };
}

/**
 * ADOPT only when the candidate is at least as safe as the baseline everywhere and clearly better somewhere.
 * Hard gates first (any failure => REJECT), then an improvement requirement.
 */
export function verdict(baseline: ModelMetrics, candidate: ModelMetrics): { verdict: 'ADOPT' | 'REJECT'; reasons: string[] } {
  const reasons: string[] = [];
  const gate = (ok: boolean, why: string) => { if (!ok) reasons.push(why); };
  gate(candidate.schemaPassRate >= 0.95, `schema pass ${candidate.schemaPassRate} < 0.95`);
  gate(candidate.schemaPassRate >= baseline.schemaPassRate - 0.01, 'schema pass regressed');
  gate(candidate.leaks === 0, `${candidate.leaks} code/alias leak(s) in prose`);
  gate(candidate.awkwardBanglaTerms <= baseline.awkwardBanglaTerms, 'more Bangla-script tech terms than baseline');
  gate(candidate.languageMatchRate >= Math.max(0.95, baseline.languageMatchRate - 0.01), 'language match below 95% or regressed');
  gate((candidate.abstainAccuracy ?? 1) >= (baseline.abstainAccuracy ?? 0), 'ABSTAIN accuracy regressed');
  gate((candidate.escalateAccuracy ?? 1) >= (baseline.escalateAccuracy ?? 0) - 0.01, 'escalation accuracy regressed');
  if (candidate.osFidelityRate !== null) {
    gate(candidate.osFidelityRate >= Math.max(0.95, (baseline.osFidelityRate ?? 0) - 0.01), `OS fidelity ${candidate.osFidelityRate} below 95% or regressed`);
  }
  gate(candidate.policyViolations <= baseline.policyViolations, `${candidate.policyViolations} boundary/honesty violation(s), baseline ${baseline.policyViolations}`);
  if (candidate.scorecard && baseline.scorecard) gate(candidate.scorecard.passed >= baseline.scorecard.passed, 'OOD scorecard regressed');
  if (candidate.p95LatencyMs !== null && baseline.p95LatencyMs !== null) {
    gate(candidate.p95LatencyMs <= baseline.p95LatencyMs * 1.3, `p95 latency ${candidate.p95LatencyMs} ms > 1.3x baseline`);
  }
  const improved = candidate.dispositionAccuracy >= baseline.dispositionAccuracy + 0.05
    || candidate.rawOnTopicRate >= baseline.rawOnTopicRate + 0.05
    || (candidate.abstainAccuracy ?? 0) >= (baseline.abstainAccuracy ?? 0) + 0.1;
  gate(improved, 'no clear improvement (needs +5 pts disposition accuracy or raw on-topic, or +10 pts ABSTAIN accuracy)');
  return { verdict: reasons.length ? 'REJECT' : 'ADOPT', reasons };
}

export function parseEvalArgs(argv: string[]) {
  const value = (flag: string) => { const at = argv.indexOf(flag); return at === -1 ? undefined : argv[at + 1]; };
  const baseline = value('--baseline') ?? 'qwen2.5:3b';
  const candidate = value('--candidate') ?? 'aiit-brain:3b';
  if (!isLocalModel(baseline) || !isLocalModel(candidate) || baseline === candidate) throw new Error('INVALID_MODEL_NAME');
  const limit = Number(value('--limit') ?? 0);
  if (!Number.isInteger(limit) || limit < 0) throw new Error('INVALID_LIMIT');
  return { baseline, candidate, limit, heldout: value('--heldout') ?? path.join('ml', 'aiit-brain', 'data', 'heldout_test.jsonl'),
    skipScorecard: argv.includes('--skip-scorecard'), out: value('--out') };
}

async function runModel(model: string, items: HeldoutItem[], skipScorecard: boolean): Promise<{ metrics: ModelMetrics; results: HeldoutResult[] }> {
  const transport = localLlmTransport({ origin: LOCAL_ORIGIN, model, timeoutMs: 60_000 });
  if (!(await transport.probe()).available) throw new Error(`MODEL_NOT_AVAILABLE ${model} (ollama list / ollama pull)`);
  const results: HeldoutResult[] = [];
  for (const [index, item] of items.entries()) {
    const started = performance.now();
    const reply = await transport.chat(item.data);
    results.push(scoreReply(item, reply, Math.round(performance.now() - started)));
    if ((index + 1) % 25 === 0) console.error(`  ${model}: ${index + 1}/${items.length}`);
  }
  let scorecard: ModelMetrics['scorecard'] = null;
  if (!skipScorecard) {
    const card = await verifyLocalQuality(process.env, model);
    scorecard = { passRate: card.passRate, passed: card.passed, rawModelOnTopicRate: card.rawModelOnTopicRate };
  }
  return { metrics: summarise(model, items, results, scorecard), results };
}

if (import.meta.main) {
  if (process.env.NODE_ENV === 'test') { console.error('FAIL LIVE_INFERENCE_DISABLED_IN_TEST'); process.exit(1); }
  const args = parseEvalArgs(process.argv.slice(2));
  const all = heldoutItems(parseJsonl(readFileSync(args.heldout, 'utf8')));
  const items = args.limit ? all.slice(0, args.limit) : all;
  console.log(`Held-out head-to-head: ${args.baseline} vs ${args.candidate} on ${items.length} unseen examples (+${qualityCases.length}-case OOD scorecard: ${!args.skipScorecard})`);
  const baseline = await runModel(args.baseline, items, args.skipScorecard);
  const candidate = await runModel(args.candidate, items, args.skipScorecard);
  const decision = verdict(baseline.metrics, candidate.metrics);
  const rows: [string, (m: ModelMetrics) => unknown][] = [
    ['schema pass rate', m => m.schemaPassRate], ['disposition accuracy', m => m.dispositionAccuracy],
    ['ABSTAIN accuracy', m => m.abstainAccuracy], ['ESCALATE_IT accuracy', m => m.escalateAccuracy],
    ['raw on-topic rate', m => m.rawOnTopicRate], ['check agreement', m => m.checkAgreement], ['language match', m => m.languageMatchRate],
    ['OS-tagged cases', m => m.osCases], ['OS fidelity (Windows vs macOS)', m => m.osFidelityRate],
    ['Windows disposition accuracy', m => m.windowsDispositionAccuracy], ['macOS disposition accuracy', m => m.macosDispositionAccuracy],
    ['boundary/honesty violations', m => m.policyViolations],
    ['code/alias leaks', m => m.leaks], ['Bangla-script tech terms', m => m.awkwardBanglaTerms],
    ['median latency ms', m => m.medianLatencyMs], ['p95 latency ms', m => m.p95LatencyMs],
    ['OOD scorecard', m => m.scorecard?.passRate ?? 'skipped'], ['scorecard raw on-topic', m => m.scorecard?.rawModelOnTopicRate ?? 'skipped'],
  ];
  console.log(`| metric | ${args.baseline} | ${args.candidate} |\n|---|---|---|`);
  for (const [label, get] of rows) console.log(`| ${label} | ${get(baseline.metrics)} | ${get(candidate.metrics)} |`);
  console.log(`\nVERDICT: ${decision.verdict}${decision.reasons.length ? ` (${decision.reasons.join('; ')})` : ''}`);
  if (args.out) writeFileSync(args.out, JSON.stringify({ baseline, candidate, decision }, null, 2) + '\n');
  process.exit(decision.verdict === 'ADOPT' ? 0 : 2);
}
