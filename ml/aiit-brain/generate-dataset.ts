/**
 * Deterministic aiit-brain dataset generator.
 *   node ml/aiit-brain/generate-dataset.ts [--seed 20261207] [--per-cell 120] [--out ml/aiit-brain/data]
 *
 * Writes train.jsonl, val.jsonl, heldout_test.jsonl and dataset-manifest.json. Same seed => byte-identical files.
 * Every example is rendered through AIIT's real prompt code and must pass validateExample(); the generator fails
 * loudly rather than write a single invalid or leaking example. Offline: no model, network or database is touched.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { localInstruction } from '../../packages/connectors/src/local-llm-http.ts';
import { supportPromptVersion } from '../../packages/connectors/src/support-prompt.ts';
import type { KnowledgeEvidence, SupportAdvisory, SupportLanguage } from '../../packages/shared/src/ai-orchestrator-contract.ts';
import { qualityCases } from '../../scripts/ai/verify-local-quality.ts';
import { decor, guides, scenarios, type Scenario, type Slots } from './corpus.ts';
import {
  buildExample, counts, domains, inputKey, jaccard, languages, leakage, rng, sha256, stratifiedSplit, toJsonl, tokens, userTurn,
  validateExample, type DatasetExample, type Rng, type Split,
} from './dataset-core.ts';

export const DEFAULT_SEED = 20261207;
export const DEFAULT_PER_CELL = 120;
/** A generated message this similar to a scorecard message is dropped, so the scorecard stays an unseen benchmark. */
export const SCORECARD_JACCARD_LIMIT = 0.7;

const fill = (template: string, slots: Slots) => template.replace(/\{(\w+)\}/g, (_, key: string) => {
  if (!(key in slots)) throw new Error(`MISSING_SLOT:${key}`);
  return slots[key]!;
});
const tidy = (text: string) => text.replace(/\s{2,}/g, ' ').replace(/\s+([,.?!।])/g, '$1').replace(/^[,\s]+/, '').trim();
const properNouns = new Set(['Outlook', 'Teams', 'VPN', 'Zoom', 'Google', 'Webex', 'Chrome', 'Edge', 'Firefox', 'Safari', 'Mac', 'MacBook',
  'Windows', 'Linux', 'Finance', 'HR', 'Ubuntu', 'Defender', 'Friday', 'Garments', 'Legal', 'Pharma', 'Logistics', 'Sales', 'Office', 'Wi-Fi', 'Ethernet']);
/** "Hi, " + "My laptop..." reads as "Hi, my laptop..."; names, acronyms and "I" keep their capitals. */
const lowerFirstWord = (text: string) => {
  const first = text.split(/[\s,]/)[0] ?? '';
  return /^[A-Z][a-z]+$/.test(first) && !properNouns.has(first) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
};
const capitalise = (text: string, language: SupportLanguage) => language === 'bn' ? text : text.charAt(0).toUpperCase() + text.slice(1);

function render(scenario: Scenario, language: SupportLanguage, r: Rng) {
  const slots: Slots = { ...(scenario.slots?.(r, language) ?? {}), when: r.pick(decor[language].when) };
  const msgIndex = r.index(scenario.msg[language].length);
  const core = capitalise(tidy(fill(scenario.msg[language][msgIndex]!, slots)), language);
  const prefix = r.pick(decor[language].prefix);
  const message = (prefix ? `${prefix}${lowerFirstWord(core)}` : core) + r.pick(decor[language].tail);
  const group = [scenario.id, language, `m${msgIndex}`, ...(scenario.groupSlots ?? []).map(key => slots[key])].join('|');
  const facts = (scenario.facts?.[language] ?? []).slice(0, language === 'bn' ? 1 : 2).map(text => tidy(fill(text, slots)));
  const hypotheses = language === 'bn' || !scenario.hyp ? [] : scenario.hyp[language].slice(0, 2)
    .map(text => ({ statement: tidy(fill(text, slots)), likelihood: scenario.hyp!.likelihood }));
  const question = scenario.question ? tidy(fill(r.pick(scenario.question[language]), slots)) : null;
  const evidence: KnowledgeEvidence[] = scenario.guide ? [{ alias: 'K1', articleId: `guide-${scenario.guide}`, slug: scenario.guide,
    version: '1', title: guides[scenario.guide].title, excerpt: guides[scenario.guide].excerpt, score: 2 }] : [];
  const target: SupportAdvisory = {
    category: scenario.target.category, severity: scenario.target.severity, disposition: scenario.target.disposition, language,
    answer: tidy(fill(r.pick(scenario.answer[language]), slots)), confirmedFacts: facts, hypotheses,
    clarifyingQuestion: question, readOnlyChecks: scenario.target.checks, citedEvidence: evidence.length ? ['K1'] : [],
    confidence: Math.round((0.6 + r.next() * 0.25) * 100) / 100,
  };
  return buildExample({
    domain: scenario.domain, language, scenario: scenario.id, group, message,
    history: scenario.history?.[language].flatMap(([employee, aiit]) => [{ role: 'user' as const, text: employee }, { role: 'assistant' as const, text: aiit }]),
    deviceScans: scenario.scan ? [scenario.scan(slots, r)] : undefined, evidence, target,
  });
}

export interface GeneratedDataset { split: Split; manifest: ReturnType<typeof manifestFor>; files: Record<string, string> }

export function generateDataset(options: { seed?: number; perCell?: number } = {}): GeneratedDataset {
  const seed = options.seed ?? DEFAULT_SEED;
  const perCell = options.perCell ?? DEFAULT_PER_CELL;
  const r = rng(seed);
  const scorecard = qualityCases.flatMap(item => [item.message, ...(item.history ?? []).map(turn => turn.text)]).map(tokens);
  const examples: DatasetExample[] = [];
  const seen = new Set<string>();
  const errors: string[] = [];
  let droppedForScorecard = 0;
  for (const domain of domains) {
    const pool = scenarios.filter(scenario => scenario.domain === domain);
    for (const language of languages) {
      let made = 0;
      for (let attempt = 0; made < perCell && attempt < perCell * 60; attempt++) {
        const example = render(pool[attempt % pool.length]!, language, r);
        const key = inputKey(example);
        if (seen.has(key)) continue;
        if (scorecard.some(card => jaccard(tokens(userTurn(example)), card) >= SCORECARD_JACCARD_LIMIT)) { droppedForScorecard++; continue; }
        const problems = validateExample(example);
        if (problems.length) {
          const label = `${example.meta.scenario}/${language}: ${problems.join(' ')}`;
          if (!errors.some(line => line.startsWith(label))) errors.push(`${label} :: ${userTurn(example)} => ${example.messages[3]!.content.slice(0, 220)}`);
          seen.add(key);
          continue;
        }
        seen.add(key);
        examples.push(example);
        made++;
      }
      if (made < perCell) errors.push(`${domain}/${language}: only ${made} unique valid examples (wanted ${perCell})`);
    }
  }
  if (errors.length) throw new Error(`DATASET_INVALID (${errors.length})\n${[...new Set(errors)].slice(0, 40).join('\n')}`);
  const split = stratifiedSplit(examples, seed);
  const files = { 'train.jsonl': toJsonl(split.train), 'val.jsonl': toJsonl(split.val), 'heldout_test.jsonl': toJsonl(split.test) };
  return { split, files, manifest: manifestFor(split, files, seed, perCell, droppedForScorecard) };
}

export function manifestFor(split: Split, files: Record<string, string>, seed: number, perCell: number, droppedForScorecard: number) {
  const scorecardMessages = qualityCases.flatMap(item => [item.message, ...(item.history ?? []).map(turn => turn.text)]);
  const all = [...split.train, ...split.val, ...split.test];
  return {
    name: 'aiit-brain', version: 1, seed, perCell, promptVersion: `${supportPromptVersion}-local`,
    localInstructionSha256: sha256(localInstruction),
    format: 'ChatML messages: system(localInstruction), user(DATA block), system(localReminder), assistant(compact JSON advisory)',
    totals: counts(all),
    splits: { train: counts(split.train), val: counts(split.val), heldout_test: counts(split.test) },
    ratios: { train: split.train.length / all.length, val: split.val.length / all.length, heldout_test: split.test.length / all.length },
    leakage: { ...leakage(split, scorecardMessages, SCORECARD_JACCARD_LIMIT), droppedForScorecardSimilarity: droppedForScorecard },
    sha256: Object.fromEntries(Object.entries(files).map(([name, text]) => [name, sha256(text)])),
  };
}

export function parseGeneratorArgs(argv: string[]) {
  const value = (flag: string) => { const at = argv.indexOf(flag); return at === -1 ? undefined : argv[at + 1]; };
  const seed = value('--seed') === undefined ? DEFAULT_SEED : Number(value('--seed'));
  const perCell = value('--per-cell') === undefined ? DEFAULT_PER_CELL : Number(value('--per-cell'));
  if (!Number.isInteger(seed) || !Number.isInteger(perCell) || perCell < 20 || perCell > 1000) throw new Error('INVALID_ARGS');
  return { seed, perCell, out: value('--out') ?? path.join('ml', 'aiit-brain', 'data') };
}

if (import.meta.main) {
  const args = parseGeneratorArgs(process.argv.slice(2));
  const started = Date.now();
  const { files, manifest } = generateDataset(args);
  mkdirSync(args.out, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(args.out, name), text);
  writeFileSync(path.join(args.out, 'dataset-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(`aiit-brain dataset: ${manifest.totals.total} examples (train ${manifest.splits.train.total}, val ${manifest.splits.val.total}, `
    + `held-out ${manifest.splits.heldout_test.total}) in ${Date.now() - started} ms -> ${args.out}`);
  console.log(`leakage: ${JSON.stringify(manifest.leakage)}`);
}
