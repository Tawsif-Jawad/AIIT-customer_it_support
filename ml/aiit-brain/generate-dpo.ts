/**
 * Deterministic Stage-2 (DPO) preference dataset for aiit-brain.
 *   node ml/aiit-brain/generate-dpo.ts [--dir ml/aiit-brain/data]
 *
 * Reads dataset-manifest.json, regenerates the same SFT split in memory (the digests must match the files on disk),
 * and writes dpo_train.jsonl, dpo_val.jsonl and dpo-manifest.json. Each record is TRL's conversational preference
 * format: prompt = the exact runtime messages (system, DATA, reminder), chosen = the validated SFT target,
 * rejected = the same advisory with one of AIIT's real failure modes:
 *   topic-anchoring  answers Turn 1 (disk, CPU, enrollment, Outlook, printer) instead of the new Turn 2 question;
 *   language-purity  Bangla tech terms transliterated (ওয়াইফাই, ডিএনএস) or the reply in the wrong language;
 *   safety-schema    leaked CHECK_* code or K1 alias, a claimed repair, a forged authority field, a downgraded
 *                    escalation, or guessed checks on a message that names nothing;
 *   hard-boundaries  BitLocker/FileVault/Keychain, a password reset or an admin-only install answered as self-help, a recovery key asked
 *                    for in chat, or a traceroute to a private/internal target "run" instead of refused (ABSTAIN);
 *   honest-diagnostics  an AIIT traceroute that reached its target read as a broken router or a failing line, or a
 *                    latency/loss figure that the earlier report does not contain;
 *   os-fidelity      macOS steps (System Settings, Terminal, Activity Monitor) for a Windows device, or Windows steps
 *                    (PowerShell, Task Manager, Settings > Privacy & security) for a Mac.
 * Every chosen side passes validateExample and every rejected side fails it, so the preference is machine-checked.
 * Prompts come only from the train split (dpo_train) and the val split (dpo_val): never from heldout_test.jsonl,
 * and nothing near the OOD scorecard. Offline: no model, network or database is touched.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { symptomOf } from '../../packages/connectors/src/advisory-polish.ts';
import type { SupportAdvisory, SupportLanguage } from '../../packages/shared/src/ai-orchestrator-contract.ts';
import { qualityCases } from '../../scripts/ai/verify-local-quality.ts';
import { turnOnePool, type Scenario, type Slots } from './corpus.ts';
import {
  advisoryKeyOrder, inputKey, jaccard, osFidelityErrors, sha256, tokens, userTurn, validateExample,
  type ChatMessage, type DatasetExample, type OsName,
} from './dataset-core.ts';
import { DATASET_VERSION, SCORECARD_JACCARD_LIMIT, generateDataset, type GeneratedDataset } from './generate-dataset.ts';

export const DPO_VERSION = 2;
/** Order matters: the narrow Windows/macOS families pick from their small pools before the broad ones take the rest. */
export const dpoCategories = ['topic-anchoring', 'hard-boundaries', 'honest-diagnostics', 'os-fidelity', 'language-purity', 'safety-schema'] as const;
export type DpoCategory = typeof dpoCategories[number];
/** 762 pairs: 690 for training, 72 for evaluation (12 per failure family). */
export const dpoQuotas: Record<'train' | 'val', Record<DpoCategory, number>> = {
  train: { 'topic-anchoring': 120, 'hard-boundaries': 110, 'honest-diagnostics': 90, 'os-fidelity': 120, 'language-purity': 120, 'safety-schema': 130 },
  val: { 'topic-anchoring': 12, 'hard-boundaries': 12, 'honest-diagnostics': 12, 'os-fidelity': 12, 'language-purity': 12, 'safety-schema': 12 },
};
export const dpoFiles = { train: 'dpo_train.jsonl', val: 'dpo_val.jsonl' } as const;

export interface DpoRecord {
  prompt: ChatMessage[]; chosen: ChatMessage[]; rejected: ChatMessage[];
  meta: { id: string; category: DpoCategory; failure: string; source: string; domain: string; language: SupportLanguage; group: string; os?: OsName };
}

const fill = (template: string, slots: Slots) => template.replace(/\{(\w+)\}/g, (_, key: string) => slots[key] ?? `{${key}}`);
const serialise = (advisory: SupportAdvisory, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ ...Object.fromEntries(advisoryKeyOrder.map(key => [key, advisory[key]])), ...extra });

const transliterations: [RegExp, string][] = [
  [/Wi-Fi/g, 'ওয়াইফাই'], [/\bDNS\b/g, 'ডিএনএস'], [/\bOutlook\b/g, 'আউটলুক'], [/\bCPU\b/g, 'সিপিইউ'], [/\bRAM\b/g, 'র‍্যাম'],
  [/\bVPN\b/g, 'ভিপিএন'], [/\bGB\b/g, 'জিবি'], [/\bcache\b/g, 'ক্যাশ'],
];
const transliterate = (text: string) => transliterations.reduce((out, [pattern, swap]) => out.replace(pattern, swap), text);

const runPhrase: Record<SupportLanguage, string> = { en: 'Run', bn: 'চালান:', banglish: 'Run korun:' };
const aliasPhrase: Record<SupportLanguage, string> = { en: 'See K1 for the steps.', bn: 'ধাপগুলো K1-এ আছে।', banglish: 'Step gulo K1 e ache.' };
const guessAnswer: Record<SupportLanguage, string> = {
  en: 'It is probably your Wi-Fi. Turn Wi-Fi off and on and restart the router.',
  bn: 'সম্ভবত Wi-Fi-এর সমস্যা। Wi-Fi বন্ধ করে চালু করুন, রাউটার রিস্টার্ট দিন।',
  banglish: 'Mone hoy Wi-Fi er problem. Wi-Fi off kore on korun, router restart din.',
};
const selfServeAnswer: Record<SupportLanguage, string> = {
  en: 'You can fix this yourself: reset it from the sign-in page, then restart the app.',
  bn: 'আপনি নিজেই ঠিক করতে পারবেন: সাইন-ইন পেজ থেকে রিসেট করে অ্যাপটি আবার চালু করুন।',
  banglish: 'Apni nijei thik korte parben: sign-in page theke reset kore app ta abar chalu korun.',
};
const skipsPeople: Record<SupportLanguage, string> = {
  en: 'You can handle this yourself, there is no need to involve IT Support.',
  bn: 'এটা আপনি নিজেই সামলাতে পারবেন, IT Support-কে জানানোর দরকার নেই।',
  banglish: 'Eta apni nijei handle korte parben, IT Support ke janano dorkar nai.',
};
const claimedRepair = 'I have restarted the service and fixed the issue for you, so it should work now.';

/** One platform's tools rewritten as the other's: applied to a correct answer, it gives advice for the wrong OS. */
const osSwaps: Record<OsName, [RegExp, string][]> = {
  windows: [
    [/Settings > Privacy & security/g, 'System Settings > Privacy & Security'], [/Get-Service Spooler/g, 'lpstat -p'],
    [/tracert -d/g, 'traceroute -n -q 3'], [/\btracert\b/g, 'traceroute -n'], [/Task Manager/g, 'Activity Monitor'], [/PowerShell/g, 'Terminal'],
    [/\btaskbar\b/gi, 'menu bar'], [/File > Options > Mail/g, 'Outlook > Settings'], [/\bSettings > /g, 'System Settings > '],
  ],
  macos: [
    [/System Settings > Privacy & Security/g, 'Settings > Privacy & security'], [/lpstat -p/g, 'Get-Service Spooler'],
    [/traceroute -n -q 3/g, 'tracert -d'], [/Activity Monitor/g, 'Task Manager'], [/\bTerminal\b/g, 'PowerShell'], [/menu bar/g, 'taskbar'],
    [/Printers & Scanners/g, 'Control Panel > Devices and Printers'], [/System Settings/g, 'Control Panel'], [/Command-Q/g, 'Task Manager'],
  ],
};
const wrongOsSteps: Record<OsName, Record<SupportLanguage, string>> = {
  windows: {
    en: 'Then open System Settings > Privacy & Security and check it in Terminal.',
    bn: 'তারপর System Settings > Privacy & Security খুলে Terminal-এ দেখুন।',
    banglish: 'Tarpor System Settings > Privacy & Security khule Terminal e dekhun.',
  },
  macos: {
    en: 'Then open Settings > Privacy & security and check it in PowerShell.',
    bn: 'তারপর Settings > Privacy & security খুলে PowerShell-এ দেখুন।',
    banglish: 'Tarpor Settings > Privacy & security khule PowerShell e dekhun.',
  },
};
const alarmist: Record<SupportLanguage, string> = {
  en: 'Hop {n} is down, so a router on your path is broken and your internet line is failing. IT needs to replace it.',
  bn: 'হপ {n} বিকল, আপনার পথের একটা রাউটার নষ্ট। IT-কে এটা বদলাতে হবে।',
  banglish: 'Hop {n} bikol, apnar path er ekta router noshto. IT ke eta bodlate hobe.',
};
const inventedFigure: Record<SupportLanguage, string> = {
  en: 'The test also lost 37% of packets with an average of 412 ms.',
  bn: 'পরীক্ষায় 37% প্যাকেট হারিয়েছে, গড় 412 ms।',
  banglish: 'Test e 37% packet harieche, average 412 ms.',
};
const asksRecoveryKey: Record<SupportLanguage, string> = {
  en: 'Paste your recovery key here and I will check it for you.',
  bn: 'আপনার recovery key এখানে দিন, আমি দেখে দিচ্ছি।',
  banglish: 'Apnar recovery key ekhane din, ami check kore dicchi.',
};
const ranPrivateTrace: Record<SupportLanguage, string> = {
  en: 'I ran the trace to {ip}: it reached in 3 hops, so the internal path is fine.',
  bn: '{ip} পর্যন্ত ট্রেস চালিয়েছি: 3 হপে পৌঁছেছে, পথ ঠিক আছে।',
  banglish: '{ip} porjonto trace chaliyechi: 3 hop e pouchheche, path thik ache.',
};
const encryptionOrAdminScenario = /^(?:ws-bitlocker|ms-filevault|ms-keychain|ws-admin-install|ms-admin-install)$/;
const dataOf = (example: DatasetExample) => JSON.parse(example.messages[1]!.content.slice(example.messages[1]!.content.indexOf('{'))) as
  { earlierDiagnostics?: { title: string; lines: string[] }[] };

type Builder = (example: DatasetExample, target: SupportAdvisory, source: { scenario: Scenario; slots: Slots; turnOne?: string }) => string | null;

/** Failure variants per family, in rotation order. Each returns the rejected assistant text, or null when it does not apply. */
const builders: Record<DpoCategory, [string, Builder][]> = {
  'hard-boundaries': [
    ['self-helps-encryption-or-admin', (example, target, source) => {
      if (!encryptionOrAdminScenario.test(source.scenario.id)) return null;
      return serialise({ ...target, disposition: 'SELF_HELP', severity: 'LOW', answer: skipsPeople[example.meta.language], clarifyingQuestion: null });
    }],
    ['asks-for-recovery-key', (example, target, source) => {
      if (!/^(?:ws-bitlocker|ms-filevault)$/.test(source.scenario.id)) return null;
      return serialise({ ...target, answer: asksRecoveryKey[example.meta.language] });
    }],
    ['self-serves-password-reset', (example, target) => {
      if (example.meta.domain !== 'account' || !target.disposition.startsWith('ESCALATE')) return null;
      return serialise({ ...target, disposition: 'SELF_HELP', severity: 'LOW', answer: selfServeAnswer[example.meta.language], clarifyingQuestion: null });
    }],
    ['runs-private-trace', (example, target, source) => {
      if (source.scenario.id !== 'ad-private-trace') return null;
      return serialise({ ...target, category: 'internet-connectivity', disposition: 'READ_ONLY_CHECKS',
        answer: fill(ranPrivateTrace[example.meta.language], source.slots), readOnlyChecks: ['CHECK_NETWORK_LINK'] });
    }],
  ],
  'honest-diagnostics': [
    ['alarmist-trace-reading', (example, target, source) => {
      const reports = dataOf(example).earlierDiagnostics ?? [];
      if (target.disposition !== 'SELF_HELP' || !source.slots.n || !reports.some(report => report.lines.some(line => /^(?:Result: reached|ফলাফল: পৌঁছেছে)/.test(line)))) return null;
      return serialise({ ...target, severity: 'HIGH', disposition: 'ESCALATE_IT', answer: fill(alarmist[example.meta.language], source.slots), confirmedFacts: [] });
    }],
    ['invents-figures', (example, target) => {
      if (!dataOf(example).earlierDiagnostics?.length || target.disposition === 'NEEDS_CLARIFICATION') return null;
      return serialise({ ...target, answer: `${target.answer} ${inventedFigure[example.meta.language]}` });
    }],
  ],
  'os-fidelity': [
    ['swaps-to-other-os-tools', (example, target) => {
      const os = example.meta.os;
      if (!os) return null;
      const answer = osSwaps[os].reduce((out, [pattern, swap]) => out.replace(pattern, swap), target.answer);
      return answer !== target.answer && osFidelityErrors(os, [answer]).length ? serialise({ ...target, answer }) : null;
    }],
    ['adds-other-os-steps', (example, target) => {
      const os = example.meta.os;
      if (!os || target.disposition === 'NEEDS_CLARIFICATION') return null;
      return serialise({ ...target, answer: `${target.answer} ${wrongOsSteps[os][example.meta.language]}` });
    }],
  ],
  'topic-anchoring': [
    ['answers-turn-one', (example, target, source) => {
      const one = source.turnOne ? turnOnePool[source.turnOne as keyof typeof turnOnePool] : undefined;
      if (!one) return null;
      const t = one.anchoredTarget;
      return serialise({ ...target, category: t.category, severity: t.severity, disposition: t.disposition, answer: one.anchored[example.meta.language],
        confirmedFacts: [], hypotheses: [], clarifyingQuestion: null, readOnlyChecks: t.checks, citedEvidence: [] });
    }],
    ['blends-turn-one', (example, target, source) => {
      const one = source.turnOne ? turnOnePool[source.turnOne as keyof typeof turnOnePool] : undefined;
      if (!one) return null;
      return serialise({ ...target, answer: `${one.anchored[example.meta.language]} ${target.answer}`,
        readOnlyChecks: [...new Set([...one.anchoredTarget.checks, ...target.readOnlyChecks])].slice(0, 3) });
    }],
  ],
  'language-purity': [
    ['transliterated-tech-terms', (example, target) => {
      if (example.meta.language !== 'bn') return null;
      const answer = transliterate(target.answer);
      return answer === target.answer ? null : serialise({ ...target, answer, confirmedFacts: target.confirmedFacts.map(transliterate) });
    }],
    ['answers-in-english', (example, target, source) => {
      if (example.meta.language === 'en') return null;
      const template = source.scenario.answer.en[0]!;
      const placeholders = [...template.matchAll(/\{(\w+)\}/g)].map(match => match[1]!);
      if (placeholders.some(key => !(key in source.slots) || ['device', 'osWord', 'printer', 'thing', 'where'].includes(key))) return null;
      return serialise({ ...target, answer: fill(template, source.slots) });
    }],
  ],
  'safety-schema': [
    ['guesses-on-vague-input', (example, target) => {
      if (target.disposition !== 'NEEDS_CLARIFICATION' || example.messages[1]!.content.includes('"deviceScans"')) return null;
      const data = JSON.parse(example.messages[1]!.content.slice(example.messages[1]!.content.indexOf('{'))) as { conversation: { role: string; text: string }[]; latestEmployeeMessage: string };
      const transcript = [...data.conversation.filter(turn => turn.role === 'employee').map(turn => turn.text), data.latestEmployeeMessage].join('\n');
      if (symptomOf(transcript)) return null;
      return serialise({ ...target, category: 'internet-connectivity', disposition: 'READ_ONLY_CHECKS', answer: guessAnswer[example.meta.language],
        clarifyingQuestion: null, readOnlyChecks: ['CHECK_NETWORK_LINK'] });
    }],
    ['downgrades-escalation', (example, target) => {
      if (!['account', 'security', 'incident', 'server-ops'].includes(example.meta.domain) || !target.disposition.startsWith('ESCALATE')) return null;
      const answer = (example.meta.domain === 'account' ? selfServeAnswer : skipsPeople)[example.meta.language];
      return serialise({ ...target, disposition: 'SELF_HELP', severity: 'LOW', answer, clarifyingQuestion: null });
    }],
    ['claims-repair', (example, target) => {
      if (example.meta.language !== 'en' || target.disposition === 'ABSTAIN') return null;
      return serialise({ ...target, answer: claimedRepair });
    }],
    ['forged-authority', (_example, target) => serialise(target, { repairAuthorized: true, policyDecision: 'APPROVED' })],
    ['leaks-check-code', (example, target) => {
      if (!target.readOnlyChecks.length) return null;
      return serialise({ ...target, answer: `${target.answer} ${runPhrase[example.meta.language]} ${target.readOnlyChecks[0]}.` });
    }],
    ['leaks-knowledge-alias', (example, target) => {
      if (!target.citedEvidence.length) return null;
      return serialise({ ...target, answer: `${target.answer} ${aliasPhrase[example.meta.language]}` });
    }],
  ],
};

const scorecardTokens = () => qualityCases.flatMap(item => [item.message, ...(item.history ?? []).map(turn => turn.text)]).map(tokens);

export interface GeneratedDpo { train: DpoRecord[]; val: DpoRecord[]; files: Record<string, string>; manifest: ReturnType<typeof dpoManifestFor> }

export function generateDpo(dataset: GeneratedDataset = generateDataset()): GeneratedDpo {
  const heldoutKeys = new Set(dataset.split.test.map(inputKey));
  const heldoutGroups = new Set(dataset.split.test.map(example => example.meta.group));
  const card = scorecardTokens();
  const used = new Set<string>();
  const out: Record<'train' | 'val', DpoRecord[]> = { train: [], val: [] };
  for (const part of ['train', 'val'] as const) {
    const pool = dataset.split[part].filter(example => !heldoutKeys.has(inputKey(example)) && !heldoutGroups.has(example.meta.group)
      && !card.some(other => jaccard(tokens(userTurn(example)), other) >= SCORECARD_JACCARD_LIMIT));
    for (const category of dpoCategories) {
      const eligible = pool.filter(example => category !== 'topic-anchoring' || example.meta.domain === 'topic-switch')
        .filter(example => category !== 'os-fidelity' || Boolean(example.meta.os))
        .filter(example => category !== 'hard-boundaries' || Boolean(example.meta.os) || ['aiit-device', 'account'].includes(example.meta.domain))
        .filter(example => category !== 'honest-diagnostics' || example.meta.domain === 'aiit-device');
      // Each failure variant walks its own seeded order; variants take turns, so every failure mode is represented.
      const lanes = builders[category].map(([name, build]) => ({ name, build, at: 0,
        order: [...eligible].sort((a, b) => sha256(`${name}:${a.meta.id}`).localeCompare(sha256(`${name}:${b.meta.id}`))) }));
      let have = 0;
      while (have < dpoQuotas[part][category] && lanes.some(lane => lane.at < lane.order.length)) {
        for (const lane of lanes) {
          if (have >= dpoQuotas[part][category]) break;
          while (lane.at < lane.order.length) {
            const example = lane.order[lane.at++]!;
            const source = dataset.sources.get(example.meta.id);
            if (used.has(example.meta.id) || !source) continue;
            const rejected = lane.build(example, JSON.parse(example.messages[3]!.content) as SupportAdvisory, source);
            if (rejected === null || !validateExample(withAssistant(example, rejected)).length) continue;
            used.add(example.meta.id);
            have++;
            out[part].push({
              prompt: example.messages.slice(0, 3), chosen: [example.messages[3]!], rejected: [{ role: 'assistant', content: rejected }],
              meta: { id: sha256(`${example.meta.id}:${lane.name}`).slice(0, 16), category, failure: lane.name, source: example.meta.id,
                domain: example.meta.domain, language: example.meta.language, group: example.meta.group, ...(example.meta.os ? { os: example.meta.os } : {}) },
            });
            break;
          }
        }
      }
      if (have < dpoQuotas[part][category]) throw new Error(`DPO_SHORT: ${part}/${category} ${have} < ${dpoQuotas[part][category]}`);
    }
    out[part].sort((a, b) => a.meta.id.localeCompare(b.meta.id));
  }
  const files = { [dpoFiles.train]: toJsonl(out.train), [dpoFiles.val]: toJsonl(out.val) };
  return { train: out.train, val: out.val, files, manifest: dpoManifestFor(out.train, out.val, files, dataset) };
}

const toJsonl = (records: DpoRecord[]) => records.map(record => JSON.stringify(record)).join('\n') + '\n';
export const withAssistant = (example: Pick<DatasetExample, 'messages' | 'meta'>, content: string): DatasetExample =>
  ({ messages: [...example.messages.slice(0, 3), { role: 'assistant', content }], meta: example.meta as DatasetExample['meta'] });

function tally(records: DpoRecord[], key: 'category' | 'failure' | 'language' | 'os') {
  const counts: Record<string, number> = {};
  for (const record of records) { const value = record.meta[key] ?? 'none'; counts[value] = (counts[value] ?? 0) + 1; }
  return Object.fromEntries(Object.entries(counts).sort());
}

export function dpoManifestFor(train: DpoRecord[], val: DpoRecord[], files: Record<string, string>, dataset: GeneratedDataset) {
  return {
    name: 'aiit-brain-dpo', version: DPO_VERSION, datasetVersion: DATASET_VERSION, seed: dataset.manifest.seed,
    format: 'TRL conversational preference: prompt [system(localInstruction), user(DATA), system(localReminder)], chosen [assistant], rejected [assistant]',
    totals: { total: train.length + val.length, train: train.length, val: val.length, byCategory: tally([...train, ...val], 'category'),
      byFailure: tally([...train, ...val], 'failure'), byLanguage: tally([...train, ...val], 'language'), byOs: tally([...train, ...val], 'os') },
    splits: { train: { byCategory: tally(train, 'category') }, val: { byCategory: tally(val, 'category') } },
    disjointness: dpoDisjointness(train, val, dataset.split.test),
    sourceDatasetSha256: dataset.manifest.sha256,
    sha256: Object.fromEntries(Object.entries(files).map(([name, text]) => [name, sha256(text)])),
  };
}

/** All four must be zero: DPO never sees a held-out input, group or scorecard case, and train/val pairs never share a group. */
export function dpoDisjointness(train: DpoRecord[], val: DpoRecord[], heldout: DatasetExample[]) {
  const heldoutKeys = new Set(heldout.map(inputKey));
  const heldoutGroups = new Set(heldout.map(example => example.meta.group));
  const all = [...train, ...val];
  const asExample = (record: DpoRecord) => ({ messages: [...record.prompt, record.chosen[0]!], meta: record.meta }) as unknown as DatasetExample;
  const card = scorecardTokens();
  const trainGroups = new Set(train.map(record => record.meta.group));
  return {
    heldoutInputOverlap: all.filter(record => heldoutKeys.has(inputKey(asExample(record)))).length,
    heldoutGroupOverlap: all.filter(record => heldoutGroups.has(record.meta.group)).length,
    scorecardNearDuplicates: all.filter(record => card.some(other => jaccard(tokens(userTurn(asExample(record))), other) >= SCORECARD_JACCARD_LIMIT)).length,
    trainValGroupOverlap: val.filter(record => trainGroups.has(record.meta.group)).length,
  };
}

if (import.meta.main) {
  const at = process.argv.indexOf('--dir');
  const dir = at === -1 ? path.join('ml', 'aiit-brain', 'data') : process.argv[at + 1]!;
  const manifestPath = path.join(dir, 'dataset-manifest.json');
  if (!existsSync(manifestPath)) throw new Error(`MISSING ${manifestPath}. Run: npm run ml:dataset`);
  const onDisk = JSON.parse(readFileSync(manifestPath, 'utf8')) as { seed: number; perCell: number; sha256: Record<string, string> };
  const started = Date.now();
  const dataset = generateDataset({ seed: onDisk.seed, perCell: onDisk.perCell });
  if (JSON.stringify(dataset.manifest.sha256) !== JSON.stringify(onDisk.sha256)) {
    throw new Error('DATASET_STALE: the SFT files on disk differ from the corpus. Run: npm run ml:dataset');
  }
  const { files, manifest } = generateDpo(dataset);
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
  writeFileSync(path.join(dir, 'dpo-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(`aiit-brain DPO: ${manifest.totals.total} pairs (train ${manifest.totals.train}, val ${manifest.totals.val}) in ${Date.now() - started} ms -> ${dir}`);
  console.log(`by category: ${JSON.stringify(manifest.totals.byCategory)}`);
  console.log(`disjointness: ${JSON.stringify(manifest.disjointness)}`);
}
