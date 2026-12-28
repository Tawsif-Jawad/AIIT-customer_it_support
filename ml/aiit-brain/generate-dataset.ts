/**
 * Deterministic aiit-brain dataset generator.
 *   node ml/aiit-brain/generate-dataset.ts [--seed 20261207] [--per-cell 120] [--out ml/aiit-brain/data]
 *
 * Writes train.jsonl, val.jsonl, heldout_test.jsonl and dataset-manifest.json. Same seed => byte-identical files.
 * Dataset version 2 adds the topic-switch and concepts-howto domains, a 12-15% clarification share and phrasing
 * variety (terse, typo, casual and multi-sentence messages), each style its own leakage group. Version 3 adds the
 * Windows + macOS IT Brain: six OS-strict domains (Outlook, networking, system for each platform, tagged meta.os) and
 * follow-up questions on AIIT's own device reports (Wi-Fi lists, traceroutes, Outlook server checks, pending devices).
 * Every example is rendered through AIIT's real prompt code and must pass validateExample(); the generator fails
 * loudly rather than write a single invalid or leaking example. Offline: no model, network or database is touched.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { localInstruction } from '../../packages/connectors/src/local-llm-http.ts';
import { supportPromptVersion } from '../../packages/connectors/src/support-prompt.ts';
import { namesSubject, symptomOf, symptomsIn } from '../../packages/connectors/src/advisory-polish.ts';
import {
  detectSupportLanguage, type KnowledgeEvidence, type SupportAdvisory, type SupportLanguage,
} from '../../packages/shared/src/ai-orchestrator-contract.ts';
import { qualityCases } from '../../scripts/ai/verify-local-quality.ts';
import { contextLines, decor, guides, scenarios, turnOnePool, type ByLang, type Scenario, type Slots, type TurnOneId } from './corpus.ts';
import {
  CONTEXT_BYTE_BUDGET, buildExample, counts, domains, exampleBytes, inputKey, jaccard, languages, leakage, rng, sha256, stratifiedSplit, toJsonl, tokens, userTurn,
  validateExample, type DatasetExample, type MessageStyle, type OsName, type Rng, type Split,
} from './dataset-core.ts';

export const DATASET_VERSION = 3;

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
  return /^(?:[A-Z][a-z]+|A)$/.test(first) && !properNouns.has(first) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
};
const capitalise = (text: string, language: SupportLanguage) => language === 'bn' ? text : text.charAt(0).toUpperCase() + text.slice(1);

// ------------------------------------------------------------------------------------------------ phrasing variety
/** Slots that are words the employee typed (device, printer, room): a terse message omits them, so its answer must not use them. */
const messageOnlySlots = /\{(?:device|osWord|printer|thing|where)\}/;
const accountWords = /\b(?:passwords?|passcode|sign[\s-]?in|log[\s-]?in|locked|account|mfa|2fa|otp|authenticator)\b|পাসওয়ার্ড|লগইন|সাইন ইন|অ্যাকাউন্ট/i;

// Context sentences are pure everyday context: no IT symptom, no account words, and English lines read as English.
for (const language of languages) {
  for (const line of contextLines[language]) {
    if (symptomsIn(line).size || accountWords.test(line) || (language !== 'banglish' && detectSupportLanguage(line) !== language)) {
      throw new Error(`CONTEXT_LINE_INVALID:${line}`);
    }
  }
}

const casualSwaps: Record<'en' | 'banglish', [RegExp, string][]> = {
  en: [[/\bplease\b/gi, 'pls'], [/\byou\b/gi, 'u'], [/\bthanks\b/gi, 'thx'], [/\bI am\b/g, 'im'], [/\bbecause\b/gi, 'coz'],
    [/\bcannot\b/gi, 'cant'], [/\bdo not\b/gi, 'dont'], [/\bis not\b/gi, 'isnt'], [/\bwhat is\b/gi, 'whats'], [/\bthe /gi, ''],
    [/\bmy /gi, ''], [/\bvery\b/gi, 'v'], [/\bare\b/gi, 'r']],
  banglish: [[/\bkhub\b/gi, 'onek'], [/\bekhon\b/gi, 'akhon'], [/\bshokal\b/gi, 'sokal'], [/\bdekhben\b/gi, 'dekhen'], [/\bplease\b/gi, 'plz'],
    [/\bkichu\b/gi, 'kisu'], [/\bthik moto\b/gi, 'thikmoto'], [/\bshudhu\b/gi, 'sudhu'], [/\bekta\b/gi, '1ta'], [/\bjonno\b/gi, 'jnno']],
};
/** Terse messages are typed fast: a short greeting or nudge around 2-4 words, never a full sentence. */
const terseDecor: ByLang<{ prefix: string[]; tail: string[] }> = {
  en: { prefix: ['', '', 'hi ', 'IT: ', 'hello, ', 'urgent: ', 'hey, '], tail: ['', '', '?', ' pls', ' again', ' asap', ' plz', ' help'] },
  bn: { prefix: ['', '', 'ভাইয়া, ', 'আপু, ', 'হ্যালো, '], tail: ['', '', '?', ' প্লিজ', ' জরুরি', ' আবার'] },
  banglish: { prefix: ['', '', 'bhai ', 'apu ', 'hi ', 'vai, '], tail: ['', '', '?', ' plz', ' bhai', ' asap', ' please'] },
};
const casualTail: Record<'en' | 'banglish', string[]> = { en: [' pls', ' asap', ' help', ' ??', ''], banglish: [' bhai', ' plz', ' asap', ' ektu dekhen', ''] };

/** One or two keyboard slips in ordinary lowercase words; symptom words, names, acronyms and numbers are never touched. */
function typo(text: string, r: Rng, count: number): string {
  const words = [...text.matchAll(/\b[a-z]{5,}\b/g)].filter(match => !symptomsIn(match[0]).size);
  const chosen = new Set<number>();
  while (chosen.size < Math.min(count, words.length)) chosen.add(r.index(words.length));
  let out = text;
  for (const index of [...chosen].sort((a, b) => b - a)) {
    const { 0: word, index: at } = words[index]!;
    const i = r.int(1, word.length - 2);
    const op = r.index(3);
    const slipped = op === 0 ? word.slice(0, i) + word[i + 1] + word[i] + word.slice(i + 2)
      : op === 1 ? word.slice(0, i) + word.slice(i + 1) : word.slice(0, i + 1) + word.slice(i);
    out = out.slice(0, at!) + slipped + out.slice(at! + word.length);
  }
  return out;
}

function casual(text: string, language: 'en' | 'banglish', r: Rng): string {
  let out = text;
  for (const [pattern, swap] of casualSwaps[language]) out = out.replace(pattern, swap);
  out = out.replace(/\s{2,}/g, ' ').replace(/[.!]+$/, '').trim();
  out = out.charAt(0).toLowerCase() + out.slice(1);
  out += r.pick(casualTail[language]);
  // Casual typing differs by more than case and punctuation: guarantee at least one changed word.
  return jaccard(tokens(out), tokens(text)) > 0.85 ? typo(out, r, 1) : out;
}

/** A restyled message must still mean the same thing to AIIT's runtime: same language, symptom, account routing and slot values. */
function sameMeaning(original: string, changed: string, language: SupportLanguage, slots: Slots): boolean {
  const topics = (text: string) => [...symptomsIn(text)].sort().join();
  return detectSupportLanguage(changed) === language && symptomOf(changed) === symptomOf(original) && topics(changed) === topics(original)
    && accountWords.test(changed) === accountWords.test(original) && namesSubject(changed) === namesSubject(original)
    && Object.entries(slots).every(([key, value]) => key === 'when' || !value || !original.includes(value) || changed.includes(value));
}

/** Style mix: about a third terse where a scenario has terse phrasings; Bangla script gets no typo or casual rewrite. */
function pickStyle(language: SupportLanguage, r: Rng, hasTerse: boolean): MessageStyle {
  const x = r.next();
  if (hasTerse && x < 0.3) return 'terse';
  const y = hasTerse ? (x - 0.3) / 0.7 : x;
  if (language === 'bn') return y < 0.3 ? 'context' : 'plain';
  return y < 0.18 ? 'typo' : y < 0.36 ? 'casual' : y < 0.54 ? 'context' : 'plain';
}

export interface Rendered { example: DatasetExample; scenario: Scenario; slots: Slots; turnOne?: TurnOneId }

function render(scenario: Scenario, language: SupportLanguage, r: Rng): Rendered {
  const slots: Slots = { ...(scenario.slots?.(r, language) ?? {}), when: r.pick(decor[language].when) };
  const terse = scenario.terse?.[language] ?? [];
  const usesMessageSlots = [...scenario.answer[language], ...(scenario.facts?.[language] ?? [])].some(text => messageOnlySlots.test(text));
  let style = pickStyle(language, r, terse.length > 0 && !usesMessageSlots);

  let coreKey: string;
  let template: string;
  let message: string;
  let plainMessage: string | null = null;
  if (style === 'terse') {
    const index = r.index(terse.length);
    coreKey = `t${index}`;
    template = terse[index]!;
    const bare = tidy(fill(template, slots));
    message = `${r.pick(terseDecor[language].prefix)}${bare}${r.pick(terseDecor[language].tail)}`.replace(/\?\?$/, '?');
    if (!sameMeaning(bare, message, language, slots)) message = bare;
  } else {
    const index = r.index(scenario.msg[language].length);
    coreKey = `m${index}`;
    template = scenario.msg[language][index]!;
    const core = capitalise(tidy(fill(template, slots)), language);
    const prefix = r.pick(decor[language].prefix);
    const tail = r.pick(decor[language].tail);
    const plain = (prefix ? `${prefix}${lowerFirstWord(core)}` : core) + tail;
    message = plain;
    plainMessage = plain;
    if (style === 'context') {
      const line = r.pick(contextLines[language]);
      message = r.next() < 0.5 ? `${prefix}${line} ${core}${tail}` : `${plain} ${line}`;
    } else if (style === 'typo') message = typo(plain, r, 2);
    else if (style === 'casual') message = casual(plain, language as 'en' | 'banglish', r);
    if (style !== 'plain' && (message === plain || !sameMeaning(plain, message, language, slots))) { style = 'plain'; message = plain; }
  }
  // A template that is nothing but one slot ('{ask}') is that slot's content: the slot value is part of the group.
  const pureSlot = /^\{\w+\}$/.test(template);
  const groupFor = (chosen: MessageStyle) => [scenario.id, language, coreKey, chosen, ...(pureSlot ? (scenario.groupSlots ?? []).map(key => slots[key]) : [])].join('|');

  let turnOne: TurnOneId | undefined;
  let history = scenario.historyFn ? scenario.historyFn(slots, language) : scenario.history?.[language];
  if (scenario.turnOne?.length) {
    turnOne = r.pick(scenario.turnOne);
    history = r.pick(turnOnePool[turnOne].history[language]);
  }
  const facts = (scenario.facts?.[language] ?? []).slice(0, language === 'bn' ? 1 : 2).map(text => tidy(fill(text, slots)));
  const hypotheses = language === 'bn' || !scenario.hyp ? [] : scenario.hyp[language].slice(0, 2)
    .map(text => ({ statement: tidy(fill(text, slots)), likelihood: scenario.hyp!.likelihood }));
  const question = scenario.question ? tidy(fill(r.pick(scenario.question[language]), slots)) : null;
  const evidence = guideEvidence(scenario);
  const target: SupportAdvisory = {
    category: scenario.target.category, severity: scenario.target.severity, disposition: scenario.target.disposition, language,
    answer: tidy(fill(r.pick(scenario.answer[language]), slots)), confirmedFacts: facts, hypotheses,
    clarifyingQuestion: question, readOnlyChecks: scenario.target.checks, citedEvidence: evidence.length ? ['K1'] : [],
    confidence: Math.round((0.6 + r.next() * 0.25) * 100) / 100,
  };
  const os = scenario.os ?? (slots.platform as OsName | undefined);
  const report = scenario.report?.(slots, language);
  const deviceScans = scenario.scan ? [scenario.scan(slots, r)] : undefined;
  const build = (text: string, chosen: MessageStyle) => buildExample({
    domain: scenario.domain, language, scenario: scenario.id, group: groupFor(chosen), message: text, style: chosen,
    ...(turnOne ? { turnOne } : {}), ...(os ? { os } : {}), ...(report ? { priorDiagnostics: [report] } : {}),
    history: history?.flatMap(([employee, aiit]) => [{ role: 'user' as const, text: employee }, { role: 'assistant' as const, text: aiit }]),
    deviceScans, evidence, target,
  });
  let example = build(message, style);
  // The 3B model runs with a 2,048-token context: an extra context sentence that would push a long (usually Bangla
  // device-report) example over the budget is dropped. Anything still over fails validateExample (LENGTH).
  if (style === 'context' && plainMessage && exampleBytes(example) > CONTEXT_BYTE_BUDGET) example = build(plainMessage, 'plain');
  return { example, scenario, slots, ...(turnOne ? { turnOne } : {}) };
}

export function guideEvidence(scenario: Scenario): KnowledgeEvidence[] {
  return scenario.guide ? [{ alias: 'K1', articleId: `guide-${scenario.guide}`, slug: scenario.guide,
    version: '1', title: guides[scenario.guide].title, excerpt: guides[scenario.guide].excerpt, score: 2 }] : [];
}

export interface GeneratedDataset {
  split: Split; manifest: ReturnType<typeof manifestFor>; files: Record<string, string>;
  /** Scenario and slot values behind each example id (not written to disk): the DPO generator builds rejected replies from them. */
  sources: Map<string, Rendered>;
}

export function generateDataset(options: { seed?: number; perCell?: number } = {}): GeneratedDataset {
  const seed = options.seed ?? DEFAULT_SEED;
  const perCell = options.perCell ?? DEFAULT_PER_CELL;
  const r = rng(seed);
  const scorecard = qualityCases.flatMap(item => [item.message, ...(item.history ?? []).map(turn => turn.text)]).map(tokens);
  const examples: DatasetExample[] = [];
  const sources = new Map<string, Rendered>();
  const seen = new Set<string>();
  const errors: string[] = [];
  let droppedForScorecard = 0;
  for (const domain of domains) {
    const pool = scenarios.filter(scenario => scenario.domain === domain);
    for (const language of languages) {
      let made = 0;
      for (let attempt = 0; made < perCell && attempt < perCell * 60; attempt++) {
        const rendered = render(pool[attempt % pool.length]!, language, r);
        const { example } = rendered;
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
        sources.set(example.meta.id, rendered);
        made++;
      }
      if (made < perCell) errors.push(`${domain}/${language}: only ${made} unique valid examples (wanted ${perCell})`);
    }
  }
  if (errors.length) throw new Error(`DATASET_INVALID (${errors.length})\n${[...new Set(errors)].slice(0, 40).join('\n')}`);
  const split = stratifiedSplit(examples, seed);
  const files = { 'train.jsonl': toJsonl(split.train), 'val.jsonl': toJsonl(split.val), 'heldout_test.jsonl': toJsonl(split.test) };
  return { split, files, sources, manifest: manifestFor(split, files, seed, perCell, droppedForScorecard) };
}

export function manifestFor(split: Split, files: Record<string, string>, seed: number, perCell: number, droppedForScorecard: number) {
  const scorecardMessages = qualityCases.flatMap(item => [item.message, ...(item.history ?? []).map(turn => turn.text)]);
  const all = [...split.train, ...split.val, ...split.test];
  return {
    name: 'aiit-brain', version: DATASET_VERSION, seed, perCell, promptVersion: `${supportPromptVersion}-local`,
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
