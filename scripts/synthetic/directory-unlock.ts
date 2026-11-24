import { openSync, closeSync, fsyncSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { FictionalAccount, SyntheticUnlockFixture, SyntheticUnlockOperation } from '../../packages/shared/src/synthetic-unlock.ts';
import type { User } from '../../packages/shared/src/index.ts';

export function readUnlockEpoch(path: string): string | null {
  try {
    const epoch: unknown = JSON.parse(readFileSync(path, 'utf8')).id;
    if (typeof epoch !== 'string' || !/^[a-f0-9-]{36}$/.test(epoch)) throw new Error('INVALID_SYNTHETIC_DIRECTORY_EPOCH');
    return epoch;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

interface DirectoryState {
  id: string;
  accounts: Record<string, FictionalAccount>;
  operations: Record<string, SyntheticUnlockOperation>;
  revokedReviewers: string[];
  journalLength: number;
}

export function saveSyntheticState(path: string, state: unknown) {
  const temporary = path + '.' + randomUUID();
  try {
    const file = openSync(temporary, 'wx', 0o600);
    try { writeFileSync(file, JSON.stringify(state)); fsyncSync(file); }
    finally { closeSync(file); }
    renameSync(temporary, path);
    const directory = openSync(dirname(path), 'r');
    try { fsyncSync(directory); } finally { closeSync(directory); }
  } finally { rmSync(temporary, { force: true }); }
}

export function directoryDigest(path: string) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

export function verifyDirectoryWitness(path: string, witnessPath: string, id: string) {
  const witness = JSON.parse(readFileSync(witnessPath, 'utf8')) as { id: string; digest: string; generation: number };
  if (witness.id !== id || !Number.isSafeInteger(witness.generation) || witness.generation < 0 ||
      readUnlockEpoch(path) !== id || directoryDigest(path) !== witness.digest) throw new Error('SYNTHETIC_DIRECTORY_LINEAGE_MISMATCH');
  return witness;
}

export function createSyntheticUnlockFixture(id: string, users: readonly User[], path: string, lineage?: { path: string; resume: boolean }) {
  function save(path: string, state: DirectoryState, generation = 0) {
    saveSyntheticState(path, state);
    if (lineage) saveSyntheticState(lineage.path, { id, generation, digest: directoryDigest(path) });
  }

  function read(): DirectoryState {
    if (lineage) verifyDirectoryWitness(path, lineage.path, id);
    const state = JSON.parse(readFileSync(path, 'utf8')) as DirectoryState;
    if (state.id !== id || !state.accounts || !state.operations || !Array.isArray(state.revokedReviewers) || Object.keys(state.operations).length !== state.journalLength) throw new Error('SYNTHETIC_DIRECTORY_EPOCH_MISMATCH');
    return state;
  }
  const reviewers = new Map(users.filter(user => user.roleName === 'IT_ADMIN' && user.isActive).map(user => [user.id, user.sbuId]));
  if (lineage?.resume) verifyDirectoryWitness(path, lineage.path, id);
  if (readUnlockEpoch(path) === null && !lineage?.resume) save(path, {
    id, operations: {}, revokedReviewers: [], journalLength: 0,
    accounts: Object.fromEntries(users.filter(user => user.roleName === 'EMPLOYEE').map((user, index) =>
      [user.id, { id: user.id, sbuId: user.sbuId, active: user.isActive, locked: index % 2 === 0, revision: 0 } satisfies FictionalAccount])),
  });
  read();
  let unavailable = false;
  let failAfterWrite = false;
  const guard = () => { if (unavailable) throw new Error('SYNTHETIC_DIRECTORY_UNAVAILABLE'); };
  const fixture: SyntheticUnlockFixture = {
    id,
    canReview(reviewerId, sbuId) {
      try { return reviewers.get(reviewerId) === sbuId && !read().revokedReviewers.includes(reviewerId); }
      catch { return false; }
    },
    inspect(accountId) {
      guard();
      const { accounts } = read();
      const account = Object.hasOwn(accounts, accountId) ? accounts[accountId] : undefined;
      return account ? { ...account } : null;
    },
    operation(key) {
      guard();
      const { operations } = read();
      const operation = Object.hasOwn(operations, key) ? operations[key] : undefined;
      return operation ? { ...operation } : null;
    },
    apply({ key, accountId, sbuId, revision, expiresAt }) {
      guard();
      const state = read();
      const account = state.accounts[accountId];
      if (!account?.active || !account.locked || account.sbuId !== sbuId || account.revision !== revision ||
          Date.now() >= expiresAt || Object.hasOwn(state.operations, key)) throw new Error('SYNTHETIC_UNLOCK_DENIED');
      const appliedAt = Date.now();
      account.locked = false;
      account.revision++;
      state.journalLength++;
      state.operations[key] = { key, accountId, sbuId, beforeRevision: revision, afterRevision: account.revision, appliedAt };
      save(path, state, lineage ? verifyDirectoryWitness(path, lineage.path, id).generation + 1 : 0);
      if (failAfterWrite) {
        failAfterWrite = false;
        throw new Error('SYNTHETIC_RESPONSE_LOST');
      }
    },
  };
  return {
    fixture, path,
    setUnavailable(value: boolean) { unavailable = value; },
    loseNextResponse() { failAfterWrite = true; },
    revokeReviewer(id: string) {
      const state = read();
      if (!state.revokedReviewers.includes(id)) {
        state.revokedReviewers.push(id);
        save(path, state, lineage ? verifyDirectoryWitness(path, lineage.path, id).generation + 1 : 0);
      }
    },
  };
}
