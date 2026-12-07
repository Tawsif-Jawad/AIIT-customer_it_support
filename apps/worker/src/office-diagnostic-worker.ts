import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { livingEmployee } from '../../api/src/socc-enterprise.ts';
import { diagnoseOffice, officeDiagnosticOperation } from '../../api/src/socc-reasoning.ts';
import { diagnoseWorkstation } from '../../api/src/socc-system-health.ts';

const maxAttempts = 3;

export class OfficeDiagnosticWorker {
  private readonly client: PrismaClient;
  private readonly diagnose: typeof diagnoseOffice;
  private readonly workstation: typeof diagnoseWorkstation;

  constructor(client: PrismaClient, diagnose = diagnoseOffice, workstation = diagnoseWorkstation) {
    this.client = client;
    this.diagnose = diagnose;
    this.workstation = workstation;
  }

  async runOnce() {
    if (process.env.AIIT_SOCC_ASYNC_DIAGNOSTICS !== '1') return false;
    const lease = randomUUID();
    const [job] = await this.client.$queryRaw<{id: string; ticketId: string; attempts: number}[]>`
      WITH next_job AS (
        SELECT id FROM "OfficeDiagnosticJob"
        WHERE ("state" = 'PENDING' OR ("state" = 'RUNNING' AND "leaseUntil" <= now()))
          AND "nextAt" <= now()
        ORDER BY "createdAt", id LIMIT 1 FOR UPDATE SKIP LOCKED
      )
      UPDATE "OfficeDiagnosticJob" job
      SET "state" = 'RUNNING', "lease" = ${lease}, "leaseUntil" = now() + interval '20 seconds',
        "attempts" = job."attempts" + 1
      FROM next_job WHERE job.id = next_job.id
      RETURNING job.id, job."ticketId", job."attempts"
    `;
    if (!job) return false;

    const ticket = await this.client.ticket.findUnique({
      where:{id:job.ticketId}, include:{requester:{select:{id:true,email:true,isActive:true,sbuId:true,preferredLanguage:true,role:{select:{name:true}}}}},
    });
    const owner = ticket?.requester;
    const employee = owner?.isActive && owner.role.name === 'EMPLOYEE' && owner.sbuId === ticket?.sbuId
      ? livingEmployee(owner.id,owner.email) : null;
    const operation = ticket && officeDiagnosticOperation(ticket.serviceCategoryId);
    const endpoint = ticket?.serviceCategoryId === 'cat-socc-endpoint-health';
    const eligible = !!employee && !!ticket && ticket.status === 'ASSIGNED_TO_IT' && (!!operation || endpoint);
    const result = eligible && job.attempts <= maxAttempts
      ? operation ? await this.diagnose(operation,employee!) : await this.workstation(employee!)
      : null;

    await this.client.$transaction(async tx => {
      const current = await tx.ticket.findUnique({where:{id:job.ticketId}});
      const currentOwner = owner && await tx.user.findUnique({where:{id:owner.id},
        select:{isActive:true,sbuId:true,email:true,role:{select:{name:true}}}});
      const sameScope = eligible && current?.status === 'ASSIGNED_TO_IT' &&
        current.version === ticket.version && currentOwner?.isActive && currentOwner.email === owner?.email &&
        currentOwner.role.name === 'EMPLOYEE' && currentOwner.sbuId === current.sbuId;
      const age = result?.state === 'measured' ? Date.now() - Date.parse(result.measuredAt) : NaN;
      const measured = result?.state === 'measured' && age >= -2000 && age <= 30_000;
      const retry = sameScope && !measured && job.attempts < maxAttempts;
      const state = !sameScope ? 'CANCELLED' : retry ? 'PENDING' : measured ? 'COMPLETED' : 'FAILED';
      const updated = await tx.officeDiagnosticJob.updateMany({
        where:{id:job.id,state:'RUNNING',lease,leaseUntil:{gt:new Date()}},
        data:{state,lease:null,leaseUntil:null,nextAt:new Date(Date.now() + 1000 * job.attempts)},
      });
      if (!updated.count || retry || !sameScope) return;
      const bn = ticket.requester.preferredLanguage === 'bn';
      const aiSuggestedFix = measured
        ? bn ? 'এআইআইটি পরীক্ষার ফল আইটি সাপোর্টে পাঠিয়েছে।' : 'AIIT sent the diagnostic results to IT Support.'
        : bn ? 'এআইআইটি পরীক্ষা শেষ করতে পারেনি। আইটি সাপোর্ট অনুরোধটি দেখবে।'
          : 'AIIT could not complete the checks. IT Support will review your request.';
      await tx.ticket.update({where:{id:current.id,version:current.version},
        data:{aiSuggestedFix,version:{increment:1}}});
      await tx.ticketEvent.create({data:{ticketId:current.id,eventType:'SOCC_OFFICE_DIAGNOSTICS',
        fromStatus:current.status,toStatus:current.status,actorName:'Office Diagnostic Worker',
        metadata:{...(measured ? result : {state:'unavailable'}),jobId:job.id} as Prisma.InputJsonObject}});
    },{isolationLevel:'Serializable'});
    return true;
  }
}
