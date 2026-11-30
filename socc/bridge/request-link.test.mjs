// Early AIIT request association: correct link, no guessing, no cross-incident reuse.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createBridge } from './bridge.mjs';

const evidence = (employeeId) => [{ source: 'guest-enterprise-probe', service: 'mail', employeeId, segment: 'Business unit 1', departmentId: 'dept-1-1', measuredAt: new Date().toISOString(), data: { dns: true, network: true, smtp: true, imap: false, smtpAuth: true, imapAuth: null, received: null } }];
function setup({ tickets, events }) {
  const incident = randomUUID();
  const observation = () => ({ mode: 'live-lab', status: 'available', source: 'guest-probes', endpoints: [], candidates: [{ groupId: incident, members: [{ employeeId: 'employee-001', id: incident }], evidence: evidence('employee-001'), measuredAt: new Date().toISOString(), lifecycle: 'active', expiresAt: new Date(Date.now() + 60000).toISOString(), employeeInitiated: true }], receipts: [] });
  const calls = { find: [], detail: [] };
  const aiit = {
    async find(marker, email) { calls.find.push(email); return tickets(incident).filter(t => t.title.startsWith(marker + ' ')); },
    async detail(id, email) { calls.detail.push(email); const t = tickets(incident).find(x => x.id === id); return { ticket: { ...t, updatedAt: 'later' }, events: events(incident, id) }; },
    async authorizeLive() { throw Object.assign(Error('approval pending'), { status: 409 }); },
  };
  const socc = { liveMeasurements: async () => observation(), observations: async () => ({ incidents: [], paused: false }), executeLiveRepair: async () => {} };
  let report;
  const bridge = createBridge({ socc, aiit, runId: 't', observeLiveLab: true, liveRepairToken: 'x'.repeat(64), report: r => { report = r; } });
  return { incident, bridge, calls, get report() { return report; } };
}
const admitted = (incident) => [
  { eventType: 'TICKET_CREATED', createdAt: '2026-11-30T05:00:00.000Z' },
  { eventType: 'AI_HANDLING_STARTED', createdAt: '2026-11-30T05:00:00.000Z' },
  { eventType: 'SOCC_LIVE_EMP_IMAP_ADMITTED', createdAt: '2026-11-30T05:00:00.000Z', metadata: { incidentId: incident } },
];

test('links the employee\'s own admitted request before approval and publishes no request text', async () => {
  const ctx = setup({ tickets: i => [{ id: 't1', ticketNumber: 'REQ-1', status: 'AI_HANDLING', title: `[SOCC:${i}] I cannot receive emails.`, description: 'private words' }], events: admitted });
  await ctx.bridge.tick(); ctx.bridge.stop();
  const links = ctx.report.liveLab.requests;
  assert.equal(links.length, 1);
  assert.equal(links[0].incidentId, ctx.incident); assert.equal(links[0].ticketNumber, 'REQ-1'); assert.equal(links[0].status, 'AI_HANDLING');
  assert.equal(links[0].stages.admittedAt, '2026-11-30T05:00:00.000Z'); assert.equal(links[0].stages.approvedAt, null);
  assert.ok(ctx.calls.find.every(e => e === 'employee1@example.test'), 'searched only as the affected employee');
  const json = JSON.stringify(ctx.report.liveLab);
  assert.ok(!json.includes('private words') && !json.includes('I cannot receive'), 'no request text published');
});

test('does not link when AIIT did not admit this exact incident', async () => {
  const ctx = setup({ tickets: i => [{ id: 't1', ticketNumber: 'REQ-1', status: 'AI_HANDLING', title: `[SOCC:${i}] x` }], events: () => admitted(randomUUID()) });
  await ctx.bridge.tick(); ctx.bridge.stop();
  assert.deepEqual(ctx.report.liveLab.requests, []);
});

test('two requests for one problem are never guessed between', async () => {
  const ctx = setup({ tickets: i => [{ id: 't1', status: 'AI_HANDLING', title: `[SOCC:${i}] a` }, { id: 't2', status: 'AI_HANDLING', title: `[SOCC:${i}] b` }], events: admitted });
  await ctx.bridge.tick(); await ctx.bridge.tick(); ctx.bridge.stop();
  assert.deepEqual(ctx.report.liveLab.requests, []);
});
