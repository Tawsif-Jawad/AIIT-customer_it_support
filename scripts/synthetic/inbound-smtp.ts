import { randomBytes } from 'node:crypto';
import { normalizeInboundMime } from '../../apps/api/src/inbound-mime.ts';
import type { InboundMailProcessor } from '../../apps/api/src/inbound-mail.ts';
import { rehearsalCertificate, startRehearsalSink } from '../../tests/support/staging-transport.ts';

const mailbox = 'support@example.test';

export async function startSyntheticInboundSmtp(dir: string, processor: InboundMailProcessor, sender: string) {
  if (process.env.NODE_ENV !== 'test' || !/^[a-z0-9._+-]+@example\.test$/.test(sender))
    throw Error('SYNTHETIC_SMTP_SCOPE_REQUIRED');
  const auth = { user: sender, pass: randomBytes(32).toString('hex') };
  const certificate = rehearsalCertificate(dir);
  const sink = await startRehearsalSink(certificate, { auth, intake: {
    sender, recipient: mailbox,
    async persist(raw) {
      let delivery: Awaited<ReturnType<typeof normalizeInboundMime>>;
      try { delivery = await normalizeInboundMime(Buffer.from(raw.replace(/^\.\./gm, '.'), 'latin1'), sender); } catch { return false; }
      await processor.enqueue('synthetic-smtp', delivery);
      return true;
    },
  } });
  return { port: sink.port, close: sink.close, recipient: mailbox, auth, ca: certificate.cert };
}
