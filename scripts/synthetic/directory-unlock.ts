import type { FictionalAccount, SyntheticUnlockFixture, SyntheticUnlockOperation } from '../../packages/shared/src/synthetic-unlock.ts';
import type { User } from '../../packages/shared/src/index.ts';

export function createSyntheticUnlockFixture(id: string, users: readonly User[]) {
  const reviewers = new Map(users.filter(user => user.roleName === 'IT_ADMIN' && user.isActive).map(user => [user.id, user.sbuId]));
  const accounts = new Map(users.filter(user => user.roleName === 'EMPLOYEE').map((user, index) =>
    [user.id, { id: user.id, sbuId: user.sbuId, active: user.isActive, locked: index % 2 === 0, revision: 0 } satisfies FictionalAccount]));
  const operations = new Map<string, SyntheticUnlockOperation>();
  let unavailable = false;
  let failAfterWrite = false;
  const guard = () => { if (unavailable) throw new Error('SYNTHETIC_DIRECTORY_UNAVAILABLE'); };
  const fixture: SyntheticUnlockFixture = {
    id,
    canReview: (reviewerId, sbuId) => reviewers.get(reviewerId) === sbuId,
    inspect(accountId) {
      guard();
      const account = accounts.get(accountId);
      return account ? { ...account } : null;
    },
    operation(key) {
      guard();
      const operation = operations.get(key);
      return operation ? { ...operation } : null;
    },
    apply({ key, accountId, sbuId, revision, expiresAt }) {
      guard();
      const account = accounts.get(accountId);
      if (!account?.active || !account.locked || account.sbuId !== sbuId || account.revision !== revision ||
          Date.now() >= expiresAt || operations.has(key)) throw new Error('SYNTHETIC_UNLOCK_DENIED');
      const appliedAt = Date.now();
      account.locked = false;
      account.revision++;
      operations.set(key, { key, accountId, sbuId, beforeRevision: revision, afterRevision: account.revision, appliedAt });
      if (failAfterWrite) {
        failAfterWrite = false;
        throw new Error('SYNTHETIC_RESPONSE_LOST');
      }
    },
  };
  return {
    fixture,
    setUnavailable(value: boolean) { unavailable = value; },
    loseNextResponse() { failAfterWrite = true; },
    revokeReviewer(id: string) { reviewers.delete(id); },
  };
}
