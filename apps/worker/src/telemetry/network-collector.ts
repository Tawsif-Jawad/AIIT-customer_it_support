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

  if (gatewayTarget && !gatewayTarget.startsWith('-') && SAFE_IPV4_OR_HOST_RE.test(gatewayTarget)) {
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
  const queryHost = config.dnsQueryHost || 'localhost';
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
    ...(config.rootCause && mode === 'auto' ? { interfaceType: await interfaceType(deps).catch(() => 'unknown' as const) } : {}),
  };
}
