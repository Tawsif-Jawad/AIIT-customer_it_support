import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askWhenVague, namesSubject, polishAdvisory, stripForeignScript } from '../packages/connectors/src/advisory-polish.ts';
import { normalizeLocalAdvisory } from '../packages/connectors/src/local-llm-http.ts';
import { detectSupportLanguage, supportAdvisorySchema, type SupportAdvisory } from '../packages/shared/src/ai-orchestrator-contract.ts';

const base: SupportAdvisory = {
  category: null, severity: 'LOW', disposition: 'READ_ONLY_CHECKS', language: 'en', answer: 'Restart the app.',
  confirmedFacts: [], hypotheses: [], clarifyingQuestion: null, readOnlyChecks: [], citedEvidence: [], confidence: 0.7,
};

// --- 1. Banglish detection -------------------------------------------------------------------------------

test('detectSupportLanguage recognises natural Banglish replies', () => {
  for (const text of [
    'Storage shesh pore kono file jemon kore na, tai computer slow hoy. Downloads theke onek purono file shoriye paren.',
    'Edge settings e Privacy theke Cached images select kore clear korun.',
    'Outlook bondho kore abar khulun, tarpor inbox dekhun.',
    'Ei step gulo try kore parben kina bolun.',
    'Printer queue khulun, kono job atke thake kina dekhun.',
  ]) assert.equal(detectSupportLanguage(text), 'banglish', text);
});

test('detectSupportLanguage keeps English with Banglish look-alike words as English', () => {
  for (const text of [
    'It is not working again.',
    'My back ache is bad and I pore over the logs all day.',
    'There is a hole in the cable cover.',
    'Please open Outlook and check the inbox.',
    'Restart Teams, then sign in again if it asks.',
    'The din in the office makes calls hard; can you check the headset?',
  ]) assert.equal(detectSupportLanguage(text), 'en', text);
  assert.equal(detectSupportLanguage('আমার Wi-Fi কাজ করছে না।'), 'bn');
});

// --- 2. normalizer edge cases from the held-out failures --------------------------------------------------

test('normalizeLocalAdvisory drops a citation attached to ABSTAIN (held-out a084353a8fe72592, bff9c9b2f08c1528)', () => {
  const raw = { answer: 'Guide on this is not here, so I will skip it. Please reach out to the right team for this.', category: null,
    citedEvidence: ['K1'], clarifyingQuestion: null, confidence: 0.76, confirmedFacts: [], disposition: 'ABSTAIN', hypotheses: [],
    language: 'banglish', readOnlyChecks: [], severity: 'LOW' };
  assert.equal(supportAdvisorySchema.safeParse(raw).success, false);
  const parsed = supportAdvisorySchema.safeParse(normalizeLocalAdvisory(raw));
  assert.ok(parsed.success);
  assert.equal(parsed.data.disposition, 'ABSTAIN');
  assert.deepEqual(parsed.data.citedEvidence, []);
});

test('normalizeLocalAdvisory fills a NEEDS_CLARIFICATION question and de-duplicates citations (held-out 2176af3599ec9d24)', () => {
  const raw = { answer: 'Ami apnar device e kichu korte pari na. Edge settings e Privacy theke Cached images select kore clear korun.',
    category: null, citedEvidence: ['K1', 'K1'], clarifyingQuestion: null, confidence: 0.74, confirmedFacts: [], disposition: 'NEEDS_CLARIFICATION',
    hypotheses: [], language: 'banglish', readOnlyChecks: ['RESTART_APPLICATION'], severity: 'LOW' };
  const parsed = supportAdvisorySchema.safeParse(normalizeLocalAdvisory(raw));
  assert.ok(parsed.success);
  assert.deepEqual(parsed.data.citedEvidence, ['K1']);
  assert.ok(parsed.data.clarifyingQuestion);
});

test('normalizer fixes never loosen authority, enums or unknown citations', () => {
  const forged = normalizeLocalAdvisory({ ...base, disposition: 'ABSTAIN', citedEvidence: ['K1'], repairAuthorized: true });
  assert.equal(supportAdvisorySchema.safeParse(forged).success, false);
  assert.equal(supportAdvisorySchema.safeParse(normalizeLocalAdvisory({ ...base, disposition: 'AUTO_FIX' })).success, false);
  assert.equal(supportAdvisorySchema.safeParse(normalizeLocalAdvisory({ ...base, disposition: 'SELF_HELP', citedEvidence: ['K9'] })).success, false);
});

// --- 3. no-subject clarification guard and CJK cleanup ----------------------------------------------------

test('askWhenVague asks one question when the employee names nothing, even if the model cited a guide', () => {
  const guessed: SupportAdvisory = { ...base, readOnlyChecks: ['CHECK_NETWORK_LINK', 'CHECK_OUTLOOK_PROFILE'], citedEvidence: ['K1'],
    answer: 'The guides cover restarting the computer and checking the network, so let us start there.' };
  for (const [text, language] of [['It is not working again.', 'en'], ['Bhai abar kaj korche na', 'banglish'], ['আবার কাজ করছে না।', 'bn']] as const) {
    const out = askWhenVague(guessed, text, language);
    assert.equal(out.disposition, 'NEEDS_CLARIFICATION', text);
    assert.deepEqual(out.readOnlyChecks, []);
    assert.deepEqual(out.citedEvidence, []);
    assert.equal((out.clarifyingQuestion!.match(/[?？]/g) ?? []).length, 1);
    assert.equal(detectSupportLanguage(out.answer) === language || language === 'banglish', true);
    assert.ok(supportAdvisorySchema.safeParse(out).success);
  }
  assert.equal(askWhenVague(guessed, 'It is not working again.', 'banglish').clarifyingQuestion, 'Kon app ba device kaj korche na, ar screen e ki dekhchen?');
});

test('askWhenVague keeps grounded advice when the employee named a subject, and never overrides caution', () => {
  const grounded: SupportAdvisory = { ...base, disposition: 'SELF_HELP', citedEvidence: ['K1'], readOnlyChecks: ['RESTART_APPLICATION'] };
  assert.equal(askWhenVague(grounded, 'How do I clear the Teams cache?', 'en').disposition, 'SELF_HELP');
  assert.equal(askWhenVague(grounded, 'Bhai, bookmark na hariye Edge er cache kivabe clear korbo?', 'banglish').disposition, 'SELF_HELP');
  assert.equal(askWhenVague({ ...base, disposition: 'ESCALATE_IT' }, 'It is not working again.', 'en').disposition, 'ESCALATE_IT');
  assert.equal(askWhenVague({ ...base, disposition: 'ABSTAIN' }, 'It is not working again.', 'en').disposition, 'ABSTAIN');
  assert.equal(namesSubject('It is not working again.'), false);
  assert.equal(namesSubject('Google Meet e keu amar kotha shunte pacche na'), true);
});

test('stripForeignScript removes stray CJK from prose and leaves Bangla and English intact', () => {
  assert.equal(stripForeignScript('Check the VPN 渠道 status.'), 'Check the VPN status.');
  assert.equal(stripForeignScript('VPN চালু আছে কিনা দেখুন。'), 'VPN চালু আছে কিনা দেখুন');
  assert.equal(stripForeignScript('আমার Wi-Fi কাজ করছে না।'), 'আমার Wi-Fi কাজ করছে না।');
  assert.equal(stripForeignScript('Restart Outlook.'), 'Restart Outlook.');
  const polished = polishAdvisory({ ...base, answer: 'Please restart the 渠道 Outlook app.', clarifyingQuestion: 'Does Outlook show an error 错误?',
    confirmedFacts: ['Outlook is offline 离线'], hypotheses: [{ statement: 'The profile 配置 is damaged.', likelihood: 'LOW' }] },
  { employeeText: 'Outlook is not syncing', language: 'en' });
  const prose = [polished.answer, polished.clarifyingQuestion, ...polished.confirmedFacts, ...polished.hypotheses.map(h => h.statement)].join(' ');
  assert.doesNotMatch(prose, /\p{Script=Han}/u);
  assert.equal(polished.answer, 'Please restart the Outlook app.');
});
