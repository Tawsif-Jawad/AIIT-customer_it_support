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
 * - runTraceroute (diag.network.traceroute): on demand only, the system traceroute / tracert run directly (argument
 *   array, no shell) in numeric mode, 15 hops and 20 s at most, to one validated public IPv4 address.
 * - runOutlookMailCheck (diag.mail.outlook_check): the two probes above against the servers the requester's own Outlook
 *   uses, on their configured ports; internal servers are reported, never contacted. runOutlookDomainCheck does the same for
 *   a domain the employee names, with the servers worked out from its MX records.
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
import { isDomainOnlyAccount, cleanMailHost, cleanMailPort, OUTLOOK_MAX_ACCOUNTS, type OutlookMailAccount } from '../../../packages/shared/src/outlook-mail.ts';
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

export type Tier1RefusalCode = 'INVALID_HOSTNAME' | 'PORT_NOT_ALLOWED' | 'PRIVATE_ADDRESS' | 'OFFLINE_TEST_MODE' | 'UNRESOLVED'
  | 'LOOKUP_FAILED' | 'NO_MAIL_SERVICE';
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
/** Every port an Outlook account normally uses, POP3, plain IMAP and Exchange (HTTPS) included. Only runOutlookMailCheck allows these. */
export const OUTLOOK_MAIL_PORTS = [25, 110, 143, 443, 465, 587, 993, 995, 2525] as const;
export type MailPort = typeof OUTLOOK_MAIL_PORTS[number];
const implicitTls = new Set<number>([443, 465, 993, 995]);
/** What the server says first on each port; everything else is SMTP. HTTPS says nothing until asked, so it ends at the TLS handshake. */
const greetings: Partial<Record<MailPort, PortProbeTarget['expect']>> = { 110: 'pop3', 143: 'imap', 443: 'https', 993: 'imap', 995: 'pop3' };
const PORT_BUDGET_MS = 3000;

export interface PortProbeTarget { address: string; servername: string; port: MailPort; tls: boolean; expect: 'smtp' | 'imap' | 'pop3' | 'https' }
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
      result.bannerOk = target.expect === 'smtp' ? /^220[ -]/.test(line) : target.expect === 'pop3' ? /^\+OK\b/i.test(line) : /^\* OK\b/i.test(line);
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
    secure.once('secureConnect', () => {
      result.tlsMs = round(ms() - (result.tcpMs ?? 0));
      if (target.expect === 'https') { result.bannerOk = true; finish(null); return; }
      secure.on('data', onData);
    });
  });
});

const systemLookup: HostLookup = async host => (await dnsPromises.lookup(host, { all: true, verbatim: true })).map(item => item.address);

export async function runMailPortBottleneck(host: string, ports: readonly number[] = MAIL_PORTS,
  deps: { probe?: PortProbe; lookup?: HostLookup; allowPrivateForTests?: boolean; allowedPorts?: readonly MailPort[] } = {}): Promise<MailPortReport> {
  const allowed: readonly number[] = deps.allowedPorts ?? MAIL_PORTS;
  if (!ports.length || ports.length > allowed.length || ports.some(port => !allowed.includes(port))) {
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
    const outcome = await probe({ address, servername: name ?? address, port, tls: implicitTls.has(port), expect: greetings[port] ?? 'smtp' }, PORT_BUDGET_MS)
      .catch((): PortProbeResult => ({ tcpMs: null, tlsMs: null, bannerMs: null, bannerOk: false, error: 'PROBE_FAILED' }));
    const verdict = outcome.tcpMs === null ? 'TCP_BLOCKED' as const
      : implicitTls.has(port) && outcome.tlsMs === null ? 'TLS_FAILED' as const
        : (outcome.tlsMs ?? 0) >= SLOW.tlsMs ? 'TLS_SLOW' as const
          : greetings[port] === 'https' ? 'HEALTHY' as const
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

// ---------------------------------------------------------------------------------------------------------------
// 6. Traceroute (diag.network.traceroute)
// ---------------------------------------------------------------------------------------------------------------

export const DEFAULT_TRACEROUTE_TARGET = '1.1.1.1';
export const TRACEROUTE_MAX_HOPS = 15;
/** Overall cap. Each silent hop costs about 3 s (three probes), so a path with many of them is cut here and reported as partial. */
export const TRACEROUTE_TIMEOUT_MS = 20_000;
/** A hop is a notable spike when it adds at least jumpMs over the last hop that replied and is itself at least latencyMs. */
export const TRACEROUTE_SPIKE = { jumpMs: 40, latencyMs: 60 } as const;

export interface TracerouteHop {
  hop: number;
  ip: string | null;
  /** Median of the replies, so one delayed packet does not distort the hop. */
  latencyMs: number | null;
  minMs: number | null;
  maxMs: number | null;
  probesSent: number;
  probesReceived: number;
  /** No probe was answered. */
  timedOut: boolean;
}
export interface TracerouteReport {
  probe: 'diag.network.traceroute';
  /** The public hostname or IPv4 address that was asked for. */
  target: string;
  reached: boolean;
  /** Hops to the destination, or hops tried when it did not reply. */
  hopCount: number;
  destinationLatencyMs: number | null;
  timedOutHops: number;
  bottleneckHop: { hop: number; ip: string | null; latencyMs: number; jumpMs: number } | null;
  hops: TracerouteHop[];
  summary: string;
  /** True when the 20 s cap or a tool error ended the trace before it finished; the hops seen so far are kept. */
  stoppedEarly?: boolean;
  /** Why there are no hops at all: TIMEOUT, TOOL_MISSING, UNSUPPORTED_PLATFORM, UNPARSEABLE, EXIT_<code>, ... */
  unavailableReason?: string;
}

/** Runs one executable with an argument array (never a shell). A rejection carries the partial stdout as `stdout`. */
export type TracerouteRunner = (file: string, args: readonly string[], timeoutMs: number) => Promise<string>;

export const execFileTracerouteRunner: TracerouteRunner = (file, args, timeoutMs) => new Promise((resolve, reject) => {
  execFile(file, [...args], { timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 64 * 1024, windowsHide: true, shell: false },
    (err, stdout) => err ? reject(Object.assign(err, { stdout: String(stdout) })) : resolve(String(stdout)));
});

/** The trace command per platform, with fallbacks in order. `address` must already be a validated public IPv4 address. */
export function tracerouteCommands(platform: NodeJS.Platform, address: string): { file: string; args: string[] }[] {
  const unixArgs = ['-n', '-m', String(TRACEROUTE_MAX_HOPS), '-q', '3', '-w', '1', address];
  if (platform === 'darwin') return [{ file: '/usr/sbin/traceroute', args: unixArgs }];
  if (platform === 'linux') return [{ file: 'traceroute', args: unixArgs }, { file: 'tracepath', args: ['-n', '-m', String(TRACEROUTE_MAX_HOPS), address] }];
  if (platform === 'win32') return [{ file: 'tracert.exe', args: ['-d', '-h', String(TRACEROUTE_MAX_HOPS), '-w', '1000', address] }];
  return [];
}

/** Middle value, or the mean of the two middle values. `values` must not be empty. */
function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/**
 * Hops from `traceroute -n`, `tracepath -n` or `tracert -d` output, with every probe of a hop counted. Header, footer and
 * error lines are skipped, and Windows' "<1 ms" counts as 1 ms. When several routers share a hop (ECMP), Linux prints them
 * on one line and macOS on indented lines without a hop number; their probes are combined. `ip` is then `address` (the
 * traced destination) if it replied, else the first router that did.
 */
export function parseTraceroute(stdout: string, address?: string): TracerouteHop[] {
  const found = new Map<number, { ips: string[]; samples: number[]; lost: number; untimed: number }>();
  let current: number | null = null;
  for (const line of stdout.split(/\r?\n/)) {
    const match = /^\s*(\d{1,2}):?\s+(\S.*)$/.exec(line);
    const continuation = match ? null : /^\s+(\d{1,3}(?:\.\d{1,3}){3}\s.*)$/.exec(line);
    if (match) current = Number(match[1]);
    else if (!continuation) current = null;
    if (current === null || current < 1 || current > TRACEROUTE_MAX_HOPS) continue;
    const rest = (match?.[2] ?? continuation?.[1])!;
    const ips = (rest.match(/(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d.]*\d)/g) ?? []).filter(item => isIP(item) === 4);
    const lost = rest.match(/\*|\bno reply\b/gi)?.length ?? 0;
    if (!ips.length && !lost) continue;
    const samples = ips.length ? [...rest.matchAll(/(?<![\d.])(\d+(?:[.,]\d+)?)\s*(?:ms|мс|毫秒|ミリ秒)/giu)].map(item => Number(item[1]!.replace(',', '.'))) : [];
    const hop = found.get(current) ?? { ips: [], samples: [], lost: 0, untimed: 0 };
    hop.ips.push(...ips);
    hop.samples.push(...samples);
    hop.lost += lost;
    // A router can answer without a time ("10.0.0.1 reports: Destination host unreachable"): that is one reply.
    if (ips.length && !samples.length) hop.untimed += 1;
    found.set(current, hop);
  }
  return [...found].sort(([a], [b]) => a - b).map(([hop, { ips, samples, lost, untimed }]) => {
    const probesReceived = samples.length + untimed;
    return {
      hop, ip: ips.find(item => item === address) ?? ips[0] ?? null, latencyMs: samples.length ? round(median(samples)) : null,
      minMs: samples.length ? round(Math.min(...samples)) : null, maxMs: samples.length ? round(Math.max(...samples)) : null,
      probesSent: probesReceived + lost, probesReceived, timedOut: probesReceived === 0,
    };
  });
}

/**
 * True when the destination (or, if it never replied, any later hop) answers clearly faster than the spike: the router
 * is slow to reply, not slow to forward.
 */
export function tracerouteSpikeIsLocal(report: Pick<TracerouteReport, 'hops' | 'bottleneckHop' | 'reached'>): boolean {
  const spike = report.bottleneckHop;
  const later = report.reached ? report.hops.slice(-1) : report.hops;
  return !!spike && later.some(item => item.hop > spike.hop && item.latencyMs !== null && item.latencyMs < spike.latencyMs - spike.jumpMs / 2);
}

/** Pure analysis of parsed hops against the traced address. */
export function analyzeTraceroute(target: string, address: string, parsed: TracerouteHop[], stoppedEarly = false): TracerouteReport {
  const end = parsed.findIndex(item => item.ip === address);
  const reached = end >= 0;
  const hops = reached ? parsed.slice(0, end + 1) : parsed;
  const last = hops.at(-1);
  const lastReply = hops.findLast(item => !item.timedOut);
  let bottleneckHop: TracerouteReport['bottleneckHop'] = null;
  let previous = 0;
  for (const item of hops) {
    if (item.latencyMs === null) continue;
    const jumpMs = round(item.latencyMs - previous);
    if (jumpMs >= TRACEROUTE_SPIKE.jumpMs && item.latencyMs >= TRACEROUTE_SPIKE.latencyMs) {
      bottleneckHop = { hop: item.hop, ip: item.ip, latencyMs: item.latencyMs, jumpMs };
      break;
    }
    previous = item.latencyMs;
  }
  const report: TracerouteReport = {
    probe: 'diag.network.traceroute', target, reached, hopCount: last?.hop ?? 0, destinationLatencyMs: reached ? last!.latencyMs : null,
    timedOutHops: hops.filter(item => item.timedOut).length, bottleneckHop, hops, summary: '', ...(stoppedEarly && !reached ? { stoppedEarly: true } : {}),
  };
  const parts = [reached
    ? `Reached ${target} in ${report.hopCount} hop${report.hopCount === 1 ? '' : 's'}${report.destinationLatencyMs === null ? '' : ` with ${report.destinationLatencyMs} ms latency`}.`
    : lastReply
      ? `The trace did not reach ${target}${report.stoppedEarly ? ' before it was stopped' : ` within ${report.hopCount} hops`}; the last reply came from hop ${lastReply.hop}${lastReply.ip ? ` (${lastReply.ip})` : ''}.`
      : `The trace did not reach ${target}, and no hop replied.`];
  if (bottleneckHop) {
    parts.push(`Latency jumps by ${bottleneckHop.jumpMs} ms at hop ${bottleneckHop.hop} (${bottleneckHop.ip}).${tracerouteSpikeIsLocal(report)
      ? ' Later hops reply faster, so that router is probably just slow to answer trace probes.' : ''}`);
  }
  if (reached && report.timedOutHops) parts.push('Hops marked * are normal here: those routers do not answer trace probes, but traffic still passes through them.');
  return { ...report, summary: parts.join(' ') };
}

/** Short, log- and UI-safe reason for a failed run. */
function traceFailure(err: unknown): string {
  return (err as { code?: unknown } | null)?.code === 'ENOENT' ? 'TOOL_MISSING' : speedFailure(err);
}

/**
 * On-demand traceroute from the machine AIIT runs on. Read-only and bounded. Accepts only a public hostname or a public
 * IPv4 literal; a name is resolved once, every answer must be public, and the trace goes to that pinned address, so a
 * name can never point the probe at an internal host. Refuses under NODE_ENV=test unless transports are injected.
 */
export async function runTraceroute(target: string | null | undefined = DEFAULT_TRACEROUTE_TARGET,
  deps: { runner?: TracerouteRunner; platform?: NodeJS.Platform; lookup?: HostLookup; timeoutMs?: number } = {}): Promise<TracerouteReport> {
  const raw = (target ?? '').trim() || DEFAULT_TRACEROUTE_TARGET;
  const family = isIP(raw);
  if (family === 6) throw new Tier1ProbeRefused(isPrivateAddress(raw) ? 'PRIVATE_ADDRESS' : 'INVALID_HOSTNAME');
  if (family === 4 && isPrivateAddress(raw)) throw new Tier1ProbeRefused('PRIVATE_ADDRESS');
  const name = family === 4 ? raw : validatePublicHostname(raw);
  if (!name) throw new Tier1ProbeRefused('INVALID_HOSTNAME');
  if (offlineTest() && (!deps.runner || (family !== 4 && !deps.lookup))) throw new Tier1ProbeRefused('OFFLINE_TEST_MODE');
  const unavailable = (reason: string): TracerouteReport => ({ probe: 'diag.network.traceroute', target: name, reached: false, hopCount: 0,
    destinationLatencyMs: null, timedOutHops: 0, bottleneckHop: null, hops: [], summary: `The trace to ${name} could not run (${reason}).`, unavailableReason: reason });

  const addresses = family === 4 ? [name] : await timeout((deps.lookup ?? systemLookup)(name), DNS_TIMEOUT_MS).catch(() => []);
  if (addresses.some(isPrivateAddress)) throw new Tier1ProbeRefused('PRIVATE_ADDRESS');
  const address = addresses.find(item => isIP(item) === 4);
  if (!address) throw new Tier1ProbeRefused('UNRESOLVED');

  let reason = 'UNSUPPORTED_PLATFORM';
  for (const { file, args } of tracerouteCommands(deps.platform ?? process.platform, address)) {
    let stdout: string;
    let failure: string | null = null;
    try {
      stdout = await (deps.runner ?? execFileTracerouteRunner)(file, args, deps.timeoutMs ?? TRACEROUTE_TIMEOUT_MS);
    } catch (err) {
      failure = traceFailure(err);
      if (failure === 'TOOL_MISSING') { reason = failure; continue; }
      const partial = (err as { stdout?: unknown } | null)?.stdout;
      // Complete lines only: a killed run can stop in the middle of a hop.
      stdout = typeof partial === 'string' ? partial.slice(0, partial.lastIndexOf('\n') + 1) : '';
    }
    const hops = parseTraceroute(stdout, address);
    return hops.length ? analyzeTraceroute(name, address, hops, failure !== null) : unavailable(failure ?? 'UNPARSEABLE');
  }
  return unavailable(reason);
}

// ---------------------------------------------------------------------------------------------------------------
// 7. Outlook mail servers and route (diag.mail.outlook_check)
// ---------------------------------------------------------------------------------------------------------------

export const OUTLOOK_DEFAULT_PORTS = { imap: 993, pop3: 995, exchange: 443, smtp: 587 } as const;
export const OUTLOOK_MAX_ROUTES = 2;
/** With the 3 s name lookup before it, the whole check stays within about 20 s. Both routes are traced at the same time. */
export const OUTLOOK_ROUTE_TIMEOUT_MS = 16_000;

export interface OutlookServerResult {
  role: 'incoming' | 'outgoing';
  protocol: keyof typeof OUTLOOK_DEFAULT_PORTS;
  /** Labels of the accounts that use this server. */
  accounts: string[];
  host: string;
  port: number;
  /**
   * OK, or the port probe's own verdict. INTERNAL: a private address or internal name, never contacted. DNS_FAILED: the name
   * did not resolve. NOT_TESTED: not a usual mail port, not a valid public name, or the probe could not run. NOT_OFFERED: this
   * sending port is closed but the alternative one works, which is normal.
   */
  status: 'OK' | Exclude<MailPortReport['ports'][number]['verdict'], 'HEALTHY'> | 'INTERNAL' | 'DNS_FAILED' | 'NOT_TESTED' | 'NOT_OFFERED';
  address: string | null;
  dnsMs: number | null; tcpMs: number | null; tlsMs: number | null; greetingMs: number | null;
  error: string | null;
}
export type OutlookVerdict = 'HEALTHY' | 'INCOMING_FAILED' | 'OUTGOING_FAILED' | 'BOTH_FAILED' | 'SLOW' | 'PARTLY_TESTED' | 'INTERNAL_ONLY' | 'NOT_TESTED' | 'NO_SERVERS';
export interface OutlookMailReport {
  probe: 'diag.mail.outlook_check';
  verdict: OutlookVerdict;
  servers: OutlookServerResult[];
  routes: TracerouteReport[];
  /** Set when the servers were worked out from a domain's DNS instead of read from Outlook. */
  source?: OutlookDomainSource;
}
export interface OutlookDomainSource {
  domain: string;
  /** 'custom': the domain's own mail host, which may not be the server Outlook connects to. */
  provider: 'microsoft365' | 'google' | 'custom';
  /** The highest-priority MX host, or null when the name has none and was used directly. */
  mx: string | null;
}

const outlookFailures = new Set<OutlookServerResult['status']>(['TCP_BLOCKED', 'TLS_FAILED', 'BANNER_INVALID', 'DNS_FAILED']);
export const outlookServerFailed = (server: Pick<OutlookServerResult, 'status'>) => outlookFailures.has(server.status);

/** A name only an office network knows (mail.corp.local, EXCH01) or a private IP literal. */
const internalName = (host: string) => isIP(host) ? isPrivateAddress(host) : !host.includes('.') || blockedSuffix.test(host) || blockedHosts.has(host);

function outlookVerdict(servers: OutlookServerResult[]): OutlookVerdict {
  if (!servers.length) return 'NO_SERVERS';
  const failed = (role: OutlookServerResult['role']) => servers.some(item => item.role === role && outlookServerFailed(item));
  if (failed('incoming') || failed('outgoing')) return failed('incoming') && failed('outgoing') ? 'BOTH_FAILED' : failed('incoming') ? 'INCOMING_FAILED' : 'OUTGOING_FAILED';
  const untested = servers.filter(item => item.status === 'INTERNAL' || item.status === 'NOT_TESTED');
  if (untested.length === servers.length) return servers.every(item => item.status === 'INTERNAL') ? 'INTERNAL_ONLY' : 'NOT_TESTED';
  if (servers.some(item => item.status === 'TLS_SLOW' || item.status === 'BANNER_SLOW')) return 'SLOW';
  return untested.length ? 'PARTLY_TESTED' : 'HEALTHY';
}

/**
 * Checks the incoming and outgoing servers Outlook is set up with, from the machine AIIT runs on: name lookup, TCP, TLS and
 * greeting on each configured port, and a traceroute to at most two of the hosts. Each name is resolved once and both
 * probes use those addresses. A host that is internal, by name or by address, is reported and never contacted.
 */
export async function runOutlookMailCheck(accounts: readonly OutlookMailAccount[], deps: { probe?: PortProbe; lookup?: HostLookup; now?: () => number;
  traceroute?: { runner?: TracerouteRunner; platform?: NodeJS.Platform };
  /** The outgoing ports are alternatives: one that works is enough. */
  eitherOutgoing?: boolean } = {}): Promise<OutlookMailReport> {
  if (offlineTest() && (!deps.probe || !deps.lookup || !deps.traceroute?.runner)) throw new Tier1ProbeRefused('OFFLINE_TEST_MODE');
  const now = deps.now ?? (() => performance.now());
  const found = new Map<string, OutlookServerResult>();
  for (const account of accounts.slice(0, OUTLOOK_MAX_ACCOUNTS)) {
    for (const [role, protocol, rawHost, rawPort] of [['incoming', account.protocol, account.incomingHost, account.incomingPort],
      ['outgoing', 'smtp', account.outgoingHost, account.outgoingPort]] as const) {
      const host = cleanMailHost(rawHost);
      if (!host) continue;
      const port = cleanMailPort(rawPort) ?? OUTLOOK_DEFAULT_PORTS[protocol];
      const key = `${role} ${host}:${port}`;
      const known = found.get(key);
      if (known) known.accounts.push(account.label);
      else found.set(key, { role, protocol, accounts: [account.label], host, port, status: 'NOT_TESTED', address: null, dnsMs: null, tcpMs: null, tlsMs: null, greetingMs: null, error: null });
    }
  }
  const servers = [...found.values()];
  const checkHost = async (host: string): Promise<{ host: string; lookup: HostLookup } | null> => {
    const mine = servers.filter(item => item.host === host);
    const all = (change: Partial<OutlookServerResult>) => { for (const item of mine) Object.assign(item, change); return null; };
    if (internalName(host)) return all({ status: 'INTERNAL' });
    if (!isIP(host) && !validatePublicHostname(host)) return all({ error: 'INVALID_HOSTNAME' });
    const started = now();
    let addresses = [host];
    if (!isIP(host)) {
      try { addresses = await timeout((deps.lookup ?? systemLookup)(host), DNS_TIMEOUT_MS); }
      catch (err) { return all({ status: 'DNS_FAILED', error: dnsError(err) }); }
      if (!addresses.length) return all({ status: 'DNS_FAILED', error: 'ENOTFOUND' });
      all({ dnsMs: round(now() - started) });
    }
    if (addresses.some(isPrivateAddress)) return all({ status: 'INTERNAL' });
    return { host, lookup: async () => addresses };
  };
  const reachable = (await Promise.all([...new Set(servers.map(item => item.host))].map(checkHost))).filter(item => item !== null);

  const [routes] = await Promise.all([
    Promise.all(reachable.slice(0, OUTLOOK_MAX_ROUTES).map(({ host, lookup }) =>
      runTraceroute(host, { ...deps.traceroute, lookup, timeoutMs: OUTLOOK_ROUTE_TIMEOUT_MS }).catch(() => null))),
    ...reachable.map(async ({ host, lookup }) => {
      const mine = servers.filter(item => item.host === host);
      const usual = mine.filter(item => (OUTLOOK_MAIL_PORTS as readonly number[]).includes(item.port));
      for (const item of mine) if (!usual.includes(item)) item.error = 'UNUSUAL_PORT';
      if (!usual.length) return;
      try {
        const report = await runMailPortBottleneck(host, [...new Set(usual.map(item => item.port))], { probe: deps.probe, lookup, allowedPorts: OUTLOOK_MAIL_PORTS });
        for (const item of usual) {
          const port = report.ports.find(entry => entry.port === item.port)!;
          Object.assign(item, { status: port.verdict === 'HEALTHY' ? 'OK' : port.verdict, address: report.address, tcpMs: port.tcpMs, tlsMs: port.tlsMs,
            greetingMs: port.bannerMs, error: port.error });
        }
      } catch (err) {
        for (const item of usual) item.error = err instanceof Tier1ProbeRefused ? err.code : 'PROBE_FAILED';
      }
    }),
  ]);
  if (deps.eitherOutgoing && servers.some(item => item.role === 'outgoing' && item.status === 'OK')) {
    for (const item of servers) if (item.role === 'outgoing' && outlookServerFailed(item)) item.status = 'NOT_OFFERED';
  }
  return { probe: 'diag.mail.outlook_check', verdict: outlookVerdict(servers), servers, routes: routes.filter(item => item !== null) };
}

/** The incoming and outgoing server Verify in Terminal should test: the first failing one of each, else the first. */
export function outlookVerifyTargets(report: Pick<OutlookMailReport, 'servers'>) {
  const choose = (role: OutlookServerResult['role']) => {
    const mine = report.servers.filter(item => item.role === role && item.status !== 'NOT_OFFERED');
    const server = mine.find(outlookServerFailed) ?? mine.find(item => item.status !== 'INTERNAL') ?? mine[0];
    return server ? { host: server.host, port: server.port } : null;
  };
  return { incoming: choose('incoming'), outgoing: choose('outgoing') };
}

/** The servers Outlook uses for each big provider. Their MX hosts only receive mail from other servers. */
const PROVIDER_MAIL = {
  microsoft365: { incomingHost: 'outlook.office365.com', outgoingHost: 'smtp.office365.com' },
  google: { incomingHost: 'imap.gmail.com', outgoingHost: 'smtp.gmail.com' },
} as const;

function mailProvider(mx: string | null, domain: string): OutlookDomainSource['provider'] {
  // *.mail.protection.outlook.com is Microsoft 365, *.olc.protection.outlook.com Outlook.com / Hotmail, *.mx.microsoft the newer Microsoft 365 form.
  if (mx ? /\.protection\.outlook\.com$|\.mx\.microsoft$/.test(mx) : /\.office365\.com$/.test(domain)) return 'microsoft365';
  if (mx ? /\.(?:google|googlemail)\.com$/.test(mx) : /^(?:imap|smtp|pop)\.(?:gmail|googlemail)\.com$/.test(domain)) return 'google';
  return 'custom';
}

/**
 * The same check for a domain or mail host the employee names ("check outlook for company.com"), for an Outlook that does not
 * show its servers. The MX record picks Microsoft 365, Google, or the domain's own mail host; a name without MX is used as
 * the mail host itself. Throws Tier1ProbeRefused for a private or malformed name and for a domain without a mail server.
 */
export async function runOutlookDomainCheck(target: string, deps: Parameters<typeof runOutlookMailCheck>[1] &
  { resolver?: DnsResolverLike; fallbackResolver?: DnsResolverLike } = {}): Promise<OutlookMailReport> {
  const { source, hosts } = await outlookDomainServers(target, deps);
  const custom = source.provider === 'custom';
  const accounts = (custom ? [587, 465] : [587]).map((outgoingPort): OutlookMailAccount =>
    ({ label: source.domain, protocol: 'imap', ...hosts, incomingPort: 993, outgoingPort, tls: true }));
  return { ...await runOutlookMailCheck(accounts, { ...deps, eitherOutgoing: custom }), source };
}

/**
 * Fills in the servers of accounts Outlook records by domain only, for a check of several accounts at once. Only Microsoft 365
 * and Google are filled in: a domain's own mail host is a guess, so that account stays without servers and is not tested here.
 */
export async function resolveOutlookAccounts(accounts: readonly OutlookMailAccount[], deps: DomainDns = {}): Promise<OutlookMailAccount[]> {
  return Promise.all(accounts.map(async account => {
    if (!isDomainOnlyAccount(account)) return account;
    const found = await outlookDomainServers(account.domain, deps).catch(() => null);
    return found && found.source.provider !== 'custom' ? { ...account, ...found.hosts, incomingPort: 993, outgoingPort: 587, tls: true } : account;
  }));
}

type DomainDns = { resolver?: DnsResolverLike; fallbackResolver?: DnsResolverLike };
async function outlookDomainServers(target: string, deps: DomainDns): Promise<{ source: OutlookDomainSource; hosts: { incomingHost: string; outgoingHost: string } }> {
  const dns = await runDnsTroubleshoot(target, { resolver: deps.resolver, fallbackResolver: deps.fallbackResolver });
  if (!dns.mx.ok) throw new Tier1ProbeRefused('LOOKUP_FAILED');
  const mx = dns.mx.values.map(item => cleanMailHost(item.exchange)).find(host => host !== null) ?? null;
  // A lone "." MX (RFC 7505) says the domain takes no mail at all.
  if (!mx && dns.mx.values.length) throw new Tier1ProbeRefused('NO_MAIL_SERVICE');
  if (!mx && !dns.a.values.length && !dns.aaaa.values.length) throw new Tier1ProbeRefused('UNRESOLVED');
  const provider = mailProvider(mx, dns.domain);
  const own = mx ?? dns.domain;
  const hosts = provider === 'custom' ? { incomingHost: own, outgoingHost: own } : PROVIDER_MAIL[provider];
  return { source: { domain: dns.domain, provider, mx }, hosts };
}
