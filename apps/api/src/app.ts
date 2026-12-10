import { deviceAlertsForAgent } from './device-alerts.ts';
import { verifyWorkstationContext, workstationApi, workstationCookie, workstationKey } from '../../../packages/shared/src/workstation-context.ts';
import { resolutionAttribution } from './resolution-attribution.ts';
import { approvalParamsForAction } from './functional-extension.ts';
import { diagnoseWorkstation, humanReviewCategories, readSystemHealth, readVpnHealth } from './socc-system-health.ts';
import { enrollmentApply, issueEnrollment, matchesEnrollment } from './socc-enrollment.ts';
import { diagnoseOffice, fixtureAdvice, officeDiagnosticOperation, reasoningMode } from './socc-reasoning.ts';
import { configuredLifecycle, lifecycleCategory, lifecycleFailurePhase, lifecycleScope, profiles, validReadback, type LifecycleScope } from './socc-lifecycle.ts';
import { enterpriseRepair, livingEmployee, soccCategory } from './socc-enterprise.ts';
import { configuredSoccRecovery, incomingMailRepair, supportsIncomingMailRepair, isSoccRepairKind, soccIncident, soccRecoveryNotice, soccRunbooks, type SoccRepairKind } from './socc-recovery.ts';
import { isPrivilegedAction, mailboxRunbook, privilegedDefinition, privilegedRunbookIds } from '../../../packages/shared/src/synthetic-mailbox.ts';
import { unlockRunbook } from '../../../packages/shared/src/synthetic-unlock.ts';
import { unlockDigest } from './synthetic-unlock-execution.ts';
import type { Prisma } from '@prisma/client';
import { runSummary, type AutomationAdmission, type AutomationRepository } from './automation-repository.ts';
/**
 * Enterprise IT Support Platform - Modular Backend Application & REST API
 * Enforces Keycloak/OIDC JWT auth, RBAC, SBU scoping, Ticket State Machine,
 * Policy-governed AI orchestration (deterministic or Gemini with fallback), Approval Workflows, and Audit Logging.
 */

import http from 'node:http';
import { authenticatedForwarders, configuredOrigin, directOrigin } from '../../../packages/shared/src/ingress.ts';
import { agentApiBaseUrl, enrollmentLaunchCommand } from '../../../packages/shared/src/device-onboarding.ts';
import { LocalAbuseCounter, abusePolicy, checkAbuse, type AbuseCounter } from './abuse-control.ts';
import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import {
  type RoleName,
  type Ticket,
  type TicketSeverity,
  type TicketStatus,
  type User,
  ValidationError,
  canAccessTicket,
  canModifyTicketStatus,
  redactSensitiveData,
  validateCreateTicketInput,
  validateEscalationReason,
  selectEscalationRecipient,
  MAX_TICKET_SEQUENCE,
} from '../../../packages/shared/src/index.ts';
import {
  DeterministicMockAIOrchestrator,
  DevelopmentEmailTransport,
  MockActiveDirectoryAdapter,
  UnconfiguredMailboxProvisioningAdapter,
} from '../../../packages/connectors/src/index.ts';
import { sha256Params } from './functional-extension.ts';
import { planTicketCreation, ticketNumberFor, escalationNotification, aiRuntimeAudit } from './ticket-workflow.ts';
import { aiProviderStatus, createAIOrchestrator, newAIRequestId, readAIRuntimeConfig, type AIRuntimeStateStore, type RuntimeAIOrchestrator } from '../../../packages/connectors/src/ai-runtime.ts';
import { conversationRequestBodySchema, type ConversationOutcome, type ConversationRequest } from '../../../packages/shared/src/ai-orchestrator-contract.ts';
import { isVisibleTo, retrieveKnowledge, type ScopedKnowledgeArticle } from './knowledge-rag.ts';
import { KbError, canAuthor, canView, createGuide, createGuideSchema, managedView, statusOf, updateGuide, updateGuideSchema, type ManagedArticle } from './kb-authoring.ts';
import { AI_ROLES, approvedKnowledge, endpointDiagnostics, evidenceSummary, inputDigest, localTriageRuntime, precomputedOrchestrator, selectTriage, verifyConversationPreflight, type AIPreflight } from './ai-advisory.ts';
import { isAssignableStatus, validateAssignmentInput } from './assignment.ts';
import { localizeKnowledgeArticle } from './knowledge-localization.ts';
import { EnterpriseDataStore, type RequestStore } from './store.ts';
import { issueOIDCToken, verifyOIDCToken, isDevelopmentAuthEnabled } from './auth.ts';
import { isCorporateCommand } from '../../../packages/shared/src/corporate-runbooks.ts';
import { advanceStorageInvestigation, allowInvestigationClaim, investigationView, isProactiveJob, reconcileOfflineInvestigations } from './proactive-investigation.ts';
import { endpointHealthPolicy, observeEndpointHealth } from './endpoint-health.ts';
import {
  canUserViewDeviceHealth,
  computeDeviceHealthPosture,
  formatIncidentForViewer,
  ingestSignedTelemetryEnvelopes,
  proactiveMonitoringPolicy,
  recordHeartbeatTelemetrySummary,
  sanitizeSignalsForViewer,
} from './proactive-monitoring.ts';
import { NotificationQueueProcessor } from './queue.ts';
import { authDiagnostic, integrationDiagnostics } from './integration-diagnostics.ts';
import { gatherDeviceScans, gatherPeerNetworks, isDeviceDiagnosisIntent } from './device-root-cause.ts';
import { symptomOf } from '../../../packages/connectors/src/advisory-polish.ts';
import { composeDns, composeMail, domainsIn, isExplanatoryAsk, composePeripheral, composeSlowInternet, composeSpeedTest, dnsExplanationReport, explainDnsResult, isDnsRefusalDefinition, planTier1, tier1Language, type Tier1Answer } from './tier1-ask.ts';
import {
  diagnosePrinterOrAudio, diagnoseSlowInternet, MAIL_PORTS, MX_PORTS, runDnsTroubleshoot, runInternetSpeedTest, runMailPortBottleneck, Tier1ProbeRefused,
  type DnsResolverLike, type HostLookup, type PortProbe, type SpeedTestReport, type SpeedTestRunner,
} from './tier1-diagnostics.ts';
import { ownDeviceAlertEvidence, referencesDeviceAlert, withProactiveGuides } from './proactive-guides.ts';
import { composeDeviceStatusAnswer, detectDeviceMetricFocus, deviceStatusMetrics, type DeviceStatusView } from './device-status-intent.ts';
import { verifyCommandForMetric, verifyCommandForTier1, verifyPlatform } from './verify-command.ts';
import { aiReliabilityTotals, citedArticleTitles } from './ai-analytics.ts';
import { TerminalExecutionService, verifyStorageEvidence } from './terminal-service.ts';
import {
  advanceUserConsentedRepairs, consentToFix, handoffDraft, prepareSafeFix, recordSafeFixFeedback, safeFixForViewer, safeFixStatus, viewRecord,
} from './user-consented-repair.ts';
import type { ManagedDevice } from '../../../packages/shared/src/index.ts';
import { revalidateRepairForDispatch, terminalBindingDigest } from './repair-authorization.ts';
import { advanceIncidentRepair, latestManifestView, repairView } from './repair-lifecycle.ts';
import { BOUNDED_CLEANUP, checkApproverIndependence, entryForDevice, getRegistryCommand, parseCleanupReport, repairOrganizationPolicy } from '../../../packages/shared/src/index.ts';
import {EnterpriseAuthAdapter,JsonAuthenticationRepository,readEnterpriseSettings,cookieValue,sessionDigest,csrfForSession,secureEqual} from './enterprise-auth.ts';

import { SessionPersistenceError, type AuthenticationRepository, type LoginFlowStore } from './enterprise-auth.ts';
import { INFRA_ROLES, InfraOperationsService, InfraOpError, type InfraOpsOptions } from './infra-ops.ts';
import type { InfraOperation } from '../../../packages/shared/src/infra-runbooks.ts';

export interface AppInstance<Store extends RequestStore = EnterpriseDataStore> {
  server: http.Server;
  handleRequest: (req: http.IncomingMessage, res: http.ServerResponse) => Promise<void>;
  inject: (options: {
    method: string;
    url: string;
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
  }) => Promise<{ status: number; headers: Record<string, string>; data: Record<string, any> }>;
  store: Store;
  aiOrchestrator: DeterministicMockAIOrchestrator;
  /** Configured runtime advisory provider. */
  aiRuntime: RuntimeAIOrchestrator;
  adAdapter: MockActiveDirectoryAdapter;
  emailTransport: DevelopmentEmailTransport;
  mailboxProvisioner: UnconfiguredMailboxProvisioningAdapter;
  queueProcessor: NotificationQueueProcessor;
  terminalService: TerminalExecutionService;
  /** Tier 2 server operations (mail / DNS) behind dry-run, independent approval, verification and rollback. */
  infra: InfraOperationsService;
}

function redactValue(value: unknown): any {
  if (typeof value === 'string') return redactSensitiveData(value);
  if (Array.isArray(value)) return value.map(redactValue);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, /password|passwd|secret|token|api[_-]?key/i.test(key) ? '[REDACTED_SECRET]' : redactValue(item)]));
  return value;
}

/** Total attempts (first try plus replays) for a terminal write aborted by PostgreSQL serialization. */
export const PERSISTENCE_RETRY_ATTEMPTS = 3;

export function createApiServer(customStorePath?: string): AppInstance {
  return createServer(() => new EnterpriseDataStore(customStorePath));
}

export function createServer<Store extends RequestStore>(
  createStore: () => Store,
  durableAuth?: AuthenticationRepository,
  abuse: AbuseCounter = new LocalAbuseCounter(),
  loginFlows?: LoginFlowStore,
  automation?: { repository: AutomationRepository; transaction(): Prisma.TransactionClient; admit(input: AutomationAdmission): void },
  aiOptions?: { aiRuntime?: RuntimeAIOrchestrator; aiState?: AIRuntimeStateStore;
    /** Injected Tier 1 probe transports (tests stay offline; production uses node:dns / node:net). */
    tier1?: { resolver?: DnsResolverLike; fallbackResolver?: DnsResolverLike; probe?: PortProbe; lookup?: HostLookup; allowPrivateForTests?: boolean;
      speed?: { runner?: SpeedTestRunner; platform?: NodeJS.Platform; available?: () => boolean } };
    /** Tier 2 server operations: an injected service, or options (repository / adapters) for the built-in one. */
    infra?: InfraOperationsService | Omit<InfraOpsOptions, 'audit'> },
): AppInstance<Store> {
  if (process.env.MAIL_PROVIDER && process.env.MAIL_PROVIDER !== 'mock') throw new Error(durableAuth ? 'POSTGRES_REQUIRES_MOCK_MAIL' : 'JSON_MODE_REQUIRES_MOCK_MAIL');
  const ingress = authenticatedForwarders(process.env.API_TRUSTED_PROXY_IPS, process.env.API_PROXY_TOKEN);
  const publicOrigin = configuredOrigin(process.env.API_PUBLIC_ORIGIN);
  if (ingress.enabled && !publicOrigin) throw new Error('TRUSTED_PROXY_REQUIRES_PUBLIC_ORIGIN');
  const policy = abusePolicy();
  const store = createStore();
  const postgres = !!durableAuth;
  const soccRecovery = postgres && automation ? configuredSoccRecovery() : undefined;
  const lifecycle = postgres && automation ? configuredLifecycle() : undefined;
  const authRepository = durableAuth ?? new JsonAuthenticationRepository(store);
  // Configuration is captured per server; a failure never enables dev fallback.
  let enterpriseAuth: EnterpriseAuthAdapter | undefined;
  if(process.env.AUTH_MODE==='oidc') {
    try {enterpriseAuth=new EnterpriseAuthAdapter(readEnterpriseSettings(), loginFlows);} catch { /* public config reports unconfigured */ }
  }

  function canViewUnlock(user: User, requesterId: string, sbuId: string) {
    if (user.sbuId !== sbuId) return false;
    return user.id === requesterId || (user.roleName === 'IT_ADMIN' && !!automation?.repository.unlock?.fixture.canReview(user.id, sbuId));
  }

  const aiOrchestrator = new DeterministicMockAIOrchestrator();
  const aiConfig = readAIRuntimeConfig();
  const aiRuntime: RuntimeAIOrchestrator = aiOptions?.aiRuntime ?? createAIOrchestrator(aiConfig, aiOrchestrator, {
    log: (event, details) => logStructured('WARN', event, details),
    ...(aiOptions?.aiState ? { state: aiOptions.aiState } : {}),
  });
  /** A knowledge change must reach every API replica before the response, so the next question uses it. */
  async function invalidateAIKnowledge() {
    try { await aiRuntime.invalidateKnowledge?.(); }
    catch { logStructured('ERROR', 'AI_CACHE_INVALIDATION_FAILED'); }
  }
  const aiPreflights = new WeakMap<http.IncomingMessage, AIPreflight>();
  /** DNS / mail probe results, measured before the request transaction opens (never inside it). */
  /** Tier 1 topics probed by the server before the request transaction (DNS, mail ports, speed test). */
  const serverProbeTopics = new Set(['dns', 'email', 'speed']);
  const tier1Probes = new WeakMap<http.IncomingMessage, { userId: string; digest: string; answer: Tier1Answer }>();
  const adAdapter = new MockActiveDirectoryAdapter();
  const emailTransport = new DevelopmentEmailTransport({
    mode: (process.env.MAIL_PROVIDER as 'mock' | 'mailpit') || 'mock',
    smtpHost: '127.0.0.1',
    smtpPort: 1025,
    fromAddress: 'noreply@example.test',
  });
  const mailboxProvisioner = new UnconfiguredMailboxProvisioningAdapter();
  const queueProcessor = new NotificationQueueProcessor(store, emailTransport, !!postgres);
  const terminalService = new TerminalExecutionService(store);
  if (!postgres) terminalService.reconcileInterruptedJobsOnStartup();


  function logStructured(level: 'INFO' | 'WARN' | 'ERROR', event: string, meta: Record<string, unknown> = {}) {
    // Ensure tokens/passwords never leak in logs
    const safeMeta = redactValue(meta);
    if (process.env.NODE_ENV !== 'test') {
      console.log(
        JSON.stringify({
          timestamp: new Date().toISOString(),
          level,
          service: 'it-support-api',
          event,
          ...safeMeta,
        })
      );
    }
  }

  /** Audit sink for user-consented fixes advanced from the agent channel (no signed-in actor). */
  const consentAudit = (_agent: ManagedDevice) => (action: string, device: ManagedDevice, details: Record<string, unknown>, actor: User | null = null) =>
    recordAudit({ actor, action, resource: 'ManagedDevice', resourceId: device.id, sbuId: device.sbuId, ipAddress: '127.0.0.1', details });

  function recordAudit(params: {
    actor: User | null;
    action: string;
    resource: string;
    resourceId?: string | null;
    sbuId?: string;
    ipAddress?: string;
    details?: Record<string, unknown>;
  }) {
    const state = store.getState();
    state.auditLogs.unshift({
      id: crypto.randomUUID(),
      actorId: params.actor?.id || null,
      actorEmail: params.actor?.email || null,
      actorRole: params.actor?.roleName || null,
      sbuId: params.sbuId ?? params.actor?.sbuId ?? null,
      action: params.action,
      resource: params.resource,
      resourceId: params.resourceId || null,
      ipAddress: params.ipAddress || '127.0.0.1',
      details: redactValue(params.details || {}),
      createdAt: new Date().toISOString(),
    });
    store.persist();
  }

  function sendJson(res: http.ServerResponse, statusCode: number, data: unknown) {
    res.writeHead(statusCode, {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Cache-Control': 'no-store',
      ...(process.env.CORS_ORIGIN && process.env.CORS_ORIGIN !== '*' ? {'Access-Control-Allow-Origin': process.env.CORS_ORIGIN, 'Vary': 'Origin'} : {}),
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-CSRF-Token, X-Agent-Device-Id, X-Agent-Credential-Id, X-Agent-Secret',
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
    });
    res.end(JSON.stringify(data));
  }

  function sendError(res: http.ServerResponse, statusCode: number, code: string, message: string, details?: unknown) {
    sendJson(res, statusCode, {
      error: {
        code,
        message,
        details: details || null,
        timestamp: new Date().toISOString(),
      },
    });
  }

  async function consumeBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      req.on('data', (chunk: Buffer) => {
        totalBytes += chunk.length;
        if (totalBytes > 1024 * 1024) {
          reject(new ValidationError(['Request payload exceeds 1MB limit']));
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        if (chunks.length === 0) {
          resolve({});
          return;
        }
        try {
          const parsed = JSON.parse(Buffer.concat(chunks).toString('utf-8'));
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) { reject(new ValidationError(['JSON body must be an object'])); return; }
          resolve(parsed);
        } catch {
          reject(new ValidationError(['Malformed JSON body']));
        }
      });
      req.on('error', (err) => reject(err));
      req.on('aborted', () => reject(new ValidationError(['Request aborted'])));
    });
  }

  const bodies = new WeakMap<http.IncomingMessage, Promise<Record<string, unknown>>>();
  function readBody(req: http.IncomingMessage) { return bodies.get(req) || consumeBody(req); }

  function extractSessionToken(req: http.IncomingMessage): string | null {
    let token: string | null = null;
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7).trim();
    } else if (req.headers.cookie) {
      const match = req.headers.cookie.match(/(?:^|;\s*)itsupport_session=([^;]+)/);
      if (match) { try { token = decodeURIComponent(match[1]); } catch { return null; } }
    }
    return token;
  }

  async function extractAuthenticatedUser(req: http.IncomingMessage): Promise<User | null> {
    const token = extractSessionToken(req);
    if (!token) return null;

    if(process.env.AUTH_MODE==='oidc') return enterpriseAuth ? await enterpriseAuth.authenticate(cookieValue(req.headers.cookie,'itsupport_session'),authRepository) : null;

    const claims = verifyOIDCToken(token);
    if (!claims) return null;

    const state = store.getState();
    const sessionId = crypto.createHash('sha256').update(token).digest('hex');
    if (!state.authSessions?.some(s => s.id === sessionId && s.userId === claims.sub && s.expiresAt > Date.now())) return null;
    const user = state.users.find((u) => u.id === claims.sub && u.isActive && u.roleName !== 'SYSTEM_SERVICE');
    return user || null;
  }

  const enrollmentRequests=new Map<string,{count:number;until:number}>();

  async function escalateTicket(res: http.ServerResponse, actor: User, ticket: Ticket, reasonValue: unknown, clientIp: string) {
    const state = store.getState();
          if (!['IT_ADMIN', 'CTO'].includes(actor.roleName)) {
            recordAudit({
              actor: actor,
              action: 'UNAUTHORIZED_CTO_ESCALATION_ATTEMPT',
              resource: 'Ticket',
              resourceId: ticket.id,
              ipAddress: clientIp,
            });
            sendError(res, 403, 'FORBIDDEN', 'Only IT Administrators or the CTO may escalate tickets to the CTO queue.');
            return;
          }

          const reason = validateEscalationReason(reasonValue);

          const check = canModifyTicketStatus(actor, ticket, 'ESCALATED_TO_CTO');
          if (!check.allowed) {
            sendError(res, 400, 'INVALID_TRANSITION', check.reason || 'Cannot escalate from current status.');
            return;
          }

          const ctoUser = selectEscalationRecipient(state.users);
          if (!ctoUser) {
            sendError(res, 409, 'CTO_ROUTING_UNAVAILABLE', 'Escalation requires exactly one active CTO recipient.');
            return;
          }

          const prevStatus = ticket.status;
          ticket.status = 'ESCALATED_TO_CTO';
          ticket.severity = 'CRITICAL';
          ticket.escalationReason = reason;
          ticket.updatedAt = new Date().toISOString();

          state.ticketEvents.push({
            id: crypto.randomUUID(),
            ticketId: ticket.id,
            actorId: actor.id,
            actorName: actor.displayName,
            eventType: 'ESCALATED_TO_CTO',
            fromStatus: prevStatus,
            toStatus: 'ESCALATED_TO_CTO',
            metadata: { reason, escalatedByRole: actor.roleName },
            createdAt: ticket.updatedAt,
          });

          store.persist();

          recordAudit({
            actor: actor,
            action: 'TICKET_ESCALATED_TO_CTO',
            resource: 'Ticket',
            resourceId: ticket.id,
            ipAddress: clientIp,
            details: { ticketNumber: ticket.ticketNumber, fromStatus: prevStatus, reason },
          });

          await queueProcessor.enqueueNotification(escalationNotification(ticket, actor, ctoUser, reason));

          sendJson(res, 200, { ticket });
  }

  const workstationSessions = new Map<string, { digest: string; expires: number }>();
  const workstationRequests = new WeakMap<http.IncomingMessage, NonNullable<ReturnType<typeof verifyWorkstationContext>>>();
  function matchesWorkstation(user: User, req: http.IncomingMessage) {
    const scope = workstationRequests.get(req);
    return !scope || (user.id === scope.employee && user.sbuCode === scope.sbu && user.roleName === 'EMPLOYEE' && user.isActive);
  }

  type VerifiedLogin = Awaited<ReturnType<EnterpriseAuthAdapter['exchange']>>;
  const runRequest = async (req: http.IncomingMessage, res: http.ServerResponse, clientIp: string, login?: VerifiedLogin) => {
    const method = req.method || 'GET';
    const rawUrl = req.url || '/';
    const parsedUrl = new URL(rawUrl, 'http://localhost');
    const pathname = parsedUrl.pathname;

    // Browser cookie writes require a verified same-origin request. Bearer-only
    // CLI clients need no Origin; external browser origins must be allowlisted.
    const origin = req.headers.origin;
    const sameOrigin = publicOrigin ?? directOrigin(req.headers.host, !!(req.socket as { encrypted?: boolean }).encrypted);
    const allowedOrigin = process.env.AUTH_MODE==='oidc' ? origin===enterpriseAuth?.publicUrl : origin === sameOrigin || (!!process.env.CORS_ORIGIN && process.env.CORS_ORIGIN !== '*' && origin === process.env.CORS_ORIGIN);
    if ((origin && !allowedOrigin) || (req.headers.cookie?.includes('itsupport_session=') && !['GET','HEAD','OPTIONS'].includes(method) && !allowedOrigin)) {
      sendError(res, 403, 'ORIGIN_DENIED', 'A verified same-origin request is required.'); return;
    }

    const workstation = workstationRequests.get(req);
    let workstationActor: User | null | undefined;
    const authenticateWorkstation = async () => workstationActor === undefined
      ? workstationActor = await extractAuthenticatedUser(req) : workstationActor;

    // Machine agents authenticate with enrollment tokens or per-device credentials.
    // Browser requests to those routes still use the browser Origin and CSRF checks.
    const machineAgentRequest = method === 'POST' && !origin && !req.headers.cookie &&
      (pathname === '/api/terminal/devices/enroll' || /^\/api\/terminal\/agent\/(?:heartbeat|telemetry|claim|rotate-credential|jobs\/[a-z0-9-]+\/(?:output|complete))$/.test(pathname));
    if(process.env.AUTH_MODE==='oidc' && !['GET','HEAD','OPTIONS'].includes(method) && !machineAgentRequest) {
      if(!enterpriseAuth || origin!==enterpriseAuth.publicUrl) {
        sendError(res,403,'ORIGIN_DENIED','A verified same-origin request is required.');return;
      }
      const sessionToken=cookieValue(req.headers.cookie,'itsupport_session');
      if(sessionToken && (workstation ? await authenticateWorkstation() : await enterpriseAuth.authenticate(sessionToken,authRepository))) {
        const supplied=req.headers['x-csrf-token'];
        if(typeof supplied!=='string'||!secureEqual(supplied,csrfForSession(sessionToken))) {
          sendError(res,403,'CSRF_DENIED','Session CSRF validation failed.');return;
        }
      }
    }

    if (method === 'OPTIONS') {
      sendJson(res, 204, {});
      return;
    }

    try {
      if (workstation && !['/api/health', '/api/auth/config', '/api/auth/identities', '/api/auth/login'].includes(pathname)) {
        const user = await authenticateWorkstation();
        const token = cookieValue(req.headers.cookie, 'itsupport_session');
        if (!user || !token) {
          sendError(res, 401, 'UNAUTHORIZED', 'Sign in with the assigned office account.');
          return;
        }
        if (pathname !== '/api/auth/logout') {
          const digest = sessionDigest(token);
          const bound = workstationSessions.get(workstation.nonce);
          if (!matchesWorkstation(user, req) || (bound && bound.digest !== digest)) {
            sendError(res, 403, 'WORKSTATION_IDENTITY_DENIED', 'This workstation is assigned to another office session.');
            return;
          }
          if (!bound) {
            for (const [nonce, session] of workstationSessions) {
              if (session.expires <= Date.now()) workstationSessions.delete(nonce);
            }
            if (workstationSessions.size >= 4096) {
              sendError(res, 503, 'WORKSTATION_CAPACITY', 'Workstation sign-in is temporarily unavailable.');
              return;
            }
            workstationSessions.set(workstation.nonce, { digest, expires: workstation.expires });
          }
        }
      }
      // ======================================================================
      // 1. HEALTH, READINESS & OPENAPI SPECIFICATION
      // ======================================================================
      if (method === 'GET' && pathname === '/api/health') {
        const aiProviderMode = aiOptions?.aiRuntime
          ? (aiRuntime.external ? 'injected-external' : 'injected-deterministic')
          : aiProviderStatus(aiConfig, process.env, await aiRuntime.checkLocalModel?.());
        const dbHealthy = await store.isHealthy();
        const queueHealth = queueProcessor.getQueueHealth();
        const adHealth = await adAdapter.getHealth();
        const mailHealth = await emailTransport.getHealth();

        const status = dbHealthy ? 200 : 503;
        sendJson(res, status, {
          status: dbHealthy ? 'MOCK MODE' : 'DEGRADED',
          service: 'it-support-api',
          version: '1.0.0-milestone1',
          aiProviderMode,
          components: {
            database: dbHealthy ? { status: 'CONNECTED', mode: postgres ? 'postgres' : 'local-json-development-store' } : { status: 'UNAVAILABLE' },
            redisQueue: queueHealth,
            keycloakOidc: {
              status: 'UNKNOWN',
              note: enterpriseAuth ? 'OIDC adapter configured. Provider reachability is checked during sign-in; real Keycloak/AD integration is not certified.' : 'Live Keycloak connectivity and federation are not verified; development tokens require explicit local mode.',
              issuer: enterpriseAuth?.issuer ?? null,
              mode: process.env.AUTH_MODE || 'unconfigured',
            },
            activeDirectory: adHealth,
            emailSystem: mailHealth,
            aiOrchestrator: aiRuntime.external ? {
              status: aiProviderMode.startsWith('fallback-') ? 'POLICY_FALLBACK' : 'LIVE_PROVIDER_WITH_POLICY_FALLBACK',
              ...(aiProviderMode === 'fallback-local-unavailable' ? { hint: 'Start Ollama with the configured local model. The offline advisor is available.' } : {}),
              provider: aiRuntime.providerName,
              model: aiRuntime.modelName,
              note: 'External advisory model; policy decisions stay deterministic and inference runs outside database transactions.',
            } : {
              status: 'MOCK MODE',
              provider: aiOrchestrator.providerName,
              model: aiOrchestrator.modelName,
              note: 'Deterministic policy-governed mock provider (not a live LLM)',
            },
            terminalExecutionEngine: {
              status: 'READY',
              modeCEnabled: false,
              commandRegistryCount: terminalService.getCatalogue(false).length,
            },
          },
          timestamp: new Date().toISOString(),
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/openapi.json') {
        sendJson(res, 200, {
          openapi: '3.1.0',
          info: {
            title: 'AIIT API',
            version: '1.0.0',
            description: 'Modular REST API for AI-powered IT Support, SBU Ticketing, Approvals, Assets, and CTO Escalations',
          },
          paths: {
            '/api/health': { get: { summary: 'System health and integration readiness' } },
            '/api/auth/identities': { get: { summary: 'List development OIDC test identities' } },
            '/api/auth/login': { post: { summary: 'Authenticate via Keycloak OIDC / development identity' } },
            '/api/auth/me': { get: { summary: 'Current authenticated user profile and permissions' } },
            '/api/catalog': { get: { summary: 'List IT service catalog categories and custom schemas' } },
            '/api/tickets': {
              get: { summary: 'List tickets scoped by role and SBU with filtering and pagination' },
              post: { summary: 'Submit a new ticket and run deterministic AI triage & safety policy engine' },
            },
            '/api/tickets/{id}': { get: { summary: 'Get ticket details, event history, AI logs, and comments' } },
            '/api/tickets/{id}/assign': {
              post: {
                summary: 'Assign an eligible ticket to an active IT administrator',
                parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
                requestBody: { required: true, content: { 'application/json': { schema: {
                  type: 'object',
                  required: ['assigneeId', 'expectedAssigneeId', 'expectedRevision', 'reason'],
                  properties: {
                    assigneeId: { type: 'string', minLength: 1, maxLength: 128 },
                    expectedAssigneeId: { type: ['string', 'null'], minLength: 1, maxLength: 128 },
                    expectedRevision: { type: 'integer', minimum: 0 },
                    reason: { type: 'string', minLength: 10, maxLength: 500 },
                  },
                } } } },
                responses: {
                  200: { description: 'Assignment committed or current owner confirmed' },
                  400: { description: 'Invalid input or ineligible assignee' },
                  401: { description: 'Authentication required' },
                  403: { description: 'Assignment denied' },
                  409: { description: 'Ticket state, assignment revision or transaction conflict' },
                  503: { description: 'Persistence unavailable' },
                },
              },
            },
            '/api/tickets/{id}/transition': { post: { summary: 'Transition ticket status with state-machine and RBAC enforcement' } },
            '/api/tickets/{id}/escalate-cto': { post: { summary: 'IT Admin or policy escalation to CTO queue' } },
            '/api/tickets/{id}/comments': { post: { summary: 'Add comment to an authorized ticket' } },
            '/api/approvals': { get: { summary: 'List pending/decided human approvals' } },
            '/api/approvals/{id}/decide': { post: { summary: 'Approve or reject a sensitive operation (IT_ADMIN / CTO)' } },
            '/api/assets': {
              get: { summary: 'List IT equipment inventory scoped by role/employee' },
              post: { summary: 'Register synthetic equipment inventory with IT authorization' },
            },
            '/api/assets/{id}/acknowledge': { post: { summary: 'Employee equipment handover/takeover digital acknowledgment' } },
            '/api/assets/{id}/lifecycle': { post: { summary: 'Register and manage assign, handover, takeover, return, maintenance, reassignment or retirement' } },
            '/api/kb': { get: { summary: 'Search approved, in-scope knowledge base articles' }, post: { summary: 'Create a help guide (IT_ADMIN / CTO)' } },
            '/api/kb/manage': { get: { summary: 'List draft, approved and archived help guides in the caller\'s scope (IT_ADMIN / CTO)' } },
            '/api/kb/{id}': { patch: { summary: 'Edit a help guide or move it DRAFT -> APPROVED -> ARCHIVED (IT_ADMIN / CTO)' } },
            '/api/analytics/summary': { get: { summary: 'Role-scoped dashboard metrics for Employee, IT Admin, and CTO' } },
            '/api/analytics/ai': { get: { summary: 'All-time AI reliability totals from the audit log: conversations, grounded, fallback and live-model shares (IT_ADMIN / CTO)' } },
            '/api/integrations/diagnostics': { get: { summary: 'Offline OIDC, LDAPS and SMTP configuration diagnostics; no server is contacted (IT_ADMIN / CTO)' } },
            '/api/sla/policies': { get: { summary: 'List configurable synthetic SLA policies' }, patch: { summary: 'Update severity SLA deadlines' } },
            '/api/sla/status': { get: { summary: 'Authorized ticket SLA status and breach visibility' } },
            '/api/sla/review': { post: { summary: 'Run duplicate-safe overdue detection and escalation review' } },
            '/api/reports/summary': { get: { summary: 'Authorized reporting summary for IT and CTO dashboards' } },
            '/api/tickets/{id}/attachments': { get: { summary: 'List authorized ticket attachments' }, post: { summary: 'Upload a synthetic base64 ticket attachment' } },
            '/api/notifications/{id}/read': { post: { summary: 'Mark a notification read as its recipient' } },
            '/api/audit-logs': { get: { summary: 'View immutable security and administrative audit logs (IT_ADMIN / CTO)' } },
            '/api/terminal/devices': { get: { summary: 'List managed devices and live online/offline status (IT_ADMIN / CTO)' } },
            '/api/terminal/devices/enrollment-tokens': { post: { summary: 'Issue one-time expiring device enrollment token (IT_ADMIN / CTO)' } },
            '/api/terminal/devices/enroll': { post: { summary: 'Enroll a managed device agent using a one-time enrollment token' } },
            '/api/terminal/devices/{id}/revoke': { post: { summary: 'Revoke a managed device and cancel active executions' } },
            '/api/terminal/agent/heartbeat': { post: { summary: 'Authenticated device agent heartbeat & status telemetry' } },
            '/api/terminal/agent/telemetry': { post: { summary: 'Ingest cryptographically signed multi-signal endpoint health telemetry batch' } },
            '/api/device-health': { get: { summary: 'List enrolled device health posture, signals, and proactive incidents (Employee / IT / CTO)' } },
            '/api/device-health/summary': { get: { summary: 'Fleet health posture and open proactive incident summary (Employee / IT / CTO)' } },
            '/api/device-health/incidents': { get: { summary: 'Filterable proactive endpoint health incident feed for AI/RAG and IT operations' } },
            '/api/device-health/incidents/{id}/acknowledge': { post: { summary: 'Acknowledge a proactive endpoint health incident (IT_ADMIN / CTO)' } },
            '/api/terminal/agent/claim': { post: { summary: 'Claim next cryptographically signed execution job for authenticated agent' } },
            '/api/terminal/agent/rotate-credential': { post: { summary: 'Rotate device agent shared credential and signing key' } },
            '/api/terminal/agent/jobs/{id}/output': { post: { summary: 'Stream sanitized stdout/stderr output chunks from agent' } },
            '/api/terminal/agent/jobs/{id}/complete': { post: { summary: 'Report final exit code, verification receipt, and sanitized output' } },
            '/api/terminal/commands': { get: { summary: 'Retrieve approved Command & Runbook Registry catalogue' } },
            '/api/terminal/executions': {
              get: { summary: 'List terminal execution history with device/ticket filtering' },
              post: { summary: 'Create policy-validated terminal execution job or approval request' },
            },
            '/api/terminal/executions/{id}': { get: { summary: 'Inspect execution job status, attempts, verification, and output' } },
            '/api/terminal/executions/{id}/stream': { get: { summary: 'Authenticated Server-Sent Events (SSE) output stream for an execution job' } },
            '/api/terminal/executions/{id}/cancel': { post: { summary: 'Cancel queued or running execution job and terminate process tree' } },
            '/api/terminal/ai/storage-advisory': { post: { summary: 'Interpret persisted endpoint storage evidence without dispatch' } },
            '/api/terminal/ai/troubleshoot': { post: { summary: 'AI-assisted runbook selection and autonomous diagnostic execution for a ticket' } },
            '/api/terminal/emergency-stop': { post: { summary: 'Activate or clear global or per-device Emergency Execution Stop' } },
            '/api/terminal/policy': { get: { summary: 'Read current terminal execution policy and emergency stop status' } },
          },
        });
        return;
      }

      // ======================================================================
      // 2. AUTHENTICATION & DEVELOPMENT OIDC IDENTITY ENDPOINTS
      // ======================================================================
      if(method==='GET'&&pathname==='/api/auth/config') {
        const ready=isDevelopmentAuthEnabled()||!!enterpriseAuth;
        // Additive: when sign-in is unavailable, say why (stable code, no configuration values).
        const finding=ready?null:authDiagnostic();
        sendJson(res,200,{mode:isDevelopmentAuthEnabled()?'development':process.env.AUTH_MODE==='oidc'?'enterprise':'unconfigured',ready,loginUrl:enterpriseAuth?'/api/auth/oidc/login':null,
          ...(finding?{diagnostic:{code:finding.code,hint:finding.hint}}:{})});return;
      }
      if(method==='GET'&&pathname==='/api/auth/oidc/login') {
        if(!enterpriseAuth||process.env.AUTH_MODE!=='oidc'){sendError(res,503,'OIDC_NOT_CONFIGURED','Enterprise authentication is not configured.');return;}
        try {
          const result=await enterpriseAuth.begin(cookieValue(req.headers.cookie,'itsupport_session'));
          res.setHeader('Set-Cookie',enterpriseAuth.flowCookie(result.flow));
          res.writeHead(302,{'Location':result.url,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});res.end();
        }catch {sendError(res,503,'OIDC_UNAVAILABLE','Enterprise identity provider is unavailable or invalid.');}
        return;
      }
      if(method==='GET'&&pathname==='/api/auth/oidc/callback') {
        if(!enterpriseAuth||process.env.AUTH_MODE!=='oidc'){sendError(res,503,'OIDC_NOT_CONFIGURED','Enterprise authentication is not configured.');return;}
        let result;
        try {
          if (!login) throw new Error('OIDC_FLOW_INVALID');
          result = await enterpriseAuth.establish(login, authRepository);
        } catch (error) {
          if (error instanceof SessionPersistenceError) throw error;
          res.setHeader('Set-Cookie', enterpriseAuth.flowCookie('', 0));
          sendError(res, 400, 'OIDC_AUTHENTICATION_FAILED', 'Enterprise sign-in failed. Restart sign-in.');
          return;
        }
        // Audit and persistence failures must roll back the established session,
        // not become a client error that could commit a partial success.
        recordAudit({actor:result.user,action:'AUTH_ENTERPRISE_LOGIN_SUCCESS',resource:'Auth',resourceId:result.user.id,ipAddress:clientIp});
        res.setHeader('Set-Cookie',[enterpriseAuth.sessionCookie(result.token),enterpriseAuth.flowCookie('',0)]);
        res.writeHead(303,{'Location':'/app','Cache-Control':'no-store','Referrer-Policy':'no-referrer'});res.end();
        return;
      }

      if (method === 'GET' && pathname === '/api/auth/identities') {
        if (!isDevelopmentAuthEnabled()) {
          sendError(res, 503, 'IDENTITY_PROVIDER_NOT_CONFIGURED', 'Development sign-in is disabled. Live OIDC integration must be configured before deployment.');
          return;
        }
        const state = store.getState();
        sendJson(res, 200, {
          authMode: process.env.AUTH_MODE || 'dev_oidc',
          keycloakRealm: 'upstra-enterprise',
          identities: state.users.filter(u => matchesWorkstation(u, req)).map((u) => ({
            id: u.id,
            email: u.email,
            displayName: u.displayName,
            roleName: u.roleName,
            sbuCode: u.sbuCode,
          })),
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/login') {
        if (!isDevelopmentAuthEnabled()) {
          sendError(res, 503, 'IDENTITY_PROVIDER_NOT_CONFIGURED', 'Development sign-in is disabled. Live OIDC integration must be configured before deployment.');
          return;
        }
        const body = await readBody(req);
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        if (!email) {
          sendError(res, 400, 'VALIDATION_ERROR', 'Email address is required to sign in.');
          return;
        }
        const state = store.getState();
        const user = state.users.find((u) => u.email.toLowerCase() === email && u.isActive && u.roleName !== 'SYSTEM_SERVICE');
        if (!user) {
          recordAudit({
            actor: null,
            action: 'AUTH_LOGIN_FAILED',
            resource: 'Auth',
            ipAddress: clientIp,
            details: { attemptedEmail: email },
          });
          sendError(res, 401, 'INVALID_IDENTITY', 'No active user found for this corporate identity.');
          return;
        }

        if (!matchesWorkstation(user, req)) {
          sendError(res, 403, 'WORKSTATION_IDENTITY_DENIED', 'Sign in with the assigned office account.');
          return;
        }
        const token = issueOIDCToken(user);
        state.authSessions = (state.authSessions || []).filter(s => s.expiresAt > Date.now());
        state.authSessions.push({id: crypto.createHash('sha256').update(token).digest('hex'), userId: user.id, expiresAt: Date.now() + 28800_000});
        recordAudit({
          actor: user,
          action: 'AUTH_LOGIN_SUCCESS',
          resource: 'Auth',
          resourceId: user.id,
          ipAddress: clientIp,
          details: { oidcSubject: user.oidcSubject, role: user.roleName, sbuCode: user.sbuCode },
        });

        res.setHeader(
          'Set-Cookie',
          `itsupport_session=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Strict; Max-Age=28800${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`
        );
        sendJson(res, 200, {
          token,
          user,
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/logout') {
        if(process.env.AUTH_MODE==='oidc') {
          const token=cookieValue(req.headers.cookie,'itsupport_session');
          if(!enterpriseAuth||!token||!await enterpriseAuth.authenticate(token,authRepository)){sendError(res,401,'UNAUTHORIZED','Authentication required.');return;}
          await authRepository.revoke(sessionDigest(token));res.setHeader('Set-Cookie',enterpriseAuth.sessionCookie('',0));sendJson(res,200,{loggedOut:true});return;
        }

        const token = extractSessionToken(req) || '';
        const state = store.getState();
        const id = crypto.createHash('sha256').update(token).digest('hex');
        state.authSessions = (state.authSessions || []).filter(s => s.id !== id);
        store.persist();
        res.setHeader('Set-Cookie', `itsupport_session=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
        sendJson(res, 200, { loggedOut: true });
        return;
      }

      // ======================================================================
      // 2B. DEVICE AGENT ENROLLMENT & M2M AUTHENTICATED ENDPOINTS
      // ======================================================================
      if (method === 'POST' && pathname === '/api/terminal/devices/enroll') {
        const body = await readBody(req);
        const state = store.getState();
        try {
          const enrolled = terminalService.enrollDeviceWithToken(state, {
            enrollmentToken: String(body.enrollmentToken || ''),
            hostname: String(body.hostname || ''),
            displayName: typeof body.displayName === 'string' ? body.displayName : undefined,
            platform: body.platform as 'windows' | 'linux' | 'macos',
            osVersion: String(body.osVersion || 'unknown'),
            arch: String(body.arch || 'unknown'),
            agentVersion: String(body.agentVersion || '1.0.0'),
            capabilities: (body.capabilities && typeof body.capabilities === 'object' ? body.capabilities : {}) as Record<string, unknown>,
            ipAddress: clientIp,
          });
          store.persist();
          recordAudit({
            actor: null,
            action: 'DEVICE_ENROLLED',
            resource: 'ManagedDevice',
            resourceId: enrolled.device.id,
            sbuId: enrolled.device.sbuId,
            ipAddress: clientIp,
            details: {
              hostname: enrolled.device.hostname,
              platform: enrolled.device.platform,
              agentVersion: enrolled.device.agentVersion,
            },
          });
          sendJson(res, 201, enrolled);
        } catch (err) {
          recordAudit({
            actor: null,
            action: 'DEVICE_ENROLLMENT_REJECTED',
            resource: 'ManagedDevice',
            ipAddress: clientIp,
            details: { reason: err instanceof Error ? err.message : 'Invalid enrollment request' },
          });
          throw err;
        }
        return;
      }

      if (pathname.startsWith('/api/terminal/agent/')) {
        const state = store.getState();
        const agentDevice = terminalService.authenticateAgentRequest(
          state,
          typeof req.headers['x-agent-device-id'] === 'string' ? req.headers['x-agent-device-id'] : undefined,
          typeof req.headers['x-agent-credential-id'] === 'string' ? req.headers['x-agent-credential-id'] : undefined,
          typeof req.headers['x-agent-secret'] === 'string' ? req.headers['x-agent-secret'] : undefined
        );
        if (!agentDevice) {
          recordAudit({
            actor: null,
            action: 'UNAUTHORIZED_AGENT_REQUEST_BLOCKED',
            resource: 'ManagedDevice',
            resourceId: typeof req.headers['x-agent-device-id'] === 'string' ? req.headers['x-agent-device-id'] : null,
            ipAddress: clientIp,
            details: { pathname },
          });
          sendError(res, 401, 'AGENT_UNAUTHORIZED', 'Valid device agent credentials are required.');
          return;
        }

        if (method === 'POST' && pathname === '/api/terminal/agent/heartbeat') {
          const body = await readBody(req);
          const result = terminalService.recordHeartbeat(state, agentDevice, clientIp, {
            osVersion: typeof body.osVersion === 'string' ? body.osVersion : undefined,
            capabilities: (body.capabilities && typeof body.capabilities === 'object' ? body.capabilities : undefined) as Record<string, unknown> | undefined,
          });
          recordHeartbeatTelemetrySummary(agentDevice, body.heartbeatTelemetry);
          observeEndpointHealth(state, agentDevice, body.healthSample);
          advanceStorageInvestigation(state, terminalService, agentDevice);
          advanceIncidentRepair(state, terminalService, agentDevice);
          result.pendingJobCount = (state.terminalExecutionJobs ?? []).filter(job =>
            job.deviceId === agentDevice.id && job.status === 'QUEUED').length;
          const monPolicy = proactiveMonitoringPolicy();
          store.persist();
          sendJson(res, 200, {
            ...result,
            healthSampleIntervalMs: agentDevice.platform === 'linux' && !result.emergencyStop
              ? endpointHealthPolicy()?.intervalMs ?? null : null,
            telemetryIntervalMs: !result.emergencyStop && monPolicy.enabled
              ? monPolicy.telemetryIntervalMs : null,
          });
          return;
        }

        if (method === 'POST' && pathname === '/api/terminal/agent/telemetry') {
          const body = await readBody(req);
          const rawBatch = Array.isArray(body.envelopes)
            ? body.envelopes
            : body.envelope
              ? [body.envelope]
              : [];
          const outcome = ingestSignedTelemetryEnvelopes(state, terminalService, agentDevice, rawBatch, clientIp);
          if (!outcome.ok) {
            recordAudit({
              actor: null,
              action: 'AGENT_TELEMETRY_REJECTED',
              resource: 'ManagedDevice',
              resourceId: agentDevice.id,
              sbuId: agentDevice.sbuId,
              ipAddress: clientIp,
              details: { errorCode: outcome.errorCode, message: outcome.message },
            });
            store.persist();
            sendError(res, outcome.httpStatus, outcome.errorCode || 'INVALID_TELEMETRY', outcome.message || 'Telemetry rejected.');
            return;
          }
          store.persist();
          sendJson(res, 200, {
            acceptedCount: outcome.acceptedCount,
            lastSequenceNumber: outcome.lastSequenceNumber,
            openedIncidents: outcome.openedIncidents,
            recoveredIncidents: outcome.recoveredIncidents,
            suppressedByCooldown: outcome.suppressedByCooldown,
            // Additive: plain alert details for this agent's own device, so the agent can show a desktop notification.
            alerts: deviceAlertsForAgent(agentDevice, outcome.openedIncidents, outcome.recoveredIncidents),
          });
          return;
        }

        if (method === 'POST' && pathname === '/api/terminal/agent/rotate-credential') {
          const rotated = terminalService.rotateAgentCredential(state, agentDevice);
          store.persist();
          recordAudit({
            actor: null,
            action: 'DEVICE_CREDENTIAL_ROTATED',
            resource: 'ManagedDevice',
            resourceId: agentDevice.id,
            sbuId: agentDevice.sbuId,
            ipAddress: clientIp,
            details: { hostname: agentDevice.hostname, newCredentialId: rotated.credentialId },
          });
          sendJson(res, 200, rotated);
          return;
        }

        if (method === 'POST' && pathname === '/api/terminal/agent/claim') {
          advanceStorageInvestigation(state, terminalService, agentDevice);
          advanceIncidentRepair(state, terminalService, agentDevice);
          advanceUserConsentedRepairs(state, terminalService, agentDevice, verifyStorageEvidence, consentAudit(agentDevice));
          const envelope = terminalService.claimNextJobForAgent(state, agentDevice, job => allowInvestigationClaim(state, agentDevice, job));
          advanceIncidentRepair(state, terminalService, agentDevice);
          advanceUserConsentedRepairs(state, terminalService, agentDevice, verifyStorageEvidence, consentAudit(agentDevice));
          store.persist();
          if (envelope) {
            recordAudit({
              actor: null,
              action: 'TERMINAL_JOB_DISPATCHED_TO_AGENT',
              resource: 'TerminalExecutionJob',
              resourceId: envelope.jobId,
              sbuId: agentDevice.sbuId,
              ipAddress: clientIp,
              details: { deviceId: agentDevice.id, hostname: agentDevice.hostname, commandId: envelope.commandId, attemptNumber: envelope.attemptNumber },
            });
          }
          sendJson(res, 200, { envelope });
          return;
        }

        const agentOutputMatch = pathname.match(/^\/api\/terminal\/agent\/jobs\/([^/]+)\/output$/);
        if (method === 'POST' && agentOutputMatch) {
          const jobId = decodeURIComponent(agentOutputMatch[1]);
          const body = await readBody(req);
          const stream = body.stream === 'stderr' ? 'stderr' : 'stdout';
          const data = typeof body.data === 'string' ? body.data : '';
          const continueExecution = terminalService.appendAgentOutputChunk(state, agentDevice, jobId, stream, data);
          store.persist();
          sendJson(res, 200, { accepted: true, continueExecution });
          return;
        }

        const agentCompleteMatch = pathname.match(/^\/api\/terminal\/agent\/jobs\/([^/]+)\/complete$/);
        if (method === 'POST' && agentCompleteMatch) {
          const jobId = decodeURIComponent(agentCompleteMatch[1]);
          const body = await readBody(req);
          const job = terminalService.completeAgentJob(state, agentDevice, jobId, {
            attemptNumber: Number(body.attemptNumber || 1),
            nonce: String(body.nonce || ''),
            exitCode: body.exitCode === null || body.exitCode === undefined ? null : Number(body.exitCode),
            signal: typeof body.signal === 'string' ? body.signal : null,
            durationMs: Number(body.durationMs || 0),
            stdout: typeof body.stdout === 'string' ? body.stdout : '',
            stderr: typeof body.stderr === 'string' ? body.stderr : '',
            timedOut: Boolean(body.timedOut),
            cancelled: Boolean(body.cancelled),
            verificationPassed: typeof body.verificationPassed === 'boolean' ? body.verificationPassed : undefined,
            verificationSummary: typeof body.verificationSummary === 'string' ? body.verificationSummary : undefined,
          });
          store.persist();
          recordAudit({
            actor: null,
            action: `TERMINAL_EXECUTION_${job.status}`,
            resource: 'TerminalExecutionJob',
            resourceId: job.id,
            sbuId: job.sbuId,
            ipAddress: clientIp,
            details: {
              deviceId: agentDevice.id,
              hostname: agentDevice.hostname,
              commandId: job.commandId,
              exitCode: job.exitCode,
              durationMs: job.durationMs,
              verified: job.verification?.verified ?? false,
            },
          });
          if (isProactiveJob(job)) advanceStorageInvestigation(state, terminalService, agentDevice);
          advanceIncidentRepair(state, terminalService, agentDevice);
          if (advanceUserConsentedRepairs(state, terminalService, agentDevice, verifyStorageEvidence, consentAudit(agentDevice))) store.persist();
          if (job.ticketId) {
            const ticket = state.tickets.find(t => t.id === job.ticketId);
            const requester = ticket ? state.users.find(u => u.id === ticket.requesterId && u.isActive) : null;
            if (ticket && requester) {
              await queueProcessor.enqueueNotification({
                ticketId: ticket.id,
                recipientId: requester.id,
                recipientEmail: requester.email,
                subject: `[${ticket.ticketNumber}] ${job.status === 'SUCCEEDED' ? 'Diagnostic / Repair Update Ready' : 'IT Support is reviewing your device check'}`,
                body: job.status === 'SUCCEEDED'
                  ? `AIIT completed "${job.commandName}" on your device (${agentDevice.hostname}). Open your support request to review the outcome.`
                  : `Automated check "${job.commandName}" could not finish automatically and was routed to IT Support.`,
              }).catch(() => {});
            }
          }
          sendJson(res, 200, { job });
          return;
        }

        sendError(res, 404, 'ROUTE_NOT_FOUND', `Unknown agent endpoint ${pathname}`);
        return;
      }

      // Require authenticated user for all subsequent routes
      const currentUser = workstation ? await authenticateWorkstation() : await extractAuthenticatedUser(req);
      if (!currentUser) {
        sendError(res, 401, 'UNAUTHORIZED', 'Authentication required. Provide a valid Bearer OIDC token or session.');
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/language') {
        const input = await readBody(req);
        if (Object.keys(input).length !== 1 || (input.language !== 'en' && input.language !== 'bn')) {
          sendError(res, 400, 'VALIDATION_ERROR', 'Choose English or Bangla.');
          return;
        }
        const user = store.getState().users.find(candidate => candidate.id === currentUser.id);
        if (!user) {
          sendError(res, 404, 'USER_NOT_FOUND', 'Your user account is unavailable.');
          return;
        }
        user.preferredLanguage = input.language;
        store.persist();
        sendJson(res, 200, { language: user.preferredLanguage });
        return;
      }

      if (method === 'GET' && pathname === '/api/auth/me') {
        const state = store.getState();
        const roleObj = state.roles.find((r) => r.id === currentUser.roleId);
        const sbuObj = state.sbus.find((s) => s.id === currentUser.sbuId);
        sendJson(res, 200, {
          ...(process.env.AUTH_MODE==='oidc'?{csrfToken:csrfForSession(cookieValue(req.headers.cookie,'itsupport_session')!)}:{}),
          user: currentUser,
          sbu: sbuObj || null,
          permissions: roleObj?.permissions || [],
        });
        return;
      }

      // ======================================================================
      // 3. SERVICE CATALOG, SBUs & KNOWLEDGE BASE
      // ======================================================================
      if (method === 'GET' && pathname === '/api/catalog') {
        const state = store.getState();
        sendJson(res, 200, {
          categories: state.serviceCategories,
          sbus: state.sbus,
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/sla/policies') {
        const state = store.getState();
        const policies = (['LOW','MEDIUM','HIGH','CRITICAL'] as TicketSeverity[]).map((severity) => {
          const categories = state.serviceCategories.filter((category) => category.defaultSeverity === severity);
          const responseMinutes = categories.length ? Math.min(...categories.map((category) => category.slaResponseMinutes)) : ({ LOW: 480, MEDIUM: 240, HIGH: 120, CRITICAL: 30 } as Record<TicketSeverity, number>)[severity];
          const resolutionMinutes = categories.length ? Math.min(...categories.map((category) => category.slaResolutionMinutes)) : ({ LOW: 2880, MEDIUM: 1440, HIGH: 480, CRITICAL: 120 } as Record<TicketSeverity, number>)[severity];
          return { severity, responseMinutes, resolutionMinutes, escalationRole: severity === 'CRITICAL' ? 'CTO' : 'IT_ADMIN', isActive: true };
        });
        sendJson(res, 200, { items: policies });
        return;
      }

      const slaPolicyMatch = pathname.match(/^\/api\/sla\/policies\/(LOW|MEDIUM|HIGH|CRITICAL)$/);
      if (method === 'PATCH' && slaPolicyMatch) {
        if (currentUser.roleName !== 'IT_ADMIN') {
          sendError(res, 403, 'FORBIDDEN', 'Only IT Administrators may update SLA policies.');
          return;
        }
        const severity = slaPolicyMatch[1] as TicketSeverity;
        const body = await readBody(req);
        const responseMinutes = Number(body.responseMinutes);
        const resolutionMinutes = Number(body.resolutionMinutes);
        if (!Number.isSafeInteger(responseMinutes) || !Number.isSafeInteger(resolutionMinutes) || responseMinutes < 1 || resolutionMinutes < responseMinutes) {
          sendError(res, 400, 'VALIDATION_ERROR', 'SLA minutes must be positive integers and resolution must follow response.');
          return;
        }
        const state = store.getState();
        const categories = state.serviceCategories.filter((category) => category.defaultSeverity === severity);
        if (!categories.length) {
          sendError(res, 404, 'SLA_POLICY_NOT_FOUND', 'No active synthetic policy category uses this severity.');
          return;
        }
        for (const category of categories) {
          category.slaResponseMinutes = responseMinutes;
          category.slaResolutionMinutes = resolutionMinutes;
        }
        store.persist();
        recordAudit({
          actor: currentUser,
          action: 'SLA_POLICY_UPDATED',
          resource: 'SlaPolicy',
          resourceId: severity,
          ipAddress: clientIp,
          details: { severity, responseMinutes, resolutionMinutes },
        });
        sendJson(res, 200, { severity, responseMinutes, resolutionMinutes });
        return;
      }

      if (method === 'GET' && pathname === '/api/sla/status') {
        const state = store.getState();
        const now = Date.now();
        const accessible = state.tickets.filter((ticket) => canAccessTicket(currentUser, ticket));
        const items = accessible.map((ticket) => {
          const responseDue = Date.parse(ticket.slaResponseDueAt || ticket.slaDueAt);
          const resolutionDue = Date.parse(ticket.slaResolutionDueAt || ticket.slaDueAt);
          const responseBreached = now > responseDue && !['CLOSED', 'RESOLVED_PENDING_CONFIRMATION'].includes(ticket.status);
          const resolutionBreached = now > resolutionDue && !['CLOSED', 'RESOLVED_PENDING_CONFIRMATION'].includes(ticket.status);
          return {
            ticketId: ticket.id,
            ticketNumber: ticket.ticketNumber,
            status: ticket.status,
            severity: ticket.severity,
            responseDueAt: new Date(responseDue).toISOString(),
            resolutionDueAt: new Date(resolutionDue).toISOString(),
            responseBreached,
            resolutionBreached,
            breached: Boolean(ticket.slaBreached) || responseBreached || resolutionBreached,
            escalatedAt: ticket.slaEscalatedAt || null,
          };
        });
        sendJson(res, 200, {
          items,
          summary: {
            total: items.length,
            responseBreaches: items.filter((item) => item.responseBreached).length,
            resolutionBreaches: items.filter((item) => item.resolutionBreached).length,
            escalated: items.filter((item) => item.escalatedAt).length,
          },
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/sla/review') {
        if (!['IT_ADMIN', 'CTO', 'SYSTEM_SERVICE'].includes(currentUser.roleName)) {
          sendError(res, 403, 'FORBIDDEN', 'Only authorized SLA services may run breach review.');
          return;
        }
        const state = store.getState();
        const now = new Date();
        let reviewed = 0;
        let escalated = 0;
        for (const ticket of state.tickets) {
          if (['CLOSED', 'RESOLVED_PENDING_CONFIRMATION'].includes(ticket.status) || ticket.slaEscalatedAt) continue;
          const resolutionDue = Date.parse(ticket.slaResolutionDueAt || ticket.slaDueAt);
          const responseDue = Date.parse(ticket.slaResponseDueAt || ticket.slaDueAt);
          if (now.getTime() <= responseDue && now.getTime() <= resolutionDue) continue;
          reviewed++;
          ticket.slaBreached = true;
          ticket.slaBreachedAt = ticket.slaBreachedAt || now.toISOString();
          ticket.slaEscalatedAt = now.toISOString();
          const resolutionBreach = now.getTime() > resolutionDue;
          if (resolutionBreach && ticket.status !== 'ESCALATED_TO_CTO') {
            ticket.status = 'ESCALATED_TO_CTO';
            escalated++;
          } else if (ticket.status === 'NEW' || ticket.status === 'TRIAGED') {
            ticket.status = 'ASSIGNED_TO_IT';
            escalated++;
          }
          ticket.updatedAt = now.toISOString();
          state.ticketEvents.push({
            id: crypto.randomUUID(),
            ticketId: ticket.id,
            actorId: currentUser.id,
            actorName: currentUser.displayName,
            eventType: resolutionBreach ? 'SLA_RESOLUTION_BREACH_ESCALATION' : 'SLA_RESPONSE_BREACH',
            fromStatus: null,
            toStatus: ticket.status,
            metadata: { duplicatePrevented: false, resolutionDueAt: new Date(resolutionDue).toISOString(), responseDueAt: new Date(responseDue).toISOString() },
            createdAt: now.toISOString(),
          });
          const recipient = state.users.find((user) => resolutionBreach
            ? user.roleName === 'CTO' && user.isActive
            : user.roleName === 'IT_ADMIN' && user.isActive);
          if (recipient) {
            await queueProcessor.enqueueNotification({
              ticketId: ticket.id,
              recipientId: recipient.id,
              recipientEmail: recipient.email,
              subject: `[${ticket.ticketNumber}] ${recipient.preferredLanguage === 'bn' ? 'সহায়তায় দেরি হচ্ছে' : 'Support is taking longer than expected'}`,
              body: recipient.preferredLanguage === 'bn'
                ? 'নির্ধারিত সময়ের মধ্যে সহায়তা দেওয়া যায়নি। অনুরোধটি খুলে পরবর্তী পদক্ষেপ দেখুন।'
                : 'The support time target has passed. Open the request to review the next step.',
            });
          }
        }
        store.persist();
        recordAudit({
          actor: currentUser,
          action: 'SLA_REVIEW_COMPLETED',
          resource: 'SlaPolicy',
          resourceId: 'synthetic',
          ipAddress: clientIp,
          details: { reviewed, escalated },
        });
        sendJson(res, 200, { reviewed, escalated });
        return;
      }

      // ----------------------------------------------------------------------
      // Help-guide authoring (IT_ADMIN / CTO). Employees and customers: 403.
      // ----------------------------------------------------------------------
      const kbItem = /^\/api\/kb\/([\w-]{1,80})$/.exec(pathname);
      if ((method === 'GET' && pathname === '/api/kb/manage') || (method === 'POST' && pathname === '/api/kb') || (method === 'PATCH' && kbItem && kbItem[1] !== 'manage')) {
        if (!canAuthor(currentUser)) {
          sendError(res, 403, 'FORBIDDEN', 'Only IT administrators and the CTO can manage help guides.');
          return;
        }
        const state = store.getState();
        const articles = state.knowledgeArticles as ManagedArticle[];
        try {
          if (method === 'GET') {
            const items = articles.filter(article => canView(currentUser, article, state.sbus)).map(article => managedView(article, currentUser, state.sbus))
              .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
            sendJson(res, 200, { items, businessUnits: currentUser.roleName === 'CTO' ? state.sbus.map(sbu => ({ code: sbu.code, name: sbu.name }))
              : state.sbus.filter(sbu => sbu.code === currentUser.sbuCode).map(sbu => ({ code: sbu.code, name: sbu.name })),
              canPublishOrganisationWide: currentUser.roleName === 'CTO' });
            return;
          }
          if (method === 'POST') {
            const parsed = createGuideSchema.safeParse(await readBody(req));
            if (!parsed.success) { sendError(res, 400, 'VALIDATION_ERROR', 'Provide a title and content (and an optional status, category, tags and business units).'); return; }
            const article = createGuide(currentUser, parsed.data, articles, state.sbus);
            articles.push(article);
            const view = managedView(article, currentUser, state.sbus);
            recordAudit({ actor: currentUser, action: article.status === 'APPROVED' ? 'KB_ARTICLE_APPROVED' : 'KB_ARTICLE_CREATED', resource: 'KnowledgeArticle',
              resourceId: article.id, ipAddress: clientIp, details: { status: view.status, sbuScope: view.sbuScope, version: view.version, created: true } });
            await invalidateAIKnowledge();
            sendJson(res, 201, { item: view });
            return;
          }
          const index = articles.findIndex(article => article.id === kbItem![1]);
          if (index === -1 || !canView(currentUser, articles[index], state.sbus)) { sendError(res, 404, 'NOT_FOUND', 'Help guide not found.'); return; }
          const parsed = updateGuideSchema.safeParse(await readBody(req));
          if (!parsed.success) { sendError(res, 400, 'VALIDATION_ERROR', 'Provide at least one change: title, content, business units or status.'); return; }
          const change = updateGuide(currentUser, articles[index], parsed.data, state.sbus);
          articles[index] = change.article;
          const view = managedView(change.article, currentUser, state.sbus);
          recordAudit({ actor: currentUser, action: change.action, resource: 'KnowledgeArticle', resourceId: change.article.id, ipAddress: clientIp,
            details: { from: change.from, to: change.to, previousVersion: change.previousVersion, version: change.version, sbuScope: view.sbuScope } });
          // Ask AIIT must use a newly approved guide, and stop citing an archived one, on the next question.
          await invalidateAIKnowledge();
          sendJson(res, 200, { item: view });
          return;
        } catch (error) {
          if (error instanceof KbError) { sendError(res, error.status, error.code, error.message); return; }
          throw error;
        }
      }

      if (method === 'GET' && pathname === '/api/kb') {
        const knowledge = store.approvedKnowledgeItems
          ? await store.approvedKnowledgeItems()
          : store.getState().knowledgeArticles;
        const q = (parsedUrl.searchParams.get('q') || '').trim().toLowerCase();
        // Approved and in scope for the reader's business unit only (sbuScope and sbu: tags).
        const approved = knowledge.filter(a => a.isApproved && statusOf(a as ManagedArticle) === 'APPROVED' &&
          isVisibleTo(a as ScopedKnowledgeArticle, { sbuId: currentUser.sbuId, sbuCode: currentUser.sbuCode }));
        const translated = parsedUrl.searchParams.get('lang') === 'bn' ? approved.map(localizeKnowledgeArticle) : approved;
        const articles = translated.filter((a) => {
          if (!q) return true;
          return (
            a.title.toLowerCase().includes(q) ||
            a.content.toLowerCase().includes(q) ||
            a.tags.some((t) => t.toLowerCase().includes(q))
          );
        });
        sendJson(res, 200, { items: articles });
        return;
      }

      // ======================================================================
      // ASK AIIT: multi-turn, business-unit-scoped, cited support reasoning.
      // Advice only: the response never authorizes a runbook, command or repair.
      // ======================================================================
      if (method === 'POST' && pathname === '/api/ai/ask') {
        if (!AI_ROLES.has(currentUser.roleName)) {
          sendError(res, 403, 'FORBIDDEN', 'Ask AIIT is available to signed-in office users.');
          return;
        }
        const parsed = conversationRequestBodySchema.safeParse(await readBody(req));
        if (!parsed.success) {
          sendError(res, 400, 'VALIDATION_ERROR', 'Provide a message (2-2000 characters) and at most 12 earlier turns.');
          return;
        }
        const input = parsed.data;
        // Pure reading questions ("What is memory usage now?", "ram koto use hocche?", "Check my device status") are
        // answered from signed telemetry with exact numbers. "Why / how do I reduce / slow / AIIT noticed" go to the model.
        const metricFocus = readingFocus(input.message);
        if (metricFocus) {
          // Read-only status question: answered from the requester's own enrolled devices (same business unit),
          // never sent to the model, never abstained, never escalated.
          const state = store.getState();
          const policy = terminalService.getPolicy(state);
          const monPolicy = proactiveMonitoringPolicy();
          const views: DeviceStatusView[] = (state.managedDevices || [])
            .filter(device => device.assignedUserId === currentUser.id && device.sbuId === currentUser.sbuId && device.status !== 'REVOKED')
            .map(device => {
              const view = terminalService.sanitizeDeviceForViewer(device, policy);
              const posture = computeDeviceHealthPosture(device, view.status, policy, monPolicy);
              const multiRaw = device.capabilities.endpointHealth;
              const multi = multiRaw && multiRaw.assignedEmployeeId === (device.assignedUserId ?? null) ? multiRaw : undefined;
              const open = (multi?.incidents || []).map(inc => formatIncidentForViewer(inc, currentUser)).filter(inc => inc.status === 'OPEN');
              const status = posture.healthPosture === 'OFFLINE' ? 'OFFLINE' : open.length || posture.healthPosture === 'UNHEALTHY' ? 'ACTIONABLE'
                : posture.healthPosture === 'WATCHING' ? 'WATCHING' : posture.healthPosture === 'HEALTHY' ? 'HEALTHY' : 'UNKNOWN';
              return { displayName: device.displayName, status, healthPosture: posture.healthPosture, connectivity: posture.connectivity,
                lastObservedAt: multi?.lastReceivedAtMs ? new Date(multi.lastReceivedAtMs).toISOString() : null,
                ...(posture.telemetryFresh && multi ? { metrics: deviceStatusMetrics(multi, monPolicy.telemetryIntervalMs * monPolicy.staleSampleMultiplier, Date.now(), currentUser.sbuId) } : {}),
                openIncidents: open.slice(0, 8).map(inc => ({ title: String(inc.title), summary: String(inc.summary), severity: String(inc.severity), signal: String(inc.signal) })) };
            });
          const reply = composeDeviceStatusAnswer(input.message, views, metricFocus);
          const runtime = { provider: 'device-telemetry', model: 'signed-endpoint-health', modelVersion: null, promptVersion: null, fallback: false,
            fallbackReason: null, rejectedFields: [], attempts: 0, usage: null, estimatedCostMicroUsd: 0, latencyMs: 0, cached: false,
            grounded: views.length > 0, citedArticleVersions: [], language: reply.language };
          recordAudit({ actor: currentUser, action: 'AI_ASSIST_CONVERSATION', resource: 'AIConversation', resourceId: null, ipAddress: clientIp,
            details: { ai: runtime, disposition: 'READ_ONLY_CHECKS', intent: 'DEVICE_STATUS', focus: metricFocus, devices: views.length, escalate: false, abstained: false,
              turns: input.history.length + 1, ticketId: input.ticketId ?? null } });
          sendJson(res, 200, {
            answer: reply.answer, disposition: 'READ_ONLY_CHECKS', severity: 'LOW', confirmedFacts: reply.confirmedFacts, hypotheses: [],
            followUpQuestion: null, recommendedChecks: [], escalate: false, escalationTarget: null, abstained: false, repairAuthorized: false,
            citations: [], intent: 'DEVICE_STATUS', metricFocus, deviceStatus: views.map(({ displayName, status, lastObservedAt }) => ({ displayName, status, lastObservedAt })),
            // Fixed, read-only, server-generated check (never model text); only when the user has an enrolled device.
            verifyCommand: views.length ? verifyCommandForMetric(metricFocus, primaryDevicePlatform(currentUser), input.message) : null,
            aiRuntime: runtime,
          });
          return;
        }
        // Tier 1 diagnostics: network, DNS, mail ports, printer and audio, answered from measurements, not the model.
        const tier1 = tier1AnswerFor(req, input, currentUser);
        if (tier1) {
          const report = tier1.diagnosticReport;
          const runtime = { provider: 'tier1-diagnostics', model: report.probe, modelVersion: null, promptVersion: null, fallback: false,
            fallbackReason: null, rejectedFields: [], attempts: 0, usage: null, estimatedCostMicroUsd: 0, latencyMs: 0, cached: false,
            grounded: true, citedArticleVersions: [], language: tier1Language(input.message) };
          const disposition = tier1.escalate ? 'ESCALATE_IT' : 'READ_ONLY_CHECKS';
          recordAudit({ actor: currentUser, action: 'AI_ASSIST_CONVERSATION', resource: 'AIConversation', resourceId: null, ipAddress: clientIp,
            details: { ai: runtime, disposition, intent: 'TIER1_DIAGNOSTIC', probe: report.probe, verdict: report.verdict,
              suggestedRepair: report.suggestedRepair?.id ?? null, escalate: tier1.escalate, abstained: false,
              turns: input.history.length + 1, ticketId: input.ticketId ?? null } });
          sendJson(res, 200, {
            answer: tier1.answer, disposition, severity: tier1.severity, confirmedFacts: tier1.confirmedFacts, hypotheses: [],
            followUpQuestion: null, recommendedChecks: [], escalate: tier1.escalate, escalationTarget: tier1.escalate ? 'IT' : null,
            abstained: false, repairAuthorized: false, citations: [], intent: 'TIER1_DIAGNOSTIC', diagnosticReport: report, aiRuntime: runtime,
            verifyCommand: verifyCommandForTier1(report.probe, primaryDevicePlatform(currentUser),
              tier1Target(report), tier1Ports(report)),
          });
          return;
        }
        // Ask AIIT also sees the shipped proactive-alert guides (store copy wins); ticket triage is unchanged.
        const knowledge = approvedKnowledge(withProactiveGuides(store.approvedKnowledgeItems ? await store.approvedKnowledgeItems() : store.getState().knowledgeArticles)) as ScopedKnowledgeArticle[];
        const digest = inputDigest([input.message, input.history, input.categoryHint ?? null, input.ticketId ?? null]);
        const verified = verifyConversationPreflight(aiPreflights.get(req), currentUser, digest, knowledge, terminalService.getPolicy(store.getState()).emergencyStopActive ? [] : store.getState().managedDevices);
        let outcome: ConversationOutcome;
        if (verified && verified !== 'SCOPE_CHANGED') outcome = verified;
        else {
          const { request } = await prepareConversation(input, currentUser, knowledge);
          // Never call an external provider here: this runs inside the request transaction.
          outcome = await aiOrchestrator.converse(request);
          if (aiRuntime.external) {
            outcome.runtime = { ...outcome.runtime, fallback: true, fallbackReason: verified === 'SCOPE_CHANGED' ? 'SCOPE_CHANGED' : 'PREFLIGHT_UNAVAILABLE' };
          }
        }
        if (outcome.runtime.fallbackReason !== 'POLICY_SHORT_CIRCUIT') {
          const dnsReport = dnsExplanationReport(input.message, input.history);
          const explanation = explainDnsResult(input.message, dnsReport, outcome.runtime.language === 'bn' ? 'bn' : 'en');
          if (explanation) outcome = { ...outcome, ...explanation };
        }
        recordAudit({
          actor: currentUser,
          action: 'AI_ASSIST_CONVERSATION',
          resource: 'AIConversation',
          resourceId: null,
          ipAddress: clientIp,
          details: {
            ai: aiRuntimeAudit(outcome.runtime), disposition: outcome.disposition, severity: outcome.severity,
            escalate: outcome.escalate, escalationTarget: outcome.escalationTarget, abstained: outcome.abstained,
            turns: input.history.length + 1, ticketId: input.ticketId ?? null,
          },
        });
        sendJson(res, 200, {
          answer: outcome.answer,
          disposition: outcome.disposition,
          severity: outcome.severity,
          confirmedFacts: outcome.confirmedFacts,
          hypotheses: outcome.hypotheses,
          followUpQuestion: outcome.followUpQuestion,
          recommendedChecks: outcome.recommendedChecks,
          escalate: outcome.escalate,
          escalationTarget: outcome.escalationTarget,
          abstained: outcome.abstained,
          repairAuthorized: false,
          citations: outcome.citations,
          ...(outcome.deviceSnapshot ? { deviceSnapshot: outcome.deviceSnapshot } : {}),
          aiRuntime: aiRuntimeAudit(outcome.runtime),
        });
        return;
      }

      // ======================================================================
      // 4. TICKET CREATION, LISTING, FILTERING, STATE TRANSITIONS & ESCALATION
      // ======================================================================
      if (method === 'GET' && pathname === '/api/tickets') {
        const state = store.getState();
        const statusFilter = parsedUrl.searchParams.get('status') as TicketStatus | null;
        const sbuFilter = parsedUrl.searchParams.get('sbuId');
        const assignedToMe = parsedUrl.searchParams.get('assignedToMe') === 'true';
        if (assignedToMe && currentUser.roleName !== 'IT_ADMIN') {
          sendError(res, 403, 'FORBIDDEN', 'Only IT Administrators may filter their assignment queue.');
          return;
        }
        const severityFilter = parsedUrl.searchParams.get('severity') as TicketSeverity | null;
        const categoryFilter = parsedUrl.searchParams.get('category');
        const search = (parsedUrl.searchParams.get('search') || '').trim().toLowerCase();
        const page = Math.max(1, Number(parsedUrl.searchParams.get('page') || 1));
        const pageSize = Math.min(100, Math.max(1, Number(parsedUrl.searchParams.get('pageSize') || 25)));

        if (!Number.isSafeInteger(Number(parsedUrl.searchParams.get('page') || 1)) || !Number.isSafeInteger(Number(parsedUrl.searchParams.get('pageSize') || 25))) {
          sendError(res, 400, 'VALIDATION_ERROR', 'Pagination must use finite integers.'); return;
        }

        if (store.ticketPage) {
          const { items, total } = await store.ticketPage(currentUser, {
            status: statusFilter, severity: severityFilter, sbuId: sbuFilter,
            category: categoryFilter, assigneeId: assignedToMe ? currentUser.id : undefined, search, page, pageSize,
          });
          sendJson(res, 200, { items, pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) || 1 } });
          return;
        }
        const accessible = state.tickets.filter((t) => canAccessTicket(currentUser, t));
        const filtered = accessible.filter((t) => {
          if (statusFilter && t.status !== statusFilter) return false;
          if (sbuFilter && t.sbuId !== sbuFilter) return false;
          if (assignedToMe && t.assigneeId !== currentUser.id) return false;
          if (severityFilter && t.severity !== severityFilter) return false;
          if (categoryFilter && !state.serviceCategories.some(c => c.id === t.serviceCategoryId &&
            (c.id === categoryFilter || c.slug === categoryFilter))) return false;
          if (search) {
            const hay = `${t.ticketNumber} ${t.title} ${t.description}`.toLowerCase();
            if (!hay.includes(search)) return false;
          }
          return true;
        });

        const total = filtered.length;
        const start = (page - 1) * pageSize;
        const items = filtered.slice(start, start + pageSize).map((t) => {
          const requester = state.users.find((u) => u.id === t.requesterId);
          const sbu = state.sbus.find((s) => s.id === t.sbuId);
          const category = state.serviceCategories.find((c) => c.id === t.serviceCategoryId);
          return {
            ...t,
            requesterName: requester?.displayName || 'Unknown',
            requesterEmail: requester?.email || '',
            sbuCode: sbu?.code || '',
            categoryName: category?.name || '',
          };
        });

        sendJson(res, 200, {
          items,
          pagination: {
            page,
            pageSize,
            total,
            totalPages: Math.ceil(total / pageSize) || 1,
          },
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/tickets') {
        const rawBody = await readBody(req);
        const validInput = validateCreateTicketInput(rawBody);
        const state = store.getState();

        const category = state.serviceCategories.find(
          (c) => c.id === validInput.serviceCategoryId || c.slug === validInput.serviceCategoryId
        );
        if (!category) {
          sendError(res, 400, 'INVALID_CATEGORY', 'Selected IT Service Category does not exist.');
          return;
        }

        const manualOfficeSupport=humanReviewCategories.has(category.id);
        if(manualOfficeSupport&&currentUser.roleName==='CUSTOMER'){
          sendError(res,403,'OFFICE_SUPPORT_FORBIDDEN','This service is available to internal office users.');return;
        }
        if(category.id==='cat-socc-security-report'&&validInput.severity!=='CRITICAL')validInput.severity='HIGH';
        const lifecycleRequest = category.id===lifecycleCategory && lifecycle && process.env.AUTH_MODE==='oidc'
          ? lifecycleScope(currentUser,validInput.customFormPayload) : null;
        if (category.id===lifecycleCategory) {
          if (!lifecycleRequest) {
            sendError(res,403,'LIFECYCLE_SCOPE_DENIED','This account or operation is outside the approved laboratory scope.');
            return;
          }
          const scope=lifecycleRequest;
          const tx=automation!.transaction();
          const target=await tx.user.findUnique({where:{id:scope.targetId},select:{isActive:true,role:true,sbuId:true}});
          const profile=profiles[scope.targetId as keyof typeof profiles];
          if (!target || target.role.name!=='EMPLOYEE'||profile && profile.sbu!==target.sbuId ||
            (scope.action==='onboard' ? target.isActive : !target.isActive)) {
            sendError(res,409,'LIFECYCLE_TARGET_STATE','The employee is outside the current lifecycle state.');
            return;
          }
          const prior=await tx.ticketEvent.findMany({where:{eventType:'SOCC_LIFECYCLE_REQUESTED',
            metadata:{path:['targetId'],equals:scope.targetId}},select:{ticketId:true,metadata:true}});
          if (prior.length) {
            const completed=await tx.ticketEvent.findMany({where:{ticketId:{in:prior.map(item=>item.ticketId)},
              eventType:'SOCC_LIFECYCLE_FINISHED'},select:{ticketId:true,metadata:true}});
            const conflict=prior.some(item=>{
              const details=item.metadata as Record<string,unknown>;
              if (details.action===scope.action && scope.action!=='password-reset')return true;
              const end=completed.find(row=>row.ticketId===item.ticketId)?.metadata as Record<string,unknown>|undefined;
              return end?.verified!==true || details.action==='password-reset';
            });
            if(conflict) {
              sendError(res,409,'LIFECYCLE_CONFLICT','A matching request is complete or still requires IT follow-up.');
              return;
            }
          }
        }

        const suppliedIncident = req.headers['x-aiit-socc-incident'];
        const service=/^cat-socc-(directory|mail|files)$/.exec(category.id)?.[1];
        const nativeEmployee=currentUser.roleName==='EMPLOYEE'&&livingEmployee(currentUser.id,currentUser.email);
        const officeOperation=officeDiagnosticOperation(category.id);
        const diagnosticIntake=process.env.AIIT_SOCC_DIAGNOSTICS==='1' && process.env.AUTH_MODE==='oidc' &&
          suppliedIncident===undefined && nativeEmployee;
        const endpointIntake=category.id==='cat-socc-endpoint-health';
        const mailRepairEnabled=process.env.AIIT_SOCC_SCOPED_MAIL_REPAIR==='1';
        const deferredDiagnostics=!!(postgres && automation && diagnosticIntake && (officeOperation || endpointIntake) &&
          process.env.AIIT_SOCC_ASYNC_DIAGNOSTICS==='1' && !(mailRepairEnabled && service==='mail'));
        const diagnosis=!deferredDiagnostics && diagnosticIntake && officeOperation
          ? await diagnoseOffice(officeOperation, diagnosticIntake)
          : !deferredDiagnostics && diagnosticIntake && endpointIntake ? await diagnoseWorkstation(diagnosticIntake) : null;
        const incomingMailEvidence=mailRepairEnabled && nativeEmployee===incomingMailRepair.employee &&
          diagnosis?.operation==='mail-probe' && diagnosis.state==='measured' &&
          supportsIncomingMailRepair(diagnosis.evidence,diagnosis.measuredAt) ? diagnosis : null;
        const evidenceMatch=incomingMailEvidence && soccRecovery
          ? await soccRecovery.match('mail',incomingMailRepair.employee,incomingMailRepair.kind).catch(()=>null)
          : null;
        const liveMatch=!deferredDiagnostics && !diagnosis && !(mailRepairEnabled && service==='mail') && suppliedIncident===undefined && service && nativeEmployee && soccRecovery ?
          await soccRecovery.match(service,nativeEmployee).catch(()=>null) : null;
        const mode=reasoningMode();
        const advice=!deferredDiagnostics&&!diagnosis&&mode==='local-fixture'&&nativeEmployee&&!lifecycleRequest&&!manualOfficeSupport&&process.env.AUTH_MODE==='oidc'
          ? await fixtureAdvice({employeeId:nativeEmployee,title:validInput.title,description:validInput.description,category:category.id})
          : undefined;
        const recommendation=advice&&'runbook' in advice&&advice.state==='validated'&&advice.recommendation==='REVIEW'?advice:null;
        const proposed=recommendation?.runbook&&recommendation.evidence;
        const detectedKind=proposed ? advice?.operation==='directory-probe'&&proposed.locked===true?'live-account':
          advice?.operation==='network-probe'?(proposed.dns===false?'live-dns':proposed.http===false?'live-http':
            (proposed.httpMs??0)>=120?'latency':null):null : null;
        const fixtureMatch=advice&&detectedKind&&nativeEmployee
          ? await soccRecovery?.match(advice.operation==='network-probe'?'network':'directory',nativeEmployee,detectedKind).catch(()=>null)
          : null;
        const matched=evidenceMatch ?? (advice?fixtureMatch:liveMatch);
        const externalIncident = suppliedIncident ?? matched?.incidentId;
        if (matched) validInput.title=('[SOCC:'+matched.incidentId+'] '+validInput.title).slice(0,200);
        let waitForSocc = !!lifecycleRequest;
        let soccScope: { target: string; groupId: string } | undefined;
        let soccRepair: SoccRepairKind = 'dns';
        if (externalIncident !== undefined) {
          const requested = matched?.kind ?? req.headers['x-aiit-socc-repair-kind'];
          if (requested !== undefined && !isSoccRepairKind(requested)) {
            sendError(res, 400, 'SOCC_REPAIR_UNSUPPORTED', 'The requested synthetic operation is unavailable.');
            return;
          }
          soccRepair = requested ?? 'dns';
          if (mailRepairEnabled && soccRepair===incomingMailRepair.kind && !evidenceMatch) {
            sendError(res,403,'SOCC_REPAIR_EVIDENCE_REQUIRED','Incoming mail repair requires fresh, scoped evidence.');
            return;
          }
          if (!soccRecovery || (!matched && !soccRecovery.authorized(req.headers['x-aiit-socc-token'])) ||
              typeof externalIncident !== 'string' || !soccIncident.test(externalIncident) ||
              currentUser.roleName !== 'EMPLOYEE' || category.id !== soccCategory(soccRepair) ||
              !category.aiEligible || category.requiresApprovalRole ||
              !validInput.title.startsWith(`[SOCC:${externalIncident}] `)) {
            sendError(res, 403, 'SOCC_ADMISSION_DENIED', 'The synthetic repair request could not be authorized.');
            return;
          }
          const existing = await automation!.transaction().ticketEvent.findFirst({
            where: { eventType: soccRunbooks[soccRepair].event + '_ADMITTED', metadata: { path: ['incidentId'], equals: externalIncident } },
            select: { ticketId: true },
          });
          if (existing) {
            const ticket=state.tickets.find(item=>item.id===existing.ticketId && item.requesterId===currentUser.id);
            if (matched && ticket) {
              const complaint=redactSensitiveData(validInput.description);
              if (ticket.description!==complaint && !state.ticketComments.some(note=>note.ticketId===ticket.id &&
                  note.authorId===currentUser.id && note.body===complaint)) {
                state.ticketComments.push({id:crypto.randomUUID(),ticketId:ticket.id,authorId:currentUser.id,
                  authorName:currentUser.displayName,authorRole:currentUser.roleName,body:complaint,
                  isInternal:false,attachments:[],createdAt:new Date().toISOString()});
              }
              sendJson(res,200,{ticket});
            } else sendError(res,409,'SOCC_ALREADY_ADMITTED','This synthetic fault already has a support request.');
            return;
          }
          const admission = await soccRecovery.inspect(externalIncident, soccRepair);
          if (admission?.stage !== 'ready' || admission.requesterEmail !== currentUser.email) {
            sendError(res, 409, 'SOCC_ADMISSION_MISMATCH', 'The synthetic fault is unavailable or does not match the requester.');
            return;
          }
          soccScope = admission;
          waitForSocc = true;
        }

        const actionRunbook = category.slug === unlockRunbook.category ? unlockRunbook : category.slug === mailboxRunbook.category ? mailboxRunbook : null;
        if (actionRunbook && (Object.keys(rawBody).some(key => !['title', 'description', 'severity', 'serviceCategoryId', 'customFormPayload'].includes(key)) ||
            Object.keys(validInput.customFormPayload ?? {}).length)) {
          sendError(res, 400, 'UNLOCK_PARAMETERS_IMMUTABLE', 'Fictional privileged requests accept no target or action parameters.');
          return;
        }

        const now = new Date();
        const existingHigh = state.tickets.reduce((high, ticket) => {
          const suffix = /-([0-9]+)$/.exec(ticket.ticketNumber);
          return suffix ? Math.max(high, Number(suffix[1])) : high;
        }, 1000);
        const sequence = Math.max(state.ticketNumberHighWatermark ?? 1000, existingHigh) + 1;
        if (sequence > MAX_TICKET_SEQUENCE) {
          sendError(res, 409, 'TICKET_NUMBER_EXHAUSTED', 'A ticket number could not be allocated.');
          return;
        }
        // AI triage: an external provider's advisory was computed before this transaction
        // (see aiPreflight); here it is re-verified against the current scope and versions.
        const knowledgeForAI = approvedKnowledge(state.knowledgeArticles ?? []) as ScopedKnowledgeArticle[];
        const soccPath = waitForSocc || !!service || !!diagnosis || deferredDiagnostics || !!lifecycleRequest || !!advice || category.id.startsWith('cat-socc-');
        const triageSelection = soccPath ? { source: 'local' as const, reason: aiRuntime.external ? 'POLICY_SHORT_CIRCUIT' as const : null }
          : selectTriage(aiPreflights.get(req), currentUser, category.id, inputDigest([validInput.title, validInput.description, category.id]), knowledgeForAI, aiRuntime.external);
        const localRetrieval = triageSelection.source === 'local' && !soccPath
          ? await retrieveKnowledge(currentUser, validInput.title + '\n' + validInput.description, knowledgeForAI) : null;
        const triageCitations = triageSelection.source === 'preflight' ? triageSelection.outcome.citations
          : (localRetrieval?.evidence ?? []).slice(0, 2).map(({ articleId, version, title, excerpt }) => ({ articleId, version, title, excerpt }));
        const triageRuntime = triageSelection.source === 'preflight' ? triageSelection.outcome.runtime
          : localTriageRuntime(aiOrchestrator.providerName, aiOrchestrator.modelName, validInput.title, validInput.description, triageCitations, triageSelection.reason);
        const triageOrchestrator = triageSelection.source === 'preflight' ? precomputedOrchestrator(triageSelection.outcome.decision) : aiOrchestrator;
        const reportSystemHealth=endpointIntake&&!!nativeEmployee&&!diagnosis&&!deferredDiagnostics;
        const systemMeasurement=reportSystemHealth?await readSystemHealth():null;
        if(systemMeasurement?.applicationProcessRunning===false&&validInput.severity!=='CRITICAL')validInput.severity='HIGH';
        const workflow = planTicketCreation(
          validInput, service && !waitForSocc ? {...category, aiEligible:false} : category, currentUser, state.users.filter(u => u.roleName === 'IT_ADMIN' && u.isActive)
            .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))[0],
          automation ? [] : state.knowledgeArticles, triageOrchestrator, ticketNumberFor(category.slug, sequence, now), now,
          !waitForSocc && currentUser.roleName === 'EMPLOYEE' && !!automation,
          !!actionRunbook && currentUser.roleName === 'EMPLOYEE' && !automation?.repository.recoveryOnly &&
            !!await automation?.repository.unlock?.canAdmit(currentUser.id, currentUser.sbuId, actionRunbook.id),
          waitForSocc ? currentUser.preferredLanguage ?? 'en'
            : req.headers['accept-language'] === 'bn' ? 'bn' : 'en',
          waitForSocc,
          !!diagnosis || deferredDiagnostics,
          triageRuntime,
        );
        const { ticket, events, approvals, aiLog, aiDecision, auditDetails, notification } = workflow;
        if (deferredDiagnostics) {
          ticket.aiSuggestedFix = req.headers['accept-language'] === 'bn'
            ? 'অনুরোধটি পেয়েছি। এআইআইটি পরীক্ষা শুরু করবে।'
            : 'Request received. AIIT will run the checks and share the result with IT Support.';
          aiDecision.suggestedResponse = ticket.aiSuggestedFix;
          const jobId=crypto.randomUUID();
          await automation!.transaction().officeDiagnosticJob.create({data:{id:jobId,ticketId:ticket.id}});
          events.push({id:crypto.randomUUID(),ticketId:ticket.id,actorId:null,actorName:'Office Diagnostic Worker',
            eventType:'SOCC_OFFICE_DIAGNOSTIC_JOB',fromStatus:ticket.status,toStatus:ticket.status,createdAt:now.toISOString(),
            metadata:{state:'PENDING',jobId}});
        }
        if (diagnosis) {
          const bangla = req.headers['accept-language'] === 'bn';
          ticket.aiSuggestedFix = evidenceMatch && ticket.status==='AI_HANDLING'
            ? bangla ? 'ইমেইল সংযোগের পরিবর্তনের জন্য আইটি সাপোর্টের অনুমোদন দরকার।' : 'This email connection change needs IT Support approval.'
            : diagnosis.state === 'measured'
            ? bangla ? 'এআইআইটি কিছু তথ্য পরীক্ষা করে আইটি সাপোর্টে পাঠিয়েছে।' : 'AIIT ran checks and sent the results to IT Support.'
            : bangla ? 'এআইআইটি পরীক্ষা শেষ করতে পারেনি। আইটি সাপোর্ট আপনার অনুরোধটি দেখবে।'
              : 'AIIT could not complete the checks. IT Support will review your request.';
          aiDecision.suggestedResponse = ticket.aiSuggestedFix;
          events.push({id:crypto.randomUUID(),ticketId:ticket.id,actorId:null,actorName:'Synthetic Automation',
            eventType:'SOCC_OFFICE_DIAGNOSTICS',fromStatus:ticket.status,toStatus:ticket.status,
            metadata:diagnosis,createdAt:new Date().toISOString()});
        }
        if(reportSystemHealth) {
          events.push({id:crypto.randomUUID(),ticketId:ticket.id,actorId:null,actorName:'Synthetic Automation',
            eventType:'SOCC_SYSTEM_HEALTH',fromStatus:ticket.status,toStatus:ticket.status,
            metadata:systemMeasurement?{status:'measured',measurement:systemMeasurement}:{status:'unavailable'},createdAt:new Date().toISOString()});
        }
        if(category.id==='cat-socc-remote-access'&&nativeEmployee==='employee-003') {
          const vpn=await readVpnHealth();
          events.push({id:crypto.randomUUID(),ticketId:ticket.id,actorId:null,actorName:'Synthetic Automation',
            eventType:'SOCC_VPN_HEALTH',fromStatus:ticket.status,toStatus:ticket.status,
            metadata:vpn?{status:'measured',measurement:vpn}:{status:'unavailable'},createdAt:new Date().toISOString()});
        }
        if(advice) {
          events.push({id:crypto.randomUUID(),ticketId:ticket.id,actorId:null,actorName:'Synthetic Automation',
            eventType:'SOCC_REASONING_ADVISORY',fromStatus:ticket.status,toStatus:ticket.status,
            metadata:{...advice,admittedIncident:fixtureMatch?.incidentId??null,repairKind:fixtureMatch?.kind??null},createdAt:new Date().toISOString()});
        }
        if (lifecycleRequest && ticket.status==='AI_HANDLING') {
          events.push({id:crypto.randomUUID(),ticketId:ticket.id,actorId:currentUser.id,actorName:currentUser.displayName,
            eventType:'SOCC_LIFECYCLE_REQUESTED',fromStatus:'AI_HANDLING',toStatus:'AI_HANDLING',
            metadata:{...lifecycleRequest,attemptId:crypto.randomUUID()},createdAt:now.toISOString()});
        } else if (waitForSocc && ticket.status === 'AI_HANDLING') {
          events.push({
            id: crypto.randomUUID(), ticketId: ticket.id, actorId: null, actorName: 'Synthetic Automation',
            eventType: soccRunbooks[soccRepair].event + '_ADMITTED', fromStatus: 'AI_HANDLING', toStatus: 'AI_HANDLING',
            metadata: { incidentId: externalIncident, ...(fixtureMatch ? { recommendationVersion:recommendation?.runbook?.version, recommendationId:recommendation?.runbook?.id } : {}), target: soccScope?.target ?? soccRunbooks[soccRepair].target, groupId: soccScope?.groupId, action: soccRunbooks[soccRepair].action, ticketVersion: 0, ...(evidenceMatch && incomingMailEvidence ? { evidenceBinding: sha256Params({
              employee:incomingMailRepair.employee, device:incomingMailRepair.device, action:incomingMailRepair.action,
              version:incomingMailRepair.version, measuredAt:incomingMailEvidence.measuredAt,
              imap:false, smtp:true, smtpAuth:true,
            }), device:incomingMailRepair.device, runbookVersion:incomingMailRepair.version } : {}) },
            createdAt: now.toISOString(),
          });
        }
        if (workflow.automationAdmission) automation!.admit(workflow.automationAdmission);
        state.ticketNumberHighWatermark = sequence;
        state.tickets.unshift(ticket);
        state.ticketEvents.push(...events);
        state.approvals.unshift(...approvals);
        state.aiActionLogs.unshift(aiLog);

        // Autonomous Terminal Diagnostic Hook: if requester has an ONLINE managed device and low-risk AI policy applies,
        // automatically enqueue a real low-risk diagnostic job on that registered device.
        // Note: if ticket was provisionally set to RESOLVED_PENDING_CONFIRMATION by text FAQ, keep it in AI_HANDLING/IN_PROGRESS
        // if a real diagnostic was queued? Wait: existing FAQ tickets expect RESOLVED_PENDING_CONFIRMATION when NO device is enrolled,
        // whereas if a device IS enrolled and a diagnostic runs, exit code 0 alone never closes the ticket without requester confirmation.
        if (
          !automation &&
          !waitForSocc &&
          !diagnosis &&
          !deferredDiagnostics &&
          aiDecision.policyDecision === 'ALLOWED_LOW_RISK' &&
          ['LOW', 'MEDIUM'].includes(ticket.severity)
        ) {
          try {
            const termPlan = terminalService.selectApprovedRunbooksForTicket(state, ticket.id, aiOrchestrator);
            if (termPlan.matchedDevice && termPlan.recommendedDiagnostic && termPlan.canAutoExecuteDiagnostic) {
              // Hold ticket in AI_HANDLING while genuine device diagnostic runs so exit code 0 alone or FAQ text never prematurely claims resolution
              if (ticket.status === 'RESOLVED_PENDING_CONFIRMATION') {
                ticket.status = 'AI_HANDLING';
                ticket.resolvedAt = null;
              }
              const autoExec = terminalService.createExecutionJob(
                state,
                { id: currentUser.id, roleName: 'SYSTEM_SERVICE', sbuId: currentUser.sbuId, displayName: 'AIIT Autonomous Execution Engine' },
                {
                  idempotencyKey: `intake-auto-diag-${ticket.id}`,
                  deviceId: termPlan.matchedDevice.id,
                  commandId: termPlan.recommendedDiagnostic.commandId,
                  parameters: termPlan.recommendedDiagnostic.parameters,
                  executionMode: 'MODE_A_AI_AUTOMATIC',
                  ticketId: ticket.id,
                  justification: `Autonomous intake diagnostic on ${termPlan.matchedDevice.hostname}: ${termPlan.recommendedDiagnostic.rationale}`,
                }
              );
              state.ticketEvents.push({
                id: crypto.randomUUID(),
                ticketId: ticket.id,
                actorId: null,
                actorName: 'AIIT Autonomous Execution Engine',
                eventType: 'AI_TERMINAL_DIAGNOSTIC_QUEUED',
                fromStatus: ticket.status,
                toStatus: ticket.status,
                metadata: {
                  jobId: autoExec.job.id,
                  deviceId: termPlan.matchedDevice.id,
                  hostname: termPlan.matchedDevice.hostname,
                  commandId: autoExec.job.commandId,
                },
                createdAt: now.toISOString(),
              });
            }
          } catch {
            // Non-blocking: ticket creation succeeds even if optional device diagnostic is skipped
          }
        }

        recordAudit({
          actor: currentUser,
          action: 'TICKET_CREATED',
          resource: 'Ticket',
          resourceId: ticket.id,
          ipAddress: clientIp,
          details: auditDetails,
        });
        await queueProcessor.enqueueNotification(notification);

        sendJson(res, 201, {
          ticket,
          aiDecision,
          diagnosticMode:diagnosis || deferredDiagnostics ? 'office-diagnostics' : mode,
          // Optional additive metadata; existing clients ignore it.
          aiRuntime: aiRuntimeAudit(triageRuntime),
          aiCitations: triageCitations,
          aiFollowUpQuestion: triageSelection.source === 'preflight' ? triageSelection.outcome.followUpQuestion : null,
        });
        return;
      }

      const reconciliationPath = /^\/api\/automation-runs\/([0-9a-f-]{36})\/reconciliation$/.exec(pathname);
      if (reconciliationPath && (method === 'GET' || method === 'POST')) {
        const unlock = automation?.repository.unlock;
        if (!unlock || currentUser.roleName !== 'IT_ADMIN') {
          sendError(res, 403, 'RECONCILIATION_FORBIDDEN', 'This reconciliation requires a scoped IT administrator.');
          return;
        }
        const tx = automation!.transaction();
        const runId = reconciliationPath[1];
        if (method === 'GET') {
          const details = await unlock.operatorDetails(tx, runId, currentUser);
          if (details) sendJson(res, 200, details);
          else sendError(res, 404, 'RECONCILIATION_NOT_FOUND', 'Reconciliation case was not found.');
          return;
        }
        const body = await readBody(req);
        const reason = typeof body.reason === 'string' ? redactSensitiveData(body.reason.trim()) : '';
        if (typeof body.decision !== 'string' || !['ACKNOWLEDGE_VERIFIED', 'CLOSE_UNRESOLVED', 'REFER_INVESTIGATION'].includes(body.decision) ||
            reason.length < 15 || reason.length > 1000 || Object.keys(body).some(key => !['decision', 'reason', 'expectedVersion'].includes(key))) {
          sendError(res, 400, 'RECONCILIATION_INVALID', 'Select a permitted disposition and provide a reason of 15 to 1000 characters.');
          return;
        }
        const token = cookieValue(req.headers.cookie, 'itsupport_session');
        const result = await unlock.dispose(tx, runId, currentUser, token ? sessionDigest(token) : '', body.decision, reason, body.expectedVersion);
        if (result.status === 201) sendJson(res, 201, result.disposition);
        else if (result.status === 401) sendError(res, 401, 'RECONCILIATION_REAUTH_REQUIRED', 'Sign in again before recording this disposition.');
        else sendError(res, result.status, 'RECONCILIATION_DISPOSITION_DENIED', 'This disposition is unavailable or outside your review authority.');
        return;
      }

      const runPath = /^\/api\/automation-runs\/([0-9a-f-]{36})(\/cancel)?$/.exec(pathname);
      if (runPath && ((method === 'GET' && !runPath[2]) || (method === 'POST' && runPath[2]))) {
        const tx = automation?.transaction();
        const run = await tx?.automationRun.findFirst({
          where: { id: runPath[1], OR: [{ fixtureId: automation!.repository.fixture.id }, { runbookId: { in: privilegedRunbookIds } }] },
          select: { ...runSummary, ticket: { select: { requesterId: true, sbuId: true } } },
        });
        if (!run || !canAccessTicket(currentUser, run.ticket) ||
            (privilegedDefinition(run.runbookId) && !canViewUnlock(currentUser, run.ticket.requesterId, run.ticket.sbuId))) {
          sendError(res, 404, 'AUTOMATION_NOT_FOUND', 'Automation run was not found.');
          return;
        }
        const { ticket: parent, ...summary } = run;
        if (method === 'GET') {
          sendJson(res, 200, summary);
          return;
        }
        if (parent.requesterId !== currentUser.id && !['IT_ADMIN', 'CTO'].includes(currentUser.roleName)) {
          sendError(res, 403, 'FORBIDDEN', 'Cancellation is not permitted.');
          return;
        }
        if (!await automation!.repository.cancel(tx!, run.id)) {
          sendError(res, 409, 'AUTOMATION_NOT_CANCELLABLE', 'Only pending diagnostics can be cancelled.');
          return;
        }
        sendJson(res, 200, await tx!.automationRun.findUnique({ where: { id: run.id }, select: runSummary }));
        return;
      }

      // Match /api/tickets/:id and sub-resources
      const enrollmentPath=/^\/api\/tickets\/(ticket-[a-f0-9-]{36})\/secure-enrollment$/.exec(pathname);
      if(enrollmentPath&&method==='POST') {
        if(!lifecycle||process.env.AUTH_MODE!=='oidc'||!enterpriseAuth?.publicUrl.startsWith('https://')) {
          sendError(res,403,'ENROLLMENT_TRANSPORT_REQUIRED','Secure enrollment requires the authenticated HTTPS portal.');return;
        }
        res.setHeader('Cache-Control','no-store');
        const state=store.getState();
        const ticketId=enrollmentPath[1];
        const tx=automation!.transaction();
        const ticket=state.tickets.find(item=>item.id===ticketId&&item.serviceCategoryId===lifecycleCategory);
        const records=ticket&&await tx.ticketEvent.findMany({where:{ticketId,eventType:{in:[
          'SOCC_LIFECYCLE_FINISHED','SOCC_ENROLLMENT_ISSUED','SOCC_ENROLLMENT_CONSUMED','SOCC_ENROLLMENT_REVOKED',
        ]}},orderBy:{createdAt:'desc'}});
        const finished=records?.find(event=>event.eventType==='SOCC_LIFECYCLE_FINISHED')?.metadata as
          {targetId?:string;operation?:string;verified?:boolean}|undefined;
        const recipient=finished?.targetId;
        const employee=recipient&&/^FIC-00[3-9]$|^FIC-010$/.test(recipient)?'employee-'+recipient.slice(4):null;
        if(!ticket||ticket.status!=='ASSIGNED_TO_IT'||!employee||!recipient||!finished?.verified||
            !['password-reset','onboard'].includes(finished.operation??'')||
            !await tx.user.findFirst({where:{id:recipient,isActive:true},select:{id:true}})) {
          sendError(res,404,'ENROLLMENT_UNAVAILABLE','This enrollment is unavailable.');return;
        }
        const timestamp=Date.now();
        for(const [id,entry] of enrollmentRequests)if(entry.until<=timestamp)enrollmentRequests.delete(id);
        const rate=enrollmentRequests.get(currentUser.id)??{count:0,until:timestamp+60000};
        if(rate.count>=10){sendError(res,429,'ENROLLMENT_RATE_LIMIT','Try again later.');return;}
        rate.count++;
        enrollmentRequests.set(currentUser.id,rate);
        const body=await readBody(req);
        const append=(eventType:string,metadata:Record<string,unknown>)=>{
          state.ticketEvents.push({id:crypto.randomUUID(),ticketId,actorId:currentUser.id,actorName:currentUser.displayName,
            eventType,fromStatus:'ASSIGNED_TO_IT',toStatus:ticket.status,metadata,createdAt:new Date().toISOString()});
        };
        const issued=records?.find(event=>event.eventType==='SOCC_ENROLLMENT_ISSUED');
        const consumed=records?.some(event=>event.eventType==='SOCC_ENROLLMENT_CONSUMED');
        const previous=issued?.metadata as ReturnType<typeof issueEnrollment>['record']|undefined;
        const revoked=!!previous&&records?.some(event=>event.eventType==='SOCC_ENROLLMENT_REVOKED'&&
          (event.metadata as {attempt?:string}|null)?.attempt===previous.attempt);
        if(body.operation==='issue'||body.operation==='revoke'){
          if(currentUser.roleName!=='IT_ADMIN'||!canAccessTicket(currentUser,ticket)||
              (body.operation==='issue'&&body.verifiedInPerson!==true)) {
            sendError(res,403,'ENROLLMENT_VERIFICATION_REQUIRED','An authorized IT administrator must verify the employee in person.');return;
          }
          if(consumed||body.operation==='issue'&&previous&&Date.now()<previous.expiresAt&&
              !revoked) {
            sendError(res,409,'ENROLLMENT_CONFLICT','An enrollment is already active or consumed.');return;
          }
          if(body.operation==='revoke') {
            append('SOCC_ENROLLMENT_REVOKED',{recipient,attempt:previous?.attempt??null});
            sendJson(res,200,{revoked:true});return;
          }
          const {capability,record}=issueEnrollment(recipient,crypto.randomUUID());
          append('SOCC_ENROLLMENT_ISSUED',{...record,identityVerification:'it-in-person'});
          sendJson(res,201,{capability,expiresAt:record.expiresAt});return;
        }
        if(body.operation!=='apply'||currentUser.roleName!=='EMPLOYEE'||currentUser.id!==recipient||
           consumed||!previous||revoked||
           !matchesEnrollment(previous,recipient,previous.attempt,body.capability)||
           typeof body.password!=='string'||!/^[-a-zA-Z0-9!@#$%^&*_=+.?]{12,100}$/.test(body.password)) {
          sendError(res,403,'ENROLLMENT_DENIED','The enrollment is invalid or expired.');return;
        }
        const [lock]=await tx.$queryRaw<Array<{ acquired:boolean }>>`
          SELECT pg_try_advisory_xact_lock(hashtextextended(${'socc-enrollment:'+recipient},0)) AS acquired
        `;
        if(!lock?.acquired){sendError(res,409,'ENROLLMENT_IN_PROGRESS','This enrollment is already being checked.');return;}
        const verified=await enrollmentApply(employee,previous.attempt,body.password);
        if(verified){
          ticket.status='RESOLVED_PENDING_CONFIRMATION';
          ticket.updatedAt=new Date().toISOString();
          ticket.resolvedAt=ticket.updatedAt;
        }
        append('SOCC_ENROLLMENT_CONSUMED',{recipient,attempt:previous.attempt,verified,followUp:verified?null:'it-reconciliation'});
        sendJson(res,verified?200:202,{verified,status:ticket.status});
        return;
      }

      const ticketMatch = pathname.match(/^\/api\/tickets\/([^/]+)(?:\/([^/]+))?$/);
      if (ticketMatch) {
        const ticketId = decodeURIComponent(ticketMatch[1]);
        const subAction = ticketMatch[2] || null;
        const state = store.getState();
        const ticket = state.tickets.find((t) => t.id === ticketId || t.ticketNumber === ticketId);

        if (!ticket) {
          sendError(res, 404, 'TICKET_NOT_FOUND', `Ticket ${ticketId} was not found.`);
          return;
        }

        if (subAction === 'automation-runs' && (method === 'GET' || method === 'POST')) {
          if (!canAccessTicket(currentUser, ticket)) {
            sendError(res, 404, 'TICKET_NOT_FOUND', 'Ticket was not found.');
            return;
          }
          if (!automation) {
            sendError(res, 503, 'AUTOMATION_DISABLED', 'Synthetic automation is unavailable.');
            return;
          }
          if (method === 'POST') {
            const key = req.headers['idempotency-key'];
            const input = await readBody(req);
            if (typeof key !== 'string' || !/^[!-~]{1,128}$/.test(key) || Object.keys(input).length !== 0) {
              sendError(res, 400, 'VALIDATION_ERROR', 'Use an idempotency key and an empty request body.');
              return;
            }
            if (currentUser.roleName !== 'EMPLOYEE' || ticket.requesterId !== currentUser.id) {
              sendError(res, 403, 'FORBIDDEN', 'Only the employee requester can request this diagnostic.');
              return;
            }
          }
          const run = await automation.transaction().automationRun.findFirst({
            where: { ticketId: ticket.id, OR: [{ fixtureId: automation.repository.fixture.id }, { runbookId: { in: privilegedRunbookIds } }] }, select: runSummary,
          });
          if (run && privilegedDefinition(run.runbookId) && !canViewUnlock(currentUser, ticket.requesterId, ticket.sbuId)) {
            sendError(res, 404, 'AUTOMATION_NOT_FOUND', 'Automation run was not found.');
            return;
          }
          if (method === 'GET') sendJson(res, 200, { items: run ? [run] : [] });
          else if (run) sendJson(res, 200, run);
          else sendError(res, 409, 'AUTOMATION_NOT_ADMITTED', 'This diagnostic is admitted during eligible ticket intake.');
          return;
        }

        // Enforce strict RBAC & SBU resource-level access check
        if (!canAccessTicket(currentUser, ticket)) {
          recordAudit({
            actor: currentUser,
            action: 'UNAUTHORIZED_TICKET_ACCESS_BLOCKED',
            resource: 'Ticket',
            resourceId: ticket.id,
            ipAddress: clientIp,
            details: { ticketNumber: ticket.ticketNumber, ticketOwnerId: ticket.requesterId },
          });
          sendError(
            res,
            403,
            'FORBIDDEN_RESOURCE',
            'You are not authorized to access another user or SBU restricted ticket.'
          );
          return;
        }

        if(method==='POST'&&subAction==='socc-software') {
          const body=await readBody(req);
          if(!lifecycle||process.env.AUTH_MODE!=='oidc'||currentUser.roleName!=='IT_ADMIN'||
              ticket.serviceCategoryId!=='cat-socc-software-request'||Object.keys(body).length!==1||
              typeof body.operation!=='string'||!['run','reconcile'].includes(body.operation)) {
            sendError(res,403,'SOFTWARE_SCOPE_DENIED','Only scoped IT staff may request this software operation.');return;
          }
          const tx=automation!.transaction();
          const approval=await tx.approval.findFirst({where:{ticketId:ticket.id,actionType:'SOCC_LIVE_SOFTWARE_REQUEST',status:'APPROVED'}});
          const requester=await tx.user.findUnique({where:{id:ticket.requesterId},select:{id:true,email:true,isActive:true}});
          const employee=requester?.isActive?livingEmployee(requester.id,requester.email):null;
          const fields=ticket.customFormPayload;
          const action=fields?.problemType==='Install'?'software-install':fields?.problemType==='Remove'?'software-remove':null;
          if(!action||!employee||fields?.software!=='SOCC Office Diagnostic'||!approval?.approverId||
              approval.requestedById===approval.approverId||!approval.expiresAt||
              sha256Params(approvalParamsForAction(approval.actionType,ticket))!==approval.actionParamsHash) {
            sendError(res,403,'SOFTWARE_APPROVAL_REQUIRED','A matching approved catalog request is required.');return;
          }
          const attempt=approval.id.replace(/^approval-/,'');
          if(!soccIncident.test(attempt)){
            sendError(res,409,'SOFTWARE_APPROVAL_INVALID','The software request needs IT review.');return;
          }
          const previous=await tx.ticketEvent.findFirst({where:{ticketId:ticket.id,eventType:'SOCC_SOFTWARE_FINISHED'}});
          if(previous||ticket.status!=='ASSIGNED_TO_IT'){
            sendError(res,409,'SOFTWARE_ALREADY_SETTLED','The software operation is already settled.');return;
          }
          const expires=approval.expiresAt.getTime();
          if(body.operation==='run'&&Date.now()>=expires){
            sendError(res,409,'SOFTWARE_APPROVAL_EXPIRED','The software approval expired.');return;
          }
          const scope={action,employee,targetId:requester!.id} as LifecycleScope;
          const result=await lifecycle(body.operation==='run'?'run':'read',scope,ticket.id,attempt,Math.min(expires,Date.now()+35000));
          if(!result||result.state==='running'||result.state==='not-started'){
            sendJson(res,202,{state:result?.state??'unavailable'});return;
          }
          const receipt='receipt' in result?result.receipt:undefined;
          const verified=!!receipt&&validReadback(receipt,scope);
          const at=new Date().toISOString();
          if(verified){ticket.status='RESOLVED_PENDING_CONFIRMATION';ticket.resolvedAt=at;}
          ticket.updatedAt=at;
          const metadata={action,attempt,approvalId:approval.id,state:result.state,verified,evidence:receipt?.evidence??null};
          state.ticketEvents.push({id:crypto.randomUUID(),ticketId:ticket.id,actorId:currentUser.id,actorName:currentUser.displayName,
            eventType:'SOCC_SOFTWARE_FINISHED',fromStatus:'ASSIGNED_TO_IT',toStatus:ticket.status,metadata,createdAt:at});
          await queueProcessor.enqueueNotification({ticketId:ticket.id,recipientId:requester!.id,recipientEmail:requester!.email,
            subject:`[${ticket.ticketNumber}] Software request update`,
            body:verified?'The software change was independently verified. Please confirm the result.':'IT will investigate the software operation.'});
          sendJson(res,200,{verified,status:ticket.status});return;
        }

        if (method==='POST' && subAction==='lifecycle') {
          const input=await readBody(req);
          const operation=input.operation;
          if (!lifecycle||process.env.AUTH_MODE!=='oidc'||ticket.serviceCategoryId!==lifecycleCategory||
              currentUser.roleName!=='IT_ADMIN'||Object.keys(input).length!==1||
              !['approve','run','reconcile'].includes(String(operation))) {
            sendError(res,403,'LIFECYCLE_DENIED','This lifecycle action requires authorized IT staff.');
            return;
          }
          const tx=automation!.transaction();
          const events=await tx.ticketEvent.findMany({where:{ticketId:ticket.id,eventType:{in:[
            'SOCC_LIFECYCLE_REQUESTED','SOCC_LIFECYCLE_APPROVED','SOCC_LIFECYCLE_FINISHED',
          ]}}});
          const request=events.find(event=>event.eventType==='SOCC_LIFECYCLE_REQUESTED');
          const approved=events.find(event=>event.eventType==='SOCC_LIFECYCLE_APPROVED');
          const finished=events.find(event=>event.eventType==='SOCC_LIFECYCLE_FINISHED');
          if (finished) {
            if(operation==='approve')sendError(res,409,'LIFECYCLE_REPLAY','This approval has already been used.');
            else sendJson(res,200,{changed:false,result:finished.metadata});
            return;
          }
          if (!request||ticket.status!=='AI_HANDLING') {
            sendError(res,409,'LIFECYCLE_STALE','This request can no longer run.');return;
          }
          const scope=request.metadata as unknown as LifecycleScope & {attemptId:string};
          const at=new Date().toISOString();
          const append=(eventType:string,metadata:Record<string,unknown>)=>{
            state.ticketEvents.push({id:crypto.randomUUID(),ticketId:ticket.id,actorId:currentUser.id,actorName:currentUser.displayName,
              eventType,fromStatus:'AI_HANDLING',toStatus:ticket.status,metadata,createdAt:at});
            recordAudit({actor:currentUser,action:eventType,resource:'Ticket',resourceId:ticket.id,sbuId:ticket.sbuId,
              ipAddress:clientIp,details:metadata});
          };
          if(operation==='approve') {
            if (approved||request.actorId===currentUser.id) {
              sendError(res,409,'LIFECYCLE_APPROVAL_CONFLICT','An independent staff decision is required.');return;
            }
            const target=await tx.user.findUnique({where:{id:scope.targetId},select:{isActive:true}});
            if(!target || (scope.action==='onboard'?target.isActive:!target.isActive)){
              sendError(res,409,'LIFECYCLE_TARGET_STATE','The employee state has changed.');return;
            }
            let sessionsRevoked=0;
            if(scope.action==='offboard') {
              await tx.user.update({where:{id:scope.targetId},data:{isActive:false}});
              sessionsRevoked=(await tx.authSession.deleteMany({where:{userId:scope.targetId}})).count;
            }
            append('SOCC_LIFECYCLE_APPROVED',{attemptId:scope.attemptId,expiresAt:Date.now()+45000,sessionsRevoked,
              targetId:scope.targetId,operation:scope.action});
            sendJson(res,200,{state:'approved'});return;
          }
          const expiresAt=(approved?.metadata as Record<string,unknown>|null)?.expiresAt;
          if(typeof expiresAt!=='number') {
            sendError(res,409,'LIFECYCLE_APPROVAL_REQUIRED','An independent approval is required.');return;
          }
          if(operation==='run'&&Date.now()>=expiresAt) {
            sendError(res,409,'LIFECYCLE_EXPIRED','The approval expired. Check the result or refer it to IT.');return;
          }
          const remoteResult=await lifecycle(operation==='run'?'run':'read',scope,ticket.id,scope.attemptId,expiresAt);
          if (remoteResult?.state==='running'||!remoteResult&&Date.now()<expiresAt+30000 ||
              remoteResult?.state==='not-started'&&Date.now()<expiresAt) {
            sendJson(res,202,{state:remoteResult?.state??'unavailable'});return;
          }
          const result=remoteResult??{state:'unknown' as const};
          const receipt='receipt' in result?result.receipt:undefined;
          let verified=!!receipt && result.state==='verified' && validReadback(receipt,scope);
          const assetProgress:string[]=[];
          if(verified && scope.action==='onboard') {
            const profile=profiles[scope.targetId as keyof typeof profiles];
            const asset=profile && await tx.asset.findUnique({where:{id:profile.asset}});
            if(!asset||asset.sbuId!==profile.sbu||asset.status!=='AVAILABLE'||asset.assignedUserId) verified=false;
            else {
              await tx.user.update({where:{id:scope.targetId},data:{isActive:true}});
              const history=Array.isArray(asset.history)?asset.history:[];
              await tx.asset.update({where:{id:asset.id},data:{assignedUserId:scope.targetId,status:'HANDOVER_PENDING_ACK',
                handoverAckStatus:'PENDING_EMPLOYEE_ACK',handoverNotes:'Verified onboarding equipment handover',
                history:[...history,{date:at,action:'ASSIGNED',actorEmail:currentUser.email,notes:'Verified onboarding equipment handover'}],
                version:{increment:1}}});
              assetProgress.push(asset.assetTag+' handover pending');
            }
          } else if(scope.action==='offboard') {
            const assets=await tx.asset.findMany({where:{assignedUserId:scope.targetId}});
            for(const asset of assets) {
              const history=Array.isArray(asset.history)?asset.history:[];
              await tx.asset.update({where:{id:asset.id},data:{handoverNotes:'Equipment return required after offboarding',
                history:[...history,{date:at,action:'RETURN_REQUESTED',actorEmail:currentUser.email,notes:'Offboarding retained asset custody'}],
                version:{increment:1}}});
              assetProgress.push(asset.assetTag+' return required');
            }
          }
          const handoffRequired=verified&&scope.action!=='offboard';
          ticket.status=verified&&!handoffRequired?'RESOLVED_PENDING_CONFIRMATION':'ASSIGNED_TO_IT';
          ticket.updatedAt=at;
          ticket.resolvedAt=ticket.status==='RESOLVED_PENDING_CONFIRMATION'?at:null;
          ticket.assigneeId=currentUser.id;
          const notice=handoffRequired?'The directory change was verified. IT will arrange secure credential enrollment.':
            verified?'The account and access checks are complete.':'IT Support will review the unfinished account and access checks.';
          ticket.aiSuggestedFix=notice;
          if(!verified)ticket.escalationReason=notice;
          const metadata={attemptId:scope.attemptId,operation:scope.action,targetId:scope.targetId,verified,
            executionState:result.state,steps:receipt?.steps??[],evidence:receipt?.evidence??null,assetProgress,handoffRequired,
            failurePhase:verified?null:lifecycleFailurePhase(receipt?.reason)??(result.state==='unknown'?'verification unavailable':
              result.state==='not-started'?'approval expired without execution':receipt?.state==='verified'?'portal or equipment verification':null)};
          append('SOCC_LIFECYCLE_FINISHED',metadata);
          const requester=await tx.user.findUnique({where:{id:ticket.requesterId},select:{id:true,email:true}});
          if(requester)await queueProcessor.enqueueNotification({ticketId:ticket.id,recipientId:requester.id,recipientEmail:requester.email,
            subject:`[${ticket.ticketNumber}] Account support update`,body:notice});
          if(!verified&&scope.action==='offboard') {
            const reason='Offboarding access revocation needs immediate manual verification.';
            ticket.severity='CRITICAL';
            ticket.escalationReason=reason;
            if(selectEscalationRecipient(state.users)) {
              await escalateTicket(res,currentUser,ticket,reason,clientIp);return;
            }
          }
          sendJson(res,200,{changed:true,result:metadata,status:ticket.status});
          return;
        }

        if (method === 'POST' && subAction === 'socc-approve') {
          const request = await readBody(req);
          if (!soccRecovery || currentUser.roleName!=='IT_ADMIN' || Object.keys(request).length) {
            sendError(res,403,'SOCC_MANUAL_APPROVAL_DENIED','This repair is unavailable for approval.');
            return;
          }
          const tx=automation!.transaction();
          const admission=await tx.ticketEvent.findFirst({where:{ticketId:ticket.id,eventType:{in:[
            'SOCC_LIVE_ACCOUNT_ADMITTED','SOCC_LIVE_SHARE_ADMITTED','SOCC_LIVE_SMTP_ADMITTED','SOCC_LIVE_IMAP_ADMITTED',
            'SOCC_LIVE_EMP_SMTP_ADMITTED','SOCC_LIVE_EMP_IMAP_ADMITTED',
          ]}}});
          const scopeData=admission?.metadata as Record<string,unknown>|null;
          const groupId=scopeData?.groupId;
          if (!admission || typeof groupId!=='string' || !soccIncident.test(groupId)) {
            sendError(res,409,'SOCC_MANUAL_SCOPE_MISMATCH','The repair scope is unavailable.');
            return;
          }
          const already=await tx.ticketEvent.findFirst({where:{eventType:'SOCC_ENTERPRISE_APPROVED',
            metadata:{path:['groupId'],equals:groupId}}});
          if (already) {
            sendError(res,409,'SOCC_MANUAL_APPROVAL_REPLAY','This repair has already been approved.');
            return;
          }
          if (ticket.status!=='AI_HANDLING') {
            sendError(res,409,'SOCC_MANUAL_SCOPE_MISMATCH','The request has already moved to another stage.');
            return;
          }
          const requester=await tx.user.findUnique({where:{id:ticket.requesterId},select:{id:true,email:true,isActive:true}});
          const kind=(Object.keys(soccRunbooks) as SoccRepairKind[]).find(key=>soccRunbooks[key].event+'_ADMITTED'===admission.eventType);
          if (!kind || !enterpriseRepair(kind) || !requester?.isActive || !livingEmployee(requester.id,requester.email) ||
              typeof scopeData?.incidentId!=='string') {
            sendError(res,409,'SOCC_MANUAL_SCOPE_MISMATCH','The employee or repair scope is unavailable.');
            return;
          }
          const scope=await soccRecovery.inspect(scopeData?.incidentId,kind);
          if (scope?.stage!=='ready' || scope.requesterEmail!==requester.email || scope.groupId!==groupId ||
              scope.target!==scopeData?.target || scope.lifecycle!=='active' || !scope.expiresAt || !Number.isFinite(Date.parse(scope.expiresAt)) || Date.now()>=Date.parse(scope.expiresAt)) {
            sendError(res,409,'SOCC_MANUAL_SCOPE_MISMATCH','The repair no longer matches the request.');
            return;
          }
          const evidenceBinding=scopeData?.evidenceBinding;
          if (kind===incomingMailRepair.kind && (process.env.AIIT_SOCC_SCOPED_MAIL_REPAIR==='1' || typeof evidenceBinding==='string')) {
            const current=await soccRecovery.enterprise('mail',incomingMailRepair.employee).catch(()=>null);
            if (typeof evidenceBinding!=='string' || scope.target!==incomingMailRepair.employee+'-mail' ||
                current?.service!=='mail' || !supportsIncomingMailRepair({
                  imap:current.data.imap ?? undefined, smtp:current.data.smtp ?? undefined,
                  smtpAuth:current.data.smtpAuth ?? undefined,
                },current.measuredAt)) {
              sendError(res,409,'SOCC_REPAIR_EVIDENCE_CHANGED','The mail evidence no longer supports this change.');
              return;
            }
          }
          const createdAt=new Date().toISOString();
          const metadata={groupId,kind,target:scope.target,incidentId:scopeData?.incidentId,
            verifiedSyntheticIdentity:true,expiresAt:Math.min(Date.now()+45_000,Date.parse(scope.expiresAt)),
            ...(typeof evidenceBinding==='string' ? {evidenceBinding,runbookVersion:incomingMailRepair.version} : {})};
          state.ticketEvents.push({id:crypto.randomUUID(),ticketId:ticket.id,actorId:currentUser.id,actorName:currentUser.displayName,
            eventType:'SOCC_ENTERPRISE_APPROVED',fromStatus:ticket.status,toStatus:ticket.status,createdAt,metadata});
          recordAudit({actor:currentUser,action:'SOCC_ENTERPRISE_APPROVED',resource:'Ticket',resourceId:ticket.id,
            sbuId:ticket.sbuId,ipAddress:clientIp,details:metadata});
          sendJson(res,200,{approved:true});
          return;
        }

        if (method === 'POST' && subAction === 'socc-recovery') {
          if (!soccRecovery || !soccRecovery.authorized(req.headers['x-aiit-socc-token']) ||
              currentUser.roleName !== 'EMPLOYEE' || ticket.requesterId !== currentUser.id) {
            sendError(res, 403, 'SOCC_RECONCILIATION_DENIED', 'The synthetic repair result could not be authorized.');
            return;
          }
          const input = await readBody(req);
          const incidentId = input.incidentId;
          const events = state.ticketEvents.filter(event => event.ticketId === ticket.id);
          const kind = (Object.keys(soccRunbooks) as SoccRepairKind[]).find(candidate =>
            events.some(event => event.eventType === soccRunbooks[candidate].event + '_ADMITTED')) ?? 'dns';
          const admission = events.find(event => event.eventType === soccRunbooks[kind].event + '_ADMITTED');
          const runbook = soccRunbooks[kind];
          const outcomeEvent = runbook.event + '_RECONCILED';
          const authorizing = input.operation === 'authorize' && Object.keys(input).length === 2;
          const referring=input.operation==='refer' && Object.keys(input).length===2 && enterpriseRepair(kind);
          if ((!authorizing && !referring && Object.keys(input).length !== 1) || typeof incidentId !== 'string' || !soccIncident.test(incidentId) ||
              admission?.metadata.incidentId !== incidentId || ticket.serviceCategoryId !== soccCategory(kind)) {
            sendError(res, 409, 'SOCC_CORRELATION_MISMATCH', 'The synthetic repair does not match this request.');
            return;
          }
          const reconciled = events.find(event => event.eventType === outcomeEvent);
          if (reconciled) {
            if (authorizing) sendError(res, 409, 'SOCC_REQUEST_CHANGED', 'The request has already moved to another stage.');
            else sendJson(res, 200, { changed: false, status: ticket.status, verified: reconciled.metadata.verified === true });
            return;
          }
          const currentVersion = await automation!.transaction().ticket.findUnique({
            where: { id: ticket.id }, select: { version: true },
          });
          if (ticket.status !== 'AI_HANDLING' || currentVersion?.version !== admission.metadata.ticketVersion) {
            sendError(res, 409, 'SOCC_REQUEST_CHANGED', 'The request has already moved to another stage.');
            return;
          }
          if (authorizing) {
            if (typeof admission.metadata.recommendationId==='string') {
              const advice=events.find(event=>event.eventType==='SOCC_REASONING_ADVISORY')?.metadata;
              const proposal=advice?.runbook as {id?:string;version?:string}|undefined;
              if(advice?.state!=='validated'||advice.admittedIncident!==incidentId||advice.repairKind!==kind||
                  proposal?.id!==admission.metadata.recommendationId||proposal?.version!==admission.metadata.recommendationVersion) {
                sendError(res,403,'SOCC_RECOMMENDATION_SCOPE','The recommendation no longer matches this repair.');return;
              }
            }
            const target = admission.metadata.target;
            const enterprise = enterpriseRepair(kind);
            const stored=enterprise && typeof admission.metadata.groupId==='string'
              ? await automation!.transaction().ticketEvent.findFirst({where:{eventType:'SOCC_ENTERPRISE_APPROVED',AND:[
                {metadata:{path:['groupId'],equals:admission.metadata.groupId}},
                {metadata:{path:['kind'],equals:kind}},
                {metadata:{path:['target'],equals:typeof target==='string'?target:''}},
              ]},select:{metadata:true,ticketId:true}})
              : null;
            let authorization = events.find(event=>event.eventType==='SOCC_REPAIR_AUTHORIZED');
            if (!enterprise && !authorization && typeof target==='string') {
              authorization={id:crypto.randomUUID(),ticketId:ticket.id,actorId:null,actorName:'Synthetic Automation',
                eventType:'SOCC_REPAIR_AUTHORIZED',fromStatus:ticket.status,toStatus:ticket.status,createdAt:new Date().toISOString(),
                metadata:{incidentId,target,kind,expiresAt:Date.now()+45_000}};
              state.ticketEvents.push(authorization);
            }
            if (kind===incomingMailRepair.kind && (process.env.AIIT_SOCC_SCOPED_MAIL_REPAIR==='1' ||
                typeof admission.metadata.evidenceBinding==='string')) {
              const approved=stored?.metadata as Record<string,unknown>|undefined;
              if (stored?.ticketId!==ticket.id || approved?.incidentId!==incidentId ||
                  typeof admission.metadata.evidenceBinding!=='string' ||
                  approved?.evidenceBinding!==admission.metadata.evidenceBinding ||
                  approved?.runbookVersion!==incomingMailRepair.version ||
                  livingEmployee(currentUser.id,currentUser.email)!==incomingMailRepair.employee) {
                sendError(res,403,'SOCC_REPAIR_APPROVAL_SCOPE','The approval does not match this mail request.');
                return;
              }
            }
            const expiresAt=enterprise ? (stored?.metadata as Record<string,unknown>|null)?.expiresAt : authorization?.metadata.expiresAt;
            const grant = typeof target === 'string' && typeof expiresAt==='number' && soccRecovery.grant(incidentId,ticket.id,target,kind,expiresAt);
            if (!grant) sendError(res, 403, 'SOCC_REPAIR_AUTHORIZATION_UNAVAILABLE', 'Repair authorization is unavailable.');
            else sendJson(res, 200, { grant });
            return;
          }
          const proof = await soccRecovery.inspect(incidentId, kind);
          if (referring) {
            const safelyClosed=proof?.stage==='ready' && proof.requesterEmail===currentUser.email &&
              proof.groupId===admission.metadata.groupId && proof.target===admission.metadata.target &&
              (['ended','expired','interrupted'].includes(proof.lifecycle||'') ||
                proof.expiresAt!==null && Date.now()>=Date.parse(proof.expiresAt));
            if (!safelyClosed) {
              sendError(res,409,'SOCC_REFERRAL_UNAVAILABLE','The service check is still pending.');
              return;
            }
            const at=new Date().toISOString();
            const notice=soccRecoveryNotice(false,currentUser.preferredLanguage==='bn',true);
            ticket.status='ASSIGNED_TO_IT';
            ticket.updatedAt=at;
            ticket.assigneeId=state.users.find(user=>user.roleName==='IT_ADMIN'&&user.isActive)?.id??null;
            ticket.escalationReason=notice.body;
            const metadata={incidentId,groupId:proof.groupId,target:proof.target,verified:false,
              executionOutcome:'no-verified-repair',authorization:'no-current-scope'};
            state.ticketEvents.push({id:crypto.randomUUID(),ticketId:ticket.id,actorId:null,actorName:'Synthetic Automation',
              eventType:outcomeEvent,fromStatus:'AI_HANDLING',toStatus:ticket.status,metadata,createdAt:at});
            recordAudit({actor:null,action:outcomeEvent,resource:'Ticket',resourceId:ticket.id,sbuId:ticket.sbuId,ipAddress:clientIp,details:metadata});
            await queueProcessor.enqueueNotification({ticketId:ticket.id,recipientId:currentUser.id,recipientEmail:currentUser.email,
              subject:`[${ticket.ticketNumber}] ${notice.subject}`,body:notice.body});
            sendJson(res,200,{changed:true,status:ticket.status,verified:false});
            return;
          }
          if (proof?.stage !== 'executed' || proof.ticketId !== ticket.id || proof.requesterEmail !== currentUser.email ||
              (admission.metadata.groupId !== undefined && proof.groupId !== admission.metadata.groupId) ||
              (admission.metadata.target !== undefined && proof.target !== admission.metadata.target)) {
            sendError(res, 409, 'SOCC_PROOF_UNAVAILABLE', 'A matching synthetic repair result is unavailable.');
            return;
          }

          const at = new Date().toISOString();
          const status = proof.verified ? 'RESOLVED_PENDING_CONFIRMATION' : 'ASSIGNED_TO_IT';
          const notice = soccRecoveryNotice(proof.verified, currentUser.preferredLanguage === 'bn', enterpriseRepair(kind));
          ticket.status = status;
          ticket.updatedAt = at;
          ticket.resolvedAt = proof.verified ? at : null;
          ticket.aiSuggestedFix = notice.body;
          if (!proof.verified) {
            ticket.assigneeId = state.users.find(user => user.roleName === 'IT_ADMIN' && user.isActive)?.id ?? null;
            ticket.escalationReason = notice.body;
          }
          const metadata = { incidentId, groupId: proof.groupId, attemptId: proof.attemptId, target: proof.target, action: runbook.action,
            evidence: runbook.evidence, attemptedAt: proof.attemptedAt, verified: proof.verified,
            ...(proof.measurements ? { measurements: proof.measurements, runbookVersion: '1.0.0' } : {}),
            ...(proof.probes ? { probes: proof.probes, runbookVersion: '1.0.0' } : {}),
            ...(proof.enterpriseProbes ? { enterpriseProbes:proof.enterpriseProbes, executionOutcome:proof.executionOutcome,
              authorization:'it-approved', executionAccepted:proof.executionAccepted } : {}),
            ...(proof.scopedProbes ? { scopedProbes: proof.scopedProbes, executionOutcome: proof.executionOutcome,
              authorization: proof.authorization, executionAccepted: proof.executionAccepted,
              nextStep: proof.verified ? null : 'Recheck the device link, local gateway and application reachability before requesting a repair.' } : {}) };
          state.ticketEvents.push({
            id: crypto.randomUUID(), ticketId: ticket.id, actorId: null, actorName: 'Synthetic Automation',
            eventType: outcomeEvent, fromStatus: 'AI_HANDLING', toStatus: status, metadata, createdAt: at,
          });
          recordAudit({ actor: null, action: outcomeEvent, resource: 'Ticket', resourceId: ticket.id,
            sbuId: ticket.sbuId, ipAddress: clientIp, details: metadata });
          await queueProcessor.enqueueNotification({
            ticketId: ticket.id, recipientId: currentUser.id, recipientEmail: currentUser.email,
            subject: `[${ticket.ticketNumber}] ${notice.subject}`, body: notice.body,
            eventKey: JSON.stringify([ticket.id,incidentId,outcomeEvent,'employee']),
          });
          if (!proof.verified && (proof.probes || proof.scopedProbes || proof.enterpriseProbes)) {
            const assignee = state.users.find(user => user.id === ticket.assigneeId);
            if (assignee) await queueProcessor.enqueueNotification({
              ticketId: ticket.id, recipientId: assignee.id, recipientEmail: assignee.email,
              subject: `[${ticket.ticketNumber}] Infrastructure repair needs IT Support`,
              body: 'Open the request activity to review the operation and independent endpoint evidence.',
              eventKey: JSON.stringify([ticket.id,incidentId,outcomeEvent,'staff']),
            });
          }
          sendJson(res, 200, { changed: true, status, verified: proof.verified });
          return;
        }

        if (method === 'GET' && !subAction) {
          const events = state.ticketEvents.filter((e) => e.ticketId === ticket.id);
          const canSeeInternal = ['IT_ADMIN', 'CTO'].includes(currentUser.roleName);
          const trustedRecoveryReader = ticket.requesterId === currentUser.id &&
            soccRecovery?.authorized(req.headers['x-aiit-socc-token']);
          const canAssign = currentUser.roleName === 'IT_ADMIN' && isAssignableStatus(ticket.status);
          const assignee = canSeeInternal ? state.users.find(user => user.id === ticket.assigneeId) : undefined;
          const comments = state.ticketComments
            .filter((c) => c.ticketId === ticket.id)
            .filter((c) => !c.isInternal || canSeeInternal);
          const approvals = state.approvals.filter((a) => a.ticketId === ticket.id);
          const aiLogs = state.aiActionLogs.filter((l) => l.ticketId === ticket.id);
          const requester = state.users.find((u) => u.id === ticket.requesterId);
          const sbu = state.sbus.find((s) => s.id === ticket.sbuId);
          const category = state.serviceCategories.find((c) => c.id === ticket.serviceCategoryId);

          const run = await automation?.transaction().automationRun.findFirst({
            where: { ticketId: ticket.id, OR: [{ fixtureId: automation.repository.fixture.id }, { runbookId: { in: privilegedRunbookIds } }] }, select: runSummary,
          });
          const unlockVisible = canViewUnlock(currentUser, ticket.requesterId, ticket.sbuId);
          sendJson(res, 200, {
            ticket: {
              ...ticket,
              requesterName: requester?.displayName || 'Unknown',
              requesterEmail: requester?.email || '',
              sbuCode: sbu?.code || '',
              categoryName: category?.name || '',
            },
            events: events.map(event => event.eventType==='SOCC_ENROLLMENT_ISSUED'
              ? {...event,metadata:{identityVerification:event.metadata.identityVerification}} : canSeeInternal ? event :
              ['TICKET_REASSIGNED', 'SOCC_OFFICE_DIAGNOSTICS', 'SOCC_OFFICE_DIAGNOSTIC_JOB'].includes(event.eventType) || (/^SOCC_/.test(event.eventType) && !trustedRecoveryReader)
                ? { ...event, metadata: {} } : event),
            ...(canSeeInternal ? {
              assigneeName: assignee?.displayName ?? null,
              assigneeIsActive: assignee?.isActive ?? null,
            } : {}),
            ...(canAssign ? {
              assignment: {
                revision: events.length,
                candidates: state.users
                  .filter(user => user.isActive && user.roleName === 'IT_ADMIN')
                  .map(user => ({ id: user.id, displayName: user.displayName }))
                  .sort((a, b) => a.displayName.localeCompare(b.displayName) || a.id.localeCompare(b.id)),
              },
            } : {}),
            comments,
            approvals: approvals.filter(item => !isPrivilegedAction(item.actionType) || unlockVisible),
            ...(automation ? { automationRun: run && privilegedDefinition(run.runbookId) && !unlockVisible ? null : run } : {}),
            aiLogs,
            // Additive: titles for the knowledge versions the AI cited, limited to articles this ticket's business unit may see.
            citedArticles: citedArticleTitles(events, withProactiveGuides(state.knowledgeArticles), { sbuId: ticket.sbuId, sbuCode: sbu?.code ?? '' }),
          });
          return;
        }

        // POST /api/tickets/:id/assign — IT-only compare-and-set ownership update
        if (method === 'POST' && subAction === 'assign') {
          if (currentUser.roleName !== 'IT_ADMIN') {
            sendError(res, 403, 'FORBIDDEN', 'Only IT Administrators may assign an IT ticket.');
            return;
          }
          const body = await readBody(req);
          const input = validateAssignmentInput(body);
          if (!isAssignableStatus(ticket.status)) {
            sendError(res, 409, 'ASSIGNMENT_STATE_CONFLICT', 'Ticket is not in an assignable IT work state.');
            return;
          }
          // History is append-only in both stores, including automatic routing.
          const revision = state.ticketEvents.filter(event => event.ticketId === ticket.id).length;
          if (ticket.assigneeId !== input.expectedAssigneeId || revision !== input.expectedRevision) {
            sendError(res, 409, 'ASSIGNMENT_CONFLICT', 'Ticket changed. Refresh before assigning.');
            return;
          }
          const target = state.users.find(user => user.id === input.assigneeId);
          if (!target || !target.isActive || target.roleName !== 'IT_ADMIN') {
            sendError(res, 400, 'INVALID_ASSIGNEE', 'Selected assignee is not an active IT Administrator.');
            return;
          }
          if (ticket.assigneeId === target.id) {
            sendJson(res, 200, { ticket, changed: false });
            return;
          }
          const previousAssigneeId = ticket.assigneeId;
          ticket.assigneeId = target.id;
          ticket.updatedAt = new Date().toISOString();
          state.ticketEvents.push({
            id: crypto.randomUUID(),
            ticketId: ticket.id,
            actorId: currentUser.id,
            actorName: currentUser.displayName,
            eventType: 'TICKET_REASSIGNED',
            fromStatus: ticket.status,
            toStatus: ticket.status,
            metadata: { previousAssigneeId, assigneeId: target.id, reason: input.reason },
            createdAt: ticket.updatedAt,
          });
          recordAudit({
            actor: currentUser,
            action: 'TICKET_REASSIGNED',
            resource: 'Ticket',
            resourceId: ticket.id,
            ipAddress: clientIp,
            details: { previousAssigneeId, assigneeId: target.id, reason: input.reason },
          });
          await queueProcessor.enqueueNotification({
            ticketId: ticket.id,
            recipientId: target.id,
            recipientEmail: target.email,
            subject: '[' + ticket.ticketNumber + '] ' + (target.preferredLanguage === 'bn' ? 'আপনার কাছে একটি অনুরোধ পাঠানো হয়েছে' : 'IT Assignment'),
            body: target.preferredLanguage === 'bn' ? 'অনুরোধটি খুলে দেখুন কী সাহায্য দরকার।' : 'Ticket ' + ticket.ticketNumber + ' has been assigned to you.',
          });
          sendJson(res, 200, { ticket, changed: true });
          return;
        }

        // POST /api/tickets/:id/transition
        if (method === 'POST' && subAction === 'transition') {
          const body = await readBody(req);
          const targetStatus = body.status as TicketStatus;
          if ((body.expectedStatus !== undefined && body.expectedStatus !== ticket.status) ||
              (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== ticket.updatedAt)) {
            sendError(res, 409, 'TICKET_STATUS_CHANGED', 'This request has changed. Check its current status and try again.');
            return;
          }

          if (targetStatus === 'ESCALATED_TO_CTO') {
            await escalateTicket(res, currentUser, ticket, body.reason ?? body.notes, clientIp);
            return;
          }
          if (targetStatus==='RESOLVED_PENDING_CONFIRMATION' && automation && ticket.serviceCategoryId.startsWith('cat-socc-') &&
              await automation.transaction().ticketEvent.findFirst({where:{ticketId:ticket.id,eventType:{in:[
                'SOCC_LIVE_ACCOUNT_ADMITTED','SOCC_LIVE_SHARE_ADMITTED','SOCC_LIVE_SMTP_ADMITTED','SOCC_LIVE_IMAP_ADMITTED',
            'SOCC_LIVE_EMP_SMTP_ADMITTED','SOCC_LIVE_EMP_IMAP_ADMITTED',
              ]}},select:{id:true}})) {
            sendError(res,409,'SOCC_INDEPENDENT_READBACK_REQUIRED','An independent service check must verify the repair before employee confirmation.');
            return;
          }
          if (ticket.serviceCategoryId===lifecycleCategory && targetStatus==='RESOLVED_PENDING_CONFIRMATION') {
            sendError(res,409,'LIFECYCLE_READBACK_REQUIRED','Independent lifecycle verification is required.');return;
          }
          const notes = typeof body.notes === 'string' ? redactSensitiveData(body.notes.trim()) : '';

          if (!targetStatus) {
            sendError(res, 400, 'VALIDATION_ERROR', 'Target status is required.');
            return;
          }

          const check = canModifyTicketStatus(currentUser, ticket, targetStatus);
          if (!check.allowed) {
            recordAudit({
              actor: currentUser,
              action: 'INVALID_TICKET_TRANSITION_BLOCKED',
              resource: 'Ticket',
              resourceId: ticket.id,
              ipAddress: clientIp,
              details: { from: ticket.status, to: targetStatus, reason: check.reason },
            });
            sendError(res, 403, 'TRANSITION_NOT_ALLOWED', check.reason || 'Status transition not permitted.');
            return;
          }

          const feedbackRun = automation && ticket.status === 'RESOLVED_PENDING_CONFIRMATION' && !ticket.resolvedAt &&
              (targetStatus === 'CLOSED' || targetStatus === 'REOPENED')
            ? await automation.transaction().automationRun.findFirst({
              where: { ticketId: ticket.id, outcome: { in: ['GUIDANCE_DELIVERED', 'PRINTER_RECOVERED'] } }, select: { id: true },
            })
            : null;
          if (feedbackRun && targetStatus === 'CLOSED' && ticket.requesterId !== currentUser.id) {
            sendError(res, 403, 'REQUESTER_CONFIRMATION_REQUIRED', 'Only the requester can confirm that the issue is resolved.');
            return;
          }
          const previousStatus = ticket.status;
          ticket.status = targetStatus;
          ticket.updatedAt = new Date().toISOString();

          if (targetStatus === 'RESOLVED_PENDING_CONFIRMATION') {
            ticket.resolvedAt = ticket.updatedAt;
          } else if (targetStatus === 'CLOSED') {
            ticket.closedAt = ticket.updatedAt;
            if (feedbackRun) ticket.resolvedAt = ticket.updatedAt;
          } else if (targetStatus === 'REOPENED') {
            // When employee rejects AI resolution / reopens, route to IT queue automatically if requested
            ticket.resolvedAt = null;
            ticket.closedAt = null;
          }

          state.ticketEvents.push({
            id: crypto.randomUUID(),
            ticketId: ticket.id,
            actorId: currentUser.id,
            actorName: currentUser.displayName,
            eventType: `STATUS_CHANGED_TO_${targetStatus}`,
            fromStatus: previousStatus,
            toStatus: targetStatus,
            metadata: { notes, ...(targetStatus === 'RESOLVED_PENDING_CONFIRMATION' ? { resolverRole: currentUser.roleName } : {}), ...(feedbackRun ? { runId: feedbackRun.id } : {}) },
            createdAt: ticket.updatedAt,
          });

          // If employee reopens from RESOLVED_PENDING_CONFIRMATION, immediately assign to IT
          if (previousStatus === 'RESOLVED_PENDING_CONFIRMATION' && targetStatus === 'REOPENED') {
            const itAdmin = state.users.find((u) => u.roleName === 'IT_ADMIN' && u.isActive);
            ticket.status = 'ASSIGNED_TO_IT';
            ticket.assigneeId = itAdmin?.id || null;
            ticket.escalationReason = notes || 'Employee declined AI resolution; requested human IT support.';
            state.ticketEvents.push({
              id: crypto.randomUUID(),
              ticketId: ticket.id,
              actorId: null,
              actorName: 'Workflow Router',
              eventType: 'REOPENED_TICKET_ASSIGNED_TO_IT',
              fromStatus: 'REOPENED',
              toStatus: 'ASSIGNED_TO_IT',
              metadata: { assignedTo: itAdmin?.email || 'IT Queue', reason: ticket.escalationReason },
              createdAt: new Date().toISOString(),
            });
          }

          store.persist();

          recordAudit({
            actor: currentUser,
            action: 'TICKET_STATUS_TRANSITION',
            resource: 'Ticket',
            resourceId: ticket.id,
            ipAddress: clientIp,
            details: { ticketNumber: ticket.ticketNumber, fromStatus: previousStatus, toStatus: ticket.status, notes },
          });

          const requester = state.users.find((u) => u.id === ticket.requesterId);
          if (requester) {
            const transitionInfo: Record<string, [string, string]> = {
              IN_PROGRESS: [
                'IT Support is working on your request',
                `IT Support has started working on your request (${ticket.ticketNumber}). No action is needed from you right now.`,
              ],
              RESOLVED_PENDING_CONFIRMATION: [
                'Your problem has been marked as solved — please confirm',
                `IT Support marked your problem as solved (${ticket.ticketNumber}). Please open your request to confirm that everything is working, or click "No, I still need help".`,
              ],
              CLOSED: [
                'Your support request is complete',
                `Your support request (${ticket.ticketNumber}) has been confirmed solved and closed.`,
              ],
              ASSIGNED_TO_IT: [
                'IT Support will help you',
                `Your request (${ticket.ticketNumber}) is now with our IT Support team. A specialist will follow up shortly.`,
              ],
              ESCALATED_TO_CTO: [
                'Your request has been sent to the CTO for review',
                `Your request (${ticket.ticketNumber}) has been sent to senior IT leadership (the CTO) for priority review.`,
              ],
            };
              transitionInfo.AWAITING_USER = ['IT Support needs more information', 'Open your request and answer IT Support’s question.'];
            transitionInfo.AWAITING_APPROVAL = ['Your request is waiting for approval', 'We will update you after the review.'];
            transitionInfo.REOPENED = ['Your request has reopened', 'Your request is open again. Check its progress in AIIT.'];
            const banglaTransitionInfo: Record<string, [string, string]> = {
              IN_PROGRESS: ['আইটি সাপোর্ট কাজ শুরু করেছে', 'আইটি সাপোর্ট আপনার অনুরোধটি দেখছে। এখন আপনার কিছু করার দরকার নেই।'],
              RESOLVED_PENDING_CONFIRMATION: ['সমস্যাটি ঠিক হয়েছে কি না জানান', 'আইটি সাপোর্ট সমস্যাটি সমাধান করেছে। অনুরোধটি খুলে দেখুন এবং সব ঠিক আছে কি না জানান।'],
              CLOSED: ['আপনার সহায়তার অনুরোধ শেষ হয়েছে', 'সমস্যাটি ঠিক হয়েছে বলে নিশ্চিত করার পর অনুরোধটি বন্ধ করা হয়েছে।'],
              ASSIGNED_TO_IT: ['আইটি সাপোর্ট আপনাকে সাহায্য করবে', 'আপনার অনুরোধটি আইটি সাপোর্টের কাছে আছে। তারা আপনার সঙ্গে যোগাযোগ করবে।'],
              AWAITING_USER: ['আপনার কাছ থেকে আরও তথ্য দরকার', 'অনুরোধটি খুলে দেখুন এবং আইটি সাপোর্টের প্রশ্নের উত্তর দিন।'],
              AWAITING_APPROVAL: ['আপনার অনুরোধ অনুমোদনের অপেক্ষায়', 'পর্যালোচনা শেষ হলে পরবর্তী ধাপ জানানো হবে।'],
              REOPENED: ['আপনার অনুরোধ আবার খোলা হয়েছে', 'সমস্যাটি এখনও হচ্ছে বলে আমরা জেনেছি। আপনার অনুরোধের অগ্রগতি দেখতে অনুরোধটি খুলুন।'],
            };
            const bangla = requester.preferredLanguage === 'bn';
            const noticeStatus = targetStatus === 'REOPENED' ? targetStatus : ticket.status;
            const [subjText, bodyIntro] = (bangla ? banglaTransitionInfo[noticeStatus] : transitionInfo[noticeStatus]) || (bangla
              ? ['আপনার অনুরোধের নতুন খবর', 'সর্বশেষ তথ্য দেখতে আপনার অনুরোধটি খুলুন।']
              : [
              `Request update (${ticket.status.replaceAll('_', ' ')})`,
              `Your support request (${ticket.ticketNumber}) was updated by ${currentUser.displayName}.`,
            ]);
            const enqueue = queueProcessor.enqueueNotification({
              ticketId: ticket.id,
              recipientId: requester.id,
              recipientEmail: requester.email,
              subject: `[${ticket.ticketNumber}] ${subjText}`,
              body: `${bodyIntro}${notes ? `\n\n${bangla ? "নতুন তথ্য" : "Update note"}: ${notes}` : ''}`,
            });
            if (postgres) await enqueue;
            else await enqueue.catch(() => {});
          }

          sendJson(res, 200, { ticket });
          return;
        }

        // POST /api/tickets/:id/escalate-cto
        if (method === 'POST' && subAction === 'escalate-cto') {
          const body = await readBody(req);
          await escalateTicket(res, currentUser, ticket, body.reason, clientIp);
          return;
        }

        if (method === 'GET' && subAction === 'attachments') {
          if (!canAccessTicket(currentUser, ticket)) {
            sendError(res, 403, 'FORBIDDEN', 'Ticket attachment access denied.');
            return;
          }
          const state = store.getState();
          const items = (state.ticketAttachments || []).filter((attachment) => attachment.ticketId === ticket.id);
          sendJson(res, 200, { items });
          return;
        }

        if (method === 'POST' && subAction === 'attachments') {
          if (!canAccessTicket(currentUser, ticket) && !['IT_ADMIN', 'CTO'].includes(currentUser.roleName)) {
            sendError(res, 403, 'FORBIDDEN', 'Ticket attachment upload denied.');
            return;
          }
          const body = await readBody(req);
          const fileName = typeof body.fileName === 'string' ? body.fileName.trim().slice(0, 255) : '';
          const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim().slice(0, 128) : 'application/octet-stream';
          const contentBase64 = typeof body.contentBase64 === 'string' ? body.contentBase64 : '';
          if (!fileName || !contentBase64) {
            sendError(res, 400, 'VALIDATION_ERROR', 'fileName and contentBase64 are required.');
            return;
          }
          let bytes: Buffer;
          try {
            bytes = Buffer.from(contentBase64, 'base64');
          } catch {
            sendError(res, 400, 'VALIDATION_ERROR', 'contentBase64 is invalid.');
            return;
          }
          if (bytes.length < 1 || bytes.length > 1024 * 1024) {
            sendError(res, 400, 'VALIDATION_ERROR', 'Attachments must contain 1 byte to 1 MiB.');
            return;
          }
          const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
          const now = new Date().toISOString();
          const state = store.getState();
          const existing = (state.ticketAttachments || []).find((attachment) =>
            attachment.ticketId === ticket.id && attachment.sha256 === sha256 && attachment.fileName === fileName);
          if (existing) {
            sendJson(res, 200, { attachment: existing, idempotent: true });
            return;
          }
          const attachment = {
            id: `attachment-${crypto.randomUUID()}`,
            ticketId: ticket.id,
            uploaderId: currentUser.id,
            fileName,
            mimeType,
            sizeBytes: bytes.length,
            contentBase64: bytes.toString('base64'),
            sha256,
            createdAt: now,
          };
          state.ticketAttachments = state.ticketAttachments || [];
          state.ticketAttachments.push(attachment);
          store.persist();
          recordAudit({
            actor: currentUser,
            action: 'TICKET_ATTACHMENT_UPLOADED',
            resource: 'TicketAttachment',
            resourceId: attachment.id,
            ipAddress: clientIp,
            details: { ticketId: ticket.id, fileName, mimeType, sizeBytes: bytes.length, sha256 },
          });
          sendJson(res, 201, { attachment });
          return;
        }

        // POST /api/tickets/:id/comments
        if (method === 'POST' && subAction === 'comments') {
          const body = await readBody(req);
          const commentText = typeof body.body === 'string' ? body.body.trim() : '';
          const isInternal = Boolean(body.isInternal) && ['IT_ADMIN', 'CTO'].includes(currentUser.roleName);

          if (commentText.length < 2 || commentText.length > 2000) {
            sendError(res, 400, 'VALIDATION_ERROR', 'Comment body must be between 2 and 2000 characters.');
            return;
          }

          const comment = {
            id: `comment-${crypto.randomUUID()}`,
            ticketId: ticket.id,
            authorId: currentUser.id,
            authorName: currentUser.displayName,
            authorRole: currentUser.roleName,
            body: redactSensitiveData(commentText),
            isInternal,
            attachments: [],
            createdAt: new Date().toISOString(),
          };

          state.ticketComments.push(comment);
          state.ticketEvents.push({
            id: crypto.randomUUID(),
            ticketId: ticket.id,
            actorId: currentUser.id,
            actorName: currentUser.displayName,
            eventType: isInternal ? 'INTERNAL_NOTE_ADDED' : 'COMMENT_ADDED',
            fromStatus: ticket.status,
            toStatus: ticket.status,
            metadata: { commentId: comment.id },
            createdAt: comment.createdAt,
          });
          store.persist();

          sendJson(res, 201, { comment });
          return;
        }
      }

      // ======================================================================
      // 5. HUMAN APPROVAL WORKFLOWS (IT_ADMIN & CTO)
      // ======================================================================
      if (method === 'GET' && pathname === '/api/approvals') {
        if (!['IT_ADMIN', 'CTO'].includes(currentUser.roleName)) {
          sendError(res, 403, 'FORBIDDEN', 'Only IT Administrators and the CTO can view approval queues.');
          return;
        }
        if (store.approvalItems) {
          sendJson(res, 200, { items: await store.approvalItems(currentUser) });
          return;
        }
        const state = store.getState();
        const items = state.approvals.map((a) => {
          const t = state.tickets.find((tk) => tk.id === a.ticketId);
          return {
            ...a,
            ticketNumber: t?.ticketNumber || '',
            ticketTitle: t?.title || '',
          };
        });
        sendJson(res, 200, { items });
        return;
      }

      const approvalMatch = pathname.match(/^\/api\/approvals\/([^/]+)\/decide$/);
      if (method === 'POST' && approvalMatch) {
        if (!['IT_ADMIN', 'CTO'].includes(currentUser.roleName)) {
          sendError(res, 403, 'FORBIDDEN', 'Insufficient privileges to decide approvals.');
          return;
        }
        const approvalId = decodeURIComponent(approvalMatch[1]);
        const state = store.getState();
        const approval = state.approvals.find((a) => a.id === approvalId);

        if (!approval) {
          sendError(res, 404, 'NOT_FOUND', 'Approval record not found.');
          return;
        }

        const privileged = isPrivilegedAction(approval.actionType);
        const terminal = approval.actionType.startsWith('TERMINAL_EXEC:');
        const parent = state.tickets.find(item => item.id === approval.ticketId);
        if (privileged && (!parent || !canViewUnlock(currentUser, parent.requesterId, parent.sbuId) || parent.requesterId === currentUser.id)) {
          sendError(res, 404, 'NOT_FOUND', 'Approval record not found.');
          return;
        }

        if (approval.requiredRole === 'CTO' && currentUser.roleName !== 'CTO') {
          sendError(res, 403, 'FORBIDDEN', 'This critical operation requires CTO approval.');
          return;
        }

        const body = await readBody(req);
        const decision = body.decision as 'APPROVED' | 'REJECTED';
        const decisionNotes = typeof body.decisionNotes === 'string' ? redactSensitiveData(body.decisionNotes.trim()) : '';
        if (approval.status !== 'PENDING') {
          sendError(res, 409, 'APPROVAL_ALREADY_DECIDED', 'Approval decisions are immutable.'); return;
        }
        if (approval.consumedAt) {
          sendError(res, 409, 'APPROVAL_ALREADY_CONSUMED', 'Approval has already been consumed.'); return;
        }
        const expiry = Date.parse(approval.expiresAt ?? '');
        if (expiry <= Date.now()) {
          sendError(res, 410, 'APPROVAL_EXPIRED', 'Approval has expired.'); return;
        }
        const boundParams = approval.actionParams;
        if (!Number.isFinite(expiry) || !boundParams || typeof boundParams !== 'object' || Array.isArray(boundParams) ||
            boundParams.ticketId !== approval.ticketId || boundParams.actionType !== approval.actionType ||
            !approval.actionParamsHash || (privileged ? unlockDigest(boundParams) : terminal ? terminalBindingDigest(boundParams) : sha256Params(boundParams)) !== approval.actionParamsHash) {
          sendError(res, 409, 'APPROVAL_BINDING_REQUIRED', 'This approval must be reissued with a valid action binding.'); return;
        }
        if (privileged && Object.keys(body).some(key => !['decision', 'decisionNotes', 'bindingDigest', 'expectedVersion'].includes(key))) {
          sendError(res, 400, 'UNLOCK_PARAMETERS_IMMUTABLE', 'Submit the reviewed binding digest and version only.');
          return;
        }
        if (body.actionParams !== undefined) {
          const suppliedParams = body.actionParams;
          if (!suppliedParams || typeof suppliedParams !== 'object' || Array.isArray(suppliedParams)) {
            sendError(res, 400, 'VALIDATION_ERROR', 'Action parameters must be an object.'); return;
          }
          if ((terminal ? terminalBindingDigest : sha256Params)(suppliedParams as Record<string, unknown>) !== approval.actionParamsHash) {
            sendError(res, 409, 'APPROVAL_PARAMETER_MISMATCH', 'Action parameters do not match the approved binding.'); return;
          }
        }
        if (body.expectedVersion !== undefined && body.expectedVersion !== approval.expectedVersion) {
          sendError(res, 409, 'APPROVAL_VERSION_CONFLICT', 'Approval parameters changed after the request was opened.'); return;
        }
        if (!decisionNotes) {
          sendError(res, 400, 'VALIDATION_ERROR', 'Decision rationale is required.'); return;
        }

        if (!['APPROVED', 'REJECTED'].includes(decision)) {
          sendError(res, 400, 'VALIDATION_ERROR', 'decision must be APPROVED or REJECTED');
          return;
        }

        // Autonomous repair policies: the same independence and same-unit rules apply to the CTO who activates them.
        if (approval.actionType.startsWith('TERMINAL_AUTONOMOUS_POLICY:') && decision === 'APPROVED') {
          const auth = (state.terminalAutonomousAuthorizations ?? []).find(item => item.approvalId === approval.id);
          const independence = checkApproverIndependence({ approver: currentUser, requesterIds: [approval.requestedById, auth?.requestedById],
            requiredRole: 'CTO', targetSbuId: auth?.terms.sbuId ?? '', organization: repairOrganizationPolicy() });
          if (!auth || !independence.ok) {
            sendError(res, 403, independence.ok ? 'APPROVAL_TARGET_UNAVAILABLE' : independence.code,
              independence.ok ? 'The autonomous authorization is unavailable.' : independence.reason);
            return;
          }
        }

        // Repair approvals: separation of duties, approver scope and the full repair policy are enforced here,
        // and again immediately before the agent receives the signed job.
        if (approval.actionType.startsWith('TERMINAL_EXEC:')) {
          const job = (state.terminalExecutionJobs ?? []).find(item => item.approvalId === approval.id);
          const targetDevice = (state.managedDevices ?? []).find(item => item.id === job?.deviceId);
          if (!job || !targetDevice || job.status !== 'AWAITING_APPROVAL') {
            sendError(res, 409, 'APPROVAL_TARGET_UNAVAILABLE', 'The repair is no longer awaiting approval.'); return;
          }
          const organization = repairOrganizationPolicy();
          const scoped = currentUser.sbuId === job.sbuId || organization.crossUnitApprovers.includes(currentUser.id);
          if (!scoped) {
            sendError(res, 403, 'CROSS_UNIT_APPROVAL_DENIED', 'Approvers may only decide repairs in their own business unit.'); return;
          }
          if (decision === 'APPROVED') {
            const independence = checkApproverIndependence({ approver: currentUser, requesterIds: [job.requestedById, approval.requestedById],
              requiredRole: approval.requiredRole, targetSbuId: job.sbuId, organization });
            if (!independence.ok) {
              recordAudit({ actor: currentUser, action: 'APPROVAL_DENIED_BY_POLICY', resource: 'Approval', resourceId: approval.id,
                sbuId: job.sbuId, ipAddress: clientIp, details: { code: independence.code, jobId: job.id } });
              sendError(res, 403, independence.code, independence.reason); return;
            }
            const entry = entryForDevice(getRegistryCommand(job.commandId, job.commandVersion), job.deviceId);
            const check = entry ? revalidateRepairForDispatch(state, job, targetDevice, entry, terminalService.getPolicy(state),
              verifyStorageEvidence, Date.now(), { ...approval, status: 'APPROVED', approverId: currentUser.id }) : null;
            if (entry?.kind === 'REPAIR' && check && !check.ok) {
              recordAudit({ actor: currentUser, action: 'APPROVAL_DENIED_BY_POLICY', resource: 'Approval', resourceId: approval.id,
                sbuId: job.sbuId, ipAddress: clientIp, details: { code: check.code, jobId: job.id } });
              sendError(res, 409, check.code, check.reason); return;
            }
          }
        }

        if (privileged && (!automation?.repository.unlock ||
            !await automation.repository.unlock.review(automation.transaction(), approval.id, currentUser.id,
              body.bindingDigest, body.expectedVersion, decision === 'APPROVED'))) {
          sendError(res, 403, 'SYNTHETIC_UNLOCK_REVIEW_DENIED', 'The exact fictional action is unavailable or outside your approval scope.');
          return;
        }

        approval.status = decision;
        approval.approverId = currentUser.id;
        approval.decisionNotes = decisionNotes || `Decided by ${currentUser.displayName}`;
        approval.decidedAt = new Date().toISOString();
        approval.consumedAt = approval.decidedAt;
        approval.expectedVersion = (approval.expectedVersion || 0) + 1;

        terminalService.onApprovalDecided(state, approval);
        for (const device of state.managedDevices ?? []) {
          if (device.capabilities.storageHealth?.incident?.investigation?.repair?.approvalId === approval.id) advanceIncidentRepair(state, terminalService, device);
        }

        const ticket = state.tickets.find((t) => t.id === approval.ticketId);
        if (ticket) {
          state.ticketEvents.push({
            id: crypto.randomUUID(),
            ticketId: ticket.id,
            actorId: currentUser.id,
            actorName: currentUser.displayName,
            eventType: `APPROVAL_${decision}`,
            fromStatus: ticket.status,
            toStatus: ticket.status,
            metadata: { approvalId: approval.id, actionType: approval.actionType, decisionNotes },
            createdAt: approval.decidedAt,
          });
          const requester = state.users.find(user => user.id === ticket.requesterId && user.isActive);
          // Incident repairs report progress through the repair lifecycle; the anchor ticket is change control only.
          const incidentRepair = typeof (approval.actionParams as { incidentId?: unknown } | undefined)?.incidentId === 'string';
          if (requester && !incidentRepair) {
            const bangla = requester.preferredLanguage === 'bn';
            const subject = decision === 'APPROVED'
              ? (bangla ? 'আপনার অনুরোধ অনুমোদন পেয়েছে' : 'Your request has been approved')
              : (bangla ? 'আপনার অনুরোধ অনুমোদন পায়নি' : 'Your request was not approved');
            await queueProcessor.enqueueNotification({
              ticketId: ticket.id, recipientId: requester.id, recipientEmail: requester.email,
              subject: `[${ticket.ticketNumber}] ${subject}`,
              body: bangla ? 'সিদ্ধান্ত ও পরবর্তী ধাপ দেখতে অনুরোধটি খুলুন।' : 'Open your support request to see the decision and next steps.',
            });
          }
        }

        store.persist();

        recordAudit({
          actor: currentUser,
          action: `APPROVAL_${decision}`,
          resource: 'Approval',
          resourceId: approval.id,
          ipAddress: clientIp,
          details: { ticketId: approval.ticketId, actionType: approval.actionType, decisionNotes },
        });

        sendJson(res, 200, { approval });
        return;
      }

      const revokeMatch = pathname.match(/^\/api\/approvals\/([^/]+)\/revoke$/);
      if (method === 'POST' && revokeMatch) {
        if (!['IT_ADMIN', 'CTO'].includes(currentUser.roleName)) {
          sendError(res, 403, 'FORBIDDEN', 'Insufficient privileges to revoke repair approvals.'); return;
        }
        const state = store.getState();
        const approval = state.approvals.find(a => a.id === decodeURIComponent(revokeMatch[1]));
        const job = approval && (state.terminalExecutionJobs ?? []).find(item => item.approvalId === approval.id);
        if (!approval || !job || !approval.actionType.startsWith('TERMINAL_EXEC:')) {
          sendError(res, 404, 'NOT_FOUND', 'Repair approval not found.'); return;
        }
        if (currentUser.sbuId !== job.sbuId && !repairOrganizationPolicy().crossUnitApprovers.includes(currentUser.id)) {
          sendError(res, 404, 'NOT_FOUND', 'Repair approval not found.'); return;
        }
        const body = await readBody(req);
        const reason = typeof body.reason === 'string' ? redactSensitiveData(body.reason.trim()).slice(0, 500) : '';
        if (!reason) { sendError(res, 400, 'VALIDATION_ERROR', 'A revocation reason is required.'); return; }
        const at = new Date().toISOString();
        if (approval.status === 'PENDING' && job.status === 'AWAITING_APPROVAL') {
          approval.status = 'REJECTED';
          approval.approverId = currentUser.id;
          approval.decisionNotes = `Revoked before decision: ${reason}`;
          approval.decidedAt = approval.consumedAt = at;
          approval.expectedVersion = (approval.expectedVersion || 0) + 1;
          terminalService.onApprovalDecided(state, approval);
        } else if (approval.status === 'APPROVED' && job.status === 'QUEUED') {
          job.cancelRequestedAt = job.finishedAt = job.updatedAt = at;
          job.cancelRequestedById = currentUser.id;
          job.status = 'CANCELLED';
          job.policyDecision = 'DENIED';
          job.policyReason = `Approval ${approval.id} revoked before dispatch: ${reason}`;
        } else {
          sendError(res, 409, 'REVOCATION_TOO_LATE', 'The repair was already dispatched or finished; reconcile its outcome instead.'); return;
        }
        for (const device of state.managedDevices ?? []) {
          if (device.capabilities.storageHealth?.incident?.investigation?.repair?.approvalId === approval.id) advanceIncidentRepair(state, terminalService, device);
        }
        store.persist();
        recordAudit({ actor: currentUser, action: 'APPROVAL_REVOKED', resource: 'Approval', resourceId: approval.id, sbuId: job.sbuId,
          ipAddress: clientIp, details: { jobId: job.id, commandId: job.commandId, commandVersion: job.commandVersion, reason } });
        sendJson(res, 200, { approval, jobStatus: job.status });
        return;
      }

      // ======================================================================
      // 6. IT ASSET INVENTORY & HANDOVER/TAKEOVER ACKNOWLEDGMENT
      // ======================================================================
      if (method === 'GET' && pathname === '/api/assets') {
        if (store.assetItems) {
          sendJson(res, 200, { items: await store.assetItems(currentUser) });
          return;
        }
        const state = store.getState();
        const items =
          currentUser.roleName === 'IT_ADMIN' || currentUser.roleName === 'CTO'
            ? state.assets
            : state.assets.filter((a) => a.assignedUserId === currentUser.id && a.sbuId === currentUser.sbuId);
        sendJson(res, 200, { items });
        return;
      }

      if (method === 'POST' && pathname === '/api/assets') {
        if (currentUser.roleName !== 'IT_ADMIN') {
          sendError(res, 403, 'FORBIDDEN', 'Only IT Administrators may register assets.');
          return;
        }
        const body = await readBody(req);
        const assetTag = typeof body.assetTag === 'string' ? body.assetTag.trim() : '';
        const serialNumber = typeof body.serialNumber === 'string' ? body.serialNumber.trim() : '';
        const category = typeof body.category === 'string' ? body.category.trim() : '';
        const modelName = typeof body.modelName === 'string' ? body.modelName.trim() : '';
        const sbuId = typeof body.sbuId === 'string' ? body.sbuId : currentUser.sbuId;
        if (!assetTag || !serialNumber || !category || !modelName) {
          sendError(res, 400, 'VALIDATION_ERROR', 'assetTag, serialNumber, category and modelName are required.');
          return;
        }
        const state = store.getState();
        if (!state.sbus.some((sbu) => sbu.id === sbuId)) {
          sendError(res, 400, 'INVALID_SBU', 'Asset SBU does not exist.');
          return;
        }
        if (state.assets.some((asset) => asset.assetTag === assetTag || asset.serialNumber === serialNumber)) {
          sendError(res, 409, 'ASSET_ALREADY_EXISTS', 'Asset tag or serial number already exists.');
          return;
        }
        const now = new Date().toISOString();
        const asset = {
          id: `asset-${crypto.randomUUID()}`,
          assetTag,
          serialNumber,
          category,
          modelName,
          status: 'AVAILABLE' as const,
          sbuId,
          assignedUserId: null,
          handoverAckStatus: 'ACKNOWLEDGED' as const,
          handoverNotes: null,
          history: [{ date: now, action: 'REGISTERED', actorEmail: currentUser.email, notes: typeof body.notes === 'string' ? redactSensitiveData(body.notes.trim()) : 'Synthetic asset registered' }],
          location: typeof body.location === 'string' ? body.location.trim() : null,
          condition: (['GOOD', 'DAMAGED', 'NEEDS_REPAIR'].includes(String(body.condition)) ? body.condition : 'GOOD') as 'GOOD' | 'DAMAGED' | 'NEEDS_REPAIR',
          lifecycleNotes: null,
          lastMaintenanceAt: null,
          retiredAt: null,
          createdAt: now,
          updatedAt: now,
        };
        state.assets.push(asset);
        store.persist();
        recordAudit({
          actor: currentUser,
          action: 'ASSET_REGISTERED',
          resource: 'Asset',
          resourceId: asset.id,
          ipAddress: clientIp,
          details: { assetTag, serialNumber, sbuId, category, modelName },
        });
        sendJson(res, 201, { asset });
        return;
      }

      const assetLifecycleMatch = pathname.match(/^\/api\/assets\/([^/]+)\/lifecycle$/);
      if (method === 'POST' && assetLifecycleMatch) {
        if (currentUser.roleName !== 'IT_ADMIN') {
          sendError(res, 403, 'FORBIDDEN', 'Only IT Administrators may change asset lifecycle.');
          return;
        }
        const assetId = decodeURIComponent(assetLifecycleMatch[1]);
        const state = store.getState();
        const asset = state.assets.find((item) => item.id === assetId);
        if (!asset) {
          sendError(res, 404, 'ASSET_NOT_FOUND', 'Asset not found.');
          return;
        }
        const body = await readBody(req);
        const action = typeof body.action === 'string' ? body.action : '';
        const notes = typeof body.notes === 'string' ? redactSensitiveData(body.notes.trim()) : '';
        const now = new Date().toISOString();

        if (action === 'assign' || action === 'reassign') {
          const assigneeId = typeof body.assigneeId === 'string' ? body.assigneeId : '';
          const assignee = state.users.find((user) => user.id === assigneeId);
          if (!assignee || assignee.roleName !== 'EMPLOYEE' || !assignee.isActive || assignee.sbuId !== asset.sbuId) {
            sendError(res, 400, 'INVALID_ASSIGNEE', 'Asset assignment requires an active employee in the asset SBU.');
            return;
          }
          if (action === 'assign' && asset.assignedUserId) {
            sendError(res, 409, 'ASSET_ALREADY_ASSIGNED', 'Asset is already assigned.');
            return;
          }
          const activeAssignmentStates=['ASSIGNED','HANDOVER_PENDING_ACK','TAKEOVER_PENDING_ACK'] as const;
          const duplicateAssignment=store.hasOtherActiveAsset
            ? await store.hasOtherActiveAsset(asset.id,assigneeId)
            : state.assets.some(item=>item.id!==asset.id&&item.assignedUserId===assigneeId&&
              activeAssignmentStates.some(status=>status===item.status));
          if (duplicateAssignment) {
            sendError(res, 409, 'EMPLOYEE_ASSET_CONFLICT', 'Employee already has an active asset assignment.');
            return;
          }
          asset.assignedUserId = assigneeId;
          asset.status = 'HANDOVER_PENDING_ACK';
          asset.handoverAckStatus = 'PENDING_EMPLOYEE_ACK';
          asset.handoverNotes = notes || `${action} to ${assignee.displayName}`;
          asset.updatedAt = now;
          asset.history.push({ date: now, action: action === 'reassign' ? 'REASSIGNED' : 'ASSIGNED', actorEmail: currentUser.email, notes: asset.handoverNotes });
        } else if (action === 'handover') {
          if (asset.status !== 'ASSIGNED' && asset.status !== 'HANDOVER_PENDING_ACK') {
            sendError(res, 409, 'ASSET_STATE_CONFLICT', 'Asset cannot enter handover in its current state.');
            return;
          }
          asset.status = 'HANDOVER_PENDING_ACK';
          asset.handoverAckStatus = 'PENDING_EMPLOYEE_ACK';
          asset.handoverNotes = notes || 'Handover pending employee acknowledgement';
          asset.updatedAt = now;
          asset.history.push({ date: now, action: 'HANDOVER_STARTED', actorEmail: currentUser.email, notes: asset.handoverNotes });
        } else if (action === 'takeover') {
          if (!asset.assignedUserId || !['ASSIGNED', 'HANDOVER_PENDING_ACK'].includes(asset.status)) {
            sendError(res, 409, 'ASSET_STATE_CONFLICT', 'Only an assigned asset can enter takeover.');
            return;
          }
          asset.status = 'TAKEOVER_PENDING_ACK';
          asset.handoverAckStatus = 'PENDING_EMPLOYEE_ACK';
          asset.handoverNotes = notes || 'Takeover pending employee acknowledgement';
          asset.updatedAt = now;
          asset.history.push({ date: now, action: 'TAKEOVER_STARTED', actorEmail: currentUser.email, notes: asset.handoverNotes });
        } else if (action === 'return') {
          if (!['ASSIGNED', 'HANDOVER_PENDING_ACK', 'TAKEOVER_PENDING_ACK'].includes(asset.status)) {
            sendError(res, 409, 'ASSET_STATE_CONFLICT', 'Asset is not in an active custody state.');
            return;
          }
          const condition = ['GOOD', 'DAMAGED', 'NEEDS_REPAIR'].includes(String(body.condition)) ? body.condition : 'GOOD';
          asset.assignedUserId = null;
          asset.status = 'AVAILABLE';
          asset.handoverAckStatus = 'ACKNOWLEDGED';
          asset.condition = condition as 'GOOD' | 'DAMAGED' | 'NEEDS_REPAIR';
          asset.handoverNotes = notes || 'Returned to inventory';
          asset.updatedAt = now;
          asset.history.push({ date: now, action: 'RETURNED', actorEmail: currentUser.email, notes: `${asset.handoverNotes}; condition=${condition}` });
        } else if (action === 'maintenance') {
          asset.status = 'MAINTENANCE';
          asset.lastMaintenanceAt = now;
          asset.lifecycleNotes = notes || 'Maintenance recorded';
          asset.updatedAt = now;
          asset.history.push({ date: now, action: 'MAINTENANCE', actorEmail: currentUser.email, notes: asset.lifecycleNotes });
        } else if (action === 'retire') {
          asset.status = 'RETIRED';
          asset.assignedUserId = null;
          asset.retiredAt = now;
          asset.lifecycleNotes = notes || 'Asset retired';
          asset.updatedAt = now;
          asset.history.push({ date: now, action: 'RETIRED', actorEmail: currentUser.email, notes: asset.lifecycleNotes });
        } else {
          sendError(res, 400, 'VALIDATION_ERROR', 'Unsupported asset lifecycle action.');
          return;
        }
        if (typeof body.location === 'string') asset.location = body.location.trim();
        store.persist();
        recordAudit({
          actor: currentUser,
          action: `ASSET_${action.toUpperCase()}`,
          resource: 'Asset',
          resourceId: asset.id,
          ipAddress: clientIp,
          details: { assetTag: asset.assetTag, serialNumber: asset.serialNumber, action, assigneeId: asset.assignedUserId, notes },
        });
        sendJson(res, 200, { asset });
        return;
      }

      const assetAckMatch = pathname.match(/^\/api\/assets\/([^/]+)\/acknowledge$/);
      if (method === 'POST' && assetAckMatch) {
        const assetId = decodeURIComponent(assetAckMatch[1]);
        const state = store.getState();
        const asset = state.assets.find((a) => a.id === assetId);
        if (!asset) {
          sendError(res, 404, 'ASSET_NOT_FOUND', 'Asset not found.');
          return;
        }
        if ((asset.assignedUserId !== currentUser.id || asset.sbuId !== currentUser.sbuId) && !['IT_ADMIN', 'CTO'].includes(currentUser.roleName)) {
          sendError(res, 403, 'FORBIDDEN', 'Only the assigned employee or IT Admin may acknowledge this asset.');
          return;
        }

        if (asset.assignedUserId && asset.status === 'ASSIGNED' && asset.handoverAckStatus === 'ACKNOWLEDGED') {
          sendJson(res, 200, {asset}); return; // idempotent retry; preserve history
        }
        if (!asset.assignedUserId || !['HANDOVER_PENDING_ACK', 'TAKEOVER_PENDING_ACK'].includes(asset.status) || asset.handoverAckStatus !== 'PENDING_EMPLOYEE_ACK') {
          sendError(res, 409, 'ASSET_STATE_CONFLICT', 'Only an assigned pending handover or takeover may be acknowledged.'); return;
        }

        asset.handoverAckStatus = 'ACKNOWLEDGED';
        asset.status = 'ASSIGNED';
        asset.updatedAt = new Date().toISOString();
        asset.history.push({
          date: asset.updatedAt,
          action: 'EMPLOYEE_ACKNOWLEDGED_HANDOVER',
          actorEmail: currentUser.email,
          notes: `Digitally acknowledged custody by ${currentUser.displayName}`,
        });
        store.persist();

        recordAudit({
          actor: currentUser,
          action: 'ASSET_HANDOVER_ACKNOWLEDGED',
          resource: 'Asset',
          resourceId: asset.id,
          ipAddress: clientIp,
          details: { assetTag: asset.assetTag, serialNumber: asset.serialNumber },
        });

        sendJson(res, 200, { asset });
        return;
      }

      // ======================================================================
      // 7. NOTIFICATIONS, ANALYTICS DASHBOARD & AUDIT LOGS
      // ======================================================================
      const proactiveIncAckMatch = /^\/api\/device-health\/incidents\/(pinc-[a-f0-9-]{36})\/acknowledge$/.exec(pathname);
      const healthAcknowledgement = /^\/api\/device-health\/((?:pinc-)?[a-f0-9-]{36})\/acknowledge$/.exec(pathname);
      if (method === 'POST' && (proactiveIncAckMatch || healthAcknowledgement)) {
        const targetId = (proactiveIncAckMatch?.[1] ?? healthAcknowledgement?.[1])!;
        const state = store.getState();
        if (!['IT_ADMIN', 'CTO'].includes(currentUser.roleName)) {
          sendError(res, 404, 'INCIDENT_NOT_FOUND', 'The routed incident is unavailable.');
          return;
        }
        if (targetId.startsWith('pinc-')) {
          const device = state.managedDevices?.find(
            item => item.sbuId === currentUser.sbuId &&
              item.capabilities.endpointHealth?.incidents?.some(inc => inc.id === targetId)
          );
          const targetInc = device?.capabilities.endpointHealth?.incidents?.find(inc => inc.id === targetId);
          if (!device || !targetInc) {
            sendError(res, 404, 'INCIDENT_NOT_FOUND', 'The proactive incident is unavailable.');
            return;
          }
          if (!targetInc.acknowledgedAt) {
            targetInc.acknowledgedAt = new Date().toISOString();
            targetInc.acknowledgedById = currentUser.id;
            recordAudit({
              actor: currentUser,
              action: 'PROACTIVE_HEALTH_INCIDENT_ACKNOWLEDGED',
              resource: 'ManagedDevice',
              resourceId: device.id,
              sbuId: device.sbuId,
              ipAddress: clientIp,
              details: { incidentId: targetId, signal: targetInc.signal },
            });
            store.persist();
          }
          sendJson(res, 200, { acknowledgedAt: targetInc.acknowledgedAt, incidentId: targetInc.id });
          return;
        }

        const device = state.managedDevices?.find(item => item.sbuId === currentUser.sbuId &&
          item.capabilities.storageHealth?.incident?.id === targetId);
        const investigation = device?.capabilities.storageHealth?.incident?.investigation;
        if (!device || !investigation?.routedAt) {
          sendError(res, 404, 'INCIDENT_NOT_FOUND', 'The routed incident is unavailable.');
          return;
        }
        if (!investigation.acknowledgedAt) {
          investigation.acknowledgedAt = new Date().toISOString();
          recordAudit({ actor:currentUser,action:'PROACTIVE_STORAGE_ACKNOWLEDGED',resource:'ManagedDevice',
            resourceId:device.id,sbuId:device.sbuId,ipAddress:clientIp,details:{incidentId:targetId} });
          store.persist();
        }
        sendJson(res,200,{ acknowledgedAt:investigation.acknowledgedAt });
        return;
      }

      // USER_CONSENTED_LOW_RISK: preview -> explicit consent -> single dispatch -> independent readback.
      const safeFixRoute = /^\/api\/device-health\/incidents\/(pinc-[a-f0-9-]{36})\/(prepare-safe-fix|consent-fix|safe-fix|safe-fix\/feedback)$/.exec(pathname);
      if (safeFixRoute) {
        const [, incidentId, route] = safeFixRoute;
        const state = store.getState();
        const audit = (action: string, device: ManagedDevice, details: Record<string, unknown>, actor: User | null = null) =>
          recordAudit({ actor, action, resource: 'ManagedDevice', resourceId: device.id, sbuId: device.sbuId, ipAddress: clientIp, details });
        try {
          if (route === 'safe-fix' && method === 'GET') {
            const found = safeFixStatus(state, currentUser, incidentId);
            if (advanceUserConsentedRepairs(state, terminalService, found.device, verifyStorageEvidence, audit)) store.persist();
            sendJson(res, 200, { safeFix: safeFixForViewer(state, currentUser, found.device, found.incident),
              handoff: found.record?.state === 'FAILED' || found.record?.state === 'UNAVAILABLE' ? handoffDraft(found.record, found.incident) : null });
            return;
          }
          if (method !== 'POST') { sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed.'); return; }
          const body = await readBody(req);
          if (route === 'prepare-safe-fix') {
            const { record, nonce } = prepareSafeFix(state, terminalService, currentUser, incidentId, audit);
            store.persist();
            sendJson(res, 202, { safeFix: viewRecord(record), consentNonce: nonce });
            return;
          }
          if (route === 'consent-fix') {
            const record = consentToFix(state, terminalService, currentUser, incidentId, body, verifyStorageEvidence, audit);
            store.persist();
            sendJson(res, 202, { safeFix: viewRecord(record) });
            return;
          }
          const result = recordSafeFixFeedback(state, currentUser, incidentId, body.working === true, audit);
          store.persist();
          sendJson(res, 200, { safeFix: viewRecord(result.record), handoff: result.handoff });
          return;
        } catch (error) {
          store.persist(); // denials and expiries are audited and recorded
          const e = error as { httpStatus?: number; errorCode?: string; message?: string; details?: string[] };
          if (e.httpStatus) { sendError(res, e.httpStatus, e.errorCode ?? 'SAFE_FIX_REFUSED', e.details?.[0] ?? e.message ?? 'Refused.'); return; }
          throw error;
        }
      }

      if (method === 'GET' && pathname === '/api/device-health/incidents') {
        if (!['EMPLOYEE', 'IT_ADMIN', 'CTO'].includes(currentUser.roleName)) {
          sendError(res, 403, 'FORBIDDEN', 'Device health incidents are restricted to employees and IT staff.');
          return;
        }
        const state = store.getState();
        const statusFilter = parsedUrl.searchParams.get('status')?.toUpperCase() || 'ALL';
        const signalFilter = parsedUrl.searchParams.get('signal')?.toLowerCase() || null;
        const deviceFilter = parsedUrl.searchParams.get('deviceId') || null;

        const visibleDevices = (state.managedDevices || []).filter(d => canUserViewDeviceHealth(currentUser, d));
        const allIncidents = visibleDevices.flatMap(device => {
          const multi = device.capabilities.endpointHealth;
          if (!multi || multi.assignedEmployeeId !== (device.assignedUserId ?? null)) return [];
          return (multi.incidents || []).map(inc => formatIncidentForViewer(inc, currentUser));
        });

        const filtered = allIncidents
          .filter(inc => (statusFilter === 'ALL' ? true : inc.status === statusFilter))
          .filter(inc => (signalFilter ? inc.signal === signalFilter : true))
          .filter(inc => (deviceFilter ? inc.deviceId === deviceFilter : true))
          .sort((a, b) => b.openedAt.localeCompare(a.openedAt));

        const bySeverity: Record<string, number> = { LOW: 0, MEDIUM: 0, HIGH: 0, CRITICAL: 0 };
        const bySignal: Record<string, number> = { cpu: 0, memory: 0, storage: 0, network: 0, services: 0 };
        let open = 0;
        let recovered = 0;
        for (const inc of filtered) {
          if (inc.status === 'OPEN') {
            open += 1;
            bySeverity[inc.severity] = (bySeverity[inc.severity] || 0) + 1;
            bySignal[inc.signal] = (bySignal[inc.signal] || 0) + 1;
          } else {
            recovered += 1;
          }
        }
        sendJson(res, 200, {
          items: filtered,
          counts: { total: filtered.length, open, recovered, bySeverity, bySignal },
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/device-health/summary') {
        if (!['EMPLOYEE', 'IT_ADMIN', 'CTO'].includes(currentUser.roleName)) {
          sendError(res, 403, 'FORBIDDEN', 'Device health summary is restricted to employees and IT staff.');
          return;
        }
        const state = store.getState();
        const policy = terminalService.getPolicy(state);
        const monPolicy = proactiveMonitoringPolicy();
        const visibleDevices = (state.managedDevices || []).filter(d => canUserViewDeviceHealth(currentUser, d));
        let onlineHealthy = 0;
        let onlineWatching = 0;
        let onlineUnhealthy = 0;
        let offline = 0;
        let unknown = 0;
        let openIncidents = 0;
        let criticalOpenIncidents = 0;
        const bySignal: Record<string, number> = { cpu: 0, memory: 0, storage: 0, network: 0, services: 0 };

        for (const device of visibleDevices) {
          const view = terminalService.sanitizeDeviceForViewer(device, policy);
          const posture = computeDeviceHealthPosture(device, view.status, policy, monPolicy);
          if (posture.healthPosture === 'OFFLINE') offline += 1;
          else if (posture.healthPosture === 'UNHEALTHY') onlineUnhealthy += 1;
          else if (posture.healthPosture === 'WATCHING') onlineWatching += 1;
          else if (posture.healthPosture === 'HEALTHY') onlineHealthy += 1;
          else unknown += 1;

          const multi = device.capabilities.endpointHealth;
          if (multi && multi.assignedEmployeeId === (device.assignedUserId ?? null)) {
            for (const inc of multi.incidents || []) {
              if (inc.status === 'OPEN') {
                openIncidents += 1;
                if (inc.severity === 'CRITICAL') criticalOpenIncidents += 1;
                bySignal[inc.signal] = (bySignal[inc.signal] || 0) + 1;
              }
            }
          }
        }

        sendJson(res, 200, {
          monitoringEnabled: monPolicy.enabled || Boolean(endpointHealthPolicy()),
          telemetryIntervalMs: monPolicy.enabled ? monPolicy.telemetryIntervalMs : null,
          totalDevices: visibleDevices.length,
          onlineHealthy,
          onlineWatching,
          onlineUnhealthy,
          offline,
          unknown,
          openIncidents,
          criticalOpenIncidents,
          bySignal,
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/device-health') {
        const state = store.getState();
        const policy = terminalService.getPolicy(state);
        const monitoring = endpointHealthPolicy();
        const monPolicy = proactiveMonitoringPolicy();
        const items = (state.managedDevices || []).filter(device =>
          canUserViewDeviceHealth(currentUser, device)
        ).map(device => {
          const view = terminalService.sanitizeDeviceForViewer(device, policy);
          const health = device.capabilities.storageHealth;
          const sample = health?.employeeId === device.assignedUserId ? health : undefined;
          const fresh = sample && monitoring && Date.now() - sample.receivedAt <= monitoring.intervalMs * 2.5;
          const multiRaw = device.capabilities.endpointHealth;
          const multi = multiRaw && multiRaw.assignedEmployeeId === (device.assignedUserId ?? null) ? multiRaw : undefined;
          const posture = computeDeviceHealthPosture(device, view.status, policy, monPolicy);
          const proactiveIncidents = (multi?.incidents || []).slice(0, 20).map(inc => {
            const safeFix = safeFixForViewer(state, currentUser, device, inc);
            return { ...formatIncidentForViewer(inc, currentUser), ...(safeFix ? { safeFix } : {}) };
          });
          const hasOpenMulti = proactiveIncidents.some(inc => inc.status === 'OPEN');
          const hasRecoveredMulti = !hasOpenMulti && proactiveIncidents.some(inc => inc.status === 'RECOVERED');

          const legacyStatus = view.status !== 'ONLINE' ? view.status :
            !fresh || sample?.freePercent == null || device.emergencyStopped || policy.emergencyStopActive ? 'UNKNOWN' :
            sample.incident && !sample.incident.recoveredAt ? 'ACTIONABLE' :
            sample.lowCount ? 'WATCHING' : sample.incident?.recoveredAt ? 'RECOVERED' : 'HEALTHY';

          const status =
            view.status !== 'ONLINE' || device.emergencyStopped || policy.emergencyStopActive
              ? legacyStatus
              : legacyStatus === 'ACTIONABLE' || hasOpenMulti || posture.healthPosture === 'UNHEALTHY'
                ? 'ACTIONABLE'
                : legacyStatus === 'WATCHING' || posture.healthPosture === 'WATCHING'
                  ? 'WATCHING'
                  : legacyStatus === 'RECOVERED' || (legacyStatus === 'UNKNOWN' && hasRecoveredMulti && posture.telemetryFresh)
                    ? 'RECOVERED'
                    : legacyStatus === 'HEALTHY' || posture.healthPosture === 'HEALTHY'
                      ? 'HEALTHY'
                      : 'UNKNOWN';

          const lastObservedMs = Math.max(
            sample?.receivedAt ?? 0,
            multi?.lastReceivedAtMs ?? 0
          );

          return {
            deviceId: device.id,
            hostname: device.hostname,
            platform: device.platform,
            osVersion: device.osVersion,
            agentVersion: device.agentVersion,
            sbuId: device.sbuId,
            assignedUserId: device.assignedUserId,
            displayName: device.displayName,
            status,
            connectivity: posture.connectivity,
            healthPosture: posture.healthPosture,
            lastHeartbeatAt: device.lastHeartbeatAt,
            lastObservedAt: lastObservedMs > 0 ? new Date(lastObservedMs).toISOString() : null,
            signals: sanitizeSignalsForViewer(multi, currentUser),
            ...(device.assignedUserId === currentUser.id && device.sbuId === currentUser.sbuId && !policy.emergencyStopActive
              ? { rootCause: gatherDeviceScans([device], currentUser).scans[0] ?? null } : {}),
            proactiveIncidents,
            incident: sample?.incident ? {
              id: sample.incident.id, openedAt: sample.incident.openedAt, recoveredAt: sample.incident.recoveredAt,
              investigation: investigationView(sample.incident.investigation, sample.incident.openedAt, view.status === 'ONLINE'),
              diagnosisAvailable: Boolean(sample.incident.investigation?.candidate),
              ...(currentUser.roleName !== 'EMPLOYEE' && sample.incident.investigation ? {
                findings: sample.incident.investigation.findings,
                candidate: sample.incident.investigation.candidate,
                jobIds: sample.incident.investigation.jobIds,
                routing: sample.incident.investigation.routing,
                acknowledgedAt: sample.incident.investigation.acknowledgedAt,
              } : {}),
              repair: repairView(sample.incident.investigation?.repair, state, currentUser),
              ...(currentUser.roleName !== 'EMPLOYEE' ? { latestManifest: latestManifestView(state, device.id) } : {}),
            } : null,
          };
        });
        sendJson(res, 200, { monitoringEnabled: Boolean(monitoring) || monPolicy.enabled, items });
        return;
      }

      if (method === 'GET' && pathname === '/api/notifications') {
        if (store.notificationFeed) {
          sendJson(res, 200, await store.notificationFeed(currentUser));
          return;
        }
        const state = store.getState();
        const items =
          currentUser.roleName === 'IT_ADMIN' || currentUser.roleName === 'CTO'
            ? state.notifications.filter(n => n.channel !== 'IN_APP_ONLY' || n.ticketId !== null || n.recipientId === currentUser.id).slice(0, 50)
            : state.notifications.filter((n) => n.recipientId === currentUser.id);
        sendJson(res, 200, {
          items,
          deliveredTransportCount: emailTransport.getDeliveredMessages().filter(message => ['IT_ADMIN', 'CTO'].includes(currentUser.roleName) || message.to.toLowerCase() === currentUser.email.toLowerCase()).length,
        });
        return;
      }

      const notificationRead = pathname.match(/^\/api\/notifications\/([^/]+)\/read$/);
      if (method === 'POST' && notificationRead) {
        const id = decodeURIComponent(notificationRead[1]);
        const notification = store.getState().notifications.find(row => row.id === id && row.recipientId === currentUser.id);
        if (!notification) {
          sendError(res, 404, 'NOTIFICATION_NOT_FOUND', 'Notification not found.');
          return;
        }
        notification.readAt ??= new Date().toISOString();
        store.persist();
        sendJson(res, 200, { notification });
        return;
      }

      if (method === 'GET' && pathname === '/api/analytics/summary') {
        if (store.ticketAnalytics) {
          sendJson(res, 200, await store.ticketAnalytics(currentUser));
          return;
        }

        const state = store.getState();
        const visibleTickets = state.tickets.filter((t) => canAccessTicket(currentUser, t));
        const byStatus: Record<string, number> = {};
        const bySbu: Record<string, number> = {};
        for (const t of visibleTickets) {
          byStatus[t.status] = (byStatus[t.status] || 0) + 1;
          const sbu = state.sbus.find((s) => s.id === t.sbuId)?.code || 'UNKNOWN';
          bySbu[sbu] = (bySbu[sbu] || 0) + 1;
        }

        sendJson(res, 200, {
          totalAccessibleTickets: visibleTickets.length,
          aiResolvedPendingConfirmation: visibleTickets.filter((t) => t.status === 'RESOLVED_PENDING_CONFIRMATION').length,
          assignedToIT: visibleTickets.filter((t) => t.status === 'ASSIGNED_TO_IT' || t.status === 'IN_PROGRESS').length,
          escalatedToCTO: visibleTickets.filter((t) => t.status === 'ESCALATED_TO_CTO').length,
          pendingApprovals: state.approvals.filter((a) => a.status === 'PENDING' && visibleTickets.some(t => t.id === a.ticketId)).length,
          byStatus,
          bySbu,
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/reports/summary') {
        if (!['IT_ADMIN', 'CTO'].includes(currentUser.roleName)) {
          sendError(res, 403, 'FORBIDDEN', 'Reporting is restricted to IT Administrators and the CTO.');
          return;
        }
        const state = store.getState();
        const now = Date.now();
        const tickets = state.tickets.filter((ticket) => currentUser.roleName === 'CTO' || ticket.sbuId === currentUser.sbuId);
        const ticketIds = new Set(tickets.map((ticket) => ticket.id));
        const slaBreaches = tickets.filter((ticket) => {
          const resolutionDue = Date.parse(ticket.slaResolutionDueAt || ticket.slaDueAt);
          return ticket.slaBreached || (now > resolutionDue && !['CLOSED', 'RESOLVED_PENDING_CONFIRMATION'].includes(ticket.status));
        }).length;
        const assets = state.assets.filter((asset) => currentUser.roleName === 'CTO' || asset.sbuId === currentUser.sbuId);
        sendJson(res, 200, {
          ticketTotal: tickets.length,
          openTickets: tickets.filter((ticket) => ticket.status !== 'CLOSED').length,
          escalatedTickets: tickets.filter((ticket) => ticket.status === 'ESCALATED_TO_CTO').length,
          slaBreaches,
          pendingApprovals: state.approvals.filter((approval) => approval.status === 'PENDING' && ticketIds.has(approval.ticketId)).length,
          assetTotal: assets.length,
          assignedAssets: assets.filter((asset) => asset.assignedUserId).length,
          maintenanceAssets: assets.filter((asset) => asset.status === 'MAINTENANCE').length,
          retiredAssets: assets.filter((asset) => asset.status === 'RETIRED').length,
          resolutionAttribution: resolutionAttribution(tickets,state.ticketEvents,state.auditLogs),
          attachmentCount: (state.ticketAttachments || []).filter((attachment) => ticketIds.has(attachment.ticketId)).length,
          generatedAt: new Date().toISOString(),
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/integrations/diagnostics') {
        if (!['IT_ADMIN', 'CTO'].includes(currentUser.roleName)) {
          sendError(res, 403, 'FORBIDDEN', 'Only IT Administrators and the CTO may inspect integration diagnostics.');
          return;
        }
        // Offline configuration check only: no identity, directory or mail server is contacted.
        const localAvailable = aiRuntime.localModelAvailable?.();
        sendJson(res, 200, { checkedAt: new Date().toISOString(), network: 'not-contacted',
          aiProviderMode: aiProviderStatus(aiConfig, process.env, localAvailable), findings: integrationDiagnostics(process.env, localAvailable) });
        return;
      }

      if (method === 'GET' && pathname === '/api/analytics/ai') {
        if (!['IT_ADMIN', 'CTO'].includes(currentUser.roleName)) {
          sendError(res, 403, 'FORBIDDEN', 'Only IT Administrators and the CTO may view AI reliability totals.');
          return;
        }
        const state = store.getState();
        sendJson(res, 200, aiReliabilityTotals(state.auditLogs, currentUser.sbuId));
        return;
      }

      if (method === 'GET' && pathname === '/api/audit-logs') {
        if (!['IT_ADMIN', 'CTO'].includes(currentUser.roleName)) {
          sendError(res, 403, 'FORBIDDEN', 'Only IT Administrators and the CTO may inspect security audit logs.');
          return;
        }
        const state = store.getState();
        sendJson(res, 200, { items: state.auditLogs.filter(row =>
          row.sbuId === currentUser.sbuId || (!row.action.startsWith('PROACTIVE_') &&
            !row.action.startsWith('ENDPOINT_STORAGE_') && !(state.terminalExecutionJobs ?? []).some(job =>
              job.id === row.resourceId && (isProactiveJob(job) || isCorporateCommand(job.commandId, job.commandVersion))))).slice(0, 100) });
        return;
      }

      // ======================================================================
      // 8. ACTIVE DIRECTORY READ-ONLY LOOKUP & CONNECTOR STATUS
      // ======================================================================
      if (method==='GET' && /^\/api\/live-enterprise\/(directory|mail|files)$/.test(pathname)) {
        const service=pathname.split('/').at(-1) as 'directory'|'mail'|'files';
        const employee=livingEmployee(currentUser.id,currentUser.email);
        if (!soccRecovery || !employee || currentUser.roleName!=='EMPLOYEE') {
          sendError(res,403,'SOCC_PROBE_DENIED','The live check is unavailable for this account.');
          return;
        }
        const evidence=await soccRecovery.enterprise(service,employee).catch(()=>null);
        if (!evidence) sendError(res,503,'SOCC_PROBE_UNAVAILABLE','The service check is temporarily unavailable.');
        else sendJson(res,200,evidence);
        return;
      }

      if (method === 'GET' && pathname === '/api/connectors/ad/lookup') {
        if (!['IT_ADMIN', 'CTO'].includes(currentUser.roleName)) {
          sendError(res, 403, 'FORBIDDEN', 'Only IT Administrators and the CTO may query directory records.');
          return;
        }
        const email = parsedUrl.searchParams.get('email') || '';
        const record = await adAdapter.lookupUserByEmail(email);
        const groups = record ? await adAdapter.lookupGroupsForUser(email) : [];
        sendJson(res, 200, { provider: adAdapter.providerName, record, groups });
        return;
      }

      // ======================================================================
      // 9. TERMINAL & AUTOMATION EXECUTION MANAGEMENT (IT_ADMIN & CTO ONLY)
      // ======================================================================
      if (pathname.startsWith('/api/terminal/')) {
        if (!['IT_ADMIN', 'CTO'].includes(currentUser.roleName)) {
          recordAudit({
            actor: currentUser,
            action: 'UNAUTHORIZED_TERMINAL_ACCESS_BLOCKED',
            resource: 'TerminalExecution',
            ipAddress: clientIp,
            details: { method, pathname, role: currentUser.roleName },
          });
          sendError(res, 403, 'TERMINAL_FORBIDDEN', 'Terminal & Automation access is restricted exclusively to authorized IT Administrators and the CTO.');
          return;
        }

        const state = store.getState();
        const termPolicy = terminalService.getPolicy(state);

        if (method === 'GET' && pathname === '/api/terminal/policy') {
          sendJson(res, 200, { policy: termPolicy });
          return;
        }

        if (method === 'GET' && pathname === '/api/terminal/commands') {
          const includeDisabled = parsedUrl.searchParams.get('includeDisabled') === 'true';
          const platformFilter = parsedUrl.searchParams.get('platform');
          let items = terminalService.getCatalogue(includeDisabled);
          if (platformFilter && ['windows', 'linux', 'macos'].includes(platformFilter)) {
            items = items.filter(c => c.supportedPlatforms.includes(platformFilter as 'windows' | 'linux' | 'macos'));
          }
          sendJson(res, 200, { items });
          return;
        }

        if (method === 'GET' && pathname === '/api/terminal/devices') {
          const devices = (state.managedDevices || []).map(d => {
            const view = terminalService.sanitizeDeviceForViewer(d, termPolicy);
            const sbu = state.sbus.find(s => s.id === d.sbuId);
            const assigned = d.assignedUserId ? state.users.find(u => u.id === d.assignedUserId) : null;
            return {
              ...view,
              sbuCode: sbu?.code || '',
              assignedUserEmail: assigned?.email || null,
              assignedUserName: assigned?.displayName || null,
            };
          });
          sendJson(res, 200, { items: devices, policy: termPolicy });
          return;
        }

        // Milestone 9B: owner-approved autonomous repair authorization (cleanup pilot)
        if (pathname.startsWith('/api/terminal/autonomous-authorizations')) {
          try {
            if (method === 'GET' && pathname === '/api/terminal/autonomous-authorizations') {
              sendJson(res, 200, { items: state.terminalAutonomousAuthorizations || [] });
              return;
            }
            if (method === 'POST' && pathname === '/api/terminal/autonomous-authorizations') {
              const body = await readBody(req);
              const created = terminalService.requestAutonomousAuthorization(state, currentUser, {
                deviceId: String(body.deviceId || ''),
                windowStartsAt: String(body.windowStartsAt || ''),
                windowEndsAt: String(body.windowEndsAt || ''),
                maxExecutions: body.maxExecutions === undefined ? undefined : Number(body.maxExecutions),
                maxDryRuns: body.maxDryRuns === undefined ? undefined : Number(body.maxDryRuns),
                maxFilesPerExecution: body.maxFilesPerExecution === undefined ? undefined : Number(body.maxFilesPerExecution),
                maxBytesPerExecution: body.maxBytesPerExecution === undefined ? undefined : Number(body.maxBytesPerExecution),
                maxFilesTotal: body.maxFilesTotal === undefined ? undefined : Number(body.maxFilesTotal),
                maxBytesTotal: body.maxBytesTotal === undefined ? undefined : Number(body.maxBytesTotal),
                minAgeSeconds: Number(body.minAgeSeconds),
                requiredFreeBytes: Number(body.requiredFreeBytes ?? 0),
                bootAttestation: (body.bootAttestation && typeof body.bootAttestation === 'object' ? body.bootAttestation : {}) as { bootId: string; initramfsSha256: string; certFingerprint: string },
                justification: String(body.justification || ''),
              });
              store.persist();
              recordAudit({
                actor: currentUser, action: 'AUTONOMOUS_AUTHORIZATION_REQUESTED', resource: 'TerminalAutonomousAuthorization',
                resourceId: created.authorization.id, sbuId: created.authorization.terms.sbuId, ipAddress: clientIp,
                details: { approvalId: created.approval.id, termsHash: created.authorization.termsHash, deviceId: created.authorization.terms.deviceId,
                  windowStartsAt: created.authorization.terms.windowStartsAt, windowEndsAt: created.authorization.terms.windowEndsAt },
              });
              sendJson(res, 201, created);
              return;
            }
            const autonomousMatch = pathname.match(/^\/api\/terminal\/autonomous-authorizations\/(autoauth-[0-9a-f-]{36})\/(revoke|run)$/);
            if (method === 'POST' && autonomousMatch) {
              const body = await readBody(req);
              if (autonomousMatch[2] === 'revoke') {
                const revoked = terminalService.revokeAutonomousAuthorization(state, currentUser, autonomousMatch[1], String(body.reason || ''));
                store.persist();
                recordAudit({ actor: currentUser, action: 'AUTONOMOUS_AUTHORIZATION_REVOKED', resource: 'TerminalAutonomousAuthorization',
                  resourceId: revoked.id, sbuId: revoked.terms.sbuId, ipAddress: clientIp, details: { reason: revoked.revokedReason, generation: revoked.generation } });
                sendJson(res, 200, { authorization: revoked });
                return;
              }
              const started = terminalService.startAutonomousRepair(state, currentUser, { authorizationId: autonomousMatch[1], ticketId: String(body.ticketId || '') });
              store.persist();
              recordAudit({ actor: currentUser, action: 'AUTONOMOUS_REPAIR_STARTED', resource: 'TerminalExecutionJob',
                resourceId: started.job.id, sbuId: started.authorization.terms.sbuId, ipAddress: clientIp,
                details: { authorizationId: started.authorization.id, ticketId: started.ticketId, mode: 'dry_run' } });
              const { dispatchedEnvelope: _env, ...safeJob } = started.job;
              sendJson(res, 201, { authorization: started.authorization, job: safeJob });
              return;
            }
          } catch (err) {
            const status = (err as { httpStatus?: number }).httpStatus;
            const code = (err as { errorCode?: string }).errorCode;
            if (status && code && err instanceof Error) {
              recordAudit({ actor: currentUser, action: 'AUTONOMOUS_REQUEST_REJECTED', resource: 'TerminalAutonomousAuthorization',
                ipAddress: clientIp, details: { method, pathname, code, reason: err.message } });
              sendError(res, status, code, err.message);
              return;
            }
            throw err;
          }
        }

        if (method === 'POST' && pathname === '/api/terminal/devices/enrollment-tokens') {
          const body = await readBody(req);
          const apiBaseUrl = agentApiBaseUrl(process.env);
          const issued = terminalService.issueEnrollmentToken(state, currentUser, {
            expectedHostname: String(body.expectedHostname || ''),
            platform: body.platform as 'windows' | 'linux' | 'macos',
            sbuId: typeof body.sbuId === 'string' && body.sbuId ? body.sbuId : undefined,
            assignedUserId: typeof body.assignedUserId === 'string' && body.assignedUserId ? body.assignedUserId : null,
            assetId: typeof body.assetId === 'string' && body.assetId ? body.assetId : null,
            ttlMinutes: body.ttlMinutes !== undefined ? Number(body.ttlMinutes) : 30,
          });
          store.persist();
          recordAudit({
            actor: currentUser,
            action: 'DEVICE_ENROLLMENT_TOKEN_ISSUED',
            resource: 'DeviceEnrollmentToken',
            resourceId: issued.record.id,
            ipAddress: clientIp,
            details: { expectedHostname: issued.record.expectedHostname, platform: issued.record.platform, sbuId: issued.record.sbuId },
          });
          const launch = enrollmentLaunchCommand({
            platform: issued.record.platform,
            apiBaseUrl,
            hostname: issued.record.expectedHostname,
            enrollmentToken: issued.enrollmentToken,
          });
          sendJson(res, 201, {
            enrollmentToken: issued.enrollmentToken,
            tokenRecord: {
              id: issued.record.id,
              expectedHostname: issued.record.expectedHostname,
              platform: issued.record.platform,
              sbuId: issued.record.sbuId,
              expiresAt: issued.record.expiresAt,
            },
            launch,
          });
          return;
        }

        const revokeDeviceMatch = pathname.match(/^\/api\/terminal\/devices\/([^/]+)\/revoke$/);
        if (method === 'POST' && revokeDeviceMatch) {
          const deviceId = decodeURIComponent(revokeDeviceMatch[1]);
          const body = await readBody(req);
          const revoked = terminalService.revokeDevice(state, deviceId, typeof body.reason === 'string' ? body.reason : 'Revoked by administrator');
          store.persist();
          recordAudit({
            actor: currentUser,
            action: 'DEVICE_REVOKED',
            resource: 'ManagedDevice',
            resourceId: revoked.id,
            sbuId: revoked.sbuId,
            ipAddress: clientIp,
            details: { hostname: revoked.hostname, reason: revoked.revokedReason },
          });
          sendJson(res, 200, { device: terminalService.sanitizeDeviceForViewer(revoked, termPolicy) });
          return;
        }

        if (method === 'GET' && pathname === '/api/terminal/executions') {
          const deviceFilter = parsedUrl.searchParams.get('deviceId');
          const ticketFilter = parsedUrl.searchParams.get('ticketId');
          const items = (state.terminalExecutionJobs || [])
            .filter(j => {
              if ((isProactiveJob(j) || isCorporateCommand(j.commandId, j.commandVersion)) && j.sbuId !== currentUser.sbuId) return false;
              if (deviceFilter && j.deviceId !== deviceFilter) return false;
              if (ticketFilter && j.ticketId !== ticketFilter) return false;
              return true;
            })
            .slice(0, 100)
            .map(j => {
              const dev = (state.managedDevices || []).find(d => d.id === j.deviceId);
              const app = j.approvalId ? state.approvals.find(a => a.id === j.approvalId) : null;
              const { dispatchedEnvelope: _env, ...safeJob } = j;
              return {
                ...safeJob,
                deviceHostname: dev?.hostname || 'Unknown',
                devicePlatform: dev?.platform || 'unknown',
                approvalStatus: app?.status || null,
              };
            });
          sendJson(res, 200, { items });
          return;
        }

        // Incident repair workflow: read-only manifest dry run, then an incident-bound repair request that
        // goes through the central policy and an independent approver. No other route can satisfy the binding.
        const incidentAction = /^\/api\/terminal\/incidents\/([A-Za-z0-9-]{1,80})\/(cleanup-manifest|repair-request)$/.exec(pathname);
        if (method === 'POST' && incidentAction) {
          const device = (state.managedDevices ?? []).find(item => item.sbuId === currentUser.sbuId &&
            item.capabilities.storageHealth?.incident?.id === incidentAction[1] && !item.capabilities.storageHealth.incident.recoveredAt);
          const investigation = device?.capabilities.storageHealth?.incident?.investigation;
          if (!['IT_ADMIN', 'CTO'].includes(currentUser.roleName) || !device || !investigation?.candidate) {
            sendError(res, 404, 'INCIDENT_NOT_FOUND', 'No open diagnosed incident with that id in your unit.'); return;
          }
          const body = await readBody(req);
          try {
            if (incidentAction[2] === 'cleanup-manifest') {
              const created = terminalService.createExecutionJob(state, currentUser, {
                idempotencyKey: `manifest:${incidentAction[1]}:${crypto.randomUUID()}`, deviceId: device.id,
                commandId: BOUNDED_CLEANUP.manifestCommandId, commandVersion: BOUNDED_CLEANUP.manifestVersion, parameters: { tempScope: 'aiit-agent-cache' },
                executionMode: 'MODE_B_IT_CONTROLLED', justification: 'Read-only cleanup manifest for incident review.',
              });
              store.persist();
              recordAudit({ actor: currentUser, action: 'REPAIR_MANIFEST_REQUESTED', resource: 'TerminalExecutionJob', resourceId: created.job.id,
                sbuId: device.sbuId, ipAddress: clientIp, details: { incidentId: incidentAction[1], deviceId: device.id } });
              sendJson(res, 201, { jobId: created.job.id, status: created.job.status });
              return;
            }
            if (investigation.repair && !['CANCELLED', 'APPROVAL_EXPIRED'].includes(investigation.repair.state)) {
              sendError(res, 409, 'REPAIR_ALREADY_REQUESTED', 'This incident already has a repair in progress or completed; reconcile it first.'); return;
            }
            const manifestDigest = typeof body.manifestDigest === 'string' ? body.manifestDigest : '';
            const justification = typeof body.justification === 'string' ? body.justification.trim().slice(0, 500) : '';
            if (!justification) { sendError(res, 400, 'VALIDATION_ERROR', 'Justification is required.'); return; }
            const created = terminalService.createExecutionJob(state, currentUser, {
              idempotencyKey: `incident-repair:${incidentAction[1]}:${crypto.randomUUID()}`,
              deviceId: device.id, commandId: BOUNDED_CLEANUP.commandId, commandVersion: BOUNDED_CLEANUP.version,
              parameters: { tempScope: 'aiit-agent-cache', manifestDigest }, executionMode: 'MODE_B_IT_CONTROLLED',
              incidentId: incidentAction[1], justification,
            });
            const manifestJobId = (created.approval?.actionParams as { manifestJobId?: string } | undefined)?.manifestJobId;
            const manifestJob = (state.terminalExecutionJobs ?? []).find(item => item.id === manifestJobId);
            const report = manifestJob ? parseCleanupReport(manifestJob.stdoutPreview) : null;
            const before = report?.before as { freeBytes?: number; totalBytes?: number } | undefined;
            const stamp = new Date().toISOString();
            investigation.repair = {
              state: 'AWAITING_APPROVAL', jobId: created.job.id, approvalId: created.approval?.id ?? null,
              commandId: created.job.commandId, commandVersion: created.job.commandVersion, manifestDigest,
              manifestFiles: Number(report?.files ?? 0), manifestBytes: Number(report?.bytes ?? 0),
              requestedById: currentUser.id, requestedAt: stamp, history: [{ state: 'AWAITING_APPROVAL', at: stamp }],
              verificationJobIds: [],
              ...(before && typeof before.freeBytes === 'number' && typeof before.totalBytes === 'number'
                ? { before: { freeBytes: before.freeBytes, totalBytes: before.totalBytes } } : {}),
            };
            store.persist();
            recordAudit({ actor: currentUser, action: 'REPAIR_REQUESTED', resource: 'TerminalExecutionJob', resourceId: created.job.id,
              sbuId: device.sbuId, ipAddress: clientIp, details: { incidentId: incidentAction[1], approvalId: created.approval?.id ?? null,
                requiredRole: created.approval?.requiredRole ?? null, commandVersion: created.job.commandVersion, manifestDigest } });
            sendJson(res, 201, { jobId: created.job.id, approvalId: created.approval?.id ?? null,
              requiredRole: created.approval?.requiredRole ?? null, expiresAt: created.approval?.expiresAt ?? null, state: investigation.repair.state });
          } catch (err) {
            const status = (err as { httpStatus?: number }).httpStatus;
            if (!status) throw err;
            recordAudit({ actor: currentUser, action: 'REPAIR_REQUEST_DENIED', resource: 'ManagedDevice', resourceId: device.id,
              sbuId: device.sbuId, ipAddress: clientIp, details: { incidentId: incidentAction[1], code: (err as { errorCode?: string }).errorCode } });
            store.persist();
            sendError(res, status, (err as { errorCode?: string }).errorCode ?? 'REPAIR_DENIED', (err as Error).message);
          }
          return;
        }

        if (method === 'POST' && pathname === '/api/terminal/executions') {
          const body = await readBody(req);
          if (String(body.idempotencyKey ?? '').trim().startsWith('health-storage:')) {
            sendError(res, 403, 'RESERVED_IDEMPOTENCY_KEY', 'This execution key belongs to the managed health scheduler.');
            return;
          }
          try {
            const created = terminalService.createExecutionJob(state, currentUser, {
              idempotencyKey: typeof body.idempotencyKey === 'string' ? body.idempotencyKey : (typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'] : ''),
              deviceId: String(body.deviceId || ''),
              commandId: String(body.commandId || ''),
              commandVersion: typeof body.commandVersion === 'string' ? body.commandVersion : undefined,
              parameters: (body.parameters && typeof body.parameters === 'object' && !Array.isArray(body.parameters) ? body.parameters : {}) as Record<string, unknown>,
              executionMode: (body.executionMode as 'MODE_A_AI_AUTOMATIC' | 'MODE_B_IT_CONTROLLED' | 'MODE_C_RESTRICTED_MAINTENANCE') || 'MODE_B_IT_CONTROLLED',
              ticketId: typeof body.ticketId === 'string' && body.ticketId ? body.ticketId : null,
              approvalId: typeof body.approvalId === 'string' && body.approvalId ? body.approvalId : null,
              justification: typeof body.justification === 'string' ? body.justification : undefined,
            });
            store.persist();
            if (!created.idempotentReplay) {
              recordAudit({
                actor: currentUser,
                action: created.job.status === 'AWAITING_APPROVAL' ? 'TERMINAL_EXECUTION_APPROVAL_REQUESTED' : 'TERMINAL_EXECUTION_CREATED',
                resource: 'TerminalExecutionJob',
                resourceId: created.job.id,
                sbuId: created.job.sbuId,
                ipAddress: clientIp,
                details: {
                  deviceId: created.job.deviceId,
                  commandId: created.job.commandId,
                  executionMode: created.job.executionMode,
                  riskLevel: created.job.riskLevel,
                  status: created.job.status,
                  approvalId: created.job.approvalId,
                },
              });
            }
            const { dispatchedEnvelope: _env, ...safeJob } = created.job;
            sendJson(res, created.idempotentReplay ? 200 : 201, {
              job: safeJob,
              approval: created.approval || null,
              idempotentReplay: created.idempotentReplay,
            });
          } catch (err) {
            const status = (err as { httpStatus?: number }).httpStatus;
            const code = (err as { errorCode?: string }).errorCode;
            recordAudit({
              actor: currentUser,
              action: 'TERMINAL_EXECUTION_REJECTED',
              resource: 'TerminalExecutionJob',
              ipAddress: clientIp,
              details: {
                deviceId: body.deviceId || null,
                commandId: body.commandId || null,
                code: code || 'VALIDATION_ERROR',
                reason: err instanceof Error ? err.message : 'Rejected',
              },
            });
            if (status && code && err instanceof Error) {
              sendError(res, status, code, err.message);
              return;
            }
            throw err;
          }
          return;
        }

        const execDetailMatch = pathname.match(/^\/api\/terminal\/executions\/([^/]+)(?:\/([^/]+))?$/);
        if (execDetailMatch) {
          const jobId = decodeURIComponent(execDetailMatch[1]);
          const sub = execDetailMatch[2] || null;
          const job = (state.terminalExecutionJobs || []).find(j => j.id === jobId);
          if (!job || ((isProactiveJob(job) || isCorporateCommand(job.commandId, job.commandVersion)) && job.sbuId !== currentUser.sbuId)) {
            sendError(res, 404, 'JOB_NOT_FOUND', 'Terminal execution job not found.');
            return;
          }
          // Enforce device scope if deviceId query guard is passed (prevents cross-device confusion)
          const expectedDevice = parsedUrl.searchParams.get('deviceId');
          if (expectedDevice && expectedDevice !== job.deviceId) {
            recordAudit({
              actor: currentUser,
              action: 'CROSS_DEVICE_OUTPUT_ACCESS_BLOCKED',
              resource: 'TerminalExecutionJob',
              resourceId: job.id,
              ipAddress: clientIp,
              details: { requestedDeviceId: expectedDevice, actualDeviceId: job.deviceId },
            });
            sendError(res, 403, 'CROSS_DEVICE_MISMATCH', 'Execution job belongs to a different managed device.');
            return;
          }

          if (method === 'GET' && !sub) {
            const dev = (state.managedDevices || []).find(d => d.id === job.deviceId);
            const app = job.approvalId ? state.approvals.find(a => a.id === job.approvalId) : null;
            const { dispatchedEnvelope: _env, ...safeJob } = job;
            sendJson(res, 200, {
              job: {
                ...safeJob,
                deviceHostname: dev?.hostname || 'Unknown',
                devicePlatform: dev?.platform || 'unknown',
                approvalStatus: app?.status || null,
              },
              chunks: terminalService.getBufferedChunks(job.id),
            });
            return;
          }

          if (method === 'POST' && sub === 'cancel') {
            const cancelled = terminalService.cancelJob(state, currentUser, job.id);
            store.persist();
            recordAudit({
              actor: currentUser,
              action: 'TERMINAL_EXECUTION_CANCELLED',
              resource: 'TerminalExecutionJob',
              resourceId: cancelled.id,
              sbuId: cancelled.sbuId,
              ipAddress: clientIp,
              details: { deviceId: cancelled.deviceId, commandId: cancelled.commandId, rollbackStatus: cancelled.rollbackStatus },
            });
            const { dispatchedEnvelope: _env, ...safeJob } = cancelled;
            sendJson(res, 200, { job: safeJob });
            return;
          }
        }

        if (method === 'POST' && pathname === '/api/terminal/ai/storage-advisory') {
          const body = await readBody(req);
          const advisory = terminalService.assessStorageEvidence(state, String(body.ticketId || ''));
          sendJson(res, 200, { advisory });
          return;
        }

        if (method === 'POST' && pathname === '/api/terminal/ai/troubleshoot') {
          const body = await readBody(req);
          const ticketId = String(body.ticketId || '');
          const autoExecute = Boolean(body.autoExecute);
          const plan = terminalService.selectApprovedRunbooksForTicket(state, ticketId, aiOrchestrator);

          let createdJob = null;
          let createdApproval = null;
          if (autoExecute && plan.matchedDevice && plan.recommendedDiagnostic && plan.canAutoExecuteDiagnostic) {
            const execRes = terminalService.createExecutionJob(state, currentUser, {
              idempotencyKey: `ai-diag-${plan.ticketId}-${Date.now()}`,
              deviceId: plan.matchedDevice.id,
              commandId: plan.recommendedDiagnostic.commandId,
              parameters: plan.recommendedDiagnostic.parameters,
              executionMode: 'MODE_A_AI_AUTOMATIC',
              ticketId: plan.ticketId,
              justification: `AI autonomous low-risk diagnostic for ticket ${plan.ticketId}: ${plan.recommendedDiagnostic.rationale}`,
            });
            const { dispatchedEnvelope: _env, ...safeJob } = execRes.job;
            createdJob = safeJob;
            createdApproval = execRes.approval || null;
            store.persist();
            recordAudit({
              actor: currentUser,
              action: 'AI_TERMINAL_DIAGNOSTIC_DISPATCHED',
              resource: 'TerminalExecutionJob',
              resourceId: execRes.job.id,
              sbuId: execRes.job.sbuId,
              ipAddress: clientIp,
              details: { ticketId: plan.ticketId, deviceId: plan.matchedDevice.id, commandId: plan.recommendedDiagnostic.commandId },
            });
          } else if (autoExecute && (!plan.matchedDevice || plan.escalationRecommended)) {
            const ticket = state.tickets.find(t => t.id === plan.ticketId);
            if (ticket && !['CLOSED', 'ESCALATED_TO_CTO', 'ASSIGNED_TO_IT', 'IN_PROGRESS'].includes(ticket.status)) {
              const prev = ticket.status;
              ticket.status = 'ASSIGNED_TO_IT';
              ticket.escalationReason = plan.explanation;
              ticket.updatedAt = new Date().toISOString();
              state.ticketEvents.push({
                id: crypto.randomUUID(),
                ticketId: ticket.id,
                actorId: currentUser.id,
                actorName: 'AIIT Autonomous Execution Engine',
                eventType: 'AI_TERMINAL_ESCALATED_TO_IT',
                fromStatus: prev,
                toStatus: 'ASSIGNED_TO_IT',
                metadata: { reason: plan.explanation },
                createdAt: ticket.updatedAt,
              });
              store.persist();
            }
          }

          const storageAdvisory = terminalService.assessStorageEvidence(state, plan.ticketId);
          sendJson(res, 200, { plan, job: createdJob, approval: createdApproval, storageAdvisory });
          return;
        }

        if (method === 'POST' && pathname === '/api/terminal/emergency-stop') {
          const body = await readBody(req);
          const active = Boolean(body.active);
          const reason = typeof body.reason === 'string' ? body.reason : '';
          const deviceId = typeof body.deviceId === 'string' && body.deviceId ? body.deviceId : undefined;
          const result = terminalService.setEmergencyStop(state, currentUser, active, reason, deviceId);
          store.persist();
          recordAudit({
            actor: currentUser,
            action: active ? 'TERMINAL_EMERGENCY_STOP_ACTIVATED' : 'TERMINAL_EMERGENCY_STOP_CLEARED',
            resource: 'TerminalPolicy',
            resourceId: deviceId || 'global',
            ipAddress: clientIp,
            details: { active, reason, deviceId: deviceId || null, cancelledJobCount: result.cancelledJobIds.length },
          });
          sendJson(res, 200, result);
          return;
        }
      }

      sendError(res, 404, 'ROUTE_NOT_FOUND', `No endpoint matches ${method} ${pathname}`);
    } catch (err) {
      if (err instanceof SessionPersistenceError) {
        sendError(res, 503, 'PERSISTENCE_FAILURE', 'Session could not be established. Restart sign-in.');
        return;
      }
      if (err instanceof ValidationError) {
        sendError(res, 400, 'VALIDATION_ERROR', err.message, err.details);
        return;
      }
      if (pathname.endsWith('/reconciliation') && err && typeof err === 'object' && 'code' in err) {
        const databaseError = err as { code: string; meta?: { code?: string } };
        if (['P2034', 'P2002'].includes(databaseError.code) ||
            (databaseError.code === 'P2010' && ['40001', '40P01'].includes(databaseError.meta?.code ?? ''))) throw err;
      }
      logStructured('ERROR', 'UNHANDLED_API_ERROR', { requestId: requestIds.get(req) });
      sendError(res, 500, 'INTERNAL_SERVER_ERROR', 'An unexpected error occurred while processing the request.');
    }
  };

  // Attach body listeners before waiting for the local serial queue.
  const requestIds = new WeakMap<http.IncomingMessage, string>();
  let loginOperations = 0;
  let callbackOperations = 0;
  let exclusiveProbe = false;
  let tail: Promise<void> = Promise.resolve();
  const handleAdmittedRequest = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    const requestId = crypto.randomUUID();
    requestIds.set(req, requestId);
    res.setHeader('X-Request-Id', requestId);
    const method = req.method || 'GET';
    let rawTarget = req.url || '/';
    if (!rawTarget.startsWith('/') || rawTarget.startsWith('//') || rawTarget.includes('\\')) {
      sendError(res, 400, 'INVALID_REQUEST_TARGET', 'Invalid request target.');
      return;
    }
    if (rawTarget.startsWith(workstationApi + '/')) {
      const key = workstationKey();
      const audience = configuredOrigin(process.env.APP_PUBLIC_URL);
      const context = key && audience && req.headers.host === new URL(audience).host && !req.headers.authorization &&
        verifyWorkstationContext(key, 'session', audience, cookieValue(req.headers.cookie, workstationCookie));
      if (!context) {
        sendError(res, 403, 'WORKSTATION_CONTEXT_REQUIRED', 'Open IT Support from the assigned lab workstation.');
        return;
      }
      rawTarget = rawTarget.slice(workstationApi.length);
      const path = new URL(rawTarget, 'http://localhost').pathname;
      const canRead = method === 'GET' &&
        (/^\/api\/(health|auth\/(config|me|identities)|catalog|kb|assets|analytics\/summary|notifications|tickets)$/.test(path) ||
          /^\/api\/tickets\/[\w-]+(?:\/attachments)?$/.test(path));
      const canWrite = method === 'POST' &&
        (/^\/api\/(auth\/(login|logout|language)|tickets)$/.test(path) ||
          /^\/api\/(tickets\/[\w-]+\/(comments|transition|attachments)|notifications\/[\w-]+\/read)$/.test(path));
      if ((!canRead && !canWrite) || rawTarget.split('?')[0] !== path) {
        sendError(res, 403, 'WORKSTATION_ROUTE_DENIED', 'This operation is unavailable in the employee workstation.');
        return;
      }
      workstationRequests.set(req, context);
      req.url = rawTarget;
    }
    const pathname = new URL(rawTarget, 'http://localhost').pathname;
    if (method === 'GET' && pathname === '/api/live') {
      sendJson(res, 200, { status: 'ALIVE', storageMode: postgres ? 'postgres' : 'json', environment: process.env.NODE_ENV || 'unset' });
      return;
    }
    const body = consumeBody(req);
    body.catch(() => {});
    let clientIp: string;
    try { clientIp = ingress.resolve(req.socket?.remoteAddress, req.headers); }
    catch {
      sendError(res, 400, 'INVALID_INGRESS', 'Invalid client address or forwarding chain.');
      return;
    }
    if (method !== 'OPTIONS' && !(method === 'GET' && pathname === '/api/ready')) {
      let retry: number;
      try { retry = await checkAbuse(abuse, policy, clientIp, pathname); }
      catch {
        logStructured('WARN', 'ABUSE_STORE_UNAVAILABLE', { requestId });
        sendError(res, 503, 'PERSISTENCE_FAILURE', 'Request protection is temporarily unavailable.');
        return;
      }
      if (retry) {
        res.setHeader('Retry-After', String(retry));
        sendError(res, 429, 'RATE_LIMIT_EXCEEDED', 'Too many requests; please retry shortly.');
        return;
      }
    }
    let login: VerifiedLogin | undefined;
    const beginOidc = method === 'GET' && pathname === '/api/auth/oidc/login';
    const exchangeOidc = method === 'GET' && pathname === '/api/auth/oidc/callback' && (!req.headers.origin || req.headers.origin === enterpriseAuth?.publicUrl)
      ? enterpriseAuth : undefined;
    if (beginOidc || exchangeOidc) {
      if ((beginOidc ? loginOperations : callbackOperations) >= 4) {
        res.setHeader('Retry-After', '2');
        sendError(res, 429, 'OIDC_BUSY', 'Sign-in is busy. Please retry shortly.');
        return;
      }
      if (beginOidc) loginOperations++;
      else callbackOperations++;
      try {
        if (beginOidc) {
          await runRequest(req, res, clientIp);
          return;
        }
        if (exchangeOidc) {
          login = await exchangeOidc.exchange(new URL(rawTarget, exchangeOidc.publicUrl).href,
            cookieValue(req.headers.cookie, 'aiit_oidc_flow'));
        }
      } catch { /* The callback emits a generic failure without provider data. */ }
      finally {
        if (beginOidc) loginOperations--;
        else callbackOperations--;
      }
    }
    bodies.set(req, body);
    let done: (() => void) | undefined;
    const acquireSerialSlot = async () => {
      if (postgres) return;
      const previous = tail;
      tail = new Promise<void>(resolve => { done = resolve; });
      await previous;
    };
    if (pathname === '/api/infra/status' || pathname === '/api/infra/operations' || pathname === '/api/infra/dry-run' || pathname.startsWith('/api/infra/operations/')) {
      // Tier 2: authenticate in a rolled-back read, then run adapters with no transaction or serial slot held.
      let payload: Record<string, unknown>;
      try { payload = await body; } catch (err) {
        sendError(res, String(err).includes('1MB') ? 413 : 400, 'VALIDATION_ERROR', 'Invalid or oversized JSON request.');
        return;
      }
      if (!infraOriginAllowed(req, method)) { sendError(res, 403, 'ORIGIN_DENIED', 'A verified same-origin request is required.'); return; }
      const token = isDevelopmentAuthEnabled() ? extractSessionToken(req) : null;
      let actor = null as User | null;
      await acquireSerialSlot();
      try {
        await store.transaction(async () => {
          const user = await extractAuthenticatedUser(req);
          if (user && matchesWorkstation(user, req)) actor = user;
          return false; // read-only: roll back
        }, { pathname: '/api/infra/preflight', method: 'GET', developmentSessionDigest: postgres && token ? sessionDigest(token) : undefined });
      } catch {
        sendError(res, 503, 'PERSISTENCE_FAILURE', 'The request could not be authenticated right now.');
        return;
      } finally { done?.(); done = undefined; }
      await handleInfra(res, method, pathname, payload, actor, clientIp);
      return;
    }
    if (method === 'POST' && pathname === '/api/ai/ask') {
      // Tier 1 DNS / mail probes: read who is asking in a rolled-back transaction, then probe with no transaction held.
      const token = isDevelopmentAuthEnabled() ? extractSessionToken(req) : null;
      await acquireSerialSlot();
      try { await body; } catch { /* reported by the main request path */ }
      let planned: Awaited<ReturnType<typeof tier1Prepare>> = null;
      try { planned = await tier1Prepare(req, postgres && token ? sessionDigest(token) : undefined); }
      finally { done?.(); done = undefined; }
      if (planned) tier1Probes.set(req, { userId: planned.userId, digest: planned.digest, answer: await runTier1Probes(planned.plan, planned.lang) });
    }
    if (aiRuntime.external && method === 'POST' && (pathname === '/api/tickets' || pathname === '/api/ai/ask')) {
      // Reads under the serial slot, then releases it before the external call.
      const token = isDevelopmentAuthEnabled() ? extractSessionToken(req) : null;
      await acquireSerialSlot();
      try { await body; } catch { /* reported by the main request path */ }
      let ready: AIPreflight | null = null;
      try { ready = await aiPrepare(req, pathname, postgres && token ? sessionDigest(token) : undefined); }
      finally { done?.(); done = undefined; }
      if (ready) await aiInfer(req, res, ready);
    }
    await acquireSerialSlot();
    let code = 200;
    const headers: Record<string, string | string[]> = {};
    let output = '';
    const buffered = {
      setHeader(k: string, v: string | string[]) { headers[k] = v; },
      writeHead(c: number, h: Record<string, string> = {}) { code = c; Object.assign(headers, h); },
      end(chunk = '') { output += chunk; },
    } as unknown as http.ServerResponse;
    try {
      if (method === 'GET' && pathname === '/api/ready') {
        let ready: boolean;
        try {
          ready = await store.isHealthy(() => {
            // Pause admission only if the failed probe is the sole active request.
            exclusiveProbe = postgres && inFlight === 1;
            return exclusiveProbe;
          });
        } finally { exclusiveProbe = false; }
        sendJson(res, ready ? 200 : 503, { status: ready ? 'READY' : 'UNAVAILABLE', storageMode: postgres ? 'postgres' : 'json' });
        return;
      }
      try { await body; } catch (err) {
        sendError(res, String(err).includes('1MB') ? 413 : 400, 'VALIDATION_ERROR', 'Invalid or oversized JSON request.');
        return;
      }
      const sseMatch = method === 'GET' ? pathname.match(/^\/api\/terminal\/executions\/([^/]+)\/stream$/) : null;
      if (sseMatch) {
        const jobId = decodeURIComponent(sseMatch[1]);
        const expectedDevice = new URL(rawTarget, 'http://localhost').searchParams.get('deviceId');
        let streamUser: User | null = null;
        let streamJobStatus = '';
        let streamJobDeviceId = '';
        let authDeniedStatus: 401 | 403 | 404 = 200 as any;
        let authDeniedCode = '';
        let authDeniedMsg = '';

        await store.transaction(async () => {
          streamUser = await extractAuthenticatedUser(req);
          if (!streamUser) {
            authDeniedStatus = 401;
            authDeniedCode = 'UNAUTHORIZED';
            authDeniedMsg = 'Authentication required for output streaming.';
            return false;
          }
          if (!['IT_ADMIN', 'CTO'].includes(streamUser.roleName)) {
            recordAudit({
              actor: streamUser,
              action: 'UNAUTHORIZED_STREAM_SUBSCRIPTION_BLOCKED',
              resource: 'TerminalExecutionJob',
              resourceId: jobId,
              ipAddress: clientIp,
              details: { role: streamUser.roleName },
            });
            authDeniedStatus = 403;
            authDeniedCode = 'TERMINAL_FORBIDDEN';
            authDeniedMsg = 'Only IT Administrators and the CTO may subscribe to terminal output streams.';
            return true;
          }
          const st = store.getState();
          const job = (st.terminalExecutionJobs || []).find(j => j.id === jobId);
          if (!job || ((isProactiveJob(job) || isCorporateCommand(job.commandId, job.commandVersion)) && job.sbuId !== streamUser.sbuId)) {
            authDeniedStatus = 404;
            authDeniedCode = 'JOB_NOT_FOUND';
            authDeniedMsg = 'Execution job not found.';
            return false;
          }
          if (expectedDevice && expectedDevice !== job.deviceId) {
            recordAudit({
              actor: streamUser,
              action: 'CROSS_DEVICE_STREAM_ACCESS_BLOCKED',
              resource: 'TerminalExecutionJob',
              resourceId: jobId,
              ipAddress: clientIp,
              details: { expectedDevice, actualDevice: job.deviceId },
            });
            authDeniedStatus = 403;
            authDeniedCode = 'CROSS_DEVICE_MISMATCH';
            authDeniedMsg = 'Cross-device output subscription denied.';
            return true;
          }
          streamJobStatus = job.status;
          streamJobDeviceId = job.deviceId;
          return false;
        }, { pathname, method, developmentSessionDigest: isDevelopmentAuthEnabled() && extractSessionToken(req) ? sessionDigest(extractSessionToken(req)!) : undefined });

        if (authDeniedCode) {
          sendError(res, authDeniedStatus, authDeniedCode, authDeniedMsg);
          return;
        }

        // Release the local JSON serial queue BEFORE holding open the SSE stream
        // so concurrent agent output/completion POST requests can commit immediately!
        done?.();
        done = undefined;

        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'Connection': 'keep-alive',
          'X-Content-Type-Options': 'nosniff',
        });

        const sendEvent = (event: string, payload: unknown) => {
          res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
        };

        sendEvent('connected', { jobId, deviceId: streamJobDeviceId, initialStatus: streamJobStatus });
        for (const chunk of terminalService.getBufferedChunks(jobId)) {
          sendEvent('chunk', chunk);
        }

        if (['SUCCEEDED', 'FAILED', 'TIMED_OUT', 'CANCELLED', 'BLOCKED', 'INTERRUPTED_NEEDS_REVIEW'].includes(streamJobStatus)) {
          sendEvent('complete', { jobId, status: streamJobStatus });
          res.end();
          return;
        }

        await new Promise<void>(resolve => {
          const timeout = setTimeout(() => {
            cleanup();
            res.end();
            resolve();
          }, 25_000);

          const unsub = terminalService.subscribeJobOutput(jobId, chunk => {
            sendEvent('chunk', chunk);
            if (chunk.stream === 'system' && /Finished with status|cancelled before dispatch|Cancellation signal issued|Execution blocked/.test(chunk.data)) {
              sendEvent('complete', { jobId });
              cleanup();
              res.end();
              resolve();
            }
          });

          const cleanup = () => {
            clearTimeout(timeout);
            unsub();
          };
          req.on('close', () => {
            cleanup();
            resolve();
          });
        });
        return;
      }

      const operation = async () => {
        await runRequest(req, buffered, clientIp, login);
        // Denials may contain a security audit event; only server failures roll back.
        return code < 500;
      };
      if (postgres && method === 'GET' && ['/api/health', '/api/openapi.json', '/api/auth/config', '/api/auth/oidc/login'].includes(pathname)) await operation();
      else {
        const token = postgres && isDevelopmentAuthEnabled() ? extractSessionToken(req) : null;
        const scope = { pathname, method, developmentSessionDigest: token ? sessionDigest(token) : undefined };
        // Bounded replay of PostgreSQL serialization failures (40001/40P01) on terminal writes only.
        // PostgreSQL aborted the whole attempt, terminal handlers keep all state in the transaction and
        // defer live output to commit, and the buffered response is discarded, so a replay re-evaluates
        // every gate (authorization, budget, revocation, idempotency, agent nonce) on a fresh snapshot.
        const replayable = postgres && method === 'POST' && pathname.startsWith('/api/terminal/');
        for (let attempt = 1; ; attempt++) {
          try { await store.transaction(operation, scope); break; }
          catch (err) {
            if (!replayable || attempt >= PERSISTENCE_RETRY_ATTEMPTS || !/PERSISTENCE_CONFLICT_RETRYABLE/.test(String(err))) throw err;
            logStructured('WARN', 'PERSISTENCE_RETRY', { requestId, attempt, pathname });
            code = 200; output = '';
            for (const key of Object.keys(headers)) delete headers[key];
            await new Promise(resolve => setTimeout(resolve, 10 * attempt + Math.floor(Math.random() * 15)));
          }
        }
      }
      res.writeHead(code, headers); res.end(output);
    } catch (err) {
      const conflict = /PERSISTENCE_BUSY|PERSISTENCE_CONFLICT/.test(String(err));
      logStructured('WARN', conflict ? 'PERSISTENCE_CONFLICT' : 'PERSISTENCE_FAILURE', { requestId, storageMode: postgres ? 'postgres' : 'json' });
      sendError(res, conflict ? 409 : 503,
        'PERSISTENCE_FAILURE', 'Operation was not committed. Retry after recovery or contention clears.');
    } finally { bodies.delete(req); done?.(); }
  };

  // ---- Tier 2 server operations -------------------------------------------------------------------------------
  /** Audit rows are written in their own short committed transaction (JSON mode: under the serial slot). */
  async function infraAudit(event: { action: string; operation: InfraOperation; actor: { id: string }; details?: Record<string, unknown> }, ipAddress?: string) {
    const write = async () => {
      await store.transaction(async () => {
        const actor = store.getState().users.find(user => user.id === event.actor.id) ?? null;
        recordAudit({ actor, action: event.action, resource: 'InfraOperation', resourceId: event.operation.id, sbuId: event.operation.sbuId, ipAddress,
          details: { kind: event.operation.kind, status: event.operation.status, adapterMode: event.operation.adapterMode, requiredRole: event.operation.requiredRole,
            manifestDigest: event.operation.manifestDigest, params: event.operation.params, ...event.details } });
        return true;
      }, { pathname: '/api/infra/audit', method: 'POST' });
    };
    if (postgres) { await write(); return; }
    const previous = tail;
    let release!: () => void;
    tail = new Promise<void>(resolve => { release = resolve; });
    await previous;
    try { await write(); } finally { release(); }
  }
  const infraIp = new AsyncLocalStorage<string>();
  const infra = aiOptions?.infra instanceof InfraOperationsService ? aiOptions.infra
    : new InfraOperationsService({ ...(aiOptions?.infra ?? {}), audit: event => infraAudit(event, infraIp.getStore()) });

  /** Any sent Origin must be permitted (as in the main router); writes also need the cookie / CSRF preconditions. */
  function infraOriginAllowed(req: http.IncomingMessage, method: string) {
    const origin = req.headers.origin;
    if (origin) {
      const sameOrigin = publicOrigin ?? directOrigin(req.headers.host, !!(req.socket as { encrypted?: boolean }).encrypted);
      const allowed = process.env.AUTH_MODE === 'oidc' ? origin === enterpriseAuth?.publicUrl
        : origin === sameOrigin || (!!process.env.CORS_ORIGIN && process.env.CORS_ORIGIN !== '*' && origin === process.env.CORS_ORIGIN);
      if (!allowed) return false;
    }
    return method === 'GET' || preflightOriginAllowed(req);
  }

  async function handleInfra(res: http.ServerResponse, method: string, pathname: string, body: Record<string, unknown>, user: User | null, clientIp: string) {
    if (!user) { sendError(res, 401, 'UNAUTHORIZED', 'Authentication required.'); return; }
    if (!INFRA_ROLES.has(user.roleName)) {
      try {
        await infraAudit({ action: 'UNAUTHORIZED_INFRA_OPERATION_ATTEMPT', actor: user,
          operation: { id: pathname.split('/')[4] ?? 'n/a', kind: 'n/a', sbuId: user.sbuId, status: 'n/a' } as unknown as InfraOperation, details: { method, pathname } }, clientIp);
      } catch { /* the 403 stands even if the audit write fails */ }
      sendError(res, 403, 'FORBIDDEN', 'Only IT administrators and the CTO can run server operations.');
      return;
    }
    const actor = { id: user.id, roleName: user.roleName, sbuId: user.sbuId };
    const action = /^\/api\/infra\/operations\/([^/]+)\/(approve|reject|rollback)$/.exec(pathname);
    try {
      await infraIp.run(clientIp, async () => {
        if (method === 'GET' && pathname === '/api/infra/status') { sendJson(res, 200, infra.status()); return; }
        if (method === 'GET' && pathname === '/api/infra/operations') { sendJson(res, 200, { status: infra.status(), operations: await infra.list(actor) }); return; }
        if (method === 'POST' && pathname === '/api/infra/dry-run') { sendJson(res, 201, { operation: await infra.dryRun(actor, body) }); return; }
        if (method === 'POST' && action) {
          const [, id, verb] = action;
          const operation = verb === 'approve' ? await infra.approve(actor, id!, body)
            : verb === 'reject' ? await infra.reject(actor, id!, body) : await infra.rollback(actor, id!);
          sendJson(res, 200, { operation });
          return;
        }
        sendError(res, 404, 'NOT_FOUND', 'Unknown server operation route.');
      });
    } catch (error) {
      if (error instanceof InfraOpError) { sendError(res, error.status, error.code, error.message); return; }
      logStructured('ERROR', 'INFRA_OPERATION_ERROR', { code: error instanceof Error ? error.message.slice(0, 120) : 'unknown' });
      sendError(res, 500, 'INFRA_OPERATION_ERROR', 'The server operation could not be completed.');
    }
  }

  /** The probe a message needs only when it is a DNS or mail check (network I/O); device topics are read in the route. */
  /** A pure device reading question, unless it names a domain to check ("check DNS for acme.com" is a DNS probe). */
  function readingFocus(message: string) {
    if (isExplanatoryAsk(message)) return null; // "What is DNS?" is a concept question for the model, not a reading.
    const topic = planTier1(message)?.topic;
    if (topic === 'email' || topic === 'speed') return null;
    // "What is my DNS now?" stays a device reading; "check DNS for acme.com" or "investigate the DNS failure" is a probe.
    if (topic === 'dns') return domainsIn(message).length ? null : detectDeviceMetricFocus(message);
    return detectDeviceMetricFocus(message);
  }

  type Tier1Planned = { userId: string; digest: string; plan: NonNullable<ReturnType<typeof planTier1>>; lang: 'en' | 'bn' };
  async function tier1Prepare(req: http.IncomingMessage, developmentSessionDigest?: string): Promise<Tier1Planned | null> {
    let planned = null as Tier1Planned | null;
    try {
      // Decide from the body first, so ordinary questions never open an extra transaction.
      const parsed = conversationRequestBodySchema.safeParse(await readBody(req));
      if (!parsed.success || readingFocus(parsed.data.message)) return null;
      const plan = planTier1(parsed.data.message, parsed.data.history.filter(turn => turn.role === 'user').map(turn => turn.text));
      if (!plan || !serverProbeTopics.has(plan.topic) || !preflightOriginAllowed(req)) return null;
      await store.transaction(async () => {
        const user = await extractAuthenticatedUser(req);
        if (!user || !AI_ROLES.has(user.roleName) || !matchesWorkstation(user, req)) return false;
        planned = { userId: user.id, digest: tier1Digest(parsed.data), plan, lang: tier1Language(parsed.data.message) };
        return false; // read-only: roll back
      }, { pathname: '/api/ai/tier1-preflight', method: 'GET', developmentSessionDigest });
    } catch { return null; }
    return planned;
  }

  /** Runs outside every transaction. Probes are bounded (3 s per lookup / port, 35 s speed test) and refuse private targets. */
  async function runTier1Probes(plan: NonNullable<ReturnType<typeof planTier1>>, lang: 'en' | 'bn'): Promise<Tier1Answer> {
    const transports = aiOptions?.tier1 ?? {};
    if (plan.topic === 'speed') return composeSpeedTest(await sharedSpeedTest(), lang);
    const dns = plan.domain ? await runDnsTroubleshoot(plan.domain, {
      resolver: transports.resolver, fallbackResolver: transports.fallbackResolver,
    }).catch(() => null) : null;
    if (plan.topic === 'dns' && dns) return composeDns(dns, lang);
    const host = plan.mailHost ?? dns?.mx.values[0]?.exchange ?? null;
    // An MX host only receives mail on 25; submission (465 / 587) and IMAP (993) live elsewhere (e.g. smtp.gmail.com),
    // so probing them there would report ports as "blocked" that the host simply does not offer.
    const ports = plan.mailHost ? MAIL_PORTS : MX_PORTS;
    let refused: string | null = host ? null : 'NO_MAIL_HOST';
    const mail = host ? await runMailPortBottleneck(host, ports, transports).catch(err => {
      refused = err instanceof Tier1ProbeRefused ? err.code : 'PROBE_FAILED';
      return null;
    }) : null;
    return composeMail(mail, dns, lang, refused);
  }

  // One speed test at a time, reused for 60 s: each run moves real traffic, so repeated asks must not stack up.
  let speedTest: { at: number; result: Promise<SpeedTestReport> } | null = null;
  function sharedSpeedTest(): Promise<SpeedTestReport> {
    if (speedTest && Date.now() - speedTest.at < 60_000) return speedTest.result;
    const result = runInternetSpeedTest(aiOptions?.tier1?.speed ?? {}).catch((err): SpeedTestReport => ({ probe: 'diag.network.speed_test',
      verdict: 'FAILED', downloadMbps: null, uploadMbps: null, responsivenessRpm: null, interfaceName: null, idleLatencyMs: null, durationMs: null,
      error: err instanceof Tier1ProbeRefused ? err.code : 'PROBE_FAILED' }));
    speedTest = { at: Date.now(), result };
    void result.then(report => { if (report.verdict === 'FAILED' && speedTest?.result === result) speedTest = null; });
    return result;
  }

  const tier1Digest = (input: { message: string; history: { role: string; text: string }[] }) => inputDigest(['tier1', input.message, input.history]);

  /** A Tier 1 answer for this request, or null to let the model answer. Pure: no I/O, safe inside the transaction. */
  /** The DNS name or mail host a Tier 1 report measured (only strings; verify-command validates them again). */
  function tier1Target(report: { data: unknown }): string | null {
    // DNS reports carry data.domain; mail reports carry data.mail.host (or only data.dns.domain when the ports were not tested).
    type Data = { domain?: unknown; host?: unknown; mail?: { host?: unknown } | null; dns?: { domain?: unknown } | null };
    const data = (report.data && typeof report.data === 'object' ? report.data : {}) as Data;
    const value = data.mail?.host ?? data.domain ?? data.host ?? data.dns?.domain;
    return typeof value === 'string' ? value : null;
  }

  /** The mail ports a Tier 1 mail report actually probed, so Verify in Terminal tests the same ones. */
  function tier1Ports(report: { data: unknown }): number[] | undefined {
    const ports = (report.data as { mail?: { ports?: { port?: unknown }[] } | null } | null)?.mail?.ports;
    return Array.isArray(ports) && ports.length ? ports.map(item => Number(item.port)) : undefined;
  }

  /** Platform of the requester's own enrolled device (same business unit); macOS when none is enrolled. */
  function primaryDevicePlatform(user: User) {
    const device = (store.getState().managedDevices ?? [])
      .find(item => item.assignedUserId === user.id && item.sbuId === user.sbuId && item.status !== 'REVOKED');
    return verifyPlatform(device?.platform);
  }

  function tier1AnswerFor(req: http.IncomingMessage, input: { message: string; history: { role: 'user' | 'assistant'; text: string }[] }, user: User): Tier1Answer | null {
    const plan = planTier1(input.message, input.history.filter(turn => turn.role === 'user').map(turn => turn.text));
    if (!plan) return null;
    const lang = tier1Language(input.message);
    if (serverProbeTopics.has(plan.topic)) {
      const probed = tier1Probes.get(req);
      return probed && probed.userId === user.id && probed.digest === tier1Digest(input) ? probed.answer : null;
    }
    const state = store.getState();
    if (terminalService.getPolicy(state).emergencyStopActive) return null;
    const scan = gatherDeviceScans(state.managedDevices ?? [], user).scans[0];
    if (!scan) return null;
    if (plan.topic === 'network') {
      if (!scan.details.networkSummary) return null;
      const report = diagnoseSlowInternet({ sampledAt: scan.sampledAt, network: scan.details.networkSummary, cpuPercent: scan.cpuPercent,
        memoryPercent: scan.memoryPercent, topCpuProcesses: scan.details.topCpuProcesses, topMemoryProcesses: scan.details.topMemoryProcesses },
        gatherPeerNetworks(state.managedDevices ?? [], user));
      return composeSlowInternet(report, lang);
    }
    if (plan.topic === 'printer' && scan.details.printerSummary === undefined) return null; // older agent: let the model help
    return composePeripheral(diagnosePrinterOrAudio(scan.details, plan.topic === 'printer' ? 'printer' : 'audio'), lang);
  }

  /** Same origin / CSRF preconditions as the request itself, so a forged cross-site request cannot trigger probes. */
  function preflightOriginAllowed(req: http.IncomingMessage) {
    const origin = req.headers.origin;
    if (process.env.AUTH_MODE === 'oidc') {
      const session = cookieValue(req.headers.cookie, 'itsupport_session');
      const supplied = req.headers['x-csrf-token'];
      return !!enterpriseAuth && origin === enterpriseAuth.publicUrl && !!session && typeof supplied === 'string' && secureEqual(supplied, csrfForSession(session));
    }
    if (req.headers.cookie?.includes('itsupport_session=')) {
      const sameOrigin = publicOrigin ?? directOrigin(req.headers.host, !!(req.socket as { encrypted?: boolean }).encrypted);
      return origin === sameOrigin;
    }
    return true;
  }

  async function prepareConversation(input: Pick<ConversationRequest, 'message' | 'history' | 'categoryHint' | 'uiLanguage'> & { ticketId?: string }, user: User, knowledge: ScopedKnowledgeArticle[]) {
    const state = store.getState();
    const dnsReport = dnsExplanationReport(input.message, input.history);
    const dnsExplanation = Boolean(dnsReport) || isDnsRefusalDefinition(input.message);
    const diagnosis = !dnsExplanation && (isDeviceDiagnosisIntent(input.message) || referencesDeviceAlert(input.message));
    const { scans, bindings } = diagnosis && !terminalService.getPolicy(state).emergencyStopActive
      ? gatherDeviceScans(state.managedDevices ?? [], user) : { scans: [], bindings: [] };
    const transcript = [...input.history.filter(turn => turn.role === 'user').map(turn => turn.text), input.message].join('\n');
    const scan = scans[0];
    // Bug A: a network, email or printer question never pulls in the disk alert guide, even when the disk is nearly full.
    const asked = symptomOf(transcript);
    const pool = asked === 'network' || asked === 'email' || asked === 'printer' ? knowledge.filter(article => article.id !== 'kb-proactive-disk') : knowledge;
    const scanTopic = diagnosis && !asked && !/\b(cpu|memory|ram|swap|disk|storage|network|wifi|internet|dns|gateway|service)\b|মেমরি|ডিস্ক|সিপিইউ|নেটওয়ার্ক/i.test(transcript)
      ? scan?.details.storageSummary && scan.details.storageSummary.usedPercent >= 90 ? 'disk storage space'
        : scan?.details.networkSummary && (scan.details.networkSummary.dnsReachable === false || scan.details.networkSummary.gatewayReachable === false) ? 'network DNS gateway'
          : scan?.details.degradedServices?.length ? 'background service stopped'
            : (scan?.memoryPercent ?? 0) >= 85 || (scan?.swapPercent ?? 0) >= 70 ? 'memory RAM swap pressure' : 'CPU processor usage slow'
      : '';
    const retrieval = await retrieveKnowledge(user, transcript + (scanTopic ? '\n' + scanTopic : ''), pool);
    // Diagnosis carries only the identifier-free live snapshot. Legacy ticket diagnostics can include mount paths.
    const diagnostics = dnsExplanation ? [] : diagnosis
      ? scans.length ? [] : ownDeviceAlertEvidence(state.managedDevices ?? [], user, Date.now(), 120_000)
      : endpointDiagnostics(state, user, input.ticketId, id => terminalService.assessStorageEvidence(state, id));
    // For a DNS explanation, send only the report the employee is asking about.
    const priorDiagnostics = dnsReport ? [dnsReport]
      : input.history.flatMap(turn => turn.role === 'assistant' && turn.report ? [turn.report] : []).slice(-2);
    const request: ConversationRequest = {
      requestId: newAIRequestId(), sbuCode: user.sbuCode, message: input.message, history: diagnosis ? input.history.filter(turn => turn.role === 'user') : input.history,
      categoryHint: input.categoryHint ?? null, evidence: retrieval.evidence, diagnostics,
      ...(diagnosis ? { deviceScans: scans } : {}),
      ...(input.uiLanguage ? { uiLanguage: input.uiLanguage } : {}),
      ...(priorDiagnostics.length ? { priorDiagnostics } : {}),
    };
    return { request, deviceScanBindings: bindings };
  }

  /**
   * Runs external AI inference for ticket creation / Ask AIIT BEFORE the request transaction.
   * Reads happen in a short read-only transaction that is rolled back; inference happens with
   * no transaction (and no JSON serial-queue slot) held. Never throws and never denies a request.
   */
  async function aiPrepare(req: http.IncomingMessage, pathname: string, developmentSessionDigest?: string): Promise<AIPreflight | null> {
    let prepared: AIPreflight | null = null;
    try {
      // Same origin/CSRF preconditions as the request itself, so a forged cross-site
      // request cannot spend model budget even though it would later be rejected.
      if (!preflightOriginAllowed(req)) return null;
      await store.transaction(async () => {
        const user = await extractAuthenticatedUser(req);
        if (!user || !AI_ROLES.has(user.roleName) || !matchesWorkstation(user, req)) return false;
        const body = await readBody(req);
        const knowledgeRows = store.approvedKnowledgeItems ? await store.approvedKnowledgeItems() : store.getState().knowledgeArticles;
        const knowledge = approvedKnowledge(pathname === '/api/ai/ask' ? withProactiveGuides(knowledgeRows) : knowledgeRows) as ScopedKnowledgeArticle[];
        if (pathname === '/api/tickets') {
          if (req.headers['x-aiit-socc-incident'] !== undefined) return false;
          let validInput;
          try { validInput = validateCreateTicketInput(body); } catch { return false; }
          const category = store.getState().serviceCategories.find(c => c.id === validInput.serviceCategoryId || c.slug === validInput.serviceCategoryId);
          if (!category || category.id.startsWith('cat-socc-')) return false;
          const retrieval = await retrieveKnowledge(user, validInput.title + '\n' + validInput.description, knowledge);
          prepared = {
            kind: 'triage', userId: user.id, sbuId: user.sbuId, categoryId: category.id,
            inputDigest: inputDigest([validInput.title, validInput.description, category.id]),
            request: {
              requestId: newAIRequestId(), title: validInput.title, description: validInput.description,
              categorySlug: category.slug, sbuCode: user.sbuCode,
              knowledgeBase: automation ? [] : store.getState().knowledgeArticles, evidence: retrieval.evidence,
            },
            outcome: undefined as never,
          };
        } else {
          const parsed = conversationRequestBodySchema.safeParse(body);
          if (!parsed.success) return false;
          if (readingFocus(parsed.data.message)) return false; // answered from telemetry, no model call
          if (tier1AnswerFor(req, parsed.data, user)) return false; // answered by Tier 1 diagnostics, no model call
          const input = parsed.data;
          const conversational = await prepareConversation(input, user, knowledge);
          prepared = {
            kind: 'conversation', userId: user.id, sbuId: user.sbuId,
            inputDigest: inputDigest([input.message, input.history, input.categoryHint ?? null, input.ticketId ?? null]),
            ...conversational,
            outcome: undefined as never,
          };
        }
        return false; // read-only: roll back
      }, { pathname: '/api/ai/preflight', method: 'GET', developmentSessionDigest });
    } catch {
      return null; // The request transaction decides; local policy evaluation remains available.
    }
    return prepared;
  }

  /** Outside every transaction: external inference with retry, breaker, budget and fallback. */
  async function aiInfer(req: http.IncomingMessage, res: http.ServerResponse, ready: AIPreflight) {
    const caller = new AbortController();
    const disconnect = () => caller.abort();
    res.once?.('close', disconnect);
    if (res.destroyed) disconnect();
    try {
      if (ready.kind === 'triage') aiPreflights.set(req, { ...ready, outcome: await aiRuntime.triage(ready.request, caller.signal) });
      else aiPreflights.set(req, { ...ready, outcome: await aiRuntime.converse(ready.request, caller.signal) });
    } catch {
      logStructured('WARN', 'AI_PREFLIGHT_FAILED', { kind: ready.kind });
    } finally { res.off?.('close', disconnect); }
  }

  let inFlight = 0;
  const handleRequest = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    if (req.method === 'GET' && req.url === '/api/live') return handleAdmittedRequest(req, res);
    if (exclusiveProbe || inFlight >= policy.inFlight) {
      req.resume?.();
      res.setHeader('Retry-After', '1');
      sendError(res, 429, 'API_BUSY', 'The API is busy. Please retry shortly.');
      return;
    }
    inFlight++;
    try { await handleAdmittedRequest(req, res); }
    finally { inFlight--; }
  };
  const server = http.createServer(handleRequest);
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  let sweep: NodeJS.Timeout | undefined;
  let sweeping = false;
  server.on('listening', () => {
    if (!process.env.AIIT_PROACTIVE_DIAGNOSTIC_SBUS || sweep) return;
    sweep = setInterval(async () => {
      if (sweeping) return;
      sweeping = true;
      try {
        await store.transaction(async () => {
          if (reconcileOfflineInvestigations(store.getState(), terminalService)) store.persist();
          return true;
        }, { pathname:'/api/terminal/internal-health-sweep', method:'POST' });
      } catch {
        logStructured('WARN','PROACTIVE_HEALTH_SWEEP_RETRY',{});
      } finally {
        sweeping = false;
      }
    }, 30_000).unref();
  });
  server.on('close', () => { clearInterval(sweep); sweep = undefined; });


  const inject: AppInstance['inject'] = async ({ method, url, token, body, headers = {} }) => {
    const { EventEmitter } = await import('node:events');
    const reqEmitter = new EventEmitter() as unknown as http.IncomingMessage;
    reqEmitter.method = method;
    reqEmitter.url = url;
    reqEmitter.headers = {
      host: 'localhost:4000',
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    };
    (reqEmitter as any).socket = { remoteAddress: '127.0.0.1' };

    let statusCode = 200;
    const respHeaders: Record<string, string> = {};
    let responseBody = '';

    const resMock = {
      setHeader(k: string, v: string) {
        respHeaders[k.toLowerCase()] = String(v);
      },
      writeHead(code: number, headers?: Record<string, string>) {
        statusCode = code;
        if (headers) {
          for (const [k, v] of Object.entries(headers)) {
            respHeaders[k.toLowerCase()] = String(v);
          }
        }
      },
      end(chunk?: string) {
        if (chunk) responseBody += chunk;
      },
    } as unknown as http.ServerResponse;

    const handlerPromise = handleRequest(reqEmitter, resMock);
    queueMicrotask(() => {
      if (body !== undefined) {
        reqEmitter.emit('data', Buffer.from(JSON.stringify(body), 'utf-8'));
      }
      reqEmitter.emit('end');
    });
    await handlerPromise;

    const parsedData = responseBody ? JSON.parse(responseBody) : {};
    return { status: statusCode, headers: respHeaders, data: parsedData };
  };

  return {
    server,
    handleRequest,
    inject,
    store,
    aiOrchestrator,
    aiRuntime,
    adAdapter,
    emailTransport,
    mailboxProvisioner,
    queueProcessor,
    terminalService,
    infra,
  };
}
