import { networkRunbook } from './synthetic-network.ts';

export const unlockRunbook = {
  ...networkRunbook,
  id: 'synthetic.ad.account.unlock',
  category: 'synthetic-account-unlock',
  tool: 'synthetic_account_unlock',
  risk: 'PRIVILEGED_WRITE',
  deadlineMs: 15 * 60_000,
} as const;
export const unlockAction = 'SYNTHETIC_ACCOUNT_UNLOCK';
export const unlockPolicy = 'synthetic-unlock-same-sbu-v1';

export interface FictionalAccount {
  id: string;
  sbuId: string;
  active: boolean;
  locked: boolean;
  revision: number;
}

export interface SyntheticUnlockOperation {
  key: string;
  accountId: string;
  sbuId: string;
  beforeRevision: number;
  afterRevision: number;
  appliedAt: number;
}

export interface SyntheticUnlockFixture {
  id: string;
  canReview(reviewerId: string, sbuId: string): boolean;
  inspect(accountId: string): FictionalAccount | null;
  operation(key: string): SyntheticUnlockOperation | null;
  apply(input: { key: string; accountId: string; sbuId: string; revision: number; expiresAt: number }): void;
}
