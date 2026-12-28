/**
 * Modular Network & DNS Reachability / Latency Collector
 * - Linux: discovers default gateway via `/proc/net/route` (hex little-endian IPv4) or `/sbin/ip route`,
 *   inspects `/etc/resolv.conf`, measures ICMP latency and local OS DNS resolution latency.
 * - macOS: discovers default gateway via `/usr/sbin/netstat -rn -f inet` or `/sbin/route -n get default`,
 *   inspects `/etc/resolv.conf` / `/usr/sbin/scutil --dns`, measures ICMP and DNS resolution latency.
 * - Windows: IP routing and DNS client configuration from PowerShell.
 *
 * Strictly adheres to Office Infrastructure Isolation Policy: never contacts arbitrary external
 * internet hosts or unauthorized corporate directory servers; supports `'loopback_safe'` mode.
 */

import type { NearbyWifiNetwork, NetworkHealthSignal } from '../../../../packages/shared/src/index.ts';
import { cleanDeviceText } from '../../../../packages/shared/src/device-identity.ts';
import { isIP } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { collectOutlookMail } from './outlook-collector.ts';
import { queryWindows, windowsRecords, windowsSystem32 } from './windows.ts';
import type { ExecCommandResult, TelemetryCollectorConfig, TelemetryCollectorDeps } from './types.ts';

const SAFE_IPV4_OR_HOST_RE = /^[a-zA-Z0-9.:_-]{1,128}$/;

export function parseLinuxProcNetRouteGateway(routeText: string): string | null {
  for (const rawLine of routeText.split('\n').slice(1)) {
    const cols = rawLine.trim().split(/\s+/);
    if (cols.length < 4) continue;
    const destHex = cols[1];
    const gwHex = cols[2];
    const flags = parseInt(cols[3], 16);
    // RTF_UP (0x1) | RTF_GATEWAY (0x2) on destination 00000000
    if (destHex === '00000000' && /^[0-9A-Fa-f]{8}$/.test(gwHex) && (flags & 0x3) === 0x3) {
      const b0 = parseInt(gwHex.slice(6, 8), 16);
      const b1 = parseInt(gwHex.slice(4, 6), 16);
      const b2 = parseInt(gwHex.slice(2, 4), 16);
      const b3 = parseInt(gwHex.slice(0, 2), 16);
      const ip = `${b0}.${b1}.${b2}.${b3}`;
      if (ip !== '0.0.0.0') return ip;
    }
  }
  return null;
}

export function parseMacOsDefaultGateway(netstatStdout: string): string | null {
  for (const rawLine of netstatStdout.split('\n')) {
    const cols = rawLine.trim().split(/\s+/);
    if (cols.length >= 2 && (cols[0] === 'default' || cols[0] === '0.0.0.0/0')) {
      const candidate = cols[1];
      if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(candidate)) return candidate;
    }
  }
  return null;
}

export function parseResolvConfNameserver(resolvText: string): string | null {
  for (const rawLine of resolvText.split('\n')) {
    const line = rawLine.split('#')[0]?.trim() || '';
    const m = /^nameserver\s+([a-zA-Z0-9.:%-]+)$/i.exec(line);
    if (m && m[1]) return m[1].slice(0, 128);
  }
  return null;
}

/** One reply time. The word before it is translated on Windows ("time=12ms", "Zeit=12ms", "temps=12 ms"), so any word is accepted. */
const REPLY_TIME = /\p{L}[=<]\s*(\d+(?:\.\d+)?)\s*ms/giu;

export function parsePingLatencyMs(pingStdout: string): number | null {
  const m = [...pingStdout.matchAll(REPLY_TIME)][0];
  if (!m) return null;
  const val = Number(m[1]);
  return Number.isFinite(val) && val >= 0 ? Math.round(val * 100) / 100 : null;
}

export interface PingSeries { samplesMs: number[]; avgMs: number | null; jitterMs: number | null; lossPercent: number | null }
const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * Every reply time in a multi-ping run plus the summary loss line (macOS/Linux "20.0% packet loss",
 * Windows "(20% loss)"). Jitter is the mean absolute difference between consecutive replies (RFC 3550 style).
 */
export function parsePingSeries(stdout: string): PingSeries {
  const replies = [...stdout.matchAll(REPLY_TIME)].map(match => Number(match[1]))
    .filter(value => Number.isFinite(value) && value >= 0 && value <= 120_000).slice(0, 20);
  // macOS/Linux summary "min/avg/max/stddev = 3.710/3.710/3.710/nan ms": with a single reply the stddev is "nan",
  // so take only the finite avg, and only when no per-reply line was captured.
  const summaryAvg = /=\s*[\d.]+\/(\d+(?:\.\d+)?)\/[\d.]+\/(?:[\d.]+|nan)\s*ms/i.exec(stdout);
  const fallback = summaryAvg ? Number(summaryAvg[1]) : NaN;
  const samplesMs = replies.length ? replies : Number.isFinite(fallback) && fallback >= 0 && fallback <= 120_000 ? [round2(fallback)] : [];
  const loss = /\b(\d+(?:\.\d+)?)%\s+(?:packet\s+)?loss\b/i.exec(stdout);
  const lossPercent = loss && Number(loss[1]) <= 100 ? Number(loss[1]) : null;
  const avgMs = samplesMs.length ? round2(samplesMs.reduce((sum, value) => sum + value, 0) / samplesMs.length) : null;
  const jitterMs = samplesMs.length >= 2
    ? round2(samplesMs.slice(1).reduce((sum, value, index) => sum + Math.abs(value - samplesMs[index]!), 0) / (samplesMs.length - 1)) : null;
  return { samplesMs, avgMs, jitterMs, lossPercent };
}

/** Allowlisted public IPv4 targets for the external path probe; anything else falls back to 1.1.1.1. */
export const EXTERNAL_PING_TARGETS = new Set(['1.1.1.1', '1.0.0.1', '8.8.8.8', '8.8.4.4', '9.9.9.9', '149.112.112.112']);
export function externalPingTarget(configured?: string): string {
  const target = configured?.trim();
  return target && isIP(target) === 4 && EXTERNAL_PING_TARGETS.has(target) ? target : '1.1.1.1';
}

/** Five bounded pings as an argument array (never a shell string). The target is an IPv4 address or validated host. */
export async function pingSeries(deps: TelemetryCollectorDeps, target: string, count = 5): Promise<PingSeries & { reachable: boolean }> {
  const none = { samplesMs: [], avgMs: null, jitterMs: null, lossPercent: null, reachable: false };
  if (!target || target.startsWith('-') || !SAFE_IPV4_OR_HOST_RE.test(target)) return none;
  const n = String(Math.max(1, Math.min(10, count)));
  const [bin, args, timeout] = deps.platform === 'windows'
    ? [windowsSystem32 + '\\ping.exe', ['-n', n, '-w', '1000', target], 2000 + 1100 * Number(n)]
    : deps.platform === 'macos'
      ? ['/sbin/ping', ['-n', '-c', n, '-i', '0.2', '-t', '4', target], 6000]
      : ['/bin/ping', ['-n', '-c', n, '-i', '0.2', '-W', '1', target], 6000];
  const result = await deps.execCommand(bin, args, timeout).catch(() => null);
  if (!result) return none;
  const series = parsePingSeries(result.stdout);
  const replied = series.samplesMs.length > 0 && (deps.platform !== 'windows' || /\bTTL=\d+/i.test(result.stdout));
  const lossPercent = series.lossPercent ?? (replied ? round2((1 - series.samplesMs.length / Number(n)) * 100) : result.stdout ? 100 : null);
  return { ...series, lossPercent, reachable: replied };
}

/** Radio readings of the current Wi-Fi link: signal quality %, channel and transmit rate. Carries no network name. */
export interface WifiReading { signalPercent: number | null; channel: number | null; txRateMbps: number | null }
const noWifi: WifiReading = { signalPercent: null, channel: null, txRateMbps: null };
const dbmToPercent = (dbm: number) => Math.max(0, Math.min(100, Math.round(2 * (dbm + 100))));
const channelOf = (value: string | undefined) => {
  const channel = Number(value);
  return Number.isInteger(channel) && channel >= 1 && channel <= 233 ? channel : null;
};
const rateOf = (value: string | undefined) => {
  const rate = Number(value);
  return Number.isFinite(rate) && rate >= 0 && rate <= 100_000 ? round2(rate) : null;
};

/** macOS `system_profiler SPAirPortDataType`: only the "Current Network Information" block. */
export function parseMacWifi(stdout: string): WifiReading {
  const current = stdout.split(/Current Network Information:/)[1]?.split(/Other Local Wi-Fi Networks:/)[0];
  if (!current) return noWifi;
  const signal = /Signal \/ Noise:\s*(-?\d+)\s*dBm/i.exec(current);
  return {
    signalPercent: signal ? dbmToPercent(Number(signal[1])) : null,
    channel: channelOf(/^\s*Channel:\s*(\d+)/m.exec(current)?.[1]),
    txRateMbps: rateOf(/^\s*Transmit Rate:\s*(\d+(?:\.\d+)?)/m.exec(current)?.[1]),
  };
}

/** Windows `netsh wlan show interfaces` (English labels). */
export function parseWindowsWifi(stdout: string): WifiReading {
  if (!/^\s*State\s*:\s*connected/im.test(stdout)) return noWifi;
  const signal = /^\s*Signal\s*:\s*(\d{1,3})%/im.exec(stdout);
  return {
    signalPercent: signal && Number(signal[1]) <= 100 ? Number(signal[1]) : null,
    channel: channelOf(/^\s*Channel\s*:\s*(\d+)/im.exec(stdout)?.[1]),
    txRateMbps: rateOf(/^\s*Transmit rate \(Mbps\)\s*:\s*(\d+(?:\.\d+)?)/im.exec(stdout)?.[1]),
  };
}

/** Linux `/proc/net/wireless`: link quality (out of 70) for the first wireless interface. */
export function parseLinuxWireless(text: string, iface?: string): WifiReading {
  for (const line of text.split('\n').slice(2)) {
    const match = /^\s*([A-Za-z0-9_.-]{1,15}):\s+\S+\s+(\d+(?:\.\d+)?)\.?\s+(-?\d+(?:\.\d+)?)\.?/.exec(line);
    if (!match || (iface && match[1] !== iface)) continue;
    const quality = Number(match[2]);
    const level = Number(match[3]);
    const signalPercent = quality > 0 && quality <= 70 ? Math.round(quality / 70 * 100) : level < 0 && level > -110 ? dbmToPercent(level) : null;
    return { signalPercent, channel: null, txRateMbps: null };
  }
  return noWifi;
}

/** `system_profiler` prints this instead of a network name: only an app with Location permission sees names. */
const REDACTED_SSID = '<redacted>';
const MAX_NEARBY_WIFI = 10;
type WifiBand = NearbyWifiNetwork['band'];

/** An explicit band wins, because 6 GHz reuses the channel numbers of the other bands. */
function wifiBand(channel: number | null, hint = ''): WifiBand {
  const named = /(?<![\d.])(2\.4|2|5|6)\s*GHz/i.exec(hint)?.[1];
  if (named) return named === '5' ? '5 GHz' : named === '6' ? '6 GHz' : '2.4 GHz';
  if (channel === null) return 'unknown';
  return channel <= 14 ? '2.4 GHz' : channel > 177 ? '6 GHz' : channel >= 32 ? '5 GHz' : 'unknown';
}

/** One clean entry, or null without a name or a signal reading: a missing signal is never guessed. */
function nearbyNetwork(raw: { ssid: string; dbm: number; percent?: number; channel?: string; bandHint?: string; security?: string; connected: boolean }): NearbyWifiNetwork | null {
  const ssid = cleanDeviceText(raw.ssid, 32);
  if (!ssid || !Number.isFinite(raw.dbm) || raw.dbm < -120 || raw.dbm > 0) return null;
  const channel = channelOf(raw.channel);
  const security = cleanDeviceText(raw.security, 48) ?? 'Unknown';
  return { ssid, signalDbm: raw.dbm, signalPercent: raw.percent ?? dbmToPercent(raw.dbm), band: wifiBand(channel, raw.bandHint), channel,
    security, secured: /WPA/i.test(security), connected: raw.connected };
}

/** Windows and Linux report signal quality, not dBm. */
const percentNetwork = (percent: number, rest: Omit<Parameters<typeof nearbyNetwork>[0], 'dbm' | 'percent'>) =>
  percent >= 0 && percent <= 100 ? nearbyNetwork({ ...rest, percent, dbm: Math.round(percent / 2 - 100) }) : null;

/**
 * One entry per network name with its strongest signal, strongest first, at most 10. `<redacted>` entries may be
 * different networks, so they are never merged. The connected network always keeps a place in the list.
 */
export function rankNearbyWifi(found: (NearbyWifiNetwork | null)[]): NearbyWifiNetwork[] {
  const networks: NearbyWifiNetwork[] = [];
  for (const item of found) {
    if (!item) continue;
    const index = item.ssid === REDACTED_SSID ? -1 : networks.findIndex(known => known.ssid === item.ssid);
    if (index < 0) { networks.push(item); continue; }
    const known = networks[index]!;
    networks[index] = { ...(item.signalDbm > known.signalDbm ? item : known), connected: item.connected || known.connected };
  }
  networks.sort((a, b) => b.signalDbm - a.signalDbm || Number(b.connected) - Number(a.connected));
  const top = networks.slice(0, MAX_NEARBY_WIFI);
  const current = networks.find(item => item.connected);
  if (current && !top.includes(current)) top[MAX_NEARBY_WIFI - 1] = current;
  return top;
}

/** Windows `netsh wlan show networks mode=bssid` plus `show interfaces` (English labels). BSSID values are never captured. */
export function parseWindowsNearbyWifi(networksStdout: string, interfacesStdout = ''): NearbyWifiNetwork[] {
  const link = interfacesStdout.split(/^\s*Name\s*:/im).find(block => /^\s*State\s*:\s*connected\s*$/im.test(block)) ?? '';
  const current = cleanDeviceText(/^\s*SSID\s*:(.*)$/im.exec(link)?.[1], 32);
  return rankNearbyWifi(networksStdout.split(/^(?=\s*SSID \d+\s*:)/im).flatMap(block => {
    const ssid = /^\s*SSID \d+\s*:(.*)$/im.exec(block)?.[1];
    if (ssid === undefined) return [];
    const security = /^\s*Authentication\s*:\s*(\S.*)$/im.exec(block)?.[1];
    return block.split(/^\s*BSSID \d+\s*:.*$/im).slice(1).map(ap => percentNetwork(Number(/^\s*Signal\s*:\s*(\d{1,3})%/im.exec(ap)?.[1] ?? NaN), {
      ssid, security, channel: /^\s*Channel\s*:\s*(\d+)/im.exec(ap)?.[1],
      bandHint: /^\s*(?:Band|Radio type)\s*:.*GHz.*$/im.exec(ap)?.[0],
      connected: current !== undefined && cleanDeviceText(ssid, 32) === current,
    }));
  }));
}

/**
 * macOS `system_profiler SPAirPortDataType`: the current and the other local networks, told apart by indentation because a
 * name may itself contain ":". macOS gives many entries no "Signal / Noise" line; those have no dBm and are left out.
 */
export function parseMacNearbyWifi(stdout: string): NearbyWifiNetwork[] {
  const found: (NearbyWifiNetwork | null)[] = [];
  let section: { indent: number; connected: boolean } | null = null;
  let entry: { ssid: string; fields: Record<string, string> } | null = null;
  const flush = () => {
    if (entry && section) {
      const { ssid, fields } = entry;
      found.push(nearbyNetwork({ ssid, connected: section.connected, dbm: Number(/^(-?\d+)\s*dBm/.exec(fields['Signal / Noise'] ?? '')?.[1] ?? NaN),
        channel: /^\d+/.exec(fields.Channel ?? '')?.[0], bandHint: /\([^)]*/.exec(fields.Channel ?? '')?.[0], security: fields.Security }));
    }
    entry = null;
  };
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const indent = line.length - line.trimStart().length;
    const heading = /^\s*(Current Network Information|Other Local Wi-Fi Networks):\s*$/.exec(line);
    if (heading && (!section || indent <= section.indent)) {
      flush();
      section = { indent, connected: heading[1]!.startsWith('Current') };
    } else if (section && indent <= section.indent) {
      flush();
      section = null;
    } else if (section && indent === section.indent + 2) {
      flush();
      const name = /^\s*(\S.*):\s*$/.exec(line)?.[1];
      if (name) entry = { ssid: name, fields: {} };
    } else if (entry) {
      const field = /^\s*([^:]+):\s*(.*)$/.exec(line);
      if (field) (entry as { fields: Record<string, string> }).fields[field[1]!.trim()] = field[2]!.trim();
    }
  }
  flush();
  return rankNearbyWifi(found);
}

/** Linux `nmcli -t -f IN-USE,SSID,SIGNAL,FREQ,CHAN,SECURITY dev wifi list`: ":" and "\" inside a value are backslash-escaped. */
export function parseLinuxNearbyWifi(stdout: string): NearbyWifiNetwork[] {
  return rankNearbyWifi(stdout.split(/\r?\n/).map(line => {
    const fields = [...line.matchAll(/((?:\\.|[^\\:])*)(?::|$)/g)].map(match => match[1]!.replace(/\\(.)/g, '$1'));
    const [inUse, ssid, signal, freq, channel, security] = fields;
    if (!ssid || !/^\d{1,3}$/.test(signal ?? '')) return null;
    const mhz = parseInt(freq ?? '', 10);
    return percentNetwork(Number(signal), { ssid, channel, security: !security || security === '--' ? 'Open' : security, connected: inUse === '*',
      bandHint: mhz >= 5925 ? '6 GHz' : mhz >= 4900 ? '5 GHz' : mhz >= 2400 && mhz < 2500 ? '2.4 GHz' : '' });
  }));
}

/** The command that describes the current Wi-Fi link: the macOS report also lists the nearby networks. */
function wifiLinkCommand(deps: TelemetryCollectorDeps): Promise<ExecCommandResult | null> {
  return (deps.platform === 'macos' ? deps.execCommand('/usr/sbin/system_profiler', ['SPAirPortDataType'], 5000)
    : deps.execCommand(windowsSystem32 + '\\netsh.exe', ['wlan', 'show', 'interfaces'], 3000)).catch(() => null);
}

const NATIVE_WIFI_MAX_BYTES = 64 * 1024;
const NATIVE_WIFI_MAX_AGE_MS = 180_000;

/**
 * The scan AIIT.app writes with Location permission, so macOS shows real names and a signal for every network. Null unless
 * it is small, version 1, at most 3 minutes old and has a usable network. Every field is checked again: unknown keys are
 * dropped, and `secured` is derived from the security name instead of being trusted.
 */
export function parseNativeWifiScan(text: string, nowMs: number): NearbyWifiNetwork[] | null {
  if (Buffer.byteLength(text) >= NATIVE_WIFI_MAX_BYTES) return null;
  let scan: { version?: unknown; updatedAt?: unknown; networks?: unknown } | null;
  try { scan = JSON.parse(text); } catch { return null; }
  if (!scan || scan.version !== 1 || typeof scan.updatedAt !== 'string' || !Array.isArray(scan.networks)) return null;
  const age = nowMs - Date.parse(scan.updatedAt);
  // updatedAt has whole seconds; a little clock rounding is fine, a future date is not.
  if (!(age >= -5_000 && age <= NATIVE_WIFI_MAX_AGE_MS)) return null;
  const networks = rankNearbyWifi(scan.networks.map((item: Record<string, unknown> | null) =>
    item && typeof item === 'object' && typeof item.ssid === 'string' && Number.isInteger(item.signalDbm)
      ? nearbyNetwork({ ssid: item.ssid, dbm: Number(item.signalDbm), channel: typeof item.channel === 'number' ? String(item.channel) : undefined,
        bandHint: typeof item.band === 'string' ? item.band : undefined, security: typeof item.security === 'string' ? item.security : undefined,
        connected: item.connected === true }) : null));
  return networks.length ? networks : null;
}

function nativeWifiScan(deps: TelemetryCollectorDeps, configured?: string): NearbyWifiNetwork[] | null {
  for (const file of [configured, path.join(os.homedir(), 'Library/Application Support/AIIT/wifi-scan.json'), path.join(process.cwd(), '.data/wifi-scan.json')]) {
    try {
      const networks = file && deps.exists(file) ? parseNativeWifiScan(deps.readFile(file), deps.now()) : null;
      if (networks) return networks;
    } catch { /* unreadable: try the next place */ }
  }
  return null;
}

const NEARBY_WIFI_CACHE_MS = 60_000;
const nearbyWifiCache = new WeakMap<TelemetryCollectorDeps, { at: number; networks: Promise<NearbyWifiNetwork[] | null> }>();

/**
 * Read-only scan of nearby networks; null when the operating system refuses or has no tool for it. Commands run at most
 * once a minute per agent. On macOS a fresh scan from AIIT.app wins, and is read every time so a new one shows at once.
 */
export async function collectNearbyWifi(deps: TelemetryCollectorDeps, link = () => wifiLinkCommand(deps), nativeFile?: string): Promise<NearbyWifiNetwork[] | null> {
  const native = deps.platform === 'macos' ? nativeWifiScan(deps, nativeFile) : null;
  if (native) return native;
  const now = deps.now();
  const cached = nearbyWifiCache.get(deps);
  if (cached && now >= cached.at && now - cached.at < NEARBY_WIFI_CACHE_MS) return cached.networks;
  const scan = async () => {
    if (deps.platform === 'macos') {
      const report = await link();
      return report?.exitCode === 0 ? parseMacNearbyWifi(report.stdout) : null;
    }
    if (deps.platform === 'windows') {
      const [list, current] = await Promise.all([deps.execCommand(windowsSystem32 + '\\netsh.exe', ['wlan', 'show', 'networks', 'mode=bssid'], 5000), link()]);
      return list.exitCode === 0 ? parseWindowsNearbyWifi(list.stdout, current?.exitCode === 0 ? current.stdout : '') : null;
    }
    if (!deps.exists('/usr/bin/nmcli')) return null;
    const list = await deps.execCommand('/usr/bin/nmcli', ['-t', '-f', 'IN-USE,SSID,SIGNAL,FREQ,CHAN,SECURITY', 'dev', 'wifi', 'list'], 8000);
    return list.exitCode === 0 ? parseLinuxNearbyWifi(list.stdout) : null;
  };
  const networks = scan().catch(() => null);
  nearbyWifiCache.set(deps, { at: now, networks });
  return networks;
}

async function wifiReading(deps: TelemetryCollectorDeps, link: () => Promise<ExecCommandResult | null>): Promise<WifiReading> {
  if (deps.platform === 'macos') {
    const result = await link();
    return result?.exitCode === 0 ? parseMacWifi(result.stdout) : noWifi;
  }
  if (deps.platform === 'windows') {
    const result = await link();
    return result?.exitCode === 0 ? parseWindowsWifi(result.stdout) : noWifi;
  }
  try { return deps.exists('/proc/net/wireless') ? parseLinuxWireless(deps.readFile('/proc/net/wireless')) : noWifi; } catch { return noWifi; }
}

const tunnelInterface = /^(?:utun|tun|tap|wg|ppp|ipsec|gpd|vpn)\d*$/i;

/** True when a VPN is connected: a configured macOS VPN service, a VPN adapter that is up, or a tunnel route. */
export async function detectVpn(deps: TelemetryCollectorDeps): Promise<boolean | null> {
  if (deps.platform === 'macos') {
    const [services, route] = await Promise.all([
      deps.execCommand('/usr/sbin/scutil', ['--nc', 'list'], 2000).catch(() => null),
      deps.execCommand('/sbin/route', ['-n', 'get', 'default'], 2000).catch(() => null),
    ]);
    if (!services && !route) return null;
    const iface = route?.exitCode === 0 ? /^\s*interface:\s*(\S+)\s*$/m.exec(route.stdout)?.[1] : undefined;
    return /\(Connected\)/.test(services?.stdout ?? '') || (!!iface && tunnelInterface.test(iface));
  }
  if (deps.platform === 'windows') {
    const count = await queryWindows(deps,
      "@(Get-NetAdapter | Where-Object { $_.Status -eq 'Up' -and $_.InterfaceDescription -match 'VPN|WireGuard|Wintun|TAP-Windows|AnyConnect|Fortinet|PANGP|GlobalProtect|Juniper|Pulse Secure|OpenVPN' }).Count");
    return typeof count === 'number' ? count > 0 : null;
  }
  try {
    if (!deps.exists('/proc/net/route')) return null;
    return deps.readFile('/proc/net/route').split('\n').slice(1).some(line => tunnelInterface.test(line.trim().split(/\s+/)[0] ?? ''));
  } catch { return null; }
}

async function discoverDefaultGateway(deps: TelemetryCollectorDeps): Promise<string | null> {
  if (deps.platform === 'linux') {
    try {
      if (deps.exists('/proc/net/route')) {
        const gw = parseLinuxProcNetRouteGateway(deps.readFile('/proc/net/route'));
        if (gw) return gw;
      }
    } catch {
      // Fall back to ip route
    }
    const ipBin = deps.exists('/sbin/ip') ? '/sbin/ip' : '/usr/sbin/ip';
    const res = await deps.execCommand(ipBin, ['route', 'show', 'default'], 2500);
    if (res.exitCode === 0) {
      const m = /default\s+via\s+(\d{1,3}(?:\.\d{1,3}){3})/.exec(res.stdout);
      if (m?.[1]) return m[1];
    }
    return null;
  }

  if (deps.platform === 'macos') {
    const res = await deps.execCommand('/usr/sbin/netstat', ['-rn', '-f', 'inet'], 2500);
    if (res.exitCode === 0) {
      const gw = parseMacOsDefaultGateway(res.stdout);
      if (gw) return gw;
    }
    const fallback = await deps.execCommand('/sbin/route', ['-n', 'get', 'default'], 2500);
    const ip = /^\s*gateway:\s+(\S+)/m.exec(fallback.stdout)?.[1];
    return fallback.exitCode === 0 && ip && isIP(ip) === 4 ? ip : null;
  }

  const route = windowsRecords(await queryWindows(deps,
    "Get-NetRoute -AddressFamily IPv4 -DestinationPrefix '0.0.0.0/0' | Where-Object NextHop -ne '0.0.0.0' | Sort-Object RouteMetric | Select-Object -First 1 NextHop | ConvertTo-Json -Compress"))[0];
  return typeof route?.NextHop === 'string' && isIP(route.NextHop) === 4 ? route.NextHop : null;
}

async function discoverDnsResolver(deps: TelemetryCollectorDeps): Promise<string | null> {
  if (deps.platform === 'linux' || deps.platform === 'macos') {
    try {
      if (deps.exists('/etc/resolv.conf')) {
        const ns = parseResolvConfNameserver(deps.readFile('/etc/resolv.conf'));
        if (ns) return ns;
      }
    } catch {
      // Fallback below
    }
  }
  if (deps.platform === 'macos') {
    const res = await deps.execCommand('/usr/sbin/scutil', ['--dns'], 2500);
    if (res.exitCode === 0) {
      const m = /nameserver\[\d+\]\s*:\s*([a-zA-Z0-9.:%-]+)/.exec(res.stdout);
      if (m?.[1]) return m[1].slice(0, 128);
    }
  }
  if (deps.platform === 'windows') {
    const servers = await queryWindows(deps,
      '@(Get-DnsClientServerAddress -AddressFamily IPv4 | ForEach-Object ServerAddresses) | ConvertTo-Json -Compress');
    return (Array.isArray(servers) ? servers : [servers]).find((value): value is string =>
      typeof value === 'string' && isIP(value) !== 0) ?? null;
  }
  return null;
}

async function interfaceType(deps: TelemetryCollectorDeps): Promise<NonNullable<NetworkHealthSignal['interfaceType']>> {
  if (deps.platform === 'windows') {
    const [record] = windowsRecords(await queryWindows(deps,
      "$route=Get-NetRoute -AddressFamily IPv4 -DestinationPrefix '0.0.0.0/0' | Sort-Object RouteMetric | Select-Object -First 1; " +
      'if ($route) { Get-NetAdapter -Physical | Where-Object ifIndex -eq $route.ifIndex | Select-Object NdisPhysicalMedium | ConvertTo-Json -Compress }'));
    return [1, 9].includes(Number(record?.NdisPhysicalMedium)) ? 'wifi' : Number(record?.NdisPhysicalMedium) === 14 ? 'ethernet' : 'unknown';
  }
  if (deps.platform === 'macos') {
    const route = await deps.execCommand('/sbin/route', ['-n', 'get', 'default'], 2000);
    const iface = /^\s*interface:\s*(en\d+)\s*$/m.exec(route.stdout)?.[1];
    if (route.exitCode !== 0 || !iface) return 'unknown';
    const ports = await deps.execCommand('/usr/sbin/networksetup', ['-listallhardwareports'], 2000);
    if (ports.exitCode !== 0) return 'unknown';
    const block = ports.stdout.split(/\r?\n\r?\n/).find(port => port.split(/\r?\n/).includes('Device: ' + iface)) ?? '';
    return /^Hardware Port: (?:Wi-Fi|AirPort)/m.test(block) ? 'wifi' : /^Hardware Port: .*Ethernet/m.test(block) ? 'ethernet' : 'unknown';
  }
  if (!deps.exists('/proc/net/route')) return 'unknown';
  const iface = deps.readFile('/proc/net/route').split('\n').slice(1)
    .map(line => line.trim().split(/\s+/))
    .find(([, destination, , flags]) => destination === '00000000' && (parseInt(flags, 16) & 3) === 3)?.[0];
  if (!iface || !/^[A-Za-z0-9_.-]{1,15}$/.test(iface)) return 'unknown';
  if (deps.exists('/sys/class/net/' + iface + '/wireless')) return 'wifi';
  if (/^(eth|enp|eno|ens)\d/.test(iface)) return 'ethernet';
  return /^(tun|tap|wg|veth)\d/.test(iface) ? 'virtual' : 'unknown';
}

export async function collectNetworkSignal(
  deps: TelemetryCollectorDeps,
  config: TelemetryCollectorConfig
): Promise<NetworkHealthSignal> {
  const mode = config.networkMode ?? (process.env.NODE_ENV === 'test' ? 'loopback_safe' : 'auto');
  if (mode === 'disabled') {
    return {
      gatewayReachable: true,
      gatewayTarget: null,
      gatewayLatencyMs: null,
      dnsReachable: true,
      dnsResolver: null,
      dnsLatencyMs: null,
    };
  }


  const gatewayTarget =
    config.gatewayTargetOverride ??
    (mode === 'loopback_safe' ? '127.0.0.1' : await discoverDefaultGateway(deps));

  let gatewayReachable = false;
  let gatewayLatencyMs: number | null = null;
  let gatewayPacketLossPercent: number | null = null;
  // Tier 1 root cause (auto mode only, never in loopback_safe / NODE_ENV=test): five gateway pings, five pings to an
  // allowlisted public resolver, a real DNS lookup, Wi-Fi radio readings and VPN state, all in parallel and bounded.
  const tier1 = config.rootCause === true && mode === 'auto';
  let extras: Partial<NetworkHealthSignal> = {};
  // The current-link reading and the nearby scan share one run of the same command.
  let linkRun: Promise<ExecCommandResult | null> | undefined;
  const link = () => linkRun ??= wifiLinkCommand(deps);
  const nearbyScan = tier1 ? collectNearbyWifi(deps, link, config.wifiScanFile) : null;
  const outlookScan = tier1 ? collectOutlookMail(deps) : null;

  if (tier1 && gatewayTarget) {
    const [gateway, external, type, vpnActive] = await Promise.all([
      pingSeries(deps, gatewayTarget),
      pingSeries(deps, externalPingTarget(config.externalPingTarget)),
      interfaceType(deps).catch(() => 'unknown' as const),
      detectVpn(deps).catch(() => null),
    ]);
    const wifi = type === 'wifi' ? await wifiReading(deps, link).catch(() => noWifi) : noWifi;
    gatewayReachable = gateway.reachable;
    gatewayLatencyMs = gateway.avgMs;
    gatewayPacketLossPercent = gateway.lossPercent;
    extras = {
      interfaceType: type, gatewayJitterMs: gateway.jitterMs,
      externalLatencyMs: external.avgMs, externalJitterMs: external.jitterMs, externalPacketLossPercent: external.lossPercent,
      wifiSignalPercent: wifi.signalPercent, wifiChannel: wifi.channel, wifiTxRateMbps: wifi.txRateMbps, vpnActive,
    };
  } else if (gatewayTarget && !gatewayTarget.startsWith('-') && SAFE_IPV4_OR_HOST_RE.test(gatewayTarget)) {
    const pingBin = deps.platform === 'windows' ? windowsSystem32 + '\\ping.exe' : deps.platform === 'macos' ? '/sbin/ping' : '/bin/ping';
    const pingArgs =
      deps.platform === 'windows' ? ['-n', '1', '-w', '2000', gatewayTarget]
        : deps.platform === 'macos'
        ? ['-n', '-c', '1', '-t', '2', gatewayTarget]
        : ['-n', '-c', '1', '-W', '2', gatewayTarget];
    const pingRes = await deps.execCommand(pingBin, pingArgs, 3000);
    const reportedLoss = /\b(\d+(?:\.\d+)?)%\s+(?:packet\s+)?loss\b/i.exec(pingRes.stdout);
    if (reportedLoss && Number(reportedLoss[1]) <= 100) gatewayPacketLossPercent = Number(reportedLoss[1]);
    if (pingRes.exitCode === 0 && (deps.platform !== 'windows' || /\bTTL=\d+/i.test(pingRes.stdout))) {
      gatewayReachable = true;
      gatewayLatencyMs = parsePingLatencyMs(pingRes.stdout);
      gatewayPacketLossPercent ??= 0;
    }
  }

  const dnsResolver = mode === 'loopback_safe' ? '127.0.0.1' : await discoverDnsResolver(deps);
  // A real lookup in Tier 1 auto mode; loopback_safe and tests only ever resolve localhost.
  const queryHost = config.dnsQueryHost || (tier1 ? 'google.com' : 'localhost');
  const dnsResult = await deps.dnsProbe(queryHost, 2500);
  const dnsReachable = dnsResult.reachable && (mode === 'loopback_safe' || dnsResolver !== null || queryHost === 'localhost');

  const nearbyWifi = await nearbyScan;
  const outlookMail = await outlookScan;

  return {
    ...(nearbyWifi ? { nearbyWifi } : {}),
    ...(outlookMail ? { outlookMail } : {}),
    gatewayReachable,
    gatewayTarget: gatewayTarget && !gatewayTarget.startsWith('-') && SAFE_IPV4_OR_HOST_RE.test(gatewayTarget) ? gatewayTarget : null,
    gatewayLatencyMs,
    dnsReachable,
    dnsResolver,
    dnsLatencyMs: dnsResult.latencyMs,
    ...(config.rootCause ? { gatewayPacketLossPercent } : {}),
    ...(tier1 && gatewayTarget ? extras
      : config.rootCause && mode === 'auto' ? { interfaceType: await interfaceType(deps).catch(() => 'unknown' as const) } : {}),
  };
}
