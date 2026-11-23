import { randomUUID } from 'node:crypto';
import type { Prisma, AutomationRun, PrismaClient } from '@prisma/client';
import { validateStatusTransition } from '../../../packages/shared/src/index.ts';
import { classifyNetworkObservation, type NetworkOutcome } from '../../../packages/shared/src/network-automation-contract.ts';
import {
  networkRunbook, NETWORK_POLICY_VERSION, sameNetworkTarget, validateNetworkEvidence,
  type SyntheticNetworkFixture, type SyntheticNetworkEvidence, type NetworkSymptom,
} from '../../../packages/shared/src/synthetic-network.ts';

type Tx = Prisma.TransactionClient;
export type AutomationOutcome = NetworkOutcome | 'RECOVERED' | 'LEASE_EXHAUSTED' | 'POLICY_DENIED' | 'CANCELLED';
export type ObservationResult = { evidence: SyntheticNetworkEvidence } | { failure: 'TIMEOUT' | 'SIMULATOR_UNAVAILABLE' | 'UNKNOWN' };
export type AutomationAdmission = { ticketId: string; requesterId: string; sbuId: string; symptom: NetworkSymptom | null };
const liveStates = ['QUEUED', 'RETRY_PENDING'];
const guidance: Record<AutomationOutcome, string> = {
  HEALTHY: 'The synthetic gateway and DNS responded. IT will investigate the reported issue.',
  DNS_FAILURE: 'The synthetic gateway responded, but DNS failed. IT should review the resolver.',
  GATEWAY_FAILURE: 'The synthetic gateway did not respond. IT should review the affected segment.',
  RECOVERED: 'The previously observed synthetic fault cleared. Confirm whether connectivity has recovered for you.',
  TIMEOUT: 'The synthetic diagnostic timed out. IT will review the request.',
  SIMULATOR_UNAVAILABLE: 'The synthetic diagnostic was unavailable. IT will review the request.',
  UNKNOWN: 'The synthetic diagnostic could not verify the network state. IT will review the request.',
  LEASE_EXHAUSTED: 'The diagnostic was interrupted and exhausted its execution budget. IT will review the request.',
  POLICY_DENIED: 'The diagnostic could not proceed under the current policy. IT will review the request.',
  CANCELLED: 'The diagnostic was cancelled. IT will review the request.',
};

export const runSummary = {
  id: true, ticketId: true, state: true, outcome: true, guidance: true,
  runbookId: true, runbookVersion: true, createdAt: true, finishedAt: true,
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

  constructor(client: PrismaClient, fixture: SyntheticNetworkFixture) {
    this.client = client;
    this.fixture = fixture;
  }

  async admit(tx: Tx, input: AutomationAdmission) {
    const target = this.fixture.target(input.sbuId);
    if (!target || target.fixtureId !== this.fixture.id || target.sbuId !== input.sbuId) throw new Error('AUTOMATION_TARGET_DENIED');
    const now = await clock(tx);
    const run = await tx.automationRun.create({
      data: {
        id: randomUUID(), ticketId: input.ticketId, requesterId: input.requesterId,
        sbuId: input.sbuId, symptom: input.symptom, ticketVersion: 0,
        runbookId: networkRunbook.id, runbookVersion: networkRunbook.version,
        fixtureId: target.fixtureId, segmentId: target.segmentId,
        createdAt: now, availableAt: now, deadline: new Date(+now + networkRunbook.deadlineMs),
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
        ) ORDER BY "availableAt", id LIMIT 1 FOR UPDATE SKIP LOCKED`;
      if (!run) return null;
      const now = await clock(tx);
      if (run.state === 'RUNNING') {
        await tx.automationStepAttempt.update({
          where: { runId_number: { runId: run.id, number: run.attempts } },
          data: { state: 'ABANDONED', outcome: 'LEASE_EXHAUSTED', finishedAt: now },
        });
      }
      if (run.attempts >= networkRunbook.maxAttempts || +now + networkRunbook.timeoutMs >= +run.deadline) {
        await this.terminal(tx, run, now, 'FAILED', 'LEASE_EXHAUSTED');
        return null;
      }
      const claimed = await tx.automationRun.update({
        where: { id: run.id },
        data: {
          state: 'RUNNING', attempts: { increment: 1 }, leaseToken: randomUUID(),
          leaseUntil: new Date(Math.min(+now + networkRunbook.leaseMs, +run.deadline)),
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
      const allowed = await this.allowed(tx, run);
      await this.decision(tx, run, 'DISPATCH', allowed);
      if (!allowed) {
        await this.finishStep(tx, run, now, 'DENIED', 'POLICY_DENIED');
        await this.terminal(tx, run, now, 'BLOCKED', 'POLICY_DENIED');
      }
      return allowed;
    }, { isolationLevel: 'Serializable' });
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
      const allowed = await this.allowed(tx, run);
      await this.decision(tx, run, 'FINALIZE', allowed);
      if (!allowed) {
        await this.finishStep(tx, run, now, 'DENIED', 'POLICY_DENIED');
        await this.terminal(tx, run, now, 'BLOCKED', 'POLICY_DENIED');
        return true;
      }
      const observation = 'evidence' in result ? validateNetworkEvidence(result.evidence, run, +now) : null;
      const evidence = observation && observation.revision === this.fixture.revision(run.sbuId) ? observation : null;
      const outcome = evidence
        ? classifyNetworkObservation({ kind: 'OBSERVED', gateway: evidence.gateway, dns: evidence.dns })
        : 'failure' in result ? result.failure : 'UNKNOWN';
      await this.finishStep(tx, run, now, evidence ? 'OBSERVED' : 'ERROR', outcome, evidence);

      if (run.attempts < networkRunbook.maxAttempts && outcome !== 'HEALTHY' && +now + networkRunbook.retryMs + networkRunbook.timeoutMs < +run.deadline) {
        await tx.automationRun.update({
          where: { id: run.id },
          data: { state: 'RETRY_PENDING', outcome, guidance: guidance[outcome], leaseToken: null, leaseUntil: null, availableAt: new Date(+now + networkRunbook.retryMs) },
        });
        return true;
      }

      let finalOutcome: AutomationOutcome = outcome;
      if (evidence && outcome === 'HEALTHY' && run.symptom && run.attempts === 2) {
        const prior = await tx.automationStepAttempt.findUnique({ where: { runId_number: { runId: run.id, number: 1 } } });
        const earlier = validateNetworkEvidence(prior?.evidence, run, +now);
        if (prior?.outcome === run.symptom && earlier && earlier.revision < evidence.revision && earlier.observedAt < evidence.observedAt) finalOutcome = 'RECOVERED';
      }
      await this.terminal(tx, run, now, evidence ? 'SUCCEEDED' : 'FAILED', finalOutcome);
      return true;
    }, { isolationLevel: 'Serializable' });
  }

  async cancel(tx: Tx, id: string) {
    const [run] = await lockedRun(tx, id);
    if (!run || run.fixtureId !== this.fixture.id) return false;
    if (run.state === 'CANCELLED') return true;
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
    const allowedTarget = this.fixture.target(run.sbuId);
    return !!ticket && ticket.version === run.ticketVersion && ticket.status === 'AI_HANDLING' &&
      ticket.requesterId === run.requesterId && ticket.sbuId === run.sbuId &&
      ticket.requester.isActive && ticket.requester.role.name === 'EMPLOYEE' &&
      ticket.requester.sbuId === run.sbuId && ['LOW', 'MEDIUM'].includes(ticket.severity) &&
      ticket.serviceCategory.slug === networkRunbook.category && ticket.serviceCategory.aiEligible &&
      !ticket.serviceCategory.requiresApprovalRole && run.runbookId === networkRunbook.id &&
      run.runbookVersion === networkRunbook.version && run.fixtureId === this.fixture.id &&
      !!allowedTarget && sameNetworkTarget(run, allowedTarget);
  }

  private async decision(tx: Tx, run: AutomationRun, phase: 'ADMISSION' | 'DISPATCH' | 'FINALIZE', allowed: boolean) {
    await tx.automationPolicyDecision.create({ data: {
      id: randomUUID(), runId: run.id, phase, attempt: phase === 'ADMISSION' ? null : run.attempts,
      allowed, reason: allowed ? 'SCOPED_SYNTHETIC_READ' : 'TICKET_OR_TARGET_POLICY_DENIED', policyVersion: NETWORK_POLICY_VERSION,
    } });
  }

  private async finishStep(tx: Tx, run: AutomationRun, now: Date, state: string, outcome: AutomationOutcome, evidence?: SyntheticNetworkEvidence | null) {
    await tx.automationStepAttempt.update({
      where: { runId_number: { runId: run.id, number: run.attempts } },
      data: { state, outcome, finishedAt: now, ...(evidence ? { evidence: { ...evidence, adapterVersion: '1.0.0' } } : {}) },
    });
  }

  private async terminal(tx: Tx, run: AutomationRun, now: Date, state: 'SUCCEEDED' | 'FAILED' | 'BLOCKED' | 'CANCELLED', outcome: AutomationOutcome) {
    const toStatus = outcome === 'RECOVERED' ? 'RESOLVED_PENDING_CONFIRMATION' : 'ASSIGNED_TO_IT';
    if (!validateStatusTransition('AI_HANDLING', toStatus, 'SYSTEM_SERVICE', false).valid) throw new Error('AUTOMATION_TRANSITION_DENIED');
    const message = guidance[outcome];
    const { count } = await tx.ticket.updateMany({
      where: { id: run.ticketId, version: run.ticketVersion, status: 'AI_HANDLING', requesterId: run.requesterId, sbuId: run.sbuId },
      data: {
        status: toStatus, version: { increment: 1 }, updatedAt: now, aiSuggestedFix: message,
        resolvedAt: outcome === 'RECOVERED' ? now : null,
        escalationReason: outcome === 'RECOVERED' ? null : message,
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
          channel: 'IN_APP_ONLY', subject: 'Synthetic network diagnostic update', body: message,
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
