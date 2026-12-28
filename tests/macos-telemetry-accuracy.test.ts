import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDefaultTelemetryDeps } from '../apps/worker/src/telemetry/index.ts';
import { parseMacOsMemory } from '../apps/worker/src/telemetry/memory-collector.ts';
import { collectTopProcesses, completeName, parseMacTop } from '../apps/worker/src/telemetry/root-cause-collector.ts';
import { rootCauseDetailsSchema, type RootCauseDetails } from '../packages/shared/src/root-cause-telemetry.ts';

const ok = (stdout: string) => ({ exitCode: 0, stdout, stderr: '' });

// Captured from an 8 GB Apple silicon Mac (macOS 26); top reported "PhysMem: 7409M used (2162M wired, 2865M compressor)".
const realVmStat = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                     3858.
Pages active:                                  80306.
Pages inactive:                                73932.
Pages speculative:                              5382.
Pages throttled:                                   0.
Pages wired down:                             137862.
Pages purgeable:                                   2.
"Translation faults":                     2640352656.
Pages copy-on-write:                        31243723.
Pages zero filled:                         907731408.
Pages reactivated:                        1072529729.
Pages purged:                              126458183.
File-backed pages:                             58959.
Anonymous pages:                              100661.
Pages stored in compressor:                  1074906.
Pages occupied by compressor:                 183773.
Decompressions:                           1125717992.
Compressions:                             1242755662.
Pageins:                                   203630040.
Pageouts:                                    3731734.
Swapins:                                    33242422.
Swapouts:                                   35337360.`;

test('parseMacOsMemory reports Activity Monitor Memory Used = total - (free + speculative + file-backed)', () => {
  const total = 8 * 2 ** 30;
  const memory = parseMacOsMemory(total, realVmStat, 'total = 3072.00M  used = 2290.25M  free = 781.75M  (encrypted)');
  assert.ok(memory);
  const page = 16384;
  const reusable = (3858 + 5382 + 58959) * page;
  assert.equal(memory.availableBytes, reusable);
  assert.equal(memory.totalBytes - memory.availableBytes, total - reusable);
  assert.equal(memory.usedPercent, 87);
  // Inactive pages (73,932) are not treated as free when file-backed pages are known.
  assert.notEqual(memory.availableBytes, (3858 + 5382 + 73932) * page);
  assert.equal(memory.swapUsedPercent, 74.6);
});

test('parseMacOsMemory: Activity Monitor example 7.33 of 8.00 GB used reads 91.6%', () => {
  const total = 8 * 2 ** 30;
  const reusablePages = Math.round((8 - 7.33) * 2 ** 30 / 16384);
  const vmStat = `Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free: ${reusablePages - 3000}.\nPages speculative: 1000.\n`
    + `Pages inactive: 90000.\nPages purgeable: 400.\nFile-backed pages: 2000.\nAnonymous pages: 300000.\n`;
  assert.equal(parseMacOsMemory(total, vmStat, '')?.usedPercent, 91.6);
});

test('parseMacOsMemory falls back to free + speculative + inactive without file-backed pages, and caps at total', () => {
  const minimal = parseMacOsMemory(2 ** 30, 'Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free: 8192.\nPages speculative: 4096.\nPages inactive: 4096.\nPages purgeable: 4096.\n', '');
  assert.equal(minimal?.availableBytes, 16384 * 16384);
  assert.equal(minimal?.usedPercent, 75);
  const none = parseMacOsMemory(2 ** 30, 'Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free: 0.\nFile-backed pages: 0.\n', '');
  assert.equal(none?.usedPercent, 100);
});

const memTop = `Processes: 612 total, 4 running, 608 sleeping, 3285 threads
PhysMem: 7409M used (2162M wired, 2865M compressor), 174M unused.

COMMAND          %CPU MEM
llama-server     0.0  2.2G
Claude Helper (R 0.0  996M+
WindowServer     0.0  689M-
Google Chrome He 0.0  647M
mysqld           0.0  456M
cfprefsd         0.0  512K
`;
const cpuTop = `COMMAND          %CPU MEM
WindowServer     12.0 600M

Processes: 612 total
COMMAND          %CPU MEM
llama-server     185.4 2250M+
bird             54.3 337M+
WindowServer     20.4 685M-
Google Chrome He 9.2  294M
kernel_task      7.4  179M
`;
const psOut = [
  '0.0 1048576 /Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Helper',
  '0.0 524288 /Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Helper (Renderer)',
  '0.0 2048 /usr/local/bin/llama-server',
].join('\n');

test('parseMacTop reads the last sample, M/G/K footprints with +/- markers, and drops cut-off suffixes', () => {
  const rows = parseMacTop(memTop);
  assert.deepEqual(rows.map(row => row.name), ['llama-server', 'Claude Helper', 'WindowServer', 'Google Chrome He', 'mysqld', 'cfprefsd']);
  assert.equal(rows[0]!.bytes, Math.round(2.2 * 2 ** 30));
  assert.equal(rows[1]!.bytes, 996 * 2 ** 20);
  assert.equal(rows[5]!.bytes, 512 * 1024);
  const cpu = parseMacTop(cpuTop);
  assert.equal(cpu.length, 5, 'only the second (delta) sample is used');
  assert.equal(cpu[0]!.cpu, 185.4);
  assert.deepEqual(parseMacTop('no header here'), []);
});

test('completeName restores names top cut at 16 characters from ps executable names only', () => {
  const known = ['Google Chrome Helper', 'Google Chrome Helper (Renderer)', 'llama-server'];
  assert.equal(completeName('Google Chrome He', known), 'Google Chrome Helper');
  assert.equal(completeName('llama-server', known), 'llama-server');
  assert.equal(completeName('Unknown App Name', known), 'Unknown App Name');
});

test('macOS top-process collection uses top physical footprint and per-core % CPU, never PIDs, users or args', async () => {
  const calls: string[][] = [];
  const deps = createDefaultTelemetryDeps('macos', 1, {
    cpus: () => Array(8).fill({}),
    totalmem: () => 8 * 2 ** 30,
    execCommand: async (bin, args, timeout) => {
      calls.push([bin, ...args]);
      assert.ok((timeout ?? Infinity) <= 2500, `timeout ${timeout}`);
      if (bin === '/usr/bin/top') return ok(args.includes('mem') && args.at(-1) === 'mem' ? memTop : cpuTop);
      assert.equal(bin, '/bin/ps');
      return ok(psOut);
    },
  });
  const started = Date.now();
  const readings = await collectTopProcesses(deps);
  assert.ok(Date.now() - started < 3500);
  for (const call of calls) {
    assert.doesNotMatch(call.join(' '), /\b(?:pid|user|args|command=|ppid|uid)\b/i);
    if (call[0] === '/usr/bin/top') assert.ok(call.includes('command,cpu,mem'));
  }
  assert.deepEqual(readings.topMemoryProcesses![0], { name: 'llama-server', memoryMb: 2252.8, memoryPercent: 27.5 });
  assert.deepEqual(readings.topMemoryProcesses![3], { name: 'Google Chrome Helper', memoryMb: 647, memoryPercent: 7.9 });
  assert.deepEqual(readings.topCpuProcesses![0], { name: 'llama-server', cpuPercent: 185.4, memoryMb: 2250 });
  assert.equal(readings.topCpuProcesses![1]!.cpuPercent, 54.3, 'per-core %, not divided by 8 cores');
  assert.ok(rootCauseDetailsSchema.safeParse({ ...readings, storageSummary: null, networkSummary: null, degradedServices: null }).success);
});

test('macOS falls back to ps when top fails or returns no rows', async () => {
  for (const topReply of [{ exitCode: 1, stdout: '', stderr: 'denied' }, ok('COMMAND %CPU MEM\n')]) {
    const deps = createDefaultTelemetryDeps('macos', 1, {
      cpus: () => Array(4).fill({}),
      totalmem: () => 4 * 2 ** 30,
      execCommand: async bin => bin === '/usr/bin/top' ? topReply : ok('140.0 524288 /Applications/Editor.app/Contents/MacOS/Editor\n3.0 1048576 /usr/sbin/mDNSResponder'),
    });
    const readings = await collectTopProcesses(deps);
    assert.deepEqual(readings.topCpuProcesses![0], { name: 'Editor', cpuPercent: 140, memoryMb: 512 });
    assert.deepEqual(readings.topMemoryProcesses![0], { name: 'mDNSResponder', memoryMb: 1024, memoryPercent: 25 });
  }
  const none = createDefaultTelemetryDeps('macos', 1, {
    cpus: () => Array(1).fill({}), totalmem: () => 2 ** 30, execCommand: async () => ({ exitCode: 1, stdout: '', stderr: '' }),
  });
  assert.deepEqual(await collectTopProcesses(none), { topCpuProcesses: null, topMemoryProcesses: null });
});

test('rootCauseDetailsSchema accepts per-core CPU above 100 but keeps every other percentage at 0-100', () => {
  const details = (cpuPercent: number, name = 'llama-server'): RootCauseDetails => ({
    topCpuProcesses: [{ name, cpuPercent, memoryMb: 2250 }],
    topMemoryProcesses: [{ name, memoryMb: 2250, memoryPercent: 27.5 }],
    storageSummary: { usedPercent: 81, freeGb: 31, approvedCacheMb: null },
    networkSummary: null, degradedServices: null,
  });
  assert.ok(rootCauseDetailsSchema.safeParse(details(185.4)).success);
  assert.ok(rootCauseDetailsSchema.safeParse(details(10_000)).success);
  assert.equal(rootCauseDetailsSchema.safeParse(details(-1)).success, false);
  assert.equal(rootCauseDetailsSchema.safeParse(details(10_001)).success, false);
  assert.equal(rootCauseDetailsSchema.safeParse(details(50, 'node --token secret')).success, false);
  assert.equal(rootCauseDetailsSchema.safeParse(details(50, 'https://private.example/app')).success, false);
  const memory = details(50);
  memory.topMemoryProcesses![0]!.memoryPercent = 140;
  assert.equal(rootCauseDetailsSchema.safeParse(memory).success, false);
  const storage = details(50);
  storage.storageSummary!.usedPercent = 101;
  assert.equal(rootCauseDetailsSchema.safeParse(storage).success, false);
});

// --- Live metric questions answered from signed telemetry ---------------------------------------------------

test('detectDeviceMetricFocus routes pure reading questions to telemetry and advice questions to the model', async () => {
  const { detectDeviceMetricFocus } = await import('../apps/api/src/device-status-intent.ts');
  const reading: [string, string][] = [
    ['What is memory usage now?', 'memory'], ['How much RAM is being used?', 'memory'], ['ram koto use hocche?', 'memory'],
    ['মেমরি কত ব্যবহার হচ্ছে?', 'memory'], ['What is CPU usage now?', 'cpu'], ['What is CPU usage?', 'cpu'], ['cpu koto?', 'cpu'],
    ['How much disk space is free?', 'disk'], ['storage koto khali?', 'disk'], ['What is my network latency?', 'network'],
    ['Check my device status', 'all'], ['What is my device details?', 'all'], ['Please check my device status', 'all'],
    ['আমার ডিভাইসের অবস্থা দেখুন', 'all'], ['How much CPU and RAM is used right now?', 'all'],
    ['Give me full details of my device', 'all'], ['details of my laptop', 'all'], ['info about my computer', 'all'],
  ];
  for (const [message, focus] of reading) assert.equal(detectDeviceMetricFocus(message), focus, message);
  for (const message of ['Ram usage komabo kivabe?', 'Why is my RAM high?', 'Why is my Mac slow?', 'How do I free disk space?',
    'How to reduce CPU usage?', 'AIIT noticed on my device: memory pressure is high.', 'My laptop is slow', 'scan my device',
    'Outlook is not connecting', 'Reset my password', 'মেমরি কেন বেশি?', 'cpu beshi keno?'])
    assert.equal(detectDeviceMetricFocus(message), null, message);
});

test('Ask AIIT labels live telemetry answers instead of calling them general guidance', async () => {
  const { readFileSync } = await import('node:fs');
  const js = readFileSync('apps/web/public/assistant.js', 'utf8');
  // Only a reply that carries a reading: an offline or unpinned device is never labelled "live".
  assert.match(js, /telemetry: \(reply\.intent === 'DEVICE_STATUS' \|\| runtime\.provider === 'device-telemetry'\)/);
  const branch = js.slice(js.indexOf('} else if (ai.telemetry) {'), js.indexOf('} else if (ai.abstained) {'));
  assert.match(branch, /Live reading from your device\\'s signed telemetry\./);
  assert.match(branch, /আপনার ডিভাইসের লাইভ স্বাক্ষরিত টেলিমেট্রি থেকে প্রাপ্ত তথ্য।/);
  assert.ok(js.indexOf('} else if (ai.telemetry) {') < js.indexOf('This is general guidance'), 'telemetry note replaces the general-guidance note');
});
