import { createHash, randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { User } from '../../packages/shared/src/index.ts';
import { fictionalMailboxAddress, type FictionalMailboxAccount, type SyntheticMailboxFixture, type SyntheticMailboxOperation } from '../../packages/shared/src/synthetic-mailbox.ts';

type Payload = { accounts: Record<string, FictionalMailboxAccount>; operations: Record<string, SyntheticMailboxOperation> };

function canonical(value: unknown): unknown {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return Object.fromEntries(Object.entries(value).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
      .map(([key, member]) => [key, canonical(member)]));
  }
  return value;
}
export function mailboxSnapshotDigest(epoch: string, generation: number, payload: unknown) {
  return createHash('sha256').update(JSON.stringify(canonical({ epoch, generation, payload }))).digest('hex');
}

export async function createSyntheticMailboxFixture(client: PrismaClient, id: string, users: readonly User[], resume: boolean) {
  if (process.env.NODE_ENV !== 'test') throw new Error('SYNTHETIC_MAILBOX_TEST_BOUNDARY_REQUIRED');
  const reviewers = new Map<string, string>();
  for (const user of users) {
    if (user.roleName === 'IT_ADMIN' && user.isActive && !reviewers.has(user.sbuId)) reviewers.set(user.sbuId, user.id);
  }
  if (!resume) {
    const accounts: Payload['accounts'] = {};
    for (const user of users) {
      if (user.roleName !== 'EMPLOYEE') continue;
      const address = fictionalMailboxAddress(user.id);
      if (!address || Object.hasOwn(accounts, user.id)) throw new Error('SYNTHETIC_MAILBOX_IDENTITY_INVALID');
      accounts[user.id] = {
        id: user.id, sbuId: user.sbuId, active: user.isActive, revision: 0,
        address: Number(user.id.slice(4)) % 2 === 0 ? address : null,
        mailboxId: Number(user.id.slice(4)) % 2 === 0 ? 'preexisting-' + user.id : null,
      };
    }
    const payload = { accounts, operations: {} };
    await client.$transaction(async tx => {
      await tx.syntheticMailboxSnapshot.create({ data: { epoch: id, generation: 0, payload: payload as unknown as Prisma.InputJsonObject } });
      await tx.syntheticMailboxWitness.create({ data: { epoch: id, generation: 0, digest: mailboxSnapshotDigest(id, 0, payload) } });
    });
  }

  let unavailable = false;
  let loseResponse = false;
  async function read(tx: Prisma.TransactionClient) {
    if (unavailable) throw new Error('SYNTHETIC_MAILBOX_UNAVAILABLE');
    const snapshot = await tx.syntheticMailboxSnapshot.findUnique({ where: { epoch: id } });
    const witness = await tx.syntheticMailboxWitness.findUnique({ where: { epoch: id } });
    if (!snapshot || !witness || snapshot.generation !== witness.generation ||
        mailboxSnapshotDigest(id, snapshot.generation, snapshot.payload) !== witness.digest) throw new Error('SYNTHETIC_MAILBOX_LINEAGE_MISMATCH');
    return { generation: snapshot.generation, payload: snapshot.payload as unknown as Payload };
  }

  const fixture: SyntheticMailboxFixture = {
    id,
    reviewerFor: sbuId => reviewers.get(sbuId),
    async inspect(accountId) {
      return client.$transaction(async tx => {
        const { payload } = await read(tx);
        return Object.hasOwn(payload.accounts, accountId) ? payload.accounts[accountId] : null;
      }, { isolationLevel: 'RepeatableRead' });
    },
    async operation(key) {
      return client.$transaction(async tx => {
        const { payload } = await read(tx);
        return Object.hasOwn(payload.operations, key) ? payload.operations[key] : null;
      }, { isolationLevel: 'RepeatableRead' });
    },
    async apply({ key, accountId, sbuId, revision, expiresAt, signal, stillAuthorized }) {
      await client.$transaction(async tx => {
        const { generation, payload } = await read(tx);
        signal.throwIfAborted();
        const account = payload.accounts[accountId];
        const address = fictionalMailboxAddress(accountId);
        if (!address || !account?.active || account.id !== accountId || account.sbuId !== sbuId ||
            (account.address !== null || account.mailboxId !== null) || account.revision !== revision || Date.now() >= expiresAt ||
            Object.hasOwn(payload.operations, key) || Object.values(payload.accounts).some(item => item.address === address)) {
          throw new Error('SYNTHETIC_MAILBOX_PROVISION_DENIED');
        }
        account.address = address;
        account.mailboxId = randomUUID();
        account.revision++;
        payload.operations[key] = {
          key, accountId, sbuId, address, mailboxId: account.mailboxId, appliedAt: Date.now(),
          beforeRevision: revision, afterRevision: account.revision,
        };
        await tx.syntheticMailboxSnapshot.update({ where: { epoch: id, generation }, data: { generation: generation + 1, payload: payload as unknown as Prisma.InputJsonObject } });
        await tx.syntheticMailboxWitness.update({ where: { epoch: id, generation }, data: { generation: generation + 1, digest: mailboxSnapshotDigest(id, generation + 1, payload) } });
        signal.throwIfAborted();
        if (Date.now() >= expiresAt || !stillAuthorized()) throw new Error('SYNTHETIC_MAILBOX_CLAIM_EXPIRED_OR_REVOKED');
      }, { isolationLevel: 'Serializable', timeout: 2000 });
      if (loseResponse) { loseResponse = false; throw new Error('SYNTHETIC_MAILBOX_RESPONSE_LOST'); }
    },
  };
  return { fixture, setUnavailable(value: boolean) { unavailable = value; }, loseNextResponse() { loseResponse = true; } };
}
