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

import type { NetworkHealthSignal } from '../../../../packages/shared/src/index.ts';
import { isIP } from 'node:net';
import { queryWindows, windowsRecords, windowsSystem32 } from './windows.ts';
import type { TelemetryCollectorConfig, TelemetryCollectorDeps } from './types.ts';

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

export function parsePingLatencyMs(pingStdout: string): number | null {
  const m = /time[=<]\s*(\d+(?:\.\d+)?)\s*ms/i.exec(pingStdout);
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
  const replies = [...stdout.matchAll(/time[=<]\s*(\d+(?:\.\d+)?)\s*ms/gi)].map(match => Number(match[1]))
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

/** Wi-Fi radio readings: signal quality %, channel and transmit rate. Network names are never read or kept. */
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

async function wifiReading(deps: TelemetryCollectorDeps): Promise<WifiReading> {
  if (deps.platform === 'macos') {
    const result = await deps.execCommand('/usr/sbin/system_profiler', ['SPAirPortDataType'], 5000).catch(() => null);
    return result?.exitCode === 0 ? parseMacWifi(result.stdout) : noWifi;
  }
  if (deps.platform === 'windows') {
    const result = await deps.execCommand(windowsSystem32 + '\\netsh.exe', ['wlan', 'show', 'interfaces'], 3000).catch(() => null);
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

  if (tier1 && gatewayTarget) {
    const [gateway, external, type, vpnActive] = await Promise.all([
      pingSeries(deps, gatewayTarget),
      pingSeries(deps, externalPingTarget(config.externalPingTarget)),
      interfaceType(deps).catch(() => 'unknown' as const),
      detectVpn(deps).catch(() => null),
    ]);
    const wifi = type === 'wifi' ? await wifiReading(deps).catch(() => noWifi) : noWifi;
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

  return {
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
