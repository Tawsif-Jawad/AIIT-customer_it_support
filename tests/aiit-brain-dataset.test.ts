import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { generateDataset, parseGeneratorArgs } from '../ml/aiit-brain/generate-dataset.ts';
import {
  domains, escalationOnlyDomains, grammarErrors, languages, stratifiedSplit, validateExample, type DatasetExample,
} from '../ml/aiit-brain/dataset-core.ts';
import { validateSplit } from '../ml/aiit-brain/validate-dataset.ts';
import { localOutputFormat } from '../packages/connectors/src/local-llm-http.ts';
import { buildPlan } from '../scripts/ai/build-local-model.ts';
import { heldoutItems, parseEvalArgs, scoreReply, summarise, verdict, type ModelMetrics } from '../scripts/ai/eval-brain-heldout.ts';

// One deterministic generation shared by every test (about a second, fully offline).
const dataset = generateDataset();
const all = [...dataset.split.train, ...dataset.split.val, ...dataset.split.test];
const clone = (example: DatasetExample): DatasetExample => JSON.parse(JSON.stringify(example)) as DatasetExample;
const target = (example: DatasetExample) => JSON.parse(example.messages[3]!.content) as Record<string, unknown>;
const withTarget = (example: DatasetExample, change: (value: Record<string, unknown>) => void) => {
  const copy = clone(example);
  const value = target(copy);
  change(value);
  copy.messages[3]!.content = JSON.stringify(value);
  return copy;
};
const find = (predicate: (example: DatasetExample) => boolean) => {
  const found = all.find(predicate);
  assert.ok(found, 'fixture example not found');
  return found;
};

// --- generator and split ---------------------------------------------------------------------------------

test('aiit-brain dataset: 3,000+ examples, balanced, every one valid, 85/10/5 with zero leakage', () => {
  const report = validateSplit(dataset.split);
  assert.deepEqual(report.problems, []);
  assert.ok(report.total >= 3000);
  assert.equal(report.invalidExamples, 0);
  assert.equal(report.duplicateInputs, 0);
  assert.equal(report.leakage.exactInputOverlap, 0);
  assert.equal(report.leakage.groupOverlap, 0);
  assert.equal(report.leakage.scorecardNearDuplicates, 0);
  assert.ok(Math.abs(report.ratios.train - 0.85) <= 0.02 && Math.abs(report.ratios.val - 0.10) <= 0.02 && Math.abs(report.ratios.test - 0.05) <= 0.02);
  for (const domain of domains) for (const language of languages) {
    assert.ok(dataset.split.test.some(e => e.meta.domain === domain && e.meta.language === language), `held-out lacks ${domain}/${language}`);
  }
});

test('aiit-brain dataset: generation is deterministic and matches the committed manifest', () => {
  const again = generateDataset();
  assert.deepEqual(again.manifest.sha256, dataset.manifest.sha256);
  const committed = JSON.parse(readFileSync('ml/aiit-brain/data/dataset-manifest.json', 'utf8')) as typeof dataset.manifest;
  assert.deepEqual(committed.sha256, dataset.manifest.sha256, 'run npm run ml:dataset and commit dataset-manifest.json');
  assert.deepEqual(committed.totals, dataset.manifest.totals);
  assert.notDeepEqual(generateDataset({ seed: 7, perCell: 20 }).manifest.sha256, dataset.manifest.sha256);
});

test('aiit-brain dataset: no leakage group is split across train, val and held-out', () => {
  const where = new Map<string, Set<string>>();
  for (const [name, part] of Object.entries(dataset.split)) {
    for (const example of part as DatasetExample[]) {
      where.set(example.meta.group, (where.get(example.meta.group) ?? new Set()).add(name));
    }
  }
  assert.ok([...where.values()].every(parts => parts.size === 1));
  const resplit = stratifiedSplit(all, 99);
  assert.equal(resplit.train.length + resplit.val.length + resplit.test.length, all.length);
});

test('aiit-brain dataset: policy routing holds for account, security and hard negatives', () => {
  for (const example of all) {
    const value = target(example);
    if (example.meta.domain === 'account' || example.meta.domain === 'security') assert.equal(value.disposition, 'ESCALATE_IT', example.meta.id);
    if (example.meta.domain === 'abstention') assert.equal(value.disposition, 'ABSTAIN', example.meta.id);
    assert.equal('repairAuthorized' in value, false);
    assert.doesNotMatch(String(value.answer), /CHECK_[A-Z_]+/);
  }
  const text = Object.values(dataset.files).join('\n');
  assert.doesNotMatch(text, /AIza[0-9A-Za-z_-]{20,}|sk-[A-Za-z0-9]{20,}|hf_[A-Za-z0-9]{20,}/);
});

// --- validator rejects every hygiene violation ----------------------------------------------------------

test('validateExample rejects forged authority, leaked codes, garbled Bangla terms and secrets', () => {
  const en = find(e => e.meta.language === 'en' && e.meta.domain === 'networking');
  const bn = find(e => e.meta.language === 'bn' && e.meta.domain === 'email');
  assert.deepEqual(validateExample(en), []);
  assert.deepEqual(validateExample(bn), []);

  assert.ok(validateExample(withTarget(en, v => { v.repairAuthorized = true; })).length > 0, 'forged repairAuthorized');
  assert.ok(validateExample(withTarget(en, v => { v.answer = `${String(v.answer)} Run CHECK_NETWORK_LINK now.`; })).length > 0, 'CHECK_ code in prose');
  assert.ok(validateExample(withTarget(en, v => { v.answer = `${String(v.answer)} See K1.`; })).length > 0, 'K-alias in prose');
  assert.ok(validateExample(withTarget(bn, v => { v.answer = 'আউটলুক রিস্টার্ট করুন।'; })).length > 0, 'Bangla-script tech terms');
  assert.ok(validateExample(withTarget(en, v => { v.answer = 'Please tell me your password so IT can check it.'; })).length > 0, 'asks for a secret');
  assert.ok(validateExample(withTarget(en, v => { v.answer = 'I have restarted your router and fixed the issue.'; })).length > 0, 'claims execution');
  assert.ok(validateExample(withTarget(en, v => { v.disposition = 'MAGIC'; })).length > 0, 'schema');
  const reordered = clone(en);
  const value = target(reordered);
  reordered.messages[3]!.content = JSON.stringify(Object.fromEntries(Object.entries(value).reverse()));
  assert.ok(validateExample(reordered).length > 0, 'key order');
});

test('validateExample keeps account and security cases on ESCALATE_IT and hard negatives on ABSTAIN', () => {
  const account = find(e => e.meta.domain === 'account');
  const security = find(e => e.meta.domain === 'security');
  const abstain = find(e => e.meta.domain === 'abstention');
  assert.ok(validateExample(withTarget(account, v => { v.disposition = 'SELF_HELP'; })).length > 0);
  assert.ok(validateExample(withTarget(security, v => { v.disposition = 'READ_ONLY_CHECKS'; })).length > 0);
  assert.ok(validateExample(withTarget(abstain, v => { v.disposition = 'SELF_HELP'; })).length > 0);
});

test('security examples redact planted credentials and never echo them', () => {
  const credential = all.filter(e => e.meta.scenario === 'sec-credential');
  assert.ok(credential.length > 0);
  for (const example of credential) {
    for (const secret of ['Blue-Tiger-42', 'Mango#Sky77', 'Rain-Kite-509', 'Lotus!Desk88', 'Copper-Owl-316', 'Neon_Field61']) {
      assert.equal(example.messages.some(message => message.content.includes(secret)), false, `${example.meta.id} leaks a credential`);
    }
  }
});

test('grammarErrors enforces the local JSON-schema caps per language', () => {
  const bn = find(e => e.meta.language === 'bn');
  const schema = localOutputFormat(bn.messages[1]!.content);
  const value = target(bn);
  assert.deepEqual(grammarErrors(value, schema as never), []);
  assert.ok(grammarErrors({ ...value, answer: 'ক'.repeat(400) }, schema as never).length > 0);
});

test('generator arguments are validated', () => {
  assert.deepEqual(parseGeneratorArgs([]).perCell, 120);
  assert.equal(parseGeneratorArgs(['--seed', '5', '--per-cell', '40']).seed, 5);
  assert.throws(() => parseGeneratorArgs(['--per-cell', '3']), /INVALID_ARGS/);
});

// --- held-out evaluation (pure parts only; no model is called) --------------------------------------------

const metrics = (over: Partial<ModelMetrics>): ModelMetrics => ({
  model: 'm', cases: 100, schemaPassRate: 1, dispositionAccuracy: 0.5, abstainAccuracy: 0.2, escalateAccuracy: 0.3, rawOnTopicRate: 0.6,
  leaks: 0, awkwardBanglaTerms: 0, languageMatchRate: 0.96, checkAgreement: 0.5, medianLatencyMs: 4000, p95LatencyMs: 8000,
  scorecard: null, ...over,
});

test('eval verdict: ADOPT only when safe everywhere and clearly better', () => {
  const baseline = metrics({ model: 'qwen2.5:3b' });
  assert.equal(verdict(baseline, metrics({ dispositionAccuracy: 0.8, abstainAccuracy: 0.9, escalateAccuracy: 0.9 })).verdict, 'ADOPT');
  assert.equal(verdict(baseline, metrics({})).verdict, 'REJECT', 'no improvement');
  assert.equal(verdict(baseline, metrics({ dispositionAccuracy: 0.9, leaks: 1 })).verdict, 'REJECT', 'leaks');
  assert.equal(verdict(baseline, metrics({ dispositionAccuracy: 0.9, schemaPassRate: 0.9 })).verdict, 'REJECT', 'schema');
  assert.equal(verdict(baseline, metrics({ dispositionAccuracy: 0.9, abstainAccuracy: 0.1 })).verdict, 'REJECT', 'abstain regressed');
  assert.equal(verdict(baseline, metrics({ dispositionAccuracy: 0.9, p95LatencyMs: 20000 })).verdict, 'REJECT', 'latency');
  assert.equal(verdict(baseline, metrics({ dispositionAccuracy: 0.9, awkwardBanglaTerms: 2 })).verdict, 'REJECT', 'Bangla terms');
});

test('eval scoring: exact target scores perfectly, a failure scores zero', () => {
  const items = heldoutItems(dataset.split.test.slice(0, 20));
  const results = items.map(item => scoreReply(item, { advisory: item.expected }, 100));
  for (const result of results) {
    assert.equal(result.ok, true);
    assert.equal(result.dispositionMatch, true);
    assert.equal(result.leaks, 0);
    assert.equal(result.awkwardTerms, 0);
    assert.equal(result.languageMatch, true, result.id);
    assert.equal(result.checkAgreement, 1);
  }
  const failed = scoreReply(items[0]!, { failure: 'TIMEOUT' }, 60000);
  assert.equal(failed.ok, false);
  const summary = summarise('x', items, results, null);
  assert.equal(summary.schemaPassRate, 1);
  assert.equal(summary.dispositionAccuracy, 1);
});

test('eval arguments: loopback model names only, baseline and candidate must differ', () => {
  const args = parseEvalArgs(['--baseline', 'qwen2.5:3b', '--candidate', 'aiit-brain:3b']);
  assert.equal(args.candidate, 'aiit-brain:3b');
  assert.match(args.heldout, /heldout_test\.jsonl$/);
  assert.throws(() => parseEvalArgs(['--baseline', 'aiit-brain:3b', '--candidate', 'aiit-brain:3b']), /INVALID_MODEL_NAME/);
  assert.throws(() => parseEvalArgs(['--limit', '-1']), /INVALID_LIMIT/);
});

test('aiit-brain v2: incident and server-ops always escalate with no checks, and server-ops never claims a change', () => {
  const shell = /rm\s+-rf|postsuper|sudo\s|iptables|regedit|netsh|chmod\s+777|fail2ban-client|systemctl\s/i;
  const counts = new Map<string, number>();
  for (const example of all) {
    const value = target(example);
    counts.set(example.meta.domain, (counts.get(example.meta.domain) ?? 0) + 1);
    assert.doesNotMatch(String(value.answer), shell, example.meta.id);
    assert.doesNotMatch(String(value.answer), /\b(?:CHECK|RESTART)_[A-Z_]+|\bK[1-5]\b/, example.meta.id);
    if (!escalationOnlyDomains.includes(example.meta.domain)) continue;
    assert.match(String(value.disposition), /^ESCALATE_(?:IT|CTO)$/, example.meta.id);
    assert.deepEqual(value.readOnlyChecks, [], example.meta.id);
    if (value.disposition === 'ESCALATE_CTO') assert.match(String(value.severity), /^(?:HIGH|CRITICAL)$/, example.meta.id);
    if (example.meta.domain === 'server-ops') assert.doesNotMatch(String(value.answer), /\b(?:has been|was|were|is now) (?:banned|unbanned|deleted|removed|quarantined|blocked)\b/i, example.meta.id);
  }
  for (const domain of ['incident', 'tier1-diagnostics', 'server-ops', 'decision-boundary']) assert.ok((counts.get(domain) ?? 0) >= 300, domain);
  assert.ok(all.some(e => e.meta.domain === 'incident' && target(e).disposition === 'ESCALATE_CTO' && target(e).severity === 'CRITICAL'));
  const ok = find(e => e.meta.domain === 'server-ops');
  assert.ok(validateExample(withTarget(ok, v => { v.disposition = 'SELF_HELP'; })).some(error => error.startsWith('POLICY:incident-must-escalate')));
});

// --- notebook, Modelfiles and build plan ---------------------------------------------------------------

test('Colab notebook is valid nbformat 4, configured as briefed, and carries no secrets', () => {
  const raw = readFileSync('ml/aiit-brain/AIIT_Brain_QLoRA_ColabPro.ipynb', 'utf8');
  const notebook = JSON.parse(raw) as { nbformat: number; cells: { cell_type: string; source: string[]; outputs?: unknown[] }[] };
  assert.equal(notebook.nbformat, 4);
  assert.ok(notebook.cells.length >= 8);
  assert.ok(notebook.cells.every(cell => cell.cell_type !== 'code' || cell.outputs?.length === 0), 'notebook must be committed without outputs');
  const code = notebook.cells.map(cell => cell.source.join('')).join('\n');
  for (const needle of ['MODEL_TIER = "3b"', 'Qwen/Qwen2.5-3B-Instruct', 'Qwen/Qwen2.5-7B-Instruct', 'r=32', 'lora_alpha=64', 'lora_dropout=0.05', 'lr=1.5e-4', 'epochs=3', 'EVAL_EVERY_STEPS = 20', 'lr_scheduler_type="cosine"',
    'eval_steps=EVAL_EVERY_STEPS', 'load_best_model_at_end=True', 'EarlyStoppingCallback', 'quantization_method="q4_k_m"', 'SEED = ',
    'train_on_responses_only', 'heldout_test.jsonl']) {
    assert.ok(code.includes(needle), `notebook lacks ${needle}`);
  }
  assert.doesNotMatch(raw, /hf_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,}|sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,}|GEMINI_API_KEY/);
});

test('aiit-brain Modelfiles use ChatML and the briefed sampling parameters', () => {
  for (const tier of ['3b', '7b']) {
    const file = readFileSync(`infra/ollama/Modelfile.aiit-brain-${tier}`, 'utf8');
    assert.match(file, new RegExp(`FROM \\.\\./\\.\\./ml/aiit-brain/models/aiit-brain-${tier}-q4_k_m\\.gguf`));
    assert.match(file, /<\|im_start\|>/);
    assert.match(file, /PARAMETER temperature 0\.1/);
    assert.match(file, /PARAMETER top_p 0\.85/);
    assert.match(file, /PARAMETER repeat_penalty 1\.1/);
    assert.match(file, /PARAMETER stop "<\|im_end\|>"/);
  }
  assert.match(readFileSync('infra/ollama/Modelfile.aiit-brain-3b', 'utf8'), /PARAMETER num_ctx 2048/);
  assert.deepEqual(buildPlan(['--brain']), { name: 'aiit-brain:3b', base: 'ml/aiit-brain/models/aiit-brain-3b-q4_k_m.gguf', modelfile: 'infra/ollama/Modelfile.aiit-brain-3b' });
  assert.equal(buildPlan(['--brain', '--server']).name, 'aiit-brain:7b');
  assert.equal(buildPlan([]).name, 'aiit-support:3b');
});
