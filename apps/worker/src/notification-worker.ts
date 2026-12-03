import type { Prisma, PrismaClient } from '@prisma/client';
import type { EmailDeliveryOutcome, EmailTransportAdapter } from '../../../packages/connectors/src/index.ts';
import { PostgresOutbox } from '../../api/src/postgres-outbox.ts';
import crypto from 'node:crypto';

export class NotificationWorker {
  private readonly outbox: PostgresOutbox;
  private readonly client: PrismaClient;
  private readonly transport: Pick<EmailTransportAdapter, 'sendEmail' | 'reconcileEmail'> | null;

  constructor(
    client: PrismaClient,
    transport: Pick<EmailTransportAdapter, 'sendEmail' | 'reconcileEmail'> | null,
  ) {
    this.client = client;
    this.transport = transport;
    this.outbox = new PostgresOutbox(client);
  }

  async runOnce(): Promise<boolean> {
    if (await this.processSlaOnce()) return true;
    const job = await this.outbox.claim();
    if (!job?.leaseToken) {
      const pending = await this.outbox.claimReconciliation();
      if (!pending?.leaseToken) return false;
      const message = await this.messageFor(pending);
      let verified = false;
      try {
        verified = await this.transport?.reconcileEmail?.(message) === true;
      } catch {
        // An unavailable receipt witness proves neither acceptance nor rejection.
      }
      await this.outbox.settleEmail(pending.id, pending.leaseToken, verified ? 'verified' : 'referred_to_it');
      return true;
    }

    const notice = await this.client.notification.findUniqueOrThrow({ where: { id: job.notificationId } });
    if (notice.channel !== 'EMAIL_AND_IN_APP') {
      await this.outbox.complete(job.id, job.leaseToken);
      return true;
    }
    if (!this.transport) {
      await this.outbox.complete(job.id, job.leaseToken, true);
      return true;
    }
    const message = this.emailMessage(job.id, notice);
    await this.outbox.beginDispatch(job.id, job.leaseToken);
    let outcome: EmailDeliveryOutcome = 'unknown';
    try {
      const result = await this.transport.sendEmail(message);
      outcome = result.outcome ?? (result.delivered ? 'accepted' : 'unknown');
    } catch {
      // Unclassified transport failure after dispatch cannot be retried safely.
    }
    await this.outbox.settleEmail(job.id, job.leaseToken, outcome);
    return true;
  }

  private async messageFor(job: { id: string; notificationId: string }) {
    const notice = await this.client.notification.findUniqueOrThrow({ where: { id: job.notificationId } });
    return this.emailMessage(job.id, notice);
  }

  private emailMessage(id: string, notice: {recipientEmail:string;subject:string;body:string;ticketId:string|null}) {
    return {deliveryId:id,to:notice.recipientEmail,subject:notice.subject,textBody:notice.body,ticketNumber:notice.ticketId??undefined};
  }

  async processSlaOnce(): Promise<boolean> {
    const now = new Date();
    const eligible: Prisma.TicketWhereInput = {
      slaEscalatedAt: null,
      slaBreached: false,
      status: { notIn: ['CLOSED', 'RESOLVED_PENDING_CONFIRMATION'] },
      slaResolutionDueAt: { lt: now },
    };
    const ticket = await this.client.ticket.findFirst({
      where: eligible,
      orderBy: [{ slaResolutionDueAt: 'asc' }, { id: 'asc' }],
    });
    if (!ticket) return false;
    const jobKey = { ticketId_breachType: { ticketId: ticket.id, breachType: 'RESOLUTION' } };
    const existing = await this.client.slaJob.findUnique({ where: jobKey });
    if (existing?.state === 'COMPLETED') return false;
    return this.client.$transaction(async tx => {
      const claimed = await tx.ticket.updateMany({
        where: { ...eligible, id: ticket.id, version: ticket.version },
        data: {
          slaBreached: true,
          slaBreachedAt: now,
          slaEscalatedAt: now,
          status: 'ESCALATED_TO_CTO',
          version: { increment: 1 },
        },
      });
      if (claimed.count === 0) return false;
      await tx.slaJob.upsert({
        where: jobKey,
        create: { id: crypto.randomUUID(), ticketId: ticket.id, breachType: 'RESOLUTION', state: 'COMPLETED', processedAt: now },
        update: { state: 'COMPLETED', processedAt: now, leaseUntil: null, leaseToken: null, lastError: null },
      });
      await tx.ticketEvent.create({
        data: {
          id: crypto.randomUUID(),
          ticketId: ticket.id,
          eventType: 'SLA_RESOLUTION_BREACH_ESCALATION',
          fromStatus: ticket.status,
          toStatus: 'ESCALATED_TO_CTO',
          metadata: { source: 'durable-sla-worker', duplicatePrevented: true },
          createdAt: now,
        },
      });
      await tx.auditLog.create({
        data: {
          sbuId: ticket.sbuId,
          action: 'SLA_RESOLUTION_BREACH_ESCALATION',
          resource: 'Ticket',
          resourceId: ticket.id,
          details: { source: 'durable-sla-worker' },
          createdAt: now,
        },
      });
      const recipient = await tx.user.findFirst({
        where: { role: { name: 'CTO' }, isActive: true },
        orderBy: { id: 'asc' },
      });
      if (recipient) {
        await tx.notification.create({
          data: {
            id: crypto.randomUUID(),
            ticketId: ticket.id,
            recipientId: recipient.id,
            recipientEmail: recipient.email,
            channel: this.transport ? 'EMAIL_AND_IN_APP' : 'IN_APP_ONLY',
            subject: `[${ticket.ticketNumber}] ${recipient.preferredLanguage === 'bn' ? 'সহায়তায় দেরি হচ্ছে' : 'Support is taking longer than expected'}`,
            body: recipient.preferredLanguage === 'bn'
              ? `সহায়তার অনুরোধ ${ticket.ticketNumber} সমাধানে দেরি হচ্ছে। অনুরোধটি সিটিওর পর্যালোচনার জন্য পাঠানো হয়েছে।`
              : `Support request ${ticket.ticketNumber} is taking longer than its support time target and has been sent to the CTO for review.`,
            status: this.transport ? 'QUEUED' : 'SENT',
            createdAt: now,
            ...(this.transport ? { job: { create: { id: crypto.randomUUID() } } } : {}),
          },
        });
      }
      return true;
    });
  }
}
