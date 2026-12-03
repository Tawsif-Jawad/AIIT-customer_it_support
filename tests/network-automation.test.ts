import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { startOffice } from '../scripts/synthetic/office.ts';
import { officeLogin } from '../scripts/synthetic/scenarios.ts';
import { postgresBinaries } from './support/disposable-postgres.ts';
import { AutomationRepository } from '../apps/api/src/automation-repository.ts';
import { AutomationWorker } from '../apps/worker/src/automation-worker.ts';
import { validateNetworkEvidence, networkSymptom, hasNetworkDiagnosticScope } from '../packages/shared/src/synthetic-network.ts';

test('synthetic network evidence rejects stale, future, incomplete and out-of-scope results', () => {
  const target = { fixtureId: 'office', segmentId: 'segment', sbuId: 'sbu' };
  const evidence = { ...target, revision: 1, observedAt: 6000, gateway: 'AVAILABLE', dns: 'AVAILABLE' };
  assert.deepEqual(validateNetworkEvidence(evidence, target, 7000), evidence);
  for (const bad of [{ fixtureId: 'other' }, { segmentId: 'other' }, { sbuId: 'other' },
    { observedAt: 1999 }, { observedAt: 7001 }, { revision: -1 }, { dns: undefined }]) {
    assert.equal(validateNetworkEvidence({ ...evidence, ...bad }, target, 7000), null);
  }
  assert.equal(networkSymptom('DNS is unavailable'), 'DNS_FAILURE');
  assert.equal(networkSymptom('Gateway is unreachable'), 'GATEWAY_FAILURE');
  assert.equal(networkSymptom('DNS and gateway'), null);
  assert.equal(hasNetworkDiagnosticScope('ডিএনএস নাম খুঁজে পাচ্ছে না'), true);
  assert.equal(networkSymptom('ডিএনএস নাম খুঁজে পাচ্ছে না'), null);
});

test('PostgreSQL synthetic network workflow, authorization and recovery', {
  timeout: 120000,
  skip: process.env.DB_REQUIRED !== 'true' && !postgresBinaries() ? 'Disposable PostgreSQL unavailable' : false,
}, async t => {
  const office = await startOffice(0, false, false, undefined, true);
  t.after(() => office.close());
  const db = office.client;
  const repo = office.automation!;
  const worker = office.createAutomationWorker()!;
  const employee = office.snapshot.users.find(user => user.email === 'employee1@example.test')!;
  const outsider = office.snapshot.users.find(user => user.roleName === 'EMPLOYEE' && user.sbuId !== employee.sbuId && user.isActive)!;
  const { sbuId } = employee;
  async function session(email: string) {
    const { cookie } = await officeLogin(office, email);
    assert.ok(cookie);
    const auth = await fetch(office.publicUrl + '/api/auth/me', { headers: { cookie } });
    const { csrfToken } = await auth.json();
    return async (path: string, status: number, body?: Record<string, unknown>, key?: string) => {
      const response = await fetch(office.publicUrl + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers: {
          cookie, origin: office.publicUrl, 'x-csrf-token': csrfToken, 'content-type': 'application/json',
          ...(key ? { 'idempotency-key': key } : {}),
        },
        body: body && JSON.stringify(body),
      });
      const json = await response.json();
      assert.equal(response.status, status, path + ' ' + JSON.stringify(json.error ?? {}));
      return json;
    };
  }
  const call = await session(employee.email);
  const otherCall = await session(outsider.email);
  const itCall = await session('it1@example.test');
  const input = (symptom: string, severity = 'LOW') => ({
    serviceCategoryId: 'cat-internet-conn', title: symptom + ' problem', description: 'Synthetic connectivity incident: ' + symptom,
    severity, customFormPayload: { connectionType: 'Wired Ethernet', floorLocation: 'Fictional desk' },
  });
  const submit = async (symptom: string) => {
    const { ticket } = await call('tickets', 201, input(symptom));
    assert.equal(ticket.status, 'AI_HANDLING');
    return db.automationRun.findUniqueOrThrow({ where: { ticketId: ticket.id } });
  };
  const due = (id: string) => db.automationRun.update({ where: { id }, data: { availableAt: new Date(0) } });
  const status = async (id: string) => (await db.ticket.findUniqueOrThrow({ where: { id } })).status;
  const summary = async (id: string) => call('automation-runs/' + id, 200);

  await t.test('ticket, run and admission policy roll back together on failed insert', async () => {
    const before = await db.ticket.count();
    await db.$executeRaw`ALTER TABLE "AutomationPolicyDecision" ADD CONSTRAINT test_deny_admission CHECK (phase <> 'ADMISSION')`;
    try { await call('tickets', 503, input('DNS')); }
    finally { await db.$executeRaw`ALTER TABLE "AutomationPolicyDecision" DROP CONSTRAINT test_deny_admission`; }
    assert.equal(await db.ticket.count(), before);
    assert.equal(await db.automationRun.count(), 0);
  });

  await t.test('an intake category alone cannot queue an unrelated network diagnostic', async () => {
    const { ticket } = await call('tickets', 201, {
      ...input('Network'), title: 'Dock power button detached', description: 'Please send a technician to repair the fixture dock.',
    });
    assert.equal(ticket.status, 'ASSIGNED_TO_IT');
    assert.equal(await db.automationRun.count({ where: { ticketId: ticket.id } }), 0);
  });

  await t.test('healthy initial observation, scoped reads and duplicate requests', async () => {
    const run = await submit('Network');
    for (const key of ['first', 'first', 'different']) {
      assert.equal((await call('tickets/' + run.ticketId + '/automation-runs', 200, {}, key)).id, run.id);
    }
    await call('tickets/' + run.ticketId + '/automation-runs', 400, { target: 'example.test' }, 'invalid-target');
    await otherCall('tickets/' + run.ticketId + '/automation-runs', 404);
    await otherCall('automation-runs/' + run.id, 404);
    await itCall('automation-runs/' + run.id, 200);
    await itCall('tickets/' + run.ticketId + '/automation-runs', 403, {}, 'staff');
    assert.equal((await call('tickets/' + run.ticketId + '/automation-runs', 200)).items.length, 1);
    assert.equal((await call('tickets/' + run.ticketId, 200)).automationRun.state, 'QUEUED');
    assert.equal(await worker.runOnce(), true);
    const result = await summary(run.id);
    assert.equal(result.outcome, 'HEALTHY');
    assert.equal(result.steps[0].evidence.fixtureId, office.network.fixture.id);
    assert.equal(await status(run.ticketId), 'ASSIGNED_TO_IT');
    assert.equal(await worker.runOnce(), false);
    assert.equal(await db.ticketEvent.count({ where: { ticketId: run.ticketId, eventType: 'AUTOMATION_COMPLETED' } }), 1);
  });

  await t.test('DNS and gateway faults are observed and handed to IT', async () => {
    for (const [fault, outcome] of [['dns', 'DNS_FAILURE'], ['gateway', 'GATEWAY_FAILURE']] as const) {
      office.network.fail(fault, sbuId);
      const run = await submit(fault);
      await worker.runOnce();
      await due(run.id);
      await worker.runOnce();
      const result = await summary(run.id);
      assert.equal(result.outcome, outcome);
      assert.deepEqual(result.steps.map((step: { outcome: string }) => step.outcome), [outcome, outcome]);
      assert.equal(await status(run.ticketId), 'ASSIGNED_TO_IT');
      office.network.repair(fault, sbuId);
    }
  });

  await t.test('Bangla DNS intake observes the fault without inferring verified recovery', async () => {
    office.network.fail('dns', sbuId);
    try {
      const { ticket } = await call('tickets', 201, {
        ...input('Network'), title: 'ডিএনএস সমস্যা', description: 'অফিসের ডিএনএস নাম খুঁজে পাচ্ছে না।',
      });
      const run = await db.automationRun.findUniqueOrThrow({ where: { ticketId: ticket.id } });
      assert.equal(run.symptom, null);
      assert.equal(await worker.runOnce(), true);
      office.network.repair('dns', sbuId);
      await due(run.id);
      assert.equal(await worker.runOnce(), true);
      const result = await summary(run.id);
      assert.deepEqual(result.steps.map((step: { outcome: string }) => step.outcome), ['DNS_FAILURE', 'HEALTHY']);
      assert.equal(result.outcome, 'HEALTHY');
      assert.equal(await status(run.ticketId), 'ASSIGNED_TO_IT');
    } finally {
      office.network.repair('dns', sbuId);
    }
  });

  await t.test('matching fixture recovery awaits feedback; confirmation and rejection use ticket API', async () => {
    for (const [feedback, expected] of [['CLOSED', 'CLOSED'], ['REOPENED', 'ASSIGNED_TO_IT']]) {
      office.network.fail('dns', sbuId);
      const run = await submit('DNS');
      await worker.runOnce();
      office.network.repair('dns', sbuId);
      if (feedback === 'CLOSED') {
        assert.equal(await worker.runOnce(), false);
        await delay(1100);
      } else await due(run.id);
      await worker.runOnce();
      const result = await summary(run.id);
      assert.equal(result.outcome, 'RECOVERED');
      assert.ok(result.steps[1].evidence.revision > result.steps[0].evidence.revision);
      assert.equal(await status(run.ticketId), 'RESOLVED_PENDING_CONFIRMATION');
      await call('tickets/' + run.ticketId + '/transition', 200, { status: feedback, notes: 'Synthetic feedback' });
      assert.equal(await status(run.ticketId), expected);
    }
  });

  await t.test('concurrent claim, interrupted observation and stale completion', async () => {
    const run = await submit('Gateway');
    const claims = (await Promise.all([repo.claim(), repo.claim()])).filter(value => value !== null);
    assert.equal(claims.length, 1);
    const first = claims[0];
    assert.equal(await repo.authorize(first), true);
    const evidence = await office.network.fixture.observeConnectivity(first, new AbortController().signal);
    assert.ok(evidence);
    await db.automationRun.update({ where: { id: run.id }, data: { leaseUntil: new Date(0) } });
    assert.equal(await repo.finish(first, { evidence }), false);
    const replacement = office.createAutomationWorker()!;
    assert.equal(await replacement.runOnce(), true);
    assert.equal(await repo.finish(first, { evidence }), false);
    assert.deepEqual((await summary(run.id)).steps.map((step: { state: string }) => step.state), ['ABANDONED', 'OBSERVED']);
    assert.equal(await db.ticketEvent.count({ where: { ticketId: run.ticketId, eventType: 'AUTOMATION_COMPLETED' } }), 1);
  });

  await t.test('shutdown during observation retains claim; finalization rollback retains a retryable attempt', async () => {
    const run = await submit('DNS');
    const stop = new AbortController();
    const interrupted = new AutomationWorker(new AutomationRepository(db, {
      ...office.network.fixture,
      observeConnectivity: async () => {
        stop.abort();
        return null;
      },
    }));
    assert.equal(await interrupted.runOnce(stop.signal), true);
    assert.equal((await summary(run.id)).state, 'RUNNING');
    await db.automationRun.update({ where: { id: run.id }, data: { leaseUntil: new Date(0) } });
    const claim = await repo.claim();
    assert.ok(claim);
    assert.equal(await repo.authorize(claim), true);
    const evidence = await office.network.fixture.observeConnectivity(claim, new AbortController().signal);
    assert.ok(evidence);
    await db.$executeRaw`ALTER TABLE "TicketEvent" ADD CONSTRAINT test_block_finalize CHECK ("eventType" <> 'AUTOMATION_COMPLETED') NOT VALID`;
    try { await assert.rejects(repo.finish(claim, { evidence })); }
    finally { await db.$executeRaw`ALTER TABLE "TicketEvent" DROP CONSTRAINT test_block_finalize`; }
    assert.equal((await summary(run.id)).steps[1].state, 'CLAIMED');
    assert.equal(await status(run.ticketId), 'AI_HANDLING');
    assert.equal(await repo.finish(claim, { evidence }), true);
    assert.equal(await repo.finish(claim, { evidence }), false);
    assert.equal(await db.ticketEvent.count({ where: { ticketId: run.ticketId, eventType: 'AUTOMATION_COMPLETED' } }), 1);
  });

  await t.test('timeout, unavailable fixture, cancellation and severity fail safely', async () => {
    const run = await submit('DNS');
    const stalled = new AutomationWorker(new AutomationRepository(db, {
      ...office.network.fixture,
      observeConnectivity: () => new Promise(() => {}),
    }));
    await stalled.runOnce();
    assert.equal((await summary(run.id)).steps[0].outcome, 'TIMEOUT');
    await due(run.id);
    const unavailable = new AutomationWorker(new AutomationRepository(db, {
      ...office.network.fixture, observeConnectivity: async () => null,
    }));
    await unavailable.runOnce();
    assert.equal((await summary(run.id)).outcome, 'SIMULATOR_UNAVAILABLE');
    assert.equal(await status(run.ticketId), 'ASSIGNED_TO_IT');

    const queued = await submit('Gateway');
    const cancelled = await call('automation-runs/' + queued.id + '/cancel', 200, {});
    assert.equal(cancelled.state, 'CANCELLED');
    assert.equal(await status(queued.ticketId), 'ASSIGNED_TO_IT');
    await call('automation-runs/' + queued.id + '/cancel', 200, {});
    const { ticket } = await call('tickets', 201, input('DNS', 'HIGH'));
    assert.equal(ticket.status, 'ASSIGNED_TO_IT');
    assert.equal(await db.automationRun.count({ where: { ticketId: ticket.id } }), 0);
  });

  await t.test('unknown runbook and revoked identity deny dispatch', async () => {
    const run = await submit('DNS');
    await db.automationRun.update({ where: { id: run.id }, data: { runbookVersion: 'invalid' } });
    await worker.runOnce();
    assert.equal((await summary(run.id)).state, 'BLOCKED');
    const revoked = await submit('DNS');
    await office.setDirectoryActive(employee.email, false);
    await worker.runOnce();
    assert.equal((await db.automationRun.findUniqueOrThrow({ where: { id: revoked.id } })).state, 'BLOCKED');
    await call('automation-runs/' + revoked.id, 401);
  });
});
