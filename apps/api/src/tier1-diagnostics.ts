/**
 * Tier 1 autonomous IT diagnostics: typed, bounded, read-only probes behind Ask AIIT.
 *
 * - diagnoseSlowInternet: the requester's own signed network telemetry against IT thresholds, correlated with other
 *   online devices in the same business unit (counts only, never their names) to tell a local fault from shared
 *   infrastructure.
 * - runDnsTroubleshoot (diag.network.dns_troubleshoot): A / AAAA / MX / TXT plus SPF and DMARC for a validated
 *   public hostname, each lookup timed and capped at 3 s.
 * - runMailPortBottleneck (diag.mail.port_bottleneck): TCP connect, TLS handshake and SMTP/IMAP greeting timings on
 *   the allowlisted mail ports only, to public addresses only (SSRF guard), pinned to the resolved address.
 * - diagnosePrinterOrAudio: spooler, queue and audio service state from signed telemetry.
 * - runInternetSpeedTest (diag.network.speed_test): on demand only, macOS `/usr/bin/networkQuality -c` run directly
 *   (fixed argument array, no shell), told to finish in 20 s (-M 20) and killed at 35 s; other hosts get a clean
 *   UNSUPPORTED_PLATFORM verdict.
 *
 * Nothing here runs a shell, executes a repair or touches a database transaction. Network probes take injected
 * transports so NODE_ENV=test stays fully offline; without an injected transport they refuse to run under test.
 * Every result is advice: repairs still go through the existing consent / approval flow.
 */
import { execFile } from 'node:child_process';
import { promises as dnsPromises } from 'node:dns';
import { existsSync } from 'node:fs';
import { BlockList, isIP, Socket } from 'node:net';
import { connect as tlsConnect, type TLSSocket } from 'node:tls';
import { corporateRunbooks } from '../../../packages/shared/src/corporate-runbooks.ts';
import type { RootCauseDetails } from '../../../packages/shared/src/root-cause-telemetry.ts';

export type NetworkSummary = NonNullable<RootCauseDetails['networkSummary']>;
type Process = { name: string; cpuPercent?: number; memoryMb?: number };

/** IT thresholds for a healthy path. */
export const NETWORK_THRESHOLDS = { latencyMs: 50, jitterMs: 10, lossPercent: 0, dnsMs: 200, wifiSignalPercent: 40, busyPercent: 90 } as const;

const offlineTest = () => process.env.NODE_ENV === 'test';
const round = (value: number) => Math.round(value * 10) / 10;

// ---------------------------------------------------------------------------------------------------------------
// 1. Slow internet
// ---------------------------------------------------------------------------------------------------------------

export type SlowInternetCause = 'INFRASTRUCTURE_MULTI_DEVICE' | 'LOCAL_WIFI_OR_GATEWAY' | 'ISP_OR_UPSTREAM' | 'DNS_FAULT'
  | 'DEVICE_OR_VPN_BOTTLENECK' | 'HEALTHY_NETWORK';

export interface DeviceNetworkView {
  sampledAt: string;
  network: NetworkSummary;
  cpuPercent: number | null;
  memoryPercent: number | null;
  topCpuProcesses?: Process[] | null;
  topMemoryProcesses?: Process[] | null;
}

export interface SlowInternetReport {
  probe: 'diag.network.slow_internet';
  cause: SlowInternetCause;
  sampledAt: string;
  measured: {
    gatewayLatencyMs: number | null; gatewayJitterMs: number | null; gatewayLossPercent: number | null;
    externalLatencyMs: number | null; externalJitterMs: number | null; externalLossPercent: number | null;
    dnsLatencyMs: number | null; dnsReachable: boolean; wifiSignalPercent: number | null; vpnActive: boolean | null;
    interfaceType: NetworkSummary['interfaceType'];
  };
  peers: { checked: number; degraded: number };
  findings: string[];
  nextStep: { kind: 'SAFE_FIX'; repairId: string; label: string } | { kind: 'ESCALATE_IT' } | { kind: 'SELF_CHECK' } | { kind: 'NONE' };
}

const over = (value: number | null | undefined, limit: number) => typeof value === 'number' && value >= limit;
const lossy = (value: number | null | undefined) => typeof value === 'number' && value > NETWORK_THRESHOLDS.lossPercent;

/**
 * Many routers deliberately answer only some pings. Loss on gateway pings alone, while the gateway replies fast and
 * steadily and the internet path shows 0% loss, is ICMP rate-limiting by the router, not a local network fault.
 */
export function gatewayIcmpRateLimited(n: NetworkSummary): boolean {
  return n.gatewayReachable === true && lossy(n.packetLossPercent) &&
    !over(n.gatewayLatencyMs, NETWORK_THRESHOLDS.latencyMs) && !over(n.gatewayJitterMs, NETWORK_THRESHOLDS.jitterMs) &&
    !(n.interfaceType === 'wifi' && typeof n.wifiSignalPercent === 'number' && n.wifiSignalPercent < NETWORK_THRESHOLDS.wifiSignalPercent) &&
    n.externalPacketLossPercent === 0 && typeof n.externalLatencyMs === 'number' && n.externalLatencyMs < NETWORK_THRESHOLDS.latencyMs;
}

function gatewayFault(n: NetworkSummary) {
  if (gatewayIcmpRateLimited(n)) return false;
  return n.gatewayReachable === false || lossy(n.packetLossPercent) || over(n.gatewayLatencyMs, NETWORK_THRESHOLDS.latencyMs) ||
    over(n.gatewayJitterMs, NETWORK_THRESHOLDS.jitterMs) ||
    (n.interfaceType === 'wifi' && typeof n.wifiSignalPercent === 'number' && n.wifiSignalPercent < NETWORK_THRESHOLDS.wifiSignalPercent);
}
function upstreamFault(n: NetworkSummary) {
  return lossy(n.externalPacketLossPercent) || over(n.externalLatencyMs, NETWORK_THRESHOLDS.latencyMs) || over(n.externalJitterMs, NETWORK_THRESHOLDS.jitterMs);
}
function dnsFault(n: NetworkSummary) {
  return n.dnsReachable === false || over(n.dnsLatencyMs, NETWORK_THRESHOLDS.dnsMs);
}
/** A device whose network or external path is degraded (used for peers). */
export function networkDegraded(n: NetworkSummary) {
  return gatewayFault(n) || upstreamFault(n) || n.dnsReachable === false;
}

export function diagnoseSlowInternet(device: DeviceNetworkView, peerNetworks: NetworkSummary[]): SlowInternetReport {
  const n = device.network;
  const degradedPeers = peerNetworks.filter(networkDegraded).length;
  const measured: SlowInternetReport['measured'] = {
    gatewayLatencyMs: n.gatewayLatencyMs, gatewayJitterMs: n.gatewayJitterMs ?? null, gatewayLossPercent: n.packetLossPercent,
    externalLatencyMs: n.externalLatencyMs ?? null, externalJitterMs: n.externalJitterMs ?? null, externalLossPercent: n.externalPacketLossPercent ?? null,
    dnsLatencyMs: n.dnsLatencyMs, dnsReachable: n.dnsReachable, wifiSignalPercent: n.wifiSignalPercent ?? null, vpnActive: n.vpnActive ?? null,
    interfaceType: n.interfaceType,
  };
  const base = { probe: 'diag.network.slow_internet' as const, sampledAt: device.sampledAt, measured, peers: { checked: peerNetworks.length, degraded: degradedPeers } };
  const findings: string[] = [];
  if (n.gatewayReachable === false) findings.push('gateway did not reply');
  if (gatewayIcmpRateLimited(n)) findings.push(`gateway ICMP rate-limited (${n.packetLossPercent}% loss, external path 0% loss)`);
  else if (lossy(n.packetLossPercent)) findings.push(`gateway packet loss ${n.packetLossPercent}%`);
  if (over(n.gatewayLatencyMs, NETWORK_THRESHOLDS.latencyMs)) findings.push(`gateway ping ${n.gatewayLatencyMs} ms`);
  if (over(n.gatewayJitterMs, NETWORK_THRESHOLDS.jitterMs)) findings.push(`gateway jitter ${n.gatewayJitterMs} ms`);
  if (n.interfaceType === 'wifi' && typeof n.wifiSignalPercent === 'number' && n.wifiSignalPercent < NETWORK_THRESHOLDS.wifiSignalPercent) findings.push(`weak Wi-Fi signal ${n.wifiSignalPercent}%`);
  if (lossy(n.externalPacketLossPercent)) findings.push(`internet packet loss ${n.externalPacketLossPercent}%`);
  if (over(n.externalLatencyMs, NETWORK_THRESHOLDS.latencyMs)) findings.push(`internet ping ${n.externalLatencyMs} ms`);
  if (over(n.externalJitterMs, NETWORK_THRESHOLDS.jitterMs)) findings.push(`internet jitter ${n.externalJitterMs} ms`);
  if (n.dnsReachable === false) findings.push('DNS did not answer');
  else if (over(n.dnsLatencyMs, NETWORK_THRESHOLDS.dnsMs)) findings.push(`DNS lookup ${n.dnsLatencyMs} ms`);

  // Step 6: two or more other devices in the same business unit degraded at the same time points at shared gear.
  if (degradedPeers >= 2) return { ...base, cause: 'INFRASTRUCTURE_MULTI_DEVICE', findings: [...findings, `${degradedPeers} other devices in your unit are also degraded`], nextStep: { kind: 'ESCALATE_IT' } };
  if (gatewayFault(n)) return { ...base, cause: 'LOCAL_WIFI_OR_GATEWAY', findings, nextStep: { kind: 'SELF_CHECK' } };
  if (upstreamFault(n)) return { ...base, cause: 'ISP_OR_UPSTREAM', findings, nextStep: { kind: 'ESCALATE_IT' } };
  if (dnsFault(n)) return { ...base, cause: 'DNS_FAULT', findings, nextStep: { kind: 'SAFE_FIX', repairId: corporateRunbooks.dns.id, label: corporateRunbooks.dns.label } };
  const busy = (device.cpuPercent ?? 0) >= NETWORK_THRESHOLDS.busyPercent || (device.memoryPercent ?? 0) >= NETWORK_THRESHOLDS.busyPercent;
  if (n.vpnActive === true || busy) {
    if (n.vpnActive) findings.push('VPN is connected, so traffic goes through the VPN');
    const top = (device.cpuPercent ?? 0) >= NETWORK_THRESHOLDS.busyPercent ? device.topCpuProcesses?.[0] : device.topMemoryProcesses?.[0];
    if (busy) findings.push(`device busy${top ? ` (${top.name})` : ''}: CPU ${device.cpuPercent ?? '?'}%, memory ${device.memoryPercent ?? '?'}%`);
    return { ...base, cause: 'DEVICE_OR_VPN_BOTTLENECK', findings, nextStep: { kind: 'SELF_CHECK' } };
  }
  return { ...base, cause: 'HEALTHY_NETWORK', findings, nextStep: { kind: 'NONE' } };
}

// ---------------------------------------------------------------------------------------------------------------
// Host validation and SSRF guard
// ---------------------------------------------------------------------------------------------------------------

const hostnamePattern = /^(?=.{4,253}$)(?:(?!-)[a-z0-9-]{1,63}(?<!-)\.)+[a-z]{2,63}$/;
const blockedSuffix = /(?:^|\.)(?:localhost|local|internal|intranet|lan|home|corp|arpa|test|invalid|example|onion)$/;
const blockedHosts = new Set(['metadata.google.internal', 'metadata', 'instance-data', 'metadata.azure.com']);

/** A public DNS name: RFC 1123 labels, alphabetic TLD, no IP literal, no localhost / internal / metadata names. */
export function validatePublicHostname(raw: string): string | null {
  const host = raw.trim().toLowerCase().replace(/\.$/, '');
  if (!host || host.length > 253 || isIP(host) || /[^a-z0-9.-]/.test(host)) return null;
  if (!hostnamePattern.test(host) || blockedSuffix.test(host) || blockedHosts.has(host)) return null;
  return host;
}

const privateRanges = new BlockList();
for (const [net, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) privateRanges.addSubnet(net, prefix, 'ipv4');
// IPv4-mapped IPv6 (::ffff:a.b.c.d) is checked as its IPv4 address below; a BlockList rule for it would match every IPv4.
for (const [net, prefix] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['2001:db8::', 32], ['64:ff9b::', 96]] as const) {
  privateRanges.addSubnet(net, prefix, 'ipv6');
}

/** Loopback, private, link-local (cloud metadata), CGNAT, documentation, multicast and reserved ranges. */
export function isPrivateAddress(address: string): boolean {
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address)?.[1];
  if (mapped) return isPrivateAddress(mapped);
  const family = isIP(address);
  if (!family) return true;
  if (family === 6 && /^::ffff:/i.test(address)) return true; // hex-form mapped address: refuse rather than guess
  return privateRanges.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

function timeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([promise, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('TIMEOUT')), ms); })])
    .finally(() => clearTimeout(timer));
}

// ---------------------------------------------------------------------------------------------------------------
// 2. DNS troubleshoot
// ---------------------------------------------------------------------------------------------------------------

export interface DnsResolverLike {
  resolve4(host: string): Promise<string[]>;
  resolve6(host: string): Promise<string[]>;
  resolveMx(host: string): Promise<{ exchange: string; priority: number }[]>;
  resolveTxt(host: string): Promise<string[][]>;
  /** The configured nameservers (node:dns Resolver has it; injected test resolvers may not). */
  getServers?(): string[];
}

type Lookup<T> = { ok: boolean; ms: number | null; values: T[]; error: string | null };
export interface DnsTroubleshootReport {
  probe: 'diag.network.dns_troubleshoot';
  domain: string;
  a: Lookup<string>; aaaa: Lookup<string>; mx: Lookup<{ exchange: string; priority: number }>; txt: Lookup<string>;
  spf: { present: boolean; record: string | null };
  dmarc: { present: boolean; policy: string | null; ms: number | null };
  verdict: 'HEALTHY' | 'NO_ADDRESS' | 'NO_MX' | 'SLOW_LOOKUP' | 'LOOKUP_FAILED';
  /** 'public-fallback' when the system resolver failed every lookup and the public resolvers answered instead. */
  resolvedVia: 'system' | 'public-fallback';
  /** The system resolver's error (e.g. EREFUSED) when the fallback was used. */
  systemError: string | null;
  /** The system resolver's configured nameservers (IP literals only, at most 6), or [] when unknown. */
  systemServers: string[];
}

const DNS_TIMEOUT_MS = 3000;
/** Used only when the system resolver fails every lookup (e.g. an ISP resolver that answers REFUSED). */
export const PUBLIC_DNS_FALLBACK = ['1.1.1.1', '8.8.8.8'] as const;
const newResolver = (servers?: readonly string[]): DnsResolverLike => {
  const resolver = new dnsPromises.Resolver({ timeout: DNS_TIMEOUT_MS, tries: 1 });
  if (servers) resolver.setServers([...servers]);
  return resolver;
};
const dnsError = (err: unknown) => {
  const code = (err as { code?: string })?.code ?? (err as Error)?.message ?? 'ERROR';
  return /^[A-Z_]{2,32}$/.test(code) ? code : 'ERROR';
};

async function timed<T>(now: () => number, run: () => Promise<T[]>, max = 10): Promise<Lookup<T>> {
  const started = now();
  try {
    const values = (await timeout(run(), DNS_TIMEOUT_MS)).slice(0, max);
    return { ok: true, ms: round(now() - started), values, error: null };
  } catch (err) {
    const error = dnsError(err);
    // NODATA / NOTFOUND are answers ("no such record"), not resolver failures.
    return { ok: error === 'ENODATA' || error === 'ENOTFOUND', ms: error === 'TIMEOUT' ? null : round(now() - started), values: [], error };
  }
}

export type Tier1RefusalCode = 'INVALID_HOSTNAME' | 'PORT_NOT_ALLOWED' | 'PRIVATE_ADDRESS' | 'OFFLINE_TEST_MODE' | 'UNRESOLVED';
export class Tier1ProbeRefused extends Error {
  readonly code: Tier1RefusalCode;
  constructor(code: Tier1RefusalCode) { super(code); this.code = code; }
}

/**
 * DNS checks for a public name. The system resolver goes first. c-ares stops at the first server's answer, so when
 * that server refuses or fails every lookup (seen live: an ISP resolver answering EREFUSED to everything while the
 * later servers in the list work), the lookups run once more against 1.1.1.1 / 8.8.8.8. An injected resolver gets
 * the fallback only when one is injected too, so tests never leave the machine.
 */
export async function runDnsTroubleshoot(domain: string, deps: { resolver?: DnsResolverLike; fallbackResolver?: DnsResolverLike; now?: () => number } = {}): Promise<DnsTroubleshootReport> {
  const host = validatePublicHostname(domain);
  if (!host) throw new Tier1ProbeRefused('INVALID_HOSTNAME');
  if (!deps.resolver && offlineTest()) throw new Tier1ProbeRefused('OFFLINE_TEST_MODE');
  const now = deps.now ?? (() => performance.now());
  const primary = deps.resolver ?? newResolver();
  let systemServers: string[] = [];
  try { systemServers = (primary.getServers?.() ?? []).map(server => server.replace(/^\[(.+)\](?::\d+)?$/, '$1').replace(/^([\d.]+):\d+$/, '$1'))
    .filter(server => isIP(server) !== 0).slice(0, 6); } catch { systemServers = []; }
  const system = { ...await dnsLookups(host, primary, now), systemServers };
  const fallback = deps.fallbackResolver ?? (deps.resolver ? null : newResolver(PUBLIC_DNS_FALLBACK));
  if (system.verdict !== 'LOOKUP_FAILED' || !fallback) return system;
  const viaPublic = await dnsLookups(host, fallback, now);
  return { ...viaPublic, resolvedVia: 'public-fallback', systemError: system.a.error ?? system.mx.error ?? 'ERROR', systemServers };
}

async function dnsLookups(host: string, resolver: DnsResolverLike, now: () => number): Promise<DnsTroubleshootReport> {
  const [a, aaaa, mx, txtRaw, dmarcRaw] = await Promise.all([
    timed(now, () => resolver.resolve4(host)),
    timed(now, () => resolver.resolve6(host)),
    timed(now, async () => (await resolver.resolveMx(host)).sort((x, y) => x.priority - y.priority)
      .map(({ exchange, priority }) => ({ exchange: String(exchange).slice(0, 253), priority: Number(priority) }))),
    timed(now, async () => (await resolver.resolveTxt(host)).map(parts => parts.join('').slice(0, 512)), 20),
    timed(now, async () => (await resolver.resolveTxt(`_dmarc.${host}`)).map(parts => parts.join('').slice(0, 512)), 5),
  ]);
  const spf = txtRaw.values.find(value => /^v=spf1\b/i.test(value)) ?? null;
  const dmarc = dmarcRaw.values.find(value => /^v=DMARC1\b/i.test(value)) ?? null;
  const txt = { ...txtRaw, values: txtRaw.values.map(value => value.slice(0, 255)) };
  const lookups = [a, aaaa, mx, txtRaw];
  const verdict: DnsTroubleshootReport['verdict'] = lookups.every(item => !item.ok) ? 'LOOKUP_FAILED'
    : !a.values.length && !aaaa.values.length && !mx.values.length ? 'NO_ADDRESS'
      : lookups.some(item => (item.ms ?? 0) >= 1000 || item.error === 'TIMEOUT') ? 'SLOW_LOOKUP'
        : !mx.values.length ? 'NO_MX' : 'HEALTHY';
  return {
    probe: 'diag.network.dns_troubleshoot', domain: host, a, aaaa, mx, txt,
    spf: { present: !!spf, record: spf ? spf.slice(0, 255) : null },
    dmarc: { present: !!dmarc, policy: dmarc ? /\bp=(none|quarantine|reject)\b/i.exec(dmarc)?.[1]?.toLowerCase() ?? null : null, ms: dmarcRaw.ms },
    verdict, resolvedVia: 'system', systemError: null, systemServers: [],
  };
}

// ---------------------------------------------------------------------------------------------------------------
// 3. Mail port bottleneck
// ---------------------------------------------------------------------------------------------------------------

export const MAIL_PORTS = [25, 465, 587, 993] as const;
/** A host found only through MX records receives mail on 25 and nothing else. */
export const MX_PORTS = [25] as const;
export type MailPort = typeof MAIL_PORTS[number];
const implicitTls = new Set<number>([465, 993]);
const PORT_BUDGET_MS = 3000;

export interface PortProbeTarget { address: string; servername: string; port: MailPort; tls: boolean; expect: 'smtp' | 'imap' }
export interface PortProbeResult { tcpMs: number | null; tlsMs: number | null; bannerMs: number | null; bannerOk: boolean; error: string | null }
export type PortProbe = (target: PortProbeTarget, budgetMs: number) => Promise<PortProbeResult>;
export type HostLookup = (host: string) => Promise<string[]>;

export interface MailPortReport {
  probe: 'diag.mail.port_bottleneck';
  host: string;
  /** The public address every port was probed on (pinned; the name is never re-resolved). */
  address: string;
  ports: (PortProbeResult & { port: MailPort; verdict: 'HEALTHY' | 'TCP_BLOCKED' | 'TLS_FAILED' | 'TLS_SLOW' | 'BANNER_SLOW' | 'BANNER_INVALID' })[];
  bottleneck: 'HEALTHY' | 'TCP_BLOCKED' | 'TLS_SLOW' | 'BANNER_SLOW' | 'MIXED';
}

const SLOW = { tlsMs: 1000, bannerMs: 1500 } as const;

/** Real probe: connect to the pinned address, optional TLS (SNI = host), read the first greeting line, then close. */
export const socketPortProbe: PortProbe = (target, budgetMs) => new Promise(resolve => {
  const started = performance.now();
  const ms = () => round(performance.now() - started);
  const result: PortProbeResult = { tcpMs: null, tlsMs: null, bannerMs: null, bannerOk: false, error: null };
  let socket: Socket | TLSSocket | undefined;
  let buffer = '';
  let done = false;
  const finish = (error: string | null) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    result.error = error;
    socket?.destroy();
    resolve(result);
  };
  const timer = setTimeout(() => finish('TIMEOUT'), budgetMs);
  const onData = (chunk: Buffer) => {
    buffer += chunk.toString('latin1');
    if (buffer.length > 1024 || buffer.includes('\n')) {
      result.bannerMs = ms();
      const line = buffer.split(/\r?\n/)[0] ?? '';
      result.bannerOk = target.expect === 'smtp' ? /^220[ -]/.test(line) : /^\* OK\b/i.test(line);
      finish(result.bannerOk ? null : 'BANNER_INVALID');
    }
  };
  const plain = new Socket();
  socket = plain;
  plain.once('error', err => finish(dnsError(err)));
  plain.connect({ host: target.address, port: target.port }, () => {
    result.tcpMs = ms();
    if (!target.tls) { plain.on('data', onData); return; }
    const secure = tlsConnect({ socket: plain, servername: target.servername, ALPNProtocols: [] });
    socket = secure;
    secure.once('error', err => finish(`TLS_${dnsError(err)}`.slice(0, 32)));
    secure.once('secureConnect', () => { result.tlsMs = round(ms() - (result.tcpMs ?? 0)); secure.on('data', onData); });
  });
});

const systemLookup: HostLookup = async host => (await dnsPromises.lookup(host, { all: true, verbatim: true })).map(item => item.address);

export async function runMailPortBottleneck(host: string, ports: readonly number[] = MAIL_PORTS,
  deps: { probe?: PortProbe; lookup?: HostLookup; allowPrivateForTests?: boolean } = {}): Promise<MailPortReport> {
  if (!ports.length || ports.length > MAIL_PORTS.length || ports.some(port => !(MAIL_PORTS as readonly number[]).includes(port))) {
    throw new Tier1ProbeRefused('PORT_NOT_ALLOWED');
  }
  const literal = isIP(host.trim()) ? host.trim() : null;
  const name = literal ? null : validatePublicHostname(host);
  if (!literal && !name) throw new Tier1ProbeRefused('INVALID_HOSTNAME');
  // Under NODE_ENV=test only injected transports may run, so the suite never leaves the machine.
  if (offlineTest() && (!deps.probe || (!literal && !deps.lookup))) throw new Tier1ProbeRefused('OFFLINE_TEST_MODE');
  const addresses = literal ? [literal] : await timeout((deps.lookup ?? systemLookup)(name!), DNS_TIMEOUT_MS).catch(() => []);
  if (!addresses.length) throw new Tier1ProbeRefused('UNRESOLVED');
  // Every answer must be public, so a name cannot be pointed at an internal service (DNS rebinding included:
  // the probe connects to this exact address, never re-resolving the name).
  if (!deps.allowPrivateForTests && addresses.some(isPrivateAddress)) throw new Tier1ProbeRefused('PRIVATE_ADDRESS');
  const address = addresses.find(item => isIP(item) === 4) ?? addresses[0]!;
  const probe = deps.probe ?? socketPortProbe;
  const unique = [...new Set(ports)] as MailPort[];
  const results = await Promise.all(unique.map(async port => {
    const outcome = await probe({ address, servername: name ?? address, port, tls: implicitTls.has(port), expect: port === 993 ? 'imap' : 'smtp' }, PORT_BUDGET_MS)
      .catch((): PortProbeResult => ({ tcpMs: null, tlsMs: null, bannerMs: null, bannerOk: false, error: 'PROBE_FAILED' }));
    const verdict = outcome.tcpMs === null ? 'TCP_BLOCKED' as const
      : implicitTls.has(port) && outcome.tlsMs === null ? 'TLS_FAILED' as const
        : (outcome.tlsMs ?? 0) >= SLOW.tlsMs ? 'TLS_SLOW' as const
          : outcome.bannerMs === null || (outcome.bannerMs - (outcome.tcpMs ?? 0) - (outcome.tlsMs ?? 0)) >= SLOW.bannerMs ? 'BANNER_SLOW' as const
            : !outcome.bannerOk ? 'BANNER_INVALID' as const : 'HEALTHY' as const;
    return { port, ...outcome, verdict };
  }));
  const bad = results.filter(item => item.verdict !== 'HEALTHY');
  const kinds = new Set(bad.map(item => item.verdict === 'TLS_FAILED' ? 'TLS_SLOW' : item.verdict === 'BANNER_INVALID' ? 'BANNER_SLOW' : item.verdict));
  return {
    probe: 'diag.mail.port_bottleneck', host: name ?? address, address, ports: results,
    bottleneck: !bad.length ? 'HEALTHY' : kinds.size === 1 ? [...kinds][0] as MailPortReport['bottleneck'] : 'MIXED',
  };
}

// ---------------------------------------------------------------------------------------------------------------
// 4. Printer / audio
// ---------------------------------------------------------------------------------------------------------------

export interface PeripheralReport {
  probe: 'diag.printer.spooler' | 'diag.audio.service';
  verdict: 'SPOOLER_STOPPED' | 'QUEUE_STUCK' | 'PRINTER_SERVICE_HEALTHY' | 'AUDIO_SERVICE_FAILED' | 'AUDIO_SERVICE_HEALTHY' | 'NO_READING';
  spoolerRunning: boolean | null; queuedJobs: number | null; audioService: string | null;
  nextStep: { kind: 'SAFE_FIX'; repairId: string; label: string } | { kind: 'SELF_CHECK' } | { kind: 'ESCALATE_IT' };
}

const audioServices = /^(?:coreaudiod|com\.apple\.audio\.coreaudiod|Audiosrv|AudioEndpointBuilder|pulseaudio|pipewire|pipewire-pulse)$/i;

export function diagnosePrinterOrAudio(details: Pick<RootCauseDetails, 'printerSummary' | 'degradedServices'> | null, topic: 'printer' | 'audio'): PeripheralReport {
  const printer = details?.printerSummary ?? null;
  const failedAudio = details?.degradedServices?.find(item => audioServices.test(item.name)) ?? null;
  const base = { spoolerRunning: printer?.spoolerRunning ?? null, queuedJobs: printer?.queuedJobs ?? null, audioService: failedAudio?.name ?? null };
  if (topic === 'audio') {
    if (failedAudio) return { probe: 'diag.audio.service', verdict: 'AUDIO_SERVICE_FAILED', ...base,
      nextStep: { kind: 'SAFE_FIX', repairId: corporateRunbooks.audio.id, label: corporateRunbooks.audio.label } };
    return { probe: 'diag.audio.service', verdict: details ? 'AUDIO_SERVICE_HEALTHY' : 'NO_READING', ...base, nextStep: { kind: 'SELF_CHECK' } };
  }
  if (!printer) return { probe: 'diag.printer.spooler', verdict: 'NO_READING', ...base, nextStep: { kind: 'SELF_CHECK' } };
  const spooler = { kind: 'SAFE_FIX' as const, repairId: corporateRunbooks.printer.id, label: corporateRunbooks.printer.label };
  if (printer.spoolerRunning === false) return { probe: 'diag.printer.spooler', verdict: 'SPOOLER_STOPPED', ...base, nextStep: spooler };
  if ((printer.queuedJobs ?? 0) > 0) return { probe: 'diag.printer.spooler', verdict: 'QUEUE_STUCK', ...base, nextStep: spooler };
  return { probe: 'diag.printer.spooler', verdict: 'PRINTER_SERVICE_HEALTHY', ...base, nextStep: { kind: 'SELF_CHECK' } };
}

// ---------------------------------------------------------------------------------------------------------------
// 5. Internet speed test (diag.network.speed_test)
// ---------------------------------------------------------------------------------------------------------------

export const NETWORK_QUALITY_PATH = '/usr/bin/networkQuality';
/**
 * `-M 20` caps networkQuality's own runtime. Without it a run lasts until responsiveness settles, which took about
 * 46 s on a high-latency link (download phase alone ~44 s), so the 35 s kill fired before any JSON was printed.
 */
export const NETWORK_QUALITY_MAX_RUNTIME_S = 20;
export const NETWORK_QUALITY_ARGS = ['-c', '-M', String(NETWORK_QUALITY_MAX_RUNTIME_S)] as const;
/** Hard backstop if networkQuality ignores -M; still under the 43 s web proxy timeout for /api/ai/ask. */
export const SPEED_TEST_TIMEOUT_MS = 35_000;
/** Below these, video calls and large downloads suffer. */
export const SPEED_THRESHOLDS = { downloadMbps: 10, uploadMbps: 3 } as const;

/** Runs one fixed executable with fixed arguments (never a shell) and resolves with its stdout. */
export type SpeedTestRunner = (file: string, args: readonly string[], timeoutMs: number) => Promise<string>;

export interface SpeedTestReport {
  probe: 'diag.network.speed_test';
  verdict: 'HEALTHY' | 'SLOW' | 'UNSUPPORTED_PLATFORM' | 'FAILED';
  downloadMbps: number | null;
  uploadMbps: number | null;
  responsivenessRpm: number | null;
  interfaceName: string | null;
  /** networkQuality's base_rtt: round-trip time on an idle connection, in ms. */
  idleLatencyMs: number | null;
  /** How long the run took, including a timeout. */
  durationMs: number | null;
  error: string | null;
}

export const execFileSpeedRunner: SpeedTestRunner = (file, args, timeoutMs) => new Promise((resolve, reject) => {
  execFile(file, [...args], { timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 256 * 1024, windowsHide: true, shell: false },
    (err, stdout) => err ? reject(err) : resolve(String(stdout)));
});

/** Short, log- and UI-safe reason for a failed run: TIMEOUT, EXIT_<code>, SIGNAL_<name>, NQ_ERROR_<code>, UNPARSEABLE, ERROR. */
function speedFailure(err: unknown): string {
  const e = err as { killed?: boolean; signal?: string | null; code?: unknown } | null;
  if (e?.killed || e?.signal === 'SIGKILL') return 'TIMEOUT';
  if (err instanceof SyntaxError) return 'UNPARSEABLE';
  if (typeof e?.code === 'number') return `EXIT_${e.code}`;
  if (typeof e?.signal === 'string' && /^SIG[A-Z0-9]{1,10}$/.test(e.signal)) return `SIGNAL_${e.signal}`;
  if (typeof e?.code === 'string' && /^[A-Z_]{2,32}$/.test(e.code)) return e.code;
  return 'ERROR';
}

const finite = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
const mbps = (bitsPerSecond: unknown) => { const bps = finite(bitsPerSecond); return bps === null ? null : round(bps / 1_000_000); };

/** Parses `networkQuality -c` JSON: throughput in bits/s becomes Mbps (1 decimal); responsiveness is round-trips per minute. */
export function parseNetworkQuality(stdout: string): Pick<SpeedTestReport, 'downloadMbps' | 'uploadMbps' | 'responsivenessRpm' | 'interfaceName' | 'idleLatencyMs'> & { errorCode: number | null } {
  const json = JSON.parse(stdout.slice(stdout.indexOf('{'))) as Record<string, unknown>;
  // A run that could not reach Apple's test servers prints error_code / error_domain instead of throughput.
  const errorCode = typeof json.error_code === 'number' && Number.isInteger(json.error_code) ? json.error_code : null;
  const rpm = finite(json.responsiveness) ?? finite(json.dl_responsiveness);
  const iface = typeof json.interface_name === 'string' && /^[A-Za-z0-9._-]{1,32}$/.test(json.interface_name) ? json.interface_name : null;
  return { downloadMbps: mbps(json.dl_throughput), uploadMbps: mbps(json.ul_throughput), responsivenessRpm: rpm === null ? null : Math.round(rpm),
    interfaceName: iface, idleLatencyMs: finite(json.base_rtt) === null ? null : round(json.base_rtt as number), errorCode };
}

/**
 * On-demand internet speed test of the machine AIIT runs on. Read-only and bounded: one fixed binary, fixed arguments,
 * no shell, -M 20 and a 35 s kill. Refuses under NODE_ENV=test unless a runner is injected. A FAILED result logs one
 * warning line with the reason.
 */
export async function runInternetSpeedTest(deps: { runner?: SpeedTestRunner; platform?: NodeJS.Platform; available?: () => boolean;
  warn?: (line: string) => void; now?: () => number } = {}): Promise<SpeedTestReport> {
  if (!deps.runner && offlineTest()) throw new Tier1ProbeRefused('OFFLINE_TEST_MODE');
  const empty = { probe: 'diag.network.speed_test' as const, downloadMbps: null, uploadMbps: null, responsivenessRpm: null, interfaceName: null,
    idleLatencyMs: null, durationMs: null };
  const now = deps.now ?? Date.now;
  const platform = deps.platform ?? process.platform;
  const available = deps.available ?? (() => existsSync(NETWORK_QUALITY_PATH));
  if (platform !== 'darwin' || !available()) return { ...empty, verdict: 'UNSUPPORTED_PLATFORM', error: null };
  const started = now();
  const failed = (error: string): SpeedTestReport => {
    const durationMs = Math.round(now() - started);
    (deps.warn ?? console.warn)(`[aiit] speed test FAILED: ${error} after ${durationMs} ms (${NETWORK_QUALITY_PATH} ${NETWORK_QUALITY_ARGS.join(' ')})`);
    return { ...empty, verdict: 'FAILED', error, durationMs };
  };
  try {
    const stdout = await (deps.runner ?? execFileSpeedRunner)(NETWORK_QUALITY_PATH, NETWORK_QUALITY_ARGS, SPEED_TEST_TIMEOUT_MS);
    const { errorCode, ...measured } = parseNetworkQuality(stdout);
    if (measured.downloadMbps === null && measured.uploadMbps === null) return failed(errorCode !== null ? `NQ_ERROR_${errorCode}` : 'NO_MEASUREMENT');
    const slow = (measured.downloadMbps ?? Infinity) < SPEED_THRESHOLDS.downloadMbps || (measured.uploadMbps ?? Infinity) < SPEED_THRESHOLDS.uploadMbps;
    return { ...empty, ...measured, durationMs: Math.round(now() - started), verdict: slow ? 'SLOW' : 'HEALTHY', error: null };
  } catch (err) {
    return failed(speedFailure(err));
  }
}
