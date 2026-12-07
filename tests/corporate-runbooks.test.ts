import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { corporateRunbooks } from '../packages/shared/src/corporate-runbooks.ts';
import { getRegistryCommand, validateCommandParameters } from '../packages/shared/src/command-registry.ts';
import { evaluateRepairPolicy, isAgentScopedActive, isScopedActive } from '../packages/shared/src/repair-policy.ts';
import type { SupportedPlatform } from '../packages/shared/src/terminal-contracts.ts';
import { runCorporateRunbook } from '../apps/worker/src/corporate-repair.ts';
import type { ExecCommandFn } from '../apps/worker/src/telemetry/types.ts';

const fake = (stdout = '', exitCode = 0) => ({ stdout, exitCode, stderr: '' });
const probeHost = 'diagnostics.example.test';

for (const platform of ['macos', 'linux', 'windows'] satisfies SupportedPlatform[]) {
  test(`${platform} DNS cache runbook plans offline, checks binding, flushes and reads DNS independently`, async () => {
    const calls: string[] = [];
    let dnsQueries = 0;
    const options = {
      probeHost,
      execCommand: (async (bin, args) => { calls.push([bin, ...args].join(' ')); return fake(); }) satisfies ExecCommandFn,
      resolveDns: async (hostname: string) => { assert.equal(hostname, probeHost); dnsQueries++; return true; },
    };
    const dry = await runCorporateRunbook('dns', 'manifest', platform, {}, options);
    assert.equal(dry.report.outcome, 'MANIFEST_READY');
    assert.equal(calls.length, 1);
    assert.equal(dnsQueries, 0);
    assert.equal((await runCorporateRunbook('dns', 'execute', platform, { manifestDigest: '0'.repeat(64) }, options)).report.outcome, 'MANIFEST_CHANGED');
    assert.equal(calls.length, 2);
    const params = { manifestDigest: String(dry.report.manifestDigest) };
    assert.equal((await runCorporateRunbook('dns', 'execute', platform, params, options)).report.outcome, 'EXECUTED');
    assert.match(calls.join('\n'), /flush-caches|\/flushdns|-flushcache/);
    assert.equal((await runCorporateRunbook('dns', 'verify', platform, params, options)).report.outcome, 'VERIFIED');
    assert.equal(dnsQueries, 1);
    assert.equal((await runCorporateRunbook('dns', 'verify', platform, params, { ...options, resolveDns: async () => false })).report.outcome, 'READBACK_FAILED');
  });

  test(`${platform} Wi-Fi runbook selects one adapter, cycles it and attempts restore after failure`, async () => {
    const adapter = platform === 'macos' ? 'en0' : platform === 'linux' ? 'wlan0' : '12';
    const uuid = 'af317c39-1bcd-4567-8123-4500bfe0d044';
    const calls: string[] = [];
    let disableFails = false;
    const execCommand: ExecCommandFn = async (bin, args) => {
      const command = [bin, ...args].join(' ');
      calls.push(command);
      if (command.includes('-listallhardwareports')) return fake('Hardware Port: Wi-Fi\nDevice: en0\nEthernet Address: 00:00:00:00:00:00\n');
      if (command.includes('-getairportpower')) return fake('Wi-Fi Power (en0): On\n');
      if (command.includes('getifaddr')) return fake('192.0.2.4\n');
      if (command.includes('show --active')) return fake(uuid + ':802-11-wireless:wlan0\n');
      if (command.includes('IP4.ADDRESS')) return fake('192.0.2.4/24\n');
      if (command.includes('Select-Object InterfaceGuid')) return fake(JSON.stringify({ InterfaceGuid: uuid, Status: 'Up' }));
      if (disableFails && /-setairportpower en0 off|device disconnect|Disable-NetAdapter/.test(command)) return fake('', 1);
      return fake();
    };
    const dry = await runCorporateRunbook('wifi', 'manifest', platform, { wifiAdapter: adapter }, { execCommand });
    assert.equal(dry.report.outcome, 'MANIFEST_READY');
    const mutate = /-setairportpower|device disconnect|connection up|(?:Disable|Enable)-NetAdapter/;
    assert.ok(calls.every(call => !mutate.test(call)));
    const params = { wifiAdapter: adapter, manifestDigest: String(dry.report.manifestDigest) };
    assert.equal((await runCorporateRunbook('wifi', 'execute', platform, params, { execCommand })).report.outcome, 'EXECUTED');
    assert.equal(calls.filter(call => mutate.test(call)).length, 2);
    assert.equal((await runCorporateRunbook('wifi', 'verify', platform, params, { execCommand })).report.outcome, 'VERIFIED');
    assert.equal(calls.filter(call => mutate.test(call)).length, 2, 'verification is read-only');
    disableFails = true;
    assert.equal((await runCorporateRunbook('wifi', 'execute', platform, params, { execCommand })).report.outcome, 'EXECUTION_FAILED_RESTORE_ACCEPTED');
    assert.match(calls.at(-1)!, /-setairportpower en0 on|connection up uuid|Enable-NetAdapter/);
    assert.equal((await runCorporateRunbook('wifi', 'manifest', platform, { wifiAdapter: ';bad' }, { execCommand })).exitCode, 1);
  });

  test(`${platform} spooler requires an idle queue and leaves readback to a separate probe`, async () => {
    let busy = false;
    const calls: string[] = [];
    const execCommand: ExecCommandFn = async (bin, args) => {
      const command = [bin, ...args].join(' '); calls.push(command);
      if (busy && command.includes('Win32_PrintJob).Count')) return fake('', 1);
      if (busy && command.endsWith('lpstat -o')) return fake('one queued job');
      return fake();
    };
    const dry = await runCorporateRunbook('printer', 'manifest', platform, {}, { execCommand });
    assert.equal(dry.report.outcome, 'MANIFEST_READY');
    const changes = /Restart-Service|restart cups.service|kickstart/;
    assert.ok(calls.every(call => !changes.test(call)));
    const params = { manifestDigest: String(dry.report.manifestDigest) };
    busy = true;
    assert.equal((await runCorporateRunbook('printer', 'execute', platform, params, { execCommand })).report.outcome, 'TARGET_UNAVAILABLE');
    busy = false;
    assert.equal((await runCorporateRunbook('printer', 'execute', platform, params, { execCommand })).report.outcome, 'EXECUTED');
    busy = true;
    assert.equal((await runCorporateRunbook('printer', 'verify', platform, params, { execCommand })).report.outcome, 'VERIFIED');
    assert.equal(calls.filter(call => changes.test(call)).length, 1);
  });
}

test('cache manifest refuses unknown entries, detects drift, and verifies a reversible quarantine', { skip: process.platform === 'win32' }, async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-corporate-cache-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cacheScope = 'aiit-corporate-app-cache';
  const target = path.join(root, cacheScope);
  const held = target + '.quarantine';
  const file = 'cache-' + 'a'.repeat(32) + '.bin';
  fs.mkdirSync(target, { mode: 0o700 });
  fs.writeFileSync(path.join(target, file), 'disposable cache');
  fs.writeFileSync(path.join(target, 'unmanaged.txt'), 'must never move');
  const options = { cacheRoot: root };
  const platform = process.platform === 'darwin' ? 'macos' : 'linux';
  assert.equal((await runCorporateRunbook('cache', 'manifest', platform, { cacheScope }, options)).exitCode, 1);
  fs.unlinkSync(path.join(target, 'unmanaged.txt'));
  const dry = await runCorporateRunbook('cache', 'manifest', platform, { cacheScope }, options);
  assert.equal(dry.report.outcome, 'MANIFEST_READY');
  assert.equal(fs.existsSync(held), false);
  fs.appendFileSync(path.join(target, file), ' changed');
  assert.equal((await runCorporateRunbook('cache', 'execute', platform, { cacheScope, manifestDigest: String(dry.report.manifestDigest) }, options)).exitCode, 1);
  const refreshed = await runCorporateRunbook('cache', 'manifest', platform, { cacheScope }, options);
  const params = { cacheScope, manifestDigest: String(refreshed.report.manifestDigest) };
  assert.equal((await runCorporateRunbook('cache', 'execute', platform, params, options)).report.outcome, 'QUARANTINED');
  assert.deepEqual(fs.readdirSync(target), []);
  assert.deepEqual(fs.readdirSync(held), [file]);
  assert.equal((await runCorporateRunbook('cache', 'verify', platform, params, options)).report.outcome, 'VERIFIED');
  fs.appendFileSync(path.join(held, file), ' changed after quarantine');
  assert.equal((await runCorporateRunbook('cache', 'verify', platform, params, options)).exitCode, 1);
});

test('corporate runbooks default to denial and activation never permits AI or arbitrary parameters', () => {
  for (const { id } of Object.values(corporateRunbooks)) {
    const version = '1.0.0';
    const entry = getRegistryCommand(id, version)!;
    const env = { AIIT_SCOPED_RUNBOOK_ACTIVATION: `${id}@${version}@approved-device`, AIIT_AGENT_SCOPED_ACTIVATION: `${id}@${version}` };
    assert.equal(entry.enabled, false);
    assert.equal(isScopedActive(entry, 'other-device', env), false);
    assert.equal(isScopedActive(entry, 'approved-device', env), true);
    assert.equal(isAgentScopedActive(entry, {}), false);
    assert.equal(isAgentScopedActive(entry, env), true);
    const base = { policy: { aiAutoLowRiskEnabled: true }, severity: 'LOW' as const,
      organization: { highSeverityRepairAllowlist: [], crossUnitApprovers: [] } };
    assert.equal(evaluateRepairPolicy({ ...base, entry, executionMode: 'MODE_B_IT_CONTROLLED' }).decision, 'DENY');
    const active = { ...entry, enabled: true };
    assert.equal(evaluateRepairPolicy({ ...base, entry: active, executionMode: 'MODE_A_AI_AUTOMATIC' }).decision, 'DENY');
    assert.equal(evaluateRepairPolicy({ ...base, entry: active, executionMode: 'MODE_B_IT_CONTROLLED' }).decision, 'HUMAN_APPROVAL');
    assert.throws(() => validateCommandParameters(active, 'macos', { manifestDigest: '0'.repeat(64), command: 'anything' }), /Unknown or prohibited/);
  }
});
