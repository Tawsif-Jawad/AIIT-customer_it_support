/** Isolated PostgreSQL vertical slice. Never selects a store or sends email. */
import crypto from "node:crypto";
import {
  Prisma,
  type PrismaClient,
  type Ticket as DbTicket,
} from "@prisma/client";
import {
  canAccessTicket,
  validateCreateTicketInput,
  validateEscalationReason,
  validateStatusTransition,
  redactSensitiveData,
  selectEscalationRecipient,
  MAX_TICKET_SEQUENCE,
  type ServiceFormField,
  type User,
  type Ticket,
  type TicketStatus,
} from "../../../packages/shared/src/index.ts";

import { DeterministicMockAIOrchestrator } from "../../../packages/connectors/src/index.ts";
import { newAIRequestId, type RuntimeAIOrchestrator } from "../../../packages/connectors/src/ai-runtime.ts";
import { escalationNotification, planTicketCreation, ticketNumberFor } from "./ticket-workflow.ts";
import { retrieveKnowledge, type ScopedKnowledgeArticle } from "./knowledge-rag.ts";
import { inputDigest, localTriageRuntime, precomputedOrchestrator, selectTriage, type TriagePreflight } from "./ai-advisory.ts";

/** Total attempts for a ticket write aborted by a serialization conflict (matches the HTTP runtime). */
const CREATE_RETRY_ATTEMPTS = 3;

export class RepositoryError extends Error {
  public code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}
export interface TicketRepository {
  createTicket(actorId: string, input: unknown): Promise<DbTicket>;
  getTicket(actorId: string, id: string): Promise<DbTicket>;
  addComment(
    actorId: string,
    id: string,
    body: string,
    isInternal?: boolean,
  ): Promise<void>;
  transition(
    actorId: string,
    id: string,
    version: number,
    status: TicketStatus,
    notes: string,
  ): Promise<DbTicket>;
  decideApproval(
    actorId: string,
    id: string,
    decision: "APPROVED" | "REJECTED",
    notes: string,
  ): Promise<void>;
  acknowledgeCustody(
    actorId: string,
    id: string,
    version: number,
  ): Promise<void>;
}
type Tx = Prisma.TransactionClient;
function fail(code: string): never {
  throw new RepositoryError(code);
}
const id = (prefix: string) => `${prefix}-${crypto.randomUUID()}`;
export class PostgresRepository implements TicketRepository {
  private client: PrismaClient;
  private aiOrchestrator: DeterministicMockAIOrchestrator;
  private aiRuntime: RuntimeAIOrchestrator;
  constructor(client: PrismaClient, aiRuntime: RuntimeAIOrchestrator = new DeterministicMockAIOrchestrator(),
    deterministic = aiRuntime instanceof DeterministicMockAIOrchestrator ? aiRuntime : new DeterministicMockAIOrchestrator()) {
    this.client = client;
    this.aiRuntime = aiRuntime;
    this.aiOrchestrator = deterministic;
  }

  /**
   * External inference happens here, with NO transaction open. Reads use plain queries;
   * the write transaction re-verifies identity, scope and cited versions before use.
   */
  private async triageOutsideTransaction(actorId: string, data: ReturnType<typeof validateCreateTicketInput>): Promise<TriagePreflight | undefined> {
    if (!this.aiRuntime.external) return undefined;
    try {
      const actor = await this.client.user.findUnique({ where: { id: actorId }, include: { role: true, sbu: true } });
      if (!actor?.isActive || actor.role.name === "SYSTEM_SERVICE") return undefined;
      const category = await this.client.serviceCategory.findFirst({ where: { OR: [{ id: data.serviceCategoryId }, { slug: data.serviceCategoryId }] } });
      if (!category) return undefined;
      const articles = this.articles(await this.client.knowledgeArticle.findMany({ where: { isApproved: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }));
      const principal = { id: actor.id, sbuId: actor.sbuId, sbuCode: actor.sbu.code };
      const retrieval = await retrieveKnowledge(principal, data.title + "\n" + data.description, articles);
      const request = {
        requestId: newAIRequestId(), title: data.title, description: data.description, categorySlug: category.slug,
        sbuCode: actor.sbu.code, knowledgeBase: articles, evidence: retrieval.evidence,
      };
      return {
        kind: "triage", userId: actor.id, sbuId: actor.sbuId, categoryId: category.id,
        inputDigest: inputDigest([data.title, data.description, category.id]), request,
        outcome: await this.aiRuntime.triage(request),
      };
    } catch {
      return undefined;
    }
  }

  private articles(rows: Array<{ createdAt: Date; updatedAt: Date } & Record<string, unknown>>): ScopedKnowledgeArticle[] {
    return rows.map(article => ({
      ...article,
      createdAt: article.createdAt.toISOString(),
      updatedAt: article.updatedAt.toISOString(),
    })) as unknown as ScopedKnowledgeArticle[];
  }
  private async atomic<T>(operation: (tx: Tx) => Promise<T>): Promise<T> {
    try {
      return await this.client.$transaction(operation, {
        isolationLevel: "Serializable",
        timeout: 15000,
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (
          ["P2034", "P2002"].includes(error.code) ||
          (error.code === "P2010" &&
            ["40001", "40P01"].includes(String(error.meta?.code)))
        )
          fail("CONFLICT");
        if (["P2003", "P2025"].includes(error.code)) fail("INVALID_REFERENCE");
      }
      throw error;
    }
  }
  private async actor(tx: Tx, actorId: string): Promise<User> {
    const actor = await tx.user.findUnique({
      where: { id: actorId },
      include: { role: true, sbu: true },
    });
    if (!actor?.isActive || actor.role.name === "SYSTEM_SERVICE")
      fail("FORBIDDEN");
    return {
      ...actor,
      roleName: actor.role.name,
      sbuCode: actor.sbu.code,
    } as unknown as User;
  }
  private async ticket(tx: Tx, actor: User, ticketId: string) {
    const ticket = await tx.ticket.findUnique({ where: { id: ticketId } });
    if (!ticket) fail("NOT_FOUND");
    if (!canAccessTicket(actor, ticket as unknown as Ticket)) fail("FORBIDDEN");
    return ticket;
  }
  private async event(
    tx: Tx,
    actor: User,
    ticket: DbTicket,
    action: string,
    metadata: Prisma.InputJsonObject = {},
    fromStatus: TicketStatus | null = null,
  ) {
    await tx.ticketEvent.create({
      data: {
        id: id("event"),
        ticketId: ticket.id,
        actorId: actor.id,
        actorName: actor.displayName,
        eventType: action,
        fromStatus,
        toStatus: ticket.status,
        metadata,
      },
    });
  }
  private async history(
    tx: Tx,
    actor: User,
    ticket: DbTicket,
    action: string,
    metadata: Prisma.InputJsonObject = {},
    fromStatus: TicketStatus | null = null,
  ) {
    await this.event(tx, actor, ticket, action, metadata, fromStatus);
    await this.audit(tx, actor, action, "Ticket", ticket.id, metadata);
  }
  private async audit(
    tx: Tx,
    actor: User,
    action: string,
    resource: string,
    resourceId: string,
    details: Prisma.InputJsonObject = {},
  ) {
    await tx.auditLog.create({
      data: {
        id: id("audit"),
        actorId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.roleName,
        sbuId: actor.sbuId,
        action,
        resource,
        resourceId,
        details,
      },
    });
  }
  private async intent(
    tx: Tx,
    ticket: DbTicket,
    operationId: string,
    notification?: ReturnType<typeof escalationNotification>,
  ) {
    const notificationId = `notification-${operationId}`;
    if (notification) {
      await tx.notification.create({
        data: { ...notification, id: notificationId, channel: "EMAIL_AND_IN_APP" },
      });
    } else {
      const recipient = await tx.user.findUniqueOrThrow({
        where: { id: ticket.requesterId },
      });
      await tx.notification.create({
        data: {
          id: notificationId,
          ticketId: ticket.id,
          recipientId: recipient.id,
          recipientEmail: recipient.email,
          channel: "IN_APP_ONLY",
          subject: `Ticket ${ticket.ticketNumber}`,
          body: `Ticket status: ${ticket.status}`,
        },
      });
    }
    await tx.notificationJob.create({
      data: { id: `job-${operationId}`, notificationId },
    });
  }
  async getTicket(actorId: string, ticketId: string) {
    return this.atomic(async (tx) =>
      this.ticket(tx, await this.actor(tx, actorId), ticketId),
    );
  }
  async createTicket(actorId: string, input: unknown) {
    const data = validateCreateTicketInput(input);
    const preflight = await this.triageOutsideTransaction(actorId, data);
    for (let attempt = 1; ; attempt++) {
      try { return await this.atomic(tx => this.createTicketInTransaction(tx, actorId, data, false, preflight)); }
      catch (error) {
        if (!(error instanceof RepositoryError) || error.code !== "CONFLICT" || attempt >= CREATE_RETRY_ATTEMPTS) throw error;
        await new Promise(resolve => setTimeout(resolve, 10 * attempt + Math.floor(Math.random() * 15)));
      }
    }
  }

  async createMailboxTicket(tx: Tx, actorId: string, input: unknown) {
    return this.createTicketInTransaction(tx, actorId, validateCreateTicketInput(input), true);
  }

  private async createTicketInTransaction(tx: Tx, actorId: string, data: ReturnType<typeof validateCreateTicketInput>, mailbox = false,
    preflight?: TriagePreflight) {
    const actor = await this.actor(tx, actorId);
    if (mailbox && actor.roleName !== 'EMPLOYEE') fail("FORBIDDEN");
    const category = await tx.serviceCategory.findFirst({
      where: {
        OR: [
          { id: data.serviceCategoryId },
          { slug: data.serviceCategoryId },
        ],
      },
    });
    if (!category) fail("INVALID_REFERENCE");
    const now = new Date();
    // Serialize allocation and advance past imported ticket numbers.
    const [allocation] = await tx.$queryRaw<{ value: number }[]>`
      UPDATE "TicketCounter" SET value = value + 1
      WHERE id = 'tickets' AND value < ${MAX_TICKET_SEQUENCE}
      RETURNING value
    `;
    if (!allocation) fail("TICKET_NUMBER_EXHAUSTED");
    const admin = await tx.user.findFirst({
      where: { role: { name: "IT_ADMIN" }, isActive: true, ...(mailbox ? { sbuId: actor.sbuId } : {}) },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    const articles = this.articles(await tx.knowledgeArticle.findMany({ orderBy: [{ createdAt: "asc" }, { id: "asc" }] }));
    const selection = mailbox && this.aiRuntime.external ? { source: "local" as const, reason: "PREFLIGHT_UNAVAILABLE" as const }
      : selectTriage(preflight, actor, category.id, inputDigest([data.title, data.description, category.id]), articles, this.aiRuntime.external);
    const localCitations = selection.source === "preflight" ? [] : (await retrieveKnowledge(actor, data.title + "\n" + data.description, articles))
      .evidence.slice(0, 2).map(({ articleId, version, title, excerpt }) => ({ articleId, version, title, excerpt }));
    const runtime = selection.source === "preflight" ? selection.outcome.runtime
      : localTriageRuntime(this.aiOrchestrator.providerName, this.aiOrchestrator.modelName, data.title, data.description, localCitations, selection.reason);
    const workflow = planTicketCreation(
      data,
      { ...category, formSchema: category.formSchema as unknown as ServiceFormField[] },
      actor,
      admin,
      articles,
      selection.source === "preflight" ? precomputedOrchestrator(selection.outcome.decision) : this.aiOrchestrator,
      ticketNumberFor(category.slug, allocation.value, now),
      now, false, false, mailbox ? actor.preferredLanguage ?? "en" : "en", false, mailbox ? "mailbox" : false,
      runtime,
    );
    const ticket = await tx.ticket.create({
      data: {
        ...workflow.ticket,
        customFormPayload: workflow.ticket.customFormPayload as Prisma.InputJsonObject,
      },
    });
    await tx.ticketEvent.createMany({
      data: workflow.events.map(event => ({ ...event, metadata: event.metadata as Prisma.InputJsonObject })),
    });
    if (workflow.approvals.length) {
      await tx.approval.createMany({ data: workflow.approvals.map(row => ({
        ...row,
        expiresAt: row.expiresAt ? new Date(row.expiresAt) : null,
        actionParams: row.actionParams ? row.actionParams as Prisma.InputJsonValue : Prisma.JsonNull,
        consumedAt: row.consumedAt ? new Date(row.consumedAt) : null,
      })) });
    }
    await tx.aIActionLog.create({
      data: {
        ...workflow.aiLog,
        toolOutput: workflow.aiLog.toolOutput === null ? Prisma.DbNull : workflow.aiLog.toolOutput as Prisma.InputJsonObject,
      },
    });
    await this.audit(tx, actor, "TICKET_CREATED", "Ticket", ticket.id,
      mailbox ? { ...workflow.auditDetails, channel: "mailbox" } : workflow.auditDetails);
    await this.intent(tx, ticket, `${ticket.id}-created`, workflow.notification);
    return ticket;
  }
  async addComment(
    actorId: string,
    ticketId: string,
    body: string,
    isInternal = false,
  ) {
    if (
      typeof body !== "string" ||
      body.trim().length < 2 ||
      body.trim().length > 2000 ||
      typeof isInternal !== "boolean"
    )
      fail("VALIDATION_ERROR");
    await this.atomic(async (tx) => {
      const actor = await this.actor(tx, actorId);
      const ticket = await this.ticket(tx, actor, ticketId);
      if (isInternal && !["IT_ADMIN", "CTO"].includes(actor.roleName))
        fail("FORBIDDEN");
      await this.persistComment(tx, actor, ticket, body, isInternal, false);
    });
  }

  async addMailboxReply(tx: Tx, actorId: string, ticketId: string, body: string) {
    const actor = await this.actor(tx, actorId);
    const ticket = await this.ticket(tx, actor, ticketId);
    if (actor.roleName !== 'EMPLOYEE' || actor.id !== ticket.requesterId || actor.sbuId !== ticket.sbuId ||
        ticket.status === 'CLOSED') fail("FORBIDDEN");
    await this.persistComment(tx, actor, ticket, body, false, true);
  }

  private async persistComment(tx: Tx, actor: User, ticket: DbTicket, body: string, isInternal: boolean, mailbox: boolean) {
    const commentId = id("comment");
    await tx.ticketComment.create({ data: {
      id: commentId, ticketId: ticket.id, authorId: actor.id, authorName: actor.displayName, authorRole: actor.roleName,
      body: redactSensitiveData(body.trim()), isInternal, attachments: [],
    } });
    await this.history(tx, actor, ticket, isInternal ? "INTERNAL_NOTE_ADDED" : "COMMENT_ADDED",
      mailbox ? { commentId, channel: "mailbox" } : { commentId }, ticket.status);
    if (!isInternal && !mailbox) await this.intent(tx, ticket, commentId);
  }
  async transition(
    actorId: string,
    ticketId: string,
    version: number,
    status: TicketStatus,
    notes: string,
  ) {
    if (
      !Number.isInteger(version) ||
      version < 0 ||
      typeof notes !== "string" ||
      notes.length > 2000
    )
      fail("VALIDATION_ERROR");
    let escalationReason: string | undefined;
    if (status === "ESCALATED_TO_CTO") {
      try { escalationReason = validateEscalationReason(notes); }
      catch { fail("VALIDATION_ERROR"); }
    }
    return this.atomic(async (tx) => {
      const actor = await this.actor(tx, actorId);
      const ticket = await this.ticket(tx, actor, ticketId);
      if (version !== ticket.version) fail("CONFLICT");
      const check = validateStatusTransition(
        ticket.status,
        status,
        actor.roleName,
        ticket.requesterId === actor.id,
      );
      if (!check.valid) fail("TRANSITION_NOT_ALLOWED");
      let notification: ReturnType<typeof escalationNotification> | undefined;
      if (escalationReason !== undefined) {
        const candidates = await tx.user.findMany({
          where: { role: { name: "CTO" }, isActive: true },
          take: 2,
        });
        const recipient = selectEscalationRecipient(candidates.map(user => ({ ...user, roleName: "CTO" })));
        if (!recipient) fail("CTO_ROUTING_UNAVAILABLE");
        notification = escalationNotification(ticket, actor, recipient, escalationReason);
      }
      const result = await tx.ticket.updateMany({
        where: { id: ticketId, version },
        data: {
          status,
          version: { increment: 1 },
          ...(status === "ESCALATED_TO_CTO"
            ? {
                escalationReason,
                severity: "CRITICAL",
              }
            : {}),
          ...(status === "REOPENED"
            ? { closedAt: null, resolvedAt: null }
            : {}),
          ...(status === "CLOSED" ? { closedAt: new Date() } : {}),
          ...(status === "RESOLVED_PENDING_CONFIRMATION"
            ? { resolvedAt: new Date() }
            : {}),
        },
      });
      if (result.count !== 1) fail("CONFLICT");
      let updated = await tx.ticket.findUniqueOrThrow({
        where: { id: ticketId },
      });
      if (
        status === "REOPENED" &&
        ticket.status === "RESOLVED_PENDING_CONFIRMATION"
      ) {
        const admin = await tx.user.findFirst({
          where: { role: { name: "IT_ADMIN" }, isActive: true },
          orderBy: { id: "asc" },
        });
        await this.history(
          tx,
          actor,
          updated,
          "STATUS_CHANGED_TO_REOPENED",
          {},
          ticket.status,
        );
        updated = await tx.ticket.update({
          where: { id: ticketId },
          data: {
            status: "ASSIGNED_TO_IT",
            assigneeId: admin?.id || null,
            escalationReason:
              redactSensitiveData(notes) ||
              "Requester declined resolution; requested human IT support.",
          },
        });
      }
      if (status === "ESCALATED_TO_CTO") {
        const reason = updated.escalationReason!;
        await this.event(
          tx,
          actor,
          updated,
          "ESCALATED_TO_CTO",
          {
            reason,
            escalatedByRole: actor.roleName,
          },
          ticket.status,
        );
        await this.audit(
          tx,
          actor,
          "TICKET_ESCALATED_TO_CTO",
          "Ticket",
          ticketId,
          {
            ticketNumber: ticket.ticketNumber,
            fromStatus: ticket.status,
            reason,
          },
        );
      } else {
        await this.history(
          tx,
          actor,
          updated,
          `STATUS_CHANGED_TO_${updated.status}`,
          { notes: redactSensitiveData(notes) },
          updated.status !== status ? "REOPENED" : ticket.status,
        );
      }
      await this.intent(tx, updated, `${ticketId}-v${updated.version}`, notification);
      return updated;
    });
  }
  async decideApproval(
    actorId: string,
    approvalId: string,
    decision: "APPROVED" | "REJECTED",
    notes: string,
  ) {
    if (
      !["APPROVED", "REJECTED"].includes(decision) ||
      typeof notes !== "string" ||
      !notes.trim() ||
      notes.length > 2000
    )
      fail("VALIDATION_ERROR");
    await this.atomic(async (tx) => {
      const actor = await this.actor(tx, actorId);
      const approval = await tx.approval.findUnique({
        where: { id: approvalId },
      });
      if (!approval) fail("NOT_FOUND");
      if (
        !["IT_ADMIN", "CTO"].includes(actor.roleName) ||
        (approval.requiredRole === "CTO" && actor.roleName !== "CTO")
      )
        fail("FORBIDDEN");
      const ticket = await this.ticket(tx, actor, approval.ticketId);
      const result = await tx.approval.updateMany({
        where: { id: approvalId, status: "PENDING", version: approval.version },
        data: {
          status: decision,
          version: { increment: 1 },
          approverId: actor.id,
          decidedAt: new Date(),
          decisionNotes: redactSensitiveData(notes.trim()),
        },
      });
      if (result.count !== 1) fail("CONFLICT");
      const decisionNotes = redactSensitiveData(notes.trim());
      await this.event(
        tx,
        actor,
        ticket,
        `APPROVAL_${decision}`,
        {
          approvalId,
          actionType: approval.actionType,
          decision,
          decisionNotes,
        },
        ticket.status,
      );
      await this.audit(
        tx,
        actor,
        `APPROVAL_${decision}`,
        "Approval",
        approvalId,
        {
          ticketId: ticket.id,
          actionType: approval.actionType,
          decision,
          decisionNotes,
        },
      );
      await this.intent(tx, ticket, approvalId);
    });
  }
  async acknowledgeCustody(actorId: string, assetId: string, version: number) {
    if (!Number.isInteger(version) || version < 0) fail("VALIDATION_ERROR");
    await this.atomic(async (tx) => {
      const actor = await this.actor(tx, actorId);
      const asset = await tx.asset.findUnique({ where: { id: assetId } });
      if (!asset) fail("NOT_FOUND");
      if (
        !["IT_ADMIN", "CTO"].includes(actor.roleName) &&
        (asset.assignedUserId !== actor.id || asset.sbuId !== actor.sbuId)
      )
        fail("FORBIDDEN");
      if (
        asset.assignedUserId &&
        asset.status === "ASSIGNED" &&
        asset.handoverAckStatus === "ACKNOWLEDGED"
      )
        return;
      if (
        !asset.assignedUserId ||
        asset.status !== "HANDOVER_PENDING_ACK" ||
        asset.handoverAckStatus !== "PENDING_EMPLOYEE_ACK"
      )
        fail("ASSET_STATE_CONFLICT");
      const assigned = await tx.user.findUniqueOrThrow({
        where: { id: asset.assignedUserId },
      });
      if (assigned.sbuId !== asset.sbuId) fail("INVALID_REFERENCE");
      const history = [
        ...(asset.history as Prisma.InputJsonValue[]),
        {
          date: new Date().toISOString(),
          action: "EMPLOYEE_ACKNOWLEDGED_HANDOVER",
          actorEmail: actor.email,
          notes: `Digitally acknowledged custody by ${actor.displayName}`,
        },
      ];
      const result = await tx.asset.updateMany({
        where: { id: assetId, version },
        data: {
          version: { increment: 1 },
          status: "ASSIGNED",
          handoverAckStatus: "ACKNOWLEDGED",
          history,
        },
      });
      if (result.count !== 1) fail("CONFLICT");
      await this.audit(
        tx,
        actor,
        "ASSET_HANDOVER_ACKNOWLEDGED",
        "Asset",
        assetId,
      );
    });
  }
}
