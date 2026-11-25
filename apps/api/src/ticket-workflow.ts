import type { AutomationAdmission } from './automation-repository.ts';
import { unlockRunbook } from '../../../packages/shared/src/synthetic-unlock.ts';
import { mailboxRunbook, privilegedDefinition } from '../../../packages/shared/src/synthetic-mailbox.ts';
import { printerRunbook, printerSymptom } from '../../../packages/shared/src/synthetic-printer.ts';
import crypto from "node:crypto";
import {
  redactSensitiveData,
  validateServicePayload,
  type AIActionLog,
  type Approval,
  type CreateTicketInput,
  type KnowledgeArticle,
  type ServiceCategory,
  type Ticket,
  type TicketEvent,
  type TicketSeverity,
  type User,
} from "../../../packages/shared/src/index.ts";
import type { DeterministicMockAIOrchestrator } from "../../../packages/connectors/src/index.ts";
import { approvalParamsForAction, bindApproval, calculateSlaDeadlines } from "./functional-extension.ts";

import { networkSymptom, hasNetworkDiagnosticScope } from "../../../packages/shared/src/synthetic-network.ts";

import { outlookTopic } from "../../../packages/shared/src/synthetic-outlook.ts";
import { automationRunbooks, selectRunbook } from "../../../packages/shared/src/automation-runbooks.ts";

export function ticketNumberFor(
  slug: string,
  sequence: number,
  now: Date,
): string {
  return `${slug.includes("incident") ? "INC" : "REQ"}-${now.getUTCFullYear()}-${sequence}`;
}

/** Keep allocation and the resulting workflow in the caller's transaction. */
export function planTicketCreation(
  validInput: CreateTicketInput,
  category: Pick<
    ServiceCategory,
    | "id"
    | "slug"
    | "name"
    | "formSchema"
    | "defaultSeverity"
    | "slaResponseMinutes"
    | "slaResolutionMinutes"
    | "aiEligible"
    | "requiresApprovalRole"
  >,
  currentUser: Pick<User, "id" | "displayName" | "email" | "sbuId" | "sbuCode">,
  itAdmin: Pick<User, "id" | "email"> | null | undefined,
  knowledgeArticles: KnowledgeArticle[],
  aiOrchestrator: Pick<DeterministicMockAIOrchestrator, "evaluateTicket"> & { providerName: string },
  ticketNumber: string,
  now: Date,
  automationEnabled = false,
  privilegedEnabled = false,
) {
  const events: TicketEvent[] = [];
  const approvals: Approval[] = [];

  const slaDeadlines = calculateSlaDeadlines(
    category.slaResponseMinutes,
    category.slaResolutionMinutes,
    now,
  );
  const slaDue = slaDeadlines.resolutionDueAt;
  const customFormPayload = validateServicePayload(category.formSchema, validInput.customFormPayload);
  for (const field of category.formSchema) {
    const value = customFormPayload[field.key];
    if (field.type === "textarea" && typeof value === "string") {
      customFormPayload[field.key] = redactSensitiveData(value);
    }
  }
  // Create initial ticket in NEW status
  const ticket: Ticket = {
    id: `ticket-${crypto.randomUUID()}`,
    ticketNumber,
    title: validInput.title,
    description: validInput.description,
    status: "NEW",
    severity: validInput.severity || category.defaultSeverity,
    sbuId: currentUser.sbuId,
    requesterId: currentUser.id,
    assigneeId: null,
    serviceCategoryId: category.id,
    customFormPayload,
    aiSummary: null,
    aiSuggestedFix: null,
    aiConfidence: null,
    escalationReason: null,
    slaDueAt: slaDue,
    slaResponseDueAt: slaDeadlines.responseDueAt,
    slaResolutionDueAt: slaDeadlines.resolutionDueAt,
    slaBreached: false,
    slaBreachedAt: null,
    slaEscalatedAt: null,
    resolvedAt: null,
    closedAt: null,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };

  // Event 1: Created (NEW)
  events.push({
    id: crypto.randomUUID(),
    ticketId: ticket.id,
    actorId: currentUser.id,
    actorName: currentUser.displayName,
    eventType: "TICKET_CREATED",
    fromStatus: null,
    toStatus: "NEW",
    metadata: { ticketNumber: ticket.ticketNumber, category: category.slug },
    createdAt: now.toISOString(),
  });

  // Event 2: Triaged (NEW -> TRIAGED -> AI_HANDLING)
  ticket.status = "TRIAGED";
  events.push({
    id: crypto.randomUUID(),
    ticketId: ticket.id,
    actorId: null,
    actorName: "Automated Workflow Engine",
    eventType: "TICKET_TRIAGED",
    fromStatus: "NEW",
    toStatus: "TRIAGED",
    metadata: { slaDueAt: slaDue },
    createdAt: now.toISOString(),
  });

  ticket.status = "AI_HANDLING";
  events.push({
    id: crypto.randomUUID(),
    ticketId: ticket.id,
    actorId: null,
    actorName: "Deterministic Mock AI Orchestrator",
    eventType: "AI_HANDLING_STARTED",
    fromStatus: "TRIAGED",
    toStatus: "AI_HANDLING",
    metadata: { provider: aiOrchestrator.providerName },
    createdAt: now.toISOString(),
  });

  // Evaluate with Deterministic Mock AI & Policy Engine
  const aiDecision = aiOrchestrator.evaluateTicket({
    title: ticket.title,
    description: ticket.description,
    categorySlug: category.slug,
    sbuCode: currentUser.sbuCode,
    knowledgeBase: knowledgeArticles,
  });

  ticket.title = redactSensitiveData(ticket.title);
  ticket.description = redactSensitiveData(ticket.description);

  if (category.requiresApprovalRole && aiDecision.canAutoResolve) {
    aiDecision.canAutoResolve = false;
    aiDecision.escalateToIT = true;
    aiDecision.policyDecision = "REQUIRES_HUMAN_APPROVAL";
    aiDecision.escalationReason = "Service category requires human approval.";
    aiDecision.suggestedResponse =
      "Your request has been routed to IT for approval.";
  }

  // Final severity policy also controls the returned decision and execution
  // record, not only the ticket state. A low-risk suggestion cannot claim
  // autonomous resolution when requester/classifier priority requires IT.
  if (
    [ticket.severity, aiDecision.recommendedSeverity].some(
      (s) => s === "HIGH" || s === "CRITICAL",
    )
  ) {
    aiDecision.canAutoResolve = false;
    aiDecision.escalateToIT = true;
    aiDecision.escalationReason ||=
      "HIGH/CRITICAL severity requires human IT review.";
    if (aiDecision.policyDecision === "ALLOWED_LOW_RISK")
      aiDecision.policyDecision = "ESCALATE_TO_IT";
  }

  const runbook = automationEnabled && aiDecision.policyDecision === "ALLOWED_LOW_RISK" &&
    aiDecision.canAutoResolve && category.aiEligible && !category.requiresApprovalRole
    ? selectRunbook(category.slug, aiDecision.proposedTool)
    : undefined;
  const diagnosticText = ticket.title + " " + ticket.description;
  const eligibleDiagnostic = runbook?.kind === "network" ? hasNetworkDiagnosticScope(diagnosticText)
    : runbook?.kind === "outlook" ? outlookTopic(diagnosticText) !== null
      : runbook?.kind === "printer" && printerSymptom(diagnosticText) !== null;
  let automationAdmission: AutomationAdmission | null = runbook && eligibleDiagnostic ? {
    ticketId: ticket.id, requesterId: ticket.requesterId, sbuId: ticket.sbuId,
    runbookId: runbook.id, runbookVersion: runbook.version,
    symptom: runbook.kind === "network" ? networkSymptom(diagnosticText) : null,
  } : null;
  if (automationAdmission) {
    aiDecision.canAutoResolve = false;
    aiDecision.toolOutput = null;
    aiDecision.suggestedResponse = runbook?.kind === "outlook"
      ? "AIIT is preparing step-by-step email setup instructions for you. Refresh this request in a moment to view them."
      : runbook?.kind === "printer" ? "AIIT is checking your office printer and print queue now. Refresh this request in a moment to see what we found."
      : "AIIT is checking your office network connection now. Refresh this request in a moment to see the result.";
  }

  if (!automationAdmission && (automationEnabled || category.slug === printerRunbook.category) && aiDecision.canAutoResolve &&
      automationRunbooks.some(entry => entry.category === category.slug)) {
    aiDecision.canAutoResolve = false;
    aiDecision.escalateToIT = true;
    aiDecision.policyDecision = "ESCALATE_TO_IT";
    aiDecision.toolOutput = null;
    aiDecision.suggestedResponse = "We sent your request to IT Support so a team member can check it directly.";
    aiDecision.escalationReason = "Sent to IT Support because this problem requires a closer check by a specialist.";
  }

  const aiLog: AIActionLog = {
    id: `ailog-${crypto.randomUUID()}`,
    ticketId: ticket.id,
    provider: aiDecision.provider,
    modelName: aiDecision.modelName,
    redactedPrompt: aiDecision.redactedPrompt,
    classification: aiDecision.classification,
    recommendedSeverity: aiDecision.recommendedSeverity,
    confidence: aiDecision.confidence,
    proposedTool: aiDecision.proposedTool,
    policyDecision: aiDecision.policyDecision,
    dryRun: aiDecision.dryRun,
    toolOutput: aiDecision.toolOutput,
    escalatedToIT: aiDecision.escalateToIT,
    createdAt: now.toISOString(),
  };

  // A requester's chosen priority may raise severity, but cannot lower a
  // critical/high severity determined by the policy-governed classifier.
  const severityRank: Record<TicketSeverity, number> = {
    LOW: 0,
    MEDIUM: 1,
    HIGH: 2,
    CRITICAL: 3,
  };
  if (
    severityRank[aiDecision.recommendedSeverity] > severityRank[ticket.severity]
  ) {
    ticket.severity = aiDecision.recommendedSeverity;
  }
  ticket.aiSummary = `Classification: ${aiDecision.classification} (${Math.round(aiDecision.confidence * 100)}% confidence) | Policy: ${aiDecision.policyDecision}`;
  ticket.aiSuggestedFix = aiDecision.suggestedResponse;
  ticket.aiConfidence = aiDecision.confidence;

  // High/critical requests always require human review, even when text resembles a low-risk FAQ.
  if (automationAdmission) {
    // The run and ticket commit together; only evidence may advance this path.
  } else if (
    aiDecision.canAutoResolve &&
    category.aiEligible &&
    !category.requiresApprovalRole &&
    aiDecision.policyDecision !== "REQUIRES_HUMAN_APPROVAL" &&
    severityRank[ticket.severity] < severityRank.HIGH
  ) {
    // Transition AI_HANDLING -> RESOLVED_PENDING_CONFIRMATION
    ticket.status = "RESOLVED_PENDING_CONFIRMATION";
    ticket.resolvedAt = now.toISOString();
    events.push({
      id: crypto.randomUUID(),
      ticketId: ticket.id,
      actorId: null,
      actorName: "Deterministic Mock AI Orchestrator",
      eventType: "AI_PROPOSED_RESOLUTION",
      fromStatus: "AI_HANDLING",
      toStatus: "RESOLVED_PENDING_CONFIRMATION",
      metadata: {
        classification: aiDecision.classification,
        confidence: aiDecision.confidence,
        proposedTool: aiDecision.proposedTool,
      },
      createdAt: now.toISOString(),
    });
  } else {
    // Route to IT Administrator Queue (AI_HANDLING -> ASSIGNED_TO_IT)
    ticket.status = "ASSIGNED_TO_IT";
    ticket.assigneeId = itAdmin?.id || null;
    ticket.escalationReason =
      aiDecision.escalationReason || "Routed to IT Administrator queue.";
    events.push({
      id: crypto.randomUUID(),
      ticketId: ticket.id,
      actorId: null,
      actorName: "Deterministic Mock AI Orchestrator",
      eventType: "ASSIGNED_TO_IT_QUEUE",
      fromStatus: "AI_HANDLING",
      toStatus: "ASSIGNED_TO_IT",
      metadata: {
        reason: ticket.escalationReason,
        policyDecision: aiDecision.policyDecision,
        assignedTo: itAdmin?.email || "IT Queue",
      },
      createdAt: now.toISOString(),
    });

    const privileged = privilegedDefinition(category.slug === unlockRunbook.category ? unlockRunbook.id :
      category.slug === mailboxRunbook.category ? mailboxRunbook.id : "");
    const eligiblePrivileged = privileged && privilegedEnabled && aiDecision.proposedTool === privileged.tool &&
      aiDecision.policyDecision === "REQUIRES_HUMAN_APPROVAL" && severityRank[ticket.severity] < severityRank.HIGH;
    // The fictional unlock gets an approval only when an exact action can be bound.
    if (privileged ? eligiblePrivileged : category.requiresApprovalRole || aiDecision.policyDecision === "REQUIRES_HUMAN_APPROVAL") {
      const actionType = privileged ? privileged.action : category.slug.toUpperCase().replace(/-/g, "_");
      const approval: Approval = bindApproval({
        id: `approval-${crypto.randomUUID()}`,
        ticketId: ticket.id,
        actionType,
        requiredRole: category.requiresApprovalRole || "IT_ADMIN",
        status: "PENDING",
        requestedById: currentUser.id,
        approverId: null,
        justification: `Approval required for ${category.name}: ${ticket.title}`,
        decisionNotes: null,
        decidedAt: null,
        createdAt: now.toISOString(),
      }, approvalParamsForAction(actionType, ticket), now, privileged ? 15 : 60);
      approvals.push(approval);
      if (eligiblePrivileged) {
        automationAdmission = {
          ticketId: ticket.id, requesterId: ticket.requesterId, sbuId: ticket.sbuId,
          runbookId: privileged.id, runbookVersion: privileged.version, symptom: null, approvalId: approval.id,
        };
      }
    }
    if (privileged && !eligiblePrivileged) ticket.aiSuggestedFix = "IT will review this request. No fictional action is pending.";
  }

  const auditDetails = {
    ticketNumber: ticket.ticketNumber,
    resultingStatus: ticket.status,
    severity: ticket.severity,
    classifierSeverity: aiDecision.recommendedSeverity,
    aiClassification: aiDecision.classification,
  };
  const statusIntro =
    ticket.status === "RESOLVED_PENDING_CONFIRMATION"
      ? "We found steps that may solve your problem. Please try them and confirm whether everything is working, or let us know if you still need help from IT Support."
      : ticket.status === "AI_HANDLING"
        ? "AIIT is checking your problem right now. No action is needed from you yet."
        : approvals.length > 0
          ? "Your request is with IT Support and waiting for required approval. We will notify you as soon as it is reviewed."
          : "IT Support is handling your request and will update you soon.";
  const subjectLabel =
    ticket.status === "RESOLVED_PENDING_CONFIRMATION"
      ? "Possible solution ready — please confirm"
      : ticket.status === "AI_HANDLING"
        ? "Your support request has been received — AIIT is checking it"
        : "Your support request has been received — IT Support will help you";
  const notification = {
    ticketId: ticket.id,
    recipientId: currentUser.id,
    recipientEmail: currentUser.email,
    subject: redactSensitiveData(
      `[${ticket.ticketNumber}] ${subjectLabel}: ${ticket.title}`,
    ),
    body: redactSensitiveData(
      `Hello ${currentUser.displayName},\n\n${statusIntro}\n\nRequest Number: ${ticket.ticketNumber}\n${ticket.aiSuggestedFix ? `\n${ticket.aiSuggestedFix}` : ""}`,
    ),
  };
  return {
    ticket,
    events,
    approvals,
    aiLog,
    aiDecision,
    auditDetails,
    notification,
    automationAdmission,
  };
}

export function escalationNotification(
  ticket: Pick<Ticket, "id" | "ticketNumber" | "title">,
  actor: Pick<User, "displayName">,
  recipient: Pick<User, "id" | "email">,
  reason: string,
) {
  return {
    ticketId: ticket.id,
    recipientId: recipient.id,
    recipientEmail: recipient.email,
    subject: redactSensitiveData(
      `[${ticket.ticketNumber}] Sent to the CTO for review: ${ticket.title}`,
    ),
    body: redactSensitiveData(
      `Support request ${ticket.ticketNumber} was sent to the CTO for executive review by ${actor.displayName}.\n\nWhy this needs attention: ${reason}`,
    ),
  };
}
