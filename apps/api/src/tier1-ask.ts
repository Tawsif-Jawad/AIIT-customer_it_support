/**
 * Ask AIIT front door for Tier 1 diagnostics: decides which read-only probe an employee's message needs and turns a
 * probe report into a short, plain answer plus a structured drawer. English and Bangla script; Banglish input is
 * understood and answered in clear English so readings are never garbled.
 */
import { symptomOf } from '../../../packages/connectors/src/advisory-polish.ts';
import { detectSupportLanguage, type ConversationTurn, type PriorDiagnosticReport } from '../../../packages/shared/src/ai-orchestrator-contract.ts';
import { speedTestAsk } from './device-status-intent.ts';
import {
  NETWORK_THRESHOLDS, PUBLIC_DNS_FALLBACK, SPEED_THRESHOLDS, validatePublicHostname,
  type DnsTroubleshootReport, type MailPortReport, type PeripheralReport, type SlowInternetReport, type SpeedTestReport,
} from './tier1-diagnostics.ts';

export type Tier1Topic = 'network' | 'speed' | 'dns' | 'email' | 'printer' | 'audio';
export interface Tier1Plan { topic: Tier1Topic; domain: string | null; mailHost: string | null }

const audioWords = /\b(?:sound|audio|speakers?|headphones?|headset|earphones?|mic|microphone|volume|awaz|awaj|shobdo|sobdo)\b|শব্দ|সাউন্ড|অডিও|স্পিকার|মাইক|হেডফোন/i;
const mailProblem = /\b(?:not sending|can'?t send|cannot send|won'?t send|not going|not receiving|not arriving|slow|stuck|outbox|bounc\w*|port|smtp|imap|tls|ssl|delay\w*|timeout|time[sd]? out|jacche na|jay na|jaccena|ashe na|ashche na|asche na|pathano jacche na)\b|যাচ্ছে না|আসছে না|পাঠানো যাচ্ছে না|ধীর|স্লো/i;
/** An explicit ask to check the mail service ("Check my mail"), not a how-to question. */
const mailCheck = /\b(?:check|test|verify|diagnos\w*|status|health|probe|inspect)\b|পরীক্ষা|চেক/i;
const accountWords = /\b(?:password|passcode|sign[- ]?in|log[- ]?in|account|permission|access|unlock|locked|mfa|otp)\b|পাসওয়ার্ড|অ্যাকাউন্ট/i;
const fileExtension = /\.(?:pdf|docx?|xlsx?|pptx?|txt|csv|png|jpe?g|gif|zip|exe|msi|dmg|pkg|json|log|html?)$/i;

// Questions about a result or a concept go to the local model with the conversation, never to a repeat probe.
const conceptTerms = 'jitter|latency|ping|packet loss|dns|rpm|responsiveness|bandwidth|throughput|spf|dkim|dmarc|mx|ttl|smtp|imap|tls|ssl|starttls|spooler|print spooler|gateway|vpn|nxdomain|servfail|erefused|refused|enodata|timeout|base rtt|idle latency';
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
 * employee turns when it names none ("still the same").
 */
export function planTier1(message: string, history: string[] = [], env: NodeJS.ProcessEnv = process.env): Tier1Plan | null {
  const text = message.normalize('NFC');
  if (!text.trim() || text.length > 600 || accountWords.test(text)) return null;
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
