/**
 * Nearby Wi-Fi scan (Windows, macOS, Linux), the deterministic "Best Wi-Fi" recommendation and the Ask AIIT answer.
 * Fully offline: every OS command is a fixture. BSSIDs in the fixtures must never reach a parsed result.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDefaultTelemetryDeps, telemetryCollectorConfigFromEnv } from '../apps/worker/src/telemetry/index.ts';
import {
  collectNearbyWifi, collectNetworkSignal, parseLinuxNearbyWifi, parseMacNearbyWifi, parseNativeWifiScan, parseWindowsNearbyWifi,
} from '../apps/worker/src/telemetry/network-collector.ts';
import { composeDeviceStatusAnswer, detectDeviceMetricFocus, isWifiScanIntent, recommendBestWifi, type DeviceStatusView } from '../apps/api/src/device-status-intent.ts';
import { verifyCommandForMetric } from '../apps/api/src/verify-command.ts';
import { validateTelemetryReportShape } from '../packages/shared/src/agent-envelope.ts';
import type { AgentTelemetryReport, NearbyWifiNetwork } from '../packages/shared/src/index.ts';
import { DeterministicMockAIOrchestrator } from '../packages/connectors/src/index.ts';
import { EnterpriseDataStore } from '../apps/api/src/store.ts';
import { createServer } from '../apps/api/src/app.ts';
import { signAgentTelemetryEnvelope } from '../packages/shared/src/agent-envelope.ts';
import { runtimeFixture } from './support/disposable-postgres.ts';

const ok = (stdout: string) => ({ exitCode: 0, stdout, stderr: '' });
const macAddress = /(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}/i;
const wifi = (over: Partial<NearbyWifiNetwork>): NearbyWifiNetwork => ({ ssid: 'Office', signalDbm: -60, signalPercent: 80, band: '5 GHz', channel: 36,
  security: 'WPA2-Personal', secured: true, connected: false, ...over });

const windowsList = `
Interface name : Wi-Fi
There are 5 networks currently visible.

SSID 1 : Office
    Network type            : Infrastructure
    Authentication          : WPA2-Personal
    Encryption              : CCMP
    BSSID 1                 : aa:bb:cc:dd:ee:01
         Signal             : 48%
         Radio type         : 802.11n
         Channel            : 6
         Basic rates (Mbps) : 1 2 5.5 11
    BSSID 2                 : aa:bb:cc:dd:ee:02
         Signal             : 92%
         Radio type         : 802.11ac
         Channel            : 36

SSID 2 : Cafe : Guest
    Network type            : Infrastructure
    Authentication          : Open
    Encryption              : None
    BSSID 1                 : aa:bb:cc:dd:ee:03
         Signal             : 99%
         Radio type         : 802.11n
         Channel            : 11

SSID 3 :
    Network type            : Infrastructure
    Authentication          : WPA2-Personal
    BSSID 1                 : aa:bb:cc:dd:ee:04
         Signal             : 70%
         Channel            : 1

SSID 4 : Lab6
    Network type            : Infrastructure
    Authentication          : WPA3-Personal
    BSSID 1                 : aa:bb:cc:dd:ee:05
         Signal             : 60%
         Radio type         : 802.11ax
         Band               : 6 GHz
         Channel            : 37

SSID 5 : Old
    Network type            : Infrastructure
    Authentication          : WEP
    BSSID 1                 : aa:bb:cc:dd:ee:06
         Signal             : 20%
         Channel            : 185
`.replace(/\n/g, '\r\n');
const windowsLink = ['    Name                   : Wi-Fi', '    State                  : connected', '    SSID                   : Office',
  '    BSSID                  : aa:bb:cc:dd:ee:01', '    Channel                : 6', '    Signal                 : 48%'].join('\r\n');

test('Windows: netsh networks become dBm, band and security, one entry per SSID, without BSSIDs', () => {
  const found = parseWindowsNearbyWifi(windowsList, windowsLink);
  assert.deepEqual(found, [
    { ssid: 'Cafe : Guest', signalDbm: -50, signalPercent: 99, band: '2.4 GHz', channel: 11, security: 'Open', secured: false, connected: false },
    { ssid: 'Office', signalDbm: -54, signalPercent: 92, band: '5 GHz', channel: 36, security: 'WPA2-Personal', secured: true, connected: true },
    { ssid: 'Lab6', signalDbm: -70, signalPercent: 60, band: '6 GHz', channel: 37, security: 'WPA3-Personal', secured: true, connected: false },
    { ssid: 'Old', signalDbm: -90, signalPercent: 20, band: '6 GHz', channel: 185, security: 'WEP', secured: false, connected: false },
  ]);
  assert.doesNotMatch(JSON.stringify(found), macAddress);
  assert.ok(parseWindowsNearbyWifi(windowsList, windowsLink.replace(': connected', ': disconnected')).every(item => !item.connected));
  assert.deepEqual(parseWindowsNearbyWifi('The Wireless AutoConfig Service (wlansvc) is not running.'), []);
});

const macReport = `Wi-Fi:

      Interfaces:
        en0:
          MAC Address: aa:bb:cc:dd:ee:10
          Status: Connected
          Current Network Information:
            Home: 5G:
              PHY Mode: 802.11ac
              Channel: 153 (5GHz, 80MHz)
              Network Type: Infrastructure
              Security: WPA2/WPA3 Personal
              Signal / Noise: -71 dBm / -94 dBm
              Transmit Rate: 585
          Other Local Wi-Fi Networks:
            Home: 5G:
              Channel: 6 (2GHz, 20MHz)
              Security: WPA2 Personal
              Signal / Noise: -50 dBm / -94 dBm
            NoSignal:
              Channel: 11 (2GHz, 20MHz)
              Security: WPA2 Personal
            Lobby:
              Channel: 37 (6GHz, 80MHz)
              Security: None
              Signal / Noise: -60 dBm / -90 dBm
        awdl0:
          MAC Address: aa:bb:cc:dd:ee:11
          Current Network Information:
              Network Type: Infrastructure
`;

test('macOS: current and other networks, names with colons, duplicates, and no invented signal', () => {
  assert.deepEqual(parseMacNearbyWifi(macReport), [
    { ssid: 'Home: 5G', signalDbm: -50, signalPercent: 100, band: '2.4 GHz', channel: 6, security: 'WPA2 Personal', secured: true, connected: true },
    { ssid: 'Lobby', signalDbm: -60, signalPercent: 80, band: '6 GHz', channel: 37, security: 'None', secured: false, connected: false },
  ]);
  assert.deepEqual(parseMacNearbyWifi('Wi-Fi: off'), []);
});

test('macOS: <redacted> names are kept as separate networks and never merged', () => {
  const found = parseMacNearbyWifi(macReport.replaceAll('Home: 5G:', '<redacted>:').replace('Lobby:', '<redacted>:'));
  assert.deepEqual(found.map(item => [item.ssid, item.signalDbm, item.connected]), [['<redacted>', -50, false], ['<redacted>', -60, false], ['<redacted>', -71, true]]);
});

test('Linux: nmcli terse output with escaped colons, open networks and duplicates', () => {
  const found = parseLinuxNearbyWifi(['*:Office:60:2437 MHz:6:WPA2', ' :Office:80:5180 MHz:36:WPA2 WPA3', ' :Guest\\:Free\\\\x:90:2412 MHz:1:', ' :Six:40:5975 MHz:5:WPA3', ' ::70:2412 MHz:1:WPA2', 'garbage', ''].join('\n'));
  assert.deepEqual(found, [
    { ssid: 'Guest:Free\\x', signalDbm: -55, signalPercent: 90, band: '2.4 GHz', channel: 1, security: 'Open', secured: false, connected: false },
    { ssid: 'Office', signalDbm: -60, signalPercent: 80, band: '5 GHz', channel: 36, security: 'WPA2 WPA3', secured: true, connected: true },
    { ssid: 'Six', signalDbm: -80, signalPercent: 40, band: '6 GHz', channel: 5, security: 'WPA3', secured: true, connected: false },
  ]);
});

test('the list is capped at 10, strongest first, and keeps the connected network', () => {
  const rows = Array.from({ length: 14 }, (_, index) => `${index === 13 ? '*' : ' '}:Net${index}:${90 - index * 5}:2412 MHz:1:WPA2`);
  const found = parseLinuxNearbyWifi(rows.join('\n'));
  assert.equal(found.length, 10);
  assert.deepEqual(found.map(item => item.ssid), [...Array.from({ length: 9 }, (_, index) => `Net${index}`), 'Net13']);
  assert.equal(found.at(-1)!.connected, true);
});

test('the scan runs fixed read-only commands, is cached for 60 s and degrades to null', async () => {
  let now = 1_000_000;
  const calls: string[][] = [];
  const deps = createDefaultTelemetryDeps('windows', 1, { now: () => now, execCommand: async (bin, args) => {
    calls.push([bin.split('\\').at(-1)!, ...args]);
    return ok(args.includes('networks') ? windowsList : windowsLink);
  } });
  assert.equal((await collectNearbyWifi(deps))?.length, 4);
  now += 59_000;
  await collectNearbyWifi(deps);
  assert.deepEqual(calls, [['netsh.exe', 'wlan', 'show', 'networks', 'mode=bssid'], ['netsh.exe', 'wlan', 'show', 'interfaces']]);
  now += 1_000;
  await collectNearbyWifi(deps);
  assert.equal(calls.length, 4);

  const refused = createDefaultTelemetryDeps('windows', 1, { execCommand: async () => ({ exitCode: 1, stdout: 'needs location permission', stderr: '' }) });
  assert.equal(await collectNearbyWifi(refused), null);
  const noNmcli = createDefaultTelemetryDeps('linux', 1, { exists: () => false, execCommand: async () => { throw new Error('must not run'); } });
  assert.equal(await collectNearbyWifi(noNmcli), null);
});

test('network telemetry carries the scan in auto mode only, with one system_profiler run', async () => {
  const calls: string[] = [];
  const deps = createDefaultTelemetryDeps('macos', 1, { exists: () => false, dnsProbe: async () => ({ reachable: true, latencyMs: 1 }), execCommand: async bin => {
    calls.push(bin);
    if (bin === '/usr/sbin/system_profiler') return ok(macReport);
    if (bin === '/sbin/route') return ok('  interface: en0\n');
    if (bin === '/usr/sbin/networksetup') return ok('Hardware Port: Wi-Fi\nDevice: en0\n');
    return { exitCode: 1, stdout: '', stderr: '' };
  } });
  const scans = () => calls.filter(bin => bin === '/usr/sbin/system_profiler').length;
  assert.equal((await collectNetworkSignal(deps, { rootCause: true })).nearbyWifi, undefined, 'NODE_ENV=test defaults to loopback_safe');
  assert.equal((await collectNetworkSignal(deps, { rootCause: true, networkMode: 'loopback_safe' })).nearbyWifi, undefined);
  assert.equal(scans(), 0);
  const signal = await collectNetworkSignal(deps, { rootCause: true, networkMode: 'auto', gatewayTargetOverride: '192.168.1.1' });
  assert.equal(signal.nearbyWifi?.length, 2);
  assert.equal(signal.wifiChannel, 153);
  assert.equal(scans(), 1);
});

const nativeNow = Date.parse('2026-12-15T07:20:00Z');
const nativeScan = (over: Record<string, unknown> = {}) => JSON.stringify({ version: 1, updatedAt: '2026-12-15T07:19:00Z', locationAuthorized: true, networks: [
  { ssid: 'Home', signalDbm: -76, signalPercent: 48, band: '2.4 GHz', channel: 6, security: 'WPA2 Personal', secured: true, connected: true },
  { ssid: 'Home 5G', signalDbm: -54, signalPercent: 92, band: '5 GHz', channel: 153, security: 'WPA2/WPA3 Personal', secured: true, connected: false, bssid: 'aa:bb:cc:dd:ee:20' },
  { ssid: 'Cafe', signalDbm: -60, signalPercent: 80, band: '5 GHz', channel: 37, security: 'Open', secured: true, connected: false }], ...over });

test('macOS: a fresh scan from AIIT.app gives real names, checked field by field', () => {
  const found = parseNativeWifiScan(nativeScan(), nativeNow)!;
  assert.deepEqual(found.map(item => [item.ssid, item.signalDbm, item.band, item.channel, item.secured, item.connected]), [
    ['Home 5G', -54, '5 GHz', 153, true, false], ['Cafe', -60, '5 GHz', 37, false, false], ['Home', -76, '2.4 GHz', 6, true, true]]);
  assert.doesNotMatch(JSON.stringify(found), /bssid|aa:bb/);
  assert.equal(validateTelemetryReportShape(report(found) as Parameters<typeof validateTelemetryReportShape>[0]).valid, true);
  assert.equal(recommendBestWifi(found).network?.ssid, 'Home 5G');
  const messy = nativeScan({ networks: [null, 7, { ssid: 'NoSignal' }, { ssid: 'Text', signalDbm: '-50' }, { ssid: 'Loud', signalDbm: 5 }, { ssid: 'a\nb', signalDbm: -50, channel: 9999, band: 4, security: null }] });
  assert.deepEqual(parseNativeWifiScan(messy, nativeNow), [{ ssid: 'a b', signalDbm: -50, signalPercent: 100, band: 'unknown', channel: null, security: 'Unknown', secured: false, connected: false }]);
});

test('macOS: a stale, future, oversized, empty or invalid native scan is ignored', () => {
  const at = (seconds: number) => parseNativeWifiScan(nativeScan({ updatedAt: new Date(nativeNow - seconds * 1000).toISOString() }), nativeNow);
  assert.ok(at(180));
  assert.equal(at(181), null);
  assert.equal(at(-60), null);
  for (const bad of ['', 'not json', 'null', '[]', nativeScan({ version: 2 }), nativeScan({ updatedAt: 'yesterday' }), nativeScan({ updatedAt: undefined }),
    nativeScan({ networks: [] }), nativeScan({ networks: {} }), nativeScan({ padding: 'x'.repeat(64 * 1024) })]) assert.equal(parseNativeWifiScan(bad, nativeNow), null, bad.slice(0, 80));
});

test('macOS: the native file comes first, each known place is tried, and system_profiler is the fallback', async () => {
  const files = new Map<string, string>();
  let profiler = 0;
  const deps = createDefaultTelemetryDeps('macos', 1, { now: () => nativeNow, exists: file => files.has(file), readFile: file => files.get(file)!,
    execCommand: async () => { profiler++; return ok(macReport); } });
  const scan = async () => (await collectNearbyWifi(deps, undefined, '/custom/wifi-scan.json'))?.map(item => item.ssid);
  const fallback = ['Home: 5G', 'Lobby'];
  const native = ['Home 5G', 'Cafe', 'Home'];
  assert.deepEqual(await scan(), fallback);
  const places = ['/custom/wifi-scan.json', path.join(os.homedir(), 'Library/Application Support/AIIT/wifi-scan.json'), path.join(process.cwd(), '.data/wifi-scan.json')];
  for (const place of places) {
    files.clear();
    files.set(place, nativeScan());
    assert.deepEqual(await scan(), native, place);
  }
  files.set(places[0]!, nativeScan({ updatedAt: '2026-12-15T07:00:00Z' }));
  assert.deepEqual(await scan(), native, 'a stale first file does not hide a fresh later one');
  files.delete(places[2]!);
  assert.deepEqual(await scan(), fallback);
  assert.equal(profiler, 1, 'the fallback keeps its 60 s cache');
  assert.equal(telemetryCollectorConfigFromEnv({ AIIT_WIFI_SCAN_FILE: ' /custom/wifi-scan.json ' }).wifiScanFile, '/custom/wifi-scan.json');

  const windows = createDefaultTelemetryDeps('windows', 1, { exists: () => { throw new Error('must not look for the macOS file'); }, execCommand: async (_bin, args) => ok(args.includes('networks') ? windowsList : windowsLink) });
  assert.equal((await collectNearbyWifi(windows))?.length, 4);
});

const report = (nearbyWifi: unknown) => ({ schemaVersion: '1.0', sequenceNumber: 1, sampledAt: new Date().toISOString(), buffered: false, platform: 'windows', agentVersion: '1.0.0',
  signals: { network: { gatewayReachable: true, gatewayTarget: null, gatewayLatencyMs: 4, dnsReachable: true, dnsResolver: null, dnsLatencyMs: 9, nearbyWifi } } });

test('the telemetry contract refuses a BSSID, unclean names and oversized lists', () => {
  const valid = (value: unknown) => validateTelemetryReportShape(report(value) as Parameters<typeof validateTelemetryReportShape>[0]).valid;
  assert.equal(valid(undefined), true, 'older agents');
  assert.equal(valid(parseWindowsNearbyWifi(windowsList, windowsLink)), true);
  assert.equal(valid([{ ...wifi({}), bssid: 'aa:bb:cc:dd:ee:01' }]), false);
  assert.equal(valid([wifi({ ssid: 'two\nlines' })]), false);
  assert.equal(valid([wifi({ signalDbm: 20 })]), false);
  assert.equal(valid(Array.from({ length: 11 }, (_, index) => wifi({ ssid: `n${index}` }))), false);
  assert.equal(valid([null]), false);
});

test('recommendBestWifi: secured and named first, 5/6 GHz bonus, and no needless switching', () => {
  const pick = (...networks: NearbyWifiNetwork[]) => { const { action, network } = recommendBestWifi(networks); return [action, network?.ssid ?? null]; };
  const open = wifi({ ssid: 'Free', signalDbm: -30, security: 'Open', secured: false });
  const hidden = wifi({ ssid: '<redacted>', signalDbm: -35 });
  const weak = wifi({ ssid: 'Weak', signalDbm: -85, band: '2.4 GHz' });
  assert.deepEqual(pick(open, hidden, weak), ['switch', 'Weak']);
  assert.deepEqual(pick({ ...open, connected: true }, weak), ['switch', 'Weak'], 'an unsecured current network is never kept');
  assert.deepEqual(pick(open), ['none', null]);
  assert.deepEqual(pick(), ['none', null]);
  assert.deepEqual(pick(open, hidden), ['switch', '<redacted>'], 'only when no secured network has a name');
  assert.deepEqual(pick({ ...hidden, signalDbm: -50, connected: true }, { ...hidden, signalDbm: -47 }), ['stay', '<redacted>']);
  // The bonus applies from -70 dBm.
  assert.deepEqual(pick(wifi({ ssid: 'A', signalDbm: -65, band: '2.4 GHz' }), wifi({ ssid: 'B', signalDbm: -70 })), ['switch', 'B']);
  assert.deepEqual(pick(wifi({ ssid: 'A', signalDbm: -70, band: '2.4 GHz' }), wifi({ ssid: 'B', signalDbm: -71 })), ['switch', 'A']);
  // Within 5 points: stay. 6 points: switch.
  const current = wifi({ ssid: 'Mine', signalDbm: -60, connected: true });
  assert.deepEqual(pick(current, wifi({ ssid: 'Other', signalDbm: -55 })), ['stay', 'Mine']);
  assert.deepEqual(pick(current, wifi({ ssid: 'Other', signalDbm: -54 })), ['switch', 'Other']);
});

test('recommendBestWifi ignores Wi-Fi Direct printer and display hotspots', () => {
  const direct = wifi({ ssid: 'DIRECT-7F-HP LaserJet', signalDbm: -30 });
  const router = wifi({ ssid: 'Office', signalDbm: -80, band: '2.4 GHz' });
  const pick = (...networks: NearbyWifiNetwork[]) => { const { action, network } = recommendBestWifi(networks); return [action, network?.ssid ?? null]; };
  assert.deepEqual(pick(direct, router), ['switch', 'Office']);
  assert.deepEqual(pick(direct, { ...router, connected: true }), ['stay', 'Office']);
  assert.deepEqual(pick({ ...direct, connected: true }, router), ['switch', 'Office']);
  assert.deepEqual(pick(direct), ['none', null]);
  assert.deepEqual(pick(direct, wifi({ ssid: '<redacted>' })), ['switch', '<redacted>']);
  assert.deepEqual(pick(wifi({ ssid: 'Office DIRECT-2' })), ['switch', 'Office DIRECT-2'], 'only the prefix counts');
});

test('Wi-Fi scan asks are recognised in English, Bangla and Banglish; faults and other Wi-Fi topics are not', () => {
  for (const message of ['available wifi', 'Show available Wi-Fi networks', 'best wifi', 'which wifi should I connect', 'Which Wi-Fi is best for my current desk?', 'wifi db', 'wifi dbm',
    'wifi signal list', 'scan wifi', 'I want the best wifi', 'My wifi is slow, which wifi should I use?', 'kon wifi valo', 'wifi konta valo', 'ashe pashe ki ki wifi ache',
    'কোন ওয়াইফাই ভালো', 'কোন ওয়াইফাই ভালো'.normalize('NFC'), 'আশেপাশের ওয়াইফাই', 'ওয়াইফাই সিগন্যাল লিস্ট']) {
    assert.equal(isWifiScanIntent(message), true, message);
    assert.equal(detectDeviceMetricFocus(message), 'wifi', message);
  }
  for (const message of ['My Wi-Fi keeps disconnecting', 'why is my wifi slow', 'What is my wifi speed?', 'best wifi channel', 'no available wifi', 'wifi password', 'which wifi router should I choose',
    'amar wifi kaj kore na', 'কোন ওয়াইফাই কাজ করছে না', 'ওয়াইফাই নেই', 'Check my device status', 'What is my ping now?']) assert.equal(isWifiScanIntent(message), false, message);
});

const view = (nearbyWifi: NearbyWifiNetwork[] | undefined): DeviceStatusView => ({ displayName: 'Windows_Tawsif', hardwareModel: 'HP EliteBook 840 G8', osName: 'Windows 11 Pro',
  status: 'HEALTHY', healthPosture: 'HEALTHY', connectivity: 'ONLINE', lastObservedAt: null, openIncidents: [], metrics: { nearbyWifi } as DeviceStatusView['metrics'] });

test('the answer shows the real device name, dBm list, connected tag and the recommendation', () => {
  const ask = (networks: NearbyWifiNetwork[] | undefined, message = 'best wifi') => composeDeviceStatusAnswer(message, [view(networks)], 'wifi').answer;
  const networks = [wifi({ ssid: 'Office-5G', signalDbm: -54, signalPercent: 92 }), wifi({ ssid: 'Free', signalDbm: -58, signalPercent: 84, band: '2.4 GHz', channel: 1, security: 'Open', secured: false }),
    wifi({ ssid: 'Office', signalDbm: -76, signalPercent: 48, band: '2.4 GHz', channel: 6, connected: true })];
  assert.equal(ask(networks), [
    'Windows_Tawsif — HP EliteBook 840 G8 (Windows 11 Pro):',
    ' Available Wi-Fi networks:',
    '  • Office-5G: -54 dBm (92%) · 5 GHz, channel 36 · WPA2-Personal',
    '  • Free: -58 dBm (84%) · 2.4 GHz, channel 1 · Open, not secured',
    '  • Office: -76 dBm (48%) · 2.4 GHz, channel 6 · WPA2-Personal (connected)',
    ' Best Wi-Fi: "Office-5G", -54 dBm on 5 GHz vs your current -76 dBm on 2.4 GHz. Join only a network you are allowed to use.',
  ].join('\n'));
  assert.match(ask([wifi({ connected: true })]), /Best Wi-Fi: stay on "Office" \(-60 dBm on 5 GHz\)/);
  assert.match(ask([wifi({ ssid: 'Free', security: 'Open', secured: false })]), /no suitable secured network is in range/);
  assert.match(ask([wifi({ ssid: '<redacted>', connected: true })]), /macOS hides Wi-Fi names[\s\S]*stay on your current network/);
  assert.match(ask(undefined), /No fresh Wi-Fi scan/);
  assert.match(ask([]), /found no Wi-Fi network/);
  assert.match(ask(networks, 'কোন ওয়াইফাই ভালো'), /সেরা ওয়াইফাই: "Office-5G", -54 dBm, 5 GHz; আপনার বর্তমান নেটওয়ার্ক -76 dBm/);
  assert.match(composeDeviceStatusAnswer('best wifi', [], 'wifi').answer, /No device is enrolled/);
});

test('Verify in Terminal lists Wi-Fi networks and changes nothing', () => {
  assert.deepEqual((['windows', 'macos', 'linux'] as const).map(platform => verifyCommandForMetric('wifi', platform).command), [
    'netsh wlan show interfaces | findstr /R "SSID Signal Channel"; netsh wlan show networks mode=bssid',
    "system_profiler SPAirPortDataType | awk '/Current Network Information:/,0' | grep -E 'Current Network|Other Local|Channel:|Signal / Noise:|Security:|Transmit Rate:'",
    'nmcli dev wifi list']);
  assert.equal(verifyCommandForMetric('wifi', 'macos').label, 'Check Wi-Fi signal and channels (macOS hides SSID names in Terminal)');
  for (const platform of ['windows', 'linux'] as const) assert.equal(verifyCommandForMetric('wifi', platform).label, 'List nearby Wi-Fi networks and their signal');
});

test('Ask AIIT answers from signed telemetry; only the device owner sees nearby names', async t => {
  const old = process.env.AIIT_PROACTIVE_MONITORING;
  process.env.AIIT_PROACTIVE_MONITORING = '1';
  t.after(() => { if (old === undefined) delete process.env.AIIT_PROACTIVE_MONITORING; else process.env.AIIT_PROACTIVE_MONITORING = old; });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-wifi-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const seed = runtimeFixture();
  const employee = seed.users[0];
  const technician = seed.users.find(user => user.roleName === 'IT_ADMIN')!;
  Object.assign(technician, { sbuId: employee.sbuId, sbuCode: employee.sbuCode });
  const file = path.join(dir, 'db.json');
  fs.writeFileSync(file, JSON.stringify(seed));
  const app = createServer(() => new EnterpriseDataStore(file), undefined, undefined, undefined, undefined, { aiRuntime: new DeterministicMockAIOrchestrator() });
  const login = async (email: string) => (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email } })).data.token as string;
  const admin = await login('cto@example.test');
  const token = await login(employee.email);
  const issued = await app.inject({ method: 'POST', url: '/api/terminal/devices/enrollment-tokens', token: admin, body: {
    expectedHostname: 'wifi-pc', platform: 'windows', assignedUserId: employee.id, sbuId: employee.sbuId } });
  const enrolled = await app.inject({ method: 'POST', url: '/api/terminal/devices/enroll', body: {
    enrollmentToken: issued.data.enrollmentToken, hostname: 'wifi-pc', platform: 'windows', capabilities: { telemetryProtocolVersion: '1.0' } } });
  assert.equal(enrolled.status, 201);
  const send = (nearbyWifi: unknown, sequenceNumber: number) => {
    // An unreachable gateway opens an incident, whose stored snapshot must not carry the names either.
    const body = report(nearbyWifi);
    const envelope = signAgentTelemetryEnvelope({ deviceId: enrolled.data.device.id, report: { ...body, sequenceNumber, signals: { network: { ...body.signals.network, gatewayReachable: false } } } as AgentTelemetryReport },
      Buffer.from(enrolled.data.jobVerificationKeyHex, 'hex'));
    return app.inject({ method: 'POST', url: '/api/terminal/agent/telemetry', body: { envelopes: [envelope] },
      headers: { 'x-agent-device-id': enrolled.data.device.id, 'x-agent-credential-id': enrolled.data.credentialId, 'x-agent-secret': enrolled.data.credentialSecret } });
  };
  for (let n = 1; n <= 4; n++) assert.equal((await send(parseWindowsNearbyWifi(windowsList, windowsLink), n)).status, 200);

  const asked = await app.inject({ method: 'POST', url: '/api/ai/ask', token, body: { message: 'which wifi should I connect' } });
  assert.equal(asked.status, 200);
  assert.equal(asked.data.intent, 'DEVICE_STATUS');
  assert.equal(asked.data.metricFocus, 'wifi');
  assert.equal(asked.data.aiRuntime.provider, 'device-telemetry');
  assert.equal(asked.data.repairAuthorized, false);
  assert.match(asked.data.answer, /Office: -54 dBm \(92%\) · 5 GHz, channel 36 · WPA2-Personal \(connected\)/);
  assert.match(asked.data.answer, /Best Wi-Fi: stay on "Office"/);
  assert.equal(asked.data.verifyCommand.command, verifyCommandForMetric('wifi', 'windows').command);

  const own = (await app.inject({ method: 'GET', url: '/api/device-health', token })).data.items[0];
  assert.equal(own.nearbyWifi.length, 4);
  const staff = (await app.inject({ method: 'GET', url: '/api/device-health', token: await login(technician.email) })).data.items[0];
  assert.ok(staff.signals.network.latest, 'staff still get the other network readings');
  assert.ok(staff.proactiveIncidents.length > 0);
  assert.doesNotMatch(JSON.stringify(staff), /nearbyWifi|Cafe : Guest/);
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /aa:bb:cc:dd:ee/i);
});
