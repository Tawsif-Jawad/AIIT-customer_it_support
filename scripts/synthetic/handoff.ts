import { mailboxSnapshotDigest } from './mailbox-provision.ts';
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdtempSync, mkdirSync, lstatSync, realpathSync, readFileSync, readdirSync, writeFileSync, copyFileSync, openSync, closeSync, fsyncSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer, type AddressInfo } from 'node:net';
import { disposablePostgres, localPostgres } from '../../tests/support/disposable-postgres.ts';
import { directoryDigest, saveSyntheticState, verifyDirectoryWitness } from './directory-unlock.ts';
import { startOffice } from './office.ts';

type Cluster = ReturnType<typeof localPostgres>;
type Office = Awaited<ReturnType<typeof startOffice>>;
interface Head {
  version: 1;
  officeId: string;
  uid: number;
  generation: number;
  controllerPort: number;
  clusterDir: string;
  clusterPort: number;
  systemId: string;
  database: string;
  epoch: string;
  schema: string;
  phase: 'ACTIVE' | 'CHECKPOINTED';
  latest: string | null;
  mailbox: boolean;
}
interface Manifest {
  version: 1;
  backupId: string;
  officeId: string;
  epoch: string;
  systemId: string;
  controllerGeneration: number;
  previous: string | null;
  createdAt: string;
  schema: string;
  applicationDigest: string;
  databaseDigest: string;
  directoryDigest: string;
  directoryGeneration: number;
  directoryJournalLength: number;
  mailboxWitness: { generation: number; digest: string } | null;
}

function uid() {
  if (!process.getuid) throw new Error('SYNTHETIC_HANDOFF_REQUIRES_LOCAL_UID');
  return process.getuid();
}

function privateEntry(path: string, directory: boolean) {
  const stat = lstatSync(path);
  if (stat.uid !== uid() || (stat.mode & 0o077) !== 0 || !(directory ? stat.isDirectory() : stat.isFile())) {
    throw new Error('SYNTHETIC_HANDOFF_OWNERSHIP_DENIED');
  }
}

function digest(value: string | Buffer) { return createHash('sha256').update(value).digest('hex'); }

export function encodeLineage<T>(key: Buffer, value: T) {
  return { value, signature: createHmac('sha256', key).update(JSON.stringify(value)).digest('hex') };
}

export function decodeLineage<T>(key: Buffer, input: string): T {
  const { value, signature } = JSON.parse(input) as { value: T; signature?: string };
  if (typeof signature !== 'string' || !/^[a-f0-9]{64}$/.test(signature) ||
      !timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(encodeLineage(key, value).signature, 'hex'))) {
    throw new Error('SYNTHETIC_LINEAGE_SIGNATURE_INVALID');
  }
  return value;
}

function lock(port: number) {
  const server = createServer(socket => socket.destroy());
  return new Promise<{ port: number; close(): Promise<void> }>((resolveLock, reject) => {
    server.once('error', error => reject(new Error((error as NodeJS.ErrnoException).code === 'EADDRINUSE'
      ? 'SYNTHETIC_CONTROLLER_ALREADY_ACTIVE' : 'SYNTHETIC_CONTROLLER_LOCK_FAILED')));
    server.listen({ host: '127.0.0.1', port, exclusive: true }, () => resolveLock({
      port: (server.address() as AddressInfo).port,
      close: () => new Promise<void>((resolveClose, rejectClose) => server.close(error => error ? rejectClose(error) : resolveClose())),
    }));
  });
}

function schema(cluster: Cluster) {
  const installed = cluster.sql(`SELECT migration_name || '=' || checksum FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`);
  const directory = new URL('../../apps/api/prisma/migrations/', import.meta.url);
  const expected = readdirSync(directory, { withFileTypes: true }).filter(entry => entry.isDirectory())
    .map(entry => entry.name).sort()
    .map(name => name + '=' + digest(readFileSync(new URL(name + '/migration.sql', directory)))).join('\n');
  if (installed !== expected) throw new Error('SYNTHETIC_HANDOFF_SCHEMA_INCOMPATIBLE');
  return digest(installed);
}

function applicationDigest(cluster: Cluster) {
  const tables = ['User', 'Role', 'SBU', 'ServiceCategory', 'Ticket', 'TicketEvent', 'TicketComment', 'Approval', 'AutomationRun', 'AutomationStepAttempt',
    'AuditLog', 'AIActionLog', 'Notification', 'NotificationJob', 'SlaPolicy', 'SlaJob', 'Asset', 'KnowledgeArticle', 'TicketAttachment', 'TicketCounter',
    'AutomationPolicyDecision', 'AutomationExecutionAuthorization', 'AutomationReconciliationDisposition',
    'SyntheticMailboxSnapshot', 'SyntheticMailboxWitness'];
  return digest(JSON.stringify(tables.map(table => [table, cluster.sql(`SELECT to_jsonb(t)::text FROM "${table}" t ORDER BY to_jsonb(t)::text`)])));
}

function mailboxWitness(cluster: Cluster, epoch: string) {
  const rows = JSON.parse(cluster.sql(`SELECT jsonb_build_object(
    'snapshot', (SELECT to_jsonb(s) FROM "SyntheticMailboxSnapshot" s WHERE epoch='${epoch}'),
    'witness', (SELECT jsonb_build_object('generation', w.generation, 'digest', w.digest)
      FROM "SyntheticMailboxWitness" w WHERE epoch='${epoch}')
  )`)) as { snapshot: { generation: number; payload: unknown } | null; witness: Manifest['mailboxWitness'] };
  if (!rows.snapshot && !rows.witness) return null;
  if (!rows.snapshot || !rows.witness || rows.snapshot.generation !== rows.witness.generation ||
      mailboxSnapshotDigest(epoch, rows.snapshot.generation, rows.snapshot.payload) !== rows.witness.digest) {
    throw new Error('SYNTHETIC_MAILBOX_CHECKPOINT_LINEAGE_MISMATCH');
  }
  return rows.witness;
}

function idValid(id: unknown): id is string { return typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id); }

export async function openSyntheticHandoff(requestedPath?: string, enableMailbox = false) {
  const parent = realpathSync(tmpdir());
  const root = requestedPath ? join(realpathSync(dirname(resolve(requestedPath))), basename(resolve(requestedPath))) : mkdtempSync(join(parent, 'aiit-handoff.'));
  if (dirname(root) !== parent || !/^aiit-handoff\.[a-z0-9]+$/i.test(basename(root))) throw new Error('SYNTHETIC_HANDOFF_PATH_DENIED');
  privateEntry(root, true);
  const headPath = join(root, 'authority.json');
  const keyPath = join(root, 'lineage.key');
  const witnessPath = join(root, 'directory-witness.json');
  const backups = join(root, 'backups');
  const readHead = (key: Buffer) => {
    privateEntry(headPath, false);
    return decodeLineage<Head>(key, readFileSync(headPath, 'utf8'));
  };

  let key: Buffer;
  let previous: Head | undefined;
  if (requestedPath) {
    privateEntry(keyPath, false);
    key = readFileSync(keyPath);
    previous = readHead(key);
    if (previous.version !== 1 || previous.uid !== uid() || !idValid(previous.officeId) || !idValid(previous.epoch) ||
        !Number.isSafeInteger(previous.generation) || previous.generation < 1 ||
        !Number.isInteger(previous.controllerPort) || previous.controllerPort < 1024 || previous.controllerPort > 65535 ||
        !['ACTIVE', 'CHECKPOINTED'].includes(previous.phase) ||
        !/^aiit-day5-[a-z0-9]+$/i.test(previous.clusterDir)) throw new Error('SYNTHETIC_HANDOFF_METADATA_INVALID');
  } else {
    key = randomBytes(32);
    writeFileSync(keyPath, key, { flag: 'wx', mode: 0o600 });
    mkdirSync(backups, { mode: 0o700 });
  }
  const controller = await lock(previous?.controllerPort ?? 0);
  let office: Office | undefined;
  let active = true;
  let closeBootstrap: (() => void) | undefined;
  let cluster: Cluster;
  let head: Head;
  const saveHead = (value: Head) => saveSyntheticState(headPath, encodeLineage(key, value));
  const audit = (action: string, result: string, backupId?: string) => {
    const file = openSync(join(root, 'recovery-audit.jsonl'), 'a', 0o600);
    try { writeFileSync(file, JSON.stringify({ action, result, backupId, officeId: head.officeId,
      controllerGeneration: head.generation, at: new Date().toISOString() }) + '\n'); fsyncSync(file); }
    finally { closeSync(file); }
  };
  const directory = () => join(cluster.dir, 'fictional-directory.json');
  const directoryLineage = () => {
    privateEntry(witnessPath, false);
    privateEntry(directory(), false);
    return verifyDirectoryWitness(directory(), witnessPath, head.epoch);
  };
  const checkedHead = () => {
    if (!active) throw new Error('SYNTHETIC_CONTROLLER_STALE');
    const saved = readHead(key);
    if (JSON.stringify(saved) !== JSON.stringify(head)) throw new Error('SYNTHETIC_CONTROLLER_STALE');
  };
  async function startServices(resume: boolean) {
    if (!cluster.isRunning()) cluster.start();
    cluster.assertOwnedServer();
    if (resume && (schema(cluster) !== head.schema || !directoryLineage() ||
        (head.mailbox && !mailboxWitness(cluster, head.epoch)))) {
      throw new Error('SYNTHETIC_HANDOFF_STATE_MISMATCH');
    }
    return startOffice(0, true, false, undefined, true, true,
      { cluster, resume, directoryWitness: witnessPath, recoveryOnly: resume, expectedSystemId: head.systemId }, head.mailbox);
  }
  try {
    if (previous) {
      if (JSON.stringify(readHead(key)) !== JSON.stringify(previous)) throw new Error('SYNTHETIC_CONTROLLER_STALE');
      const dir = join(root, previous.clusterDir);
      privateEntry(dir, true);
      privateEntry(join(dir, 'pg'), true);
      cluster = localPostgres(dir, previous.clusterPort, previous.database);
      if (cluster.systemId() !== previous.systemId) throw new Error('SYNTHETIC_POSTGRES_IDENTITY_MISMATCH');
      head = { ...previous, generation: previous.generation + 1 };
      directoryLineage();
      if (head.phase === 'ACTIVE') {
        if (!cluster.isRunning()) cluster.start();
        cluster.assertOwnedServer();
        if (schema(cluster) !== head.schema || (head.mailbox && !mailboxWitness(cluster, head.epoch))) {
          throw new Error('SYNTHETIC_HANDOFF_STATE_MISMATCH');
        }
      }
      saveHead(head);
      if (head.phase === 'ACTIVE') office = await startServices(true);
      audit('ATTACH', 'VERIFIED');
    } else {
      cluster = await disposablePostgres(root);
      closeBootstrap = () => cluster.close();
      cluster.assertOwnedServer();
      head = { version: 1, officeId: randomUUID(), uid: uid(), generation: 1, controllerPort: controller.port,
        clusterDir: basename(cluster.dir), clusterPort: cluster.port, systemId: cluster.systemId(),
        database: cluster.database, epoch: '', schema: schema(cluster), phase: 'ACTIVE', latest: null, mailbox: enableMailbox };
      office = await startServices(false);
      head.epoch = office.network.fixture.id;
      saveHead(head);
      audit('CREATE', 'VERIFIED');
    }
  } catch (error) {
    try { await office?.close(); closeBootstrap?.(); } finally { await controller.close(); }
    throw error;
  }

  async function checkpoint() {
    checkedHead();
    await office?.close();
    office = undefined;
    if (!cluster.isRunning()) cluster.start();
    cluster.assertOwnedServer();
    const witness = directoryLineage();
    const backupId = randomUUID();
    const backup = join(backups, backupId);
    mkdirSync(backup, { mode: 0o700 });
    const dbFile = join(backup, 'application.dump');
    cluster.dump(dbFile);
    const directoryFile = join(backup, 'directory.json');
    copyFileSync(directory(), directoryFile);
    const fixture = JSON.parse(readFileSync(directoryFile, 'utf8')) as { journalLength: number };
    const manifest: Manifest = { version: 1, backupId, officeId: head.officeId, epoch: head.epoch,
      systemId: head.systemId, controllerGeneration: head.generation, previous: head.latest, createdAt: new Date().toISOString(),
      schema: schema(cluster), applicationDigest: applicationDigest(cluster), databaseDigest: directoryDigest(dbFile),
      directoryDigest: witness.digest, directoryGeneration: witness.generation, directoryJournalLength: fixture.journalLength,
      mailboxWitness: mailboxWitness(cluster, head.epoch) };
    if (manifest.schema !== head.schema || manifest.directoryDigest !== directoryDigest(directoryFile) ||
        (head.mailbox && !manifest.mailboxWitness)) throw new Error('SYNTHETIC_CHECKPOINT_INCONSISTENT');
    saveSyntheticState(join(backup, 'manifest.json'), encodeLineage(key, manifest));
    head = { ...head, phase: 'CHECKPOINTED', latest: backupId };
    saveHead(head);
    cluster.stop();
    audit('CHECKPOINT', 'VERIFIED', backupId);
    return manifest;
  }

  async function restore(backupId: string) {
    try {
      checkedHead();
      if (office || head.phase !== 'CHECKPOINTED' || backupId !== head.latest || !idValid(backupId)) {
        throw new Error('SYNTHETIC_RESTORE_NOT_AT_CURRENT_CHECKPOINT');
      }
      privateEntry(backups, true);
      const backup = join(backups, backupId);
      privateEntry(backup, true);
      privateEntry(join(backup, 'manifest.json'), false);
      const manifest = decodeLineage<Manifest>(key, readFileSync(join(backup, 'manifest.json'), 'utf8'));
      const dbFile = join(backup, 'application.dump');
      const directoryFile = join(backup, 'directory.json');
      const witness = directoryLineage();
      if (manifest.version !== 1 || manifest.backupId !== backupId || manifest.officeId !== head.officeId ||
          manifest.systemId !== head.systemId || manifest.epoch !== head.epoch || manifest.schema !== head.schema ||
          manifest.controllerGeneration > head.generation || manifest.databaseDigest !== directoryDigest(dbFile) ||
          manifest.directoryDigest !== directoryDigest(directoryFile) || manifest.directoryDigest !== witness.digest ||
          manifest.directoryGeneration !== witness.generation) throw new Error('SYNTHETIC_RESTORE_LINEAGE_MISMATCH');
      if (!cluster.isRunning()) cluster.start();
      cluster.assertOwnedServer();
      if (applicationDigest(cluster) !== manifest.applicationDigest || schema(cluster) !== manifest.schema ||
          JSON.stringify(mailboxWitness(cluster, head.epoch)) !== JSON.stringify(manifest.mailboxWitness)) {
        throw new Error('SYNTHETIC_RESTORE_LIVE_STATE_DIVERGED');
      }
      const name = 'aiit_test_restore_' + randomBytes(6).toString('hex');
      cluster.restore(dbFile, name);
      const restored = localPostgres(cluster.dir, cluster.port, name);
      if (applicationDigest(restored) !== manifest.applicationDigest || schema(restored) !== manifest.schema ||
          restored.sql('SELECT (SELECT count(*) FROM "AuthSession") + (SELECT count(*) FROM "OidcLoginFlow") + (SELECT count(*) FROM "AbuseKey") + (SELECT count(*) FROM "AbuseBucket")') !== '0') {
        throw new Error('SYNTHETIC_RESTORE_READBACK_MISMATCH');
      }
      restored.sql(`INSERT INTO "AbuseKey" (id, secret) VALUES ('ingress', '${randomBytes(32).toString('hex')}')`);
      cluster = restored;
      head = { ...head, database: name };
      saveHead(head);
      audit('RESTORE', 'VERIFIED', backupId);
    } catch (error) {
      audit('RESTORE', 'DENIED', idValid(backupId) ? backupId : undefined);
      throw error;
    }
  }

  async function resume() {
    checkedHead();
    if (office || head.phase !== 'CHECKPOINTED') throw new Error('SYNTHETIC_RESUME_REQUIRES_CHECKPOINT');
    head = { ...head, phase: 'ACTIVE' };
    saveHead(head);
    office = await startServices(true);
    audit('RESUME', 'RECOVERY_ONLY');
  }

  async function shutdown(destroy: boolean) {
    checkedHead();
    active = false;
    try {
      await office?.close();
      office = undefined;
      if (destroy) cluster.close();
      else cluster.stop();
    } finally { await controller.close(); }
  }

  return {
    root,
    get head() { return { ...head }; },
    get office() { return office; },
    checkpoint, restore, resume,
    release: () => shutdown(false),
    destroy: () => shutdown(true),
  };
}
