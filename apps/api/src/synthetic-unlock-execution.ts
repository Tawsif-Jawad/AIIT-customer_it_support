import { createHash, randomUUID } from 'node:crypto';
import type { Approval, AutomationRun, Prisma, PrismaClient } from '@prisma/client';
import { unlockAction, unlockPolicy, unlockRunbook, type SyntheticUnlockFixture } from '../../../packages/shared/src/synthetic-unlock.ts';
import { sameNetworkTarget, type SyntheticNetworkFixture } from '../../../packages/shared/src/synthetic-network.ts';

type Tx = Prisma.TransactionClient;

function canonical(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'boolean' || value === null || Number.isSafeInteger(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) throw new Error('INVALID_UNLOCK_BINDING');
  return '{' + Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([key, member]) => JSON.stringify(key) + ':' + canonical(member)).join(',') + '}';
}

export function unlockDigest(value: unknown) {
  return createHash('sha256').update(canonical(value)).digest('hex');
}

export function unlockBinding(run: AutomationRun, approval: Approval, revision: number) {
  return {
    domain: 'aiit.automation.approval.v1', ticketId: run.ticketId, runId: run.id,
    runbookId: unlockRunbook.id, runbookVersion: unlockRunbook.version,
    actionType: unlockAction, stepId: 'unlock', fixtureId: run.fixtureId, targetId: run.requesterId,
    sbuId: run.sbuId, requesterId: run.requesterId, requiredRole: 'IT_ADMIN',
    approvalId: approval.id, policyVersion: unlockPolicy, scopeGrant: unlockPolicy + ':' + run.sbuId, expiresAt: approval.expiresAt?.getTime() ?? 0,
    parameters: { expectedRevision: revision, expectedLocked: true },
  };
}

async function dbClock(tx: Tx) {
  const [row] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
  return row.now;
}

export class SyntheticUnlockExecution {
  private readonly client: PrismaClient;
  private readonly network: SyntheticNetworkFixture;
  readonly fixture: SyntheticUnlockFixture;

  constructor(client: PrismaClient, network: SyntheticNetworkFixture, fixture: SyntheticUnlockFixture) {
    if (process.env.NODE_ENV !== 'test' || fixture.id !== network.id) throw new Error('SYNTHETIC_UNLOCK_BOUNDARY_REQUIRED');
    this.client = client;
    this.network = network;
    this.fixture = fixture;
  }

  canAdmit(requesterId: string, sbuId: string) {
    try {
      const account = this.fixture.inspect(requesterId);
      return !!(account?.active && account.locked && account.sbuId === sbuId && this.network.target(sbuId));
    } catch { return false; }
  }

  async admit(tx: Tx, input: { ticketId: string; requesterId: string; sbuId: string }, approvalId: string) {
    const target = this.network.target(input.sbuId);
    const account = this.fixture.inspect(input.requesterId);
    const approval = await tx.approval.findUniqueOrThrow({ where: { id: approvalId } });
    if (!target || !account?.active || !account.locked || account.sbuId !== input.sbuId || !approval.expiresAt ||
        approval.ticketId !== input.ticketId || approval.requestedById !== input.requesterId ||
        approval.status !== 'PENDING' || approval.actionType !== unlockAction) throw new Error('SYNTHETIC_UNLOCK_ADMISSION_DENIED');
    const now = await dbClock(tx);
    const run = await tx.automationRun.create({ data: {
      ...input, id: randomUUID(), ticketVersion: 0, fixtureId: target.fixtureId, segmentId: target.segmentId,
      runbookId: unlockRunbook.id, runbookVersion: unlockRunbook.version, createdAt: now,
      state: 'AWAITING_APPROVAL', deadline: approval.expiresAt,
    } });
    const binding = unlockBinding(run, approval, account.revision);
    const digest = unlockDigest(binding);
    await tx.approval.update({ where: { id: approvalId }, data: { actionType: unlockAction, actionParams: binding, actionParamsHash: digest } });
    await tx.automationExecutionAuthorization.create({ data: {
      runId: run.id, approvalId, digest, executionKey: randomUUID(), targetRevision: account.revision,
    } });
    await tx.auditLog.create({ data: {
      action: 'SYNTHETIC_UNLOCK_AWAITING_APPROVAL', resource: 'AutomationRun', resourceId: run.id,
      sbuId: run.sbuId, details: { approvalId, digest, ticketId: run.ticketId },
    } });
  }

  async review(tx: Tx, approvalId: string, actorId: string, supplied: unknown, version: unknown, approved: boolean) {
    const linked = await tx.automationExecutionAuthorization.findUnique({ where: { approvalId }, include: { run: true } });
    if (!linked || linked.run.state !== 'AWAITING_APPROVAL' || linked.claimedAt) return false;
    const bound = await this.bound(tx, linked.run, actorId, 'PENDING');
    if (!bound || typeof version !== 'number' || version !== bound.approval.expectedVersion) return false;
    if (supplied !== linked.digest) return false;
    await tx.automationRun.update({
      where: { id: linked.runId }, data: approved ? { state: 'QUEUED', availableAt: bound.now }
        : { state: 'BLOCKED', outcome: 'APPROVAL_REJECTED', guidance: 'IT rejected the synthetic unlock request.', finishedAt: bound.now },
    });
    await tx.auditLog.create({ data: {
      action: 'SYNTHETIC_UNLOCK_REVIEW', resource: 'AutomationRun', resourceId: linked.runId, actorId, sbuId: linked.run.sbuId,
      details: { approvalId, digest: linked.digest, approved },
    } });
    return true;
  }

  async authorize(tx: Tx, run: AutomationRun, now: Date) {
    const bound = await this.bound(tx, run, null, 'APPROVED');
    const allowed = !!(bound && run.leaseToken && !bound.authorization.claimedAt &&
      (await tx.automationExecutionAuthorization.updateMany({
        where: { runId: run.id, claimedAt: null }, data: { claimedAt: now, claimToken: run.leaseToken, attempt: run.attempts },
      })).count === 1);
    await tx.automationPolicyDecision.create({ data: {
      id: randomUUID(), runId: run.id, attempt: run.attempts, phase: 'DISPATCH', allowed,
      reason: allowed ? 'EXACT_SYNTHETIC_UNLOCK_BOUND' : 'SYNTHETIC_UNLOCK_DENIED', policyVersion: unlockPolicy,
    } });
    if (!allowed) await this.record(tx, run, now, 'BLOCKED', 'AUTHORIZATION_DENIED');
    return allowed;
  }

  async execute(claim: AutomationRun, signal: AbortSignal) {
    return this.client.$transaction(async tx => {
      const [run] = await tx.$queryRaw<AutomationRun[]>`SELECT * FROM "AutomationRun" WHERE id=${claim.id} FOR UPDATE`;
      if (!run || !run.leaseToken || run.leaseToken !== claim.leaseToken || run.state !== 'RUNNING') return;
      const entitlement = await tx.automationExecutionAuthorization.findUnique({ where: { runId: run.id }, include: { approval: true } });
      if (!entitlement || entitlement.claimToken !== run.leaseToken || entitlement.attempt !== run.attempts || !entitlement.approval.approverId) return;
      // Keep concurrent DB identity, approval, and ticket changes ordered against the fixture write.
      await tx.$queryRaw`SELECT id FROM "Approval" WHERE id=${entitlement.approvalId} FOR SHARE`;
      await tx.$queryRaw`SELECT id FROM "Ticket" WHERE id=${run.ticketId} FOR SHARE`;
      await tx.$queryRaw`SELECT id FROM "User" WHERE id IN (${run.requesterId}, ${entitlement.approval.approverId}) ORDER BY id FOR SHARE`;
      const bound = await this.bound(tx, run, null, 'APPROVED');
      signal.throwIfAborted();
      if (!bound || !run.leaseUntil || run.leaseUntil <= bound.now || !bound.approval.expiresAt ||
          !bound.approval.approverId || !this.fixture.canReview(bound.approval.approverId, run.sbuId)) return;
      this.fixture.apply({
        key: entitlement.executionKey, accountId: run.requesterId, sbuId: run.sbuId, revision: entitlement.targetRevision,
        expiresAt: Math.min(+bound.approval.expiresAt, +run.leaseUntil),
      });
    }, { isolationLevel: 'Serializable' });
  }

  async finish(tx: Tx, run: AutomationRun, now: Date) {
    const proof = await this.proof(tx, run);
    if (proof) await this.record(tx, run, now, 'SUCCEEDED', 'SYNTHETIC_UNLOCK_VERIFIED', proof);
    else await this.interrupted(tx, run, now);
  }

  async interrupted(tx: Tx, run: AutomationRun, now: Date) {
    const linked = await tx.automationExecutionAuthorization.findUnique({ where: { runId: run.id } });
    if (!linked?.claimedAt) return false;
    await tx.automationStepAttempt.updateMany({
      where: { runId: run.id, number: run.attempts, state: 'CLAIMED' },
      data: { state: 'ABANDONED', outcome: 'WRITE_UNCERTAIN', finishedAt: now },
    });
    await tx.automationRun.update({ where: { id: run.id }, data: {
      state: 'NEEDS_RECONCILIATION', outcome: 'WRITE_UNCERTAIN', leaseToken: null, leaseUntil: null,
      guidance: 'The synthetic unlock result is uncertain. The engine will check the fixture journal.',
    } });
    await tx.auditLog.create({ data: {
      action: 'SYNTHETIC_UNLOCK_RECONCILIATION_REQUIRED', resource: 'AutomationRun', resourceId: run.id,
      sbuId: run.sbuId, details: { ticketId: run.ticketId, attempt: run.attempts },
    } });
    return true;
  }

  async sweep() {
    return this.client.$transaction(async tx => {
      const [run] = await tx.$queryRaw<AutomationRun[]>`
        SELECT * FROM "AutomationRun" WHERE "fixtureId"=${this.fixture.id} AND "runbookId"=${unlockRunbook.id}
          AND ((state='AWAITING_APPROVAL' AND deadline <= clock_timestamp())
            OR (state='NEEDS_RECONCILIATION' AND "finishedAt" IS NULL))
        ORDER BY deadline, id LIMIT 1 FOR UPDATE SKIP LOCKED`;
      if (!run) return false;
      const now = await dbClock(tx);
      if (run.state === 'AWAITING_APPROVAL') await this.record(tx, run, now, 'BLOCKED', 'APPROVAL_EXPIRED');
      else {
        const proof = await this.proof(tx, run);
        if (proof) await this.record(tx, run, now, 'SUCCEEDED', 'SYNTHETIC_UNLOCK_VERIFIED', proof);
        else if (await this.unchanged(tx, run)) await this.record(tx, run, now, 'BLOCKED', 'NO_WRITE_VERIFIED');
        else await this.record(tx, run, now, 'NEEDS_RECONCILIATION', 'MANUAL_REVIEW_REQUIRED');
      }
      return true;
    }, { isolationLevel: 'Serializable' });
  }

  private async bound(tx: Tx, run: AutomationRun, reviewerId: string | null, status: 'PENDING' | 'APPROVED') {
    const now = await dbClock(tx);
    const target = this.network.target(run.sbuId);
    if (!target || !sameNetworkTarget(run, target) || this.fixture.id !== run.fixtureId ||
        run.runbookId !== unlockRunbook.id || run.runbookVersion !== unlockRunbook.version) return null;
    const authorization = await tx.automationExecutionAuthorization.findUnique({
      where: { runId: run.id }, include: { approval: true },
    });
    const ticket = await tx.ticket.findUnique({ where: { id: run.ticketId }, include: {
      requester: { include: { role: true } }, serviceCategory: true,
    } });
    if (!authorization || !ticket || ticket.status !== 'ASSIGNED_TO_IT' || ticket.version !== run.ticketVersion ||
        ticket.requesterId !== run.requesterId || ticket.sbuId !== run.sbuId || ticket.serviceCategory.slug !== unlockRunbook.category ||
        ticket.serviceCategory.requiresApprovalRole !== 'IT_ADMIN' || !['LOW', 'MEDIUM'].includes(ticket.severity) ||
        !ticket.requester.isActive || ticket.requester.role.name !== 'EMPLOYEE' || ticket.requester.sbuId !== run.sbuId) return null;
    const approval = authorization.approval;
    const actorId = reviewerId ?? approval.approverId;
    if (!actorId || actorId === run.requesterId || !this.fixture.canReview(actorId, run.sbuId) ||
        approval.status !== status || !approval.expiresAt || approval.expiresAt <= now || +approval.expiresAt !== +run.deadline ||
        approval.ticketId !== run.ticketId || approval.requestedById !== run.requesterId ||
        approval.actionType !== unlockAction || approval.requiredRole !== 'IT_ADMIN' ||
        (status === 'APPROVED' && (!approval.decidedAt || !approval.consumedAt || +approval.decidedAt !== +approval.consumedAt ||
          approval.decidedAt >= approval.expiresAt || approval.expectedVersion !== 1))) return null;
    const reviewer = await tx.user.findUnique({ where: { id: actorId }, include: { role: true } });
    if (!reviewer?.isActive || reviewer.role.name !== 'IT_ADMIN' || reviewer.sbuId !== run.sbuId) return null;
    try {
      const account = this.fixture.inspect(run.requesterId);
      if (!account?.active || !account.locked || account.sbuId !== run.sbuId || account.revision !== authorization.targetRevision ||
          approval.actionParamsHash !== authorization.digest || unlockDigest(approval.actionParams) !== authorization.digest ||
          unlockDigest(unlockBinding(run, approval, authorization.targetRevision)) !== authorization.digest) return null;
    } catch { return null; }
    return { authorization, approval, now };
  }

  private async unchanged(tx: Tx, run: AutomationRun) {
    const entitlement = await tx.automationExecutionAuthorization.findUnique({ where: { runId: run.id }, include: { approval: true } });
    if (!entitlement?.claimedAt || run.fixtureId !== this.fixture.id) return false;
    try {
      const state = this.fixture.inspect(run.requesterId);
      return run.runbookVersion === unlockRunbook.version &&
        unlockDigest(entitlement.approval.actionParams) === entitlement.digest &&
        unlockDigest(unlockBinding(run, entitlement.approval, entitlement.targetRevision)) === entitlement.digest &&
        !this.fixture.operation(entitlement.executionKey) && state?.locked === true &&
        state.sbuId === run.sbuId && state.revision === entitlement.targetRevision;
    } catch { return false; }
  }

  private async proof(tx: Tx, run: AutomationRun): Promise<Prisma.InputJsonObject | null> {
    const entitlement = await tx.automationExecutionAuthorization.findUnique({ where: { runId: run.id }, include: { approval: true } });
    if (!entitlement?.claimedAt || !entitlement.attempt || run.fixtureId !== this.fixture.id) return null;
    try {
      if (run.runbookVersion !== unlockRunbook.version ||
          unlockDigest(entitlement.approval.actionParams) !== entitlement.digest ||
          unlockDigest(unlockBinding(run, entitlement.approval, entitlement.targetRevision)) !== entitlement.digest) return null;
      const operation = this.fixture.operation(entitlement.executionKey);
      const observed = this.fixture.inspect(run.requesterId);
      if (!operation || !observed?.active || observed.locked || observed.sbuId !== run.sbuId ||
          operation.key !== entitlement.executionKey || operation.accountId !== run.requesterId || operation.sbuId !== run.sbuId ||
          operation.beforeRevision !== entitlement.targetRevision || operation.afterRevision !== observed.revision ||
          operation.afterRevision !== operation.beforeRevision + 1 || operation.appliedAt < +entitlement.claimedAt ||
          operation.appliedAt >= +run.deadline) return null;
      const { key, ...observation } = operation;
      void key;
      return {
        fixtureId: run.fixtureId, approvalId: entitlement.approvalId, bindingDigest: entitlement.digest,
        attempt: entitlement.attempt, verified: true, operation: observation, observed: { ...observed },
      };
    } catch { return null; }
  }

  private async record(tx: Tx, run: AutomationRun, now: Date, state: 'SUCCEEDED' | 'BLOCKED' | 'NEEDS_RECONCILIATION', outcome: string, proof?: Prisma.InputJsonObject) {
    const guidance = proof ? 'The fixture journal and readback verified that the fictional account was unlocked. IT retains this ticket for follow-up.'
      : outcome === 'NO_WRITE_VERIFIED' ? 'The fictional account remained locked. IT will review this request.'
        : 'The synthetic unlock could not be verified. IT will review this request.';
    if (proof || state === 'NEEDS_RECONCILIATION') await tx.automationExecutionAuthorization.update({
      where: { runId: run.id },
      data: { receipt: proof ?? { fixtureId: run.fixtureId, attempt: run.attempts, verified: false, outcome } },
    });
    await tx.automationStepAttempt.updateMany({
      where: { runId: run.id, number: run.attempts, state: 'CLAIMED' },
      data: { state: proof ? 'OBSERVED' : 'DENIED', outcome, finishedAt: now, ...(proof ? { evidence: proof } : {}) },
    });
    await tx.automationRun.update({ where: { id: run.id }, data: {
      state, outcome, guidance, finishedAt: now, leaseToken: null, leaseUntil: null,
    } });
    const { count } = await tx.ticket.updateMany({
      where: { id: run.ticketId, version: run.ticketVersion, status: 'ASSIGNED_TO_IT' },
      data: { aiSuggestedFix: guidance, version: { increment: 1 }, updatedAt: now },
    });
    if (count) await tx.ticketEvent.create({ data: {
      ticketId: run.ticketId, eventType: 'SYNTHETIC_UNLOCK_DISPOSITION', actorName: 'Synthetic Automation',
      fromStatus: 'ASSIGNED_TO_IT', toStatus: 'ASSIGNED_TO_IT', metadata: { runId: run.id, outcome },
    } });
    const employee = await tx.user.findUnique({ where: { id: run.requesterId } });
    if (count && employee?.isActive && employee.sbuId === run.sbuId) await tx.notification.create({ data: {
      ticketId: run.ticketId, recipientId: employee.id, recipientEmail: employee.email, subject: 'Synthetic account unlock update',
      body: guidance, channel: 'IN_APP_ONLY', job: { create: { id: randomUUID() } },
    } });
    await tx.auditLog.create({ data: {
      action: 'SYNTHETIC_UNLOCK_DISPOSITION', resource: 'AutomationRun', resourceId: run.id, sbuId: run.sbuId,
      details: { ticketId: run.ticketId, outcome, verified: !!proof },
    } });
  }
}
