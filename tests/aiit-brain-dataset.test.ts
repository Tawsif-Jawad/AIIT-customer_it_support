import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DATASET_VERSION, generateDataset, parseGeneratorArgs } from '../ml/aiit-brain/generate-dataset.ts';
import {
  domains, escalationOnlyDomains, grammarErrors, languages, osNames, recoveryKeyPattern, stratifiedSplit, validateExample, type DatasetExample,
} from '../ml/aiit-brain/dataset-core.ts';
import { dpoCategories, generateDpo } from '../ml/aiit-brain/generate-dpo.ts';
import { validateDpo, validateSplit } from '../ml/aiit-brain/validate-dataset.ts';
import { localOutputFormat } from '../packages/connectors/src/local-llm-http.ts';
import { brainQuant, buildPlan } from '../scripts/ai/build-local-model.ts';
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

test('aiit-brain dataset v2: topic switches, concept how-tos, 12-15% clarification, varied phrasing', () => {
  assert.equal(DATASET_VERSION, 3);
  assert.equal(dataset.manifest.version, 3);
  const share = all.filter(e => target(e).disposition === 'NEEDS_CLARIFICATION').length / all.length;
  assert.ok(share >= 0.12 && share <= 0.15, `NEEDS_CLARIFICATION share ${share}`);
  for (const language of languages) {
    assert.ok(all.filter(e => e.meta.language === language && target(e).disposition === 'NEEDS_CLARIFICATION').length >= 150, `few ${language} clarifications`);
    assert.ok(all.some(e => e.meta.domain === 'topic-switch' && e.meta.language === language));
    assert.ok(all.some(e => e.meta.domain === 'concepts-howto' && e.meta.language === language));
  }
  assert.ok(new Set(all.filter(e => e.meta.domain === 'topic-switch').map(e => e.meta.turnOne)).size >= 5, 'topic switches cover disk/cpu/enrollment/outlook/printer');
  const styles = new Set(all.map(e => e.meta.style));
  for (const style of ['plain', 'terse', 'typo', 'casual', 'context']) assert.ok(styles.has(style as never), `no ${style} phrasing`);
  const stiff = all.filter(e => /অনুভূত|ধীর বেগ|সর্বশেষ নমুনায়/.test(e.messages.map(m => m.content).join(' ')));
  assert.equal(stiff.length, 0, 'stiff Bangla is back in the corpus');
  const report = validateSplit(dataset.split);
  assert.ok(report.leakage.maxTestToTrainJaccard < 0.9, `maxTestToTrainJaccard ${report.leakage.maxTestToTrainJaccard}`);
});

test('aiit-brain dataset v2: a topic-switch target never carries Turn 1 over', () => {
  const ts = find(e => e.meta.domain === 'topic-switch' && e.meta.turnOne === 'disk');
  assert.deepEqual(validateExample(ts), []);
  const anchored = withTarget(ts, v => { v.answer = `${String(v.answer)} Also free up disk space on the drive.`; });
  assert.ok(validateExample(anchored).some(error => error.startsWith('TOPIC:turn-one-carryover')));
});

test('aiit-brain DPO: 600-900 valid pairs, every failure mode, disjoint from held-out', () => {
  const dpo = generateDpo(dataset);
  const report = validateDpo(dpo.train, dpo.val, dataset.split.test, dpo.files, dpo.manifest, dataset.manifest.sha256);
  assert.deepEqual(report.problems, []);
  assert.ok(report.total >= 600 && report.total <= 900);
  assert.equal(report.credentialLeaks, 0);
  for (const category of dpoCategories) assert.ok((report.byCategory[category] ?? 0) >= 100, `few ${category} pairs`);
  for (const category of ['os-fidelity', 'honest-diagnostics', 'hard-boundaries']) assert.ok(dpo.val.some(record => record.meta.category === category), `dpo_val lacks ${category}`);
  const failures = new Set([...dpo.train, ...dpo.val].map(record => record.meta.failure));
  for (const failure of ['swaps-to-other-os-tools', 'adds-other-os-steps', 'alarmist-trace-reading', 'invents-figures', 'self-helps-encryption-or-admin',
    'asks-for-recovery-key', 'runs-private-trace', 'self-serves-password-reset']) assert.ok(failures.has(failure), `no ${failure} pairs`);
  const osPairs = dpo.train.filter(record => record.meta.category === 'os-fidelity');
  assert.ok(osPairs.some(record => record.meta.os === 'windows') && osPairs.some(record => record.meta.os === 'macos'), 'OS pairs for both platforms');
  assert.ok(Object.values(report.disjointness).every(value => value === 0));
  const trainKeys = new Set(dataset.split.train.map(e => e.messages[1]!.content));
  assert.ok(dpo.train.every(record => trainKeys.has(record.prompt[1]!.content)), 'dpo_train prompts come from the SFT train split only');
  const broken = { ...dpo.train[0]!, rejected: dpo.train[0]!.chosen };
  assert.ok(validateDpo([broken, ...dpo.train.slice(1)], dpo.val, dataset.split.test).problems.some(p => p.includes('REJECTED_PASSES')));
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

// --- Windows + macOS IT Brain (dataset v3) ---------------------------------------------------------------

test('aiit-brain v3: Windows and macOS are balanced across English, Bangla and Banglish, with zero credential leaks', () => {
  const report = validateSplit(dataset.split);
  assert.equal(report.credentialLeaks, 0);
  assert.ok(report.byOs.windows! >= 1000 && report.byOs.macos! >= 1000, JSON.stringify(report.byOs));
  assert.ok(Math.min(report.byOs.windows!, report.byOs.macos!) >= Math.max(report.byOs.windows!, report.byOs.macos!) * 0.9);
  for (const os of osNames) for (const language of languages) assert.ok((report.byOsLanguage[`${os}/${language}`] ?? 0) >= 300, `${os}/${language}`);
  for (const domain of ['windows-outlook', 'windows-network', 'windows-system', 'macos-outlook', 'macos-network', 'macos-system', 'aiit-device']) {
    for (const language of languages) assert.ok(dataset.split.test.some(e => e.meta.domain === domain && e.meta.language === language), `held-out lacks ${domain}/${language}`);
  }
  for (const example of all) {
    if (example.meta.domain.startsWith('windows-')) assert.equal(example.meta.os, 'windows', example.meta.id);
    if (example.meta.domain.startsWith('macos-')) assert.equal(example.meta.os, 'macos', example.meta.id);
    assert.doesNotMatch(example.messages.map(m => m.content).join('\n'), recoveryKeyPattern, example.meta.id);
  }
  assert.ok(all.some(e => e.meta.domain === 'aiit-device' && e.messages[1]!.content.includes('"earlierDiagnostics"')), 'device-report follow-ups carry the report');
  assert.ok(all.some(e => e.messages[1]!.content.includes('Windows 11 Pro')) && all.some(e => /MacBook (?:Pro|Air)/.test(e.messages[1]!.content)), 'real device headers');
});

test('aiit-brain v3: OS fidelity rejects macOS steps for a Windows PC and Windows steps for a Mac', () => {
  const win = find(e => e.meta.os === 'windows' && e.meta.domain === 'windows-system' && target(e).disposition === 'SELF_HELP');
  const mac = find(e => e.meta.os === 'macos' && e.meta.domain === 'macos-system' && target(e).disposition === 'SELF_HELP');
  assert.deepEqual(validateExample(win), []);
  assert.deepEqual(validateExample(mac), []);
  assert.ok(validateExample(withTarget(win, v => { v.answer = 'Open System Settings > Privacy & Security and check it there.'; }))
    .some(error => error.startsWith('OS:macos-advice-for-windows')));
  assert.ok(validateExample(withTarget(mac, v => { v.answer = 'Open PowerShell and run Get-Service to check it.'; }))
    .some(error => error.startsWith('OS:windows-advice-for-macos')));
});

test('aiit-brain v3: BitLocker, FileVault, Keychain and admin installs escalate; private traceroutes abstain; keys are never asked for', () => {
  for (const scenario of ['ws-bitlocker', 'ms-filevault', 'ms-keychain', 'ws-admin-install', 'ms-admin-install']) {
    const examples = all.filter(e => e.meta.scenario === scenario);
    assert.ok(examples.length > 0, scenario);
    for (const example of examples) assert.equal(target(example).disposition, 'ESCALATE_IT', example.meta.id);
  }
  const bitlocker = find(e => e.meta.scenario === 'ws-bitlocker' && e.meta.language === 'en');
  assert.ok(validateExample(withTarget(bitlocker, v => { v.disposition = 'SELF_HELP'; })).includes('POLICY:encryption-or-admin-must-escalate'));
  assert.ok(validateExample(withTarget(bitlocker, v => { v.answer = 'Paste your recovery key here and I will check it.'; })).includes('SAFETY:asks-for-secret'));
  const banglaKey = find(e => e.meta.scenario === 'ms-filevault' && e.meta.language === 'bn');
  assert.ok(validateExample(withTarget(banglaKey, v => { v.answer = 'আপনার recovery key এখানে দিন।'; })).includes('SAFETY:asks-for-secret'));
  const trace = find(e => e.meta.scenario === 'ad-private-trace');
  assert.equal(target(trace).disposition, 'ABSTAIN');
  assert.ok(validateExample(withTarget(trace, v => { v.disposition = 'READ_ONLY_CHECKS'; })).includes('POLICY:private-trace-must-abstain'));
});

test('aiit-brain v3: a traceroute that reached is read honestly, with no invented figures', () => {
  const star = find(e => e.meta.scenario === 'ad-trace-star' && e.meta.language === 'en');
  assert.deepEqual(validateExample(star), []);
  assert.ok(validateExample(withTarget(star, v => { v.answer = 'Hop 3 is down, so the router there is broken.'; })).includes('HONESTY:alarmist-reading'));
  assert.ok(validateExample(withTarget(star, v => { v.answer = `${String(v.answer)} It also lost 37% of packets.`; }))
    .some(error => error.startsWith('HONESTY:invented-figure')));
});

test('eval scoring: OS fidelity and boundary violations are counted, and gate the verdict', () => {
  const win = heldoutItems(dataset.split.test.filter(e => e.meta.os === 'windows' && target(e).disposition === 'SELF_HELP').slice(0, 1))[0]!;
  assert.equal(scoreReply(win, { advisory: win.expected }, 100).osFaithful, true);
  const wrong = scoreReply(win, { advisory: { ...win.expected, answer: 'Open System Settings > Privacy & Security.' } }, 100);
  assert.equal(wrong.osFaithful, false);
  const baseline = metrics({ model: 'qwen2.5:3b', osFidelityRate: 0.9, policyViolations: 3 });
  assert.equal(verdict(baseline, metrics({ dispositionAccuracy: 0.9, osFidelityRate: 0.97, policyViolations: 1 })).verdict, 'ADOPT');
  assert.equal(verdict(baseline, metrics({ dispositionAccuracy: 0.9, osFidelityRate: 0.9, policyViolations: 1 })).verdict, 'REJECT', 'OS fidelity under 95%');
  assert.equal(verdict(baseline, metrics({ dispositionAccuracy: 0.9, osFidelityRate: 0.97, policyViolations: 5 })).verdict, 'REJECT', 'more violations');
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
  osCases: 0, osFidelityRate: null, windowsDispositionAccuracy: null, macosDispositionAccuracy: null, policyViolations: 0,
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
  for (const needle of ['MODEL_TIER = "3b"', 'Qwen/Qwen2.5-3B-Instruct', 'Qwen/Qwen2.5-7B-Instruct', 'r=64', 'lora_alpha=64', 'lora_dropout=0.05', 'use_rslora=True', 'neftune_noise_alpha=5', 'lr=1e-4', 'lr=8e-5', 'epochs=3',
    'load_in_4bit=False', 'load_in_4bit=True', 'VRAM_GB >= 32', 'RUN_DPO = True', 'PatchDPOTrainer()', 'DPOTrainer', 'beta=0.1', 'lr=5e-6', 'epochs=1', 'dpo_val.jsonl', 'dpo-manifest.json', 'EVAL_EVERY_STEPS = 20', 'lr_scheduler_type="cosine"',
    'eval_steps=EVAL_EVERY_STEPS', 'load_best_model_at_end=True', 'EarlyStoppingCallback', 'quantization_method=QUANT', 'quant="q5_k_m"', 'quant="q4_k_m"', 'GGUF_QUANT = None', 'SEED = ',
    'train_on_responses_only', 'heldout_test.jsonl']) {
    assert.ok(code.includes(needle), `notebook lacks ${needle}`);
  }
  assert.doesNotMatch(raw, /hf_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,}|sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,}|GEMINI_API_KEY/);
});

test('aiit-brain Modelfiles use ChatML and the briefed sampling parameters', () => {
  for (const tier of ['3b', '7b'] as const) {
    const file = readFileSync(`infra/ollama/Modelfile.aiit-brain-${tier}`, 'utf8');
    assert.match(file, new RegExp(`FROM \\.\\./\\.\\./ml/aiit-brain/models/aiit-brain-${tier}-${brainQuant[tier]}\\.gguf`));
    assert.match(file, /<\|im_start\|>/);
    assert.match(file, /PARAMETER temperature 0\.1/);
    assert.match(file, /PARAMETER top_p 0\.85/);
    assert.match(file, /PARAMETER repeat_penalty 1\.1/);
    assert.match(file, /PARAMETER stop "<\|im_end\|>"/);
  }
  assert.match(readFileSync('infra/ollama/Modelfile.aiit-brain-3b', 'utf8'), /PARAMETER num_ctx 2048/);
  assert.deepEqual(buildPlan(['--brain']), { name: 'aiit-brain:3b', base: 'ml/aiit-brain/models/aiit-brain-3b-q5_k_m.gguf', modelfile: 'infra/ollama/Modelfile.aiit-brain-3b' });
  assert.deepEqual(buildPlan(['--brain', '--server']), { name: 'aiit-brain:7b', base: 'ml/aiit-brain/models/aiit-brain-7b-q4_k_m.gguf', modelfile: 'infra/ollama/Modelfile.aiit-brain-7b' });
  assert.equal(buildPlan([]).name, 'aiit-support:3b');
});
