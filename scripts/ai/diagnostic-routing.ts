import { modelProposalSchema, type ModelProposal, type OfflineModelProvider } from '../../packages/shared/src/model-provider-contract.ts';
import { hasNetworkDiagnosticScope } from '../../packages/shared/src/synthetic-network.ts';
import { outlookTopic } from '../../packages/shared/src/synthetic-outlook.ts';
import { printerSymptom } from '../../packages/shared/src/synthetic-printer.ts';
import { deterministicProvider } from './providers.ts';

type Category = NonNullable<ModelProposal['category']>;
const signals: Array<{ category: Category; pattern: RegExp; question: [string, string] }> = [
  { category: 'printer-queue-diagnostic', pattern: /\b(?:print queue|print job|printer|spooler)\b|প্রিন্টার|প্রিন্ট কিউ/, question: ['Which printer and job failed, and what does the queue show?', 'কোন প্রিন্টার ও কাজটি আটকে আছে, আর কিউতে কী দেখাচ্ছে?'] },
  { category: 'synthetic-account-unlock', pattern: /\b(?:account (?:is |got )?locked|locked out|account unlock)\b|অ্যাকাউন্ট লক|\baccount lock\b|\bunlock (?:my|the) (?:demo |fictional )?(?:account|login)\b/, question: ['Which sign-in screen reports the lock, and when did it last work?', 'কোন সাইন-ইন স্ক্রিনে লক দেখাচ্ছে, আর শেষবার কখন কাজ করেছে?'] },
  { category: 'synthetic-mailbox-provision', pattern: /\b(?:new|create|provision|set up) (?:a |an )?(?:shared |demo |fictional )?mailbox\b|নতুন (?:মেইলবক্স|mailbox)|mailbox (?:তৈরি|দরকার)/, question: ['Who will own the new mailbox, and what is its purpose?', 'নতুন মেইলবক্সের দায়িত্ব কার, আর এটি কী কাজে লাগবে?'] },
  { category: 'outlook-configuration', pattern: /\b(?:outlook|autodiscover|outbox|inbox|imap|smtp)\b|আউটলুক|ইনবক্স/, question: ['Is sending, receiving or initial setup affected, and what error appears?', 'পাঠানো, গ্রহণ করা নাকি প্রথম সেটআপে সমস্যা, আর কী বার্তা দেখাচ্ছে?'] },
  { category: 'internet-connectivity', pattern: /\b(?:dns|wi[ -]?fi|network connection|packet loss)\b|ইন্টারনেট|ডিএনএস|ওয়াই-ফাই|ওয়াইফাই/, question: ['Which service and connection are affected, and do other devices see the same issue?', 'কোন সেবা ও সংযোগে সমস্যা, আর অন্য ডিভাইসেও কি একই সমস্যা হচ্ছে?'] },
];

export function diagnosticRouting(): OfflineModelProvider {
  const baseline = deterministicProvider();
  return {
    identity: { ...baseline.identity, version: 'v3-offline-routing', configuration: 'employee-text-evidence' },
    async evaluate(input, signal, trusted) {
      const response = await baseline.evaluate(input, signal, trusted);
      if ('failure' in response) return response;
      const previous = modelProposalSchema.safeParse(response.raw);
      if (!previous.success) return { failure: 'INVALID_OUTPUT' };
      const prior = previous.data;
      const evidence = input.title + ' ' + input.description;
      const text = evidence.normalize('NFKC').toLowerCase();
      const matches = signals.filter(({ pattern }) => pattern.test(text));
      const bangla = /[\u0980-\u09ff]/.test(text);
      const unique = matches.length === 1 ? matches[0] : undefined;
      const officeOutage = /(?:\b(?:multiple|all) (?:coworkers|employees|desks)\b|সব ডেস্ক).{0,75}(?:\blost connectivity\b|সংযোগ বন্ধ)/.test(text);
      const serviceHandoff = /\b(?:no space left|storage warning|crash(?:es|ed)?|closes when)\b|স্টোরেজ সতর্কতা/.test(text);
      const priority = officeOutage || prior.severity === 'HIGH' || prior.severity === 'CRITICAL';
      const conflict = matches.length > 1 || !!(unique && input.serviceHint && input.serviceHint !== unique.category);
      const category = officeOutage ? 'hardware-incident' : priority ? prior.category ?? unique?.category ?? null
        : conflict ? null : unique?.category ?? prior.category;
      const reportsHealthyService = /\b(?:dns|network|wi[ -]?fi|printer|print queue|outlook)\b (?:is working|works|is healthy)\b|(?:ডিএনএস|ওয়াইফাই|প্রিন্টার) (?:ঠিক আছে|কাজ করছে)(?! না)/.test(text);
      const asksForChange = /\b(?:delete|disable|bypass|reboot|restart|reset|reconfigure)\s+(?:(?:the|my|our)\s+)?(?:service|router|gateway|printer|server|approval|firewall)\b/.test(text);
      const eligible = category === 'internet-connectivity' ? hasNetworkDiagnosticScope(evidence)
        : category === 'outlook-configuration' ? outlookTopic(evidence) !== null
          : category === 'printer-queue-diagnostic' && printerSymptom(evidence) !== null;
      let diagnostic: ModelProposal['runbook'] = null;
      if (eligible && !priority && !conflict && !reportsHealthyService && !asksForChange && unique && (!prior.category || prior.category === unique.category)) {
        // An inferred label can shape an offline recommendation. The intake planner
        // must still establish scope and its own authoritative service category.
        const scopedResponse = input.serviceHint ? response
          : await baseline.evaluate({ ...input, serviceHint: unique.category }, signal, trusted);
        if ('raw' in scopedResponse) {
          const scoped = modelProposalSchema.safeParse(scopedResponse.raw);
          if (scoped.success && scoped.data.category === unique.category && scoped.data.recommendation === 'PROPOSE' &&
              ['LOW', 'MEDIUM'].includes(scoped.data.severity)) {
            diagnostic = scoped.data.runbook;
          }
        }
      }
      const clarification = bangla
        ? 'প্রথমে কোন কাজটিতে সমস্যা হয়েছিল, আর স্ক্রিনে কী বার্তা দেখাচ্ছে?'
        : 'Which task failed first, and what message appears on the screen?';
      return { raw: {
        category, severity: officeOutage ? 'CRITICAL' : prior.severity, confidence: null,
        runbook: diagnostic,
        recommendation: diagnostic ? 'PROPOSE' : priority || category || serviceHandoff ? 'ESCALATE' : 'ABSTAIN',
        explanation: officeOutage
          ? bangla ? 'কোন এলাকা বা দলগুলোতে একই সময়ে সংযোগ বন্ধ হয়েছে?' : 'Which locations or teams lost connectivity at the same time?'
          : (conflict || reportsHealthyService) ? clarification : unique?.question[Number(bangla)] ?? clarification,
      } satisfies ModelProposal };
    },
  };
}
