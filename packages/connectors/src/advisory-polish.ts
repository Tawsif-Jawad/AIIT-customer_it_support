/**
 * Deterministic post-processing of validated model advice (local LLM and Gemini alike).
 *
 * - Internal check codes (CHECK_DISK_SPACE, RESTART_APPLICATION, ...) belong only in the structured
 *   readOnlyChecks array. Any that leak into human-facing prose are removed here.
 * - readOnlyChecks are narrowed to the symptom the employee actually described, so a storage question
 *   never comes back with network checks.
 * Runs after strict schema validation and grounding. It never adds authority: the only thing it may add is
 * the symptom's own read-only check, in place of unrelated ones.
 */
import { readOnlyCheckIds, type ReadOnlyCheckId, type SupportAdvisory, type SupportLanguage } from '../../shared/src/ai-orchestrator-contract.ts';

const knownCodes = new RegExp(`\\b(?:${readOnlyCheckIds.join('|')})\\b`, 'g');
/** Any CHECK_* style token, including ones the model invents (CHECK_RAM_USAGE). */
const checkLike = /\b(?:CHECK|CAPTURE|RESTART|VERIFY|RUN)_[A-Z0-9]+(?:_[A-Z0-9]+)*\b/g;

export function containsInternalCode(text: string) {
  return new RegExp(knownCodes.source).test(text) || new RegExp(checkLike.source).test(text);
}

/** Removes internal codes and the punctuation they leave behind ("Try: , , ." / "()" / "[ ]"). */
export function stripInternalCodes(text: string): string {
  if (!containsInternalCode(text)) return text;
  const cleaned = text
    .replace(knownCodes, '').replace(checkLike, '')
    .replace(/[`'"]\s*[`'"]/g, '')
    .replace(/\(\s*(?:[,;/&]|\band\b|\bor\b|এবং|ও|ar)?\s*\)|\[\s*(?:[,;/]\s*)*\]/gi, '')
    .replace(/\s*(?:[,;/]\s*){2,}/g, ' ')
    .replace(/(^|[:(\-–—])\s*[,;/]\s*/g, '$1 ')
    .replace(/\s*[,;/]\s*(?=[.!?।)]|$)/g, '')
    .replace(/\b(?:and|or)\s*(?=[.!?।,]|$)/gi, '')
    .replace(/(?:^|\n)\s*(?:[-*•]|\d+[.)])\s*(?=\n|$)/g, '')
    .replace(/[:]\s*(?=[.!?।]|$)/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([.,!?।])/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  // Only punctuation left ("?", "।") means the field held nothing but codes.
  return /[\p{L}\p{N}]/u.test(cleaned) ? cleaned : '';
}

export type Symptom = 'storage' | 'network' | 'email' | 'printer' | 'performance';

// Order matters: the more specific app symptoms win over generic words ("Outlook mailbox full" is email).
const symptomWords: [Symptom, RegExp][] = [
  ['email', /\b(?:outlook|e-?mail|mail(?:box)?|inbox|smtp|imap|work(?:ing)? offline)\b|আউটলুক|ইমেইল|ই-মেইল|মেইল/i],
  ['printer', /\b(?:print(?:er|ing)?|spooler|toner|scan(?:ner)?)\b|প্রিন্ট/i],
  ['storage', /\b(?:storage|disk|drive|ssd|hdd|(?:free\s*)?space|jayga|jaiga)\b|স্টোরেজ|জায়গা|জায়গা|ডিস্ক|ড্রাইভ/i],
  ['network', /\b(?:wi-?fi|internet|net|network|dns|vpn|lan|ethernet|router|connect(?:ion|ed|ing)?|website|offline|jitter|latency|ping|packet\s*loss|bandwidth|throughput)\b|ওয়াইফাই|ওয়াই-ফাই|ওয়াইফাই|ইন্টারনেট|নেটওয়ার্ক|নেট|ভিপিএন|সংযোগ/i],
  ['performance', /\b(?:cpu|ram|memory|slow|hang(?:s|ing)?|freez(?:e|es|ing)|lag(?:gy|ging)?|dhire|processor|fan|hot)\b|ধীর|স্লো|মেমরি|র‍্যাম|প্রসেসর|হ্যাং/i],
];

/** The symptom the employee described, from their own words only (never from model output). */
export function symptomOf(text: string): Symptom | null {
  for (const [symptom, pattern] of symptomWords) if (pattern.test(text)) return symptom;
  return null;
}

/** Every symptom a piece of text talks about. */
export function symptomsIn(text: string): Set<Symptom> {
  return new Set(symptomWords.filter(([, pattern]) => pattern.test(text)).map(([symptom]) => symptom));
}

/** Topics that may sensibly appear in advice for each symptom (a network printer may mention the network). */
const compatible: Record<Symptom, ReadonlySet<Symptom>> = {
  storage: new Set(['storage', 'performance']),
  network: new Set(['network']),
  email: new Set(['email', 'network']),
  printer: new Set(['printer', 'network']),
  performance: new Set(['performance', 'storage']),
};

/** Topics in the text that do not belong in advice for this symptom. */
export function offTopics(text: string, symptom: Symptom | null): Symptom[] {
  return symptom ? [...symptomsIn(text)].filter(topic => !compatible[symptom].has(topic)) : [];
}

/** True when the text is generic or about a topic that belongs with this symptom (used to keep unrelated KB excerpts out). */
export function fitsSymptom(text: string, symptom: Symptom | null): boolean {
  if (!symptom) return true;
  const topics = symptomsIn(text);
  return !topics.size || [...topics].some(topic => compatible[symptom].has(topic));
}

/** Read-only checks worth offering the model for this symptom; all of them when no symptom is clear. */
/** Retrieval: the text must actually talk about this symptom (or a compatible one), not merely avoid others. */
export function aboutSymptom(text: string, symptom: Symptom | null): boolean {
  if (!symptom) return true;
  return [...symptomsIn(text)].some(topic => compatible[symptom].has(topic)) && fitsSymptom(text, symptom);
}

export function checksForSymptom(symptom: Symptom | null): ReadOnlyCheckId[] {
  return symptom ? readOnlyCheckIds.filter(id => relevant[symptom].has(id)) : [...readOnlyCheckIds];
}

const sentenceEnd = new Set(['.', '!', '?', '।']);
/**
 * Splits prose into sentences, each keeping its end punctuation and trailing space (so join('') restores it).
 * A sentence ends at . ! ? । only when whitespace or the end of text follows, or at a line break, so decimals
 * (89.6%, 1915.5 MB, 2.2 ms), versions and host or file names (Tawsifs-MacBook-Pro.local, setup.exe) stay whole.
 */
export function splitSentences(text: string): string[] {
  const sentences: string[] = [];
  let start = 0;
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    let end = -1;
    if (ch === '\n') end = i;
    else if (sentenceEnd.has(ch)) {
      let k = i;
      while (k < text.length && sentenceEnd.has(text[k]!)) k++;
      if (k === text.length || /\s/.test(text[k]!)) end = k - 1;
      else i = k - 1;
    }
    if (end >= 0) {
      let next = end + 1;
      while (next < text.length && /\s/.test(text[next]!)) next++;
      if (text.slice(start, next).trim()) sentences.push(text.slice(start, next));
      start = next;
      i = next;
      continue;
    }
    i++;
  }
  if (start < text.length && text.slice(start).trim()) sentences.push(text.slice(start));
  return sentences;
}

const normalize = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * Drops sentences that only talk about an unrelated symptom (network advice for a storage question) and
 * sentences that merely repeat the employee's own words back. Returns '' when nothing on-topic is left.
 */
export function onTopicText(text: string, symptom: Symptom | null, employeeText: string): string {
  const said = normalize(employeeText);
  const split = splitSentences(text);
  const sentences = split.length ? split : [text];
  const kept = sentences.filter(sentence => {
    const words = normalize(sentence);
    if (!words) return false;
    if (words.length >= 12 && said.includes(words)) return false;
    if (!symptom) return true;
    return !offTopics(sentence, symptom).length;
  });
  return kept.join('').trim();
}

const symptomAnswer: Record<Symptom, Record<SupportLanguage, string>> = {
  storage: {
    en: 'Let\'s check how much free space your device has. The steps below show where to see it.',
    bn: 'চলুন দেখি আপনার ডিভাইসে কতটা জায়গা খালি আছে। নিচের ধাপগুলোতে কোথায় দেখবেন তা দেওয়া আছে।',
    banglish: 'Cholun dekhi apnar device e koto storage khali ache. Niche kothay dekhben ta deya ache.',
  },
  network: {
    en: 'Let\'s check your Wi-Fi or network connection first with the safe steps below.',
    bn: 'প্রথমে নিচের নিরাপদ ধাপগুলো দিয়ে আপনার Wi-Fi বা নেটওয়ার্ক সংযোগ দেখে নিই।',
    banglish: 'Prothome niche deya safe step gulo diye apnar Wi-Fi ba network connection check kori.',
  },
  email: {
    en: 'Let\'s check your Outlook setup with the safe steps below.',
    bn: 'নিচের নিরাপদ ধাপগুলো দিয়ে আপনার Outlook ঠিক আছে কিনা দেখে নিই।',
    banglish: 'Niche deya safe step gulo diye apnar Outlook thik ache kina check kori.',
  },
  printer: {
    en: 'Let\'s check the printer and its print queue with the safe steps below.',
    bn: 'নিচের নিরাপদ ধাপগুলো দিয়ে প্রিন্টার আর প্রিন্ট কিউ দেখে নিই।',
    banglish: 'Niche deya safe step gulo diye printer ar print queue check kori.',
  },
  performance: {
    en: 'A slow device or high CPU or RAM use often settles after closing and reopening the busy app. Try the safe steps below.',
    bn: 'ডিভাইস ধীর হলে বা CPU/RAM বেশি ব্যবহার হলে, ব্যস্ত অ্যাপটি বন্ধ করে আবার খুললে অনেক সময় ঠিক হয়। নিচের নিরাপদ ধাপগুলো দেখুন।',
    banglish: 'Device slow hole ba CPU/RAM beshi use hole, busy app ta bondho kore abar khulle onek shomoy thik hoye jay. Niche deya safe step gulo dekhun.',
  },
};

const relevant: Record<Symptom, ReadonlySet<ReadOnlyCheckId>> = {
  storage: new Set(['CHECK_DISK_SPACE', 'RESTART_APPLICATION', 'CAPTURE_ERROR_MESSAGE']),
  network: new Set(['CHECK_NETWORK_LINK', 'CHECK_DNS_RESOLUTION', 'CHECK_VPN_STATUS', 'CAPTURE_ERROR_MESSAGE']),
  email: new Set(['CHECK_OUTLOOK_PROFILE', 'CHECK_NETWORK_LINK', 'RESTART_APPLICATION', 'CAPTURE_ERROR_MESSAGE']),
  printer: new Set(['CHECK_PRINTER_QUEUE', 'RESTART_APPLICATION', 'CAPTURE_ERROR_MESSAGE']),
  performance: new Set(['RESTART_APPLICATION', 'CHECK_DISK_SPACE', 'CAPTURE_ERROR_MESSAGE']),
};

const primary: Record<Symptom, ReadOnlyCheckId> = {
  storage: 'CHECK_DISK_SPACE', network: 'CHECK_NETWORK_LINK', email: 'CHECK_OUTLOOK_PROFILE',
  printer: 'CHECK_PRINTER_QUEUE', performance: 'RESTART_APPLICATION',
};

/** Keeps checks that fit the symptom. If the model picked only unrelated checks, the symptom's own read-only check replaces them. */
export function relevantChecks(ids: readonly ReadOnlyCheckId[], symptom: Symptom | null): ReadOnlyCheckId[] {
  if (!symptom) return [...ids];
  const kept = ids.filter(id => relevant[symptom].has(id));
  return kept.length || !ids.length ? kept : [primary[symptom]];
}

const emptyAnswer: Record<SupportLanguage, string> = {
  en: 'Here are a few safe things you can check.',
  bn: 'নিচে কয়েকটি নিরাপদ বিষয় দেখে নিতে পারেন।',
  banglish: 'Niche kichu safe jinish check kore dekhte paren.',
};

export const emptyQuestion: Record<SupportLanguage, string> = {
  en: 'Could you tell me a little more about what you see?',
  bn: 'আপনি কী দেখছেন, একটু বিস্তারিত বলবেন?',
  banglish: 'Apni ki dekhchen, ektu details e bolben?',
};

/** Plain-language directive per detected language, sent with every request. */
export function replyLanguageDirective(language: SupportLanguage): string {
  return language === 'bn'
    ? 'Write answer, confirmedFacts, hypotheses and clarifyingQuestion in Bangla (বাংলা script). Keep terms like Wi-Fi, RAM, CPU, GB, Outlook in English. Set language to "bn".'
    : language === 'banglish'
      ? 'The employee wrote Banglish (Bangla in English letters). Write answer and clarifyingQuestion in friendly, simple Banglish (Bangla words in English letters, e.g. "Apnar storage e 20 GB baki ache"). Keep terms like Wi-Fi, RAM, CPU, GB, Outlook as they are. Set language to "banglish".'
      : 'Write answer and clarifyingQuestion in plain, simple English. Set language to "en".';
}

/**
 * Strips leaked codes from every human-facing field, removes off-topic or echoed sentences, keeps only
 * symptom-relevant checks and records the employee's language. Changes wording and the read-only check list
 * only; disposition, severity, citations and every authority field are left exactly as validated.
 */
const knowledgeAlias = /\b(?:excerpt\s+)?K[1-5]\b/gi;
/** Knowledge aliases are for citedEvidence only; in prose they mean nothing to an employee. */
export function stripAliases(text: string): string {
  if (!/\bK[1-5]\b/.test(text)) return text;
  return text.replace(/\s*[(\[]\s*(?:excerpt\s+)?K[1-5](?:\s*[,;/]\s*K[1-5])*\s*[)\]]/gi, '')
    .replace(/\s*\b(?:excerpt\s+)?K[1-5]\b\s*,?/gi, ' ').replace(/\s{2,}/g, ' ').replace(/\s+([.,!?।])/g, '$1').trim();
}

/**
 * Han, kana and Hangul never belong in AIIT replies (English, Bangla or Banglish); a Qwen base model occasionally
 * leaks a stray word such as "渠道". Removes those characters and the spacing they leave; Bangla and Latin are untouched.
 */
const foreignScript = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303F\uFF01-\uFF0E\uFF10-\uFF1E\uFF20-\uFF60]+/gu;
export function stripForeignScript(text: string): string {
  if (!new RegExp(foreignScript.source, 'u').test(text)) return text;
  return text.replace(foreignScript, ' ').replace(/[ \t]{2,}/g, ' ').replace(/\s+([.,!?।])/g, '$1').replace(/\(\s*\)/g, '').trim();
}

const genericQuestion = new Set([...Object.values(emptyQuestion), 'What do you see?', 'Apni ki dekhchen?', 'আপনি কী দেখছেন?']
  .map(text => normalizeQuestion(text)));
function normalizeQuestion(text: string): string {
  return text.toLowerCase().replace(/[?.!।,\s]+/g, ' ').trim();
}

/**
 * Only NEEDS_CLARIFICATION falls back to the neutral question (a question emptied by stripping would break it).
 * Once a SELF_HELP or READ_ONLY_CHECKS answer addresses a known symptom, a generic "what do you see?" adds nothing.
 */
function finalQuestion(question: string, advisory: SupportAdvisory, symptom: Symptom | null, language: SupportLanguage): string | null {
  if (!question) return advisory.disposition === 'NEEDS_CLARIFICATION' && advisory.clarifyingQuestion ? emptyQuestion[language] : null;
  if (symptom && ['SELF_HELP', 'READ_ONLY_CHECKS'].includes(advisory.disposition) && genericQuestion.has(normalizeQuestion(question))) return null;
  return question;
}

export function polishAdvisory(advisory: SupportAdvisory, context: { employeeText: string; language: SupportLanguage },
  onReport?: (report: PolishReport) => void): SupportAdvisory {
  const symptom = symptomOf(context.employeeText);
  let termFixes = 0;
  const terms = (text: string) => { const fixed = normalizeTechTerms(stripForeignScript(text)); termFixes += fixed.fixes; return fixed.text; };
  const clean = (text: string) => onTopicText(terms(stripInternalCodes(stripAliases(text))), symptom, context.employeeText);
  const question = advisory.clarifyingQuestion ? terms(stripInternalCodes(stripAliases(advisory.clarifyingQuestion))) : '';
  const modelAnswer = clean(advisory.answer);
  const polished: SupportAdvisory = {
    ...advisory,
    language: context.language,
    answer: modelAnswer || (symptom ? symptomAnswer[symptom][context.language] : emptyAnswer[context.language]),
    clarifyingQuestion: finalQuestion(question, advisory, symptom, context.language),
    confirmedFacts: advisory.confirmedFacts.map(fact => terms(stripInternalCodes(stripAliases(fact)))).filter(Boolean),
    hypotheses: advisory.hypotheses.map(item => ({ ...item, statement: clean(item.statement) })).filter(item => item.statement),
    readOnlyChecks: relevantChecks(advisory.readOnlyChecks, symptom),
  };
  onReport?.({
    templated: !modelAnswer,
    answer: polished.answer,
    leakedAliases: [advisory.answer, advisory.clarifyingQuestion ?? ''].reduce((n, text) => n + (text.match(knowledgeAlias) ?? []).length, 0),
    strippedCodes: [advisory.answer, advisory.clarifyingQuestion ?? '', ...advisory.confirmedFacts, ...advisory.hypotheses.map(h => h.statement)]
      .filter(containsInternalCode).length,
    rawOffTopicSentences: splitSentences(advisory.answer).filter(sentence => offTopics(sentence, symptom).length).length,
    rawAwkwardTerms: awkwardTechTerms(advisory.answer + ' ' + (advisory.clarifyingQuestion ?? '')),
    termFixes,
  });
  return polished;
}

export interface PolishReport {
  /** The model's own answer was entirely off-topic or code-only and a fixed line replaced it. */
  templated: boolean;
  /** The answer after polish (the model's own words unless templated); later guards may still replace it. */
  answer: string;
  /** Knowledge aliases (K1-K5) the model wrote into its prose. */
  leakedAliases: number;
  strippedCodes: number;
  rawOffTopicSentences: number;
  /** Bangla-script spellings of DNS, Wi-Fi, CPU and similar in the model's raw text. */
  rawAwkwardTerms: number;
  termFixes: number;
}

// Technical terms stay in English letters inside Bangla text ("DNS", not "ডিএনএস" or "ডান্স রেসলিশন").
const techTerms: [RegExp, string][] = [
  [/ডান্স\s*রে(?:স|জ)\S*/g, 'DNS resolution'],
  [/ডি\s?এন\s?এস/g, 'DNS'],
  [/ওয়াই-?ফাই|ওয়াই-?ফাই|ওয়াইফাই/g, 'Wi-Fi'],
  [/সি\s?পি\s?ইউ/g, 'CPU'],
  [/র‍্যাম|র্যাম/g, 'RAM'],
  [/জি\s?বি\b|জিবি/g, 'GB'],
  [/ভি\s?পি\s?এন/g, 'VPN'],
  [/আউটলুক/g, 'Outlook'],
  [/ক্যাশে?/g, 'cache'],
];

export function awkwardTechTerms(text: string): number {
  return techTerms.reduce((n, [pattern]) => n + (text.match(new RegExp(pattern.source, 'g')) ?? []).length, 0);
}

export function normalizeTechTerms(text: string): { text: string; fixes: number } {
  let fixes = 0;
  let out = text;
  for (const [pattern, term] of techTerms) out = out.replace(new RegExp(pattern.source, 'g'), () => { fixes++; return term; });
  return { text: out, fixes };
}

const vagueAnswer: Record<SupportLanguage, string> = {
  en: 'I need a little more detail before suggesting any steps.',
  bn: 'কোনো ধাপ বলার আগে আমার আরেকটু তথ্য দরকার।',
  banglish: 'Kono step bolar age amar ar ektu details dorkar.',
};
const vagueQuestion: Record<SupportLanguage, string> = {
  en: 'Which app or device is not working, and what do you see on the screen?',
  bn: 'কোন অ্যাপ বা ডিভাইস কাজ করছে না, আর স্ক্রিনে কী দেখছেন?',
  banglish: 'Kon app ba device kaj korche na, ar screen e ki dekhchen?',
};

/** Words that carry no subject: "It is not working again", "abar kaj korche na", "আবার কাজ করছে না". */
const fillerWords = new Set([
  'it', 'its', 'is', 'was', 'are', 'be', 'been', 'am', 'not', 'no', 'working', 'work', 'works', 'worked', 'again', 'still', 'help', 'please',
  'pls', 'plz', 'the', 'a', 'an', 'my', 'me', 'i', 'im', 'this', 'that', 'same', 'problem', 'problems', 'issue', 'issues', 'error', 'broken',
  'fix', 'can', 'could', 'you', 'someone', 'anyone', 'now', 'today', 'yesterday', 'and', 'or', 'but', 'so', 'very', 'really', 'keeps', 'keep',
  'stopped', 'stop', 'doesn', 'does', 'do', 'don', 'dont', 'won', 'wont', 'isn', 'cant', 't', 's', 'hi', 'hello', 'hey', 'thanks', 'thank',
  'sir', 'madam', 'what', 'why', 'how', 'should', 'next', 'then', 'step', 'steps', 'after', 'that\'s', 'happened', 'happening', 'there', 'something', 'anything', 'thing', 'of', 'to', 'in', 'on', 'at',
  'with', 'for', 'up', 'just', 'also', 'too', 'urgent', 'asap', 'again', 'any', 'all', 'ok', 'okay', 'right', 'properly', 'fine',
  'bhai', 'vai', 'apu', 'ami', 'amar', 'eta', 'oita', 'abar', 'kaj', 'korche', 'korchena', 'na', 'hocche', 'hochhe', 'ki', 'keno', 'kivabe',
  'ektu', 'korun', 'koren', 'dekhben', 'dekhun', 'kichu', 'thik', 'moto', 'hoy', 'hoyna', 'hoina', 'ase', 'ache', 'ekhono', 'akhono',
  'shomossa', 'somossa', 'kore', 'dite', 'parben', 'assalamualaikum', 'salam',
  'আবার', 'কাজ', 'করছে', 'না', 'এটা', 'এটি', 'আমার', 'সমস্যা', 'হচ্ছে', 'কেন', 'কী', 'কি', 'একটু', 'দেখুন', 'সাহায্য', 'করুন', 'ঠিক',
  'মতো', 'মত', 'এখনও', 'এখনো', 'ভাই', 'আপু', 'প্লিজ', 'দয়া', 'করে', 'হয়', 'হয়না',
]);

/** True when the words name something concrete (an app, device, file, error text) beyond filler. */
export function namesSubject(text: string): boolean {
  return (text.normalize('NFC').toLowerCase().match(/[\p{L}\p{M}]+/gu) ?? []).some(word => !fillerWords.has(word));
}

/**
 * Conversation only: when the employee has not named any symptom, checks would be guesses, so ask one
 * question instead. A cited guide is kept only when the employee named something it could be about; for
 * "It is not working again" any guide is a guess too. Only ever moves toward more caution (never away from
 * escalation or abstention).
 */
export function askWhenVague(advisory: SupportAdvisory, transcript: string, language: SupportLanguage): SupportAdvisory {
  if (symptomOf(transcript) || !['SELF_HELP', 'READ_ONLY_CHECKS'].includes(advisory.disposition)) return advisory;
  if (advisory.citedEvidence.length && namesSubject(transcript)) return advisory;
  return {
    ...advisory, disposition: 'NEEDS_CLARIFICATION', answer: vagueAnswer[language], readOnlyChecks: [], hypotheses: [], citedEvidence: [],
    clarifyingQuestion: advisory.clarifyingQuestion ?? vagueQuestion[language],
  };
}

/** Password, sign-in, lockout and MFA problems need a person with account rights, never self-help steps. */
const accountTopic = /\b(?:passwords?|passcode|sign[\s-]?in|log[\s-]?in|locked out|account (?:is |got |was )?locked|unlock (?:my )?account|mfa|2fa|otp|authenticator)\b|পাসওয়ার্ড|লগইন|সাইন ইন|অ্যাকাউন্ট লক/i;
const accountAnswer: Record<SupportLanguage, string> = {
  en: 'Password and sign-in problems need IT Support, so this is going to them. Please do not type your password in chat.',
  bn: 'পাসওয়ার্ড বা সাইন-ইন সমস্যার জন্য IT Support লাগবে, তাই বিষয়টি তাদের কাছে যাচ্ছে। চ্যাটে পাসওয়ার্ড লিখবেন না।',
  banglish: 'Password ba sign-in er problem IT Support dekhbe, tai eta oder kache jacche. Chat e password likhben na.',
};

/** Only ever moves toward more caution: an account problem the model tried to self-serve goes to IT Support. */
export function escalateAccountIssues(advisory: SupportAdvisory, employeeText: string, language: SupportLanguage): SupportAdvisory {
  if (!accountTopic.test(employeeText) || !['SELF_HELP', 'READ_ONLY_CHECKS', 'NEEDS_CLARIFICATION'].includes(advisory.disposition)) return advisory;
  return {
    ...advisory, disposition: 'ESCALATE_IT', severity: advisory.severity === 'LOW' ? 'MEDIUM' : advisory.severity,
    answer: accountAnswer[language], readOnlyChecks: [], citedEvidence: [], clarifyingQuestion: null,
  };
}
