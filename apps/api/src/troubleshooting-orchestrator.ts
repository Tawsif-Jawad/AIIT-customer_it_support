/**
 * TC-3R.1 durable troubleshooting orchestration.
 *
 * Employee request (Ask AIIT ticket) -> provider decision -> independent policy -> existing secure
 * terminal engine -> device agent -> sanitized evidence -> provider interpretation -> repair proposal
 * -> existing approval system -> repair -> independent verification job -> employee confirmation or IT.
 *
 * Session state is event-sourced into existing TicketEvent rows (eventType AI_TROUBLESHOOT_*), so it
 * persists in both JSON and PostgreSQL modes without a new table. The latest snapshot wins.
 * The model proposes only. Device, approval, risk, privileges and eligibility are decided here and
 * again inside TerminalExecutionService.createExecutionJob.
 */
import crypto from 'node:crypto';
import {
  DECISION_CONTRACT_VERSION, decisionSchemaDigest, resolveTroubleshootingRunbook, type DecisionStage, type TroubleshootingDecision,
} from '../../../packages/shared/src/ai-decision-contract.ts';
import {
  getRegistryCommand, redactSensitiveData, sanitizeTerminalOutput, validateCommandParameters,
  type Approval, type ManagedDevice, type Ticket, type TerminalExecutionJob, type User,
} from '../../../packages/shared/src/index.ts';
import type { DatabaseState, RequestStore } from './store.ts';
import type { TerminalExecutionService } from './terminal-service.ts';
import { ticketHandoffReason } from './troubleshooting-policy.ts';
import {
  decisionCatalogue, minimizeText, type DecisionFailure, type DecisionOutcome, type DecisionRequest,
  type PlanningMode, type ProviderMetadata, type TroubleshootingDecisionProvider,
} from './troubleshooting-provider.ts';

export const sessionStates = [
  'PROBLEM_RECEIVED', 'CLARIFICATION_REQUIRED', 'PLANNING', 'DIAGNOSTIC_PROPOSED', 'DIAGNOSTIC_QUEUED', 'DIAGNOSTIC_RUNNING',
  'DIAGNOSTIC_COMPLETED', 'EVIDENCE_INTERPRETATION', 'REPAIR_PROPOSED', 'APPROVAL_REQUIRED', 'REPAIR_QUEUED', 'REPAIR_RUNNING',
  'VERIFICATION_PENDING', 'EMPLOYEE_CONFIRMATION_PENDING', 'RESOLVED', 'ESCALATED', 'REVIEW_REQUIRED', 'FAILED', 'CANCELLED',
] as const;
export type SessionState = typeof sessionStates[number];
const terminal = new Set<SessionState>(['RESOLVED', 'ESCALATED', 'REVIEW_REQUIRED', 'FAILED', 'CANCELLED']);

export const sessionLimits = { modelRequests: 4, diagnostics: 2, repairs: 1, clarifications: 1, minConfidence: 0.7 } as const;
const pendingStaleMs = 60_000;
const eligibleCategories = new Set(['internet-connectivity', 'outlook-configuration']);

export interface TroubleshootingSession {
  sessionId: string;
  ticketId: string;
  state: SessionState;
  seq: number;
  contractVersion: string;
  schemaDigest: string;
  planningMode: PlanningMode;
  providerModel: string | null;
  fallbackReason: string | null;
  deviceId: string | null;
  platform: string | null;
  modelRequestCount: number;
  diagnosticAttempts: number;
  repairAttempts: number;
  clarifications: number;
  runbooks: string[];
  jobs: { jobId: string; role: 'DIAGNOSTIC' | 'REPAIR' | 'VERIFICATION'; runbookRef: string; planningMode: PlanningMode }[];
  approvalIds: string[];
  verification: { jobId: string; verified: boolean; summary: string; checkedAt: string }[];
  correlationIds: string[];
  activeJobId: string | null;
  pendingModelRequest: { correlationId: string; stage: DecisionStage; startedAt: string; evidenceJobId: string | null; clarificationCommentId: string | null } | null;
  lastInterpretation: { outcome: string; summary: string } | null;
  rejectedProposals: { code: string; at: string }[];
  validationFailures: { stage: string; codes: string[]; schemaDigest: string; correlationId: string }[];
  employeeExplanation: string | null;
  failureReason: string | null;
  ticketVersion: string;
  createdAt: string;
  updatedAt: string;
}

/** Runs an operation in its own committed store transaction. Returning false commits nothing. */
export type TransactionRunner = (ticketId: string, operation: (state: DatabaseState) => Promise<boolean> | boolean) => Promise<void>;

export interface OrchestratorDeps {
  store: RequestStore;
  terminal: TerminalExecutionService;
  provider: TroubleshootingDecisionProvider;
  notify(notification: { ticketId: string; recipientId: string; recipientEmail: string; subject: string; body: string }): Promise<unknown>;
  audit(entry: { action: string; resource: string; resourceId: string; sbuId: string; details: Record<string, unknown> }): void;
  /** Deterministic fallback is limited to a read-only intake diagnostic. */
  allowDeterministicFallback?: boolean;
}

type Policy = { ok: true; entryId: string; version: string; params: Record<string, string | number>; device: ManagedDevice }
  | { ok: false; code: string };

const fallbackEligible = new Set<DecisionFailure>(['TIMEOUT', 'QUOTA', 'BILLING', 'UNAVAILABLE', 'TRANSPORT', 'AUTHENTICATION', 'BUDGET_EXHAUSTED']);
const nowIso = () => new Date().toISOString();

export class TroubleshootingOrchestrator {
  readonly provider: TroubleshootingDecisionProvider;
  private readonly deps: OrchestratorDeps;
  private readonly inFlight = new Set<string>();
  private readonly queue: { ticketId: string; correlationId: string }[] = [];
  private draining: Promise<void> | null = null;

  constructor(deps: OrchestratorDeps) {
    this.deps = deps;
    this.provider = deps.provider;
    deps.terminal.orchestratedJob = (state, job) => !!this.sessionForJob(state, job.id);
  }

  // -------------------------------------------------------------------------
  // Session persistence (event-sourced in TicketEvent)
  // -------------------------------------------------------------------------
  getSession(state: DatabaseState, ticketId: string): TroubleshootingSession | null {
    let latest: TroubleshootingSession | null = null;
    for (const event of state.ticketEvents) {
      if (event.ticketId !== ticketId || !event.eventType.startsWith('AI_TROUBLESHOOT_')) continue;
      const snapshot = (event.metadata as { session?: TroubleshootingSession } | null)?.session;
      if (snapshot && (!latest || snapshot.seq > latest.seq)) latest = snapshot;
    }
    return latest ? structuredClone(latest) : null;
  }

  private sessionForJob(state: DatabaseState, jobId: string) {
    const job = (state.terminalExecutionJobs ?? []).find(row => row.id === jobId);
    if (!job?.ticketId) return null;
    const session = this.getSession(state, job.ticketId);
    return session?.jobs.some(row => row.jobId === jobId) ? session : null;
  }

  private write(state: DatabaseState, ticket: Ticket, session: TroubleshootingSession, next: SessionState, detail: Record<string, unknown> = {}) {
    const from = session.state;
    session.state = next;
    session.seq += 1;
    session.updatedAt = nowIso();
    session.ticketVersion = ticket.updatedAt;
    state.ticketEvents.push({
      id: crypto.randomUUID(), ticketId: ticket.id, actorId: null, actorName: 'AIIT Troubleshooting Orchestrator',
      eventType: `AI_TROUBLESHOOT_${next}`, fromStatus: ticket.status, toStatus: ticket.status,
      metadata: { session: structuredClone(session), fromState: from, ...detail } as never,
      createdAt: session.updatedAt,
    });
  }

  private touch(ticket: Ticket, status?: Ticket['status']) {
    if (status) ticket.status = status;
    ticket.updatedAt = nowIso();
  }

  // -------------------------------------------------------------------------
  // Entry: Ask AIIT intake
  // -------------------------------------------------------------------------
  eligible(state: DatabaseState, ticket: Ticket) {
    const category = state.serviceCategories.find(row => row.id === ticket.serviceCategoryId);
    return !!category && eligibleCategories.has(category.slug) && category.aiEligible && !category.requiresApprovalRole;
  }

  async startIntake(state: DatabaseState, ticketId: string): Promise<TroubleshootingSession | null> {
    const ticket = state.tickets.find(row => row.id === ticketId);
    if (!ticket || !this.eligible(state, ticket) || this.getSession(state, ticket.id)) return null;
    const created = nowIso();
    const session: TroubleshootingSession = {
      sessionId: `tss-${crypto.randomUUID()}`, ticketId: ticket.id, state: 'PROBLEM_RECEIVED', seq: 0,
      contractVersion: DECISION_CONTRACT_VERSION, schemaDigest: decisionSchemaDigest,
      planningMode: this.provider.mode, providerModel: this.provider.model, fallbackReason: null,
      deviceId: null, platform: null, modelRequestCount: 0, diagnosticAttempts: 0, repairAttempts: 0, clarifications: 0,
      runbooks: [], jobs: [], approvalIds: [], verification: [], correlationIds: [], activeJobId: null,
      pendingModelRequest: null, lastInterpretation: null, rejectedProposals: [], validationFailures: [],
      employeeExplanation: null, failureReason: null, ticketVersion: ticket.updatedAt, createdAt: created, updatedAt: created,
    };
    const device = this.authorizedDevice(state, ticket);
    session.deviceId = device?.id ?? null;
    session.platform = device?.platform ?? null;
    this.write(state, ticket, session, 'PROBLEM_RECEIVED');

    // Model-independent prechecks run before any provider request.
    const handoff = ticketHandoffReason(ticket.severity, redactSensitiveData(`${ticket.title} ${ticket.description}`).toLowerCase());
    if (handoff) return this.escalate(state, ticket, session, `POLICY_PRECHECK_${handoff}`, 'Your request needs an IT specialist, so it was sent to IT Support.');
    if (['ASSIGNED_TO_IT', 'IN_PROGRESS', 'AWAITING_APPROVAL', 'ESCALATED_TO_CTO', 'CLOSED'].includes(ticket.status)) {
      return this.finish(state, ticket, session, 'ESCALATED', 'INTAKE_POLICY_ROUTED');
    }
    this.touch(ticket, 'AI_HANDLING');
    ticket.resolvedAt = null;
    return this.plan(state, ticket, session, 'INTAKE');
  }

  /** Employee answer to a clarification question. One clarification round per session. */
  async onRequesterComment(state: DatabaseState, ticketId: string, authorId: string, commentId: string) {
    const ticket = state.tickets.find(row => row.id === ticketId);
    const session = ticket && this.getSession(state, ticketId);
    if (!ticket || !session || session.state !== 'CLARIFICATION_REQUIRED' || ticket.requesterId !== authorId) return null;
    this.touch(ticket, 'AI_HANDLING');
    return this.plan(state, ticket, session, 'INTAKE', commentId);
  }

  // -------------------------------------------------------------------------
  // Planning: one provider request, guarded against duplicates, staleness and loops
  // -------------------------------------------------------------------------
  /**
   * Phase 1 (inside the caller's transaction): commit the intent to ask the provider.
   * Phase 2 (drain, after commit): build the minimized request, call the provider with no
   * transaction or lock held, then apply the decision in a fresh transaction after a staleness check.
   */
  private async plan(state: DatabaseState, ticket: Ticket, session: TroubleshootingSession, stage: DecisionStage, clarificationCommentId: string | null = null, evidenceJob?: TerminalExecutionJob) {
    if (session.modelRequestCount >= sessionLimits.modelRequests) return this.escalate(state, ticket, session, 'MODEL_REQUEST_LIMIT');
    if (session.pendingModelRequest) return session; // duplicate request suppressed
    const correlationId = crypto.randomUUID();
    session.pendingModelRequest = { correlationId, stage, startedAt: nowIso(), evidenceJobId: evidenceJob?.id ?? null, clarificationCommentId };
    this.write(state, ticket, session, stage === 'INTAKE' ? 'PLANNING' : 'EVIDENCE_INTERPRETATION');
    this.queue.push({ ticketId: ticket.id, correlationId });
    return session;
  }

  hasPending() { return this.queue.length > 0; }

  /** Execute queued provider requests. Safe to call repeatedly; runs one drain at a time. */
  drain(run: TransactionRunner): Promise<void> {
    if (!this.draining) {
      this.draining = (async () => {
        try {
          while (this.queue.length) await this.execute(this.queue.shift()!, run);
        } finally { this.draining = null; }
      })();
    }
    return this.draining;
  }

  private async execute(task: { ticketId: string; correlationId: string }, run: TransactionRunner) {
    let request: DecisionRequest | undefined;
    let evidenceJobId: string | null = null;
    let expected: { seq: number; ticketVersion: string; status: string } | undefined;
    await run(task.ticketId, state => {
      const ticket = state.tickets.find(row => row.id === task.ticketId);
      const session = this.getSession(state, task.ticketId);
      const pending = session?.pendingModelRequest;
      if (!ticket || !session || pending?.correlationId !== task.correlationId) return false;
      const job = pending.evidenceJobId ? state.terminalExecutionJobs?.find(row => row.id === pending.evidenceJobId) : undefined;
      const comment = pending.clarificationCommentId ? state.ticketComments.find(row => row.id === pending.clarificationCommentId) : undefined;
      request = this.buildRequest(state, ticket, session, pending.stage, comment ? minimizeText(comment.body, 600) : null, job);
      evidenceJobId = job?.id ?? null;
      expected = { seq: session.seq, ticketVersion: ticket.updatedAt, status: ticket.status };
      return false; // read only
    });
    if (!request || !expected) return;
    this.inFlight.add(task.correlationId);
    let outcome: DecisionOutcome;
    try { outcome = await this.provider.decide(request); }
    finally { this.inFlight.delete(task.correlationId); }
    const stage = request.stage;
    await run(task.ticketId, async state => {
      const ticket = state.tickets.find(row => row.id === task.ticketId);
      const session = this.getSession(state, task.ticketId);
      if (!ticket || !session || session.pendingModelRequest?.correlationId !== task.correlationId) return false;
      session.pendingModelRequest = null;
      session.modelRequestCount += 1;
      session.correlationIds.push(outcome.meta.correlationId);
      this.recordModelLog(state, ticket, session, stage, outcome);
      if (session.seq !== expected!.seq || ticket.updatedAt !== expected!.ticketVersion || ticket.status !== expected!.status) {
        // A newer ticket or session state wins. The decision is discarded, never applied.
        this.write(state, ticket, session, session.state, { staleDecisionDiscarded: true });
        return true;
      }
      const job = evidenceJobId ? state.terminalExecutionJobs?.find(row => row.id === evidenceJobId) : undefined;
      if (!outcome.ok) await this.onProviderFailure(state, ticket, session, stage, outcome.failure, outcome.meta);
      else await this.apply(state, ticket, session, stage, outcome.decision, job);
      return true;
    });
  }

  private buildRequest(state: DatabaseState, ticket: Ticket, session: TroubleshootingSession, stage: DecisionStage, clarification: string | null, job?: TerminalExecutionJob): DecisionRequest {
    const category = state.serviceCategories.find(row => row.id === ticket.serviceCategoryId)?.slug ?? 'unknown';
    const evidence = job ? (() => {
      const run = session.jobs.find(row => row.jobId === job.id);
      const out = sanitizeTerminalOutput(`${job.stdoutPreview}\n${job.stderrPreview}`, 4096);
      return {
        runbookRef: run?.runbookRef ?? `${job.commandId}@${job.commandVersion}`, status: job.status, exitCode: job.exitCode,
        verified: !!job.verification?.verified, timedOut: job.status === 'TIMED_OUT',
        injectionFlagged: out.injectionFlagged || !!job.verification?.details?.injectionFlagged,
        truncated: out.truncated, output: minimizeText(out.text, 1200),
      };
    })() : null;
    return {
      contractVersion: DECISION_CONTRACT_VERSION, stage,
      ticket: { title: minimizeText(ticket.title, 200), description: minimizeText(ticket.description, 1500), category, severity: ticket.severity, clarification },
      device: session.platform ? { platform: session.platform as 'macos' | 'linux' | 'windows' } : null,
      evidence,
      history: session.jobs.map(row => ({ runbookRef: row.runbookRef, status: state.terminalExecutionJobs?.find(item => item.id === row.jobId)?.status ?? 'UNKNOWN' })),
      catalogue: decisionCatalogue(),
    };
  }

  private recordModelLog(state: DatabaseState, ticket: Ticket, session: TroubleshootingSession, stage: DecisionStage, outcome: DecisionOutcome) {
    const meta: ProviderMetadata = outcome.meta;
    if (!outcome.ok && meta.validation) {
      session.validationFailures.push({ stage: meta.validation.stage, codes: meta.validation.issues.map(row => row.code), schemaDigest: meta.schemaDigest, correlationId: meta.correlationId });
    }
    state.aiActionLogs.unshift({
      id: `ailog-${crypto.randomUUID()}`, ticketId: ticket.id, provider: `gemini-runtime:${meta.mode}`, modelName: meta.model,
      // Only metadata is retained. Prompts and raw provider text are never stored.
      redactedPrompt: `[${stage}] contract=${meta.contractVersion} schema=${meta.schemaDigest.slice(0, 16)} correlation=${meta.correlationId} bytes=${meta.requestBytes}`,
      classification: outcome.ok ? `${outcome.decision.action}:${outcome.decision.classification.category ?? 'null'}` : `PROVIDER_${outcome.failure}`,
      recommendedSeverity: outcome.ok ? outcome.decision.classification.severity : ticket.severity,
      confidence: outcome.ok ? outcome.decision.confidence : 0,
      proposedTool: outcome.ok ? outcome.decision.runbookRef : null,
      policyDecision: 'REQUIRES_HUMAN_APPROVAL',
      dryRun: false,
      toolOutput: {
        sessionId: session.sessionId, stage, mode: meta.mode, correlationId: meta.correlationId, httpStatus: meta.httpStatus ?? null,
        finishReason: meta.finishReason ?? null, usage: meta.usage ?? null, responseBytes: meta.responseBytes ?? null,
        inferenceMs: meta.inferenceMs, outputDefect: meta.outputDefect ?? null, validation: meta.validation ?? null,
      },
      escalatedToIT: false,
      createdAt: nowIso(),
    });
  }

  private async onProviderFailure(state: DatabaseState, ticket: Ticket, session: TroubleshootingSession, stage: DecisionStage, failure: DecisionFailure, meta: ProviderMetadata) {
    session.fallbackReason = `PROVIDER_${failure}`;
    if (stage === 'INTAKE' && this.deps.allowDeterministicFallback !== false && fallbackEligible.has(failure)) {
      // Fallback: the existing deterministic planner may queue one read-only LOW-risk diagnostic.
      const plan = this.deps.terminal.selectApprovedRunbooksForTicket(state, ticket.id);
      const runbook = plan.recommendedDiagnostic && resolveTroubleshootingRunbook(`${plan.recommendedDiagnostic.commandId}@${getRegistryCommand(plan.recommendedDiagnostic.commandId)?.version}`);
      if (plan.canAutoExecuteDiagnostic && plan.recommendedDiagnostic && runbook?.kind === 'DIAGNOSTIC' && session.deviceId === plan.matchedDevice?.id) {
        session.planningMode = 'DETERMINISTIC_FALLBACK';
        return this.dispatch(state, ticket, session, 'DIAGNOSTIC', runbook.ref, plan.recommendedDiagnostic.parameters,
          'A device check was started with the standard rules because the AI assistant was unavailable.');
      }
    }
    return this.escalate(state, ticket, session, `PROVIDER_${failure}`, 'The AI assistant could not complete this check, so IT Support will help you.');
  }

  // -------------------------------------------------------------------------
  // Decision application and independent policy
  // -------------------------------------------------------------------------
  private async apply(state: DatabaseState, ticket: Ticket, session: TroubleshootingSession, stage: DecisionStage, decision: TroubleshootingDecision, job?: TerminalExecutionJob) {
    session.employeeExplanation = redactSensitiveData(decision.employeeExplanation).slice(0, 400);
    if (decision.interpretation) session.lastInterpretation = { outcome: decision.interpretation.outcome, summary: redactSensitiveData(decision.interpretation.evidenceSummary).slice(0, 300) };
    if (decision.action === 'ESCALATE') return this.escalate(state, ticket, session, 'MODEL_RECOMMENDED_ESCALATION', session.employeeExplanation);
    if (decision.action === 'CLARIFY') {
      if (session.clarifications >= sessionLimits.clarifications || stage !== 'INTAKE') return this.escalate(state, ticket, session, 'CLARIFICATION_LIMIT');
      session.clarifications += 1;
      this.touch(ticket, 'AWAITING_USER');
      ticket.aiSuggestedFix = redactSensitiveData(decision.clarificationQuestion ?? '').slice(0, 300);
      this.write(state, ticket, session, 'CLARIFICATION_REQUIRED');
      await this.notifyRequester(state, ticket, 'IT Support needs more information', `Please answer this question in your request: ${ticket.aiSuggestedFix}`);
      return session;
    }
    const role = decision.action === 'RUN_DIAGNOSTIC' ? 'DIAGNOSTIC' : 'REPAIR';
    const policy = this.evaluate(state, ticket, session, stage, decision, job);
    if (!policy.ok) {
      session.rejectedProposals.push({ code: policy.code, at: nowIso() });
      this.deps.audit({ action: 'AI_PROPOSAL_REJECTED_BY_POLICY', resource: 'Ticket', resourceId: ticket.id, sbuId: ticket.sbuId,
        details: { sessionId: session.sessionId, code: policy.code, runbookRef: decision.runbookRef, action: decision.action, stage } });
      return this.escalate(state, ticket, session, `POLICY_${policy.code}`, 'The suggested next step was not allowed by AIIT security rules, so IT Support will review it.');
    }
    this.write(state, ticket, session, role === 'DIAGNOSTIC' ? 'DIAGNOSTIC_PROPOSED' : 'REPAIR_PROPOSED', { runbookRef: decision.runbookRef });
    return this.dispatch(state, ticket, session, role, decision.runbookRef!, policy.params, session.employeeExplanation);
  }

  /** Model-independent policy. The decision is a proposal; every authority comes from backend state. */
  evaluate(state: DatabaseState, ticket: Ticket, session: TroubleshootingSession, stage: DecisionStage, decision: TroubleshootingDecision, job?: TerminalExecutionJob): Policy {
    const policy = this.deps.terminal.getPolicy(state);
    const category = state.serviceCategories.find(row => row.id === ticket.serviceCategoryId)?.slug;
    if (policy.emergencyStopActive) return { ok: false, code: 'EMERGENCY_STOP' };
    if (decision.confidence < sessionLimits.minConfidence) return { ok: false, code: 'LOW_CONFIDENCE' };
    if (['HIGH', 'CRITICAL'].includes(ticket.severity) || ['HIGH', 'CRITICAL'].includes(decision.classification.severity)) return { ok: false, code: 'SEVERITY_FLOOR' };
    if (ticketHandoffReason(ticket.severity, redactSensitiveData(`${ticket.title} ${ticket.description}`).toLowerCase())) return { ok: false, code: 'TICKET_HANDOFF' };
    if (decision.classification.category !== category) return { ok: false, code: 'CATEGORY_MISMATCH' };
    const runbook = resolveTroubleshootingRunbook(decision.runbookRef);
    if (!runbook || !category || !runbook.categories.includes(category)) return { ok: false, code: 'RUNBOOK_CATEGORY_MISMATCH' };
    const entry = getRegistryCommand(runbook.id, runbook.version);
    if (!entry || !entry.enabled || !entry.allowAiAutoSelection || entry.riskLevel === 'HIGH' || entry.riskLevel === 'PROHIBITED' || entry.networkDisruptionRisk) {
      return { ok: false, code: 'RUNBOOK_NOT_ELIGIBLE' };
    }
    if ((decision.action === 'RUN_DIAGNOSTIC') !== (entry.kind === 'DIAGNOSTIC')) return { ok: false, code: 'ACTION_KIND_MISMATCH' };
    const device = this.authorizedDevice(state, ticket);
    if (!device || device.id !== session.deviceId) return { ok: false, code: 'DEVICE_NOT_AUTHORIZED' };
    if (!entry.supportedPlatforms.includes(device.platform)) return { ok: false, code: 'PLATFORM_UNSUPPORTED' };
    if (entry.kind === 'DIAGNOSTIC' && session.diagnosticAttempts >= sessionLimits.diagnostics) return { ok: false, code: 'DIAGNOSTIC_LIMIT' };
    if (entry.kind === 'REPAIR') {
      if (stage !== 'INTERPRET' || !job) return { ok: false, code: 'REPAIR_WITHOUT_EVIDENCE' };
      const out = sanitizeTerminalOutput(`${job.stdoutPreview}\n${job.stderrPreview}`, 4096);
      if (out.injectionFlagged || job.verification?.details?.injectionFlagged) return { ok: false, code: 'UNTRUSTED_EVIDENCE' };
      if (decision.interpretation?.outcome !== 'FAULT_CONFIRMED') return { ok: false, code: 'REPAIR_NOT_JUSTIFIED' };
      if (session.repairAttempts >= sessionLimits.repairs) return { ok: false, code: 'REPAIR_LIMIT' };
      const repeated = session.jobs.some(row => row.role === 'REPAIR' && row.runbookRef === runbook.ref);
      if (repeated) return { ok: false, code: 'REPEATED_OPERATION' };
      if (entry.requiredApprovalRole === 'CTO') return { ok: false, code: 'CTO_APPROVAL_REPAIR_NOT_AUTONOMOUS' };
    }
    try {
      const params = validateCommandParameters(entry, device.platform, Object.fromEntries(decision.parameters.map(row => [row.name, row.value])));
      return { ok: true, entryId: entry.id, version: entry.version, params, device };
    } catch { return { ok: false, code: 'INVALID_PARAMETER' }; }
  }

  /** Requester's own device in the ticket SBU, online and not revoked or stopped. Never model-selected. */
  private authorizedDevice(state: DatabaseState, ticket: Ticket): ManagedDevice | null {
    const policy = this.deps.terminal.getPolicy(state);
    return (state.managedDevices ?? [])
      .map(row => this.deps.terminal.computeEffectiveDeviceStatus(row, policy))
      .filter(row => row.assignedUserId === ticket.requesterId && row.sbuId === ticket.sbuId && row.status === 'ONLINE' && !row.emergencyStopped)
      .sort((a, b) => String(b.lastHeartbeatAt ?? '').localeCompare(String(a.lastHeartbeatAt ?? '')))[0] ?? null;
  }

  private async dispatch(state: DatabaseState, ticket: Ticket, session: TroubleshootingSession, role: 'DIAGNOSTIC' | 'REPAIR' | 'VERIFICATION', runbookRef: string, params: Record<string, string | number>, explanation: string | null) {
    const runbook = resolveTroubleshootingRunbook(runbookRef) ?? (() => {
      const [id, version] = runbookRef.split('@');
      return { id, version };
    })();
    const requester = state.users.find(row => row.id === ticket.requesterId);
    const ordinal = role === 'REPAIR' ? session.repairAttempts : role === 'DIAGNOSTIC' ? session.diagnosticAttempts : session.verification.length;
    let result: ReturnType<TerminalExecutionService['createExecutionJob']>;
    try {
      result = this.deps.terminal.createExecutionJob(state,
        { id: requester?.id ?? ticket.requesterId, roleName: 'SYSTEM_SERVICE', sbuId: ticket.sbuId, displayName: 'AIIT Troubleshooting Orchestrator' },
        {
          idempotencyKey: `${session.sessionId}-${role.toLowerCase()}-${ordinal}`,
          deviceId: session.deviceId ?? '', commandId: runbook.id, commandVersion: runbook.version, parameters: params,
          executionMode: 'MODE_A_AI_AUTOMATIC', ticketId: ticket.id,
          justification: `AIIT troubleshooting session ${session.sessionId}: ${role.toLowerCase()} ${runbook.id}@${runbook.version}`,
        });
    } catch (error) {
      const code = (error as { errorCode?: string }).errorCode ?? 'EXECUTION_REFUSED';
      return this.escalate(state, ticket, session, `ENGINE_${code}`);
    }
    const { job, approval, idempotentReplay } = result;
    if (idempotentReplay) return session; // the job already exists; never dispatch twice
    if (role === 'DIAGNOSTIC') session.diagnosticAttempts += 1;
    if (role === 'REPAIR') session.repairAttempts += 1;
    session.runbooks.push(`${job.commandId}@${job.commandVersion}`);
    session.jobs.push({ jobId: job.id, role, runbookRef, planningMode: session.planningMode });
    session.activeJobId = job.id;
    this.deps.audit({ action: role === 'REPAIR' ? 'AI_TROUBLESHOOT_REPAIR_REQUESTED' : 'AI_TERMINAL_DIAGNOSTIC_DISPATCHED', resource: 'TerminalExecutionJob',
      resourceId: job.id, sbuId: job.sbuId, details: { sessionId: session.sessionId, ticketId: ticket.id, commandId: job.commandId, planningMode: session.planningMode, role } });
    this.touch(ticket, ticket.status === 'AWAITING_USER' ? 'AI_HANDLING' : undefined);
    if (role === 'VERIFICATION') {
      this.write(state, ticket, session, 'VERIFICATION_PENDING', { jobId: job.id });
      return session;
    }
    if (job.status === 'AWAITING_APPROVAL' && approval) {
      session.approvalIds.push(approval.id);
      this.write(state, ticket, session, 'APPROVAL_REQUIRED', { jobId: job.id, approvalId: approval.id });
      await this.notifyApprovers(state, ticket, approval, job.commandName);
      await this.notifyRequester(state, ticket, 'Your request is waiting for approval',
        `${explanation ?? 'AIIT found a fix that needs IT approval.'} We will update you after the review.`);
      return session;
    }
    this.write(state, ticket, session, role === 'DIAGNOSTIC' ? 'DIAGNOSTIC_QUEUED' : 'REPAIR_QUEUED', { jobId: job.id });
    if (role === 'DIAGNOSTIC' && session.diagnosticAttempts === 1) {
      await this.notifyRequester(state, ticket, 'Device check queued', 'A diagnostic is queued on your assigned device. Open your support request to view the result when available.');
    }
    return session;
  }

  // -------------------------------------------------------------------------
  // Engine events
  // -------------------------------------------------------------------------
  onJobClaimed(state: DatabaseState, jobId: string) {
    const session = this.sessionForJob(state, jobId);
    const ticket = session && state.tickets.find(row => row.id === session.ticketId);
    if (!session || !ticket || session.activeJobId !== jobId) return;
    if (session.state === 'DIAGNOSTIC_QUEUED') this.write(state, ticket, session, 'DIAGNOSTIC_RUNNING', { jobId });
    else if (session.state === 'REPAIR_QUEUED') this.write(state, ticket, session, 'REPAIR_RUNNING', { jobId });
  }

  onApprovalDecided(state: DatabaseState, approval: Approval) {
    const ticket = state.tickets.find(row => row.id === approval.ticketId);
    const session = ticket && this.getSession(state, ticket.id);
    if (!ticket || !session || session.state !== 'APPROVAL_REQUIRED' || !session.approvalIds.includes(approval.id)) return null;
    const job = state.terminalExecutionJobs?.find(row => row.approvalId === approval.id);
    if (approval.status === 'APPROVED' && job?.status === 'QUEUED') {
      this.write(state, ticket, session, 'REPAIR_QUEUED', { approvalId: approval.id, jobId: job.id });
      return session;
    }
    return this.escalate(state, ticket, session, approval.status === 'REJECTED' ? 'APPROVAL_REJECTED' : 'APPROVAL_NOT_EXECUTABLE', null, true);
  }

  async onJobCompleted(state: DatabaseState, jobId: string) {
    const session = this.sessionForJob(state, jobId);
    const ticket = session && state.tickets.find(row => row.id === session.ticketId);
    const job = state.terminalExecutionJobs?.find(row => row.id === jobId);
    if (!session || !ticket || !job || session.activeJobId !== jobId || terminal.has(session.state)) return session;
    const run = session.jobs.find(row => row.jobId === jobId)!;
    session.activeJobId = null;
    if (job.status === 'INTERRUPTED_NEEDS_REVIEW') return this.review(state, ticket, session, 'JOB_INTERRUPTED_RESULT_UNKNOWN');
    if (run.role === 'DIAGNOSTIC') {
      this.write(state, ticket, session, 'DIAGNOSTIC_COMPLETED', { jobId, status: job.status, exitCode: job.exitCode });
      if (session.planningMode === 'DETERMINISTIC_FALLBACK') {
        // Deterministic evidence is never presented as a model interpretation.
        return this.escalate(state, ticket, session, 'FALLBACK_EVIDENCE_ROUTED_TO_IT', 'A device check finished. IT Support will review the result with you.');
      }
      return this.plan(state, ticket, session, 'INTERPRET', null, job);
    }
    if (run.role === 'REPAIR') {
      if (job.status !== 'SUCCEEDED' || !job.verification?.verified) {
        session.failureReason = `REPAIR_${job.status}`;
        return this.escalate(state, ticket, session, `REPAIR_${job.status}`, 'The approved fix did not complete, so IT Support will help you.');
      }
      const entry = getRegistryCommand(job.commandId, job.commandVersion);
      const verifier = entry?.verificationCommandId && getRegistryCommand(entry.verificationCommandId);
      if (!verifier) return this.review(state, ticket, session, 'NO_INDEPENDENT_VERIFIER');
      session.verification.push({ jobId, verified: true, summary: 'Repair job reported its own post-check.', checkedAt: nowIso() });
      return this.dispatch(state, ticket, session, 'VERIFICATION', `${verifier.id}@${verifier.version}`, {}, null);
    }
    // Independent verification result decides resolution; a model's claim never does.
    const verified = job.status === 'SUCCEEDED' && !!job.verification?.verified;
    session.verification.push({ jobId, verified, summary: redactSensitiveData(job.verification?.summary ?? '').slice(0, 240), checkedAt: nowIso() });
    if (!verified) return this.escalate(state, ticket, session, 'INDEPENDENT_VERIFICATION_FAILED', 'AIIT could not confirm the fix, so IT Support will check it.');
    this.touch(ticket, 'RESOLVED_PENDING_CONFIRMATION');
    ticket.resolvedAt = ticket.updatedAt;
    ticket.aiSuggestedFix = `${session.employeeExplanation ?? 'AIIT applied an approved fix.'}\n\nAIIT checked your device again and the check passed. Please confirm that everything works now, or tell us you still need help.`;
    this.write(state, ticket, session, 'EMPLOYEE_CONFIRMATION_PENDING', { jobId });
    await this.notifyRequester(state, ticket, 'Your problem has been marked as solved — please confirm',
      'AIIT applied an approved fix and checked it. Please open your request to confirm that everything is working, or click "No, I still need help".');
    return session;
  }

  /** Called after an authorized ticket transition (requester confirmation, reopen, CTO escalation). */
  onTicketTransition(state: DatabaseState, ticketId: string, from: Ticket['status'], to: Ticket['status']) {
    const ticket = state.tickets.find(row => row.id === ticketId);
    const session = ticket && this.getSession(state, ticketId);
    if (!ticket || !session) return null;
    if (to === 'ESCALATED_TO_CTO') return this.finish(state, ticket, session, 'ESCALATED', 'ESCALATED_TO_CTO', true);
    if (terminal.has(session.state)) return session;
    if (session.state === 'EMPLOYEE_CONFIRMATION_PENDING' && from === 'RESOLVED_PENDING_CONFIRMATION' && to === 'CLOSED') {
      return this.finish(state, ticket, session, 'RESOLVED', null);
    }
    if (to === 'REOPENED' || to === 'ASSIGNED_TO_IT') return this.finish(state, ticket, session, 'ESCALATED', to === 'REOPENED' ? 'EMPLOYEE_DECLINED_RESOLUTION' : 'IT_TOOK_OVER');
    if (to === 'CLOSED') return this.finish(state, ticket, session, 'CANCELLED', 'TICKET_CLOSED');
    return session;
  }

  /**
   * Restart recovery. A provider request whose result was lost, or a job interrupted mid-flight,
   * is marked for human review. Nothing is repeated automatically.
   */
  recover(state: DatabaseState, onStartup = false): number {
    let changed = 0;
    const seen = new Set<string>();
    for (const event of state.ticketEvents) {
      if (!event.eventType.startsWith('AI_TROUBLESHOOT_') || seen.has(event.ticketId)) continue;
      seen.add(event.ticketId);
      const session = this.getSession(state, event.ticketId);
      const ticket = state.tickets.find(row => row.id === event.ticketId);
      if (!session || !ticket || terminal.has(session.state)) continue;
      const pending = session.pendingModelRequest;
      const stale = pending && !this.inFlight.has(pending.correlationId) && !this.queue.some(row => row.correlationId === pending.correlationId) &&
        (onStartup || Date.now() - Date.parse(pending.startedAt) > pendingStaleMs);
      const interrupted = session.activeJobId && state.terminalExecutionJobs?.find(row => row.id === session.activeJobId)?.status === 'INTERRUPTED_NEEDS_REVIEW';
      if (stale || interrupted) {
        void this.review(state, ticket, session, stale ? 'MODEL_RESULT_LOST' : 'JOB_INTERRUPTED_RESULT_UNKNOWN');
        changed += 1;
      }
    }
    if (changed) this.deps.store.persist();
    return changed;
  }

  // -------------------------------------------------------------------------
  // Terminal outcomes and notifications
  // -------------------------------------------------------------------------
  private review(state: DatabaseState, ticket: Ticket, session: TroubleshootingSession, reason: string) {
    session.pendingModelRequest = null;
    session.activeJobId = null;
    return this.escalate(state, ticket, session, reason, 'AIIT paused this check for an IT specialist to review. Nothing was repeated automatically.', false, 'REVIEW_REQUIRED');
  }

  private finish(state: DatabaseState, ticket: Ticket, session: TroubleshootingSession, next: SessionState, reason: string | null, cto = false) {
    session.failureReason = reason ?? session.failureReason;
    session.pendingModelRequest = null;
    session.activeJobId = null;
    this.write(state, ticket, session, next, { reason, ...(cto ? { escalationLevel: 'CTO' } : {}) });
    return session;
  }

  private async escalate(state: DatabaseState, ticket: Ticket, session: TroubleshootingSession, reason: string, explanation: string | null = null, sync = false, next: SessionState = 'ESCALATED') {
    const escalate = !['CLOSED', 'ESCALATED_TO_CTO'].includes(ticket.status);
    const routed = escalate && !['ASSIGNED_TO_IT', 'IN_PROGRESS'].includes(ticket.status);
    const itAdmin = state.users.filter(row => row.roleName === 'IT_ADMIN' && row.isActive)
      .sort((a, b) => Number(b.sbuId === ticket.sbuId) - Number(a.sbuId === ticket.sbuId))[0];
    if (routed) {
      const previous = ticket.status;
      this.touch(ticket, 'ASSIGNED_TO_IT');
      ticket.assigneeId = ticket.assigneeId || itAdmin?.id || null;
      ticket.escalationReason = `AIIT troubleshooting handed off: ${reason}`;
      if (explanation) ticket.aiSuggestedFix = explanation;
      state.ticketEvents.push({
        id: crypto.randomUUID(), ticketId: ticket.id, actorId: null, actorName: 'AIIT Troubleshooting Orchestrator',
        eventType: 'AI_TROUBLESHOOT_ESCALATED_TO_IT', fromStatus: previous, toStatus: 'ASSIGNED_TO_IT',
        metadata: { sessionId: session.sessionId, reason }, createdAt: ticket.updatedAt,
      });
    }
    this.finish(state, ticket, session, next, reason);
    this.deps.audit({ action: 'AI_TROUBLESHOOT_ESCALATED', resource: 'Ticket', resourceId: ticket.id, sbuId: ticket.sbuId, details: { sessionId: session.sessionId, reason, state: next } });
    if (routed) {
      const notices = [
        this.notifyRequester(state, ticket, 'IT Support will help you', `Your request (${ticket.ticketNumber}) is now with our IT Support team. A specialist will follow up shortly.`),
        itAdmin ? this.deps.notify({ ticketId: ticket.id, recipientId: itAdmin.id, recipientEmail: itAdmin.email,
          subject: `[${ticket.ticketNumber}] Request assigned to IT Support`, body: `AIIT handed this request to IT Support. Reason: ${reason}.` }) : Promise.resolve(),
      ];
      if (!sync) await Promise.all(notices);
      else void Promise.all(notices).catch(() => {});
    }
    return session;
  }

  private notifyRequester(state: DatabaseState, ticket: Ticket, subject: string, body: string) {
    const requester = state.users.find(row => row.id === ticket.requesterId && row.isActive);
    if (!requester) return Promise.resolve();
    return this.deps.notify({ ticketId: ticket.id, recipientId: requester.id, recipientEmail: requester.email,
      subject: `[${ticket.ticketNumber}] ${subject}`, body });
  }

  private async notifyApprovers(state: DatabaseState, ticket: Ticket, approval: Approval, commandName: string) {
    const approvers = state.users.filter((row: User) => row.isActive && row.roleName === approval.requiredRole && row.sbuId === ticket.sbuId);
    const recipients = approvers.length ? approvers : state.users.filter((row: User) => row.isActive && row.roleName === approval.requiredRole);
    for (const user of recipients) {
      await this.deps.notify({ ticketId: ticket.id, recipientId: user.id, recipientEmail: user.email,
        subject: `[${ticket.ticketNumber}] Approval needed: ${commandName}`,
        body: `AIIT proposed "${commandName}" for this request. Review and decide the approval in AIIT. Nothing runs until it is approved.` });
    }
  }
}
