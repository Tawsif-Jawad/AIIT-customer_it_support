import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import type { DatabaseState } from '../../apps/api/src/store.ts';
import { connectPostgres } from '../../apps/api/src/postgres-runtime.ts';
import { disposablePostgres } from './disposable-postgres.ts';
import { officeDataset } from '../../scripts/synthetic/dataset.ts';
import { oidcLogin, startOidcApplication } from './oidc-application.ts';

const [before, after] = process.argv.slice(2);
assert.ok(before && after, 'Supply the baseline and candidate SOCC checkout paths.');
assert.equal(process.env.API_RATE_LIMIT, undefined, 'Use the standard API request budget.');
assert.equal(process.env.API_RATE_WINDOW_SECONDS, undefined, 'Use the standard API budget window.');

const incidents = Array.from({ length: 28 }, () => randomUUID());
const employeeId = 'employee-001';
const candidates = incidents.map(id => ({
  groupId: id, members: [{ employeeId, id }], employeeInitiated: true, lifecycle: 'active',
  evidence: [{
    source: 'guest-enterprise-probe', service: 'mail', employeeId, segment: 'Business unit 1',
    departmentId: 'dept-1-1', measuredAt: new Date().toISOString(),
    data: { dns: true, network: true, smtp: true, imap: false, smtpAuth: true, imapAuth: null, received: null },
  }],
}));

const recoveryToken = randomBytes(32).toString('hex');
process.env.AIIT_SOCC_RECOVERY_TOKEN = recoveryToken;
process.env.AIIT_SOCC_RECOVERY_PORT = '65534';

async function run(root: string, probeAbuse = false) {
  const { createBridge } = await import(pathToFileURL(resolve(root, 'bridge/bridge.mjs')).href);
  const cluster = await disposablePostgres();
  const client = await connectPostgres({ NODE_ENV: 'test', STORAGE_MODE: 'postgres', DATABASE_URL: cluster.url })
    .catch(error => { cluster.close(); throw error; });
  const fixture = await startOidcApplication(client, issuer => {
    const snapshot: DatabaseState = officeDataset(issuer).snapshot;
    const source = snapshot.tickets[0];
    for (const [index, id] of incidents.entries()) {
      const ticket = { ...source, id: 'workstation-budget-' + index, status: 'ASSIGNED_TO_IT' as const,
        title: `[SOCC:${id}] Synthetic inbox issue`, ticketNumber: 'FIC-2026-' + (1241 + index) };
      snapshot.tickets.push(ticket);
      snapshot.ticketEvents.push({
        id: ticket.id + '-admitted', ticketId: ticket.id, actorId: ticket.requesterId,
        eventType: 'SOCC_LIVE_EMP_IMAP_ADMITTED', fromStatus: null, toStatus: ticket.status,
        metadata: { synthetic: true, incidentId: id, id }, createdAt: ticket.createdAt,
      });
    }
    snapshot.ticketNumberHighWatermark = 1240 + incidents.length;
    return snapshot;
  }, true).catch(async error => { await client.$disconnect(); cluster.close(); throw error; });
  const originalNow = Date.now;
  try {
    const auth = await oidcLogin(fixture);
    assert.ok(auth.cookie);
    const counts = { bridge: {} as Record<number, number>, foreground: {} as Record<number, number> };
    const timings = { bridge: [] as number[], foreground: [] as number[] };
    async function get(path: string, scope: keyof typeof counts) {
      const started = performance.now();
      const response = await fetch(fixture.publicUrl + '/api/' + path, { headers: { cookie: auth.cookie, ...(scope === 'bridge' ? { 'x-aiit-socc-token': recoveryToken } : {}) } });
      counts[scope][response.status] = (counts[scope][response.status] ?? 0) + 1;
      timings[scope].push(performance.now() - started);
      const data = await response.json();
      if (!response.ok) throw Object.assign(Error('AIIT request denied'), { status: response.status });
      return data;
    }
    let linked: Array<{ ticketId: string }> = [];
    const bridge = createBridge({
      runId: 'isolated-budget-replay', observeLiveLab: true, liveRepairToken: 'fixture-only',
      socc: {
        liveMeasurements: async () => ({ candidates, receipts: [] }),
        observations: async () => ({ paused: false, incidents: [] }),
      },
      aiit: {
        find: async (marker: string) => {
          const result = await get('tickets?search=' + encodeURIComponent(marker), 'bridge');
          return result.items.filter((item: { title: string }) => item.title.startsWith(marker + ' '));
        },
        detail: (id: string) => get('tickets/' + encodeURIComponent(id), 'bridge'),
      },
      report: (record: { liveLab: { requests: typeof linked } }) => { linked = record.liveLab.requests; },
    });
    const start = originalNow();
    for (let index = 0; index < 15; index++) {
      Date.now = () => start + index * 4000;
      await bridge.tick();
      await Promise.allSettled(['auth/me', 'tickets', 'notifications', 'analytics/summary']
        .map(path => get(path, 'foreground')));
    }
    const p95 = (values: number[]) => values.sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1];
    assert.equal(new Set(linked.map(item => item.ticketId)).size, linked.length);
    let abuseRejected = false;
    if (probeAbuse) {
      for (let index = 0; index < 251 && !abuseRejected; index++) {
        const response = await fetch(fixture.publicUrl + '/api/auth/me', { headers: { cookie: auth.cookie } });
        await response.arrayBuffer();
        abuseRejected = response.status === 429 && Number(response.headers.get('retry-after')) > 0;
      }
    }
    return { counts, abuseRejected, p95Ms: { bridge: p95(timings.bridge), foreground: p95(timings.foreground) }, linked: linked.length };
  } finally {
    Date.now = originalNow;
    await fixture.close();
    await client.$disconnect();
    cluster.close();
  }
}

const baseline = await run(before);
const candidate = await run(after, true);
console.log(JSON.stringify({ design: { incidents: incidents.length, ticks: 15, tickSeconds: 4, foregroundReadsPerTick: 4,
  budgetPerAddressPerMinute: 250, storage: 'PostgreSQL', timing: 'simulated minute on real localhost HTTP' }, baseline, candidate }, null, 2));
assert.ok((baseline.counts.foreground[429] ?? 0) > 0, 'baseline must demonstrate foreground contention');
assert.equal(candidate.counts.bridge[429] ?? 0, 0);
assert.equal(candidate.counts.foreground[429] ?? 0, 0);
assert.equal(candidate.linked, incidents.length);
assert.equal(candidate.abuseRejected, true);
