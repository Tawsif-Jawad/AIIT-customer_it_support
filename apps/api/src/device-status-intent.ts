/**
 * Ask AIIT device-status intent (English, Bangla, Banglish).
 *
 * "Please check my device status" is a read-only question about the requester's own enrolled device.
 * It is answered directly from signed device telemetry, never sent to the model, never abstained and
 * never escalated to IT. Scope: only devices assigned to the requester in the requester's business unit.
 */
import type { EndpointMultiSignalHealthState, EndpointSignalKind } from '../../../packages/shared/src/terminal-contracts.ts';
import { detectSupportLanguage, type SupportLanguage } from '../../../packages/shared/src/ai-orchestrator-contract.ts';

const english = [
  /\b(check|show|see|tell|what(?:'s| is)|how(?:'s| is))\b[^.?!]{0,40}\b(my|this)\s+(device|computer|pc|laptop|desktop|machine|workstation)(?:'s)?\s*(status|health|condition|state)?\b/i,
  /\b(device|computer|pc|laptop|desktop|machine|workstation)\s+(status|health|health\s*check|condition)\b/i,
  /\b(is|are)\s+my\s+(device|computer|pc|laptop|desktop|machine)s?\s+(ok|okay|fine|healthy|working|good|alright)\b/i,
  /\bhealth\s*check\b[^.?!]{0,30}\b(device|computer|pc|laptop|machine)\b/i,
];
const bangla = [
  /(ডিভাইস|কম্পিউটার|ল্যাপটপ|পিসি)[^।?!]{0,30}(অবস্থা|স্ট্যাটাস|স্বাস্থ্য|ঠিক আছে|ঠিক আছে|ভালো আছে)/u,
  /(অবস্থা|স্ট্যাটাস)[^।?!]{0,20}(ডিভাইস|কম্পিউটার|ল্যাপটপ|পিসি)/u,
];
const banglish = [
  /\b(amar|ami)\b[^.?!]{0,30}\b(device|computer|pc|laptop)\b[^.?!]{0,30}\b(status|obostha|thik|valo|bhalo|check|health)\b/i,
  /\b(device|computer|pc|laptop)\b[^.?!]{0,20}\b(obostha|thik ache|valo ache|bhalo ache|status ki|check koro|check kore)\b/i,
];

export function isDeviceStatusIntent(message: string): boolean {
  const text = message.normalize('NFC');
  if (text.length > 300) return false;
  // A described fault ("my laptop won't turn on") is a support problem, not a status question.
  if (/\b(not|won'?t|cannot|can'?t|doesn'?t|broken|crash\w*|error|fail\w*|slow|stuck|frozen)\b/i.test(text)) return false;
  return [...english, ...bangla, ...banglish].some(pattern => pattern.test(text));
}

export interface DeviceStatusView {
  displayName: string; status: string; healthPosture: string; connectivity: string; lastObservedAt: string | null;
  metrics?: ReturnType<typeof deviceStatusMetrics>;
  openIncidents: { title: string; summary: string; severity: string }[];
}

export function deviceStatusMetrics(health: EndpointMultiSignalHealthState, freshMs: number, now = Date.now()) {
  const fresh = (kind: EndpointSignalKind) => {
    const age = now - Date.parse(health.signalStates[kind]?.lastSampledAt ?? '');
    return age >= 0 && age <= freshMs;
  };
  const signals = health.latestSignals;
  return {
    cpuPercent: fresh('cpu') ? signals.cpu?.utilizationPercent : undefined,
    memoryPercent: fresh('memory') ? signals.memory?.usedPercent : undefined,
    storagePercent: fresh('storage') && signals.storage?.mounts.length ? signals.storage.worstUsedPercent : undefined,
    gatewayReachable: fresh('network') ? signals.network?.gatewayReachable : undefined,
  };
}

const plain: Record<string, Record<SupportLanguage, string>> = {
  HEALTHY: { en: 'healthy', bn: 'ভালো আছে', banglish: 'valo ache' },
  WATCHING: { en: 'being watched (a minor signal, nothing needed from you yet)', bn: 'নজরে রাখা হচ্ছে (ছোট সংকেত, এখন কিছু করতে হবে না)', banglish: 'nojore rakha hocche (choto signal, ekhon kichu korte hobe na)' },
  ACTIONABLE: { en: 'in need of attention', bn: 'মনোযোগ দরকার', banglish: 'attention dorkar' },
  RECOVERED: { en: 'recovered', bn: 'ঠিক হয়ে গেছে', banglish: 'thik hoye geche' },
  OFFLINE: { en: 'offline (it has not reported recently)', bn: 'অফলাইন (সম্প্রতি কোনো রিপোর্ট আসেনি)', banglish: 'offline (recently kono report ashe ni)' },
  UNKNOWN: { en: 'not reporting fresh health data yet', bn: 'এখনো নতুন স্বাস্থ্য তথ্য পাঠায়নি', banglish: 'ekhono notun health data pathay ni' },
};

export function composeDeviceStatusAnswer(message: string, devices: DeviceStatusView[]) {
  const language = detectSupportLanguage(message);
  const t = (en: string, bn: string, bl: string) => language === 'bn' ? bn : language === 'banglish' ? bl : en;
  if (!devices.length) {
    return { language, answer: t(
      'No device is enrolled for you yet, so AIIT cannot read its health. Your IT team can enroll your computer; until then, ask me about any problem you notice.',
      'আপনার নামে এখনো কোনো ডিভাইস যুক্ত (enroll) করা হয়নি, তাই AIIT এর অবস্থা দেখতে পারছে না। আইটি টিম আপনার কম্পিউটার যুক্ত করতে পারে; ততক্ষণ কোনো সমস্যা দেখলে আমাকে জিজ্ঞেস করুন।',
      'Apnar jonno ekhono kono device enroll kora hoy ni, tai AIIT er obostha dekhte parche na. IT team apnar computer enroll korte pare; totokkhon kono somossa dekhle amake jiggesh korun.'),
    confirmedFacts: ['No enrolled device for this account'] };
  }
  const lines = devices.map(device => {
    const state = plain[device.status]?.[language] ?? plain.UNKNOWN[language];
    const seen = device.lastObservedAt ? t(` Last report: ${device.lastObservedAt}.`, ` শেষ রিপোর্ট: ${device.lastObservedAt}।`, ` Last report: ${device.lastObservedAt}.`) : '';
    const issues = device.openIncidents.slice(0, 3).map(item => `\n  • ${item.title}: ${item.summary}`).join('');
    const readings: string[] = [];
    const metrics = device.metrics;
    const pct = (value: number | undefined, label: string) => {
      if (value !== undefined) readings.push(`${label} ${new Intl.NumberFormat(language === 'bn' ? 'bn-BD' : 'en').format(Math.round(value))}%`);
    };
    pct(metrics?.cpuPercent, t('CPU', 'সিপিইউ', 'CPU'));
    pct(metrics?.memoryPercent, t('memory', 'মেমোরি', 'memory'));
    pct(metrics?.storagePercent, t('busiest disk', 'সবচেয়ে ভরা ডিস্ক', 'sobcheye bhora disk'));
    if (metrics?.gatewayReachable !== undefined) readings.push(metrics.gatewayReachable
      ? t('local network reachable', 'স্থানীয় নেটওয়ার্কে সংযোগ আছে', 'local network reachable')
      : t('local gateway did not respond', 'স্থানীয় গেটওয়ে সাড়া দেয়নি', 'local gateway sara dey ni'));
    const summary = readings.length ? ` ${t('Latest readings', 'সর্বশেষ তথ্য', 'Latest readings')} • ${readings.join(' · ')}.` : '';
    return `${device.displayName}: ${state}.${seen}${summary}${issues}`;
  });
  const attention = devices.some(device => device.status === 'ACTIONABLE' || device.openIncidents.length);
  const tail = attention
    ? t('\nIf you want IT to look at this, choose "Open an IT Support request".', '\nআইটি টিমকে দেখাতে চাইলে "আইটি সাপোর্ট অনুরোধ খুলুন" বেছে নিন।', '\nIT ke dekhate chaile "Open an IT Support request" choose korun.')
    : '';
  return { language, answer: lines.join('\n') + tail, confirmedFacts: devices.map(device => `${device.displayName}: ${device.status}`) };
}
