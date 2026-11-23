import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { startOffice } from '../scripts/synthetic/office.ts';
import { officeLogin } from '../scripts/synthetic/scenarios.ts';
import { disposablePostgres, postgresBinaries } from './support/disposable-postgres.ts';

test('retained and lost synthetic fixture epochs reconcile without replay', {
  timeout: 120000,
  skip: process.env.DB_REQUIRED !== 'true' && !postgresBinaries() ? 'Disposable PostgreSQL unavailable' : false,
}, async t => {
  const cluster = await disposablePostgres();
  let office: Awaited<ReturnType<typeof startOffice>> | undefined;
  t.after(async () => { try { await office?.close(); } finally { cluster.close(); } });
  const open = (resume = false) => startOffice(0, false, false, undefined, true, true, { cluster, resume });
  const restart = async (loseFile = false) => {
    const path = office!.unlockDirectory!.path;
    await office!.close();
    cluster.stop();
    if (loseFile) rmSync(path);
    cluster.start();
    office = await open(true);
  };
  office = await open();

  async function session(handle: string) {
    const base = office!.publicUrl;
    const { cookie } = await officeLogin(office!, handle + '@example.test');
    assert.ok(cookie);
    const auth = await fetch(base + '/api/auth/me', { headers: { cookie } });
    const { csrfToken } = await auth.json();
    return async (path: string, expected: number | number[], body?: Record<string, unknown>) => {
      const response = await fetch(base + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers: { cookie, origin: base, 'x-csrf-token': csrfToken, 'content-type': 'application/json' },
        body: body && JSON.stringify(body),
      });
      const data = await response.json();
      assert.ok([expected].flat().includes(response.status), path + ' ' + response.status + ' ' + JSON.stringify(data.error ?? {}));
      return { status: response.status, data };
    };
  }

  let approverForOffice: { url: string; call: Awaited<ReturnType<typeof session>> } | undefined;
  async function approved(handle: string) {
    const employee = await session(handle);
    const { data: { ticket } } = await employee('tickets', 201, {
      title: 'Unlock my fictional account', description: 'The isolated fixture account is locked.',
      serviceCategoryId: 'cat-synthetic-self-unlock',
    });
    const binding = await office!.client.automationExecutionAuthorization.findFirstOrThrow({ where: { run: { ticketId: ticket.id } } });
    if (approverForOffice?.url !== office!.publicUrl) approverForOffice = { url: office!.publicUrl, call: await session('it1') };
    await approverForOffice.call('approvals/' + binding.approvalId + '/decide', 200, {
      decision: 'APPROVED', decisionNotes: 'Approved fictional self-unlock in this SBU.', expectedVersion: 0, bindingDigest: binding.digest,
    });
    return binding;
  }
  const run = (id: string) => office!.client.automationRun.findUniqueOrThrow({ where: { id } });
  const entitlement = (id: string) => office!.client.automationExecutionAuthorization.findUniqueOrThrow({ where: { runId: id } });

  await t.test('clean office and PostgreSQL restart retain receipt and adapter state', async () => {
    const entry = await approved('employee1');
    await office!.createAutomationWorker()!.runOnce();
    const before = await entitlement(entry.runId);
    assert.ok(before.receipt);
    const epoch = office!.network.fixture.id;
    const subprocess = execFileSync(process.execPath, ['--input-type=module', '-e', `
      import { readUnlockEpoch, createSyntheticUnlockFixture } from './scripts/synthetic/directory-unlock.ts';
      const [path, key] = process.argv.slice(1);
      const directory = createSyntheticUnlockFixture(readUnlockEpoch(path), [], path);
      process.stdout.write(JSON.stringify(directory.fixture.operation(key)));
    `, office!.unlockDirectory!.path, entry.executionKey], { encoding: 'utf8' });
    assert.equal(JSON.parse(subprocess).afterRevision, 1);
    await restart();
    assert.equal(office!.network.fixture.id, epoch);
    assert.equal(office!.unlockDirectory!.fixture.inspect('FIC-001')?.locked, false);
    assert.equal(office!.unlockDirectory!.fixture.operation(entry.executionKey)?.afterRevision, 1);
    assert.deepEqual((await entitlement(entry.runId)).receipt, before.receipt);
  });

  await t.test('lost write response across full restart yields one verified receipt', async () => {
    const entry = await approved('employee7');
    const repo = office!.automation!;
    const claim = await repo.claim();
    assert.ok(claim && await repo.authorize(claim));
    office!.unlockDirectory!.loseNextResponse();
    await assert.rejects(repo.execute(claim, new AbortController().signal), /RESPONSE_LOST/);
    await office!.client.automationRun.update({ where: { id: entry.runId }, data: { leaseUntil: new Date(0) } });
    await restart();
    const worker = office!.createAutomationWorker()!;
    await worker.runOnce();
    assert.equal((await run(entry.runId)).state, 'NEEDS_RECONCILIATION');
    await worker.runOnce();
    assert.equal((await run(entry.runId)).state, 'SUCCEEDED');
    assert.equal(office!.unlockDirectory!.fixture.inspect('FIC-007')?.revision, 1);
    assert.equal(await office!.automation!.finish(claim, { failure: 'UNKNOWN' }), false);
  });

  await t.test('same-epoch temporary outage retries only evidence and proves no write', async () => {
    const entry = await approved('employee13');
    const repo = office!.automation!;
    const claim = await repo.claim();
    assert.ok(claim && await repo.authorize(claim));
    office!.unlockDirectory!.setUnavailable(true);
    await repo.finish(claim, { failure: 'UNKNOWN' });
    const worker = office!.createAutomationWorker()!;
    await worker.runOnce();
    assert.equal((await entitlement(entry.runId)).reconciliationAttempts, 1);
    assert.equal((await run(entry.runId)).finishedAt, null);
    office!.unlockDirectory!.setUnavailable(false);
    await office!.client.automationRun.update({ where: { id: entry.runId }, data: { availableAt: new Date(0) } });
    await worker.runOnce();
    assert.equal((await run(entry.runId)).outcome, 'NO_WRITE_VERIFIED');
    assert.equal(office!.unlockDirectory!.fixture.inspect('FIC-013')?.revision, 0);
  });

  await t.test('lost fixture epoch remains unknown; fresh independent IT records one disposition', async () => {
    const entry = await approved('employee19');
    const repo = office!.automation!;
    const claim = await repo.claim();
    assert.ok(claim && await repo.authorize(claim));
    await repo.execute(claim, new AbortController().signal);
    await office!.client.automationRun.update({ where: { id: entry.runId }, data: { leaseUntil: new Date(0) } });
    const epoch = office!.network.fixture.id;
    await restart(true);
    assert.notEqual(office!.network.fixture.id, epoch);
    // An unrelated write on the replacement authority is deliberately not proof for the old claim.
    await office!.unlockDirectory!.fixture.apply({
      key: 'unrelated-replacement-operation', accountId: 'FIC-019', sbuId: 'office-sbu-0',
      revision: 0, expiresAt: Date.now() + 10000,
    });
    const stale = await session('it7');
    const worker = office!.createAutomationWorker()!;
    await worker.runOnce();
    await worker.runOnce();
    const receipt = (await entitlement(entry.runId)).receipt;
    assert.equal((await run(entry.runId)).outcome, 'MANUAL_REVIEW_REQUIRED');
    assert.equal((receipt as { classification: string }).classification, 'UNKNOWN_OUTCOME');
    assert.equal(office!.unlockDirectory!.fixture.operation(entry.executionKey), null);
    assert.equal(office!.unlockDirectory!.fixture.inspect('FIC-019')?.revision, 1);
    assert.equal(await office!.automation!.authorize(claim), false);
    const path = 'automation-runs/' + entry.runId + '/reconciliation';
    const body = { decision: 'CLOSE_UNRESOLVED', reason: 'Original fictional fixture evidence was lost.', expectedVersion: 0 };
    await stale(path, 401, body);
    const employee = await session('employee19');
    await employee(path, 403, body);
    const foreign = await session('it2');
    await foreign(path, 404, body);
    const approver = await session('it1');
    await approver(path, 403, body);
    const reviewer = await session('it7');
    const details = (await reviewer(path, 200)).data;
    assert.equal(details.availability, 'FIXTURE_EPOCH_MISMATCH');
    assert.equal(details.readback, null);
    await reviewer(path, 409, { ...body, expectedVersion: 1 });
    await reviewer(path, 409, { ...body, decision: 'ACKNOWLEDGE_VERIFIED' });
    const responses = await Promise.all([reviewer(path, [201, 409], body), reviewer(path, [201, 409], { ...body, decision: 'REFER_INVESTIGATION' })]);
    assert.deepEqual(responses.map(result => result.status).sort(), [201, 409]);
    assert.equal(await office!.client.automationReconciliationDisposition.count({ where: { runId: entry.runId } }), 1);
    assert.deepEqual((await entitlement(entry.runId)).receipt, receipt);
    assert.equal((await run(entry.runId)).state, 'NEEDS_RECONCILIATION');
    await assert.rejects(office!.client.automationExecutionAuthorization.update({ where: { runId: entry.runId }, data: { receipt: { verified: true } } }), /IMMUTABLE/);
    await assert.rejects(office!.client.automationReconciliationDisposition.delete({ where: { runId: entry.runId } }), /IMMUTABLE/);
    await office!.setDirectoryActive('it7@example.test', false);
    await reviewer(path, 401, body);
  });
});
