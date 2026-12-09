/**
 * Ask AIIT device-status intent (English, Bangla, Banglish).
 *
 * "Please check my device status" is a read-only question about the requester's own enrolled device.
 * It is answered directly from signed device telemetry, never sent to the model, never abstained and
 * never escalated to IT. Scope: only devices assigned to the requester in the requester's business unit.
 */
import type { EndpointMultiSignalHealthState, EndpointSignalKind } from '../../../packages/shared/src/terminal-contracts.ts';
import { detectSupportLanguage, type SupportLanguage } from '../../../packages/shared/src/ai-orchestrator-contract.ts';
import { rootCauseDetailsSchema } from '../../../packages/shared/src/root-cause-telemetry.ts';
import { isDeviceDiagnosisIntent } from './device-root-cause.ts';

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

export type DeviceMetricFocus = 'all' | 'memory' | 'cpu' | 'disk' | 'network';

/** "How do I free it / why is it high / reduce it" asks for advice, which goes to the model with the device snapshot. */
const troubleshooting = /\b(?:why|keno|kno|how (?:do|can|to|should|would)|kivabe|kibhabe|kemne|kibabe|komabo|komano|komate|kombe|reduce|lower|decrease|fix|solve|repair|free up|clean\w*|clear\w*|speed up|improve|optimi[sz]e|slow\w*|lag\w*|hang\w*|freez\w*|stuck|crash\w*|error|problem|issue|somossa|shomossa|thik korbo|thik kori)\b|AIIT noticed|AIIT আমার ডিভাইসে দেখেছে|কেন|কিভাবে|কীভাবে|কমাব|কমানো|কমাতে|ঠিক কর|সমস্যা|ধীর|স্লো|হ্যাং/i;
const metricWords: [Exclude<DeviceMetricFocus, 'all'>, RegExp][] = [
  ['memory', /\b(?:ram|memory|swap)\b|মেম[োে]?রি|র‍্যাম|র্যাম/i],
  ['cpu', /\b(?:cpu|processor)\b|সিপিইউ|প্রসেসর/i],
  ['disk', /\b(?:disk|storage|drive|ssd|hdd|disk space|free space)\b|ডিস্ক|স্টোরেজ|জায়গা|জায়গা/i],
  ['network', /\b(?:network|wi-?fi|internet|gateway|dns|latency|ping)\b|নেটওয়ার্ক|ইন্টারনেট|ওয়াইফাই/i],
];
/** An explicit internet speed test ask: Tier 1 diag.network.speed_test measures it, not the telemetry reading. */
export const speedTestAsk = /\b(?:internet|net|wifi|wi-fi|download|upload|connection)\s+speed\b|\bspeed\s*test\b|স্পিড|speed koto/i;
/** A request for a reading: "what is", "how much", "usage now", "koto", "কত". */
const readingAsk = /\b(?:what(?:'s| is| are)?|how much|how many|current\w*|now|right now|usage|used|use|in use|free|left|available|remaining|level|percent\w*|status|reading|show|tell|check|koto|kot|ekhon|baki|khali)\b|কত|এখন|ব্যবহার|খালি|বাকি|অবস্থা/i;
/** "device details" / "laptop specs", and the reversed "full details of my device" / "info about my computer". */
const deviceDetails = /\b(?:device|computer|laptop|pc|mac|machine)\b[^.?!]{0,20}\b(?:details|info|information|specs?|stats|summary|metrics)\b|\b(?:details|info|information|specs?|stats|summary|metrics)\s+(?:of|about|on|for)\s+(?:my|this|the)?\s*(?:device|computer|laptop|pc|mac|machine)\b/i;

/**
 * What live reading a read-only question asks for, or null when it is not a pure reading question.
 * "What is memory usage now?" -> 'memory'; "Check my device status" -> 'all'; "Why is my RAM high?" -> null (model).
 */
export function detectDeviceMetricFocus(message: string): DeviceMetricFocus | null {
  const text = message.normalize('NFC').trim();
  if (!text || text.length > 200 || troubleshooting.test(text) || speedTestAsk.test(text)) return null;
  const foci = metricWords.filter(([, pattern]) => pattern.test(text)).map(([focus]) => focus);
  if (foci.length && readingAsk.test(text)) return foci.length === 1 ? foci[0]! : 'all';
  if (deviceDetails.test(text) || (isDeviceStatusIntent(text) && !isDeviceDiagnosisIntent(text))) return 'all';
  return null;
}

export interface DeviceStatusView {
  displayName: string; status: string; healthPosture: string; connectivity: string; lastObservedAt: string | null;
  metrics?: ReturnType<typeof deviceStatusMetrics>;
  /** `signal` is the incident's telemetry kind (cpu, memory, storage, network, services) when known. */
  openIncidents: { title: string; summary: string; severity: string; signal?: string }[];
}

/**
 * Exact live readings from the device's signed telemetry, each only when its signal is fresh. Top processes come
 * from the signed root-cause sample when it is fresh and belongs to the viewer's business unit.
 */
export function deviceStatusMetrics(health: EndpointMultiSignalHealthState, freshMs: number, now = Date.now(), sbuId?: string) {
  const freshAt = (sampledAt: string | undefined) => {
    const age = now - Date.parse(sampledAt ?? '');
    return age >= 0 && age <= freshMs;
  };
  const fresh = (kind: EndpointSignalKind) => freshAt(health.signalStates[kind]?.lastSampledAt);
  const signals = health.latestSignals;
  const memory = fresh('memory') ? signals.memory : undefined;
  const storage = fresh('storage') && signals.storage?.mounts.length ? signals.storage : undefined;
  const primary = storage ? storage.mounts.find(mount => mount.mountPoint === '/' || /^[cC]:\\?$/.test(mount.mountPoint)) ?? storage.mounts[0] : undefined;
  const network = fresh('network') ? signals.network : undefined;
  const root = health.latestRootCause;
  const details = root && (sbuId === undefined || root.sbuId === sbuId) && freshAt(root.sampledAt)
    ? rootCauseDetailsSchema.safeParse(root.details) : null;
  const top = details?.success ? details.data : null;
  return {
    cpuPercent: fresh('cpu') ? signals.cpu?.utilizationPercent : undefined,
    memoryPercent: memory?.usedPercent,
    storagePercent: storage ? storage.worstUsedPercent : undefined,
    gatewayReachable: network?.gatewayReachable,
    memory: memory && memory.totalBytes > 0 ? {
      usedBytes: Math.max(0, memory.totalBytes - memory.availableBytes), totalBytes: memory.totalBytes, usedPercent: memory.usedPercent,
      swapUsedBytes: memory.swapUsedBytes,
    } : undefined,
    disk: primary ? { usedPercent: primary.usedPercent, freeBytes: primary.availableBytes } : undefined,
    network: network ? { gatewayReachable: network.gatewayReachable, gatewayLatencyMs: network.gatewayLatencyMs,
      dnsReachable: network.dnsReachable, dnsLatencyMs: network.dnsLatencyMs,
      // Tier 1 extras, present only from agents that measured them.
      gatewayJitterMs: network.gatewayJitterMs ?? null, packetLossPercent: network.gatewayPacketLossPercent ?? null,
      externalLatencyMs: network.externalLatencyMs ?? null, wifiSignalPercent: network.wifiSignalPercent ?? null,
      vpnActive: network.vpnActive ?? null } : undefined,
    topCpu: top?.topCpuProcesses?.slice(0, 3).map(({ name, cpuPercent }) => ({ name, cpuPercent })),
    topMemory: top?.topMemoryProcesses?.slice(0, 3).map(({ name, memoryMb }) => ({ name, memoryMb })),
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

export function composeDeviceStatusAnswer(message: string, devices: DeviceStatusView[], focus: DeviceMetricFocus = 'all', now: number = Date.now()) {
  const language = detectSupportLanguage(message);
  const t = (en: string, bn: string, bl: string) => language === 'bn' ? bn : language === 'banglish' ? bl : en;
  if (!devices.length) {
    return { language, answer: t(
      'No device is enrolled for you yet, so AIIT cannot read its health. Your IT team can enroll your computer; until then, ask me about any problem you notice.',
      'আপনার নামে এখনো কোনো ডিভাইস যুক্ত (enroll) করা হয়নি, তাই AIIT এর অবস্থা দেখতে পারছে না। আইটি টিম আপনার কম্পিউটার যুক্ত করতে পারে; ততক্ষণ কোনো সমস্যা দেখলে আমাকে জিজ্ঞেস করুন।',
      'Apnar jonno ekhono kono device enroll kora hoy ni, tai AIIT er obostha dekhte parche na. IT team apnar computer enroll korte pare; totokkhon kono somossa dekhle amake jiggesh korun.'),
    confirmedFacts: ['No enrolled device for this account'] };
  }
  const number = (value: number, digits: number) => new Intl.NumberFormat(language === 'bn' ? 'bn-BD' : 'en',
    { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
  const pct = (value: number) => `${new Intl.NumberFormat(language === 'bn' ? 'bn-BD' : 'en', { maximumFractionDigits: 1 }).format(value)}%`;
  // Memory in GiB as Activity Monitor shows it ("8.00 GB"); disk in decimal GB as Finder and Storage settings show it.
  const gib = (bytes: number) => `${number(bytes / 2 ** 30, 2)} GB`;
  const gb = (bytes: number) => `${number(bytes / 1e9, 1)} GB`;
  const ms = (value: number) => `${new Intl.NumberFormat(language === 'bn' ? 'bn-BD' : 'en', { maximumFractionDigits: 1 }).format(value)} ms`;
  // "12 s ago" / "2 min ago" for a valid ISO time; anything unparseable, or more than a minute in the future, is shown as given.
  const reportAge = (iso: string) => {
    const at = Date.parse(iso);
    const seconds = Math.floor((now - at) / 1000);
    if (!/^\d{4}-\d{2}-\d{2}T/.test(iso) || !Number.isFinite(at) || seconds < -60) return iso;
    const n = (value: number) => number(value, 0);
    if (seconds < 60) return t(`${n(Math.max(0, seconds))} s ago`, `${n(Math.max(0, seconds))} সেকেন্ড আগে`, `${n(Math.max(0, seconds))} second age`);
    if (seconds < 3600) return t(`${n(Math.floor(seconds / 60))} min ago`, `${n(Math.floor(seconds / 60))} মিনিট আগে`, `${n(Math.floor(seconds / 60))} minute age`);
    if (seconds < 86_400) return t(`${n(Math.floor(seconds / 3600))} h ago`, `${n(Math.floor(seconds / 3600))} ঘণ্টা আগে`, `${n(Math.floor(seconds / 3600))} ghonta age`);
    return t(`${n(Math.floor(seconds / 86_400))} d ago`, `${n(Math.floor(seconds / 86_400))} দিন আগে`, `${n(Math.floor(seconds / 86_400))} din age`);
  };
  const noReading = t('no fresh reading right now', 'এই মুহূর্তে নতুন তথ্য নেই', 'ekhon notun reading nei');

  const memoryLine = (m: DeviceStatusView['metrics']) => {
    if (!m?.memory) return m?.memoryPercent !== undefined ? `${t('Memory', 'মেমোরি', 'Memory')}: ${pct(m.memoryPercent)}` : `${t('Memory', 'মেমোরি', 'Memory')}: ${noReading}`;
    const swap = m.memory.swapUsedBytes > 0 ? ` · ${t('Swap', 'সোয়াপ', 'Swap')}: ${gib(m.memory.swapUsedBytes)}` : '';
    return `${t('Memory', 'মেমোরি', 'Memory')}: ${gib(m.memory.usedBytes)} / ${gib(m.memory.totalBytes)} (${pct(m.memory.usedPercent)})${swap}`;
  };
  const cpuLine = (m: DeviceStatusView['metrics']) => `CPU: ${m?.cpuPercent !== undefined ? pct(m.cpuPercent) : noReading}`;
  const diskLine = (m: DeviceStatusView['metrics']) => `${t('Disk', 'ডিস্ক', 'Disk')}: ${m?.disk
    ? `${pct(m.disk.usedPercent)} ${t('used', 'ব্যবহৃত', 'used')} · ${gb(m.disk.freeBytes)} ${t('free', 'খালি', 'free')}`
    : m?.storagePercent !== undefined ? `${pct(m.storagePercent)} ${t('used', 'ব্যবহৃত', 'used')}` : noReading}`;
  const networkLine = (m: DeviceStatusView['metrics']) => {
    const label = t('Network', 'নেটওয়ার্ক', 'Network');
    if (!m?.network) return m?.gatewayReachable !== undefined ? `${label}: ${m.gatewayReachable ? t('gateway reachable', 'গেটওয়েতে সংযোগ আছে', 'gateway reachable') : t('gateway did not respond', 'গেটওয়ে সাড়া দেয়নি', 'gateway sara dey ni')}` : `${label}: ${noReading}`;
    const gateway = m.network.gatewayReachable
      ? `${t('gateway', 'গেটওয়ে', 'gateway')} ${m.network.gatewayLatencyMs !== null ? ms(m.network.gatewayLatencyMs) : t('reachable', 'সংযোগ আছে', 'reachable')}`
      : t('gateway did not respond', 'গেটওয়ে সাড়া দেয়নি', 'gateway sara dey ni');
    const dns = m.network.dnsReachable
      ? `DNS ${m.network.dnsLatencyMs !== null ? ms(m.network.dnsLatencyMs) : t('reachable', 'সংযোগ আছে', 'reachable')}`
      : t('DNS did not respond', 'DNS সাড়া দেয়নি', 'DNS sara dey ni');
    const extras = [
      m.network.gatewayJitterMs !== null ? `jitter ${ms(m.network.gatewayJitterMs)}` : '',
      m.network.packetLossPercent !== null ? `loss ${pct(m.network.packetLossPercent)}` : '',
      m.network.externalLatencyMs !== null ? `${t('internet', 'ইন্টারনেট', 'internet')} ${ms(m.network.externalLatencyMs)}` : '',
      m.network.wifiSignalPercent !== null ? `Wi-Fi ${pct(m.network.wifiSignalPercent)}` : '',
      m.network.vpnActive === true ? t('VPN on', 'VPN চালু', 'VPN on') : '',
    ].filter(Boolean);
    return `${label}: ${gateway} · ${dns}${extras.length ? ` · ${extras.join(' · ')}` : ''}`;
  };
  const topMemoryLine = (m: DeviceStatusView['metrics']) => m?.topMemory?.length
    ? `${t('Top memory', 'সবচেয়ে বেশি মেমোরি', 'Top memory')}: ${m.topMemory.map(row => `${row.name} (${number(row.memoryMb, 0)} MB)`).join(', ')}` : '';
  const topCpuLine = (m: DeviceStatusView['metrics']) => m?.topCpu?.length
    ? `${t('Top CPU', 'সবচেয়ে বেশি CPU', 'Top CPU')}: ${m.topCpu.map(row => `${row.name} (${pct(row.cpuPercent)})`).join(', ')}` : '';

  // Bug B: a specific reading ("ping koto?") only shows alerts about that signal, not disk or memory alerts.
  const focusSignal: Partial<Record<DeviceMetricFocus, string>> = { memory: 'memory', cpu: 'cpu', disk: 'storage', network: 'network' };
  const relevant = (device: DeviceStatusView) => focus === 'all' ? device.openIncidents
    : device.openIncidents.filter(item => item.signal === focusSignal[focus]);
  const lines = devices.map(device => {
    const state = plain[device.status]?.[language] ?? plain.UNKNOWN[language];
    const when = device.lastObservedAt ? reportAge(device.lastObservedAt) : '';
    const seen = when ? t(` Last report: ${when}.`, ` শেষ রিপোর্ট: ${when}।`, ` Last report: ${when}.`) : '';
    const issues = relevant(device).slice(0, 3).map(item => `\n  • ${item.title}: ${item.summary}`).join('');
    const m = device.metrics;
    if (!m) return `${device.displayName}: ${state}.${seen}${issues}`;
    const readings = focus === 'memory' ? [memoryLine(m), topMemoryLine(m)]
      : focus === 'cpu' ? [cpuLine(m), topCpuLine(m)]
      : focus === 'disk' ? [diskLine(m)]
      : focus === 'network' ? [networkLine(m)]
      : [cpuLine(m), memoryLine(m), diskLine(m), networkLine(m), topCpuLine(m), topMemoryLine(m)];
    const body = readings.filter(Boolean).map(line => `\n  • ${line}`).join('');
    // A specific reading leads with the numbers; the full status starts with the device's health.
    return focus === 'all' ? `${device.displayName}: ${state}.${seen}${body}${issues}` : `${device.displayName}:${body}${seen ? `\n ${seen.trim()}` : ''}${issues}`;
  });
  const attention = devices.some(device => focus === 'all' ? device.status === 'ACTIONABLE' || device.openIncidents.length : relevant(device).length > 0);
  const tail = attention
    ? t('\nIf you want IT to look at this, choose "Open an IT Support request".', '\nআইটি টিমকে দেখাতে চাইলে "আইটি সাপোর্ট অনুরোধ খুলুন" বেছে নিন।', '\nIT ke dekhate chaile "Open an IT Support request" choose korun.')
    : '';
  return { language, answer: lines.join('\n') + tail, confirmedFacts: devices.map(device => `${device.displayName}: ${device.status}`) };
}
