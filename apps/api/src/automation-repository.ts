import { privilegedDefinition, privilegedRunbookIds, type SyntheticMailboxFixture } from '../../../packages/shared/src/synthetic-mailbox.ts';
import type { SyntheticUnlockFixture } from '../../../packages/shared/src/synthetic-unlock.ts';
import { SyntheticUnlockExecution } from './synthetic-unlock-execution.ts';
import { randomUUID } from 'node:crypto';
import type { Prisma, AutomationRun, PrismaClient } from '@prisma/client';
import { validateStatusTransition } from '../../../packages/shared/src/index.ts';
import { classifyNetworkObservation, type NetworkOutcome } from '../../../packages/shared/src/network-automation-contract.ts';
import {
  networkRunbook, NETWORK_POLICY_VERSION, sameNetworkTarget, validateNetworkEvidence,
  type SyntheticNetworkFixture, type SyntheticNetworkEvidence, type NetworkSymptom,
} from '../../../packages/shared/src/synthetic-network.ts';

import { resolveRunbook } from '../../../packages/shared/src/automation-runbooks.ts';
import { outlookGuidance, type OutlookResult } from './outlook-guidance.ts';

import { classifyPrinterObservation, printerSymptom, printerTarget, validatePrinterEvidence, type SyntheticPrinterEvidence, type PrinterFault } from '../../../packages/shared/src/synthetic-printer.ts';

type Tx = Prisma.TransactionClient;
export type AutomationOutcome = NetworkOutcome | PrinterFault | 'PRINTER_HEALTHY' | 'PRINTER_RECOVERED' | OutlookResult['outcome'] | 'EXECUTION_FAILED' | 'RECOVERED' | 'LEASE_EXHAUSTED' | 'POLICY_DENIED' | 'CANCELLED';
export type ObservationResult = { evidence: SyntheticNetworkEvidence } | { printer: SyntheticPrinterEvidence } | { outlook: OutlookResult } | { failure: 'TIMEOUT' | 'SIMULATOR_UNAVAILABLE' | 'EXECUTION_FAILED' | 'UNKNOWN' };
export type AutomationAdmission = { ticketId: string; requesterId: string; sbuId: string; runbookId: string; runbookVersion: string; approvalId?: string; symptom: NetworkSymptom | null };
const liveStates = ['QUEUED', 'RETRY_PENDING'];
const guidance: Record<AutomationOutcome, string> = {
  EXECUTION_FAILED: 'Synthetic Outlook guidance could not be retrieved. IT will review the request.',
  GUIDANCE_DELIVERED: 'Outlook guidance was provided. Try the instructions and tell us whether they helped.',
  KNOWLEDGE_UNAVAILABLE: 'Approved Outlook guidance is unavailable for this issue. IT will review the request.',
  OUTLOOK_UNSUPPORTED: 'This Outlook issue needs IT review.',
  PRINTER_HEALTHY: 'The synthetic printer and queue are available. IT will review the reported issue.',
  PRINTER_UNAVAILABLE: 'The synthetic printer is unavailable. IT will review the incident.',
  PRINT_QUEUE_UNAVAILABLE: 'The synthetic printer responded, but its print queue is unavailable. IT will review the incident.',
  PRINTER_RECOVERED: 'The observed synthetic printer or queue fault cleared. Tell us whether printing works for you.',
  HEALTHY: 'The synthetic gateway and DNS responded. IT will investigate the reported issue.',
  DNS_FAILURE: 'The synthetic gateway responded, but DNS failed. IT should review the resolver.',
  GATEWAY_FAILURE: 'The synthetic gateway did not respond. IT should review the affected segment.',
  RECOVERED: 'The previously observed synthetic fault cleared. Confirm whether connectivity has recovered for you.',
  TIMEOUT: 'The synthetic diagnostic timed out. IT will review the request.',
  SIMULATOR_UNAVAILABLE: 'The synthetic diagnostic was unavailable. IT will review the request.',
  UNKNOWN: 'The synthetic diagnostic could not verify the reported condition. IT will review the request.',
  LEASE_EXHAUSTED: 'The diagnostic was interrupted and exhausted its execution budget. IT will review the request.',
  POLICY_DENIED: 'The diagnostic could not proceed under the current policy. IT will review the request.',
  CANCELLED: 'The diagnostic was cancelled. IT will review the request.',
};

export const runSummary = {
  id: true, ticketId: true, state: true, outcome: true, guidance: true,
  runbookId: true, runbookVersion: true, createdAt: true, finishedAt: true,
  executionAuthorization: { select: { receipt: true } },
  steps: {
    orderBy: { number: 'asc' as const },
    select: { number: true, state: true, outcome: true, evidence: true, startedAt: true, finishedAt: true },
  },
} satisfies Prisma.AutomationRunSelect;

async function clock(tx: Tx) {
  const [row] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
  return row.now;
}

function lockedRun(tx: Tx, id: string) {
  return tx.$queryRaw<AutomationRun[]>`SELECT * FROM "AutomationRun" WHERE id=${id} FOR UPDATE`;
}

export class AutomationRepository {
  private readonly client: PrismaClient;
  readonly fixture: SyntheticNetworkFixture;
  readonly recoveryOnly: boolean;
  private readonly startedAt = Date.now();
  readonly unlock?: SyntheticUnlockExecution;

  constructor(client: PrismaClient, fixture: SyntheticNetworkFixture, unlockFixture?: SyntheticUnlockFixture, mailboxFixture?: SyntheticMailboxFixture, recoveryOnly = false) {
    this.client = client;
    this.fixture = fixture;
    this.recoveryOnly = recoveryOnly;
    if (unlockFixture) this.unlock = new SyntheticUnlockExecution(client, fixture, unlockFixture, mailboxFixture);
  }

  async admit(tx: Tx, input: AutomationAdmission) {
    const runbook = resolveRunbook(input.runbookId, input.runbookVersion);
    if (!runbook) throw new Error('AUTOMATION_RUNBOOK_DENIED');
    if (runbook.risk === 'PRIVILEGED_WRITE') {
      if (this.recoveryOnly || !this.unlock || !input.approvalId) throw new Error('SYNTHETIC_UNLOCK_DISABLED');
      const { ticketId, requesterId, sbuId } = input;
      await this.unlock.admit(tx, { ticketId, requesterId, sbuId }, input.approvalId, runbook.id);
      return;
    }
    const target = this.fixture.target(input.sbuId);
    if (!target || target.fixtureId !== this.fixture.id || target.sbuId !== input.sbuId) throw new Error('AUTOMATION_TARGET_DENIED');
    const now = await clock(tx);
    const run = await tx.automationRun.create({
      data: {
        id: randomUUID(), ticketId: input.ticketId, requesterId: input.requesterId,
        sbuId: input.sbuId, symptom: input.symptom, ticketVersion: 0,
        runbookId: runbook.id, runbookVersion: runbook.version,
        fixtureId: target.fixtureId, segmentId: target.segmentId,
        createdAt: now, availableAt: now, deadline: new Date(+now + runbook.deadlineMs),
      },
    });
    if (!await this.allowed(tx, run)) throw new Error('AUTOMATION_ADMISSION_DENIED');
    await this.decision(tx, run, 'ADMISSION', true);
    await tx.auditLog.create({ data: {
      actorId: input.requesterId, sbuId: run.sbuId, resource: 'AutomationRun', resourceId: run.id,
      action: 'AUTOMATION_QUEUED', details: { ticketId: run.ticketId, runbookId: run.runbookId },
    } });
  }

  async claim(): Promise<AutomationRun | null> {
    return this.client.$transaction(async tx => {
      const [run] = await tx.$queryRaw<AutomationRun[]>`
        SELECT * FROM "AutomationRun"
        WHERE "fixtureId"=${this.fixture.id} AND (
          (state IN ('QUEUED', 'RETRY_PENDING') AND "availableAt" <= statement_timestamp())
          OR (state='RUNNING' AND "leaseUntil" <= statement_timestamp())
        ) AND (NOT ${this.recoveryOnly} OR "runbookId" NOT IN (${privilegedRunbookIds[0]}, ${privilegedRunbookIds[1]})
          OR (state='RUNNING' AND EXISTS (SELECT 1 FROM "AutomationExecutionAuthorization" a
            WHERE a."runId"="AutomationRun".id AND a."claimedAt" IS NOT NULL)))
        ORDER BY "availableAt", id LIMIT 1 FOR UPDATE SKIP LOCKED`;
      if (!run) return null;
      const now = await clock(tx);
      const budget = resolveRunbook(run.runbookId, run.runbookVersion) ?? networkRunbook;
      if (run.state === 'RUNNING') {
        if (privilegedDefinition(run.runbookId) && await this.unlock?.interrupted(tx, run, now)) return null;
        await tx.automationStepAttempt.update({
          where: { runId_number: { runId: run.id, number: run.attempts } },
          data: { state: 'ABANDONED', outcome: 'LEASE_EXHAUSTED', finishedAt: now },
        });
      }
      if (run.attempts >= budget.maxAttempts || +now + budget.timeoutMs >= +run.deadline) {
        await this.terminal(tx, run, now, 'FAILED', 'LEASE_EXHAUSTED');
        return null;
      }
      const claimed = await tx.automationRun.update({
        where: { id: run.id },
        data: {
          state: 'RUNNING', attempts: { increment: 1 }, leaseToken: randomUUID(),
          leaseUntil: new Date(Math.min(+now + budget.leaseMs, +run.deadline)),
        },
      });
      await tx.automationStepAttempt.create({ data: { runId: run.id, number: claimed.attempts, state: 'CLAIMED', startedAt: now } });
      return claimed;
    });
  }

  async authorize(claim: AutomationRun): Promise<boolean> {
    return this.client.$transaction(async tx => {
      const current = await this.currentClaim(tx, claim);
      if (!current) return false;
      const { run, now } = current;
      const previous = await tx.automationPolicyDecision.findFirst({
        where: { runId: run.id, attempt: run.attempts, phase: 'DISPATCH' },
      });
      if (previous) return false;
      if (privilegedDefinition(run.runbookId) && this.unlock) return !this.recoveryOnly && this.unlock.authorize(tx, run, now);
      const allowed = await this.allowed(tx, run);
      await this.decision(tx, run, 'DISPATCH', allowed);
      if (!allowed) {
        await this.finishStep(tx, run, now, 'DENIED', 'POLICY_DENIED');
        await this.terminal(tx, run, now, 'BLOCKED', 'POLICY_DENIED');
      }
      return allowed;
    }, { isolationLevel: 'Serializable' });
  }

  async execute(claim: AutomationRun, signal: AbortSignal): Promise<ObservationResult> {
    const runbook = resolveRunbook(claim.runbookId, claim.runbookVersion);
    signal.throwIfAborted();
    if (runbook?.risk === 'PRIVILEGED_WRITE' && this.unlock) {
      if (!this.recoveryOnly) await this.unlock.execute(claim, signal);
      return { failure: 'UNKNOWN' }; // Completion is derived from the fixture journal and independent readback.
    }
    if (runbook?.kind === 'outlook') return { outlook: await outlookGuidance(this.client, claim.ticketId) };
    const { fixtureId, segmentId, sbuId } = claim;
    if (runbook?.kind === 'printer') {
      const printer = await this.fixture.observePrinter(printerTarget({ fixtureId, segmentId, sbuId }), signal);
      return printer ? { printer } : { failure: 'SIMULATOR_UNAVAILABLE' };
    }
    if (runbook?.kind !== 'network') return { failure: 'UNKNOWN' };
    const evidence = await this.fixture.observeConnectivity({ fixtureId, segmentId, sbuId }, signal);
    return evidence ? { evidence } : { failure: 'SIMULATOR_UNAVAILABLE' };
  }

  async finish(claim: AutomationRun, result: ObservationResult): Promise<boolean> {
    return this.client.$transaction(async tx => {
      const current = await this.currentClaim(tx, claim);
      if (!current) return false;
      const { run, now } = current;
      const dispatched = await tx.automationPolicyDecision.findFirst({
        where: { runId: run.id, attempt: run.attempts, phase: 'DISPATCH', allowed: true },
      });
      if (!dispatched) return false;
      if (privilegedDefinition(run.runbookId) && this.unlock) {
        await this.unlock.finish(tx, run, now);
        return true;
      }
      const allowed = await this.allowed(tx, run);
      await this.decision(tx, run, 'FINALIZE', allowed);
      if (!allowed) {
        await this.finishStep(tx, run, now, 'DENIED', 'POLICY_DENIED');
        await this.terminal(tx, run, now, 'BLOCKED', 'POLICY_DENIED');
        return true;
      }
      const runbook = resolveRunbook(run.runbookId, run.runbookVersion)!;
      const observation = runbook.kind === 'network' && 'evidence' in result ? validateNetworkEvidence(result.evidence, run, +now)
        : runbook.kind === 'printer' && 'printer' in result ? validatePrinterEvidence(result.printer, printerTarget(run), +now)
        : null;
      const evidence = observation && observation.revision === this.fixture.revision(run.sbuId) ? observation : null;
      const outlook = runbook.kind === 'outlook' && 'outlook' in result ? await outlookGuidance(tx, run.ticketId) : null;
      const approvedOutlook = outlook && 'outlook' in result && JSON.stringify(outlook) === JSON.stringify(result.outlook) ? outlook : null;
      const outcome = evidence
        ? 'printer' in evidence ? classifyPrinterObservation(evidence)
          : classifyNetworkObservation({ kind: 'OBSERVED', gateway: evidence.gateway, dns: evidence.dns })
        : approvedOutlook?.outcome ?? ('failure' in result ? result.failure : 'UNKNOWN');
      const guidanceEvidence = approvedOutlook?.outcome === 'GUIDANCE_DELIVERED'
        ? { kind: 'outlook-guidance', source: approvedOutlook.source, guidance: approvedOutlook.guidance }
        : null;
      await this.finishStep(tx, run, now, evidence || approvedOutlook ? 'OBSERVED' : 'ERROR', outcome,
        evidence ? { ...evidence, adapterVersion: '1.0.0' } : guidanceEvidence);

      const healthy = outcome === 'HEALTHY' || outcome === 'PRINTER_HEALTHY';
      if (!approvedOutlook && run.attempts < runbook.maxAttempts && !healthy &&
          +now + runbook.retryMs + runbook.timeoutMs < +run.deadline) {
        await tx.automationRun.update({
          where: { id: run.id },
          data: { state: 'RETRY_PENDING', outcome, guidance: guidance[outcome], leaseToken: null, leaseUntil: null, availableAt: new Date(+now + runbook.retryMs) },
        });
        return true;
      }

      const recovered = evidence && healthy && run.attempts === 2 && (!this.recoveryOnly || +run.createdAt >= this.startedAt)
        ? await this.observedRecovery(tx, run, evidence, +now) : false;
      const finalOutcome = recovered ? runbook.kind === 'printer' ? 'PRINTER_RECOVERED' : 'RECOVERED' : outcome;
      await this.terminal(tx, run, now, (evidence && outcome !== 'UNKNOWN') || guidanceEvidence ? 'SUCCEEDED' : 'FAILED',
        finalOutcome, guidanceEvidence?.guidance);
      return true;
    }, { isolationLevel: 'Serializable' });
  }

  private async observedRecovery(tx: Tx, run: AutomationRun, evidence: SyntheticNetworkEvidence | SyntheticPrinterEvidence, now: number) {
    const prior = await tx.automationStepAttempt.findUnique({ where: { runId_number: { runId: run.id, number: 1 } } });
    if (!prior) return false;
    const printer = 'printer' in evidence;
    const earlier = printer ? validatePrinterEvidence(prior.evidence, printerTarget(run), now) : validateNetworkEvidence(prior.evidence, run, now);
    if (!earlier || earlier.revision >= evidence.revision || earlier.observedAt >= evidence.observedAt) return false;
    if (!printer) return !!run.symptom && prior.outcome === run.symptom;
    const ticket = await tx.ticket.findUniqueOrThrow({ where: { id: run.ticketId }, select: { title: true, description: true } });
    const symptom = printerSymptom(ticket.title + ' ' + ticket.description);
    return !!symptom && prior.outcome === symptom && 'printer' in earlier && classifyPrinterObservation(earlier) === symptom;
  }

  async cancel(tx: Tx, id: string) {
    const [run] = await lockedRun(tx, id);
    if (!run || run.fixtureId !== this.fixture.id) return false;
    if (run.state === 'CANCELLED') return true;
    if (privilegedDefinition(run.runbookId) && run.state === 'AWAITING_APPROVAL') {
      await this.terminal(tx, run, await clock(tx), 'CANCELLED', 'CANCELLED');
      return true;
    }
    if (!liveStates.includes(run.state)) return false;
    await this.terminal(tx, run, await clock(tx), 'CANCELLED', 'CANCELLED');
    return true;
  }

  private async currentClaim(tx: Tx, claim: AutomationRun) {
    const [run] = await lockedRun(tx, claim.id);
    const now = await clock(tx);
    if (!run || run.fixtureId !== this.fixture.id || run.state !== 'RUNNING' || !run.leaseToken || run.leaseToken !== claim.leaseToken ||
        run.attempts !== claim.attempts || !run.leaseUntil || run.leaseUntil <= now) return null;
    return { run, now };
  }

  private async allowed(tx: Tx, run: AutomationRun) {
    const ticket = await tx.ticket.findUnique({
      where: { id: run.ticketId },
      include: { requester: { include: { role: true } }, serviceCategory: true },
    });
    const runbook = resolveRunbook(run.runbookId, run.runbookVersion);
    const allowedTarget = this.fixture.target(run.sbuId);
    return !!ticket && !!runbook && ticket.version === run.ticketVersion && ticket.status === 'AI_HANDLING' &&
      ticket.requesterId === run.requesterId && ticket.sbuId === run.sbuId &&
      ticket.requester.isActive && ticket.requester.role.name === runbook.role &&
      ticket.requester.sbuId === run.sbuId && ['LOW', 'MEDIUM'].includes(ticket.severity) &&
      ticket.serviceCategory.slug === runbook.category && ticket.serviceCategory.aiEligible &&
      !ticket.serviceCategory.requiresApprovalRole && (runbook.kind === 'network' || run.symptom === null) &&
      (runbook.kind !== 'printer' || !!printerSymptom(ticket.title + ' ' + ticket.description)) &&
      runbook.environment === 'SYNTHETIC_ONLY' && runbook.risk === 'LOW_DIAGNOSTIC' && run.fixtureId === this.fixture.id &&
      !!allowedTarget && sameNetworkTarget(run, allowedTarget);
  }

  private async decision(tx: Tx, run: AutomationRun, phase: 'ADMISSION' | 'DISPATCH' | 'FINALIZE', allowed: boolean) {
    const kind = resolveRunbook(run.runbookId, run.runbookVersion)?.kind;
    const policyVersion = kind === 'outlook' ? 'outlook-guidance-v1' : kind === 'printer' ? 'printer-read-v1' : NETWORK_POLICY_VERSION;
    await tx.automationPolicyDecision.create({ data: {
      id: randomUUID(), runId: run.id, phase, attempt: phase === 'ADMISSION' ? null : run.attempts,
      allowed, reason: allowed ? 'SCOPED_SYNTHETIC_READ' : 'TICKET_OR_TARGET_POLICY_DENIED', policyVersion,
    } });
  }

  private async finishStep(tx: Tx, run: AutomationRun, now: Date, state: string, outcome: AutomationOutcome, evidence?: Prisma.InputJsonObject | null) {
    await tx.automationStepAttempt.update({
      where: { runId_number: { runId: run.id, number: run.attempts } },
      data: { state, outcome, finishedAt: now, ...(evidence ? { evidence } : {}) },
    });
  }

  private async terminal(tx: Tx, run: AutomationRun, now: Date, state: 'SUCCEEDED' | 'FAILED' | 'BLOCKED' | 'CANCELLED', outcome: AutomationOutcome, instructions?: string) {
    const awaitingFeedback = outcome === 'RECOVERED' || outcome === 'GUIDANCE_DELIVERED' || outcome === 'PRINTER_RECOVERED';
    const toStatus = awaitingFeedback ? 'RESOLVED_PENDING_CONFIRMATION' : 'ASSIGNED_TO_IT';
    if (!validateStatusTransition('AI_HANDLING', toStatus, 'SYSTEM_SERVICE', false).valid) throw new Error('AUTOMATION_TRANSITION_DENIED');
    const message = instructions ? guidance[outcome] + '\n\n' + instructions : guidance[outcome];
    const { count } = await tx.ticket.updateMany({
      where: { id: run.ticketId, version: run.ticketVersion, status: 'AI_HANDLING', requesterId: run.requesterId, sbuId: run.sbuId },
      data: {
        status: toStatus, version: { increment: 1 }, updatedAt: now, aiSuggestedFix: message,
        resolvedAt: outcome === 'RECOVERED' ? now : null,
        escalationReason: awaitingFeedback ? null : message,
      },
    });
    await tx.automationRun.update({
      where: { id: run.id },
      data: { state, outcome, guidance: message, finishedAt: now, leaseToken: null, leaseUntil: null },
    });
    if (count) {
      await tx.ticketEvent.create({ data: {
        ticketId: run.ticketId, actorName: 'Synthetic Automation', eventType: 'AUTOMATION_COMPLETED',
        fromStatus: 'AI_HANDLING', toStatus, metadata: { runId: run.id, outcome }, createdAt: now,
      } });
      const user = await tx.user.findUnique({ where: { id: run.requesterId } });
      if (user?.isActive && user.sbuId === run.sbuId) {
        await tx.notification.create({ data: {
          ticketId: run.ticketId, recipientId: user.id, recipientEmail: user.email,
          channel: 'IN_APP_ONLY',
          subject: user.preferredLanguage === 'bn' ? 'আপনার অনুরোধের নতুন খবর' : 'Synthetic automation update',
          body: user.preferredLanguage === 'bn'
            ? (awaitingFeedback ? 'AIIT আপনার অনুরোধে নতুন তথ্য দিয়েছে। অনুরোধটি খুলে দেখুন এবং সমস্যা ঠিক হয়েছে কি না জানান।'
              : 'AIIT আপনার অনুরোধটি আইটি সাপোর্টের কাছে পাঠিয়েছে। পরবর্তী খবর অনুরোধে দেখতে পাবেন।')
            : message,
          status: 'QUEUED', job: { create: { id: randomUUID() } },
        } });
      }
    }
    await tx.auditLog.create({ data: {
      action: 'AUTOMATION_TERMINAL', resource: 'AutomationRun', resourceId: run.id, sbuId: run.sbuId,
      details: { ticketId: run.ticketId, outcome, ticketUpdated: !!count },
    } });
  }
}
