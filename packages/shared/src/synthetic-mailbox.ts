import { unlockRunbook, unlockAction, unlockPolicy, type SyntheticUnlockOperation } from './synthetic-unlock.ts';

export const mailboxRunbook = {
  ...unlockRunbook, id: 'synthetic.mailbox.provision', category: 'synthetic-mailbox-provision', tool: 'synthetic_mailbox_provision',
} as const;
export const mailboxAction = 'SYNTHETIC_MAILBOX_PROVISION';
export const mailboxPolicy = 'synthetic-mailbox-same-sbu-v1';

export const privilegedRunbookIds = [unlockRunbook.id, mailboxRunbook.id];
export function isPrivilegedAction(action: string) {
  return action === unlockAction || action === mailboxAction;
}
export function privilegedDefinition(id: string) {
  if (id === unlockRunbook.id) return { ...unlockRunbook, action: unlockAction, policy: unlockPolicy, step: 'unlock' } as const;
  if (id === mailboxRunbook.id) return { ...mailboxRunbook, action: mailboxAction, policy: mailboxPolicy, step: 'provision' } as const;
  return undefined;
}

export function fictionalMailboxAddress(id: string) {
  return /^FIC-[0-9]{3}$/.test(id) ? id.toLowerCase() + '@example.test' : null;
}

export interface FictionalMailboxAccount {
  id: string;
  sbuId: string;
  active: boolean;
  revision: number;
  address: string | null;
  mailboxId: string | null;
}

export interface SyntheticMailboxOperation extends SyntheticUnlockOperation {
  address: string;
  mailboxId: string;
}

export interface SyntheticMailboxFixture {
  id: string;
  reviewerFor(sbuId: string): string | undefined;
  inspect(accountId: string): Promise<FictionalMailboxAccount | null>;
  operation(key: string): Promise<SyntheticMailboxOperation | null>;
  apply(input: { key: string; accountId: string; sbuId: string; revision: number; expiresAt: number; signal: AbortSignal; stillAuthorized(): boolean }): Promise<void>;
}
