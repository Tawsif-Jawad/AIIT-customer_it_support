/** Local agent-status.json for the menu-bar / tray companion: atomic 0600 writes, strict safe contract, posture, event dedup. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { agentStatusSchema, derivePosture, effectivePosture } from '../packages/shared/src/agent-status.ts';
import { AgentStatusTracker, companionActive, defaultStatusFile, writeStatusAtomic } from '../apps/worker/src/agent-status.ts';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-status-'));
const signals = { cpu: { utilizationPercent: 18.4 }, memory: { usedPercent: 62 }, storage: { worstUsedPercent: 54 } };
const opened = { incidentId: 'inc-1', kind: 'opened' as 'opened' | 'recovered', signal: 'cpu', metricPercent: 91, culprit: null, title: 'High CPU', severity: 'HIGH', summary: 'CPU above 85% for 5 minutes' };

test('writes atomically with mode 0600 and leaves no temp files', () => {
  const dir = tmp(); const file = path.join(dir, 'nested', 'agent-status.json');
  try {
    const t = new AgentStatusTracker({ file, hostname: 'mac-1', platform: 'macos' });
    t.setOnline(true); t.recordSample(signals, { topCpuProcesses: [{ name: '/Applications/Chrome Helper' }] });
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(fs.readdirSync(path.dirname(file)), ['agent-status.json']);
    const parsed = agentStatusSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8')));
    assert.deepEqual([parsed.posture, parsed.metrics.cpuPercent, parsed.metrics.diskPercent], ['HEALTHY', 18, 54]);
    assert.ok(!parsed.metrics.topCpuProcess?.includes('/'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the contract rejects secrets, extra keys and paths', () => {
  const dir = tmp(); const file = path.join(dir, 's.json');
  try {
    const base = new AgentStatusTracker({ file: null, hostname: 'h', platform: 'macos' }).snapshot();
    assert.throws(() => writeStatusAtomic(file, { ...base, GEMINI_API_KEY: 'x' } as never));
    assert.throws(() => writeStatusAtomic(file, { ...base, metrics: { ...base.metrics, sessionCookie: 'c' } } as never));
    assert.throws(() => writeStatusAtomic(file, { ...base, metrics: { ...base.metrics, topCpuProcess: '/usr/bin/x' } }));
    assert.throws(() => writeStatusAtomic(file, { ...base, portalUrl: 'file:///etc/passwd' }));
    assert.equal(fs.existsSync(file), false);
    const text = JSON.stringify(base);
    for (const word of ['token', 'privateKey', 'cookie', 'GEMINI']) assert.ok(!text.includes(word), word);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('posture: offline, watching, needs attention and stale', () => {
  const m = { cpuPercent: 10, memoryPercent: 10, diskPercent: 10, topCpuProcess: null, topMemoryProcess: null };
  assert.equal(derivePosture({ online: false, activeAlerts: [], metrics: m }), 'OFFLINE');
  assert.equal(derivePosture({ online: true, activeAlerts: [], metrics: { ...m, cpuPercent: 90 } }), 'WATCHING');
  assert.equal(derivePosture({ online: true, activeAlerts: [{ severity: 'MEDIUM' }], metrics: m }), 'WATCHING');
  assert.equal(derivePosture({ online: true, activeAlerts: [{ severity: 'CRITICAL' }], metrics: m }), 'NEEDS_ATTENTION');
  let now = Date.parse('2026-12-06T10:00:00Z');
  const t = new AgentStatusTracker({ file: null, hostname: 'h', platform: 'macos', now: () => now });
  t.setOnline(true);
  const s = t.snapshot();
  assert.equal(effectivePosture(s, now + 59_000), 'HEALTHY');
  assert.equal(effectivePosture(s, now + 61_000), 'OFFLINE');
  assert.equal(effectivePosture(null, now), 'OFFLINE');
});

test('latestEvent dedup, recovery and alert cap', () => {
  const t = new AgentStatusTracker({ file: null, hostname: 'h', platform: 'macos' });
  t.setOnline(true);
  t.recordAlerts([opened]);
  const first = t.snapshot();
  assert.equal(first.posture, 'NEEDS_ATTENTION');
  t.recordAlerts([opened]);
  assert.equal(t.snapshot().latestEvent?.id, first.latestEvent?.id, 'same event keeps the same id');
  assert.equal(t.snapshot().activeAlerts.length, 1);
  t.recordAlerts([{ ...opened, kind: 'recovered' }]);
  const after = t.snapshot();
  assert.deepEqual([after.activeAlerts.length, after.latestEvent?.kind, after.posture], [0, 'recovered', 'HEALTHY']);
  assert.notEqual(after.latestEvent?.id, first.latestEvent?.id);
  t.recordAlerts(Array.from({ length: 8 }, (_, i) => ({ ...opened, incidentId: `inc-${i}`, severity: 'LOW' })));
  assert.equal(t.snapshot().activeAlerts.length, 5);
  agentStatusSchema.parse(t.snapshot());
});

test('NODE_ENV=test writes nothing by default; companion heartbeat is detected', () => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(new AgentStatusTracker({ hostname: 'h', platform: 'macos' }).file, null);
  assert.match(defaultStatusFile({}, '/x'), /\/x\/\.data\/agent-status\.json$/);
  assert.equal(defaultStatusFile({ AIIT_AGENT_STATUS_FILE: '/y/s.json' }), '/y/s.json');
  const dir = tmp(); const file = path.join(dir, 's.json');
  try {
    assert.equal(companionActive(file), false);
    fs.writeFileSync(file + '.companion', '');
    assert.equal(companionActive(file), true);
    assert.equal(companionActive(file, Date.now() + 20_000), false);
    assert.equal(companionActive(null), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
