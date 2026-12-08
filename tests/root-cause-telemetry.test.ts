import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { collectTopProcesses } from '../apps/worker/src/telemetry/root-cause-collector.ts';
import { createDefaultTelemetryDeps } from '../apps/worker/src/telemetry/index.ts';
import { windowsPowerShell } from '../apps/worker/src/telemetry/windows.ts';
import { rootCauseDetailsSchema, rootCauseProcessBasename, type RootCauseDetails } from '../packages/shared/src/root-cause-telemetry.ts';
import { signAgentTelemetryEnvelope, validateTelemetryReportShape } from '../packages/shared/src/agent-envelope.ts';
import { isDeviceDiagnosisIntent } from '../apps/api/src/device-root-cause.ts';
import { createServer, type AppInstance } from '../apps/api/src/app.ts';
import { EnterpriseDataStore, type RequestStore } from '../apps/api/src/store.ts';
import { connectPostgres, createPostgresApiServer } from '../apps/api/src/postgres-runtime.ts';
import { importJsonSnapshot } from '../scripts/json-import.ts';
import { disposablePostgres, postgresBinaries, runtimeFixture } from './support/disposable-postgres.ts';
import { readAIRuntimeConfig, GeminiRuntimeOrchestrator } from '../packages/connectors/src/ai-runtime.ts';
import { DeterministicMockAIOrchestrator } from '../packages/connectors/src/index.ts';
import type { AgentTelemetryReport } from '../packages/shared/src/terminal-contracts.ts';

const result = (stdout: string) => ({ exitCode: 0, stdout, stderr: '' });

for (const platform of ['macos', 'linux', 'windows'] as const) {
  test(`${platform} top-process collection reads native executable names and bounded numeric rankings`, async () => {
    const names = ['Google Chrome Helper', 'node', 'WindowServer', 'Spreadsheet', 'Monitor', 'Editor'];
    const deps = createDefaultTelemetryDeps(platform, 1, {
      cpus: () => Array(2).fill({}),
      totalmem: () => 2048 * 2 ** 20,
      execCommand: async (bin, args) => {
        if (platform === 'windows') {
          assert.equal(bin, windowsPowerShell);
          assert.match(args.join(' '), /Select-Object Name,PercentProcessorTime,WorkingSet/);
          assert.doesNotMatch(args.join(' '), /CommandLine|Arguments|ExecutablePath/);
          return result(JSON.stringify([
            ...names.map((Name, i) => ({ Name, PercentProcessorTime: 80 - i * 4, WorkingSet: (50 + i * 50) * 2 ** 20 })),
            { Name: 'evil.exe --token=DO_NOT_SEND', PercentProcessorTime: 1000, WorkingSet: 2048 },
          ]));
        }
        // macOS prefers top; here top is unavailable, so ps is the fallback for both lists.
        if (bin === '/usr/bin/top') return { exitCode: 1, stdout: '', stderr: 'unavailable' };
        assert.equal(bin, '/bin/ps');
        assert.deepEqual(args, ['-ww', '-A', '-o', 'pcpu=', '-o', 'rss=', '-o', 'comm=']);
        return result([
          ...names.map((name, i) => `${80 - i * 4} ${(50 + i * 50) * 1024} /Applications/Private Bundle/${name}`),
          '1000 100 node --token=DO_NOT_SEND',
          '900 100 /bin/node /home/private/personal.js',
          '900 100 /bin/https://private.example/secret',
        ].join('\n'));
      },
    });
    const readings = await collectTopProcesses(deps);
    assert.equal(readings.topCpuProcesses?.length, 5);
    assert.equal(readings.topMemoryProcesses?.length, 5);
    // Windows sums CPU over cores (normalised to 0-100); ps reports per-core % CPU like Activity Monitor.
    assert.deepEqual(readings.topCpuProcesses![0], { name: 'Google Chrome Helper', cpuPercent: platform === 'windows' ? 40 : 80, memoryMb: 50 });
    assert.deepEqual(readings.topMemoryProcesses![0], { name: 'Editor', memoryMb: 300, memoryPercent: 14.6 });
    assert.doesNotMatch(JSON.stringify(readings), /Private|DO_NOT_SEND|personal|https|evil/);
  });
}

const details = (name: string): RootCauseDetails => ({
  topCpuProcesses: [{ name, cpuPercent: 61, memoryMb: 256 }],
  topMemoryProcesses: [{ name, memoryMb: 256, memoryPercent: 12 }],
  storageSummary: { usedPercent: 81, freeGb: 31, approvedCacheMb: null },
  networkSummary: { gatewayLatencyMs: 5, dnsLatencyMs: 8, packetLossPercent: 0, gatewayReachable: true, dnsReachable: true, interfaceType: 'wifi' },
  degradedServices: [{ name: 'spooler', state: 'STOPPED' }],
});

const report = (name: string, n = 1): AgentTelemetryReport => ({
  schemaVersion: '1.0', sequenceNumber: n, sampledAt: new Date().toISOString(), buffered: false, platform: 'macos', agentVersion: '1.0.0',
  signals: {
    cpu: { utilizationPercent: 74, loadAvg1m: 1, coreCount: 8, runawayProcess: null },
    memory: { totalBytes: 8 * 2 ** 30, availableBytes: 0.67 * 2 ** 30, usedPercent: 91.6, swapTotalBytes: 3 * 2 ** 30, swapUsedBytes: 1.5 * 2 ** 30, swapUsedPercent: 50 },
    storage: { mounts: [{ mountPoint: '/', totalBytes: 494e9, availableBytes: 31.2e9, usedPercent: 93.7, inodesTotal: null, inodesAvailable: null, inodeUsedPercent: null }],
      worstUsedPercent: 93.7, worstInodeUsedPercent: null, criticalMount: null },
    network: { gatewayReachable: true, gatewayTarget: null, gatewayLatencyMs: 4.2, dnsReachable: true, dnsResolver: null, dnsLatencyMs: 11.5 },
  },
  rootCause: details(name),
});

test('strict signed scan schema rejects argument fields, URLs, excess entries and credential-shaped names', () => {
  for (const name of ['node --auth secret', 'https://private.example/node', 'token hunter2', 'app.exe privateScript.js', 'AIzaSy123456789']) {
    assert.equal(rootCauseProcessBasename(name), null);
    assert.equal(rootCauseDetailsSchema.safeParse(details(name)).success, false);
  }
  const changed = structuredClone(report('Office Monitor'));
  Object.assign(changed.rootCause!.topCpuProcesses![0], { args: 'private-sentinel' });
  assert.equal(validateTelemetryReportShape(changed).valid, false);
  const extended = details('Office Monitor');
  extended.topCpuProcesses = Array(6).fill(extended.topCpuProcesses![0]);
  assert.equal(rootCauseDetailsSchema.safeParse(extended).success, false);
});

test('device diagnosis matches symptoms, direct scans, and proactive alerts across three language styles', () => {
  for (const message of ['Why is CPU usage high?', 'Why is my laptop slow?', 'scan my device', 'check my computer', 'disk full',
    'wifi/internet slow', 'high memory/ram', 'আমার ল্যাপটপ ধীর', 'সিপিইউ ব্যবহার বেশি কেন', 'amar laptop eto dhir keno',
    'amar laptop scan koro', 'AIIT আমার ডিভাইসে দেখেছে: মেমরি সমস্যা।']) assert.ok(isDeviceDiagnosisIntent(message), message);
  for (const message of ['Please check my device status', 'Reset my password', 'Where is my request?']) assert.equal(isDeviceDiagnosisIntent(message), false);
});

const PIN = 'gemini-test-pinned';
for (const pg of [false, true]) {
  test(`${pg ? 'PostgreSQL' : 'JSON'} signed scan reaches Gemini outside transactions, respects scope and survives overload`,
    { skip: pg && process.env.DB_REQUIRED !== 'true' && !postgresBinaries() }, async t => {
      const old = process.env.AIIT_PROACTIVE_MONITORING;
      process.env.AIIT_PROACTIVE_MONITORING = '1';
      t.after(() => { if (old === undefined) delete process.env.AIIT_PROACTIVE_MONITORING; else process.env.AIIT_PROACTIVE_MONITORING = old; });
      const seed = runtimeFixture();
      const employee = seed.users[0];
      const otherUnit = seed.users[1].sbuId;
      assert.notEqual(employee.sbuId, otherUnit);
      const cluster = pg ? await disposablePostgres() : null;
      const client = cluster ? await connectPostgres({ NODE_ENV: 'test', STORAGE_MODE: 'postgres', DATABASE_URL: cluster.url }) : null;
      if (client) await importJsonSnapshot(client, seed);
      t.after(async () => { await client?.$disconnect(); cluster?.close(); });
      let open = 0;
      if (client) {
        const original = client.$transaction.bind(client) as (...args: unknown[]) => Promise<unknown>;
        (client as unknown as { $transaction: unknown }).$transaction = async (...args: unknown[]) => {
          open++;
          try { return await original(...args); } finally { open--; }
        };
      }
      const bodies: string[] = [];
      let busy = false;
      let afterRequest: (() => Promise<void>) | undefined;
      const runtime = new GeminiRuntimeOrchestrator(readAIRuntimeConfig({
        AIIT_AI_PROVIDER: 'gemini-with-fallback', GEMINI_API_KEY: 'fixture-key', AIIT_GEMINI_MODEL_VERSION: PIN,
        AIIT_AI_MAX_RETRIES: '0', AIIT_AI_CACHE_TTL_MS: '0',
      }), new DeterministicMockAIOrchestrator(), { fetch: async (_url, init) => {
        assert.equal(open, 0);
        bodies.push(String(init?.body));
        if (afterRequest) await afterRequest();
        if (busy) return Response.json({ error: { status: 'UNAVAILABLE' } }, { status: 503 });
        return Response.json({
          modelVersion: PIN, usageMetadata: { promptTokenCount: 700, candidatesTokenCount: 100 },
          candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({
            category: 'hardware-incident', severity: 'LOW', disposition: 'READ_ONLY_CHECKS', language: 'en',
            answer: 'Check the app in Activity Monitor.', confirmedFacts: [], hypotheses: [],
            clarifyingQuestion: null, readOnlyChecks: [], citedEvidence: [], confidence: 0.8,
          }) }] } }],
        });
      } });
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-device-scan-'));
      t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
      const file = path.join(dir, 'db.json');
      fs.writeFileSync(file, JSON.stringify(seed));
      const json = client ? null : createServer(() => new EnterpriseDataStore(file), undefined, undefined, undefined, undefined, { aiRuntime: runtime });
      const app: Pick<AppInstance<RequestStore>, 'inject'> = client
        ? await createPostgresApiServer(client, undefined, undefined, undefined, false, { aiRuntime: runtime }) : json!;
      const login = async (email: string) => {
        const response = await app.inject({ method: 'POST', url: '/api/auth/login', body: { email } });
        assert.equal(response.status, 200);
        return response.data.token as string;
      };
      const admin = await login('cto@example.test');
      const token = await login(employee.email);
      async function enroll(hostname: string, telemetry: AgentTelemetryReport) {
        const issued = await app.inject({ method: 'POST', url: '/api/terminal/devices/enrollment-tokens', token: admin, body: {
          expectedHostname: hostname, platform: 'macos', assignedUserId: employee.id, sbuId: employee.sbuId,
        } });
        assert.equal(issued.status, 201);
        const enrolled = await app.inject({ method: 'POST', url: '/api/terminal/devices/enroll', body: {
          enrollmentToken: issued.data.enrollmentToken, hostname, platform: 'macos', capabilities: { telemetryProtocolVersion: '1.0' },
        } });
        assert.equal(enrolled.status, 201);
        const id = enrolled.data.device.id as string;
        const envelope = signAgentTelemetryEnvelope({ deviceId: id, report: telemetry }, Buffer.from(enrolled.data.jobVerificationKeyHex, 'hex'));
        const headers = { 'x-agent-device-id': id, 'x-agent-credential-id': enrolled.data.credentialId, 'x-agent-secret': enrolled.data.credentialSecret };
        const altered = structuredClone(envelope);
        altered.report.rootCause!.topCpuProcesses![0].name = 'Tampered App';
        const rejected = await app.inject({ method: 'POST', url: '/api/terminal/agent/telemetry', headers, body: { envelopes: [altered] } });
        assert.equal(rejected.status, 401);
        const accepted = await app.inject({ method: 'POST', url: '/api/terminal/agent/telemetry', headers, body: { envelopes: [envelope] } });
        assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
        return id;
      }
      const moveToOtherUnit = async (id: string) => {
        if (client) await client.managedDevice.update({ where: { id }, data: { sbuId: otherUnit } });
        else {
          const device = json!.store.getState().managedDevices!.find(item => item.id === id)!;
          device.sbuId = otherUnit;
          json!.store.persist();
        }
      };
      const mine = await enroll('private-host-owned', report('Office Monitor'));
      const foreign = await enroll('private-host-foreign', report('Other Unit App'));
      await moveToOtherUnit(foreign);
      const ask = (message: string) => app.inject({ method: 'POST', url: '/api/ai/ask', token, body: { message } });
      const first = await ask('Why is CPU usage high?');
      assert.equal(first.status, 200);
      assert.equal(first.data.aiRuntime.provider, 'gemini-runtime', JSON.stringify(first.data.aiRuntime));
      // The raw readout sits in its own collapsed drawer; the answer is only the model's guidance.
      assert.equal(first.data.answer, 'Check the app in Activity Monitor.');
      assert.match(first.data.deviceSnapshot.text, /Office Monitor 61%/);
      assert.match(first.data.deviceSnapshot.text, /^Signed device sample/);
      assert.ok(Number.isInteger(first.data.deviceSnapshot.ageSeconds) && first.data.deviceSnapshot.ageSeconds >= 0);
      assert.ok(!Number.isNaN(Date.parse(first.data.deviceSnapshot.sampledAt)));
      assert.equal(first.data.repairAuthorized, false);
      assert.match(bodies[0], /Office Monitor/);
      // A CPU question sends only CPU/memory measurements; network and spare-disk figures stay out of the prompt.
      assert.match(bodies[0], /topCpuProcesses/);
      assert.doesNotMatch(bodies[0], /packetLossPercent|networkSummary/);
      assert.doesNotMatch(bodies[0], /Other Unit App|private-host|Tampered App/);

      // An explicit status request is still answered inline from telemetry, with no model call and no drawer.
      const calls = bodies.length;
      const status = await ask('Please check my device status');
      assert.equal(status.status, 200);
      assert.equal(status.data.intent, 'DEVICE_STATUS');
      assert.equal(status.data.deviceSnapshot, undefined);
      assert.ok(status.data.answer.trim().length > 0);
      assert.equal(status.data.deviceStatus.length, 1);
      assert.equal(bodies.length, calls);

      // Pure reading questions are answered with exact numbers from signed telemetry, never by the model.
      const memoryNow = await ask('What is memory usage now?');
      assert.equal(memoryNow.data.intent, 'DEVICE_STATUS');
      assert.equal(memoryNow.data.metricFocus, 'memory');
      assert.match(memoryNow.data.answer, /Memory: 7\.33 GB \/ 8\.00 GB \(91\.6%\) · Swap: 1\.50 GB/);
      assert.match(memoryNow.data.answer, /Top memory: Office Monitor \(256 MB\)/);
      assert.doesNotMatch(memoryNow.data.answer, /CPU|Disk/);
      const cpuNow = await ask('cpu koto?');
      assert.equal(cpuNow.data.metricFocus, 'cpu');
      assert.match(cpuNow.data.answer, /CPU: 74%/);
      assert.match(cpuNow.data.answer, /Top CPU: Office Monitor \(61%\)/);
      const diskNow = await ask('How much disk space is free?');
      assert.equal(diskNow.data.metricFocus, 'disk');
      assert.match(diskNow.data.answer, /Disk: 93\.7% used · 31\.2 GB free/);
      const all = await ask('What is my device details?');
      assert.equal(all.data.metricFocus, 'all');
      for (const part of [/CPU: 74%/, /Memory: 7\.33 GB \/ 8\.00 GB \(91\.6%\)/, /Disk: 93\.7% used · 31\.2 GB free/, /Network: gateway 4\.2 ms · DNS 11\.5 ms/,
        /Top CPU: Office Monitor \(61%\)/]) assert.match(all.data.answer, part);
      assert.doesNotMatch(all.data.answer, /Other Unit App/);
      assert.equal(bodies.length, calls, 'no model call for reading questions');
      // Advice questions still go to the model, with the snapshot drawer.
      const advice = await ask('Ram usage komabo kivabe?');
      assert.equal(advice.data.intent, undefined);
      assert.equal(bodies.length, calls + 1);
      assert.match(advice.data.deviceSnapshot.text, /Office Monitor/);

      busy = true;
      const fallback = await ask('Scan my device');
      assert.equal(fallback.data.aiRuntime.fallback, true);
      assert.doesNotMatch(fallback.data.answer, /Signed device sample|Office Monitor 61%/);
      assert.match(fallback.data.answer, /Activity Monitor|Task Manager/);
      assert.match(fallback.data.deviceSnapshot.text, /Office Monitor 61%/);
      assert.match(fallback.data.deviceSnapshot.text, /spooler \(stopped\)/);
      assert.equal(fallback.data.repairAuthorized, false);

      busy = false;
      afterRequest = async () => moveToOtherUnit(mine);
      const reScoped = await ask('Why is my laptop slow?');
      assert.equal(reScoped.data.aiRuntime.fallbackReason, 'SCOPE_CHANGED');
      assert.doesNotMatch(reScoped.data.answer, /Office Monitor|Other Unit App/);
      assert.doesNotMatch(JSON.stringify(reScoped.data.deviceSnapshot ?? null), /Office Monitor|Other Unit App/);
      const health = await app.inject({ method: 'GET', url: '/api/device-health', token });
      assert.deepEqual(health.data.items, []);
    });
}
