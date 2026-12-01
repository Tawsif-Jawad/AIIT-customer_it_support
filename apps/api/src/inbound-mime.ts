import { createHash } from 'node:crypto';
import { convert } from 'html-to-text';
import { simpleParser } from 'mailparser';
import type { VerifiedMailDelivery } from './inbound-mail.ts';

const identifier = /^<[^<>\s@]+@[^<>\s@]+>$/;

/** Normalizes bytes only. Identity and delivery ID come from the transport. */
export async function normalizeInboundMime(raw: Buffer, verifiedSender: string | null, stableId?: string): Promise<VerifiedMailDelivery> {
  if (raw.length > 320 * 1024 || !raw.includes(Buffer.from('\r\n\r\n'))) throw Error('INVALID_MIME_ENVELOPE');
  const message = await simpleParser(raw, {
    skipHtmlToText: true, skipTextToHtml: true, skipImageLinks: true,
  });
  const messageId = message.messageId && message.messageId.length <= 200 && identifier.test(message.messageId)
    ? message.messageId : undefined;
  const deliveryId = stableId ?? (messageId && (/^[\w.@<>-]+$/.test(messageId) ? messageId
    : 'rfc-' + createHash('sha256').update(messageId).digest('hex')));
  if (!deliveryId || deliveryId.length > 200) throw Error('INVALID_MIME_DELIVERY_ID');
  const badHeader = ['from', 'subject', 'message-id', 'in-reply-to', 'references', 'auto-submitted']
    .some(name => message.headerLines.filter(line => line.key === name).length > 1);
  const from = message.from?.value;
  const references = [
    message.inReplyTo,
    ...(Array.isArray(message.references) ? message.references : [message.references]),
  ].filter((value): value is string => value !== undefined);
  const contentType = message.headers.get('content-type');
  const report = typeof contentType === 'object' && contentType !== null && 'value' in contentType &&
    contentType.value === 'multipart/report';
  const html = message.html;
  const text = message.text?.trim() || (html && html.length <= 64 * 1024 ? convert(html, {
    limits: { maxDepth: 200 },
    selectors: [
      { selector: 'a', options: { ignoreHref: true } },
      ...['img', 'script', 'style', 'iframe', 'object'].map(selector => ({ selector, format: 'skip' })),
    ],
  }).trim() : undefined);
  const invalid = badHeader || from?.length !== 1 ||
    references.length > 16 || references.some(value => value.length > 200 || !identifier.test(value)) ||
    message.attachments.length > 3 || message.attachments.some(part => part.content.length > 65536);
  return { deliveryId, verifiedSender, ...(messageId ? { messageId } : {}), message: invalid ? null : {
    from: from[0].address, subject: message.subject,
    text,
    automatic: String(message.headers.get('auto-submitted') ?? 'no').toLowerCase() !== 'no' ||
      report,
    references: [...new Set(references)],
    attachments: message.attachments.map(part => ({
      name: part.filename, mimeType: part.contentType, base64: part.content.toString('base64'),
    })),
  } };
}
