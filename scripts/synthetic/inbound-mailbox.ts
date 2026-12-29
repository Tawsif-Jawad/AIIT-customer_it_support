import { randomBytes } from 'node:crypto';
import type { InboundMailboxAdapter, VerifiedMailDelivery } from '../../apps/api/src/inbound-mail.ts';

/** Test-only submission transport. The envelope principal comes from the
 * session credential issued by the fixture owner, never the submitted From. */
export class SyntheticInboundMailbox implements InboundMailboxAdapter {
  readonly source = 'synthetic-office';
  private readonly principals = new Map<string, string>();
  private readonly waiting: VerifiedMailDelivery[] = [];

  constructor() {
    if (process.env.NODE_ENV !== 'test') throw new Error('SYNTHETIC_MAILBOX_REQUIRES_TEST_MODE');
  }

  provision(address: string) {
    if (!/^[a-z0-9._+-]+@example\.test$/i.test(address)) throw new Error('SYNTHETIC_ADDRESS_REQUIRED');
    const credential = randomBytes(32).toString('hex');
    this.principals.set(credential, address);
    return credential;
  }

  submit(credential: string, deliveryId: string, message: unknown) {
    const principal = this.principals.get(credential);
    if (!principal) throw new Error('INVALID_SYNTHETIC_MAIL_CREDENTIAL');
    this.waiting.push({ deliveryId, verifiedSender: principal, message: structuredClone(message) });
  }

  async nextDelivery() { return this.waiting[0] ?? null; }

  async acknowledge(deliveryId: string) {
    if (this.waiting[0]?.deliveryId === deliveryId) this.waiting.shift();
  }
}
