/**
 * Deterministic (offline) advisor used as the default provider and as the fallback when
 * Gemini is unavailable. It wraps the existing policy-governed ticket evaluation and adds
 * grounded citations, one clarifying question at a time and bilingual wording.
 */
import {
  detectSupportLanguage,
  readOnlyChecks,
  sanitizeForModel,
  type AIFailureCode,
  type AIRuntimeMetadata,
  type Citation,
  type ConversationOutcome,
  type ConversationRequest,
  type KnowledgeArticleLike,
  type KnowledgeEvidence,
  type ReadOnlyCheckId,
  type SupportDisposition,
  type SupportLanguage,
  type TicketTriageRequest,
  type TriageDecisionShape,
  type TriageOutcome,
} from '../../shared/src/ai-orchestrator-contract.ts';
import { canonicalSymptomTerms, withCanonicalSymptoms } from '../../shared/src/support-lexicon.ts';

export const deterministicPromptVersion = 'deterministic-policy-v1';

type Evaluate<D extends TriageDecisionShape> = (params: {
  title: string; description: string; categorySlug: string; sbuCode: string; knowledgeBase: KnowledgeArticleLike[];
}) => D;

export function citationsFor(evidence: KnowledgeEvidence[], aliases?: string[]): Citation[] {
  return evidence.filter(item => !aliases || aliases.includes(item.alias))
    .map(({ articleId, version, title, excerpt }) => ({ articleId, version, title, excerpt }));
}

export function runtimeMetadata(provider: string, model: string, language: SupportLanguage, citations: Citation[],
  extra: Partial<AIRuntimeMetadata> = {}): AIRuntimeMetadata {
  return {
    provider, model, modelVersion: null, promptVersion: deterministicPromptVersion, fallback: false, fallbackReason: null,
    rejectedFields: [], attempts: 0, usage: null, estimatedCostMicroUsd: null, latencyMs: 0, cached: false,
    grounded: citations.length > 0, citedArticleVersions: citations.map(({ articleId, version }) => ({ articleId, version })),
    language, ...extra,
  };
}

const checksByTerm: Array<[string, ReadOnlyCheckId[]]> = [
  ['vpn', ['CHECK_VPN_STATUS', 'CAPTURE_ERROR_MESSAGE']],
  ['dns', ['CHECK_DNS_RESOLUTION', 'CHECK_NETWORK_LINK']],
  ['wifi', ['CHECK_NETWORK_LINK', 'CHECK_DNS_RESOLUTION']],
  ['internet', ['CHECK_NETWORK_LINK', 'CHECK_DNS_RESOLUTION']],
  ['network', ['CHECK_NETWORK_LINK']],
  ['outlook', ['CHECK_OUTLOOK_PROFILE', 'RESTART_APPLICATION']],
  ['email', ['CHECK_OUTLOOK_PROFILE', 'CAPTURE_ERROR_MESSAGE']],
  ['printer', ['CHECK_PRINTER_QUEUE', 'CAPTURE_ERROR_MESSAGE']],
  ['disk', ['CHECK_DISK_SPACE']],
  ['slow', ['RESTART_APPLICATION', 'CHECK_DISK_SPACE']],
];

export function checksFor(text: string): ReadOnlyCheckId[] {
  const terms = canonicalSymptomTerms(text);
  const ids = checksByTerm.filter(([term]) => terms.includes(term)).flatMap(([, ids]) => ids);
  return [...new Set(ids.length ? ids : ['CAPTURE_ERROR_MESSAGE' as const])].slice(0, 3);
}

export function renderChecks(ids: ReadOnlyCheckId[], language: SupportLanguage) {
  return ids.map(id => ({ id, instruction: language === 'bn' ? readOnlyChecks[id].bn : readOnlyChecks[id].en }));
}

const questions: Record<SupportLanguage, string[]> = {
  en: [
    'Which application or device is affected, and what exactly do you see on the screen?',
    'When did this start, and is it only you or are colleagues affected too?',
    'What is the exact error message, if any?',
  ],
  bn: [
    'কোন অ্যাপ বা ডিভাইসে সমস্যা হচ্ছে, আর স্ক্রিনে ঠিক কী দেখাচ্ছে?',
    'সমস্যাটি কখন শুরু হয়েছে, আর শুধু আপনার নাকি সহকর্মীদেরও হচ্ছে?',
    'কোনো ত্রুটি বার্তা দেখালে সেটি হুবহু কী লেখা আছে?',
  ],
  banglish: [
    'Kon app ba device-e shomossha hocche, ar screen-e thik ki dekhacche?',
    'Shomossha kobe theke shuru hoyeche, shudhu apnar naki colleague-derou hocche?',
    'Kono error message dekhale sheta hubohu ki lekha ache?',
  ],
};

const phrases: Record<SupportLanguage, Record<'escalate' | 'cto' | 'checks' | 'selfHelp' | 'security' | 'abstain', string>> = {
  en: {
    escalate: 'This needs a person from IT Support. I have noted what you told me so they can pick it up quickly.',
    cto: 'This looks like an urgent problem affecting the business. IT Support should handle it now and involve the CTO.',
    checks: 'Here are a few safe checks you can do while IT Support is available if needed:',
    selfHelp: 'This approved guide should help:',
    security: 'For safety, commands and permission changes cannot be requested through chat. IT Support will review this.',
    abstain: 'I do not have approved guidance for this yet, so I will not guess. IT Support can help you directly.',
  },
  bn: {
    escalate: 'এটির জন্য আইটি সাপোর্টের একজন কর্মীর সাহায্য দরকার। আপনি যা জানিয়েছেন তা নোট করা হয়েছে।',
    cto: 'এটি জরুরি ও ব্যবসায় প্রভাব ফেলছে বলে মনে হচ্ছে। আইটি সাপোর্ট এখনই দেখবে এবং প্রয়োজনে সিটিওকে জানাবে।',
    checks: 'এর মধ্যে আপনি নিরাপদে এই বিষয়গুলো দেখে নিতে পারেন:',
    selfHelp: 'এই অনুমোদিত নির্দেশিকাটি কাজে লাগবে:',
    security: 'নিরাপত্তার জন্য চ্যাটের মাধ্যমে কমান্ড বা অনুমতির পরিবর্তন করা যায় না। আইটি সাপোর্ট বিষয়টি দেখবে।',
    abstain: 'এ বিষয়ে আমার কাছে এখনো অনুমোদিত নির্দেশিকা নেই, তাই অনুমান করব না। আইটি সাপোর্ট সরাসরি সাহায্য করবে।',
  },
  banglish: {
    escalate: 'Eta IT Support-er ekjon manush dekhbe. Apni ja bolechen ta note kora hoyeche.',
    cto: 'Eta urgent ar business-e effect korche mone hocche. IT Support ekhoni dekhbe ar dorkar hole CTO-ke janabe.',
    checks: 'Ei fanke apni nirapode ei jinish gulo check korte paren:',
    selfHelp: 'Ei approved guide-ta kaje lagbe:',
    security: 'Nirapottar jonno chat diye command ba permission change kora jay na. IT Support eta review korbe.',
    abstain: 'Ei bishoye amar kache approved guide nei, tai guess korbo na. IT Support shorasori help korbe.',
  },
};

const severityRank = { LOW: 0, MEDIUM: 1, HIGH: 2, CRITICAL: 3 } as const;

export function deterministicTriage<D extends TriageDecisionShape>(evaluate: Evaluate<D>, provider: string, model: string,
  request: TicketTriageRequest, reason: AIFailureCode | null = null, started = Date.now()): TriageOutcome<D> {
  const decision = evaluate({
    title: request.title, description: request.description, categorySlug: request.categorySlug,
    sbuCode: request.sbuCode, knowledgeBase: request.knowledgeBase,
  });
  const language = detectSupportLanguage(request.title + ' ' + request.description);
  const citations = decision.policyDecision === 'BLOCKED_BY_POLICY' ? [] : citationsFor(request.evidence).slice(0, 2);
  return {
    decision, advisory: null, citations, followUpQuestion: null,
    runtime: runtimeMetadata(provider, model, language, citations, {
      fallback: reason !== null, fallbackReason: reason, latencyMs: Date.now() - started,
    }),
  };
}

/** One plain line of the requester's own live device numbers (from enrolled-device telemetry), or ''. */
function deviceLine(diagnostics: ConversationRequest['diagnostics'], language: string) {
  const facts = diagnostics?.find(item => item.source === 'enrolled-device-telemetry')?.facts;
  if (!facts) return '';
  const parts = [
    facts.memoryUsedPercent !== null && facts.memoryUsedPercent !== undefined ? `memory ${facts.memoryUsedPercent}% used` : '',
    facts.swapUsedPercent !== null && facts.swapUsedPercent !== undefined ? `swap ${facts.swapUsedPercent}% used` : '',
    facts.cpuUtilizationPercent !== null && facts.cpuUtilizationPercent !== undefined ? `CPU ${facts.cpuUtilizationPercent}%` : '',
    facts.diskWorstUsedPercent !== null && facts.diskWorstUsedPercent !== undefined ? `fullest disk ${facts.diskWorstUsedPercent}% used` : '',
  ].filter(Boolean).join(', ');
  if (!parts) return '';
  return language === 'bn' ? `আপনার ডিভাইসের সর্বশেষ মাপ: ${parts}।\n` : language === 'banglish' ? `Apnar device er latest reading: ${parts}.\n` : `Your device's latest readings: ${parts}.\n`;
}

export function deterministicConversation<D extends TriageDecisionShape>(evaluate: Evaluate<D>, provider: string, model: string,
  request: ConversationRequest, reason: AIFailureCode | null = null, started = Date.now()): ConversationOutcome {
  const userTurns = [...request.history.filter(turn => turn.role === 'user').map(turn => turn.text), request.message];
  const transcript = sanitizeForModel(userTurns.join('\n'), 6000);
  const language = detectSupportLanguage(request.message);
  const decision = evaluate({
    title: sanitizeForModel(request.message, 200), description: withCanonicalSymptoms(transcript),
    categorySlug: request.categoryHint ?? 'general', sbuCode: request.sbuCode, knowledgeBase: [],
  });
  // Generic words ("broken", "error", "not working") say something is wrong but not what.
  const generic = new Set(['broken', 'error', 'not working', 'not sending', 'not receiving', 'urgent', 'forgot', 'slow', 'cannot connect', 'locked']);
  const terms = canonicalSymptomTerms(transcript).filter(term => !generic.has(term));
  const askedBefore = request.history.filter(turn => turn.role === 'assistant' && /[?？]\s*$/.test(turn.text.trim())).length;
  const vague = terms.length === 0 && transcript.split(/\s+/).length < 12;
  const facts = request.diagnostics?.flatMap(item => Object.entries(item.facts).slice(0, 3)
    .map(([key, value]) => `${item.source}: ${key} = ${String(value)}`.slice(0, 200))).slice(0, 5) ?? [];

  let disposition: SupportDisposition;
  let severity = decision.recommendedSeverity;
  let target: 'IT' | 'CTO' | null = null;
  if (decision.policyDecision === 'BLOCKED_BY_POLICY') { disposition = 'ESCALATE_IT'; target = 'IT'; }
  else if (decision.recommendedSeverity === 'CRITICAL') { disposition = 'ESCALATE_CTO'; target = 'CTO'; }
  else if (decision.policyDecision === 'REQUIRES_HUMAN_APPROVAL' || severityRank[severity] >= severityRank.HIGH) {
    disposition = 'ESCALATE_IT'; target = 'IT';
  } else if (decision.policyDecision === 'ALLOWED_LOW_RISK') disposition = request.evidence.length ? 'SELF_HELP' : 'READ_ONLY_CHECKS';
  else if (vague && askedBefore < 3) disposition = 'NEEDS_CLARIFICATION';
  else if (request.evidence.length && terms.length) disposition = 'SELF_HELP';
  // A proactive device alert with the device's own measurements and a matching approved guide is answerable.
  else if (request.evidence.some(item => item.articleId.startsWith('kb-proactive-')) || (request.evidence.length &&
    request.diagnostics?.some(item => item.source === 'enrolled-device-telemetry'))) disposition = 'SELF_HELP';
  else if (terms.length) disposition = 'READ_ONLY_CHECKS';
  else { disposition = 'ABSTAIN'; target = 'IT'; }
  if (disposition === 'READ_ONLY_CHECKS' && decision.escalateToIT) target = 'IT';

  const citations = disposition === 'SELF_HELP' ? citationsFor(request.evidence).slice(0, 2) : [];
  const checks = ['SELF_HELP', 'READ_ONLY_CHECKS'].includes(disposition) ? renderChecks(checksFor(transcript), language) : [];
  const words = phrases[language];
  const question = disposition === 'NEEDS_CLARIFICATION' ? questions[language][Math.min(askedBefore, 2)] : null;
  const answer = decision.policyDecision === 'BLOCKED_BY_POLICY' ? words.security
    : disposition === 'ESCALATE_CTO' ? words.cto
    : disposition === 'ESCALATE_IT' ? (language === 'en' || language === 'bn') && decision.suggestedResponse ? decision.suggestedResponse : words.escalate
    : disposition === 'SELF_HELP' ? `${deviceLine(request.diagnostics, language)}${words.selfHelp} ${citations.map(item => item.title).join('; ')}.\n${citations[0]?.excerpt ?? ''}`.trim()
    : disposition === 'READ_ONLY_CHECKS' ? words.checks
    : disposition === 'NEEDS_CLARIFICATION' ? question!
    : words.abstain;
  if (disposition === 'ESCALATE_CTO') severity = 'CRITICAL';

  return {
    answer: sanitizeForModel(answer, 1600), disposition, severity, confirmedFacts: facts, hypotheses: [],
    followUpQuestion: question, recommendedChecks: checks,
    escalate: target !== null, escalationTarget: target, abstained: disposition === 'ABSTAIN',
    repairAuthorized: false, citations,
    runtime: runtimeMetadata(provider, model, language, citations, {
      fallback: reason !== null, fallbackReason: reason, latencyMs: Date.now() - started,
    }),
  };
}
