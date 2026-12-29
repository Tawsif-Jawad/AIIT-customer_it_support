/** Mail providers supply a stable delivery identifier and a verified envelope principal.
 * No HTTP route accepts these claims. Only explicitly wired transports may enqueue. */
import { createHash, randomUUID } from 'node:crypto';
import { TextDecoder } from 'node:util';
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { redactSensitiveData } from '../../../packages/shared/src/index.ts';
import { PostgresRepository } from './postgres-repository.ts';

const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const email = z.email().max(254).transform(value => value.toLowerCase());
const messageSchema = z.strictObject({
  from: email,
  subject: z.string().trim().min(5).max(100).regex(/^[^\p{Cc}]+$/u),
  text: z.string().trim().min(10).max(2000).regex(/^[^\x00-\x08\x0B\x0C\x0E-\x1F\x7F]+$/),
  automatic: z.boolean(),
  references: z.array(z.string().max(200).regex(/^<[^<>\s@]+@[^<>\s@]+>$/)).max(16).default([]),
  attachments: z.array(z.strictObject({
    name: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}\.txt$/i),
    mimeType: z.literal('text/plain'),
    base64: z.string().max(87384),
  })).max(3).default([]),
});

export interface VerifiedMailDelivery {
  deliveryId: string;
  verifiedSender: string | null;
  messageId?: string;
  message: unknown;
}
export interface InboundMailboxAdapter {
  source: string;
  nextDelivery(): Promise<VerifiedMailDelivery | null>;
  acknowledge(deliveryId: string): Promise<void>;
}
type Payload = z.infer<typeof messageSchema>;
const stagedSchema = messageSchema.extend({ source: z.string().regex(/^[a-z0-9-]{1,64}$/).optional() });

export class InboundMailProcessor {
  private readonly client: PrismaClient;
  private readonly tickets: PostgresRepository;

  constructor(client: PrismaClient) {
    this.client = client;
    this.tickets = new PostgresRepository(client);
  }

  async pollOnce(adapter: InboundMailboxAdapter) {
    const delivery = await adapter.nextDelivery();
    if (!delivery) return false;
    await this.enqueue(adapter.source, delivery);
    await adapter.acknowledge(delivery.deliveryId);
    return true;
  }

  async enqueue(source: string, delivery: VerifiedMailDelivery) {
    if (!/^[a-z0-9-]{1,64}$/.test(source) || !/^[\w.@<>-]{1,200}$/.test(delivery.deliveryId))
      throw new Error('INVALID_DELIVERY_ID');
    const id = digest(source + ':' + delivery.deliveryId);
    const threadKey = delivery.messageId && /^<[^<>\s@]+@[^<>\s@]+>$/.test(delivery.messageId) &&
      delivery.messageId.length <= 200 ? digest(source + ':' + delivery.messageId) : null;
    const parsed = messageSchema.safeParse(delivery.message);
    const principal = email.safeParse(delivery.verifiedSender);
    let reason = !parsed.success || /<\/?[a-z!][^>]*>/i.test(parsed.data.subject + '\n' + parsed.data.text) ? 'INVALID_MESSAGE'
      : !principal.success || principal.data !== parsed.data.from ? 'UNVERIFIED_SENDER'
        : parsed.data.automatic || /^(?:auto(?:matic)? reply|out of office|delivery status notification|undeliverable)\b/i.test(parsed.data.subject) ? 'AUTOMATIC_MESSAGE' : null;
    let payload: Payload | null = null;
    if (!reason && parsed.success) {
      try {
        const attachments = parsed.data.attachments.map(attachment => {
          const bytes = Buffer.from(attachment.base64, 'base64');
          if (!bytes.length || bytes.length > 65536 || bytes.toString('base64') !== attachment.base64)
            throw new Error('ATTACHMENT_ENCODING');
          const content = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
          if (/[<>\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(content) || /^(?:#!|%PDF-|MZ)/.test(content))
            throw new Error('ATTACHMENT_CONTENT');
          return { ...attachment, base64: Buffer.from(redactSensitiveData(content)).toString('base64') };
        });
        payload = { ...parsed.data, subject: redactSensitiveData(parsed.data.subject), text: redactSensitiveData(parsed.data.text), attachments };
      } catch { reason = 'ATTACHMENT_REJECTED'; }
    }
    const employees = payload ? await this.client.user.findMany({
      where: { email: { equals: payload.from, mode: 'insensitive' }, isActive: true, role: { name: 'EMPLOYEE' } },
      select: { id: true, sbuId: true }, take: 2,
    }) : [];
    const employee = employees.length === 1 ? employees[0] : null;
    const { references, ...legacyContent } = payload ?? { references: [], reason };
    // Receipts staged before threading used the same canonical content without an empty reference list.
    const fingerprint = digest(JSON.stringify(references.length ? payload : legacyContent));
    if (!reason && !employee) reason = 'UNKNOWN_SENDER';
    const state = reason ? 'QUARANTINED' : 'PENDING';
    const [receipt] = await this.client.$queryRaw<{ id: string; digest: string; state: string }[]>`
      INSERT INTO "InboundMail" (id, digest, payload, state, reason, "senderId", "senderSbuId", "threadKey")
      VALUES (${id}, ${fingerprint}, ${!reason && payload ? JSON.stringify({ ...payload, source }) : null}::jsonb, ${state}, ${reason}, ${employee?.id ?? null}, ${employee?.sbuId ?? null}, ${reason ? null : threadKey})
      ON CONFLICT (id) DO UPDATE SET id = EXCLUDED.id
      RETURNING id, digest, state`;
    if (receipt.digest !== fingerprint) throw new Error('DELIVERY_ID_CONFLICT');
    return receipt.state;
  }

  async processOne() {
    let claim: { id: string; payload: unknown; attempts: number; senderId: string; senderSbuId: string } | undefined;
    try {
      return await this.client.$transaction(async tx => {
        [claim] = await tx.$queryRaw<NonNullable<typeof claim>[]>`
          SELECT id, payload, attempts, "senderId", "senderSbuId" FROM "InboundMail" WHERE state = 'PENDING'
          AND "availableAt" <= statement_timestamp()
          ORDER BY "availableAt", id FOR UPDATE SKIP LOCKED LIMIT 1`;
        if (!claim) return null;
        const payload = stagedSchema.parse(claim.payload);
        const employee = await tx.user.findFirst({
          where: { id: claim.senderId, sbuId: claim.senderSbuId, email: { equals: payload.from, mode: 'insensitive' },
            isActive: true, role: { name: 'EMPLOYEE' } },
          select: { id: true, sbuId: true },
        });
        const reference = /\b(?:REQ|INC)-\d{4}-\d+\b/g;
        const refs = [...new Set(payload.subject.match(reference) ?? [])];
        const threadIds = new Set<string>();
        if (payload.source && payload.references.length) {
          const keys = payload.references.map(value => digest(payload.source + ':' + value));
          const prior = await tx.$queryRaw<{ ticketId: string }[]>`
            SELECT "ticketId" FROM "InboundMail" WHERE (id = ANY(${keys}::text[]) OR "threadKey" = ANY(${keys}::text[]))
            AND state = 'APPLIED' AND "ticketId" IS NOT NULL`;
          for (const row of prior) threadIds.add(row.ticketId);
          if (payload.source === 'synthetic-smtp') {
            for (const value of payload.references) {
              const jobId = /^<([\w-]{1,128})@example\.test>$/.exec(value)?.[1];
              if (!jobId) continue;
              const job = await tx.notificationJob.findUnique({
                where: { id: jobId }, include: { notification: { select: { ticketId: true, recipientId: true } } },
              });
              if (job?.state === 'SENT' && job.notification.ticketId && job.notification.recipientId === employee?.id) {
                threadIds.add(job.notification.ticketId);
              }
            }
          }
        }
        const byNumber = refs.length === 1 ? await tx.ticket.findUnique({ where: { ticketNumber: refs[0] } }) : null;
        if (byNumber) threadIds.add(byNumber.id);
        const reply = threadIds.size === 1 ? await tx.ticket.findUnique({ where: { id: [...threadIds][0] } }) : null;
        const invalidThread = refs.length > 1 || (refs.length === 1 && !byNumber) || threadIds.size > 1;
        const replyExpected = refs.length || payload.references.length || /^(?:re|fw|fwd):/i.test(payload.subject);
        const reason = !employee ? 'SENDER_BINDING_CHANGED'
          : invalidThread || (replyExpected && (!reply || reply.requesterId !== employee.id ||
            reply.sbuId !== employee.sbuId || reply.status === 'CLOSED')) ? 'INVALID_REPLY' : null;
        if (!employee || reason) {
          await tx.$executeRaw`UPDATE "InboundMail" SET state='QUARANTINED', reason=${reason}, payload=NULL WHERE id=${claim.id}`;
          return 'QUARANTINED';
        }
        const evidence = payload.subject + ' ' + payload.text;
        const wired = /\bwired ethernet\b/i.test(evidence);
        const wifi = /\bcorporate wi-fi\b/i.test(evidence);
        const network = wired !== wifi && /\b(?:DNS|connectivity|network)\b|ডিএনএস/i.test(evidence);
        const ticket = reply ?? await this.tickets.createMailboxTicket(tx, employee.id, {
          serviceCategoryId: network ? 'cat-internet-conn' : 'cat-hardware-incident',
          title: payload.subject, description: payload.text, severity: 'LOW',
          customFormPayload: network
            ? { connectionType: wired ? 'Wired Ethernet' : 'Corporate Wi-Fi', floorLocation: 'Not provided by email' }
            : { impactedSystems: 'Reported by verified employee email', sbuWideImpact: false },
        });
        if (reply) await this.tickets.addMailboxReply(tx, employee.id, ticket.id, payload.text);
        for (const attachment of payload.attachments) {
          const bytes = Buffer.from(attachment.base64, 'base64');
          const sha256 = digest(bytes);
          if (!await tx.ticketAttachment.findFirst({ where: { ticketId: ticket.id, fileName: attachment.name, sha256 } })) {
            await tx.ticketAttachment.create({ data: {
              id: randomUUID(), ticketId: ticket.id, uploaderId: employee.id, fileName: attachment.name,
              mimeType: 'text/plain', sizeBytes: bytes.length, contentBase64: attachment.base64, sha256,
            } });
          }
        }
        await tx.$executeRaw`UPDATE "InboundMail" SET state='APPLIED', "ticketId"=${ticket.id}, payload=NULL, reason=NULL WHERE id=${claim.id}`;
        return 'APPLIED';
      }, { isolationLevel: 'Serializable' });
    } catch (error) {
      if (!claim) throw error;
      const attempts = claim.attempts + 1;
      const state = attempts === 3 ? 'FAILED' : 'PENDING';
      await this.client.$executeRaw`
        UPDATE "InboundMail" SET attempts=${attempts}, state=${state}, reason='PROCESSING_FAILURE',
        "availableAt"=statement_timestamp()+${attempts * 5}*interval '1 second'
        WHERE id=${claim.id} AND state='PENDING' AND attempts=${claim.attempts}`;
      return 'RETRY_OR_FAILED';
    }
  }
}
