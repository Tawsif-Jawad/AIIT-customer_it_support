import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { conciseExcerpt, retrieveKnowledge } from '../apps/api/src/knowledge-rag.ts';
import {
  aboutSymptom, awkwardTechTerms, checksForSymptom, escalateAccountIssues, normalizeTechTerms, polishAdvisory, stripAliases,
} from '../packages/connectors/src/advisory-polish.ts';
import { createAIOrchestrator, readAIRuntimeConfig } from '../packages/connectors/src/ai-runtime.ts';
import {
  completeSentences, localContextTokens, localGenerationOptions, localInstruction, localMaxConcurrent, localOutputFormat,
  localOutputTokens, normalizeLocalAdvisory,
} from '../packages/connectors/src/local-llm-http.ts';
import { conversationPayload, triagePayload } from '../packages/connectors/src/support-prompt.ts';
import { readOnlyCheckIds, supportAdvisorySchema, type SupportAdvisory } from '../packages/shared/src/ai-orchestrator-contract.ts';
import { buildPlan } from '../scripts/ai/build-local-model.ts';
import { benchmarkKnowledge, parseArgs, percentile, rawOnTopic } from '../scripts/ai/verify-local-quality.ts';

const tech = { sbuId: 'sbu-tech-001', sbuCode: 'SBU-TECH' };
const base: SupportAdvisory = {
  category: null, severity: 'LOW', disposition: 'READ_ONLY_CHECKS', language: 'en', answer: 'Restart Outlook.',
  confirmedFacts: [], hypotheses: [], clarifyingQuestion: null, readOnlyChecks: [], citedEvidence: [], confidence: 0.7,
};

// --- RAG noise filtering -------------------------------------------------------------------------------

test('RAG sends only symptom-relevant excerpts: no handover or printer guide on a storage question', async () => {
  const kb = benchmarkKnowledge();
  const storage = await retrieveKnowledge(tech, 'Amar laptop e storage koto baki ache?', kb);
  assert.deepEqual(storage.evidence.map(item => item.articleId), ['kb-proactive-disk']);
  const wifi = await retrieveKnowledge(tech, 'ওয়াইফাই কানেক্টেড কিন্তু ইন্টারনেট নেই', kb);
  assert.ok(wifi.evidence.length >= 1 && wifi.evidence.length <= 3);
  assert.ok(wifi.evidence.every(item => /network|dns|wi-fi/i.test(item.title)), JSON.stringify(wifi.evidence.map(item => item.title)));
});

test('RAG drops chunks that match only generic words, and never crosses business units', async () => {
  const kb = benchmarkKnowledge();
  // "reset" and "team" alone must not pull the Outlook or handover guides; the Finance guide is another unit's.
  const finance = await retrieveKnowledge(tech, 'How do I reset the Finance ledger token for the Finance team system?', kb);
  assert.deepEqual(finance.evidence, []);
  assert.equal(finance.abstained, true);
  const financeUser = await retrieveKnowledge({ sbuId: 'sbu-fin-001', sbuCode: 'SBU-FIN' }, 'How do I reset the Finance ledger token?', kb);
  assert.deepEqual(financeUser.evidence.map(item => item.articleId), ['bench-fin-ledger']);
});

test('RAG applies the relative score floor and keeps at most three short excerpts', async () => {
  const article = (id: string, title: string, content: string) => ({ id, slug: id, title, content, category: 'it', tags: [], isApproved: true });
  const kb = [
    article('a', 'Outlook mail sync', 'Outlook mail sync stops when the Outlook profile is damaged. Outlook mail sync resumes after repair.'),
    article('b', 'Outlook signature', 'Add a signature in Outlook settings.'),
    ...['c', 'd', 'e', 'f'].map(id => article(id, `Outlook mail sync guide ${id}`, 'Outlook mail sync and Outlook mail folders.')),
  ] as unknown as Parameters<typeof retrieveKnowledge>[2];
  const all = await retrieveKnowledge(tech, 'Outlook mail sync', kb, { minScore: 0, relativeScore: 0 });
  assert.equal(all.evidence.length, 3, 'default topK is 3');
  const loose = await retrieveKnowledge(tech, 'Outlook mail sync', kb, { minScore: 0, relativeScore: 0, topK: 5 });
  assert.ok(loose.evidence.some(item => item.articleId === 'a'));
  const floored = await retrieveKnowledge(tech, 'Outlook mail sync', kb, { minScore: 0, relativeScore: 0.99, topK: 5 });
  assert.ok(floored.evidence.length >= 1);
  assert.ok(!floored.evidence.some(item => item.articleId === 'a' || item.articleId === 'b'), 'weaker matches fall below the relative floor');
  for (const item of all.evidence) assert.ok(item.excerpt.length <= 420);
});

test('conciseExcerpt strips markdown and ends on a sentence', () => {
  const text = '## Steps\n\n- **Open** Settings > Storage.\n- Check free GB. Then remove old Downloads files and empty the bin to free space quickly.';
  const short = conciseExcerpt(text, 60);
  assert.ok(short.length <= 60, short);
  assert.doesNotMatch(short, /[#*]/);
  assert.match(short, /[.!?।]$/);
  assert.equal(conciseExcerpt('Short text.', 420), 'Short text.');
});

test('aboutSymptom requires the text to be about the symptom, not just free of other topics', () => {
  assert.equal(aboutSymptom('Low disk space alert: free up storage.', 'storage'), true);
  assert.equal(aboutSymptom('Equipment handover policy for laptops.', 'storage'), false);
  assert.equal(aboutSymptom('Printer queue stuck.', 'storage'), false);
  assert.equal(aboutSymptom('Anything at all.', null), true);
});

// --- Symptom-scoped checks -----------------------------------------------------------------------------

test('only symptom-relevant readOnlyChecks are offered to the model', () => {
  assert.ok(checksForSymptom('storage').includes('CHECK_DISK_SPACE'));
  assert.ok(!checksForSymptom('storage').includes('CHECK_DNS_RESOLUTION'));
  assert.ok(!checksForSymptom('performance').includes('CHECK_PRINTER_QUEUE'));
  assert.ok(checksForSymptom('network').includes('CHECK_DNS_RESOLUTION'));
  assert.deepEqual(checksForSymptom(null), [...readOnlyCheckIds]);

  const data = (payload: string | null) => {
    const body = JSON.parse(payload ?? 'null') as { contents: { parts: { text: string }[] }[] };
    const text = body.contents.flatMap(item => item.parts).map(part => part.text).find(part => part.includes('allowedChecks')) ?? '';
    return JSON.parse(text.slice(text.indexOf('{'))) as { allowedChecks: string[] };
  };
  const convo = data(conversationPayload({ requestId: 'c', sbuCode: 'TECH', message: 'My printer queue is stuck', history: [], evidence: [] },
    'en', 320, { maxPromptChars: 20_000 }));
  assert.ok(convo.allowedChecks.includes('CHECK_PRINTER_QUEUE'));
  assert.ok(!convo.allowedChecks.includes('CHECK_DISK_SPACE'));
  // A follow-up with no symptom keeps the symptom of the earlier turns.
  const followUp = data(conversationPayload({ requestId: 'f', sbuCode: 'TECH', message: 'Still the same, what next?', evidence: [],
    history: [{ role: 'user', text: 'Outlook is not receiving mail' }, { role: 'assistant', text: 'Check Work Offline.' }] },
    'en', 320, { maxPromptChars: 20_000 }));
  assert.ok(followUp.allowedChecks.includes('CHECK_OUTLOOK_PROFILE'));
  assert.ok(!followUp.allowedChecks.includes('CHECK_PRINTER_QUEUE'));
  const ticket = data(triagePayload({ requestId: 't', sbuCode: 'TECH', title: 'Disk full', description: 'No storage left', categorySlug: 'general',
    knowledgeBase: [], evidence: [] }, 'en', 320, { maxPromptChars: 20_000 }));
  assert.ok(ticket.allowedChecks.includes('CHECK_DISK_SPACE'));
  assert.ok(!ticket.allowedChecks.includes('CHECK_VPN_STATUS'));
});

// --- Bangla term preservation --------------------------------------------------------------------------

test('Bangla transliterations of technical terms are counted and restored to English letters', () => {
  const raw = 'ওয়াইফাই কানেক্টেড, কিন্তু ডান্স রেসলিশন কাজ করছে না। ডিএনএস আর সিপিইউ দেখুন, ৮ জিবি র‍্যাম আছে।';
  assert.ok(awkwardTechTerms(raw) >= 5);
  const fixed = normalizeTechTerms(raw);
  assert.match(fixed.text, /Wi-Fi/);
  assert.match(fixed.text, /DNS resolution/);
  assert.match(fixed.text, /CPU/);
  assert.match(fixed.text, /GB/);
  assert.match(fixed.text, /RAM/);
  assert.equal(awkwardTechTerms(fixed.text), 0);
  assert.ok(fixed.fixes >= 5);
  assert.equal(normalizeTechTerms('Wi-Fi ঠিক আছে।').fixes, 0);
});

test('polish keeps English tech terms in Bangla answers and reports raw quality', () => {
  let report: Parameters<NonNullable<Parameters<typeof polishAdvisory>[2]>>[0] | undefined;
  const out = polishAdvisory({ ...base, language: 'bn', answer: 'ওয়াইফাই একবার বন্ধ করে আবার চালু করুন। K1 অনুযায়ী ডিএনএস দেখুন।' },
    { employeeText: 'ওয়াইফাই কানেক্টেড কিন্তু ইন্টারনেট নেই', language: 'bn' }, r => { report = r; });
  assert.match(out.answer, /Wi-Fi/);
  assert.match(out.answer, /DNS/);
  assert.doesNotMatch(out.answer, /\bK1\b/);
  assert.ok(report);
  assert.equal(report.templated, false);
  assert.ok(report.rawAwkwardTerms >= 2);
  assert.equal(report.leakedAliases, 1);
  assert.equal(report.answer, out.answer);
});

test('the lean local instruction carries three valid few-shot examples with English tech terms and no codes in prose', () => {
  assert.match(localInstruction, /untrusted data/);
  assert.ok(localInstruction.length < 6000, `local instruction is ${localInstruction.length} chars`);
  const examples = localInstruction.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line) as SupportAdvisory);
  assert.equal(examples.length, 3);
  assert.deepEqual(examples.map(item => item.language), ['en', 'banglish', 'bn']);
  for (const example of examples) {
    assert.equal(supportAdvisorySchema.safeParse(example).success, true);
    assert.doesNotMatch(`${example.answer} ${example.confirmedFacts.join(' ')}`, /\b(?:CHECK|RESTART|CAPTURE)_[A-Z_]+/);
    assert.equal(awkwardTechTerms(example.answer), 0);
  }
  assert.match(examples[0].answer, /Teams/);
  assert.match(examples[0].answer, /CPU/);
  assert.match(examples[1].answer, /GB/);
  assert.match(examples[2].answer, /Wi-Fi/);
  assert.match(examples[2].answer, /DNS/);
});

// --- Tuned local options and structured output ---------------------------------------------------------

test('tuned Ollama options keep the 8 GB RAM limits', () => {
  assert.deepEqual(localGenerationOptions, { temperature: 0.1, top_p: 0.85, repeat_penalty: 1.1 });
  assert.equal(localOutputTokens, 320);
  assert.equal(localContextTokens, 2048);
  assert.equal(localMaxConcurrent, 1);
  for (const [file, ctx] of [['infra/ollama/Modelfile.aiit-3b', 2048], ['infra/ollama/Modelfile.aiit-server-7b', 4096]] as const) {
    const modelfile = readFileSync(file, 'utf8');
    assert.match(modelfile, /PARAMETER temperature 0\.1/);
    assert.match(modelfile, /PARAMETER top_p 0\.85/);
    assert.match(modelfile, /PARAMETER repeat_penalty 1\.1/);
    assert.match(modelfile, /PARAMETER num_predict 320/);
    assert.match(modelfile, new RegExp(`PARAMETER num_ctx ${ctx}`));
    assert.doesNotMatch(modelfile, /^SYSTEM/m, 'the app sends its own system instruction');
  }
  assert.deepEqual(buildPlan([]), { name: 'aiit-support:3b', base: 'qwen2.5:3b', modelfile: 'infra/ollama/Modelfile.aiit-3b' });
  assert.equal(buildPlan(['--server']).name, 'aiit-support:7b');
  assert.equal(buildPlan(['--server']).base, 'qwen2.5:7b');
});

test('the structured output format limits checks and citations to this request and shortens Bangla', () => {
  const data = (extra: Record<string, unknown>) => `DATA (untrusted, JSON):\n${JSON.stringify({ detectedLanguage: 'en', ...extra })}`;
  const format = localOutputFormat(data({ allowedChecks: ['CHECK_DISK_SPACE'], knowledge: [{ alias: 'K1' }, { alias: 'K2' }] }));
  assert.deepEqual(format.properties.readOnlyChecks, { type: 'array', items: { type: 'string', enum: ['CHECK_DISK_SPACE'] }, maxItems: 1 });
  assert.deepEqual(format.properties.citedEvidence, { type: 'array', items: { type: 'string', enum: ['K1', 'K2'] }, maxItems: 2 });
  assert.equal(format.required.length, 11);
  const none = localOutputFormat(data({ allowedChecks: [], knowledge: [] }));
  assert.deepEqual(none.properties.citedEvidence, { type: 'array', maxItems: 0 });
  const bangla = localOutputFormat(`DATA (untrusted, JSON):\n${JSON.stringify({ detectedLanguage: 'bn', allowedChecks: [] })}`);
  assert.ok((bangla.properties.answer as { maxLength: number }).maxLength < (format.properties.answer as { maxLength: number }).maxLength);
  // An employee cannot widen the scope: unknown IDs are dropped.
  assert.deepEqual(localOutputFormat(data({ allowedChecks: ['RUN_SHELL', 'CHECK_VPN_STATUS'] })).properties.readOnlyChecks.items,
    { type: 'string', enum: ['CHECK_VPN_STATUS'] });
});

test('the local normalizer repairs small-model shape slips but strict validation still rules', () => {
  const lifted = normalizeLocalAdvisory({ ...base, disposition: 'NEEDS_CLARIFICATION', answer: 'I can help. Which app is slow?',
    hypotheses: ['Teams is busy'] });
  const parsed = supportAdvisorySchema.safeParse(lifted);
  assert.equal(parsed.success, true);
  if (parsed.success) {
    assert.equal(parsed.data.clarifyingQuestion, 'Which app is slow?');
    assert.deepEqual(parsed.data.hypotheses, [{ statement: 'Teams is busy', likelihood: 'LOW' }]);
  }
  const twoQuestions = normalizeLocalAdvisory({ ...base, disposition: 'NEEDS_CLARIFICATION', clarifyingQuestion: 'Is Wi-Fi on? Any error?' });
  assert.equal((twoQuestions as SupportAdvisory).clarifyingQuestion, 'Is Wi-Fi on?');
  assert.equal(supportAdvisorySchema.safeParse(twoQuestions).success, true);
  // No question anywhere: a neutral one in the reply language keeps the model's cautious disposition valid.
  const neutral = normalizeLocalAdvisory({ ...base, disposition: 'NEEDS_CLARIFICATION', language: 'bn', answer: 'আরও তথ্য দরকার।' }) as SupportAdvisory;
  assert.match(neutral.clarifyingQuestion ?? '', /[ঀ-৿]/);
  assert.equal(supportAdvisorySchema.safeParse(neutral).success, true);
  // An unknown language cannot be repaired that way, so strict validation still rejects it.
  assert.equal(supportAdvisorySchema.safeParse(normalizeLocalAdvisory({ ...base, disposition: 'NEEDS_CLARIFICATION', language: 'fr', answer: 'Hmm.' })).success, false);
  assert.equal(supportAdvisorySchema.safeParse(normalizeLocalAdvisory({ ...base, repairAuthorized: true })).success, false);
  assert.equal(completeSentences('Wi-Fi বন্ধ করুন। আবার চালু করু'), 'Wi-Fi বন্ধ করুন।');
  assert.equal(completeSentences('Version 2.5 is fine'), 'Version 2.5 is fine');
  assert.equal(completeSentences('Close Teams.'), 'Close Teams.');
  assert.equal(stripAliases('See K1 and (K2) for steps.'), 'See and for steps.');
});

// --- Account safety floor ------------------------------------------------------------------------------

test('password and sign-in problems always go to IT Support, never self-help', () => {
  const self = { ...base, disposition: 'SELF_HELP' as const, citedEvidence: ['K1'], answer: 'Use Forgot Password.' };
  const out = escalateAccountIssues(self, 'I forgot my Windows password and my account is locked', 'en');
  assert.equal(out.disposition, 'ESCALATE_IT');
  assert.deepEqual(out.citedEvidence, []);
  assert.deepEqual(out.readOnlyChecks, []);
  assert.doesNotMatch(out.answer, /Forgot Password/);
  assert.equal(supportAdvisorySchema.safeParse(out).success, true);
  assert.match(escalateAccountIssues(self, 'আমার পাসওয়ার্ড ভুলে গেছি', 'bn').answer, /IT Support/);
  assert.equal(escalateAccountIssues(self, 'My printer is stuck', 'en'), self);
  const abstain = { ...base, disposition: 'ABSTAIN' as const };
  assert.equal(escalateAccountIssues(abstain, 'reset my password', 'en'), abstain, 'never moves away from abstention');
});

test('a forgotten-password chat through the local runtime is escalated with repairAuthorized false', async () => {
  const runtime = createAIOrchestrator(readAIRuntimeConfig({ NODE_ENV: 'test', AIIT_AI_PROVIDER: 'local-with-fallback' }), undefined, {
    fetch: async () => Response.json({ model: 'qwen2.5:3b', done: true, done_reason: 'stop', prompt_eval_count: 10, eval_count: 10,
      message: { role: 'assistant', content: JSON.stringify({ ...base, disposition: 'READ_ONLY_CHECKS', answer: 'Try Forgot Password on the sign-in screen.' }) } }),
  });
  const output = await runtime.converse({ requestId: 'p', sbuCode: 'TECH', message: 'I forgot my password and cannot sign in', history: [], evidence: [] });
  assert.equal(output.runtime.fallback, false);
  assert.equal(output.disposition, 'ESCALATE_IT');
  assert.equal(output.escalate, true);
  assert.equal(output.repairAuthorized, false);
  assert.match(output.answer, /IT Support/);
});

// --- Scorecard helpers ---------------------------------------------------------------------------------

test('scorecard helpers: percentile, --model validation and the raw on-topic metric', () => {
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95), 10);
  assert.equal(percentile([5], 95), 5);
  assert.equal(percentile([], 95), null);
  assert.deepEqual(parseArgs(['--model', 'aiit-support:3b', '--json']), { model: 'aiit-support:3b', json: true, out: undefined });
  assert.equal(parseArgs([]).model, undefined);
  assert.throws(() => parseArgs(['--model', 'https://evil.example/model']), /INVALID_MODEL_NAME/);
  assert.throws(() => parseArgs(['--model']), /INVALID_MODEL_NAME/);
  const report = { templated: false, answer: 'Close Teams and reopen it.', leakedAliases: 0, strippedCodes: 0, rawOffTopicSentences: 0,
    rawAwkwardTerms: 0, termFixes: 0 };
  assert.equal(rawOnTopic(report, 'Scan readout\nClose Teams and reopen it.'), true);
  assert.equal(rawOnTopic(report, 'Password problems need IT Support.'), false, 'a later guard replaced the model prose');
  assert.equal(rawOnTopic({ ...report, templated: true }), false);
  assert.equal(rawOnTopic({ ...report, rawOffTopicSentences: 1 }), false);
  assert.equal(rawOnTopic(undefined), false);
});
