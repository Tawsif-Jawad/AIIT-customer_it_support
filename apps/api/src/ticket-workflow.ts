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
import { redactCredentials, type AIRuntimeMetadata } from "../../../packages/shared/src/ai-orchestrator-contract.ts";

/** Audit label for the AI actor: the real provider, never a hard-coded mock name. */
export function aiActorName(provider: string, fallback = false): string {
  return `AIIT AI Orchestrator (${provider}${fallback ? ", fallback" : ""})`;
}

/** Compact, value-free runtime record for events and audit details. */
export function aiRuntimeAudit(runtime: AIRuntimeMetadata) {
  return {
    provider: runtime.provider,
    model: runtime.model,
    modelVersion: runtime.modelVersion,
    promptVersion: runtime.promptVersion,
    fallback: runtime.fallback,
    fallbackReason: runtime.fallbackReason,
    rejectedFields: runtime.rejectedFields,
    attempts: runtime.attempts,
    // Named to avoid the audit redactor's credential-key filter ("token").
    usage: runtime.usage ? { input: runtime.usage.inputTokens, output: runtime.usage.outputTokens } : null,
    estimatedCostMicroUsd: runtime.estimatedCostMicroUsd,
    latencyMs: Math.round(runtime.latencyMs),
    cached: runtime.cached,
    grounded: runtime.grounded,
    citedArticleVersions: runtime.citedArticleVersions,
    language: runtime.language,
  };
}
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
  language: "en" | "bn" = "en",
  waitForSocc = false,
  diagnosticReview: boolean | "mailbox" = false,
  runtime?: AIRuntimeMetadata,
) {
  const aiActor = aiActorName(runtime?.provider ?? aiOrchestrator.providerName, runtime?.fallback ?? false);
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
    actorName: aiActor,
    eventType: "AI_HANDLING_STARTED",
    fromStatus: "TRIAGED",
    toStatus: "AI_HANDLING",
    metadata: runtime ? { provider: runtime.provider, ai: aiRuntimeAudit(runtime) } : { provider: aiOrchestrator.providerName },
    createdAt: now.toISOString(),
  });

  // Policy-governed evaluation. For external providers the advisory was computed before
  // this (transactional) planning step and is supplied as a precomputed decision.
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

  if (diagnosticReview) {
    aiDecision.canAutoResolve = false;
    aiDecision.escalateToIT = true;
    aiDecision.proposedTool = null;
    aiDecision.toolOutput = null;
    if (aiDecision.policyDecision === "ALLOWED_LOW_RISK")
      aiDecision.policyDecision = "ESCALATE_TO_IT";
    aiDecision.escalationReason ||= "Measured office diagnostics require IT review.";
  }

  if (diagnosticReview === "mailbox") {
    if (aiDecision.policyDecision !== "BLOCKED_BY_POLICY") aiDecision.policyDecision = "ESCALATE_TO_IT";
    aiDecision.escalationReason = "Email intake requires IT review.";
    aiDecision.suggestedResponse = language === "bn"
      ? "আইটি সাপোর্ট আপনার ইমেইল পর্যালোচনা করবে।"
      : "IT Support will review your email.";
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
    aiDecision.proposedTool = null;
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
      ? (language === "bn" ? "AIIT ইমেইল সেটআপের ধাপগুলো তৈরি করছে। একটু পরে এই অনুরোধটি আবার দেখুন।"
        : "AIIT is preparing email setup steps. Check this request again in a moment.")
      : runbook?.kind === "printer"
        ? (language === "bn" ? "AIIT প্রিন্টারটি যাচাই করছে। একটু পরে এই অনুরোধটি আবার দেখুন।"
          : "AIIT is checking the printer. Check this request again in a moment.")
        : (language === "bn" ? "AIIT ইন্টারনেট সংযোগ যাচাই করছে। একটু পরে এই অনুরোধটি আবার দেখুন।"
          : "AIIT is checking the internet connection. Check this request again in a moment.");
  }

  if (!automationAdmission && (automationEnabled || category.slug === printerRunbook.category) && aiDecision.canAutoResolve &&
      automationRunbooks.some(entry => entry.category === category.slug)) {
    aiDecision.canAutoResolve = false;
    aiDecision.escalateToIT = true;
    aiDecision.policyDecision = "ESCALATE_TO_IT";
    aiDecision.toolOutput = null;
    aiDecision.suggestedResponse = language === "bn"
      ? "আইটি সাপোর্ট আপনার অনুরোধটি দেখবে। পরের খবর এই অনুরোধেই পাবেন।"
      : "IT Support will check this for you. Look here for updates.";
    aiDecision.escalationReason = "Sent to IT Support because this problem requires a closer check by a specialist.";
  }

  const aiLog: AIActionLog = {
    id: `ailog-${crypto.randomUUID()}`,
    ticketId: ticket.id,
    provider: aiDecision.provider,
    modelName: aiDecision.modelName,
    redactedPrompt: redactCredentials(aiDecision.redactedPrompt),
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
  ticket.aiSuggestedFix = redactCredentials(aiDecision.suggestedResponse);
  ticket.aiConfidence = aiDecision.confidence;

  // High/critical requests always require human review, even when text resembles a low-risk FAQ.
  if (automationAdmission || (waitForSocc && severityRank[ticket.severity] < severityRank.HIGH &&
      aiDecision.policyDecision !== "BLOCKED_BY_POLICY" && aiDecision.policyDecision !== "REQUIRES_HUMAN_APPROVAL")) {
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
      actorName: aiActor,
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
      actorName: aiActor,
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
    if (diagnosticReview !== "mailbox" && (privileged ? eligiblePrivileged : category.requiresApprovalRole || aiDecision.policyDecision === "REQUIRES_HUMAN_APPROVAL")) {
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
    ...(runtime ? { aiRuntime: aiRuntimeAudit(runtime) } : {}),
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
  const banglaStatus = ticket.status === "RESOLVED_PENDING_CONFIRMATION"
    ? ["সম্ভাব্য সমাধান পেয়েছি", "ধাপগুলো চেষ্টা করে দেখুন। সমস্যা ঠিক হয়েছে কি না, বা আইটি সাপোর্টের সাহায্য লাগবে কি না, আমাদের জানান।"]
    : ticket.status === "AI_HANDLING"
      ? ["AIIT আপনার সমস্যা দেখছে", "এখন আপনার কিছু করার দরকার নেই।"]
      : ["আইটি সাপোর্ট আপনার অনুরোধ পেয়েছে", approvals.length > 0
        ? "প্রয়োজনীয় অনুমোদনের জন্য অপেক্ষা চলছে। পর্যালোচনা শেষে আপনাকে জানাব।"
        : "আইটি সাপোর্ট আপনার অনুরোধ দেখছে। নতুন খবর পেলে আপনাকে জানাব।"];
  const bangla = language === "bn";
  const notification = {
    ticketId: ticket.id,
    recipientId: currentUser.id,
    recipientEmail: currentUser.email,
    subject: redactSensitiveData(
      `[${ticket.ticketNumber}] ${bangla ? banglaStatus[0] : subjectLabel}: ${ticket.title}`,
    ),
    body: redactSensitiveData(
      `${bangla ? "শুভেচ্ছা" : "Hello"} ${currentUser.displayName},\n\n${bangla ? banglaStatus[1] : statusIntro}\n\n${bangla ? "অনুরোধ নম্বর" : "Request Number"}: ${ticket.ticketNumber}\n${ticket.aiSuggestedFix ? `\n${ticket.aiSuggestedFix}` : ""}`,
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
  recipient: Pick<User, "id" | "email"> & { preferredLanguage?: string | null },
  reason: string,
) {
  const bangla = recipient.preferredLanguage === "bn";
  return {
    ticketId: ticket.id,
    recipientId: recipient.id,
    recipientEmail: recipient.email,
    subject: redactSensitiveData(
      `[${ticket.ticketNumber}] ${bangla ? "সিটিওর পর্যালোচনার জন্য পাঠানো হয়েছে" : "Sent to the CTO for review"}: ${ticket.title}`,
    ),
    body: redactSensitiveData(
      bangla
        ? `${actor.displayName} অনুরোধ ${ticket.ticketNumber} সিটিওর পর্যালোচনার জন্য পাঠিয়েছেন।\n\nপর্যালোচনার কারণ: ${reason}`
        : `Support request ${ticket.ticketNumber} was sent to the CTO for executive review by ${actor.displayName}.\n\nWhy this needs attention: ${reason}`,
    ),
  };
}
