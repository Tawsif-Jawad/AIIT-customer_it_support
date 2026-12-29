import { fictionalMailboxAddress, mailboxRunbook, privilegedDefinition, type SyntheticMailboxFixture, type FictionalMailboxAccount } from '../../../packages/shared/src/synthetic-mailbox.ts';
import { createHash, randomUUID } from 'node:crypto';
import type { Approval, AutomationRun, Prisma, PrismaClient } from '@prisma/client';
import { unlockAction, unlockPolicy, unlockRunbook, type SyntheticUnlockFixture, type FictionalAccount } from '../../../packages/shared/src/synthetic-unlock.ts';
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

function auditAction(run: Pick<AutomationRun, 'runbookId'>, label: string) {
  return (run.runbookId === mailboxRunbook.id ? 'SYNTHETIC_MAILBOX_' : 'SYNTHETIC_UNLOCK_') + label;
}

function needsWrite(state: FictionalAccount | FictionalMailboxAccount) {
  return 'locked' in state ? state.locked : state.address === null && state.mailboxId === null;
}

export class SyntheticUnlockExecution {
  private readonly client: PrismaClient;
  private readonly network: SyntheticNetworkFixture;
  readonly fixture: SyntheticUnlockFixture;
  readonly mailbox?: SyntheticMailboxFixture;

  constructor(client: PrismaClient, network: SyntheticNetworkFixture, fixture: SyntheticUnlockFixture, mailbox?: SyntheticMailboxFixture) {
    if (process.env.NODE_ENV !== 'test' || fixture.id !== network.id || (mailbox && mailbox.id !== network.id)) throw new Error('SYNTHETIC_UNLOCK_BOUNDARY_REQUIRED');
    this.client = client;
    this.network = network;
    this.fixture = fixture;
    this.mailbox = mailbox;
  }

  private async inspect(runbookId: string, requesterId: string) {
    if (runbookId === mailboxRunbook.id) {
      if (!this.mailbox) throw new Error('SYNTHETIC_MAILBOX_DISABLED');
      return this.mailbox.inspect(requesterId);
    }
    return this.fixture.inspect(requesterId);
  }

  private binding(run: AutomationRun, approval: Approval, revision: number) {
    const base = unlockBinding(run, approval, revision);
    if (run.runbookId !== mailboxRunbook.id) return base;
    const definition = privilegedDefinition(run.runbookId)!;
    const address = fictionalMailboxAddress(run.requesterId);
    const authorizedReviewerId = this.mailbox?.reviewerFor(run.sbuId);
    if (!address || !authorizedReviewerId) throw new Error('SYNTHETIC_MAILBOX_BINDING_DENIED');
    return {
      ...base, runbookId: definition.id, runbookVersion: definition.version, actionType: definition.action,
      stepId: definition.step, policyVersion: definition.policy, scopeGrant: definition.policy + ':' + run.sbuId,
      authorizedReviewerId, parameters: { expectedRevision: revision, expectedAddress: null, address },
    };
  }

  async canAdmit(requesterId: string, sbuId: string, runbookId = unlockRunbook.id as string) {
    try {
      const account = await this.inspect(runbookId, requesterId);
      return !!(account?.active && account.id === requesterId && needsWrite(account) && account.sbuId === sbuId && this.network.target(sbuId) &&
        (runbookId !== mailboxRunbook.id || (fictionalMailboxAddress(requesterId) && this.mailbox?.reviewerFor(sbuId))));
    } catch { return false; }
  }

  async admit(tx: Tx, input: { ticketId: string; requesterId: string; sbuId: string }, approvalId: string, runbookId: string) {
    const definition = privilegedDefinition(runbookId);
    if (!definition) throw new Error('PRIVILEGED_RUNBOOK_UNKNOWN');
    const target = this.network.target(input.sbuId);
    const account = await this.inspect(runbookId, input.requesterId);
    const approval = await tx.approval.findUniqueOrThrow({ where: { id: approvalId } });
    if (!target || !account?.active || account.id !== input.requesterId || !needsWrite(account) || account.sbuId !== input.sbuId || !approval.expiresAt ||
        approval.ticketId !== input.ticketId || approval.requestedById !== input.requesterId ||
        approval.status !== 'PENDING' || approval.actionType !== definition.action) throw new Error('SYNTHETIC_UNLOCK_ADMISSION_DENIED');
    const now = await dbClock(tx);
    const run = await tx.automationRun.create({ data: {
      ...input, id: randomUUID(), ticketVersion: 0, fixtureId: target.fixtureId, segmentId: target.segmentId,
      runbookId: definition.id, runbookVersion: definition.version, createdAt: now,
      state: 'AWAITING_APPROVAL', deadline: approval.expiresAt,
    } });
    const binding = this.binding(run, approval, account.revision);
    const digest = unlockDigest(binding);
    await tx.approval.update({ where: { id: approvalId }, data: { actionType: definition.action, actionParams: binding, actionParamsHash: digest } });
    await tx.automationExecutionAuthorization.create({ data: {
      runId: run.id, approvalId, digest, executionKey: randomUUID(), targetRevision: account.revision,
    } });
    await tx.auditLog.create({ data: {
      action: auditAction(run, 'AWAITING_APPROVAL'), resource: 'AutomationRun', resourceId: run.id,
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
        : { state: 'BLOCKED', outcome: 'APPROVAL_REJECTED', guidance: 'IT rejected the fictional action request.', finishedAt: bound.now },
    });
    await tx.auditLog.create({ data: {
      action: auditAction(linked.run, 'REVIEW'), resource: 'AutomationRun', resourceId: linked.runId, actorId, sbuId: linked.run.sbuId,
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
      reason: allowed ? 'EXACT_SYNTHETIC_ACTION_BOUND' : 'SYNTHETIC_ACTION_DENIED', policyVersion: privilegedDefinition(run.runbookId)?.policy ?? unlockPolicy,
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
      // The journal snapshot is shared by all accounts within the fixture.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'synthetic-directory:' + run.fixtureId}))::text`;
      const bound = await this.bound(tx, run, null, 'APPROVED');
      signal.throwIfAborted();
      if (!bound || !run.leaseUntil || run.leaseUntil <= bound.now || !bound.approval.expiresAt ||
          !bound.approval.approverId || !this.fixture.canReview(bound.approval.approverId, run.sbuId)) return;
      const input = {
        key: entitlement.executionKey, accountId: run.requesterId, sbuId: run.sbuId, revision: entitlement.targetRevision,
        expiresAt: Math.min(+bound.approval.expiresAt, +run.leaseUntil),
      };
      const reviewerId = bound.approval.approverId;
      if (run.runbookId === mailboxRunbook.id) await this.mailbox!.apply({
        ...input, signal, stillAuthorized: () => this.fixture.canReview(reviewerId, run.sbuId),
      });
      else this.fixture.apply(input);
    }, { isolationLevel: 'Serializable' });
  }

  async finish(tx: Tx, run: AutomationRun, now: Date) {
    const proof = await this.proof(tx, run);
    if (proof) await this.record(tx, run, now, 'SUCCEEDED', this.successOutcome(run), proof);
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
      state: 'NEEDS_RECONCILIATION', outcome: 'WRITE_UNCERTAIN', availableAt: now, leaseToken: null, leaseUntil: null,
      guidance: 'The fictional action result is uncertain. The engine will check the fixture journal.',
    } });
    await tx.auditLog.create({ data: {
      action: auditAction(run, 'RECONCILIATION_REQUIRED'), resource: 'AutomationRun', resourceId: run.id,
      sbuId: run.sbuId, details: { ticketId: run.ticketId, attempt: run.attempts },
    } });
    return true;
  }

  async sweep() {
    return this.client.$transaction(async tx => {
      const [run] = await tx.$queryRaw<AutomationRun[]>`
        SELECT * FROM "AutomationRun" WHERE "runbookId" IN (${unlockRunbook.id}, ${mailboxRunbook.id})
          AND ((state='AWAITING_APPROVAL' AND deadline <= clock_timestamp())
            OR (state='NEEDS_RECONCILIATION' AND "finishedAt" IS NULL AND "availableAt" <= clock_timestamp())
            OR ("fixtureId" <> ${this.fixture.id} AND
              (state IN ('AWAITING_APPROVAL', 'QUEUED', 'RETRY_PENDING')
                OR (state='RUNNING' AND "leaseUntil" <= clock_timestamp()))))
        ORDER BY deadline, id LIMIT 1 FOR UPDATE SKIP LOCKED`;
      if (!run) return false;
      const now = await dbClock(tx);
      if (run.fixtureId !== this.fixture.id && run.state !== 'NEEDS_RECONCILIATION') {
        if (!await this.interrupted(tx, run, now)) await this.record(tx, run, now, 'BLOCKED', 'FIXTURE_EPOCH_LOST_BEFORE_DISPATCH');
      } else if (run.state === 'AWAITING_APPROVAL') await this.record(tx, run, now, 'BLOCKED', 'APPROVAL_EXPIRED');
      else await this.reconcile(tx, run, now);
      return true;
    }, { isolationLevel: 'Serializable' });
  }

  private async reconcile(tx: Tx, run: AutomationRun, now: Date) {
    const linked = await tx.automationExecutionAuthorization.update({
      where: { runId: run.id }, data: { reconciliationAttempts: { increment: 1 } },
    });
    let evidenceStatus = run.fixtureId === this.fixture.id ? 'EVIDENCE_INCONSISTENT' : 'FIXTURE_EPOCH_MISMATCH';
    if (run.fixtureId === this.fixture.id) {
      try { await this.inspect(run.runbookId, run.requesterId); }
      catch (error) { evidenceStatus = error instanceof Error && error.message === 'SYNTHETIC_MAILBOX_LINEAGE_MISMATCH'
        ? 'FIXTURE_LINEAGE_MISMATCH' : 'FIXTURE_UNAVAILABLE'; }
    }
    await tx.auditLog.create({ data: {
      action: auditAction(run, 'RECONCILIATION_CHECK'), resource: 'AutomationRun', resourceId: run.id, sbuId: run.sbuId,
      details: { ticketId: run.ticketId, attempt: linked.reconciliationAttempts, fixtureEpoch: this.fixture.id, evidenceStatus },
    } });
    if (evidenceStatus === 'FIXTURE_UNAVAILABLE' && linked.reconciliationAttempts < 3) {
      await tx.automationRun.update({ where: { id: run.id }, data: { availableAt: new Date(+now + 1000) } });
      return;
    }
    const proof = await this.proof(tx, run);
    if (proof) await this.record(tx, run, now, 'SUCCEEDED', this.successOutcome(run), proof);
    else if (await this.unchanged(tx, run)) await this.record(tx, run, now, 'BLOCKED', 'NO_WRITE_VERIFIED');
    else await this.record(tx, run, now, 'NEEDS_RECONCILIATION', 'MANUAL_REVIEW_REQUIRED', undefined, evidenceStatus);
  }

  async operatorDetails(tx: Tx, runId: string, actor: { id: string; sbuId: string; roleName: string }) {
    const linked = await tx.automationExecutionAuthorization.findUnique({
      where: { runId },
      select: {
        digest: true, claimedAt: true, attempt: true, targetRevision: true, receipt: true, reconciliationAttempts: true,
        disposition: true,
        approval: { select: { id: true, approverId: true, status: true, decidedAt: true, actionParams: true } },
        run: { select: { id: true, ticketId: true, sbuId: true, requesterId: true, runbookId: true, runbookVersion: true,
          fixtureId: true, state: true, outcome: true, finishedAt: true,
          steps: { orderBy: { number: 'asc' }, select: { number: true, state: true, outcome: true, startedAt: true, finishedAt: true } },
        } },
      },
    });
    if (!linked || actor.roleName !== 'IT_ADMIN' || actor.sbuId !== linked.run.sbuId || !this.fixture.canReview(actor.id, actor.sbuId)) return null;
    let readback = null;
    let availability = 'FIXTURE_EPOCH_MISMATCH';
    if (linked.run.fixtureId === this.fixture.id) {
      try { readback = await this.inspect(linked.run.runbookId, linked.run.requesterId); availability = 'AVAILABLE'; }
      catch (error) { availability = error instanceof Error && error.message === 'SYNTHETIC_MAILBOX_LINEAGE_MISMATCH'
        ? 'FIXTURE_LINEAGE_MISMATCH' : 'FIXTURE_UNAVAILABLE'; }
    }
    return { ...linked, readback, availability, observedFixtureId: this.fixture.id, expectedVersion: linked.disposition ? 1 : 0 };
  }

  async dispose(tx: Tx, runId: string, actor: { id: string; sbuId: string; roleName: string },
    sessionId: string, decision: string, reason: string, expectedVersion: unknown) {
    const [run] = await tx.$queryRaw<AutomationRun[]>`SELECT * FROM "AutomationRun" WHERE id=${runId} FOR UPDATE`;
    if (!run) return { status: 404 };
    const details = await this.operatorDetails(tx, runId, actor);
    if (!details) return { status: 404 };
    if (details.approval.approverId === actor.id || run.requesterId === actor.id) return { status: 403 };
    if (details.disposition || expectedVersion !== 0 || !run.finishedAt) return { status: 409 };
    const now = await dbClock(tx);
    const session = await tx.authSession.findFirst({ where: {
      id: sessionId, kind: 'oidc', userId: actor.id, expiresAt: { gt: now },
      authenticatedAt: { gt: run.finishedAt, gte: new Date(+now - 300_000) },
    } });
    if (!session) return { status: 401 };
    const canAcknowledge = run.state === 'SUCCEEDED' && run.outcome === this.successOutcome(run) && !!details.receipt;
    const unresolved = run.state === 'NEEDS_RECONCILIATION' && run.outcome === 'MANUAL_REVIEW_REQUIRED';
    if (!(canAcknowledge && decision === 'ACKNOWLEDGE_VERIFIED') &&
        !(unresolved && ['CLOSE_UNRESOLVED', 'REFER_INVESTIGATION'].includes(decision))) return { status: 409 };
    const disposition = await tx.automationReconciliationDisposition.create({
      data: { runId, reviewerId: actor.id, decision, reason, createdAt: now },
    });
    await tx.auditLog.create({ data: {
      action: auditAction(run, 'OPERATOR_DISPOSITION'),
      actorId: actor.id, sbuId: run.sbuId, resource: 'AutomationRun', resourceId: runId,
      details: { ticketId: run.ticketId, decision, reason, outcome: run.outcome },
    } });
    await tx.ticketEvent.create({ data: {
      ticketId: run.ticketId, eventType: auditAction(run, 'OPERATOR_DISPOSITION'), actorId: actor.id,
      metadata: { runId, decision }, createdAt: now,
    } });
    return { status: 201, disposition };
  }

  private async bound(tx: Tx, run: AutomationRun, reviewerId: string | null, status: 'PENDING' | 'APPROVED') {
    const now = await dbClock(tx);
    const target = this.network.target(run.sbuId);
    const definition = privilegedDefinition(run.runbookId);
    if (!target || !sameNetworkTarget(run, target) || this.fixture.id !== run.fixtureId ||
        !definition || run.runbookVersion !== definition.version) return null;
    const authorization = await tx.automationExecutionAuthorization.findUnique({
      where: { runId: run.id }, include: { approval: true },
    });
    const ticket = await tx.ticket.findUnique({ where: { id: run.ticketId }, include: {
      requester: { include: { role: true } }, serviceCategory: true,
    } });
    if (!authorization || !ticket || ticket.status !== 'ASSIGNED_TO_IT' || ticket.version !== run.ticketVersion ||
        ticket.requesterId !== run.requesterId || ticket.sbuId !== run.sbuId || ticket.serviceCategory.slug !== definition.category ||
        ticket.serviceCategory.requiresApprovalRole !== 'IT_ADMIN' || !['LOW', 'MEDIUM'].includes(ticket.severity) ||
        !ticket.requester.isActive || ticket.requester.role.name !== 'EMPLOYEE' || ticket.requester.sbuId !== run.sbuId) return null;
    const approval = authorization.approval;
    const actorId = reviewerId ?? approval.approverId;
    if (!actorId || (run.runbookId === mailboxRunbook.id && this.mailbox?.reviewerFor(run.sbuId) !== actorId) ||
        actorId === run.requesterId || !this.fixture.canReview(actorId, run.sbuId) ||
        approval.status !== status || !approval.expiresAt || approval.expiresAt <= now || +approval.expiresAt !== +run.deadline ||
        approval.ticketId !== run.ticketId || approval.requestedById !== run.requesterId ||
        approval.actionType !== definition.action || approval.requiredRole !== 'IT_ADMIN' ||
        (status === 'APPROVED' && (!approval.decidedAt || !approval.consumedAt || +approval.decidedAt !== +approval.consumedAt ||
          approval.decidedAt >= approval.expiresAt || approval.expectedVersion !== 1))) return null;
    const reviewer = await tx.user.findUnique({ where: { id: actorId }, include: { role: true } });
    if (!reviewer?.isActive || reviewer.role.name !== 'IT_ADMIN' || reviewer.sbuId !== run.sbuId) return null;
    try {
      const account = await this.inspect(run.runbookId, run.requesterId);
      if (!account?.active || account.id !== run.requesterId || !needsWrite(account) || account.sbuId !== run.sbuId || account.revision !== authorization.targetRevision ||
          approval.actionParamsHash !== authorization.digest || unlockDigest(approval.actionParams) !== authorization.digest ||
          unlockDigest(this.binding(run, approval, authorization.targetRevision)) !== authorization.digest) return null;
    } catch { return null; }
    return { authorization, approval, now };
  }

  private async unchanged(tx: Tx, run: AutomationRun) {
    const entitlement = await tx.automationExecutionAuthorization.findUnique({ where: { runId: run.id }, include: { approval: true } });
    if (!entitlement?.claimedAt || run.fixtureId !== this.fixture.id) return false;
    try {
      const state = await this.inspect(run.runbookId, run.requesterId);
      return run.runbookVersion === privilegedDefinition(run.runbookId)?.version &&
        unlockDigest(entitlement.approval.actionParams) === entitlement.digest &&
        unlockDigest(this.binding(run, entitlement.approval, entitlement.targetRevision)) === entitlement.digest &&
        !await this.operation(run, entitlement.executionKey) && state && state.id === run.requesterId && needsWrite(state) &&
        state.sbuId === run.sbuId && state.revision === entitlement.targetRevision;
    } catch { return false; }
  }

  private async proof(tx: Tx, run: AutomationRun): Promise<Prisma.InputJsonObject | null> {
    const entitlement = await tx.automationExecutionAuthorization.findUnique({ where: { runId: run.id }, include: { approval: true } });
    if (!entitlement?.claimedAt || !entitlement.attempt || run.fixtureId !== this.fixture.id) return null;
    try {
      if (run.runbookVersion !== privilegedDefinition(run.runbookId)?.version ||
          unlockDigest(entitlement.approval.actionParams) !== entitlement.digest ||
          unlockDigest(this.binding(run, entitlement.approval, entitlement.targetRevision)) !== entitlement.digest) return null;
      const operation = await this.operation(run, entitlement.executionKey);
      const observed = await this.inspect(run.runbookId, run.requesterId);
      if (!operation || !observed?.active || observed.id !== run.requesterId || needsWrite(observed) || observed.sbuId !== run.sbuId ||
          operation.key !== entitlement.executionKey || operation.accountId !== run.requesterId || operation.sbuId !== run.sbuId ||
          operation.beforeRevision !== entitlement.targetRevision || operation.afterRevision !== observed.revision ||
          operation.afterRevision !== operation.beforeRevision + 1 || operation.appliedAt < +entitlement.claimedAt ||
          operation.appliedAt >= +run.deadline) return null;
      if (run.runbookId === mailboxRunbook.id &&
          (!('address' in operation) || !('address' in observed) || !operation.mailboxId ||
            operation.address !== fictionalMailboxAddress(run.requesterId) || operation.address !== observed.address || operation.mailboxId !== observed.mailboxId)) return null;
      const { key, ...observation } = operation;
      void key;
      return {
        fixtureId: run.fixtureId, approvalId: entitlement.approvalId, bindingDigest: entitlement.digest,
        attempt: entitlement.attempt, verified: true, operation: observation, observed: { ...observed },
      };
    } catch { return null; }
  }

  private async operation(run: AutomationRun, key: string) {
    return run.runbookId === mailboxRunbook.id ? this.mailbox?.operation(key) : this.fixture.operation(key);
  }

  private successOutcome(run: AutomationRun) {
    return run.runbookId === mailboxRunbook.id ? 'SYNTHETIC_MAILBOX_VERIFIED' : 'SYNTHETIC_UNLOCK_VERIFIED';
  }

  private async record(tx: Tx, run: AutomationRun, now: Date, state: 'SUCCEEDED' | 'BLOCKED' | 'NEEDS_RECONCILIATION', outcome: string, proof?: Prisma.InputJsonObject, evidenceStatus?: string) {
    const mailbox = run.runbookId === mailboxRunbook.id;
    const guidance = mailbox ? (proof ? 'The fictional mailbox identity and ownership were verified. IT retains this ticket for follow-up.'
      : 'The fictional mailbox provisioning could not be completed or verified. IT will review this request.') : proof ? 'The fixture journal and readback verified that the fictional account was unlocked. IT retains this ticket for follow-up.'
      : outcome === 'NO_WRITE_VERIFIED' ? 'The fictional account remained locked. IT will review this request.'
        : 'The synthetic unlock could not be verified. IT will review this request.';
    if (proof || state === 'NEEDS_RECONCILIATION' || outcome === 'NO_WRITE_VERIFIED') await tx.automationExecutionAuthorization.update({
      where: { runId: run.id },
      data: { receipt: { ...(proof ?? { fixtureId: run.fixtureId, attempt: run.attempts, verified: false, outcome }),
        classification: proof ? 'VERIFIED_SUCCESS' : outcome === 'NO_WRITE_VERIFIED' ? 'VERIFIED_NO_WRITE' : 'UNKNOWN_OUTCOME',
        recordedAt: now.toISOString(), provenance: 'isolated-fixture-journal-and-readback', ...(evidenceStatus ? { evidenceStatus } : {}),
      } },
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
      ticketId: run.ticketId, eventType: auditAction(run, 'DISPOSITION'), actorName: 'Synthetic Automation',
      fromStatus: 'ASSIGNED_TO_IT', toStatus: 'ASSIGNED_TO_IT', metadata: { runId: run.id, outcome },
    } });
    const employee = await tx.user.findUnique({ where: { id: run.requesterId } });
    if (count && employee?.isActive && employee.sbuId === run.sbuId) await tx.notification.create({ data: {
      ticketId: run.ticketId, recipientId: employee.id, recipientEmail: employee.email,
      subject: employee.preferredLanguage === 'bn' ? 'আপনার অনুরোধের নতুন খবর'
        : mailbox ? 'Synthetic mailbox provisioning update' : 'Synthetic account unlock update',
      body: employee.preferredLanguage === 'bn'
        ? (proof ? 'AIIT পরীক্ষামূলক কাজটির ফল যাচাই করেছে। বিস্তারিত দেখতে আপনার অনুরোধটি খুলুন।'
          : 'AIIT কাজটির ফল নিশ্চিত করতে পারেনি। আইটি সাপোর্ট আপনার অনুরোধটি দেখছে।')
        : guidance, channel: 'IN_APP_ONLY', job: { create: { id: randomUUID() } },
    } });
    await tx.auditLog.create({ data: {
      action: auditAction(run, 'DISPOSITION'), resource: 'AutomationRun', resourceId: run.id, sbuId: run.sbuId,
      details: { ticketId: run.ticketId, outcome, verified: !!proof },
    } });
  }
}
