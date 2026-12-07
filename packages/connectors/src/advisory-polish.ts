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
  ['email', /\b(?:outlook|e-?mail|mail(?:box)?|inbox|smtp|imap)\b|আউটলুক|ইমেইল|ই-মেইল|মেইল/i],
  ['printer', /\b(?:print(?:er|ing)?|spooler|toner|scan(?:ner)?)\b|প্রিন্ট/i],
  ['storage', /\b(?:storage|disk|drive|ssd|hdd|(?:free\s*)?space|jayga|jaiga)\b|স্টোরেজ|জায়গা|জায়গা|ডিস্ক|ড্রাইভ/i],
  ['network', /\b(?:wi-?fi|internet|net|network|dns|vpn|lan|ethernet|router|connect(?:ion|ed|ing)?|website|offline)\b|ওয়াইফাই|ওয়াই-ফাই|ওয়াইফাই|ইন্টারনেট|নেটওয়ার্ক|নেট|ভিপিএন|সংযোগ/i],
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

const normalize = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * Drops sentences that only talk about an unrelated symptom (network advice for a storage question) and
 * sentences that merely repeat the employee's own words back. Returns '' when nothing on-topic is left.
 */
export function onTopicText(text: string, symptom: Symptom | null, employeeText: string): string {
  const said = normalize(employeeText);
  const sentences = text.match(/[^.!?।\n]+[.!?।]*\s*/g) ?? [text];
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

const emptyQuestion: Record<SupportLanguage, string> = {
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
export function polishAdvisory(advisory: SupportAdvisory, context: { employeeText: string; language: SupportLanguage }): SupportAdvisory {
  const symptom = symptomOf(context.employeeText);
  const clean = (text: string) => onTopicText(stripInternalCodes(text), symptom, context.employeeText);
  const question = advisory.clarifyingQuestion ? stripInternalCodes(advisory.clarifyingQuestion) : '';
  return {
    ...advisory,
    language: context.language,
    answer: clean(advisory.answer) || (symptom ? symptomAnswer[symptom][context.language] : emptyAnswer[context.language]),
    // A question emptied by stripping would break NEEDS_CLARIFICATION, so keep a neutral one there.
    clarifyingQuestion: question || (advisory.clarifyingQuestion ? emptyQuestion[context.language] : null),
    confirmedFacts: advisory.confirmedFacts.map(stripInternalCodes).filter(Boolean),
    hypotheses: advisory.hypotheses.map(item => ({ ...item, statement: clean(item.statement) })).filter(item => item.statement),
    readOnlyChecks: relevantChecks(advisory.readOnlyChecks, symptom),
  };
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

/**
 * Conversation only: when the employee has not named any symptom, checks would be guesses, so ask one
 * question instead. Only ever moves toward more caution (never away from escalation or abstention).
 */
export function askWhenVague(advisory: SupportAdvisory, transcript: string, language: SupportLanguage): SupportAdvisory {
  if (symptomOf(transcript) || advisory.citedEvidence.length || !['SELF_HELP', 'READ_ONLY_CHECKS'].includes(advisory.disposition)) return advisory;
  return {
    ...advisory, disposition: 'NEEDS_CLARIFICATION', answer: vagueAnswer[language], readOnlyChecks: [], hypotheses: [],
    clarifyingQuestion: advisory.clarifyingQuestion ?? vagueQuestion[language],
  };
}
