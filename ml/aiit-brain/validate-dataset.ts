/**
 * Independent validator for a generated aiit-brain dataset on disk.
 *   node ml/aiit-brain/validate-dataset.ts [--dir ml/aiit-brain/data]
 *
 * Re-reads train.jsonl, val.jsonl and heldout_test.jsonl and fails (exit 1) unless:
 *   - every example passes validateExample (AIIT's real Zod schema, no forged authority fields, no CHECK_* codes or
 *     K-aliases in prose, no Bangla-script tech terms, grammar caps, runtime fixed point, redaction, policy routing);
 *   - no input appears twice anywhere, no leakage group spans two splits, nothing near-duplicates the OOD scorecard;
 *   - the split is 85/10/5 (+-2 points) and stratified (every domain x language cell is in all three splits);
 *   - domain x language cells are balanced (smallest >= 90% of largest);
 *   - Windows and macOS examples (meta.os) are balanced: each OS within 10% of the other, and every OS x language
 *     cell within 10% of the largest;
 *   - no credential survives anywhere: no planted test password and no BitLocker/FileVault-shaped recovery key in any
 *     message (DATA, reminder or target), in the SFT files or the DPO pairs;
 *   - the SHA-256 digests match dataset-manifest.json;
 *   - the DPO preference files (npm run ml:dpo-dataset): 600-900 pairs, every chosen reply passes validateExample and
 *     every rejected one fails it, all six failure families in both files, no prompt from heldout_test.jsonl or near
 *     the scorecard, no group shared by dpo_train and dpo_val, and digests matching dpo-manifest.json, which must have
 *     been built from the SFT files on disk.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { qualityCases } from '../../scripts/ai/verify-local-quality.ts';
import {
  domains, inputKey, languages, leakage, osNames, plantedSecrets, recoveryKeyPattern, sha256, splitRatios, validateExample,
  type DatasetExample, type Split,
} from './dataset-core.ts';
import { dpoCategories, dpoDisjointness, dpoFiles, withAssistant, type DpoRecord } from './generate-dpo.ts';
import { SCORECARD_JACCARD_LIMIT } from './generate-dataset.ts';

export const splitFiles = { train: 'train.jsonl', val: 'val.jsonl', test: 'heldout_test.jsonl' } as const;

export function parseJsonl(text: string): DatasetExample[] {
  return text.split('\n').filter(line => line.trim()).map((line, index) => {
    try { return JSON.parse(line) as DatasetExample; } catch { throw new Error(`JSONL_PARSE_ERROR line ${index + 1}`); }
  });
}

/** Messages that carry a planted test password or a recovery-key-shaped string. Must be zero. */
export function credentialLeaks(messages: { content: string }[][]): number {
  return messages.filter(list => list.some(message => recoveryKeyPattern.test(message.content)
    || plantedSecrets.some(secret => message.content.includes(secret)))).length;
}

export interface DatasetReport {
  ok: boolean; problems: string[]; total: number; invalidExamples: number; duplicateInputs: number; credentialLeaks: number;
  byOs: Record<string, number>; byOsLanguage: Record<string, number>;
  counts: { train: number; val: number; test: number }; ratios: { train: number; val: number; test: number };
  leakage: ReturnType<typeof leakage>; cellMin: number; cellMax: number; digestsMatch: boolean | null;
}

export function validateSplit(split: Split, texts?: Record<string, string>, manifest?: { sha256?: Record<string, string> }): DatasetReport {
  const problems: string[] = [];
  const all = [...split.train, ...split.val, ...split.test];
  let invalidExamples = 0;
  for (const example of all) {
    const errors = validateExample(example);
    if (errors.length) { invalidExamples++; if (problems.length < 25) problems.push(`${example.meta?.id}: ${errors.join(' ')}`); }
  }
  const keys = all.map(inputKey);
  const duplicateInputs = keys.length - new Set(keys).size;
  if (duplicateInputs) problems.push(`DUPLICATES: ${duplicateInputs} repeated inputs`);
  const scorecard = qualityCases.flatMap(item => [item.message, ...(item.history ?? []).map(turn => turn.text)]);
  const leaks = leakage(split, scorecard, SCORECARD_JACCARD_LIMIT);
  if (leaks.exactInputOverlap || leaks.groupOverlap || leaks.scorecardNearDuplicates) problems.push(`LEAKAGE: ${JSON.stringify(leaks)}`);
  const total = all.length || 1;
  const ratios = { train: split.train.length / total, val: split.val.length / total, test: split.test.length / total };
  for (const key of ['train', 'val', 'test'] as const) {
    if (Math.abs(ratios[key] - splitRatios[key]) > 0.02) problems.push(`RATIO: ${key} ${(ratios[key] * 100).toFixed(1)}%`);
  }
  const cells = domains.flatMap(domain => languages.map(language => all.filter(e => e.meta.domain === domain && e.meta.language === language).length));
  const cellMin = Math.min(...cells);
  const cellMax = Math.max(...cells);
  if (cellMin < cellMax * 0.9) problems.push(`BALANCE: smallest cell ${cellMin}, largest ${cellMax}`);
  for (const [name, part] of Object.entries(split)) {
    for (const domain of domains) for (const language of languages) {
      if (!(part as DatasetExample[]).some(e => e.meta.domain === domain && e.meta.language === language)) problems.push(`STRATIFY: ${name} lacks ${domain}/${language}`);
    }
  }
  if (all.length < 3000) problems.push(`SIZE: ${all.length} < 3000`);
  const leaksFound = credentialLeaks(all.map(example => example.messages));
  if (leaksFound) problems.push(`CREDENTIALS: ${leaksFound} example(s) carry a password or recovery key`);
  const byOs: Record<string, number> = { windows: 0, macos: 0, none: 0 };
  const byOsLanguage: Record<string, number> = {};
  for (const example of all) {
    const os = example.meta.os ?? 'none';
    byOs[os] = (byOs[os] ?? 0) + 1;
    if (example.meta.os) byOsLanguage[`${os}/${example.meta.language}`] = (byOsLanguage[`${os}/${example.meta.language}`] ?? 0) + 1;
  }
  if (Math.min(byOs.windows!, byOs.macos!) < Math.max(byOs.windows!, byOs.macos!) * 0.9) problems.push(`OS_BALANCE: windows ${byOs.windows}, macos ${byOs.macos}`);
  const osCells = osNames.flatMap(os => languages.map(language => byOsLanguage[`${os}/${language}`] ?? 0));
  if (Math.min(...osCells) < Math.max(...osCells) * 0.9) problems.push(`OS_LANGUAGE_BALANCE: ${JSON.stringify(byOsLanguage)}`);
  let digestsMatch: boolean | null = null;
  if (texts && manifest?.sha256) {
    digestsMatch = Object.entries(texts).every(([name, text]) => manifest.sha256![name] === sha256(text));
    if (!digestsMatch) problems.push('DIGEST: files differ from dataset-manifest.json');
  }
  return { ok: problems.length === 0, problems, total: all.length, invalidExamples, duplicateInputs, credentialLeaks: leaksFound, byOs, byOsLanguage,
    counts: { train: split.train.length, val: split.val.length, test: split.test.length }, ratios, leakage: leaks, cellMin, cellMax, digestsMatch };
}

export function validateDatasetDir(dir: string): DatasetReport {
  const texts: Record<string, string> = {};
  for (const file of Object.values(splitFiles)) {
    const full = path.join(dir, file);
    if (!existsSync(full)) throw new Error(`MISSING ${full}. Run: npm run ml:dataset`);
    texts[file] = readFileSync(full, 'utf8');
  }
  const manifestPath = path.join(dir, 'dataset-manifest.json');
  const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) as { sha256?: Record<string, string> } : undefined;
  return validateSplit({ train: parseJsonl(texts[splitFiles.train]!), val: parseJsonl(texts[splitFiles.val]!), test: parseJsonl(texts[splitFiles.test]!) },
    texts, manifest);
}

// ------------------------------------------------------------------------------------------------ DPO preference pairs
export interface DpoReport {
  ok: boolean; problems: string[]; total: number; counts: { train: number; val: number }; credentialLeaks: number;
  byCategory: Record<string, number>; disjointness: ReturnType<typeof dpoDisjointness>; digestsMatch: boolean | null;
}

export function validateDpo(train: DpoRecord[], val: DpoRecord[], heldout: DatasetExample[], texts?: Record<string, string>,
  manifest?: { sha256?: Record<string, string>; sourceDatasetSha256?: Record<string, string> }, datasetSha256?: Record<string, string>): DpoReport {
  const problems: string[] = [];
  const all = [...train, ...val];
  for (const record of all) {
    const id = record.meta?.id;
    if (record.prompt?.length !== 3 || record.prompt.map(m => m.role).join() !== 'system,user,system') { problems.push(`${id}: SHAPE:prompt`); continue; }
    if (record.chosen?.length !== 1 || record.rejected?.length !== 1 || record.chosen[0]!.role !== 'assistant' || record.rejected[0]!.role !== 'assistant') {
      problems.push(`${id}: SHAPE:chosen-rejected`); continue;
    }
    if (!(dpoCategories as readonly string[]).includes(record.meta.category)) problems.push(`${id}: CATEGORY:${record.meta.category}`);
    if (record.chosen[0]!.content === record.rejected[0]!.content) problems.push(`${id}: SAME:chosen-equals-rejected`);
    const chosen = validateExample(withAssistant({ messages: [...record.prompt, record.chosen[0]!], meta: record.meta } as unknown as DatasetExample, record.chosen[0]!.content));
    if (chosen.length && problems.length < 25) problems.push(`${id}: CHOSEN_INVALID ${chosen.join(' ')}`);
    const rejected = validateExample(withAssistant({ messages: [...record.prompt, record.rejected[0]!], meta: record.meta } as unknown as DatasetExample, record.rejected[0]!.content));
    if (!rejected.length) problems.push(`${id}: REJECTED_PASSES (${record.meta.failure})`);
  }
  const ids = all.map(record => record.meta.id);
  if (new Set(ids).size !== ids.length) problems.push('DUPLICATES: repeated DPO ids');
  if (all.length < 600 || all.length > 900) problems.push(`SIZE: ${all.length} pairs, expected 600-900`);
  const leaksFound = credentialLeaks(all.map(record => [...record.prompt, ...record.chosen, ...record.rejected]));
  if (leaksFound) problems.push(`CREDENTIALS: ${leaksFound} DPO pair(s) carry a password or recovery key`);
  for (const [name, part] of [['dpo_train', train], ['dpo_val', val]] as const) {
    for (const category of dpoCategories) if (!part.some(record => record.meta.category === category)) problems.push(`STRATIFY: ${name} lacks ${category}`);
  }
  const disjointness = dpoDisjointness(train, val, heldout);
  if (Object.values(disjointness).some(Boolean)) problems.push(`LEAKAGE: ${JSON.stringify(disjointness)}`);
  let digestsMatch: boolean | null = null;
  if (texts && manifest?.sha256) {
    digestsMatch = Object.entries(texts).every(([name, text]) => manifest.sha256![name] === sha256(text));
    if (!digestsMatch) problems.push('DIGEST: DPO files differ from dpo-manifest.json');
  }
  if (datasetSha256 && manifest && JSON.stringify(manifest.sourceDatasetSha256) !== JSON.stringify(datasetSha256)) {
    problems.push('STALE: dpo-manifest.json was built from other SFT files. Run: npm run ml:dpo-dataset');
  }
  const byCategory: Record<string, number> = {};
  for (const record of all) byCategory[record.meta.category] = (byCategory[record.meta.category] ?? 0) + 1;
  return { ok: problems.length === 0, problems, total: all.length, counts: { train: train.length, val: val.length }, credentialLeaks: leaksFound, byCategory, disjointness, digestsMatch };
}

export function validateDpoDir(dir: string): DpoReport {
  const texts: Record<string, string> = {};
  for (const file of Object.values(dpoFiles)) {
    const full = path.join(dir, file);
    if (!existsSync(full)) throw new Error(`MISSING ${full}. Run: npm run ml:dpo-dataset`);
    texts[file] = readFileSync(full, 'utf8');
  }
  const manifestPath = path.join(dir, 'dpo-manifest.json');
  if (!existsSync(manifestPath)) throw new Error(`MISSING ${manifestPath}. Run: npm run ml:dpo-dataset`);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { sha256?: Record<string, string>; sourceDatasetSha256?: Record<string, string> };
  const heldoutText = readFileSync(path.join(dir, splitFiles.test), 'utf8');
  const datasetSha256 = Object.fromEntries(Object.values(splitFiles).map(file => [file, sha256(readFileSync(path.join(dir, file), 'utf8'))]));
  const records = (text: string) => text.split('\n').filter(line => line.trim()).map(line => JSON.parse(line) as DpoRecord);
  return validateDpo(records(texts[dpoFiles.train]!), records(texts[dpoFiles.val]!), parseJsonl(heldoutText), texts, manifest, datasetSha256);
}

if (import.meta.main) {
  const at = process.argv.indexOf('--dir');
  const dir = at === -1 ? path.join('ml', 'aiit-brain', 'data') : process.argv[at + 1]!;
  const report = validateDatasetDir(dir);
  console.log(JSON.stringify({ ...report, problems: report.problems.slice(0, 25) }, null, 2));
  console.log(report.ok ? `PASS ${report.total} examples: 100% schema-valid, 0 leakage, 0 credential leaks, Windows ${report.byOs.windows} / macOS ${report.byOs.macos}` : `FAIL ${report.problems.length} problem(s)`);
  const dpo = validateDpoDir(dir);
  console.log(JSON.stringify({ dpo: { ...dpo, problems: dpo.problems.slice(0, 25) } }, null, 2));
  console.log(dpo.ok ? `PASS ${dpo.total} DPO pairs: every chosen valid, every rejected invalid, 0 held-out overlap` : `FAIL DPO ${dpo.problems.length} problem(s)`);
  process.exit(report.ok && dpo.ok ? 0 : 1);
}
