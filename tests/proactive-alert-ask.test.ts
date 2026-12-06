/**
 * Proactive device-health alerts in Ask AIIT: shipped approved guides, the requester's own live metrics,
 * a grounded deterministic answer (no abstain), and the --ask live-check mode (mocked fetch only).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../apps/api/src/app.ts';
import { EnterpriseDataStore } from '../apps/api/src/store.ts';
import { approvedKnowledge } from '../apps/api/src/ai-advisory.ts';
import { PROACTIVE_HEALTH_GUIDES, ownDeviceAlertEvidence, referencesDeviceAlert, withProactiveGuides } from '../apps/api/src/proactive-guides.ts';
import { retrieveKnowledge } from '../apps/api/src/knowledge-rag.ts';
import { deterministicConversation } from '../packages/connectors/src/deterministic-advisor.ts';
import { DeterministicMockAIOrchestrator } from '../packages/connectors/src/index.ts';
import { isDeviceStatusIntent } from '../apps/api/src/device-status-intent.ts';
import { DEFAULT_ASK, verifyLiveRuntime } from '../scripts/ai/verify-live-runtime.ts';
import type { ManagedDevice } from '../packages/shared/src/index.ts';

const alert = 'AIIT noticed on my device: Sustained memory or swap pressure. What can I safely check?';

test('five approved organisation-wide guides cover the proactive alerts and never advise deleting unknown files', () => {
  assert.equal(PROACTIVE_HEALTH_GUIDES.length, 5);
  for (const guide of PROACTIVE_HEALTH_GUIDES) {
    assert.equal(guide.isApproved, true);
    assert.equal(guide.tags.some(tag => tag.startsWith('sbu:')), false, 'organisation-wide');
    assert.match(guide.content, /## Do not/);
  }
  assert.match(PROACTIVE_HEALTH_GUIDES.find(g => g.id === 'kb-proactive-disk')!.content, /Never delete files or folders you do not recognise/);
  const merged = approvedKnowledge(withProactiveGuides([{ ...PROACTIVE_HEALTH_GUIDES[0], title: 'Store copy wins' }]));
  assert.equal(merged.filter(item => item.id === 'kb-proactive-memory').length, 1);
  assert.equal(merged.find(item => item.id === 'kb-proactive-memory')!.title, 'Store copy wins');
  assert.equal(withProactiveGuides([]).length, 5);
});

test('alert messages are recognised and are not mistaken for a device-status question', () => {
  assert.equal(referencesDeviceAlert(alert), true);
  assert.equal(referencesDeviceAlert('My laptop memory is full'), true);
  assert.equal(referencesDeviceAlert('How do I reset my password'), false);
  assert.equal(isDeviceStatusIntent(alert), false);
});

test('own-device evidence: owner and business unit only, fresh only, numbers only', () => {
  const now = Date.parse('2026-12-06T10:00:00Z');
  const device = (id: string, over: Partial<ManagedDevice> = {}, ageMs = 60_000) => ({
    id, hostname: 'secret-host-' + id, displayName: id, sbuId: 'sbu-tech', assignedUserId: 'u1', status: 'ONLINE',
    capabilities: { endpointHealth: { assignedEmployeeId: over.assignedUserId ?? 'u1', lastReceivedAtMs: now - ageMs,
      latestSignals: { memory: { totalBytes: 16e9, availableBytes: 0.8e9, usedPercent: 95.4, swapTotalBytes: 4e9, swapUsedBytes: 3.2e9, swapUsedPercent: 80 },
        cpu: { utilizationPercent: 41.2, loadAvg1m: 3, coreCount: 8, runawayProcess: null } },
      incidents: [{ status: 'OPEN', title: 'Sustained memory or swap pressure' }] } },
    ...over,
  }) as unknown as ManagedDevice;
  const devices = [device('mine'), device('other-unit', { sbuId: 'sbu-fin' }), device('other-user', { assignedUserId: 'u2' }),
    device('stale', {}, 3_600_000), device('revoked', { status: 'REVOKED' })];
  const evidence = ownDeviceAlertEvidence(devices, { id: 'u1', sbuId: 'sbu-tech' }, now);
  assert.equal(evidence.length, 1);
  assert.equal(evidence[0].facts.memoryUsedPercent, 95);
  assert.equal(evidence[0].facts.swapUsedPercent, 80);
  assert.equal(evidence[0].facts.openAlerts, 'Sustained memory or swap pressure');
  assert.doesNotMatch(JSON.stringify(evidence), /secret-host/);
});

test('deterministic fallback answers a proactive alert with the guide and live numbers instead of abstaining', async () => {
  const evidence = (await retrieveKnowledge({ sbuId: 'sbu-tech', sbuCode: 'SBU-TECH' }, alert, approvedKnowledge(withProactiveGuides([])))).evidence;
  assert.equal(evidence[0]?.articleId, 'kb-proactive-memory');
  const fallback = new DeterministicMockAIOrchestrator();
  const outcome = deterministicConversation(fallback.evaluateTicket.bind(fallback), 'p', 'm', {
    requestId: 'r', sbuCode: 'SBU-TECH', message: alert, history: [], evidence,
    diagnostics: [{ source: 'enrolled-device-telemetry', observedAt: '2026-12-06T10:00:00Z', facts: { memoryUsedPercent: 95, swapUsedPercent: 80, cpuUtilizationPercent: 41 } }],
  }, 'PROVIDER_ERROR');
  assert.equal(outcome.abstained, false);
  assert.equal(outcome.disposition, 'SELF_HELP');
  assert.equal(outcome.citations[0].articleId, 'kb-proactive-memory');
  assert.match(outcome.answer, /memory 95% used, swap 80% used, CPU 41%/);
  assert.equal(outcome.repairAuthorized, false);
});

test('HTTP: Ask AIIT on a proactive alert cites the approved guide even with no enrolled device', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-alert-'));
  const app = createServer(() => new EnterpriseDataStore(path.join(dir, 'db.json')));
  try {
    const token = (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email: 'employee@example.test' } })).data.token as string;
    const reply = await app.inject({ method: 'POST', url: '/api/ai/ask', token, body: { message: alert } });
    assert.equal(reply.status, 200);
    assert.equal(reply.data.abstained, false);
    assert.equal(reply.data.citations[0]?.articleId, 'kb-proactive-memory');
    assert.match(reply.data.citations[0]?.title, /memory or swap pressure/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('--ask live-check mode sends the alert with guide evidence, one request, reports fallback (mocked fetch)', async () => {
  const env = { GEMINI_API_KEY: 'test-key-not-real-0000', AIIT_GEMINI_MODEL: 'gemini-3.5-flash-lite', AIIT_GEMINI_MODEL_VERSION: 'gemini-3.5-flash-lite-001' };
  let sent = '';
  const fetcher = (async (_url: string, init?: RequestInit) => {
    sent = String(init?.body ?? '');
    return new Response(JSON.stringify({ modelVersion: 'gemini-3.5-flash-lite-001', usageMetadata: { promptTokenCount: 700, candidatesTokenCount: 90 },
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({
        category: null, severity: 'LOW', disposition: 'SELF_HELP', language: 'en',
        answer: 'Save your work, then close apps you are not using and check Activity Monitor.',
        confirmedFacts: ['Memory pressure alert'], hypotheses: [{ statement: 'Too many apps open', likelihood: 'MEDIUM' }],
        clarifyingQuestion: null, readOnlyChecks: [], citedEvidence: ['K1'], confidence: 0.8 }) }] } }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const report = await verifyLiveRuntime(env, { fetch: fetcher }, DEFAULT_ASK);
  assert.equal(report.mode, 'ask');
  assert.equal(report.fetchCalls, 1);
  assert.match(sent, /Device alert: sustained memory or swap pressure/);
  assert.equal(report.fallback, false, JSON.stringify(report));
  assert.equal(report.result, 'PASS');
  assert.equal(report.citations, 1);
});
