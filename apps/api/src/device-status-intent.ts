/**
 * Ask AIIT device-status intent (English, Bangla, Banglish).
 *
 * "Please check my device status" is a read-only question about the requester's own enrolled device.
 * It is answered directly from signed device telemetry, never sent to the model, never abstained and
 * never escalated to IT. Scope: only devices assigned to the requester in the requester's business unit.
 */
import type { EndpointMultiSignalHealthState, EndpointSignalKind, NearbyWifiNetwork } from '../../../packages/shared/src/terminal-contracts.ts';
import { detectSupportLanguage, type SupportLanguage } from '../../../packages/shared/src/ai-orchestrator-contract.ts';
import { rootCauseDetailsSchema } from '../../../packages/shared/src/root-cause-telemetry.ts';
import type { DeviceIdentityFields } from '../../../packages/shared/src/device-identity.ts';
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

export type DeviceMetricFocus = 'all' | 'memory' | 'cpu' | 'disk' | 'network' | 'wifi';

// Bangla letters such as "য়" have two encodings, so both the message and these patterns are compared in NFC form.
const nfc = (pattern: RegExp) => new RegExp(pattern.source.normalize('NFC'), pattern.flags);
const wifiScanAsks = [
  /\b(?:best|strongest)\s+(?:(?:available|nearby|secured?)\s+)*wi[\s-]?fi\b/i,
  /\b(?:which|what)\s+(?:\w+\s+)?wi[\s-]?fi\b[^.?!]*\b(?:connect|join|use|choose|pick|select|best|better|strongest|good)\b/i,
  /\bwi[\s-]?fi\b[^.?!]{0,20}\b(?:should i|is (?:the )?(?:best|strongest))\b/i,
  /\b(?:recommend|suggest)\b[^.?!]{0,20}\bwi[\s-]?fi\b/i,
  /\b(?:available|nearby)\s+(?:secured?\s+)?wi[\s-]?fi\b/i,
  /\bwi[\s-]?fi(?:\s+networks?|s)?\s+(?:(?:are|is)\s+)?(?:available|nearby|near me|around)\b/i,
  /\bscan\b[^.?!]{0,20}\bwi[\s-]?fi\b/i,
  /\b(?:list|show)\b[^.?!]{0,20}\bwi[\s-]?fi\s+(?:networks|signals)\b/i,
  /\bwi[\s-]?fi\s+(?:(?:signals?|networks?)\s+)?(?:list|scan|dbm?)\b/i,
  // Banglish: "kon wifi valo", "wifi konta valo", "ashe pashe ki ki wifi ache".
  /\b(?:kon|valo|bhalo)\s+wi[\s-]?fi\b|\bwi[\s-]?fi\s+(?:konta|kongulo|gulo)\b/i,
  /\b(?:ashe\s*pashe|ashepasher|kachakachi)\b[^.?!]{0,20}\bwi[\s-]?fi\b/i,
  nfc(/(?:কোন|সেরা|সবচেয়ে ভালো|আশেপাশের|আশেপাশে|কাছাকাছি)\s+(?:\S+\s+)?(?:ওয়াইফাই|ওয়াই-ফাই|wi-?fi)/iu),
  nfc(/(?:ওয়াইফাই|ওয়াই-ফাই|wi-?fi)\S*\s+(?:(?:সিগন্যাল|নেটওয়ার্ক)\S*\s+)?(?:কোনটা|কোনটি|লিস্ট|তালিকা|স্ক্যান|ডিবি)/iu),
];
/** Faults, causes and other Wi-Fi topics ("best Wi-Fi channel", "no available Wi-Fi") belong to the diagnosis or the model. */
const notWifiScan = nfc(/\b(?:no|not|cannot|\w+n['’]t|dont|cant|wont|why|keno|na|nai|nei|fail\w*|error|broken|password|router|channel|extender|adapter|driver|speed\s*test|wi-?fi\s+speed)\b|(?:^|\s)(?:না|নাই|নেই|কেন)(?=$|[\s।?!,])|পাসওয়ার্ড|রাউটার|স্পিড/iu);

/** "available wifi", "best wifi", "which wifi should I connect", "wifi dbm", "kon wifi valo", "কোন ওয়াইফাই ভালো". */
export function isWifiScanIntent(message: string): boolean {
  const text = message.normalize('NFC').trim();
  return text.length <= 200 && !notWifiScan.test(text) && wifiScanAsks.some(pattern => pattern.test(text));
}

/** "How do I free it / why is it high / reduce it" asks for advice, which goes to the model with the device snapshot. */
const troubleshooting = /\b(?:why|keno|kno|how (?:do|can|to|should|would)|kivabe|kibhabe|kemne|kibabe|komabo|komano|komate|kombe|reduce|lower|decrease|fix|solve|repair|free up|clean\w*|clear\w*|speed up|improve|optimi[sz]e|slow\w*|lag\w*|hang\w*|freez\w*|stuck|crash\w*|error|problem|issue|somossa|shomossa|thik korbo|thik kori)\b|AIIT noticed|AIIT আমার ডিভাইসে দেখেছে|কেন|কিভাবে|কীভাবে|কমাব|কমানো|কমাতে|ঠিক কর|সমস্যা|ধীর|স্লো|হ্যাং/i;
const metricWords: [Exclude<DeviceMetricFocus, 'all' | 'wifi'>, RegExp][] = [
  ['memory', /\b(?:ram|memory|swap)\b|মেম[োে]?রি|র‍্যাম|র্যাম/i],
  ['cpu', /\b(?:cpu|processor)\b|সিপিইউ|প্রসেসর/i],
  ['disk', /\b(?:disk|storage|drive|ssd|hdd|disk space|free space)\b|ডিস্ক|স্টোরেজ|জায়গা|জায়গা/i],
  ['network', /\b(?:network|wi-?fi|internet|gateway|dns|latency|ping)\b|নেটওয়ার্ক|ইন্টারনেট|ওয়াইফাই/i],
];
/** An explicit internet speed test ask: Tier 1 diag.network.speed_test measures it, not the telemetry reading. */
export const speedTestAsk = /\b(?:internet|net|wifi|wi-fi|download|upload|connection)\s+speed\b|\bspeed\s*test\b|স্পিড|speed koto/i;
/** A traceroute ask: "traceroute", "trace route to 8.8.8.8", "tracert google.com", "ট্রেসরুট". Tier 1 diag.network.traceroute runs it. */
export const tracerouteAsk = /\btrace[\s-]?route\b|\btrace\s+(?:the\s+|a\s+|my\s+)?(?:network\s+)?route\b|\btracert\b|\btracepath\b|ট্রেস[\s-]*রুট/i;
/**
 * The host or address a traceroute ask names, as typed, or null when it names none. Not validated here: runTraceroute
 * refuses private, internal and malformed targets, so "traceroute 192.168.1.1" is refused and never replaced by the default.
 */
export function tracerouteTarget(message: string): string | null {
  for (const word of message.normalize('NFC').split(/[\s,]+/)) {
    const token = word.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/^["'“‘(<[]+/, '').split('/')[0]!.split('@').at(-1)!
      .replace(/["'”’)>\]?!.:।]+$/, '').replace(/-?[\u0980-\u09FF]+$/, '');
    if (/^localhost\b/i.test(token) || /^\d+(?:\.\d+){3}/.test(token) || /^[^.]+(?:\.[^.]+)*\.[a-z]{2,}/i.test(token) ||
      /^[0-9a-f]*:[0-9a-f:.]*:[0-9a-f.]*$/i.test(token)) return token.slice(0, 253);
  }
  return null;
}
/** A request for a reading: "what is", "how much", "usage now", "koto", "কত". */
const readingAsk = /\b(?:what(?:'s| is| are)?|how much|how many|current\w*|now|right now|usage|used|use|in use|free|left|available|remaining|level|percent\w*|status|reading|show|tell|check|koto|kot|ekhon|baki|khali)\b|কত|এখন|ব্যবহার|খালি|বাকি|অবস্থা/i;
/** "device details" / "laptop specs", and the reversed "full details of my device" / "info about my computer". */
const deviceDetails = /\b(?:device|computer|laptop|pc|mac|machine)\b[^.?!]{0,20}\b(?:details|info|information|specs?|stats|summary|metrics)\b|\b(?:details|info|information|specs?|stats|summary|metrics)\s+(?:of|about|on|for)\s+(?:my|this|the)?\s*(?:device|computer|laptop|pc|mac|machine)\b/i;

/**
 * What live reading a read-only question asks for, or null when it is not a pure reading question.
 * "What is memory usage now?" -> 'memory'; "Check my device status" -> 'all'; "Why is my RAM high?" -> null (model).
 */
export function detectDeviceMetricFocus(message: string): DeviceMetricFocus | null {
  if (isWifiScanIntent(message)) return 'wifi';
  const text = message.normalize('NFC').trim();
  if (!text || text.length > 200 || troubleshooting.test(text) || speedTestAsk.test(text) || tracerouteAsk.test(text)) return null;
  const foci = metricWords.filter(([, pattern]) => pattern.test(text)).map(([focus]) => focus);
  if (foci.length && readingAsk.test(text)) return foci.length === 1 ? foci[0]! : 'all';
  if (deviceDetails.test(text) || (isDeviceStatusIntent(text) && !isDeviceDiagnosisIntent(text))) return 'all';
  return null;
}

/**
 * The devices an answer may be about. In a session opened from an enrolled computer that is only this computer, so an
 * older or offline device of the same person is never reported in its place.
 */
export function focusOnActiveDevice<T extends { id: string }>(devices: T[], activeDeviceId: string | null): T[] {
  return activeDeviceId ? devices.filter(device => device.id === activeDeviceId) : devices;
}

export interface DeviceStatusView extends DeviceIdentityFields {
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
    nearbyWifi: network?.nearbyWifi,
    topCpu: top?.topCpuProcesses?.slice(0, 3).map(({ name, cpuPercent }) => ({ name, cpuPercent })),
    topMemory: top?.topMemoryProcesses?.slice(0, 3).map(({ name, memoryMb }) => ({ name, memoryMb })),
  };
}

const hiddenName = (network: NearbyWifiNetwork) => network.ssid === '<redacted>';
/** A Wi-Fi Direct hotspot of a printer, TV or display: it gives no internet, however strong it is. */
const wifiDirect = (network: NearbyWifiNetwork) => /^DIRECT-/.test(network.ssid);
/** Signal strength, plus 6 for the faster 5 / 6 GHz bands while their signal is still good. */
const wifiScore = (network: NearbyWifiNetwork) =>
  network.signalDbm + ((network.band === '5 GHz' || network.band === '6 GHz') && network.signalDbm >= -70 ? 6 : 0);

export interface WifiRecommendation {
  /** `stay`: the current network is the best or close to it; `switch`: `network` is better; `none`: no secured network to recommend. */
  action: 'stay' | 'switch' | 'none';
  network: NearbyWifiNetwork | null;
  current: NearbyWifiNetwork | null;
}

/** Deterministic, advice only. Unsecured networks and Wi-Fi Direct hotspots never win, and a `<redacted>` one only when no secured network has a name. */
export function recommendBestWifi(networks: readonly NearbyWifiNetwork[]): WifiRecommendation {
  const current = networks.find(network => network.connected) ?? null;
  const secured = networks.filter(network => network.secured && !wifiDirect(network));
  const named = secured.filter(network => !hiddenName(network));
  const candidates = named.length ? named : secured;
  if (!candidates.length) return { action: 'none', network: null, current };
  const best = candidates.reduce((top, network) => wifiScore(network) > wifiScore(top) ? network : top);
  return current && candidates.includes(current) && wifiScore(best) - wifiScore(current) <= 5
    ? { action: 'stay', network: current, current } : { action: 'switch', network: best, current };
}

type Translate = (en: string, bn: string, banglish: string) => string;

/** The nearby network list and the recommendation. Radio values keep the digits the system's own Wi-Fi tools show. */
function wifiLines(networks: NearbyWifiNetwork[] | undefined, t: Translate): string {
  if (!networks) {
    return `\n  • ${t('No fresh Wi-Fi scan from this device right now. Check that Wi-Fi is on and the AIIT agent is running and up to date. On Windows 11, Location services must also be on for a scan.',
      'এই মুহূর্তে এই ডিভাইস থেকে নতুন কোনো ওয়াইফাই স্ক্যান নেই। ওয়াইফাই চালু আছে কি না এবং AIIT এজেন্ট চলছে ও আপডেট আছে কি না দেখুন। Windows 11-এ স্ক্যানের জন্য Location services-ও চালু থাকতে হবে।',
      'Ekhon ei device theke notun kono Wi-Fi scan nei. Wi-Fi on ache kina ar AIIT agent cholche o update ache kina dekhun. Windows 11 e scan er jonno Location services o on thakte hobe.')}`;
  }
  if (!networks.length) {
    return `\n  • ${t('The last scan found no Wi-Fi network with a signal reading.', 'শেষ স্ক্যানে সিগন্যালসহ কোনো ওয়াইফাই পাওয়া যায়নি।', 'Last scan e signal soho kono Wi-Fi pawa jay ni.')}`;
  }
  const signal = (network: NearbyWifiNetwork) => `${network.signalDbm} dBm${network.band === 'unknown' ? '' : t(` on ${network.band}`, `, ${network.band}`, `, ${network.band}`)}`;
  const list = networks.map(network => {
    const radio = [network.band === 'unknown' ? '' : network.band, network.channel === null ? '' : t(`channel ${network.channel}`, `চ্যানেল ${network.channel}`, `channel ${network.channel}`)].filter(Boolean).join(', ');
    const security = network.secured ? network.security : `${network.security}, ${t('not secured', 'সুরক্ষিত নয়', 'secured na')}`;
    return `\n  • ${network.ssid}: ${[`${network.signalDbm} dBm (${network.signalPercent}%)`, radio, security].filter(Boolean).join(' · ')}${network.connected ? ` (${t('connected', 'সংযুক্ত', 'connected')})` : ''}`;
  }).join('');

  const { action, network, current } = recommendBestWifi(networks);
  let advice: string;
  if (!network) {
    advice = t('no suitable secured network is in range. AIIT does not recommend unsecured networks or printer and display hotspots (DIRECT-…).', 'কাছাকাছি উপযুক্ত কোনো সুরক্ষিত নেটওয়ার্ক নেই। AIIT অসুরক্ষিত নেটওয়ার্ক বা প্রিন্টার ও ডিসপ্লের হটস্পট (DIRECT-…) ব্যবহারের পরামর্শ দেয় না।',
      'kachakachi upojukto kono secured network nei. AIIT unsecured network ba printer / display hotspot (DIRECT-…) recommend kore na.');
  } else if (action === 'stay') {
    const name = hiddenName(network) ? t('your current network', 'আপনার বর্তমান নেটওয়ার্ক', 'apnar current network') : `"${network.ssid}"`;
    advice = t(`stay on ${name} (${signal(network)}). No other secured network here is clearly better.`,
      `${name}-এ থাকুন (${signal(network)})। এখানে এর চেয়ে স্পষ্টভাবে ভালো কোনো সুরক্ষিত নেটওয়ার্ক নেই।`,
      `${name} e thakun (${signal(network)}). Ekhane er cheye clearly valo kono secured network nei.`);
  } else {
    const where = `${signal(network)}${network.channel === null ? '' : t(`, channel ${network.channel}`, `, চ্যানেল ${network.channel}`, `, channel ${network.channel}`)}`;
    const compared = current ? t(` vs your current ${signal(current)}`, `; আপনার বর্তমান নেটওয়ার্ক ${signal(current)}`, `; apnar current network ${signal(current)}`) : '';
    const unsecured = current && !current.secured ? t(' Your current network is not secured.', ' আপনার বর্তমান নেটওয়ার্ক সুরক্ষিত নয়।', ' Apnar current network secured na.') : '';
    advice = hiddenName(network)
      ? t(`the best secured signal is ${where}${compared}, but its name is hidden from AIIT. Find it in your Wi-Fi menu.${unsecured}`,
        `সবচেয়ে ভালো সুরক্ষিত সিগন্যাল ${where}${compared}, তবে এর নাম AIIT দেখতে পায় না। আপনার Wi-Fi মেনুতে খুঁজে নিন।${unsecured}`,
        `sobcheye valo secured signal ${where}${compared}, kintu er nam AIIT dekhte pay na. Apnar Wi-Fi menu te khuje nin.${unsecured}`)
      : t(`"${network.ssid}", ${signal(network)}${compared}.${unsecured}`, `"${network.ssid}", ${signal(network)}${compared}।${unsecured}`, `"${network.ssid}", ${signal(network)}${compared}.${unsecured}`);
    advice += t(' Join only a network you are allowed to use.', ' শুধু অনুমতি আছে এমন নেটওয়ার্কে যুক্ত হোন।', ' Shudhu onumoti ache emon network e join korun.');
  }
  const hidden = networks.some(hiddenName) ? `\n ${t('macOS hides Wi-Fi names, so they show as <redacted>. To see names, open the AIIT menu bar app and choose "Enable Wi-Fi Names (Location)". Networks without a signal reading are not listed.',
    'macOS ওয়াইফাইয়ের নাম লুকিয়ে রাখে, তাই <redacted> দেখায়। নাম দেখতে AIIT মেনু বার অ্যাপে "Enable Wi-Fi Names (Location)" বেছে নিন। সিগন্যাল তথ্য ছাড়া নেটওয়ার্ক তালিকায় নেই।',
    'macOS Wi-Fi nam lukiye rakhe, tai <redacted> dekhay. Nam dekhte AIIT menu bar app e "Enable Wi-Fi Names (Location)" choose korun. Signal reading chara network list e nei.')}` : '';
  return `\n ${t('Available Wi-Fi networks', 'কাছাকাছি ওয়াইফাই নেটওয়ার্ক', 'Available Wi-Fi network')}:${list}${hidden}\n ${t('Best Wi-Fi', 'সেরা ওয়াইফাই', 'Best Wi-Fi')}: ${advice}`;
}

const plain: Record<string, Record<SupportLanguage, string>> = {
  HEALTHY: { en: 'healthy', bn: 'ভালো আছে', banglish: 'valo ache' },
  WATCHING: { en: 'being watched (a minor signal, nothing needed from you yet)', bn: 'নজরে রাখা হচ্ছে (ছোট সংকেত, এখন কিছু করতে হবে না)', banglish: 'nojore rakha hocche (choto signal, ekhon kichu korte hobe na)' },
  ACTIONABLE: { en: 'in need of attention', bn: 'মনোযোগ দরকার', banglish: 'attention dorkar' },
  RECOVERED: { en: 'recovered', bn: 'ঠিক হয়ে গেছে', banglish: 'thik hoye geche' },
  OFFLINE: { en: 'offline (it has not reported recently)', bn: 'অফলাইন (সম্প্রতি কোনো রিপোর্ট আসেনি)', banglish: 'offline (recently kono report ashe ni)' },
  UNKNOWN: { en: 'not reporting fresh health data yet', bn: 'এখনো নতুন স্বাস্থ্য তথ্য পাঠায়নি', banglish: 'ekhono notun health data pathay ni' },
};

/**
 * "Windows_Tawsif — HP EliteBook 840 G8 (Windows 11 Pro · DESKTOP-XXXX)". A hostname already shown in the display name
 * ("DESKTOP-XXXX" or the default "DESKTOP-XXXX (windows)") is not repeated; with no extra fields it is just the display name.
 */
export function deviceHeading({ displayName, machineName, hardwareModel, osName }: Pick<DeviceStatusView, 'displayName'> & DeviceIdentityFields): string {
  const shown = displayName.trim().toLowerCase();
  const host = machineName?.trim().toLowerCase();
  const repeated = !host || shown === host || shown.startsWith(`${host} (`);
  const model = hardwareModel && hardwareModel.trim().toLowerCase() !== shown ? ` — ${hardwareModel}` : '';
  const details = [osName, repeated ? '' : machineName].filter(Boolean).join(' · ');
  return `${displayName}${model}${details ? ` (${details})` : ''}`;
}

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
  if (focus === 'wifi') {
    const scans = devices.map(device => `${deviceHeading(device)}:${wifiLines(device.metrics?.nearbyWifi, t)}${
      device.lastObservedAt ? `\n ${t(`Last report: ${reportAge(device.lastObservedAt)}.`, `শেষ রিপোর্ট: ${reportAge(device.lastObservedAt)}।`, `Last report: ${reportAge(device.lastObservedAt)}.`)}` : ''}`);
    return { language, answer: scans.join('\n'), confirmedFacts: devices.map(device => `${device.displayName}: ${device.status}`) };
  }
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
    const heading = deviceHeading(device);
    if (!m) return `${heading}: ${state}.${seen}${issues}`;
    const readings = focus === 'memory' ? [memoryLine(m), topMemoryLine(m)]
      : focus === 'cpu' ? [cpuLine(m), topCpuLine(m)]
      : focus === 'disk' ? [diskLine(m)]
      : focus === 'network' ? [networkLine(m)]
      : [cpuLine(m), memoryLine(m), diskLine(m), networkLine(m), topCpuLine(m), topMemoryLine(m)];
    const body = readings.filter(Boolean).map(line => `\n  • ${line}`).join('');
    // A specific reading leads with the numbers; the full status starts with the device's health.
    return focus === 'all' ? `${heading}: ${state}.${seen}${body}${issues}` : `${heading}:${body}${seen ? `\n ${seen.trim()}` : ''}${issues}`;
  });
  const attention = devices.some(device => focus === 'all' ? device.status === 'ACTIONABLE' || device.openIncidents.length : relevant(device).length > 0);
  const tail = attention
    ? t('\nIf you want IT to look at this, choose "Open an IT Support request".', '\nআইটি টিমকে দেখাতে চাইলে "আইটি সাপোর্ট অনুরোধ খুলুন" বেছে নিন।', '\nIT ke dekhate chaile "Open an IT Support request" choose korun.')
    : '';
  return { language, answer: lines.join('\n') + tail, confirmedFacts: devices.map(device => `${device.displayName}: ${device.status}`) };
}
