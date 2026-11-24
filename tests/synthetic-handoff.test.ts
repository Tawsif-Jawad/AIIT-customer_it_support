import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { randomBytes } from 'node:crypto';
import { localPostgres, postgresBinaries } from './support/disposable-postgres.ts';
import { cookieFrom } from './support/oidc-application.ts';
import { decodeLineage, encodeLineage } from '../scripts/synthetic/handoff.ts';

type ControllerState = {
  event: string; root: string; clusterDir: string; clusterPort: number; database: string;
  generation: number; officeId: string; epoch: string; phase: string; publicUrl?: string; issuer?: string;
};

function launch(...args: string[]) {
  const child = spawn(process.execPath, ['scripts/synthetic/cli.ts', ...args], { stdio: 'pipe' });
  const stdout = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let errors = '';
  child.stderr.setEncoding('utf8').on('data', data => { errors += data; });
  const exited = once(child, 'exit');
  return {
    child, exited,
    async next<T = ControllerState>(): Promise<T> {
      const limit = AbortSignal.timeout(25000);
      while (!limit.aborted) {
        const abort = once(limit, 'abort').then(() => { throw new Error('SYNTHETIC_CONTROLLER_TEST_TIMEOUT'); });
        const line = await Promise.race([stdout.next(), abort]);
        if (line.done) throw new Error(errors || 'SYNTHETIC_CONTROLLER_EXITED');
        if (line.value.startsWith('{')) return JSON.parse(line.value) as T;
      }
      throw new Error('SYNTHETIC_CONTROLLER_TEST_TIMEOUT');
    },
    send(line: string) { child.stdin.write(line + '\n'); },
    errors: () => errors,
  };
}

async function until<T>(read: () => T | Promise<T>, condition: (value: T) => boolean) {
  for (let count = 0; count < 100; count++) {
    const value = await read();
    if (condition(value)) return value;
    await delay(100);
  }
  throw new Error('SYNTHETIC_HANDOFF_STATE_WAIT_TIMED_OUT');
}

async function session(state: ControllerState, name: string) {
  const base = state.publicUrl!;
  const login = await fetch(base + '/api/auth/oidc/login', { redirect: 'manual' });
  const authorize = new URL(login.headers.get('location')!);
  assert.equal(authorize.origin, state.issuer);
  const grant = await fetch(authorize, { method: 'POST', redirect: 'manual', body: new URLSearchParams({
    email: name + '@example.test', password: 'fictional-office-demo',
  }) });
  const redirect = new URL(grant.headers.get('location')!);
  assert.equal(redirect.origin, base);
  const callback = await fetch(redirect, { redirect: 'manual', headers: { cookie: cookieFrom(login, 'aiit_oidc_flow') } });
  const cookie = cookieFrom(callback, 'itsupport_session');
  assert.ok(cookie);
  const { csrfToken } = await (await fetch(base + '/api/auth/me', { headers: { cookie } })).json();
  return async (resource: string, status: number, body?: object) => {
    const result = await fetch(base + '/api/' + resource, {
      method: body ? 'POST' : 'GET',
      headers: { origin: base, cookie, 'x-csrf-token': csrfToken, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    const data = await result.json();
    assert.equal(result.status, status, JSON.stringify(data.error ?? {}));
    return data;
  };
}

test('lineage integrity does not make a wholly rolled-back trust root fresh', () => {
  const key = randomBytes(32);
  const earlier = { latest: 'backup-1', generation: 1 };
  const current = { latest: 'backup-2', generation: 2 };
  const oldSigned = encodeLineage(key, earlier);
  assert.throws(() => decodeLineage(key, JSON.stringify({ ...oldSigned, value: current })), /SIGNATURE_INVALID/);
  assert.notDeepEqual(decodeLineage(key, JSON.stringify(oldSigned)), current);
  // If both signed history and its independent current pointer are rolled back, signatures remain valid.
  assert.deepEqual(decodeLineage(key, JSON.stringify(oldSigned)), earlier);
});

test('replacement CLI fences owners and restores only a current quiescent checkpoint', {
  timeout: 150000,
  skip: process.env.DB_REQUIRED !== 'true' && !postgresBinaries() ? 'Disposable PostgreSQL unavailable' : false,
}, async t => {
  const first = launch('handoff-up', '--enable-synthetic-mailbox');
  const children = [first];
  let state: ControllerState | undefined;
  const attach = () => {
    const instance = launch('handoff-attach', state!.root);
    children.push(instance);
    return instance;
  };
  const cluster = () => localPostgres(join(state!.root, state!.clusterDir), state!.clusterPort, state!.database);
  t.after(async () => {
    for (const controller of children) {
      if (controller.child.exitCode === null && controller.child.signalCode === null) controller.child.kill('SIGKILL');
      await controller.exited;
    }
    if (state) {
      try { cluster().close(); }
      finally { rmSync(state.root, { recursive: true, force: true }); }
    }
  });
  state = await first.next<ControllerState>();
  const initial = state;
  const fixturePath = join(cluster().dir, 'fictional-directory.json');
  const olderDirectory = readFileSync(fixturePath);
  const olderMailbox = cluster().sql('SELECT quote_literal(payload::text) FROM "SyntheticMailboxSnapshot"');
  const contender = attach();
  await contender.exited;
  assert.match(contender.errors(), /SYNTHETIC_CONTROLLER_ALREADY_ACTIVE/);

  const employee = await session(state, 'employee1');
  const reviewer = await session(state, 'it1');
  async function createAction(category: string, title: string) {
    const { ticket } = await employee('tickets', 201, { serviceCategoryId: category, title, description: 'A fictional self-service test request.' });
    const binding = JSON.parse(cluster().sql(`SELECT to_jsonb(a) FROM "AutomationExecutionAuthorization" a
      JOIN "AutomationRun" r ON r.id=a."runId" WHERE r."ticketId"='${ticket.id}'`)) as { runId: string; approvalId: string; digest: string };
    return binding;
  }
  async function approve(binding: Awaited<ReturnType<typeof createAction>>) {
    await reviewer('approvals/' + binding.approvalId + '/decide', 200, {
      decision: 'APPROVED', decisionNotes: 'Verified the fictional fixture scope.', expectedVersion: 0, bindingDigest: binding.digest,
    });
  }
  const unlock = await createAction('cat-synthetic-self-unlock', 'Unlock my fictional account');
  await approve(unlock);
  await until(() => cluster().sql(`SELECT state FROM "AutomationRun" WHERE id='${unlock.runId}'`), value => value === 'SUCCEEDED');
  const currentDirectory = readFileSync(fixturePath);
  assert.notDeepEqual(currentDirectory, olderDirectory);

  const mailbox = await createAction('cat-synthetic-mailbox', 'Provision my fictional mailbox');
  cluster().sql(`ALTER TABLE "TicketEvent" ADD CONSTRAINT handoff_test_no_receipt CHECK ("eventType" <> 'SYNTHETIC_MAILBOX_DISPOSITION') NOT VALID`);
  await approve(mailbox);
  await until(() => cluster().sql('SELECT generation FROM "SyntheticMailboxWitness"'), value => value === '1');
  assert.equal(cluster().sql(`SELECT receipt IS NULL FROM "AutomationExecutionAuthorization" WHERE "runId"='${mailbox.runId}'`), 't');
  cluster().sql(`ALTER TABLE "AutomationStepAttempt" ADD CONSTRAINT handoff_hold_claim CHECK (state <> 'CLAIMED') NOT VALID`);
  const { ticket: queuedDiagnostic } = await employee('tickets', 201, {
    serviceCategoryId: 'cat-internet-conn', title: 'DNS connectivity issue', description: 'The fictional DNS resolver is unresponsive.',
    customFormPayload: { connectionType: 'Corporate Wi-Fi', floorLocation: 'Fictional office' },
  });
  const { ticket: waitingApproval } = await (await session(state, 'employee7'))('tickets', 201, {
    serviceCategoryId: 'cat-synthetic-mailbox', title: 'Provision another fictional mailbox', description: 'This fictional approval must not dispatch after takeover.',
  });
  const waiting = JSON.parse(cluster().sql(`SELECT to_jsonb(a) FROM "AutomationExecutionAuthorization" a
    JOIN "AutomationRun" r ON r.id=a."runId" WHERE r."ticketId"='${waitingApproval.id}'`)) as { runId: string; approvalId: string; digest: string };
  assert.equal(cluster().sql(`SELECT state FROM "AutomationRun" WHERE "ticketId"='${queuedDiagnostic.id}'`), 'QUEUED');
  first.child.kill('SIGKILL');
  await first.exited;
  cluster().sql('ALTER TABLE "TicketEvent" DROP CONSTRAINT handoff_test_no_receipt');
  cluster().sql('ALTER TABLE "AutomationStepAttempt" DROP CONSTRAINT handoff_hold_claim');
  cluster().sql(`UPDATE "AutomationRun" SET "leaseUntil"=clock_timestamp()-interval '1 second' WHERE id='${mailbox.runId}'`);

  writeFileSync(fixturePath, olderDirectory);
  const staleDirectory = attach();
  await staleDirectory.exited;
  assert.match(staleDirectory.errors(), /SYNTHETIC_DIRECTORY_LINEAGE_MISMATCH/);
  writeFileSync(fixturePath, currentDirectory);
  const currentMailbox = cluster().sql('SELECT quote_literal(payload::text) FROM "SyntheticMailboxSnapshot"');
  cluster().sql(`UPDATE "SyntheticMailboxSnapshot" SET generation=0, payload=${olderMailbox}::jsonb`);
  const staleMailbox = attach();
  await staleMailbox.exited;
  assert.match(staleMailbox.errors(), /SYNTHETIC_MAILBOX_CHECKPOINT_LINEAGE_MISMATCH/);
  cluster().sql(`UPDATE "SyntheticMailboxSnapshot" SET generation=1, payload=${currentMailbox}::jsonb`);
  const replacement = attach();
  state = await replacement.next<ControllerState>();
  assert.equal(state.officeId, initial.officeId);
  assert.equal(state.epoch, initial.epoch);
  assert.equal(state.generation, initial.generation + 1);
  await until(() => cluster().sql(`SELECT outcome FROM "AutomationRun" WHERE id='${mailbox.runId}'`), value => value === 'SYNTHETIC_MAILBOX_VERIFIED');
  assert.equal(cluster().sql('SELECT generation FROM "SyntheticMailboxWitness"'), '1');

  const reviewerAfter = await session(state, 'it1');
  await reviewerAfter('approvals/' + waiting.approvalId + '/decide', 200, {
    decision: 'APPROVED', decisionNotes: 'Verify the queued authorization survives without dispatch.',
    expectedVersion: 0, bindingDigest: waiting.digest,
  });
  await until(() => cluster().sql(`SELECT state FROM "AutomationRun" WHERE "ticketId"='${queuedDiagnostic.id}'`), value => value === 'SUCCEEDED');
  assert.equal(cluster().sql(`SELECT state FROM "AutomationRun" WHERE id='${waiting.runId}'`), 'QUEUED');
  assert.equal(cluster().sql(`SELECT "claimedAt" IS NULL FROM "AutomationExecutionAuthorization" WHERE "runId"='${waiting.runId}'`), 't');

  replacement.send('checkpoint');
  const checkpoint = await replacement.next<{ event: string; manifest: { backupId: string; directoryGeneration: number; mailboxWitness: { generation: number } } }>();
  assert.equal(checkpoint.event, 'CHECKPOINTED');
  assert.equal(checkpoint.manifest.directoryGeneration, 1);
  assert.equal(checkpoint.manifest.mailboxWitness.generation, 1);
  replacement.send('release');
  replacement.child.stdin.end();
  await replacement.exited;

  const authority = join(state.root, 'authority.json');
  renameSync(authority, authority + '.test');
  const missingAnchor = attach();
  await missingAnchor.exited;
  assert.notEqual(missingAnchor.child.exitCode, 0);
  renameSync(authority + '.test', authority);

  const restoreController = attach();
  state = await restoreController.next<ControllerState>();
  assert.equal(state.phase, 'CHECKPOINTED');
  const db = cluster();
  db.start();
  const original = db.sql(`SELECT quote_nullable(guidance) FROM "AutomationRun" WHERE id='${mailbox.runId}'`);
  db.sql(`UPDATE "AutomationRun" SET guidance='mixed-generation fixture' WHERE id='${mailbox.runId}'`);
  const command = 'restore ' + checkpoint.manifest.backupId;
  restoreController.send(command);
  assert.equal((await restoreController.next<{ code: string }>()).code, 'SYNTHETIC_RESTORE_LIVE_STATE_DIVERGED');
  const artifact = join(state.root, 'backups', checkpoint.manifest.backupId, 'directory.json');
  const verifiedArtifact = readFileSync(artifact);
  writeFileSync(artifact, Buffer.concat([verifiedArtifact, Buffer.from(' ')]));
  restoreController.send(command);
  assert.equal((await restoreController.next<{ code: string }>()).code, 'SYNTHETIC_RESTORE_LINEAGE_MISMATCH');
  writeFileSync(artifact, verifiedArtifact);
  db.sql(`UPDATE "AutomationRun" SET guidance=${original} WHERE id='${mailbox.runId}'`);
  restoreController.send(command);
  assert.equal((await restoreController.next<{ event: string }>()).event, 'RESTORED');
  restoreController.send('status');
  state = await restoreController.next<ControllerState>();
  assert.match(state.database, /^aiit_test_restore_/);
  assert.equal(cluster().sql('SELECT count(*) FROM "AuthSession"'), '0');
  assert.equal(cluster().sql(`SELECT receipt->>'classification' FROM "AutomationExecutionAuthorization" WHERE "runId"='${mailbox.runId}'`), 'VERIFIED_SUCCESS');
  restoreController.send('resume');
  state = await restoreController.next<ControllerState>();
  assert.equal(state.phase, 'ACTIVE', JSON.stringify(state));
  restoreController.send(command);
  assert.equal((await restoreController.next<{ code: string }>()).code, 'SYNTHETIC_RESTORE_NOT_AT_CURRENT_CHECKPOINT');
  restoreController.send('checkpoint');
  const next = await restoreController.next<{ event: string; manifest: { previous: string } }>();
  assert.equal(next.event, 'CHECKPOINTED');
  assert.equal(next.manifest.previous, checkpoint.manifest.backupId);
  restoreController.send(command);
  assert.equal((await restoreController.next<{ code: string }>()).code, 'SYNTHETIC_RESTORE_NOT_AT_CURRENT_CHECKPOINT');
  assert.match(readFileSync(join(state.root, 'recovery-audit.jsonl'), 'utf8'), /"action":"RESTORE","result":"DENIED"/);
  restoreController.send('release');
  restoreController.child.stdin.end();
  await restoreController.exited;
});
