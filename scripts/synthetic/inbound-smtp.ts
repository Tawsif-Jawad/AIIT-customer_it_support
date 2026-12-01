import { randomBytes } from 'node:crypto';
import type { InboundMailProcessor } from '../../apps/api/src/inbound-mail.ts';
import { rehearsalCertificate, startRehearsalSink } from '../../tests/support/staging-transport.ts';

const mailbox = 'support@example.test';

function plainDelivery(raw: string, sender: string) {
  const split = raw.indexOf('\r\n\r\n');
  if (split < 0 || split > 8192) throw Error('MALFORMED_SYNTHETIC_MAIL');
  const headers = new Map<string, string>();
  for (const entry of raw.slice(0, split).split('\r\n')) {
    const match = /^([\w-]+):[ \t]*(.*)$/.exec(entry);
    if (!match || headers.has(match[1].toLowerCase())) throw Error('MALFORMED_SYNTHETIC_HEADERS');
    headers.set(match[1].toLowerCase(), match[2]);
  }
  const deliveryId = headers.get('message-id');
  if (!deliveryId || !/^<[\w.-]+@example\.test>$/.test(deliveryId)) throw Error('INVALID_SYNTHETIC_MESSAGE_ID');
  const media = headers.get('content-type')?.toLowerCase() ?? 'text/plain';
  const encoding = headers.get('content-transfer-encoding')?.toLowerCase() ?? '7bit';
  const plain = /^text\/plain(?:;\s*charset="?utf-8"?)?$/.test(media) && ['7bit', '8bit'].includes(encoding);
  return { deliveryId, verifiedSender: sender, message: plain ? {
    from: headers.get('from')?.replace(/^<([^<>]+)>$/, '$1'),
    subject: headers.get('subject'),
    text: raw.slice(split + 4).replace(/^\.\./gm, '.'),
    automatic: (headers.get('auto-submitted') ?? 'no').toLowerCase() !== 'no',
  } : null };
}

/** Narrow loopback submission fixture. Production MIME processing belongs to the chosen provider. */
export async function startSyntheticInboundSmtp(dir: string, processor: InboundMailProcessor, sender: string) {
  if (process.env.NODE_ENV !== 'test' || !/^[a-z0-9._+-]+@example\.test$/.test(sender))
    throw Error('SYNTHETIC_SMTP_SCOPE_REQUIRED');
  const auth = { user: sender, pass: randomBytes(32).toString('hex') };
  const certificate = rehearsalCertificate(dir);
  const sink = await startRehearsalSink(certificate, { auth, intake: {
    sender, recipient: mailbox,
    async persist(raw) {
      let delivery: ReturnType<typeof plainDelivery>;
      try { delivery = plainDelivery(raw, sender); } catch { return false; }
      await processor.enqueue('synthetic-smtp', delivery);
      return true;
    },
  } });
  return { port: sink.port, close: sink.close, recipient: mailbox, auth, ca: certificate.cert };
}
