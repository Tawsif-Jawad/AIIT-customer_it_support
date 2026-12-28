import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  analyzeTraceroute, parseTraceroute, runTraceroute, Tier1ProbeRefused, TRACEROUTE_TIMEOUT_MS, tracerouteCommands, type TracerouteHop, type TracerouteRunner,
} from '../apps/api/src/tier1-diagnostics.ts';
import { composeTraceroute, composeTracerouteRefusal, planTier1 } from '../apps/api/src/tier1-ask.ts';
import { detectDeviceMetricFocus, tracerouteTarget } from '../apps/api/src/device-status-intent.ts';
import { verifyCommandForTier1 } from '../apps/api/src/verify-command.ts';
import { createServer } from '../apps/api/src/app.ts';
import { EnterpriseDataStore } from '../apps/api/src/store.ts';
import { runtimeFixture } from './support/disposable-postgres.ts';

// Hop 1 lost a probe, hop 2 has one slow packet, hop 4 is two routers (macOS puts the second on its own line).
const mac = `traceroute to 1.1.1.1 (1.1.1.1), 15 hops max, 40 byte packets
 1  192.168.69.1  4.141 ms *  4.3 ms
 2  103.78.248.41  9.344 ms  866.249 ms  8.1 ms
 3  * * *
 4  172.28.16.25  12.5 ms
    172.28.16.29  13.5 ms  11 ms
 5  1.1.1.1  14.26 ms  14.1 ms  15 ms
`;
const linux = `traceroute to 8.8.8.8 (8.8.8.8), 15 hops max, 60 byte packets
 1  10.0.0.1  0.412 ms  0.4 ms  0.39 ms
 2  * * *
 3  142.250.1.1  88.1 ms 142.250.1.9  87.2 ms  89.9 ms
 4  8.8.8.8  90.0 ms  90.4 ms  89.1 ms
`;
const tracepath = ` 1?: [LOCALHOST]                      pmtu 1500
 1:  192.168.1.1                                           0.500ms
 1:  192.168.1.1                                           0.400ms
 2:  no reply
 3:  8.8.8.8                                               5.100ms reached
     Resume: pmtu 1500 hops 3 back 3
`;
const windows = ['', 'Tracing route to 8.8.8.8 over a maximum of 15 hops', '',
  '  1    <1 ms    <1 ms    <1 ms  192.168.1.1 ',
  '  2     *        *        *     Request timed out.',
  '  3    14 ms    12 ms     *     103.15.41.137 ',
  '  4    13 ms    15 ms    13 ms  8.8.8.8 ', '', 'Trace complete.', ''].join('\r\n');

const refusedWith = (code: string) => (err: unknown) => err instanceof Tier1ProbeRefused && err.code === code;

/** A hop whose three probes all took `latencyMs` (null: no reply). */
const hopOf = (hop: number, ip: string | null, latencyMs: number | null): TracerouteHop =>
  ({ hop, ip, latencyMs, minMs: latencyMs, maxMs: latencyMs, probesSent: 3, probesReceived: ip ? 3 : 0, timedOut: !ip });
const readings = (stdout: string, address?: string) => parseTraceroute(stdout, address).map(hop => [hop.ip, hop.latencyMs, hop.minMs, hop.maxMs, `${hop.probesReceived}/${hop.probesSent}`]);

test('parseTraceroute: the median of every probe, reply counts and shared hops on macOS and Linux', () => {
  assert.deepEqual(parseTraceroute(mac)[0],
    { hop: 1, ip: '192.168.69.1', latencyMs: 4.2, minMs: 4.1, maxMs: 4.3, probesSent: 3, probesReceived: 2, timedOut: false });
  assert.deepEqual(readings(mac), [
    ['192.168.69.1', 4.2, 4.1, 4.3, '2/3'],
    ['103.78.248.41', 9.3, 8.1, 866.2, '3/3'],
    [null, null, null, null, '0/3'],
    ['172.28.16.25', 12.5, 11, 13.5, '3/3'],
    ['1.1.1.1', 14.3, 14.1, 15, '3/3'],
  ]);
  assert.deepEqual(parseTraceroute(mac).map(hop => hop.timedOut), [false, false, true, false, false]);
  assert.deepEqual(readings(linux), [
    ['10.0.0.1', 0.4, 0.4, 0.4, '3/3'], [null, null, null, null, '0/3'], ['142.250.1.1', 88.1, 87.2, 89.9, '3/3'], ['8.8.8.8', 90, 89.1, 90.4, '3/3'],
  ]);
  assert.deepEqual(readings(' 7  * * 9.9.9.1  20 ms\n'), [['9.9.9.1', 20, 20, 20, '1/3']], 'one reply is enough');
  // Paths of different length: the destination can share a hop with a router, and still counts as reached.
  const shared = ' 6  9.9.9.1  20 ms\n    8.8.8.8  22 ms  24 ms\n';
  assert.deepEqual(readings(shared, '8.8.8.8'), [['8.8.8.8', 22, 20, 24, '3/3']]);
  // tracepath sends one probe at a time.
  assert.deepEqual(readings(tracepath), [['192.168.1.1', 0.5, 0.4, 0.5, '2/2'], [null, null, null, null, '0/1'], ['8.8.8.8', 5.1, 5.1, 5.1, '1/1']]);
  assert.deepEqual(parseTraceroute('traceroute: unknown host\n    9.9.9.9  5 ms\n'), [], 'an indented line needs a hop before it');
});

test('parseTraceroute: Windows tracert with <1 ms, partial loss, timeouts and unreachable lines', () => {
  assert.deepEqual(readings(windows), [
    ['192.168.1.1', 1, 1, 1, '3/3'], [null, null, null, null, '0/3'], ['103.15.41.137', 13, 12, 14, '2/3'], ['8.8.8.8', 13, 13, 15, '3/3'],
  ]);
  assert.deepEqual(readings('  1    <1 ms     9 ms    <1 ms  192.168.1.1 \r\n'), [['192.168.1.1', 1, 1, 9, '3/3']]);
  assert.deepEqual(readings('  2  10.0.0.1  reports: Destination host unreachable.\r\n'), [['10.0.0.1', null, null, null, '1/1']]);
  assert.equal(parseTraceroute('  2  10.0.0.1  reports: Destination host unreachable.\r\n')[0]!.timedOut, false);
});

test('analyzeTraceroute: reached, silent middle hops, spikes and early drop-off', () => {
  const clean = analyzeTraceroute('1.1.1.1', '1.1.1.1', parseTraceroute(mac));
  assert.deepEqual([clean.reached, clean.hopCount, clean.destinationLatencyMs, clean.timedOutHops, clean.bottleneckHop], [true, 5, 14.3, 1, null], 'one 866 ms packet at hop 2 is not a bottleneck');
  assert.match(clean.summary, /^Reached 1\.1\.1\.1 in 5 hops with 14\.3 ms latency\. Hops marked \* are normal here/);

  // The jump is measured from the last hop that replied (10.0.0.1), across the silent hop 2.
  const spike = analyzeTraceroute('8.8.8.8', '8.8.8.8', parseTraceroute(linux));
  assert.deepEqual(spike.bottleneckHop, { hop: 3, ip: '142.250.1.1', latencyMs: 88.1, jumpMs: 87.7 });
  assert.match(spike.summary, /Latency jumps by 87\.7 ms at hop 3/);
  assert.doesNotMatch(spike.summary, /Later hops reply faster/);
  const at = (...values: number[]) => analyzeTraceroute('8.8.8.8', '8.8.8.8', values.map((latencyMs, index) =>
    hopOf(index + 1, index === values.length - 1 ? '8.8.8.8' : `9.0.0.${index + 1}`, latencyMs)));
  const lateReply = analyzeTraceroute('8.8.8.8', '8.8.8.8', parseTraceroute(' 1  9.9.9.1  5 ms  6 ms  5 ms\n 2  8.8.8.8  12 ms  13 ms  400 ms\n'));
  assert.deepEqual([lateReply.destinationLatencyMs, lateReply.bottleneckHop], [13, null], 'the destination latency is a median too');
  assert.equal(at(5, 45, 46).bottleneckHop, null, 'below 60 ms');
  assert.equal(at(30, 69, 80).bottleneckHop, null, 'jump below 40 ms');
  assert.equal(at(20, 60, 160).bottleneckHop?.hop, 2, 'the first spike, at both limits');
  assert.match(at(5, 200, 12).summary, /Later hops reply faster/, 'one slow router, not a slow path');
  assert.doesNotMatch(at(14, 93, 6, 300).summary, /Later hops reply faster/, 'the destination itself is slow');

  const dropped = analyzeTraceroute('8.8.8.8', '8.8.8.8', parseTraceroute(' 1  192.168.1.1  2 ms\n 2  9.9.9.1  8 ms\n 3  *\n 4  *\n'));
  assert.deepEqual([dropped.reached, dropped.destinationLatencyMs, dropped.hopCount, dropped.timedOutHops], [false, null, 4, 2]);
  assert.match(dropped.summary, /did not reach 8\.8\.8\.8 within 4 hops; the last reply came from hop 2 \(9\.9\.9\.1\)/);
  assert.doesNotMatch(dropped.summary, /normal/);
  assert.match(analyzeTraceroute('8.8.8.8', '8.8.8.8', parseTraceroute(' 1  *\n 2  *\n')).summary, /no hop replied/);
});

test('runTraceroute: fixed argument arrays per platform, pinned to the resolved public address', async () => {
  const calls: unknown[][] = [];
  const run = (stdout: string): TracerouteRunner => async (file, args, timeoutMs) => { calls.push([file, args, timeoutMs]); return stdout; };
  assert.equal((await runTraceroute(undefined, { platform: 'darwin', runner: run(mac) })).target, '1.1.1.1', 'the default target');
  assert.equal((await runTraceroute('8.8.8.8', { platform: 'linux', runner: run(linux) })).reached, true);
  const named = await runTraceroute('DNS.Google.', { platform: 'win32', runner: run(windows), lookup: async () => ['2001:4860:4860::8888', '8.8.8.8'] });
  assert.deepEqual([named.target, named.reached, named.destinationLatencyMs], ['dns.google', true, 13]);
  assert.deepEqual(calls, [
    ['/usr/sbin/traceroute', ['-n', '-m', '15', '-q', '3', '-w', '1', '1.1.1.1'], TRACEROUTE_TIMEOUT_MS],
    ['traceroute', ['-n', '-m', '15', '-q', '3', '-w', '1', '8.8.8.8'], TRACEROUTE_TIMEOUT_MS],
    ['tracert.exe', ['-d', '-h', '15', '-w', '1000', '8.8.8.8'], TRACEROUTE_TIMEOUT_MS],
  ]);
  assert.ok(TRACEROUTE_TIMEOUT_MS <= 20_000);
  assert.deepEqual(tracerouteCommands('freebsd', '8.8.8.8'), []);
});

test('runTraceroute: tracepath fallback, partial output at the time cap, and unavailable reasons', async () => {
  const missing = () => Object.assign(new Error('x'), { code: 'ENOENT' });
  const files: string[] = [];
  const fallback = await runTraceroute('8.8.8.8', { platform: 'linux', runner: async file => { files.push(file); if (file === 'traceroute') throw missing(); return tracepath; } });
  assert.deepEqual([files, fallback.reached, fallback.hopCount], [['traceroute', 'tracepath'], true, 3]);

  const killed = (stdout: string) => Object.assign(new Error('x'), { killed: true, signal: 'SIGKILL', stdout });
  const partial = await runTraceroute('8.8.8.8', { platform: 'win32', runner: async () => { throw killed('  1    <1 ms    <1 ms    <1 ms  192.168.1.1 \r\n  2     *        *        *     Request timed out.\r\n  3     *  '); } });
  assert.deepEqual([partial.reached, partial.hopCount, partial.stoppedEarly, partial.unavailableReason], [false, 2, true, undefined], 'the cut-off hop 3 is dropped');
  assert.match(partial.summary, /before it was stopped/);

  const reason = async (platform: NodeJS.Platform, runner: TracerouteRunner) => (await runTraceroute('8.8.8.8', { platform, runner })).unavailableReason;
  assert.equal(await reason('linux', async () => { throw missing(); }), 'TOOL_MISSING');
  assert.equal(await reason('darwin', async () => { throw killed(''); }), 'TIMEOUT');
  assert.equal(await reason('darwin', async () => { throw Object.assign(new Error('x'), { code: 1, stdout: '' }); }), 'EXIT_1');
  assert.equal(await reason('darwin', async () => 'nothing useful'), 'UNPARSEABLE');
  assert.equal(await reason('freebsd', async () => { throw new Error('must not run'); }), 'UNSUPPORTED_PLATFORM');
});

test('runTraceroute refuses private, internal and malformed targets before running anything', async () => {
  const deps = { platform: 'darwin' as const, runner: async () => { throw new Error('must not run'); }, lookup: async () => ['8.8.8.8'] };
  for (const target of ['127.0.0.1', '10.0.0.5', '172.16.1.1', '192.168.1.1', '169.254.169.254', '0.0.0.0', '100.64.0.1', '224.0.0.1', '::1', 'fe80::1']) {
    await assert.rejects(runTraceroute(target, deps), refusedWith('PRIVATE_ADDRESS'), target);
  }
  for (const target of ['localhost', 'printer.local', 'mail.internal', 'metadata.google.internal', 'fileserver', '999.1.1.1', '2130706433', '0x7f.0.0.1', '2606:4700:4700::1111',
    'google.com; rm -rf /', 'google.com|sh', '$(id).com', '`id`.com', 'a.com\nb.com', '-m 255', '-g.example.com', '8.8.8.8 -f 1']) {
    await assert.rejects(runTraceroute(target, deps), refusedWith('INVALID_HOSTNAME'), target);
  }
  // A public name that points at an internal address, even as one answer of several.
  for (const answers of [['192.168.1.1'], ['8.8.8.8', '10.0.0.1']]) {
    await assert.rejects(runTraceroute('rebind.acme-mail.com', { ...deps, lookup: async () => answers }), refusedWith('PRIVATE_ADDRESS'));
  }
  await assert.rejects(runTraceroute('nowhere.acme-mail.com', { ...deps, lookup: async () => { throw new Error('ENOTFOUND'); } }), refusedWith('UNRESOLVED'));
  await assert.rejects(runTraceroute('8.8.8.8', { platform: 'darwin' }), refusedWith('OFFLINE_TEST_MODE'));
  await assert.rejects(runTraceroute('google.com', { platform: 'darwin', runner: async () => mac }), refusedWith('OFFLINE_TEST_MODE'), 'no real lookup under test');
});

test('traceroute asks route to Tier 1 with the named target, or none for the default', () => {
  for (const [message, domain] of [
    ['traceroute', null], ['trace route', null], ['tracert', null], ['Run a traceroute please.', null], ['ট্রেসরুট', null], ['show traceroute to the internet now', null],
    ['traceroute google.com', 'google.com'], ['trace route to 8.8.8.8', '8.8.8.8'], ['trace the route to 8.8.8.8?', '8.8.8.8'], ['tracert https://www.upstra.com/login', 'www.upstra.com'],
    ['google.com-এ ট্রেসরুট চালাও', 'google.com'], ['৮ হপ ট্রেস রুট 8.8.8.8', '8.8.8.8'],
    ['traceroute login.microsoft.com', 'login.microsoft.com'], ['traceroute dns.google', 'dns.google'],
    ['traceroute 192.168.1.1', '192.168.1.1'], ['traceroute localhost', 'localhost'], ['traceroute printer.local', 'printer.local'], ['traceroute ::1', '::1'],
    ['traceroute google.com;id', 'google.com;id'],
  ] as const) {
    assert.deepEqual(planTier1(message, [], {}), { topic: 'traceroute', domain, mailHost: null }, message);
    assert.equal(detectDeviceMetricFocus(message), null, message);
  }
  assert.equal(tracerouteTarget('traceroute (8.8.8.8).'), '8.8.8.8');
  assert.equal(planTier1('What is traceroute?', [], {}), null, 'a concept question goes to the model');
  assert.equal(planTier1('check again', ['traceroute google.com'], {})?.domain, 'google.com');
  assert.equal(planTier1('check DNS for google.com', [], {})?.topic, 'dns');
});

test('composeTraceroute: verdict line plus a compact hop list, in English and Bangla', () => {
  const good = composeTraceroute(analyzeTraceroute('1.1.1.1', '1.1.1.1', parseTraceroute(mac)), 'en');
  assert.match(good.answer, /^Reached 1\.1\.1\.1 in 5 hops with 14\.3 ms latency\./);
  assert.equal(good.diagnosticReport.verdict, 'REACHED');
  assert.equal(good.diagnosticReport.suggestedRepair, null);
  assert.match(good.diagnosticReport.text, /^Hop 1: 192\.168\.69\.1 · 4\.2 ms \(2\/3 replies\)\nHop 2: 103\.78\.248\.41 · 9\.3 ms \(min 8\.1 \/ max 866\.2\)\nHop 3: \* \(no reply\)\nHop 4: 172\.28\.16\.25 · 12\.5 ms$/m);
  const bn = composeTraceroute(analyzeTraceroute('1.1.1.1', '1.1.1.1', parseTraceroute(mac)), 'bn');
  assert.match(bn.answer, /^1\.1\.1\.1-এ 5টি হপে পৌঁছানো গেছে, লেটেন্সি 14\.3 ms।/);
  assert.match(bn.diagnosticReport.text, /^হপ 1: 192\.168\.69\.1 · 4\.2 ms \(2\/3 সাড়া\)$/m);
  assert.match(bn.diagnosticReport.text, /^হপ 3: \* \(সাড়া নেই\)$/m);
  assert.equal(composeTraceroute(analyzeTraceroute('8.8.8.8', '8.8.8.8', parseTraceroute(linux)), 'en').diagnosticReport.verdict, 'LATENCY_SPIKE');

  const spread = (line: string) => composeTraceroute(analyzeTraceroute('8.8.8.8', '8.8.8.8', parseTraceroute(line)), 'en').diagnosticReport.text;
  assert.match(spread(' 1  8.8.8.8  10 ms  12 ms  40 ms\n'), /^Hop 1: 8\.8\.8\.8 · 12 ms \(min 10 \/ max 40\)$/m, 'shown from a 30 ms spread');
  assert.match(spread(' 1  8.8.8.8  10 ms  12 ms  39.9 ms\n'), /^Hop 1: 8\.8\.8\.8 · 12 ms$/m, 'hidden below it');
  assert.match(spread(' 1  8.8.8.8  10 ms *  50 ms\n'), /^Hop 1: 8\.8\.8\.8 · 30 ms \(2\/3 replies, min 10 \/ max 50\)$/m);

  const silent = Array.from({ length: 15 }, (_, index) => hopOf(index + 1, null, null));
  const lost = composeTraceroute(analyzeTraceroute('8.8.8.8', '8.8.8.8', silent), 'en');
  assert.equal(lost.diagnosticReport.verdict, 'NOT_REACHED');
  assert.equal(lost.escalate, false);
  assert.match(lost.answer, /block trace probes/);
  assert.equal(lost.diagnosticReport.text.match(/^Hop /gm)?.length, 15);
  assert.ok(lost.diagnosticReport.text.length < 1600, 'fits the report drawer');

  for (const code of ['PRIVATE_ADDRESS', 'INVALID_HOSTNAME'] as const) {
    assert.match(composeTracerouteRefusal(new Tier1ProbeRefused(code), 'en').answer, /only traces public internet targets/);
    assert.match(composeTracerouteRefusal(new Tier1ProbeRefused(code), 'bn').answer, /শুধু পাবলিক ইন্টারনেট/);
  }
  assert.match(composeTracerouteRefusal(new Tier1ProbeRefused('UNRESOLVED'), 'en').answer, /could not find a public IPv4 address/);
});

test('verifyCommandForTier1 builds the traceroute command per platform and rejects unsafe targets', () => {
  assert.deepEqual(verifyCommandForTier1('diag.network.traceroute', 'macos', 'google.com'),
    { label: 'Trace the network route to google.com', platform: 'macos', command: 'traceroute -n -m 15 -q 3 -w 1 google.com' });
  assert.equal(verifyCommandForTier1('diag.network.traceroute', 'linux', '8.8.8.8')?.command, 'traceroute -n -m 15 -q 3 -w 1 8.8.8.8');
  assert.equal(verifyCommandForTier1('diag.network.traceroute', 'windows', '8.8.8.8')?.command, 'tracert -d -h 15 -w 1000 8.8.8.8');
  for (const bad of ['192.168.1.1', '127.0.0.1', 'localhost', 'mail.internal', 'a.com; id', '$(id).com', '', null, undefined]) {
    assert.equal(verifyCommandForTier1('diag.network.traceroute', 'macos', bad), null, String(bad));
  }
});

test('Ask AIIT answers a traceroute end to end, shares a running trace, and refuses internal targets', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-trace-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const seed = runtimeFixture();
  const file = path.join(dir, 'db.json');
  fs.writeFileSync(file, JSON.stringify(seed));
  const runs: string[][] = [];
  const app = createServer(() => new EnterpriseDataStore(file), undefined, undefined, undefined, undefined, { tier1: {
    lookup: async () => ['8.8.8.8'],
    traceroute: { platform: 'linux', runner: async (command, args) => { runs.push([command, ...args]); await new Promise(resolve => setTimeout(resolve, 100)); return linux; } },
  } });
  const token = (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email: seed.users[0]!.email } })).data.token as string;
  const ask = (message: string) => app.inject({ method: 'POST', url: '/api/ai/ask', token, body: { message } });

  const reply = await ask('traceroute dns.google');
  assert.equal(reply.status, 200);
  assert.equal(reply.data.intent, 'TIER1_DIAGNOSTIC');
  assert.equal(reply.data.diagnosticReport.probe, 'diag.network.traceroute');
  assert.match(reply.data.answer, /^Reached dns\.google in 4 hops with 90 ms latency\. Latency jumps by 87\.7 ms at hop 3/);
  assert.equal(reply.data.verifyCommand.command, 'traceroute -n -m 15 -q 3 -w 1 dns.google');
  assert.equal(reply.data.repairAuthorized, false);
  assert.deepEqual(runs, [['traceroute', '-n', '-m', '15', '-q', '3', '-w', '1', '8.8.8.8']]);

  const [first, second] = await Promise.all([ask('trace route to 8.8.8.8'), ask('tracert 8.8.8.8')]);
  assert.equal(first.data.diagnosticReport.data.reached && second.data.diagnosticReport.data.reached, true);
  assert.equal(runs.length, 2, 'two asks at once share one trace');

  const refused = await ask('traceroute 192.168.1.1');
  assert.equal(refused.data.intent, 'TIER1_DIAGNOSTIC');
  assert.match(refused.data.answer, /only traces public internet targets/);
  assert.equal(refused.data.verifyCommand, null);
  assert.equal(runs.length, 2, 'nothing ran');
});
