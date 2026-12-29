/** Durable claims, dispatch fencing and settlement. No network transport. */
import crypto from "node:crypto";
import type { Prisma, PrismaClient, NotificationJob } from "@prisma/client";
import { RepositoryError } from "./postgres-repository.ts";
import type { EmailDeliveryOutcome } from '../../../packages/connectors/src/index.ts';
export interface NotificationOutbox {
  claim(leaseMilliseconds?: number): Promise<NotificationJob | null>;
  complete(id: string, token: string): Promise<void>;
  retry(id: string, token: string): Promise<void>;
}
export class PostgresOutbox implements NotificationOutbox {
  private client: PrismaClient;
  constructor(client: PrismaClient) {
    this.client = client;
  }
  async claim(leaseMilliseconds = 30000): Promise<NotificationJob | null> {
    if (
      !Number.isInteger(leaseMilliseconds) ||
      leaseMilliseconds < 100 ||
      leaseMilliseconds > 300000
    )
      throw new RepositoryError("VALIDATION_ERROR");
    const token = crypto.randomUUID();
    return this.client.$transaction(async (tx) => {
      const uncertain = await tx.$queryRaw<NotificationJob[]>`WITH expired AS (
        SELECT id FROM "NotificationJob" WHERE state IN ('DISPATCHING','RECONCILING')
        AND "leaseUntil"<=statement_timestamp() ORDER BY "leaseUntil", id LIMIT 32 FOR UPDATE SKIP LOCKED
      ) UPDATE "NotificationJob" j
      SET state=CASE WHEN j.state='RECONCILING' THEN 'REFERRED_TO_IT' ELSE 'DELIVERY_UNKNOWN' END,
        "leaseToken"=NULL, "leaseUntil"=NULL, "lastError"='SMTP_OUTCOME_UNKNOWN'
      FROM expired e WHERE j.id=e.id RETURNING j.*`;
      for (const job of uncertain) {
        await tx.notification.update({where:{id:job.notificationId},data:{status:'PROCESSING',errorDetails:'SMTP_OUTCOME_UNKNOWN'}});
        await this.audit(tx,job,job.state);
      }
      // Expired final attempts are retained as FAILED, never reclaimed forever.
      const exhausted = await tx.$queryRaw<
        { id: string; notificationId: string; attempts: number }[]
      >`WITH expired AS (
        SELECT id FROM "NotificationJob"
        WHERE state='PROCESSING' AND "leaseUntil"<=statement_timestamp() AND attempts>="maxAttempts"
        ORDER BY "leaseUntil", id LIMIT 32 FOR UPDATE SKIP LOCKED
      ) UPDATE "NotificationJob" j
      SET state='FAILED', "leaseToken"=NULL, "leaseUntil"=NULL, "lastError"='LEASE_EXHAUSTED'
      FROM expired e WHERE j.id=e.id RETURNING j.id, j."notificationId", j.attempts`;
      if (exhausted.length) {
        await tx.notification.updateMany({
          where: { id: { in: exhausted.map((job) => job.notificationId) } },
          data: { status: "FAILED", errorDetails: "LEASE_EXHAUSTED" },
        });
        await tx.auditLog.createMany({
          data: exhausted.map(job => ({
            action: "NOTIFICATION_DELIVERY_EXHAUSTED",
            resource: "NotificationJob",
            resourceId: job.id,
            details: { notificationId: job.notificationId, attempts: job.attempts, code: "LEASE_EXHAUSTED" },
          })),
        });
      }
      const jobs = await tx.$queryRaw<NotificationJob[]>`WITH candidate AS (
        SELECT id FROM "NotificationJob" WHERE attempts<"maxAttempts" AND
        ((state='QUEUED' AND "availableAt"<=statement_timestamp()) OR (state='PROCESSING' AND "leaseUntil"<=statement_timestamp()))
        ORDER BY "availableAt", id FOR UPDATE SKIP LOCKED LIMIT 1
      ) UPDATE "NotificationJob" j SET state='PROCESSING', attempts=attempts+1,
      "leaseToken"=${token}, "leaseUntil"=clock_timestamp()+${leaseMilliseconds}*interval '1 millisecond'
      FROM candidate c WHERE j.id=c.id RETURNING j.*`;
      return jobs[0] || null;
    });
  }
  private async audit(tx: Prisma.TransactionClient, job: NotificationJob, outcome: string) {
    const notice = await tx.notification.findUniqueOrThrow({
      where: { id: job.notificationId }, select: { recipient: { select: { sbuId: true } } },
    });
    await tx.auditLog.create({data:{
      action:'NOTIFICATION_EMAIL_'+outcome.toUpperCase(), resource:'NotificationJob', resourceId:job.id,
      sbuId:notice.recipient.sbuId, details:{notificationId:job.notificationId,attempt:job.attempts},
    }});
  }

  async beginDispatch(id: string, token: string) {
    await this.client.$transaction(async tx => {
      const [job] = await tx.$queryRaw<NotificationJob[]>`UPDATE "NotificationJob"
        SET state='DISPATCHING' WHERE id=${id} AND state='PROCESSING' AND "leaseToken"=${token}
        AND "leaseUntil">clock_timestamp() RETURNING *`;
      if (!job) throw new RepositoryError('LEASE_LOST');
      await this.audit(tx,job,'dispatching');
    });
  }

  async claimReconciliation() {
    return this.client.$transaction(async tx => {
      const token=crypto.randomUUID();
      const [job]=await tx.$queryRaw<NotificationJob[]>`WITH candidate AS (
        SELECT id FROM "NotificationJob" WHERE state='DELIVERY_UNKNOWN'
        ORDER BY "availableAt",id LIMIT 1 FOR UPDATE SKIP LOCKED
      ) UPDATE "NotificationJob" j SET state='RECONCILING', "leaseToken"=${token},
        "leaseUntil"=clock_timestamp()+interval '30 seconds'
      FROM candidate c WHERE j.id=c.id RETURNING j.*`;
      if (job) await this.audit(tx,job,'reconciling');
      return job;
    });
  }

  async settleEmail(id: string, token: string, outcome: EmailDeliveryOutcome | 'referred_to_it') {
    await this.client.$transaction(async tx => {
      const [job]=await tx.$queryRaw<NotificationJob[]>`SELECT * FROM "NotificationJob"
        WHERE id=${id} AND state IN ('DISPATCHING','RECONCILING') AND "leaseToken"=${token} FOR UPDATE`;
      if (!job) throw new RepositoryError('LEASE_LOST');
      const [lease]=await tx.$queryRaw<{ valid: boolean }[]>`SELECT "leaseUntil">clock_timestamp() AS valid FROM "NotificationJob" WHERE id=${id}`;
      if (!lease?.valid) throw new RepositoryError('LEASE_LOST');
      const accepted=outcome==='accepted'||outcome==='verified';
      const queued=outcome==='temporary_rejection'&&job.attempts<job.maxAttempts;
      const uncertain=outcome==='unknown'||outcome==='referred_to_it';
      const state=accepted?'SENT':queued?'QUEUED':uncertain?(outcome==='unknown'?'DELIVERY_UNKNOWN':'REFERRED_TO_IT'):'FAILED';
      const code=accepted?null:uncertain?'SMTP_OUTCOME_UNKNOWN':outcome.toUpperCase();
      await tx.notificationJob.update({where:{id},data:{state,lastError:code,leaseToken:null,leaseUntil:null,
        availableAt:new Date(Date.now()+Math.min(3600000,1000*2**job.attempts)),
      }});
      await tx.notification.update({where:{id:job.notificationId},data:{
        status:accepted?'SENT':queued?'QUEUED':uncertain?'PROCESSING':'FAILED',
        sentAt:accepted?new Date():null,errorDetails:code,
      }});
      await this.audit(tx,job,outcome);
    });
  }
  async complete(id: string, token: string, portalOnly = false) {
    await this.finish(id, token, true, portalOnly);
  }
  async retry(id: string, token: string) {
    await this.finish(id, token, false);
  }
  private async finish(id: string, token: string, success: boolean, portalOnly = false) {
    await this.client.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        NotificationJob[]
      >`SELECT * FROM "NotificationJob" WHERE id=${id} AND state='PROCESSING' AND "leaseToken"=${token} FOR UPDATE`;
      const job = rows[0];
      if (!job) throw new RepositoryError("LEASE_LOST");
      // Lock acquisition may outlast the lease. PostgreSQL now() is the
      // transaction-start time, so validate wall-clock expiry after locking.
      const [lease] = await tx.$queryRaw<{ valid: boolean }[]>`
        SELECT "leaseUntil" > clock_timestamp() AS valid
        FROM "NotificationJob" WHERE id=${id}`;
      if (!lease?.valid) throw new RepositoryError("LEASE_LOST");
      const state = success
        ? "SENT"
        : job.attempts >= job.maxAttempts
          ? "FAILED"
          : "QUEUED";
      await tx.notificationJob.update({
        where: { id },
        data: {
          state,
          leaseToken: null,
          leaseUntil: null,
          lastError: success ? null : "DELIVERY_FAILED",
          availableAt: new Date(
            Date.now() + Math.min(3600000, 1000 * 2 ** job.attempts),
          ),
        },
      });
      if (portalOnly) await this.audit(tx, job, "disabled_by_policy");
      if (state === "FAILED") {
        await tx.auditLog.create({
          data: {
            action: "NOTIFICATION_DELIVERY_EXHAUSTED",
            resource: "NotificationJob",
            resourceId: job.id,
            details: { notificationId: job.notificationId, attempts: job.attempts, code: "DELIVERY_FAILED" },
          },
        });
      }
      await tx.notification.update({
        where: { id: job.notificationId },
        data: {
          ...(portalOnly ? { channel: "IN_APP_ONLY" as const } : {}),
          status: success ? "SENT" : state === "FAILED" ? "FAILED" : "QUEUED",
          sentAt: success ? new Date() : null,
          errorDetails: success ? null : "DELIVERY_FAILED",
        },
      });
    });
  }
}
