import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startOffice } from '../scripts/synthetic/office.ts';
import { officeLogin } from '../scripts/synthetic/scenarios.ts';
import { postgresBinaries } from './support/disposable-postgres.ts';
import { unlockDigest } from '../apps/api/src/synthetic-unlock-execution.ts';
import { AutomationRepository } from '../apps/api/src/automation-repository.ts';
import { AutomationWorker } from '../apps/worker/src/automation-worker.ts';
import { unlockRunbook } from '../packages/shared/src/synthetic-unlock.ts';
import { selectRunbook } from '../packages/shared/src/automation-runbooks.ts';

test('unlock binding uses canonical recursive serialization and exact registered tools', () => {
  assert.equal(unlockDigest({ a: { c: 2, b: 1 } }), unlockDigest({ a: { b: 1, c: 2 } }));
  assert.notEqual(unlockDigest({ a: { c: 2 } }), unlockDigest({ a: { c: 1 } }));
  assert.throws(() => unlockDigest({ a: { c: Infinity } }));
  assert.equal(selectRunbook(unlockRunbook.category, 'arbitrary-command'), undefined);
});

test('synthetic unlock requires scoped approval, a single claim and verified fixture readback', {
  timeout: 120000,
  skip: process.env.DB_REQUIRED !== 'true' && !postgresBinaries() ? 'Disposable PostgreSQL unavailable' : false,
}, async t => {
  const office = await startOffice(0, false, false, undefined, true, true);
  t.after(() => office.close());
  const { client: db } = office;
  const repo = office.automation!;
  const directory = office.unlockDirectory!;
  const worker = office.createAutomationWorker()!;
  const fixture = directory.fixture;
  const identity = (email: string) => office.snapshot.users.find(user => user.email === email + '@example.test')!;
  async function session(handle: string) {
    const { cookie } = await officeLogin(office, handle + '@example.test');
    assert.ok(cookie);
    const auth = await fetch(office.publicUrl + '/api/auth/me', { headers: { cookie } });
    const { csrfToken } = await auth.json();
    return async (path: string, status: number, body?: Record<string, unknown>) => {
      const response = await fetch(office.publicUrl + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers: { cookie, origin: office.publicUrl, 'x-csrf-token': csrfToken, 'content-type': 'application/json', 'idempotency-key': 'unlock-test-' + crypto.randomUUID() },
        body: body && JSON.stringify(body),
      });
      const json = await response.json();
      assert.equal(response.status, status, path + ' ' + JSON.stringify(json.error ?? {}));
      return json;
    };
  }
  const it = await session('it1');
  const foreignIt = await session('it2');
  const employee = await session('employee1');
  const input = { title: 'Unlock my locked account', description: 'Fictional self-unlock request.', serviceCategoryId: 'cat-synthetic-self-unlock' };
  const stored = (id: string) => db.automationRun.findUniqueOrThrow({ where: { id } });
  async function submit(call = employee) {
    const { ticket } = await call('tickets', 201, input);
    assert.equal(ticket.status, 'ASSIGNED_TO_IT');
    return db.automationExecutionAuthorization.findFirstOrThrow({ where: { run: { ticketId: ticket.id } }, include: { approval: true, run: true } });
  }
  type Request = Awaited<ReturnType<typeof submit>>;
  const decisionBody = (request: Request, decision = 'APPROVED') => ({
    decision, decisionNotes: 'Verified fictional scope', bindingDigest: request.digest, expectedVersion: 0,
  });
  async function approve(request: Request, reviewer = it) {
    await reviewer('approvals/' + request.approvalId + '/decide', 200, decisionBody(request));
    assert.equal((await stored(request.runId)).state, 'QUEUED');
  }

  await t.test('pending approval, scope, binding mutations and transactional decision', async () => {
    await employee('tickets', 400, { ...input, target: 'corporate.internal' });
    await employee('tickets', 400, { ...input, customFormPayload: { targetId: 'FIC-999' } });
    const request = await submit();
    assert.equal(request.run.state, 'AWAITING_APPROVAL');
    assert.equal(await worker.runOnce(), false);
    assert.equal(fixture.inspect(identity('employee1').id)?.locked, true);
    await employee('approvals/' + request.approvalId + '/decide', 403, decisionBody(request));
    await foreignIt('approvals/' + request.approvalId + '/decide', 404, decisionBody(request));
    await foreignIt('automation-runs/' + request.runId, 404);
    assert.equal((await foreignIt('approvals', 200)).items.some((item: { id: string }) => item.id === request.approvalId), false);
    const review = (await it('approvals', 200)).items.find((item: { id: string }) => item.id === request.approvalId);
    assert.equal(review.execution.state, 'AWAITING_APPROVAL');
    await it('approvals/' + request.approvalId + '/decide', 400, { ...decisionBody(request), actionParams: { targetId: 'corporate.internal' } });
    const params = request.approval.actionParams as Record<string, unknown>;
    for (const key of Object.keys(params)) {
      const changed = { ...params, [key]: key === 'parameters' ? { expectedRevision: 99, expectedLocked: true } : 'changed' };
      await it('approvals/' + request.approvalId + '/decide', 403, { ...decisionBody(request), bindingDigest: unlockDigest(changed) });
    }
    await db.$executeRaw`ALTER TABLE "Approval" ADD CONSTRAINT unlock_test_review CHECK (status <> 'APPROVED') NOT VALID`;
    try { await it('approvals/' + request.approvalId + '/decide', 503, decisionBody(request)); }
    finally { await db.$executeRaw`ALTER TABLE "Approval" DROP CONSTRAINT unlock_test_review`; }
    assert.equal((await stored(request.runId)).state, 'AWAITING_APPROVAL');
    await approve(request);
    await it('approvals/' + request.approvalId + '/decide', 409, decisionBody(request));
    await employee('tickets/' + request.run.ticketId + '/automation-runs', 400, { target: 'corporate.internal' });
    assert.equal(fixture.inspect(identity('employee1').id)?.locked, true);
    const claims = (await Promise.all([repo.claim(), repo.claim()])).filter(Boolean);
    assert.equal(claims.length, 1);
    const claim = claims[0]!;
    assert.equal(await repo.authorize(claim), true);
    assert.equal(await repo.authorize(claim), false);
    await repo.execute(claim, new AbortController().signal);
    assert.equal(await repo.finish(claim, { failure: 'UNKNOWN' }), true);
    assert.equal(await repo.finish(claim, { failure: 'UNKNOWN' }), false);
    const result = await employee('automation-runs/' + request.runId, 200);
    assert.equal(result.state, 'SUCCEEDED');
    assert.equal(result.executionAuthorization.receipt.verified, true);
    assert.equal(result.executionAuthorization.receipt.observed.locked, false);
    assert.equal(fixture.inspect(identity('employee1').id)?.revision, 1);
    assert.equal(await db.ticketEvent.count({ where: { ticketId: request.run.ticketId, eventType: 'SYNTHETIC_UNLOCK_DISPOSITION' } }), 1);
  });

  await t.test('already unlocked, nonexistent and disabled identities, rejection, cancellation and expiry', async () => {
    assert.equal(fixture.inspect('corporate.internal'), null);
    assert.equal(fixture.inspect(identity('employee120').id)?.active, false);
    assert.equal((await officeLogin(office, 'employee120@example.test')).status, 403);
    const { ticket } = await employee('tickets', 201, input);
    assert.equal(await db.automationRun.findUnique({ where: { ticketId: ticket.id } }), null);
    const call = await session('employee7');
    const rejected = await submit(call);
    await it('approvals/' + rejected.approvalId + '/decide', 200, decisionBody(rejected, 'REJECTED'));
    assert.equal((await stored(rejected.runId)).outcome, 'APPROVAL_REJECTED');
    const cancelled = await submit(call);
    await call('automation-runs/' + cancelled.runId + '/cancel', 200, {});
    await it('approvals/' + cancelled.approvalId + '/decide', 403, decisionBody(cancelled));
    const expired = await submit(call);
    const past = new Date(Date.now() - 1000);
    await db.automationRun.update({ where: { id: expired.runId }, data: { createdAt: new Date(+past - 60000), deadline: past } });
    await db.approval.update({ where: { id: expired.approvalId }, data: { expiresAt: past } });
    await it('approvals/' + expired.approvalId + '/decide', 410, decisionBody(expired));
    await worker.runOnce();
    assert.equal((await stored(expired.runId)).outcome, 'APPROVAL_EXPIRED');
    assert.equal(fixture.inspect(identity('employee7').id)?.locked, true);
  });

  await t.test('substituted stored binding and revoked reviewer deny actual dispatch', async () => {
    const call = await session('employee13');
    const changed = await submit(call);
    await approve(changed);
    const substituted = { ...(changed.approval.actionParams as Record<string, unknown>), targetId: identity('employee1').id };
    await assert.rejects(db.approval.update({ where: { id: changed.approvalId }, data: { actionParams: { targetId: identity('employee1').id } } }), /APPROVAL_ALREADY_DECIDED/);
    await db.automationExecutionAuthorization.update({ where: { runId: changed.runId }, data: { digest: unlockDigest(substituted) } });
    await worker.runOnce();
    assert.equal((await stored(changed.runId)).outcome, 'AUTHORIZATION_DENIED');
    const unknown = await submit(call);
    await approve(unknown);
    await db.automationRun.update({ where: { id: unknown.runId }, data: { runbookVersion: 'unknown' } });
    await worker.runOnce();
    assert.equal((await stored(unknown.runId)).state, 'BLOCKED');
    const revoked = await submit(call);
    await approve(revoked);
    const claim = await repo.claim();
    assert.ok(claim && await repo.authorize(claim));
    directory.revokeReviewer(identity('it1').id);
    await repo.execute(claim, new AbortController().signal);
    await repo.finish(claim, { failure: 'UNKNOWN' });
    assert.equal((await stored(revoked.runId)).state, 'NEEDS_RECONCILIATION');
    await worker.runOnce();
    assert.equal((await stored(revoked.runId)).outcome, 'NO_WRITE_VERIFIED');
    assert.equal(fixture.inspect(identity('employee13').id)?.locked, true);
  });

  await t.test('preclaim restart and post-write persistence failure reconcile without reapplying', async () => {
    const call = await session('employee3');
    const reviewer = await session('it3');
    const request = await submit(call);
    await approve(request, reviewer);
    const abandoned = await repo.claim();
    assert.ok(abandoned);
    assert.equal(abandoned.id, request.runId);
    await db.automationRun.update({ where: { id: request.runId }, data: { leaseUntil: new Date(0) } });
    const claim = await repo.claim();
    assert.ok(claim && await repo.authorize(claim));
    assert.equal(await repo.authorize(abandoned), false);
    directory.loseNextResponse();
    await assert.rejects(repo.execute(claim, new AbortController().signal), /SYNTHETIC_RESPONSE_LOST/);
    assert.equal(fixture.inspect(identity('employee3').id)?.revision, 1);
    await db.$executeRaw`ALTER TABLE "TicketEvent" ADD CONSTRAINT unlock_test_receipt CHECK ("eventType" <> 'SYNTHETIC_UNLOCK_DISPOSITION') NOT VALID`;
    try { await assert.rejects(repo.finish(claim, { failure: 'UNKNOWN' })); }
    finally { await db.$executeRaw`ALTER TABLE "TicketEvent" DROP CONSTRAINT unlock_test_receipt`; }
    assert.equal((await db.automationExecutionAuthorization.findUniqueOrThrow({ where: { runId: request.runId } })).receipt, null);
    await db.automationRun.update({ where: { id: request.runId }, data: { leaseUntil: new Date(0) } });
    const restarted = office.createAutomationWorker()!;
    await restarted.runOnce();
    assert.equal((await stored(request.runId)).state, 'NEEDS_RECONCILIATION');
    await restarted.runOnce();
    assert.equal((await stored(request.runId)).state, 'SUCCEEDED');
    assert.equal(fixture.inspect(identity('employee3').id)?.revision, 1);
    assert.equal(await repo.finish(claim, { failure: 'UNKNOWN' }), false);
    assert.equal(await db.ticketEvent.count({ where: { ticketId: request.run.ticketId, eventType: 'SYNTHETIC_UNLOCK_DISPOSITION' } }), 1);
  });

  await t.test('unavailable directory and timeout after entitlement leave bounded manual follow-up', async () => {
    const call = await session('employee9');
    const reviewer = await session('it3');
    const request = await submit(call);
    await approve(request, reviewer);
    const claim = await repo.claim();
    assert.ok(claim && await repo.authorize(claim));
    directory.setUnavailable(true);
    try {
      await repo.execute(claim, new AbortController().signal);
      await repo.finish(claim, { failure: 'UNKNOWN' });
      for (let retry = 0; retry < 3; retry++) {
        await db.automationRun.update({ where: { id: request.runId }, data: { availableAt: new Date(0) } });
        await worker.runOnce();
      }
      assert.equal((await stored(request.runId)).outcome, 'MANUAL_REVIEW_REQUIRED');
    } finally { directory.setUnavailable(false); }
    assert.equal(fixture.inspect(identity('employee9').id)?.locked, true);
    class TimeoutRepository extends AutomationRepository {
      override execute(): ReturnType<AutomationRepository['execute']> { return new Promise(() => {}); }
    }
    const timeout = await submit(call);
    await approve(timeout, reviewer);
    const stalled = new AutomationWorker(new TimeoutRepository(db, office.network.fixture, fixture));
    assert.equal(await stalled.runOnce(), true);
    assert.equal((await stored(timeout.runId)).state, 'NEEDS_RECONCILIATION');
    await worker.runOnce();
    assert.equal((await stored(timeout.runId)).outcome, 'NO_WRITE_VERIFIED');
    assert.equal(fixture.inspect(identity('employee9').id)?.locked, true);
  });
});
