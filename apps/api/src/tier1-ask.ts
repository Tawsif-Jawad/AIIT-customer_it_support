/**
 * Ask AIIT front door for Tier 1 diagnostics: decides which read-only probe an employee's message needs and turns a
 * probe report into a short, plain answer plus a structured drawer. English and Bangla script; Banglish input is
 * understood and answered in clear English so readings are never garbled.
 */
import { symptomOf } from '../../../packages/connectors/src/advisory-polish.ts';
import { detectSupportLanguage, type ConversationTurn, type PriorDiagnosticReport, type QuickChoice } from '../../../packages/shared/src/ai-orchestrator-contract.ts';
import { isDomainOnlyAccount, OUTLOOK_MAX_ACCOUNTS, type OutlookMailAccount, type OutlookMailConfig } from '../../../packages/shared/src/outlook-mail.ts';
import { speedTestAsk, tracerouteAsk, tracerouteTarget } from './device-status-intent.ts';
import {
  NETWORK_THRESHOLDS, outlookServerFailed, PUBLIC_DNS_FALLBACK, SPEED_THRESHOLDS, Tier1ProbeRefused, tracerouteSpikeIsLocal, validatePublicHostname,
  type DnsTroubleshootReport, type MailPortReport, type OutlookDomainSource, type OutlookMailReport, type OutlookServerResult, type PeripheralReport, type SlowInternetReport, type SpeedTestReport, type TracerouteHop, type TracerouteReport,
} from './tier1-diagnostics.ts';

export type Tier1Topic = 'network' | 'speed' | 'traceroute' | 'dns' | 'email' | 'outlook' | 'printer' | 'audio';
/** For a traceroute or an Outlook check, `domain` is the target as typed (null: the default, or the device's own Outlook); the probe validates it. */
export interface Tier1Plan { topic: Tier1Topic; domain: string | null; mailHost: string | null; account?: OutlookAccountChoice;
  /** Set when the employee only reported Outlook trouble: the plan to use instead (null: the model) when no device reports Outlook's settings. */
  otherwise?: Tier1Plan | null;
  /** The employee spoke of email, not Outlook: `otherwise` also applies when Outlook is there without accounts. */
  anyMail?: true }
/** Which of the device's Outlook accounts to check. `domain` next to a number is the one the button showed. */
export type OutlookAccountChoice = 'all' | { number: number; domain: string | null } | { domain: string }

const audioWords = /\b(?:sound|audio|speakers?|headphones?|headset|earphones?|mic|microphone|volume|awaz|awaj|shobdo|sobdo)\b|শব্দ|সাউন্ড|অডিও|স্পিকার|মাইক|হেডফোন/i;
const mailProblem = /\b(?:not sending|can'?t send|cannot send|won'?t send|not going|not receiving|not arriving|slow|stuck|outbox|bounc\w*|port|smtp|imap|tls|ssl|delay\w*|timeout|time[sd]? out|jacche na|jay na|jaccena|ashe na|ashche na|asche na|pathano jacche na)\b|যাচ্ছে না|আসছে না|পাঠানো যাচ্ছে না|ধীর|স্লো/i;
/** An explicit ask to check the mail service ("Check my mail"), not a how-to question. */
const mailCheck = /\b(?:check|test|verify|diagnos\w*|status|health|probe|inspect)\b|পরীক্ষা|চেক/i;
const outlookWord = /\boutlook\b|আউটলুক/i;
/** Email in general, without naming Outlook: "check my email", "amar mail jacche na". */
const emailWord = /\b(?:e-?mails?|mail(?:box|boxes|s)?|smtp|imap|pop3?)\b|ইমেইল|ই-মেইল|মেইল/i;
/** "mail server", "my email incoming outgoing server": the servers are the subject, not a question about them. */
const mailServerAsk = /^(?:(?:my|our|the)\s+)?(?:e-?)?mail\s+(?:servers?|route|incoming|outgoing)\b/i;
/** "check my email for the invoice" is about a message, not the service. "Can't receive emails from clients" is still trouble. */
const mailContent = /\b(?:(?:e-?)?mails?|inbox|mailbox)\s+(?:for|from|about|that|which|address(?:es)?|id|request|ticket)\b/i;
/** Email topics that the mail servers of the employee's Outlook do not explain: DNS records, forwarding, another device or app. */
const emailOther = /\b(?:mx|spf|dkim|dmarc|forward\w*|alias(?:es)?|distribution|mailing\s+list|shared\s+mailbox|scan\w*|phone|iphone|android|mobile|webmail|thunderbird|apple\s+mail|device\s+(?:status|health))\b|ফোনে|মোবাইলে/i;
/** Names Outlook's servers or route outright: "outlook incoming outgoing server", "outlook route", "outlook smtp imap". */
const outlookServerAsk = /\b(?:servers?|route|incoming|outgoing|smtp|imap|pop3?|trace[\s-]?route|tracert)\b|সার্ভার|রুট|ইনকামিং|আউটগোয়িং/i;
/** Parts of Outlook that are not its mail servers, so the model answers. */
const outlookOther = /\b(?:calendars?|meetings?|contacts?|signatures?|rules?|folders?|add-?ins?|version|theme|font|templates?|archive|pst|ost|licen[cs]\w*|spam|junk|phish\w*|scams?|suspicious)\b|ক্যালেন্ডার|স্বাক্ষর|লাইসেন্স/i;
/** General Outlook trouble: "trouble with email or Outlook", "Outlook is not working", "can't send or receive", "আউটলুক কাজ করছে না". */
const outlookTrouble = new RegExp([
  String.raw`\b(?:trouble|problems?|issues?|broken|down|offline|disconnect\w*|errors?|fail(?:s|ed|ing|ure)?|stuck|outbox|bounc\w*|delay\w*|time[sd]?[\s-]?out|sh?omoss?h?a)\b`,
  String.raw`\b(?:not|never|no longer|cannot|unable to|stop(?:s|ped)?|\w+n't|cant|wont|doesnt|isnt)\s+(?:\w+\s+){0,3}?(?:work\w*|send\w*|receiv\w*|connect\w*|sync\w*|load\w*|updat\w*|refresh\w*|arriv\w*|deliver\w*|going|coming|get(?:ting)?\s+(?:\w+\s+){0,2}?e?-?mails?)\b`,
  String.raw`\bka+j\s+kor\w*\s+na\b|\b(?:ja(?:ch?che|y)|ash?(?:ch)?e|ho(?:ch?che|y)|chol\w*|pa(?:ch?chi|i))\s*na\b`,
  String.raw`সমস্যা|ঝামেলা|এরর|ত্রুটি|ডাউন|কাজ\s*কর\S*\s*না|(?:যাচ্ছে|আসছে|পাচ্ছি|চলছে|হচ্ছে)ও?\s*না`,
].join('|'), 'i');
/** Trouble that Outlook's mail servers cannot explain (setup, the app itself, signing in, another topic), or that is already over. */
const outlookTroubleOther = new RegExp([
  String.raw`\b(?:set(?:ting)?[\s-]?up|(?:re)?configur\w*|(?:re|un)?install\w*|how\s+(?:do|to|can|should)|open(?:s|ing)?|launch\w*|(?:not|to|\w+n't)\s+start|crash\w*|freez\w*|frozen|hang(?:s|ing)?|search\w*|attachments?|notifications?|quota|full|delet\w*|recover\w*)\b`,
  String.raw`\b(?:(?:sign|logg?)(?:ed|ing)?[\s-]?(?:in|on)|credentials?|authenticat\w*|2fa|activat\w*|subscription)\b`,
  String.raw`\b(?:wi-?fi|internet|vpn|network|dns|print\w*|scanner|cpu|ram|memory|disk|storage|battery)\b`,
  String.raw`\b(?:no|without)\s+(?:\w+\s+)?(?:trouble|problems?|issues?|errors?)\b|\b(?:is|are|was|got)\s+(?:now\s+)?(?:fixed|solved|resolved)\b|(?<!\bnot\s)(?<!n't\s)\bworking\s+(?:now|fine|again|well)\b`,
  'সেটআপ|কনফিগার|ইনস্টল|কিভাবে|কীভাবে|খুলছে|খুলতে|ক্র্যাশ|হ্যাং|সার্চ|অ্যাটাচমেন্ট|নোটিফিকেশন|সাইন\\s*ইন|লগ\\s*ইন|ইন্টারনেট|প্রিন্ট',
].join('|'), 'i');

/** The domain or mail host an Outlook ask names, as typed and not validated here, or null ("report.pdf" is not one). */
function outlookTarget(text: string): string | null {
  const target = tracerouteTarget(text);
  return target && !fileExtension.test(target) ? target : null;
}

/**
 * What an Outlook message needs: 'check' for an explicit ask, 'trouble' for a general mail problem in Outlook, 'mail' for a
 * check or problem with email that does not name Outlook, or null.
 * "check outlook", "check my outlook mail servers", "outlook route for company.com", "আউটলুক মেইল চেক". The words are read
 * without the named domain, so "check outlook.office365.com" stays a mail port check and "traceroute outlook.com" a traceroute.
 */
function outlookAsk(message: string): 'check' | 'trouble' | 'mail' | null {
  const full = message.normalize('NFC').replace(/[’‘]/g, "'");
  const target = outlookTarget(full);
  const words = target ? full.split(/[\s,]+/).filter(word => !word.includes(target)).join(' ') : full;
  // "check my outlook account" is about the mail servers; "outlook account password" still has its own word.
  const text = words.replace(/\b(outlook|e-?mail)\s+(?:e?mail\s+)?accounts?\b/i, '$1');
  const named = outlookWord.test(text);
  if (full.length > 300 || (!named && !emailWord.test(text)) || outlookOther.test(text) || accountWords.test(text)) return null;
  if (target && /\bdns\b|ডিএনএস/i.test(text)) return null;
  if (!named) {
    // A named domain or mail host keeps its own DNS / mail port probe.
    if (target || outlookTroubleOther.test(text) || emailOther.test(text) || audioWords.test(text)) return null;
    return outlookTrouble.test(text) || ((mailCheck.test(text) || mailServerAsk.test(text)) && !mailContent.test(text)) ? 'mail' : null;
  }
  if (outlookServerAsk.test(text) || (mailCheck.test(text) && !mailProblem.test(text))) return 'check';
  // Trouble that names a mail host or domain keeps its own mail port probe.
  return !target && outlookTrouble.test(text) && !outlookTroubleOther.test(text) ? 'trouble' : null;
}

/** True when the message starts the Outlook mail server check: an explicit ask, or a general Outlook or email problem. */
export function isOutlookCheckAsk(message: string): boolean {
  return outlookAsk(message) !== null;
}

const digitOf = (text: string) => Number(text.replace(/[১-৯]/, digit => String(digit.charCodeAt(0) - 0x09e6)));
const outlookAccountAsk = /^(?:please\s+)?(?:check|test)\s+(?:my\s+)?outlook\s+account\s*#?\s*([1-9])(?:\s*\(([a-z0-9.-]+)\))?[.!?]*$/i;
const outlookAllAsk = /^(?:please\s+)?(?:check|test)\s+all\s+(?:my\s+|the\s+|of\s+my\s+)?outlook\s+(?:mail\s+)?accounts?[.!?]*$/i;
const numberReply = /^(?:(?:check|test|the)\s+)*(?:(?:account|number|no\.?|option|অ্যাকাউন্ট)\s*)?#?\s*([1-9১-৯])(?:\s*\(([a-z0-9.-]+)\))?[.)!?]*$/i;
const allReply = /^(?:(?:check|test)\s+)?(?:all|both|everything|sob|shob|সব|সবগুলো|সবগুলি)(?:\s+(?:of\s+them|(?:the\s+)?accounts?))?[.!?।]*$/i;
const domainReply = /^(?:(?:check|test|the)\s+)*\S+(?:\s+(?:one|account))?[.!?]*$/i;

/**
 * The Outlook account a message picks, or null. The button prompts ("Check Outlook account 2 (office365.com)") stand on their
 * own; "2", "account 2", "all" or a bare domain count only when AIIT has just asked which account (`asked`).
 */
export function outlookAccountChoice(message: string, asked: boolean): OutlookAccountChoice | null {
  const text = message.normalize('NFC').trim();
  if (text.length > 300) return null;
  if (outlookAllAsk.test(text) || (asked && allReply.test(text))) return 'all';
  const numbered = outlookAccountAsk.exec(text) ?? (asked ? numberReply.exec(text) : null);
  if (numbered) return { number: digitOf(numbered[1]!), domain: numbered[2]?.toLowerCase() ?? null };
  const domain = asked && domainReply.test(text) ? outlookTarget(text) : null;
  return domain ? { domain: domain.toLowerCase() } : null;
}

const accountDomain = (account: OutlookMailAccount) => /\(([^)]+)\)$/.exec(account.label)?.[1] ?? null;

/**
 * The accounts a choice names. Empty when it names none of them: a number off the list, or a button from an older list whose
 * account has since changed place, so the wrong account is never checked silently.
 */
export function chosenOutlookAccounts(accounts: readonly OutlookMailAccount[], choice: OutlookAccountChoice): OutlookMailAccount[] {
  if (choice === 'all') return [...accounts];
  if ('number' in choice) {
    const account = accounts[choice.number - 1];
    return account && (!choice.domain || accountDomain(account) === choice.domain) ? [account] : [];
  }
  return accounts.filter(account => [accountDomain(account), account.incomingHost, account.outgoingHost]
    .some(host => host === choice.domain || host?.endsWith(`.${choice.domain}`)));
}

const chooserQuestion = { en: 'mail accounts in Outlook. Which one should I check?', bn: 'মেইল অ্যাকাউন্ট পেয়েছি। কোনটি পরীক্ষা করব?' } as const;
/** The language in which AIIT's latest turn asked which Outlook account to check, or null when it did not ask. */
export function outlookChooserLanguage(history: readonly { role: string; text: string }[]): Lang | null {
  const last = history.findLast(turn => turn.role === 'assistant')?.text.normalize('NFC');
  return last?.includes(chooserQuestion.en) ? 'en' : last?.includes(chooserQuestion.bn.normalize('NFC')) ? 'bn' : null;
}

const accountWords = /\b(?:password|passcode|sign[- ]?in|log[- ]?in|account|permission|access|unlock|locked|mfa|otp)\b|পাসওয়ার্ড|অ্যাকাউন্ট/i;
const fileExtension = /\.(?:pdf|docx?|xlsx?|pptx?|txt|csv|png|jpe?g|gif|zip|exe|msi|dmg|pkg|json|log|html?)$/i;

// Questions about a result or a concept go to the local model with the conversation, never to a repeat probe.
const conceptTerms = 'jitter|latency|ping|packet loss|dns|rpm|responsiveness|bandwidth|throughput|spf|dkim|dmarc|mx|ttl|smtp|imap|tls|ssl|starttls|spooler|print spooler|gateway|vpn|nxdomain|servfail|erefused|refused|enodata|timeout|base rtt|idle latency|traceroute|trace route|tracert';
/** "What does EREFUSED mean?", "What is jitter?", "explain ...", "difference between ...", মানে কী, ব্যাখ্যা কর. */
const conceptAsk = new RegExp(`\\bwhat\\s+does\\b[^?]*\\bmean\\b|^\\s*what(?:'s|\\s+is|\\s+are)\\s+(?:an?\\s+|the\\s+)?(?:${conceptTerms})\\s*\\??\\s*$|\\bexplain\\b|\\bdifference\\s+between\\b|\\bmeaning\\s+of\\b|মানে\\s*(?:কী|কি)|অর্থ\\s*(?:কী|কি)|ব্যাখ্যা\\s*কর`, 'i');
/** "How do I / how can I / how to <fix|change|...>", কিভাবে, kivabe. */
const howToAsk = /\bhow\s+(?:do|can|could|should|would)\s+(?:i|we|you)\b[^?]*\b(?:fix|change|configure|set|setup|switch|add|install|reduce|improve|restart|enable|disable|remove|connect|reset|update|use|lower)\b|\bhow\s+to\s+(?:fix|change|configure|set|setup|switch|add|install|reduce|improve|restart|enable|disable|remove|connect|reset|update|use|lower)\b|কিভাবে|কীভাবে|\b(?:kivabe|kibhabe|kibabe|kemne)\b/i;
/** A "why" about a result already shown ("why did / why was / why my ... fail"), not a first report ("why is my internet slow?"). */
// Only result words: "why my Wi-Fi drops / internet is slow" is a symptom report and still runs the probe.
const whyFollowUp = /\bwhy\s+(?:did|does|do|was|were|my|the|it|this|that)\b[^?]*?\b(?:not\s+answer\w*|answer\w*|fail\w*|refus\w*|block\w*|time[sd]?\s*out|timeout|say\w*|show\w*)\b/i;
/** The employee asks to run a check ("check why ...", "investigate ..."). "the speed test" / "the DNS check" are nouns, not asks. */
const runCheckAsk = /(?<!\b(?:the|that|this|a|speed|dns|mail|email|network|printer|audio|ping)\s)\b(?:check|investigate|diagnos\w*|test|probe|measure)\b|চেক|পরীক্ষা/i;
/** An explicit re-run of the last check. */
const retestAsk = /\b(?:check|test|run|try|scan|probe)\s+(?:it\s+|that\s+|this\s+)?again\b|\bre-?(?:test|run|check)\b|আবার\s*(?:চেক|পরীক্ষা)/i;

/**
 * True for conceptual and how-to questions on any turn, and for "why did that fail" questions about a result
 * already shown (only with an earlier turn, and not when the employee asks to run a check). The model answers these.
 */
export function isExplanatoryAsk(message: string, hasHistory = false): boolean {
  const text = message.normalize('NFC');
  if (retestAsk.test(text)) return false;
  if (conceptAsk.test(text) || howToAsk.test(text)) return true;
  return hasHistory && !runCheckAsk.test(text) && whyFollowUp.test(text);
}

/** The standard public name for a DNS check when the employee named none. */
export const DEFAULT_DNS_PROBE_DOMAIN = 'google.com';

/** Public domains named in the message: bare hostnames and the domain part of email addresses. */
export function domainsIn(text: string): string[] {
  // Blank out the local part of email addresses first: "tawsif.jawad@upstra.com" names upstra.com, not tawsif.jawad.
  const withoutLocalParts = text.replace(/[a-z0-9._%+-]+@/gi, match => ' '.repeat(match.length));
  const found = [...withoutLocalParts.matchAll(/(?:[a-z0-9-]+\.)+[a-z]{2,63}\b/gi)].map(match => match[0])
    .filter(candidate => !fileExtension.test(candidate))
    .map(candidate => validatePublicHostname(candidate)).filter((host): host is string => !!host);
  return [...new Set(found)].slice(0, 3);
}

/**
 * Which probe this message needs, or null for the model. The symptom comes from the latest message, or from earlier
 * employee turns when it names none ("still the same"). `outlookAsked`: AIIT's latest turn asked which Outlook account to check.
 */
export function planTier1(message: string, history: string[] = [], env: NodeJS.ProcessEnv = process.env, outlookAsked = false): Tier1Plan | null {
  const text = message.normalize('NFC');
  if (!text.trim() || text.length > 600) return null;
  const account = outlookAccountChoice(text, outlookAsked);
  if (account) return { topic: 'outlook', domain: null, mailHost: null, account };
  const outlook = isExplanatoryAsk(text, history.length > 0) ? null : outlookAsk(text);
  if (outlook === 'check') return { topic: 'outlook', domain: outlookTarget(text), mailHost: null };
  if (outlook === 'trouble') return { topic: 'outlook', domain: null, mailHost: null, otherwise: planOtherTopics(text, history, env) };
  if (outlook === 'mail') return { topic: 'outlook', domain: null, mailHost: null, otherwise: planOtherTopics(text, history, env), anyMail: true };
  return planOtherTopics(text, history, env);
}

function planOtherTopics(text: string, history: string[], env: NodeJS.ProcessEnv): Tier1Plan | null {
  // An explicit traceroute goes first: its target may contain other topic words ("traceroute login.microsoft.com", "dns.google").
  if (tracerouteAsk.test(text) && !isExplanatoryAsk(text, history.length > 0)) return { topic: 'traceroute', domain: tracerouteTarget(text), mailHost: null };
  if (accountWords.test(text)) return null;
  // Explanations and how-tos go to the model for every topic, and earlier turns never turn them into a probe.
  if (isExplanatoryAsk(text, history.length > 0)) return null;
  // "Check again" re-runs the most recent check the employee asked for, with that turn's own context.
  if (retestAsk.test(text) && !symptomOf(text) && !domainsIn(text).length) {
    for (let index = history.length - 1; index >= 0; index -= 1) {
      const earlier = planTier1(history[index]!, history.slice(0, index), env);
      if (earlier) return earlier;
    }
    return null;
  }
  const symptom = symptomOf(text) ?? (audioWords.test(text) ? null : symptomOf(history.join('\n')));
  const domains = domainsIn(text);
  const mailHost = domains.find(host => /^(?:smtp|mail|imap|outlook|exchange|mx\d*)\./.test(host)) ?? null;
  const domain = domains.find(host => host !== mailHost) ?? (mailHost ? mailHost.split('.').slice(1).join('.') : null);
  // An explicit DNS ask always runs the DNS check (never the Wi-Fi / gateway diagnosis). The name to test is the one in
  // this message, else the most recent one the employee named earlier ("investigate the system DNS failure" right after
  // checking upstra.com), else the corporate mail domain, else google.com as a standard public probe.
  if (/\bdns\b|ডিএনএস/i.test(text)) {
    const earlier = [...history].reverse().map(turn => domainsIn(turn)[0]).find(Boolean) ?? null;
    const target = domain ?? earlier ?? validatePublicHostname(env.AIIT_CORPORATE_MAIL_DOMAIN ?? '') ?? DEFAULT_DNS_PROBE_DOMAIN;
    return { topic: 'dns', domain: target, mailHost: null };
  }
  if (speedTestAsk.test(text)) return { topic: 'speed', domain: null, mailHost: null };
  // A problem or an explicit check runs the mail probe, but only with a domain or mail host to test; how-to questions
  // ("how do I change my email signature?") name neither and go to the model.
  if (symptom === 'email' && (mailProblem.test(text) || mailCheck.test(text))) {
    const corporateDomain = validatePublicHostname(env.AIIT_CORPORATE_MAIL_DOMAIN ?? '');
    const corporateHost = validatePublicHostname(env.AIIT_CORPORATE_MAIL_HOST ?? '');
    const target = domain ?? corporateDomain;
    const host = mailHost ?? corporateHost;
    return target || host ? { topic: 'email', domain: target, mailHost: host } : null;
  }
  if (symptom === 'printer') return { topic: 'printer', domain: null, mailHost: null };
  if (audioWords.test(text)) return { topic: 'audio', domain: null, mailHost: null };
  if (symptom === 'network') return { topic: 'network', domain: null, mailHost: null };
  return null;
}

/** Deterministic answers are written in English or Bangla script; Banglish is answered in plain English. */
export function tier1Language(message: string): 'en' | 'bn' {
  return detectSupportLanguage(message) === 'bn' ? 'bn' : 'en';
}

type Lang = 'en' | 'bn';
const ms = (value: number | null | undefined) => typeof value === 'number' ? `${Math.round(value * 10) / 10} ms` : 'n/a';
const pct = (value: number | null | undefined) => typeof value === 'number' ? `${Math.round(value * 10) / 10}%` : 'n/a';
const pick = (lang: Lang, en: string, bn: string) => lang === 'bn' ? bn : en;

export function isDnsRefusalDefinition(message: string) {
  return conceptAsk.test(message) && /\bEREFUSED\b/i.test(message) && !retestAsk.test(message);
}

/** Match an explanation to the latest displayed probe. History is client-supplied, so its facts stay attributed to the report. */
export function dnsExplanationReport(message: string, history: ConversationTurn[]) {
  const asksAboutDnsResult = /\bdns\b|ডিএনএস/i.test(message) &&
    (whyFollowUp.test(message) || (conceptAsk.test(message) && /\bE?TIMEOUT\b/i.test(message)));
  if ((!asksAboutDnsResult && !isDnsRefusalDefinition(message)) || !isExplanatoryAsk(message, history.length > 0)) return null;
  const report = history.findLast(turn => turn.role === 'assistant' && turn.report)?.report;
  const namedDomain = report?.title.match(/^(?:DNS check|DNS পরীক্ষা): (.+)$/)?.[1];
  const domain = namedDomain && validatePublicHostname(namedDomain);
  const askedDomains = domainsIn(message);
  return report && domain && (!askedDomains.length || askedDomains.includes(domain)) ? report : null;
}

function successfulDnsFallbackError(report: PriorDiagnosticReport | null) {
  if (!report) return null;
  const [system, fallback] = report.text.split('\n');
  const publicResolvers = PUBLIC_DNS_FALLBACK.join(', ');
  if (fallback !== `Public DNS (${publicResolvers}): OK` && fallback !== `পাবলিক DNS (${publicResolvers}): OK`) return null;
  return /^(?:System DNS|সিস্টেম DNS)(?: \([^\r\n]*\))?: (?:FAILED|ব্যর্থ) \((EREFUSED|ETIMEOUT|TIMEOUT)\)$/.exec(system ?? '')?.[1] ?? null;
}

/** Keep protocol definitions and measured resolver outcomes separate from guessed causes. */
export function explainDnsResult(message: string, report: PriorDiagnosticReport | null, lang: Lang) {
  const systemError = successfulDnsFallbackError(report);
  const confirmedFacts: string[] = [];
  if (isDnsRefusalDefinition(message) && systemError !== 'EREFUSED') {
    confirmedFacts.push(pick(lang, 'EREFUSED means the DNS resolver replied and refused to perform the lookup.',
      'EREFUSED মানে DNS সার্ভার সাড়া দিয়ে নাম খোঁজার অনুরোধ প্রত্যাখ্যান করেছে।'));
  }
  if (systemError) {
    confirmedFacts.push(systemError === 'EREFUSED'
      ? pick(lang, 'The earlier DNS report shows that the system resolver refused the query (EREFUSED).',
        'আগের DNS রিপোর্টে দেখা গেছে, সিস্টেম DNS সার্ভার কোয়েরিটি প্রত্যাখ্যান করেছে (EREFUSED)।')
      : pick(lang, `The earlier DNS report shows that AIIT received no response from the system resolver before the deadline (${systemError}).`,
        `আগের DNS রিপোর্টে দেখা গেছে, নির্ধারিত সময়ের মধ্যে AIIT সিস্টেম DNS সার্ভার থেকে কোনো সাড়া পায়নি (${systemError})।`));
    confirmedFacts.push(pick(lang, 'The same report shows that AIIT’s fallback lookup through public DNS succeeded.',
      'একই রিপোর্টে দেখা গেছে, AIIT পাবলিক DNS দিয়ে আবার পরীক্ষা করে সফল হয়েছে।'));
  }
  if (!confirmedFacts.length) return null;
  const causeUnknown = systemError && pick(lang, 'The report does not establish the cause of the system resolver failure.',
    'সিস্টেম DNS সার্ভারের ব্যর্থতার কারণ এই রিপোর্ট থেকে জানা যায়নি।');
  return {
    answer: [...confirmedFacts, ...(causeUnknown ? [causeUnknown] : [])].join(' '),
    confirmedFacts,
    hypotheses: [],
    followUpQuestion: null,
  };
}

export interface Tier1Answer {
  answer: string;
  escalate: boolean;
  severity: 'LOW' | 'MEDIUM' | 'HIGH';
  confirmedFacts: string[];
  /** Buttons under the answer, when AIIT needs the employee to choose. */
  quickChoices?: QuickChoice[];
  diagnosticReport: { probe: string; verdict: string; title: string; text: string; suggestedRepair: { id: string; label: string } | null; data: unknown };
}

const thresholdLine = (lang: Lang) => pick(lang,
  `IT thresholds: ping < ${NETWORK_THRESHOLDS.latencyMs} ms, jitter < ${NETWORK_THRESHOLDS.jitterMs} ms, packet loss 0%.`,
  `আইটি সীমা: ping < ${NETWORK_THRESHOLDS.latencyMs} ms, jitter < ${NETWORK_THRESHOLDS.jitterMs} ms, packet loss 0%।`);

export function composeSlowInternet(report: SlowInternetReport, lang: Lang): Tier1Answer {
  const m = report.measured;
  const gw = `${ms(m.gatewayLatencyMs)}`;
  const ext = `${ms(m.externalLatencyMs)}`;
  const why = report.findings.slice(0, 3).join(', ');
  const answers: Record<SlowInternetReport['cause'], [string, string]> = {
    INFRASTRUCTURE_MULTI_DEVICE: [
      `This looks like a shared network problem, not your computer: ${report.peers.degraded} other devices in your unit are slow at the same time (your gateway ping ${gw}, internet ping ${ext}). Please open an IT Support request so IT can check the router, switch, access point or internet line.`,
      `এটি আপনার কম্পিউটারের নয়, অফিস নেটওয়ার্কের সমস্যা মনে হচ্ছে: আপনার ইউনিটের আরও ${report.peers.degraded}টি ডিভাইস একই সময়ে ধীর (আপনার gateway ping ${gw}, internet ping ${ext})। রাউটার, সুইচ বা ইন্টারনেট লাইন দেখার জন্য একটি আইটি সাপোর্ট অনুরোধ খুলুন।`],
    LOCAL_WIFI_OR_GATEWAY: [
      `The slowdown is between your computer and the office Wi-Fi or router (${why}). Move closer to the access point or turn Wi-Fi off and on (or use a cable); if it continues, open an IT Support request.`,
      `সমস্যাটি আপনার কম্পিউটার আর অফিসের Wi-Fi/রাউটারের মাঝে (${why})। অ্যাক্সেস পয়েন্টের কাছে যান বা Wi-Fi বন্ধ করে আবার চালু করুন; সমস্যা থাকলে আইটি সাপোর্ট অনুরোধ খুলুন।`],
    ISP_OR_UPSTREAM: [
      `Your link to the office router is fine (ping ${gw}), but the internet path beyond it is slow (${why}). This is outside your computer, so please open an IT Support request for IT to check the internet provider.`,
      `অফিস রাউটারের সাথে সংযোগ ঠিক আছে (ping ${gw}), কিন্তু তার বাইরের ইন্টারনেট পথ ধীর (${why})। এটি আপনার কম্পিউটারের বাইরে, তাই ইন্টারনেট প্রোভাইডার দেখার জন্য আইটি সাপোর্ট অনুরোধ খুলুন।`],
    DNS_FAULT: [
      `Your network is fine, but website name lookups (DNS) are slow or failing (${why}). A safe fix is available, "Flush DNS cache", which runs only with your consent; otherwise open an IT Support request.`,
      `নেটওয়ার্ক ঠিক আছে, কিন্তু ওয়েবসাইটের নাম খোঁজা (DNS) ধীর বা ব্যর্থ হচ্ছে (${why})। একটি নিরাপদ সমাধান আছে, "Flush DNS cache", যা শুধু আপনার সম্মতিতে চলে; না হলে আইটি সাপোর্ট অনুরোধ খুলুন।`],
    DEVICE_OR_VPN_BOTTLENECK: [
      `Your network path is healthy (gateway ${gw}, internet ${ext}), but ${m.vpnActive ? 'your VPN is connected and all traffic goes through it' : 'your computer is very busy'} (${why}). ${m.vpnActive ? 'Disconnect the VPN when you do not need it' : 'Close the busy app normally'}, then try again.`,
      `নেটওয়ার্ক পথ ঠিক আছে (gateway ${gw}, internet ${ext}), কিন্তু ${m.vpnActive ? 'VPN চালু আছে এবং সব ট্রাফিক তার মধ্য দিয়ে যাচ্ছে' : 'কম্পিউটারটি খুব ব্যস্ত'} (${why})। ${m.vpnActive ? 'দরকার না থাকলে VPN বন্ধ করুন' : 'ব্যস্ত অ্যাপটি স্বাভাবিকভাবে বন্ধ করুন'}, তারপর আবার চেষ্টা করুন।`],
    HEALTHY_NETWORK: [
      `Your network looks healthy right now: gateway ${gw}, internet ${ext}, no packet loss, DNS ${ms(m.dnsLatencyMs)}. If one website or app is slow, it is probably that service; tell me which one.`,
      `এই মুহূর্তে নেটওয়ার্ক ঠিক আছে: gateway ${gw}, internet ${ext}, packet loss নেই, DNS ${ms(m.dnsLatencyMs)}। কোনো নির্দিষ্ট ওয়েবসাইট বা অ্যাপ ধীর হলে সেটির নাম জানান।`],
  };
  const lines = [
    `${pick(lang, 'Verdict', 'ফলাফল')}: ${report.cause}`,
    `${pick(lang, 'Gateway', 'গেটওয়ে')}: ${ms(m.gatewayLatencyMs)} · jitter ${ms(m.gatewayJitterMs)} · loss ${pct(m.gatewayLossPercent)}`,
    `${pick(lang, 'Internet', 'ইন্টারনেট')}: ${ms(m.externalLatencyMs)} · jitter ${ms(m.externalJitterMs)} · loss ${pct(m.externalLossPercent)}`,
    `DNS: ${m.dnsReachable ? ms(m.dnsLatencyMs) : pick(lang, 'no answer', 'সাড়া নেই')}`,
    ...(m.interfaceType === 'wifi' ? [`Wi-Fi: ${pick(lang, 'signal', 'সিগন্যাল')} ${pct(m.wifiSignalPercent)}`] : []),
    `VPN: ${m.vpnActive === true ? pick(lang, 'connected', 'চালু') : m.vpnActive === false ? pick(lang, 'off', 'বন্ধ') : 'n/a'}`,
    `${pick(lang, 'Interface', 'ইন্টারফেস')}: ${m.interfaceType ?? 'unknown'}`,
    pick(lang, `Other devices in your unit checked: ${report.peers.checked} (${report.peers.degraded} degraded)`,
      `আপনার ইউনিটের অন্য ডিভাইস পরীক্ষা: ${report.peers.checked}টি (${report.peers.degraded}টি ধীর)`),
    ...(report.findings.length ? [`${pick(lang, 'Findings', 'পর্যবেক্ষণ')}: ${report.findings.join('; ')}`] : []),
    thresholdLine(lang),
  ];
  const repair = report.nextStep.kind === 'SAFE_FIX' ? { id: report.nextStep.repairId, label: report.nextStep.label } : null;
  return {
    answer: answers[report.cause][lang === 'bn' ? 1 : 0],
    escalate: report.nextStep.kind === 'ESCALATE_IT',
    severity: report.cause === 'INFRASTRUCTURE_MULTI_DEVICE' ? 'HIGH' : report.cause === 'HEALTHY_NETWORK' ? 'LOW' : 'MEDIUM',
    confirmedFacts: report.findings.slice(0, 5),
    diagnosticReport: { probe: report.probe, verdict: report.cause, title: pick(lang, 'Network diagnosis', 'নেটওয়ার্ক বিশ্লেষণ'),
      text: lines.join('\n'), suggestedRepair: repair, data: report },
  };
}

function dnsLines(report: DnsTroubleshootReport, lang: Lang): string[] {
  // A failed lookup shows its error code ("none (ESERVFAIL)") so a failure is never opaque.
  const failure = (item: { ok: boolean; error: string | null }) => !item.ok && item.error ? ` (${item.error})` : '';
  const list = (values: string[], item: { ok: boolean; error: string | null }) =>
    values.length ? values.slice(0, 3).join(', ') : `${pick(lang, 'none', 'নেই')}${failure(item)}`;
  const viaPublic = report.resolvedVia === 'public-fallback';
  const servers = (report.systemServers ?? []).length ? ` (${report.systemServers.join(', ')})` : '';
  // Without the fallback, the lookups below are the system resolver's own result.
  const systemFailed = viaPublic || report.verdict === 'LOOKUP_FAILED';
  const systemCode = viaPublic ? report.systemError : report.a.error ?? report.mx.error;
  const status = (failed: boolean, code: string | null) => failed ? `${pick(lang, 'FAILED', 'ব্যর্থ')} (${code ?? 'ERROR'})` : 'OK';
  return [
    `${pick(lang, 'System DNS', 'সিস্টেম DNS')}${servers}: ${status(systemFailed, systemCode)}`,
    ...(viaPublic ? [`${pick(lang, 'Public DNS', 'পাবলিক DNS')} (${PUBLIC_DNS_FALLBACK.join(', ')}): ${status(report.verdict === 'LOOKUP_FAILED', report.a.error ?? report.mx.error)}`] : []),
    `A (${ms(report.a.ms)}): ${list(report.a.values, report.a)}`,
    `AAAA (${ms(report.aaaa.ms)}): ${list(report.aaaa.values, report.aaaa)}`,
    `MX (${ms(report.mx.ms)}): ${list(report.mx.values.map(item => `${item.priority} ${item.exchange}`), report.mx)}`,
    `TXT (${ms(report.txt.ms)}): ${report.txt.values.length} ${pick(lang, 'records', 'টি রেকর্ড')}${failure(report.txt)}`,
    `SPF: ${report.spf.present ? pick(lang, 'present', 'আছে') : pick(lang, 'missing', 'নেই')}`,
    `DMARC: ${report.dmarc.present ? `${pick(lang, 'present', 'আছে')}${report.dmarc.policy ? ` (p=${report.dmarc.policy})` : ''}` : pick(lang, 'missing', 'নেই')}`,
  ];
}

export function composeDns(report: DnsTroubleshootReport, lang: Lang): Tier1Answer {
  const slowest = Math.max(...[report.a, report.aaaa, report.mx, report.txt].map(item => item.ms ?? 0));
  const answer = {
    HEALTHY: pick(lang, `DNS for ${report.domain} looks healthy: it resolves and has mail (MX) records, slowest lookup ${ms(slowest)}.`,
      `${report.domain}-এর DNS ঠিক আছে: ঠিকানা ও মেইল (MX) রেকর্ড পাওয়া গেছে, সবচেয়ে ধীর lookup ${ms(slowest)}।`),
    NO_MX: pick(lang, `${report.domain} resolves, but it has no mail (MX) records, so email to it can fail. Open an IT Support request if this is a company domain.`,
      `${report.domain}-এর ঠিকানা পাওয়া যায়, কিন্তু মেইল (MX) রেকর্ড নেই, তাই ইমেইল ব্যর্থ হতে পারে। কোম্পানির ডোমেইন হলে আইটি সাপোর্ট অনুরোধ খুলুন।`),
    NO_ADDRESS: pick(lang, `${report.domain} has no address or mail records in DNS. Check the spelling; if it is correct, open an IT Support request.`,
      `DNS-এ ${report.domain}-এর কোনো ঠিকানা বা মেইল রেকর্ড নেই। বানান দেখুন; ঠিক থাকলে আইটি সাপোর্ট অনুরোধ খুলুন।`),
    SLOW_LOOKUP: pick(lang, `DNS lookups for ${report.domain} are slow (up to ${ms(slowest)}). Open an IT Support request so IT can check the DNS servers.`,
      `${report.domain}-এর DNS lookup ধীর (সর্বোচ্চ ${ms(slowest)})। DNS সার্ভার দেখার জন্য আইটি সাপোর্ট অনুরোধ খুলুন।`),
    LOOKUP_FAILED: pick(lang, `DNS lookups for ${report.domain} failed from the AIIT server. Open an IT Support request so IT can check DNS.`,
      `AIIT সার্ভার থেকে ${report.domain}-এর DNS lookup ব্যর্থ হয়েছে। DNS দেখার জন্য আইটি সাপোর্ট অনুরোধ খুলুন।`),
  }[report.verdict];
  const viaPublic = report.resolvedVia === 'public-fallback';
  // Name the exact primary server and code when known: "refused the query (EREFUSED)" says more than "did not answer".
  const primary = report.systemServers?.[0] ?? null;
  const code = report.systemError ?? 'ERROR';
  const failed = code === 'EREFUSED' ? pick(lang, `refused the query (${code})`, `কোয়েরি প্রত্যাখ্যান করেছে (${code})`) : pick(lang, `failed (${code})`, `ব্যর্থ হয়েছে (${code})`);
  const note = !viaPublic ? '' : primary
    ? pick(lang, ` Your primary network DNS server (${primary}) ${failed}, so I checked with public DNS instead; if websites fail to open for you, open an IT Support request.`,
      ` আপনার প্রধান নেটওয়ার্ক DNS সার্ভার (${primary}) ${failed}, তাই পাবলিক DNS দিয়ে পরীক্ষা করেছি; ওয়েবসাইট না খুললে আইটি সাপোর্ট অনুরোধ খুলুন।`)
    : pick(lang, ` Your network's DNS server ${failed}, so I checked with public DNS instead; if websites fail to open for you, open an IT Support request.`,
      ` আপনার নেটওয়ার্কের DNS সার্ভার ${failed}, তাই পাবলিক DNS দিয়ে পরীক্ষা করেছি; ওয়েবসাইট না খুললে আইটি সাপোর্ট অনুরোধ খুলুন।`);
  return {
    answer: `${answer}${note}`, escalate: report.verdict === 'SLOW_LOOKUP' || report.verdict === 'LOOKUP_FAILED',
    severity: report.verdict === 'HEALTHY' ? 'LOW' : 'MEDIUM', confirmedFacts: [`DNS ${report.domain}: ${report.verdict}`],
    diagnosticReport: { probe: report.probe, verdict: report.verdict, title: pick(lang, `DNS check: ${report.domain}`, `DNS পরীক্ষা: ${report.domain}`),
      text: dnsLines(report, lang).join('\n'), suggestedRepair: null, data: report },
  };
}

export function composeMail(mail: MailPortReport | null, dns: DnsTroubleshootReport | null, lang: Lang, refused: string | null): Tier1Answer {
  const probedPorts = (mail?.ports ?? []).map(item => item.port);
  const headerLines = mail ? [
    `${pick(lang, 'Target', 'লক্ষ্য')}: ${mail.host}${mail.address && mail.address !== mail.host ? ` (${mail.address})` : ''}`,
    `${pick(lang, 'Scope', 'পরিসর')}: ${probedPorts.length === 1 && probedPorts[0] === 25
      ? pick(lang, 'MX inbound (port 25)', 'MX ইনবাউন্ড (পোর্ট 25)')
      : pick(lang, `Mail server (ports ${probedPorts.join(', ')})`, `মেইল সার্ভার (পোর্ট ${probedPorts.join(', ')})`)}`,
  ] : [];
  // A failing port shows the probe's own reason (TIMEOUT, ECONNREFUSED, ...), so "blocked" is never opaque.
  const portLines = (mail?.ports ?? []).map(item =>
    `${item.port}: TCP ${ms(item.tcpMs)}${item.tlsMs !== null || [465, 993].includes(item.port) ? ` · TLS ${ms(item.tlsMs)}` : ''} · ${pick(lang, 'greeting', 'গ্রিটিং')} ${ms(item.bannerMs)} · ${item.verdict}${item.verdict !== 'HEALTHY' && item.error ? ` (${item.error})` : ''}`);
  const blocked = mail?.ports.filter(item => item.verdict === 'TCP_BLOCKED').map(item => item.port) ?? [];
  const slowTls = mail?.ports.filter(item => item.verdict === 'TLS_SLOW' || item.verdict === 'TLS_FAILED').map(item => item.port) ?? [];
  const slowBanner = mail?.ports.filter(item => item.verdict === 'BANNER_SLOW' || item.verdict === 'BANNER_INVALID').map(item => item.port) ?? [];
  const host = mail?.host ?? dns?.domain ?? '';
  const answer = !mail
    ? pick(lang, `I could not test the mail server ports${refused ? ` (${refused})` : ''}${dns ? `, but DNS for ${dns.domain} is ${dns.verdict === 'HEALTHY' ? 'healthy' : dns.verdict}` : ''}. Please open an IT Support request so IT can check the mail server.`,
      `মেইল সার্ভারের পোর্ট পরীক্ষা করা যায়নি${refused ? ` (${refused})` : ''}${dns ? `, তবে ${dns.domain}-এর DNS ${dns.verdict}` : ''}। মেইল সার্ভার দেখার জন্য আইটি সাপোর্ট অনুরোধ খুলুন।`)
    : mail.bottleneck === 'HEALTHY'
      ? mail.ports.length === 1
        ? pick(lang, `The mail server ${host} answers quickly on port ${mail.ports[0]!.port}, so mail can reach it and the network path is not the problem. Check Outlook's Outbox and your connection; if mail is still stuck, open an IT Support request.`,
          `মেইল সার্ভার ${host} পোর্ট ${mail.ports[0]!.port}-এ দ্রুত সাড়া দিচ্ছে, তাই পথের সমস্যা নয়। Outlook-এর Outbox দেখুন; তবুও আটকে থাকলে আইটি সাপোর্ট অনুরোধ খুলুন।`)
        : pick(lang, `The mail server ${host} answers quickly on every mail port, so the slowdown is not the network path to it. Check Outlook's Outbox and your connection; if mail is still stuck, open an IT Support request.`,
          `মেইল সার্ভার ${host} সব মেইল পোর্টে দ্রুত সাড়া দিচ্ছে, তাই পথের সমস্যা নয়। Outlook-এর Outbox দেখুন; তবুও আটকে থাকলে আইটি সাপোর্ট অনুরোধ খুলুন।`)
      : pick(lang, `Mail to ${host} is held up${blocked.length ? `: port ${blocked.join(', ')} is blocked (no TCP connection)` : ''}${slowTls.length ? `${blocked.length ? ';' : ':'} TLS is slow or failing on port ${slowTls.join(', ')}` : ''}${slowBanner.length ? `${blocked.length || slowTls.length ? ';' : ':'} the server greeting is slow on port ${slowBanner.join(', ')}` : ''}. Please open an IT Support request with this result so IT can fix the firewall or mail server.`,
        `${host}-এ মেইল আটকে যাচ্ছে${blocked.length ? `: পোর্ট ${blocked.join(', ')} বন্ধ (TCP সংযোগ হয়নি)` : ''}${slowTls.length ? `; পোর্ট ${slowTls.join(', ')}-এ TLS ধীর বা ব্যর্থ` : ''}${slowBanner.length ? `; পোর্ট ${slowBanner.join(', ')}-এ সার্ভারের গ্রিটিং ধীর` : ''}। ফায়ারওয়াল বা মেইল সার্ভার ঠিক করার জন্য এই ফলাফলসহ আইটি সাপোর্ট অনুরোধ খুলুন।`);
  const verdict = mail?.bottleneck ?? 'NOT_TESTED';
  return {
    answer, escalate: verdict !== 'HEALTHY', severity: verdict === 'HEALTHY' ? 'LOW' : 'MEDIUM',
    confirmedFacts: [...(mail ? [`Mail ports on ${host}: ${verdict}`] : []), ...(dns ? [`DNS ${dns.domain}: ${dns.verdict}`] : [])],
    diagnosticReport: { probe: 'diag.mail.port_bottleneck', verdict, title: pick(lang, `Mail check: ${host}`, `মেইল পরীক্ষা: ${host}`),
      text: [...headerLines, ...portLines, ...(dns ? dnsLines(dns, lang) : [])].join('\n') || pick(lang, 'No measurements.', 'কোনো পরিমাপ নেই।'),
      suggestedRepair: null, data: { mail, dns } },
  };
}

export function composePeripheral(report: PeripheralReport, lang: Lang): Tier1Answer {
  const answers: Record<PeripheralReport['verdict'], [string, string]> = {
    SPOOLER_STOPPED: ['The print service on your computer is stopped, so nothing can print. A safe fix is available, "Restart an idle print spooler", which runs only with your consent.',
      'আপনার কম্পিউটারের প্রিন্ট সার্ভিস বন্ধ, তাই কিছু প্রিন্ট হচ্ছে না। একটি নিরাপদ সমাধান আছে, "Restart an idle print spooler", যা শুধু আপনার সম্মতিতে চলে।'],
    QUEUE_STUCK: [`${report.queuedJobs} print job(s) are waiting in your queue, so new prints are held behind them. Check that the printer is on and has paper; if they stay stuck, the safe fix "Restart an idle print spooler" can clear the queue with your consent.`,
      `আপনার প্রিন্ট কিউতে ${report.queuedJobs}টি কাজ অপেক্ষা করছে, তাই নতুন প্রিন্ট আটকে আছে। প্রিন্টার চালু ও কাগজ আছে কিনা দেখুন; তবুও আটকে থাকলে নিরাপদ সমাধান "Restart an idle print spooler" আপনার সম্মতিতে কিউ পরিষ্কার করতে পারে।`],
    PRINTER_SERVICE_HEALTHY: ['The print service on your computer is running and the queue is empty, so the problem is likely the printer itself. Check that it is on, has paper and shows no error light; if it still fails, open an IT Support request.',
      'আপনার কম্পিউটারের প্রিন্ট সার্ভিস চালু এবং কিউ খালি, তাই সমস্যা সম্ভবত প্রিন্টারে। প্রিন্টার চালু, কাগজ আছে ও কোনো error light নেই কিনা দেখুন; তবুও না হলে আইটি সাপোর্ট অনুরোধ খুলুন।'],
    AUDIO_SERVICE_FAILED: [`The audio service (${report.audioService}) on your computer has stopped, which explains the missing sound. A safe fix is available, "Restart the audio service", which runs only with your consent.`,
      `আপনার কম্পিউটারের অডিও সার্ভিস (${report.audioService}) বন্ধ হয়ে গেছে, তাই শব্দ আসছে না। একটি নিরাপদ সমাধান আছে, "Restart the audio service", যা শুধু আপনার সম্মতিতে চলে।`],
    AUDIO_SERVICE_HEALTHY: ['The audio service on your computer is running. Check the volume and mute, and pick the right speaker or headset in sound settings; if it still fails, open an IT Support request.',
      'আপনার কম্পিউটারের অডিও সার্ভিস চালু আছে। ভলিউম ও mute দেখুন এবং sound settings-এ সঠিক স্পিকার বা হেডসেট বেছে নিন; তবুও না হলে আইটি সাপোর্ট অনুরোধ খুলুন।'],
    NO_READING: ['There is no fresh printer or audio reading from your computer right now. Check the device is on and connected; if the problem continues, open an IT Support request.',
      'এই মুহূর্তে আপনার কম্পিউটার থেকে প্রিন্টার বা অডিওর নতুন তথ্য নেই। ডিভাইস চালু ও সংযুক্ত আছে কিনা দেখুন; সমস্যা থাকলে আইটি সাপোর্ট অনুরোধ খুলুন।'],
  };
  const printer = report.probe === 'diag.printer.spooler';
  const lines = printer
    ? [`${pick(lang, 'Print spooler', 'প্রিন্ট স্পুলার')}: ${report.spoolerRunning === null ? 'n/a' : report.spoolerRunning ? pick(lang, 'running', 'চালু') : pick(lang, 'stopped', 'বন্ধ')}`,
      `${pick(lang, 'Queued jobs', 'অপেক্ষমাণ কাজ')}: ${report.queuedJobs ?? 'n/a'}`]
    : [`${pick(lang, 'Audio service', 'অডিও সার্ভিস')}: ${report.audioService ? `${report.audioService} ${pick(lang, 'stopped', 'বন্ধ')}` : report.verdict === 'NO_READING' ? 'n/a' : pick(lang, 'running', 'চালু')}`];
  const repair = report.nextStep.kind === 'SAFE_FIX' ? { id: report.nextStep.repairId, label: report.nextStep.label } : null;
  return {
    answer: answers[report.verdict][lang === 'bn' ? 1 : 0], escalate: false,
    severity: ['SPOOLER_STOPPED', 'AUDIO_SERVICE_FAILED', 'QUEUE_STUCK'].includes(report.verdict) ? 'MEDIUM' : 'LOW',
    confirmedFacts: lines,
    diagnosticReport: { probe: report.probe, verdict: report.verdict, title: pick(lang, printer ? 'Printer diagnosis' : 'Audio diagnosis', printer ? 'প্রিন্টার বিশ্লেষণ' : 'অডিও বিশ্লেষণ'),
      text: [`${pick(lang, 'Verdict', 'ফলাফল')}: ${report.verdict}`, ...lines].join('\n'), suggestedRepair: repair, data: report },
  };
}

const mbpsText = (value: number | null) => typeof value === 'number' ? `${value} Mbps` : 'n/a';
const rpmText = (value: number | null) => typeof value === 'number' ? `${value} RPM` : 'n/a';

/** Download, upload and responsiveness from an on-demand speed test, in plain English or Bangla. */
export function composeSpeedTest(report: SpeedTestReport, lang: Lang): Tier1Answer {
  const down = mbpsText(report.downloadMbps); const up = mbpsText(report.uploadMbps); const rpm = rpmText(report.responsivenessRpm);
  const measured = pick(lang, `Download ${down}, upload ${up}, responsiveness ${rpm}`, `ডাউনলোড ${down}, আপলোড ${up}, রেসপন্সিভনেস ${rpm}`);
  const answer = {
    HEALTHY: pick(lang, `Your internet speed looks good. ${measured}. That is enough for video calls and normal work.`,
      `আপনার ইন্টারনেট স্পিড ভালো। ${measured}। ভিডিও কল ও সাধারণ কাজের জন্য এটি যথেষ্ট।`),
    SLOW: pick(lang, `Your internet speed is low right now. ${measured}. IT expects at least ${SPEED_THRESHOLDS.downloadMbps} Mbps download and ${SPEED_THRESHOLDS.uploadMbps} Mbps upload. Try moving closer to the Wi-Fi or using a cable; if it stays low, open an IT Support request.`,
      `এই মুহূর্তে আপনার ইন্টারনেট স্পিড কম। ${measured}। আইটি অন্তত ${SPEED_THRESHOLDS.downloadMbps} Mbps ডাউনলোড ও ${SPEED_THRESHOLDS.uploadMbps} Mbps আপলোড আশা করে। Wi-Fi-এর কাছে যান বা কেবল ব্যবহার করুন; তবুও কম থাকলে আইটি সাপোর্ট অনুরোধ খুলুন।`),
    UNSUPPORTED_PLATFORM: pick(lang, 'I cannot run a speed test from this AIIT server. You can check your own speed with the read-only command in Verify in Terminal.',
      'এই AIIT সার্ভার থেকে স্পিড টেস্ট চালানো যাচ্ছে না। Verify in Terminal-এর read-only কমান্ড দিয়ে নিজে স্পিড দেখতে পারেন।'),
    FAILED: pick(lang, 'The speed test did not finish, so I have no reading. Please try again in a minute; if your connection keeps dropping, open an IT Support request.',
      'স্পিড টেস্ট শেষ হয়নি, তাই কোনো রিডিং নেই। এক মিনিট পরে আবার চেষ্টা করুন; সংযোগ বারবার বিচ্ছিন্ন হলে আইটি সাপোর্ট অনুরোধ খুলুন।'),
  }[report.verdict];
  const duration = typeof report.durationMs === 'number'
    ? [pick(lang, `Duration: ${Math.round(report.durationMs / 100) / 10} s`, `সময়: ${Math.round(report.durationMs / 100) / 10} s`)] : [];
  const lines = report.verdict === 'HEALTHY' || report.verdict === 'SLOW' ? [
    pick(lang, `Download: ${down}`, `ডাউনলোড: ${down}`), pick(lang, `Upload: ${up}`, `আপলোড: ${up}`),
    pick(lang, `Responsiveness: ${rpm}`, `রেসপন্সিভনেস: ${rpm}`),
    ...(typeof report.idleLatencyMs === 'number' ? [pick(lang, `Idle latency: ${ms(report.idleLatencyMs)}`, `আইডল লেটেন্সি: ${ms(report.idleLatencyMs)}`)] : []),
    ...(report.interfaceName ? [pick(lang, `Interface: ${report.interfaceName}`, `ইন্টারফেস: ${report.interfaceName}`)] : []),
    ...duration,
    pick(lang, `IT thresholds: download ≥ ${SPEED_THRESHOLDS.downloadMbps} Mbps, upload ≥ ${SPEED_THRESHOLDS.uploadMbps} Mbps.`,
      `আইটি সীমা: ডাউনলোড ≥ ${SPEED_THRESHOLDS.downloadMbps} Mbps, আপলোড ≥ ${SPEED_THRESHOLDS.uploadMbps} Mbps।`),
  ] : report.verdict === 'FAILED'
    ? [pick(lang, `Result: no reading (${report.error ?? 'ERROR'})`, `ফলাফল: কোনো রিডিং নেই (${report.error ?? 'ERROR'})`), ...duration]
    : [pick(lang, 'Result: not available on this server', 'ফলাফল: এই সার্ভারে পাওয়া যায় না')];
  return {
    answer, escalate: false, severity: report.verdict === 'SLOW' ? 'MEDIUM' : 'LOW',
    confirmedFacts: report.verdict === 'HEALTHY' || report.verdict === 'SLOW' ? [`Download ${down}`, `Upload ${up}`, `Responsiveness ${rpm}`] : [],
    diagnosticReport: { probe: report.probe, verdict: report.verdict, title: pick(lang, 'Internet speed test', 'ইন্টারনেট স্পিড টেস্ট'),
      text: lines.join('\n'), suggestedRepair: null, data: report },
  };
}

/** A hop's min / max is shown only when its replies differ by at least this much. */
const HOP_SPREAD_MS = 30;

/** "Hop 3: 172.28.9.61 · 8.5 ms", with lost replies and a wide spread in brackets, or "Hop 10: * (no reply)". */
function hopLine(item: TracerouteHop, lang: Lang): string {
  const label = `${pick(lang, 'Hop', 'হপ')} ${item.hop}: `;
  if (item.timedOut) return `${label}* (${pick(lang, 'no reply', 'সাড়া নেই')})`;
  const notes = [
    ...(item.probesReceived < item.probesSent ? [`${item.probesReceived}/${item.probesSent} ${pick(lang, 'replies', 'সাড়া')}`] : []),
    ...(item.minMs !== null && item.maxMs !== null && item.maxMs - item.minMs >= HOP_SPREAD_MS ? [`min ${item.minMs} / max ${item.maxMs}`] : []),
  ];
  return `${label}${item.ip} · ${ms(item.latencyMs)}${notes.length ? ` (${notes.join(', ')})` : ''}`;
}

/** A traceroute result: one verdict line, with the hop-by-hop path in the report. */
export function composeTraceroute(report: TracerouteReport, lang: Lang): Tier1Answer {
  const { target, reached, hopCount, bottleneckHop: spike, unavailableReason } = report;
  const lastReply = report.hops.findLast(item => !item.timedOut);
  const verdict = unavailableReason ? 'UNAVAILABLE' : !reached ? 'NOT_REACHED' : spike && !tracerouteSpikeIsLocal(report) ? 'LATENCY_SPIKE' : 'REACHED';
  const title = pick(lang, `Traceroute: ${target}`, `ট্রেসরুট: ${target}`);
  if (unavailableReason) {
    return {
      answer: pick(lang, `I could not run a traceroute to ${target} from the AIIT server. You can run it yourself with the read-only command in Verify in Terminal.`,
        `AIIT সার্ভার থেকে ${target} পর্যন্ত ট্রেসরুট চালানো যায়নি। Verify in Terminal-এর read-only কমান্ড দিয়ে নিজে চালাতে পারেন।`),
      escalate: false, severity: 'LOW', confirmedFacts: [],
      diagnosticReport: { probe: report.probe, verdict, title, text: pick(lang, `Result: no reading (${unavailableReason})`, `ফলাফল: কোনো রিডিং নেই (${unavailableReason})`),
        suggestedRepair: null, data: report },
    };
  }
  const spikeBn = spike ? ` হপ ${spike.hop} (${spike.ip})-এ লেটেন্সি ${ms(spike.jumpMs)} বেড়েছে।${tracerouteSpikeIsLocal(report)
    ? ' পরের হপগুলো দ্রুত সাড়া দিচ্ছে, তাই সম্ভবত ওই রাউটারটি শুধু ট্রেসের উত্তর দিতে ধীর।' : ''}` : '';
  const starsBn = reached && report.timedOutHops ? ' * চিহ্নিত হপ এখানে স্বাভাবিক: ওই রাউটারগুলো ট্রেসের উত্তর দেয় না, তবে ট্রাফিক ঠিকই যায়।' : '';
  const bangla = reached
    ? `${target}-এ ${hopCount}টি হপে পৌঁছানো গেছে${report.destinationLatencyMs === null ? '' : `, লেটেন্সি ${ms(report.destinationLatencyMs)}`}।${spikeBn}${starsBn}`
    : lastReply
      ? `ট্রেসটি ${target} পর্যন্ত পৌঁছায়নি; শেষ সাড়া এসেছে হপ ${lastReply.hop}${lastReply.ip ? ` (${lastReply.ip})` : ''} থেকে।${spikeBn}`
      : `ট্রেসটি ${target} পর্যন্ত পৌঁছায়নি এবং কোনো হপ সাড়া দেয়নি।`;
  // A silent destination is not proof of a fault: many sites and firewalls drop trace probes.
  const advice = reached ? '' : pick(lang, ' Some sites and firewalls block trace probes, so this alone does not prove a fault. If the site also fails to open, open an IT Support request with this result.',
    ' কিছু সাইট ও ফায়ারওয়াল ট্রেস আটকে দেয়, তাই শুধু এটি দিয়ে সমস্যা প্রমাণ হয় না। সাইটটি না খুললে এই ফলাফলসহ আইটি সাপোর্ট অনুরোধ খুলুন।');
  const lines = [
    `${pick(lang, 'Result', 'ফলাফল')}: ${reached ? pick(lang, 'reached', 'পৌঁছেছে') : pick(lang, 'not reached', 'পৌঁছায়নি')} · ${pick(lang, `${hopCount} hops`, `${hopCount}টি হপ`)} · ${ms(report.destinationLatencyMs)}`,
    pick(lang, 'Traced from: the AIIT server', 'যেখান থেকে ট্রেস: AIIT সার্ভার'),
    ...report.hops.slice(0, 15).map(item => hopLine(item, lang)),
    ...(report.stoppedEarly ? [pick(lang, 'The trace was stopped before it finished.', 'ট্রেসটি শেষ হওয়ার আগে থেমে গেছে।')] : []),
  ];
  return {
    answer: `${pick(lang, report.summary, bangla)}${advice}`, escalate: false,
    severity: verdict === 'REACHED' ? 'LOW' : 'MEDIUM',
    confirmedFacts: [pick(lang, `Traceroute ${target}: ${verdict}`, `ট্রেসরুট ${target}: ${verdict}`)],
    diagnosticReport: { probe: report.probe, verdict, title, text: lines.join('\n'), suggestedRepair: null, data: report },
  };
}

/** The reply when runTraceroute refuses the target. The typed target is not repeated, and there is no command to copy. */
export function composeTracerouteRefusal(err: unknown, lang: Lang): Tier1Answer {
  const code = err instanceof Tier1ProbeRefused ? err.code : 'PROBE_FAILED';
  const answer = code === 'PRIVATE_ADDRESS' || code === 'INVALID_HOSTNAME'
    ? pick(lang, 'AIIT only traces public internet targets, so I did not run this one. Private, internal and local addresses are not allowed. Try a public site or IPv4 address, for example "traceroute google.com" or "traceroute 8.8.8.8".',
      'AIIT শুধু পাবলিক ইন্টারনেট ঠিকানায় ট্রেস চালায়, তাই এটি চালানো হয়নি। প্রাইভেট, অভ্যন্তরীণ ও লোকাল ঠিকানা অনুমোদিত নয়। কোনো পাবলিক সাইট বা IPv4 ঠিকানা দিন, যেমন "traceroute google.com" বা "traceroute 8.8.8.8"।')
    : code === 'UNRESOLVED'
      ? pick(lang, 'I could not find a public IPv4 address for that name, so there was nothing to trace. Check the spelling, or ask me to check its DNS.',
        'ওই নামের কোনো পাবলিক IPv4 ঠিকানা পাওয়া যায়নি, তাই ট্রেস চালানো যায়নি। বানান দেখুন, অথবা আমাকে এর DNS পরীক্ষা করতে বলুন।')
      : pick(lang, 'The traceroute could not run right now. Please try again in a minute.', 'এই মুহূর্তে ট্রেসরুট চালানো যায়নি। এক মিনিট পরে আবার চেষ্টা করুন।');
  return {
    answer, escalate: false, severity: 'LOW', confirmedFacts: [],
    diagnosticReport: { probe: 'diag.network.traceroute', verdict: 'REFUSED', title: pick(lang, 'Traceroute', 'ট্রেসরুট'),
      text: pick(lang, `Result: not run (${code})`, `ফলাফল: চালানো হয়নি (${code})`), suggestedRepair: null, data: null },
  };
}

const outlookClients: Record<OutlookMailConfig['client'], string> = {
  outlook_classic: 'Classic Outlook (Windows)', outlook_new: 'New Outlook (Windows)', outlook_mac: 'Outlook for Mac', none: 'none',
};
const endpoint = (server: OutlookServerResult) => `${server.host}:${server.port}`;

function outlookServerLine(server: OutlookServerResult, lang: Lang): string {
  const name = `${server.role === 'incoming' ? pick(lang, 'Incoming', 'ইনকামিং') : pick(lang, 'Outgoing', 'আউটগোয়িং')} ${server.protocol.toUpperCase()} ${endpoint(server)}`;
  if (server.status === 'INTERNAL') return `${name} · ${pick(lang, 'internal company server, not tested (office LAN / VPN only)', 'অভ্যন্তরীণ কোম্পানি সার্ভার, পরীক্ষা হয়নি (শুধু অফিস LAN / VPN)')}`;
  if (server.status === 'NOT_OFFERED') return `${name} · ${pick(lang, 'not offered here (the other sending port works)', 'এখানে নেই (অন্য পাঠানোর পোর্ট কাজ করছে)')}`;
  if (server.status === 'DNS_FAILED') return `${name} · DNS ${pick(lang, 'FAILED', 'ব্যর্থ')} (${server.error ?? 'ERROR'})`;
  const dns = server.dnsMs === null ? '' : ` · DNS ${ms(server.dnsMs)}`;
  if (server.status === 'NOT_TESTED') return `${name}${dns} · ${pick(lang, 'not tested', 'পরীক্ষা হয়নি')} (${server.error ?? 'ERROR'})`;
  const tls = server.tlsMs !== null || server.status === 'TLS_FAILED' ? ` · TLS ${ms(server.tlsMs)}` : '';
  const greeting = server.greetingMs !== null ? ` · ${pick(lang, 'greeting', 'গ্রিটিং')} ${ms(server.greetingMs)}` : '';
  return `${name}${dns} · TCP ${ms(server.tcpMs)}${tls}${greeting} · ${server.status}${server.status !== 'OK' && server.error ? ` (${server.error})` : ''}`;
}

/** One line per route. A silent end is normal when the mail port itself answers, so it is never called a fault on its own. */
function outlookRouteLine(route: TracerouteReport, servers: OutlookServerResult[], lang: Lang): string {
  const name = `${pick(lang, 'Route to', 'রুট')} ${route.target}`;
  if (route.unavailableReason) return `${name}: ${pick(lang, 'no reading', 'কোনো রিডিং নেই')} (${route.unavailableReason})`;
  const last = route.hops.findLast(item => !item.timedOut);
  const answers = servers.some(item => item.host === route.target && item.tcpMs !== null);
  const spike = route.bottleneckHop && !tracerouteSpikeIsLocal(route)
    ? ` · ${pick(lang, `bottleneck at hop ${route.bottleneckHop.hop} (+${ms(route.bottleneckHop.jumpMs)})`, `হপ ${route.bottleneckHop.hop}-এ ধীর (+${ms(route.bottleneckHop.jumpMs)})`)}` : '';
  if (route.reached) return `${name}: ${pick(lang, `reached · ${route.hopCount} hops · median`, `পৌঁছেছে · ${route.hopCount}টি হপ · মধ্যক`)} ${ms(route.destinationLatencyMs)}${spike}`;
  return `${name}: ${pick(lang, 'not reached', 'পৌঁছায়নি')} · ${last ? pick(lang, `last reply from hop ${last.hop}, median`, `শেষ সাড়া হপ ${last.hop}, মধ্যক`) + ` ${ms(last.latencyMs)}` : pick(lang, 'no hop replied', 'কোনো হপ সাড়া দেয়নি')}${spike}${
    answers ? ` · ${pick(lang, 'trace probes are filtered, but the mail port answers', 'ট্রেস আটকানো, তবে মেইল পোর্ট সাড়া দেয়')}` : ''}`;
}

/** Why a server failed, in words: "smtp.company.com:587 is blocked (no connection)". */
function outlookFault(server: OutlookServerResult, lang: Lang): string {
  const what = server.status === 'TCP_BLOCKED' ? pick(lang, `did not accept a connection on port ${server.port} (blocked or down)`, `পোর্ট ${server.port}-এ সংযোগ নেয়নি (ব্লক বা বন্ধ)`)
    : server.status === 'DNS_FAILED' ? pick(lang, 'was not found in DNS', 'DNS-এ পাওয়া যায়নি')
      : server.status === 'TLS_FAILED' ? pick(lang, `failed the secure (TLS) handshake on port ${server.port}`, `পোর্ট ${server.port}-এ নিরাপদ (TLS) সংযোগে ব্যর্থ`)
        : pick(lang, `gave an unexpected reply on port ${server.port}`, `পোর্ট ${server.port}-এ অপ্রত্যাশিত উত্তর দিয়েছে`);
  return `${server.host} ${what}`;
}

const OUTLOOK_REPORT_MAX = 1600;

const outlookTitle = (lang: Lang) => pick(lang, 'Outlook mail servers and route', 'Outlook মেইল সার্ভার ও রুট');
const outlookResult = (lang: Lang, data: OutlookMailReport | null, verdict: string, answer: string, lines: string[], over: Partial<Tier1Answer> = {}): Tier1Answer => ({
  answer, escalate: false, severity: 'LOW', confirmedFacts: [], ...over,
  diagnosticReport: { probe: 'diag.mail.outlook_check', verdict, title: outlookTitle(lang), text: lines.join('\n').slice(0, OUTLOOK_REPORT_MAX), suggestedRepair: null, data },
});

/**
 * The Outlook mail server and route answer. `config` is what the employee's own device reported, or null when there is no
 * fresh reading; `report` is null when nothing was probed. `picked`: `config.accounts` holds only the account(s) the employee chose.
 */
export function composeOutlook(config: OutlookMailConfig | null, report: OutlookMailReport | null, lang: Lang, picked = false): Tier1Answer {
  const result = (verdict: string, answer: string, lines: string[]) => outlookResult(lang, report, verdict, answer, lines);
  if (!config) {
    return result('NO_READING', pick(lang, 'I have no recent Outlook reading from your computer, so I cannot tell which mail servers it uses. Make sure the AIIT agent is up to date and running on the computer with Outlook, wait about a minute, then ask again.',
      'আপনার কম্পিউটার থেকে Outlook-এর সাম্প্রতিক তথ্য নেই, তাই কোন মেইল সার্ভার ব্যবহার হচ্ছে বলা যাচ্ছে না। Outlook আছে এমন কম্পিউটারে AIIT এজেন্ট হালনাগাদ ও চালু আছে কিনা দেখুন, প্রায় এক মিনিট পর আবার জিজ্ঞাসা করুন।'),
    [pick(lang, 'Result: no Outlook reading from your device', 'ফলাফল: ডিভাইস থেকে Outlook-এর তথ্য নেই')]);
  }
  if (!config.detected) {
    return result('NOT_CONFIGURED', pick(lang, 'Outlook is not set up on this device, so there are no Outlook mail servers to check. If you use Outlook on another computer, ask from there; to set it up here, open an IT Support request. You can also ask: "check outlook for yourcompany.com"',
      'এই ডিভাইসে Outlook সেটআপ করা নেই, তাই পরীক্ষা করার মতো Outlook মেইল সার্ভার নেই। অন্য কম্পিউটারে Outlook থাকলে সেখান থেকে জিজ্ঞাসা করুন; এখানে সেটআপ করতে আইটি সাপোর্ট অনুরোধ খুলুন। এভাবেও জিজ্ঞাসা করতে পারেন: "check outlook for yourcompany.com"'),
    [pick(lang, 'Outlook: not found on this device', 'Outlook: এই ডিভাইসে পাওয়া যায়নি')]);
  }
  const client = outlookClients[config.client];
  const clientLine = `${pick(lang, 'Outlook', 'Outlook')}: ${client}`;
  // The note explains an assumed Exchange server, so it does not belong under another kind of account the employee picked.
  const noteLine = config.note && (!picked || config.accounts.some(item => item.protocol === 'exchange')) ? [`${pick(lang, 'Note', 'নোট')}: ${config.note}`] : [];
  const servers = report?.servers ?? [];
  if (!report && config.accounts.length) {
    return result('UNAVAILABLE', pick(lang, `I found ${client} on your device, but the mail server check could not run right now. Please try again in a minute.`,
      `আপনার ডিভাইসে ${client} পাওয়া গেছে, কিন্তু এখন মেইল সার্ভার পরীক্ষা চালানো যায়নি। এক মিনিট পরে আবার চেষ্টা করুন।`), [clientLine, pick(lang, 'Result: not run', 'ফলাফল: চালানো হয়নি')]);
  }
  if (!report || !servers.length) {
    // Outlook's own note goes in the report only, so it is not read twice.
    return result('NO_SERVERS', pick(lang, `I found ${client} on your device, but I cannot see which mail servers it uses, so I did not test any. You can also ask: "check outlook for yourcompany.com"`,
      `আপনার ডিভাইসে ${client} পাওয়া গেছে, কিন্তু কোন মেইল সার্ভার ব্যবহার করে তা দেখা যাচ্ছে না, তাই পরীক্ষা হয়নি। এভাবেও জিজ্ঞাসা করতে পারেন: "check outlook for yourcompany.com"`), [clientLine, ...noteLine]);
  }
  // Checked together with others: an account whose servers are only a DNS guess is named, not tested.
  const untested = config.accounts.filter(isDomainOnlyAccount).filter(item => !servers.some(server => server.accounts.includes(item.label)))
    .map(item => pick(lang, `${item.label}: not tested, Outlook does not record its servers. Pick it on its own to check it through DNS.`,
      `${item.label}: পরীক্ষা হয়নি, Outlook এর সার্ভার রেকর্ড করে না। DNS দিয়ে পরীক্ষা করতে এটি আলাদা করে বেছে নিন।`));
  const user = picked && config.accounts.length === 1 ? `${config.accounts[0]!.label} (${client})`.replace(') (', ', ') : client;
  const reply = outlookServersAnswer(report, lang, {
    intro: (incoming, outgoing) => pick(lang, `${user} uses incoming ${incoming} and outgoing ${outgoing}.`, `${user}: ইনকামিং ${incoming}, আউটগোয়িং ${outgoing}।`),
    head: [clientLine, `${pick(lang, 'Accounts', 'অ্যাকাউন্ট')}: ${config.accounts.slice(0, OUTLOOK_MAX_ACCOUNTS).map(item => item.label).join(', ')}`], foot: [...untested, ...noteLine],
  });
  return { ...reply, answer: [reply.answer, ...untested].join(' ') };
}

const protocolNames: Record<OutlookMailAccount['protocol'], string> = { imap: 'IMAP', pop3: 'POP3', exchange: 'Exchange' };

/** Asks which account to check, with one button per account. Nothing has been tested yet. */
export function composeOutlookChooser(config: OutlookMailConfig, lang: Lang): Tier1Answer {
  const { accounts } = config;
  const server = (host: string | null, port: number | null) => host ? `${host}${port ? `:${port}` : ''}` : pick(lang, 'not recorded', 'জানা যায়নি');
  const result = outlookResult(lang, null, 'CHOOSE_ACCOUNT', [
    pick(lang, `I found ${accounts.length} ${chooserQuestion.en}`, `Outlook-এ ${accounts.length}টি ${chooserQuestion.bn}`),
    ...accounts.map((item, index) => `${index + 1}. ${item.label}${isDomainOnlyAccount(item) ? '' : ` — ${protocolNames[item.protocol]}`}`)].join('\n'), [
    `Outlook: ${outlookClients[config.client]}`,
    ...accounts.map((item, index) => `${index + 1}. ${pick(lang, 'incoming', 'ইনকামিং')} ${server(item.incomingHost, item.incomingPort)} · ${pick(lang, 'outgoing', 'আউটগোয়িং')} ${server(item.outgoingHost, item.outgoingPort)}`),
    pick(lang, 'Nothing has been tested yet.', 'এখনও কিছু পরীক্ষা করা হয়নি।')]);
  return { ...result, quickChoices: [
    ...accounts.map((item, index) => ({ label: item.label, prompt: `Check Outlook account ${index + 1}${accountDomain(item) ? ` (${accountDomain(item)})` : ''}` })),
    { label: pick(lang, 'Check all', 'সবগুলো পরীক্ষা করুন'), prompt: 'Check all Outlook accounts' }] };
}

/** The verdict and the per-server lines, shared by the device's own servers and a named domain's. */
function outlookServersAnswer(report: OutlookMailReport, lang: Lang, text: { intro: (incoming: string, outgoing: string) => string; head: string[]; foot: string[] }): Tier1Answer {
  const { servers, source } = report;
  // The mail host in DNS is only a guess at what Outlook uses: a closed port there is a lead, not a fault to send to IT.
  const guessed = source?.provider === 'custom';
  const names = (role: OutlookServerResult['role']) => servers.filter(item => item.role === role && item.status !== 'NOT_OFFERED').map(endpoint).join(', ') || pick(lang, 'not recorded', 'জানা যায়নি');
  const failed = servers.filter(outlookServerFailed);
  const faults = [...new Set(failed.map(item => outlookFault(item, lang)))].join('; ');
  const internal = [...new Set(servers.filter(item => item.status === 'INTERNAL').map(item => item.host))].join(', ');
  const sides = (role: OutlookServerResult['role']) => servers.filter(item => item.role === role);
  const working = (role: OutlookServerResult['role']) => sides(role).length > 0 && sides(role).every(item => item.status === 'OK' || item.status === 'NOT_OFFERED');
  const ask = guessed ? pick(lang, ` DNS only shows where mail for ${source.domain} is delivered, and Outlook may use a different server, so this does not prove a fault. Compare it with the server names in Outlook's account settings.`,
    ` DNS শুধু দেখায় ${source.domain}-এর মেইল কোথায় যায়; Outlook অন্য সার্ভার ব্যবহার করতে পারে, তাই এটি দিয়ে সমস্যা প্রমাণ হয় না। Outlook-এর অ্যাকাউন্ট সেটিংসে সার্ভারের নাম মিলিয়ে দেখুন।`) : pick(lang, ' Please open an IT Support request with this result.', ' এই ফলাফলসহ আইটি সাপোর্ট অনুরোধ খুলুন।');
  const both = sides('incoming').length > 0 && sides('outgoing').length > 0;
  const verdict = {
    HEALTHY: both ? pick(lang, 'Both the incoming and outgoing servers answer normally, so the servers and the path to them are not the problem. If mail is still stuck, check Outlook\'s Outbox and that Work Offline is off.',
      'ইনকামিং ও আউটগোয়িং দুই সার্ভারই ঠিকমতো সাড়া দিচ্ছে, তাই সার্ভার বা পথের সমস্যা নয়। মেইল আটকে থাকলে Outlook-এর Outbox দেখুন এবং Work Offline বন্ধ আছে কিনা দেখুন।')
      : pick(lang, 'The mail server answers normally, so the server and the path to it are not the problem.', 'মেইল সার্ভার ঠিকমতো সাড়া দিচ্ছে, তাই সার্ভার বা পথের সমস্যা নয়।'),
    INCOMING_FAILED: pick(lang, `${guessed ? 'The incoming check failed' : 'Receiving mail is affected'}: ${faults}.${working('outgoing') ? ' Sending looks fine.' : ''}${ask}`, `${guessed ? 'ইনকামিং পরীক্ষা ব্যর্থ' : 'মেইল আসায় সমস্যা'}: ${faults}।${working('outgoing') ? ' মেইল পাঠানো ঠিক আছে।' : ''}${ask}`),
    OUTGOING_FAILED: pick(lang, `${guessed ? 'The outgoing check failed' : 'Sending mail is affected'}: ${faults}.${working('incoming') ? ' Receiving looks fine.' : ''}${ask}`, `${guessed ? 'আউটগোয়িং পরীক্ষা ব্যর্থ' : 'মেইল পাঠানোয় সমস্যা'}: ${faults}।${working('incoming') ? ' মেইল আসা ঠিক আছে।' : ''}${ask}`),
    BOTH_FAILED: pick(lang, `${guessed ? 'The incoming and outgoing checks both failed' : 'Both receiving and sending are affected'}: ${faults}.${ask}`, `${guessed ? 'ইনকামিং ও আউটগোয়িং দুই পরীক্ষাই ব্যর্থ' : 'মেইল আসা ও পাঠানো দুটোতেই সমস্যা'}: ${faults}।${ask}`),
    SLOW: pick(lang, `The servers answer, but slowly (${servers.filter(item => item.status.endsWith('_SLOW')).map(endpoint).join(', ')}), so Outlook may lag.${ask}`,
      `সার্ভার সাড়া দিচ্ছে, কিন্তু ধীরে (${servers.filter(item => item.status.endsWith('_SLOW')).map(endpoint).join(', ')}), তাই Outlook ধীর লাগতে পারে।${ask}`),
    PARTLY_TESTED: pick(lang, 'The servers I could test answer normally, but not all of them could be tested.', 'যেসব সার্ভার পরীক্ষা করা গেছে সেগুলো ঠিক আছে, তবে সবগুলো পরীক্ষা করা যায়নি।'),
    INTERNAL_ONLY: '',
    NOT_TESTED: pick(lang, 'I could not test these servers from the AIIT server, so this does not tell whether they work. Use Verify in Terminal to test them from your computer.',
      'AIIT সার্ভার থেকে এগুলো পরীক্ষা করা যায়নি, তাই কাজ করছে কিনা বলা যাচ্ছে না। Verify in Terminal দিয়ে নিজের কম্পিউটার থেকে পরীক্ষা করুন।'),
    NO_SERVERS: '',
  }[report.verdict];
  const internalText = internal ? pick(lang, `${internal} is an internal company mail server, so I did not test it. It is only reachable from inside the office LAN or VPN; connect to one of them before using Outlook.`,
    `${internal} কোম্পানির অভ্যন্তরীণ মেইল সার্ভার, তাই পরীক্ষা করিনি। এটি শুধু অফিস LAN বা VPN থেকে পাওয়া যায়; Outlook ব্যবহারের আগে যুক্ত হোন।`) : '';
  const answer = [text.intro(names('incoming'), names('outgoing')), verdict, internalText].filter(Boolean).join(' ');
  const serverLines = servers.map(item => outlookServerLine(item, lang));
  const bad = failed.length > 0 || report.verdict === 'SLOW';
  return outlookResult(lang, report, report.verdict, answer, [
    ...text.head, pick(lang, 'Tested from: the AIIT server', 'যেখান থেকে পরীক্ষা: AIIT সার্ভার'),
    ...serverLines, ...report.routes.map(item => outlookRouteLine(item, servers, lang)), ...text.foot,
  ], { escalate: bad && !guessed, severity: bad ? 'MEDIUM' : 'LOW', confirmedFacts: servers.slice(0, 5).map(item => `${endpoint(item)}: ${item.status}`) });
}

const outlookProviders: Record<Exclude<OutlookDomainSource['provider'], 'custom'>, string> = { microsoft365: 'Microsoft 365', google: 'Google Workspace / Gmail' };

/** The answer for a named domain. It always says the servers came from DNS, never from Outlook. */
export function composeOutlookDomain(report: OutlookMailReport & { source: OutlookDomainSource }, lang: Lang): Tier1Answer {
  const { domain, provider, mx } = report.source;
  const found = [provider === 'custom' ? null : pick(lang, `detected ${outlookProviders[provider]}`, `${outlookProviders[provider]} শনাক্ত`),
    mx ? `MX: ${mx}` : pick(lang, 'no MX record, the name itself was used', 'MX রেকর্ড নেই, নামটিই ব্যবহার হয়েছে')].filter(Boolean).join(' / ');
  const checked = pick(lang, `Checked via DNS for ${domain} (${found})`, `${domain}-এর DNS দিয়ে পরীক্ষা করা হয়েছে (${found})`);
  return outlookServersAnswer(report, lang, {
    intro: (incoming, outgoing) => pick(lang, `${checked}, not read from your Outlook: incoming ${incoming} and outgoing ${outgoing}.`, `${checked}, আপনার Outlook থেকে পড়া নয়: ইনকামিং ${incoming}, আউটগোয়িং ${outgoing}।`),
    head: [checked], foot: [],
  });
}

/** The reply when a named domain cannot be checked. A refused name is not repeated, and there is no command to copy. */
export function composeOutlookDomainRefusal(err: unknown, lang: Lang): Tier1Answer {
  const code = err instanceof Tier1ProbeRefused ? err.code : 'PROBE_FAILED';
  const answer = code === 'INVALID_HOSTNAME' || code === 'PRIVATE_ADDRESS'
    ? pick(lang, 'AIIT only checks public mail domains, so I did not run this one. Internal names, local names and IP addresses are not allowed. Try your public mail domain, for example "check outlook for yourcompany.com".',
      'AIIT শুধু পাবলিক মেইল ডোমেইন পরীক্ষা করে, তাই এটি চালানো হয়নি। অভ্যন্তরীণ নাম, লোকাল নাম ও IP ঠিকানা অনুমোদিত নয়। পাবলিক মেইল ডোমেইন দিন, যেমন "check outlook for yourcompany.com"।')
    : code === 'UNRESOLVED'
      ? pick(lang, 'I found no mail server and no address for that domain in DNS, so there was nothing to test. Check the spelling and ask again.', 'DNS-এ ওই ডোমেইনের কোনো মেইল সার্ভার বা ঠিকানা নেই, তাই পরীক্ষা করা যায়নি। বানান দেখে আবার জিজ্ঞাসা করুন।')
      : code === 'NO_MAIL_SERVICE'
        ? pick(lang, 'That domain says in DNS that it does not accept email, so there is no mail server to test. Check that it is the domain in your email address.', 'DNS অনুযায়ী ওই ডোমেইন ইমেইল নেয় না, তাই পরীক্ষা করার মতো মেইল সার্ভার নেই। এটি আপনার ইমেইলের ডোমেইন কিনা দেখুন।')
        : pick(lang, 'I could not look up that domain\'s mail servers right now. Please try again in a minute.', 'এই মুহূর্তে ওই ডোমেইনের মেইল সার্ভার খোঁজা যায়নি। এক মিনিট পরে আবার চেষ্টা করুন।');
  return outlookResult(lang, null, 'REFUSED', answer, [pick(lang, `Result: not run (${code})`, `ফলাফল: চালানো হয়নি (${code})`)]);
}
