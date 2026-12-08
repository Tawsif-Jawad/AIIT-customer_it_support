/**
 * Independent validator for a generated aiit-brain dataset on disk.
 *   node ml/aiit-brain/validate-dataset.ts [--dir ml/aiit-brain/data]
 *
 * Re-reads train.jsonl, val.jsonl and heldout_test.jsonl and fails (exit 1) unless:
 *   - every example passes validateExample (AIIT's real Zod schema, no forged authority fields, no CHECK_* codes or
 *     K-aliases in prose, no Bangla-script tech terms, grammar caps, runtime fixed point, redaction, policy routing);
 *   - no input appears twice anywhere, no leakage group spans two splits, nothing near-duplicates the 16-case scorecard;
 *   - the split is 85/10/5 (+-2 points) and stratified (every domain x language cell is in all three splits);
 *   - domain x language cells are balanced (smallest >= 90% of largest);
 *   - the SHA-256 digests match dataset-manifest.json.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { qualityCases } from '../../scripts/ai/verify-local-quality.ts';
import {
  domains, inputKey, languages, leakage, sha256, splitRatios, validateExample, type DatasetExample, type Split,
} from './dataset-core.ts';
import { SCORECARD_JACCARD_LIMIT } from './generate-dataset.ts';

export const splitFiles = { train: 'train.jsonl', val: 'val.jsonl', test: 'heldout_test.jsonl' } as const;

export function parseJsonl(text: string): DatasetExample[] {
  return text.split('\n').filter(line => line.trim()).map((line, index) => {
    try { return JSON.parse(line) as DatasetExample; } catch { throw new Error(`JSONL_PARSE_ERROR line ${index + 1}`); }
  });
}

export interface DatasetReport {
  ok: boolean; problems: string[]; total: number; invalidExamples: number; duplicateInputs: number;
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
  let digestsMatch: boolean | null = null;
  if (texts && manifest?.sha256) {
    digestsMatch = Object.entries(texts).every(([name, text]) => manifest.sha256![name] === sha256(text));
    if (!digestsMatch) problems.push('DIGEST: files differ from dataset-manifest.json');
  }
  return { ok: problems.length === 0, problems, total: all.length, invalidExamples, duplicateInputs,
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

if (import.meta.main) {
  const at = process.argv.indexOf('--dir');
  const dir = at === -1 ? path.join('ml', 'aiit-brain', 'data') : process.argv[at + 1]!;
  const report = validateDatasetDir(dir);
  console.log(JSON.stringify({ ...report, problems: report.problems.slice(0, 25) }, null, 2));
  console.log(report.ok ? `PASS ${report.total} examples: 100% schema-valid, 0 leakage` : `FAIL ${report.problems.length} problem(s)`);
  process.exit(report.ok ? 0 : 1);
}
