/**
 * API-side AI advisory glue.
 *
 * Transaction boundary: an external provider (Gemini) is called only from a preflight that
 * runs BEFORE the request's database transaction (and outside the JSON store's serial queue).
 * The preflight reads what it needs in a short read-only transaction that is rolled back,
 * performs inference with no transaction open, and stores the outcome per request.
 * The request handler then re-verifies identity, business unit, category and every cited
 * article version inside its own transaction before using the outcome; anything stale falls
 * back to the local deterministic policy engine.
 */
import crypto from 'node:crypto';
import type { KnowledgeArticle, User } from '../../../packages/shared/src/index.ts';
import { verifyDeviceScanBindings, type DeviceScanBinding } from './device-root-cause.ts';
import type { DatabaseState } from './store.ts';
import type {
  AIRuntimeMetadata,
  Citation,
  ConversationOutcome,
  ConversationRequest,
  EndpointDiagnosticEvidence,
  KnowledgeEvidence,
  TicketTriageRequest,
  TriageOutcome,
} from '../../../packages/shared/src/ai-orchestrator-contract.ts';
import { detectSupportLanguage } from '../../../packages/shared/src/ai-orchestrator-contract.ts';
import type { AIOrchestrationResult } from '../../../packages/connectors/src/index.ts';
import { runtimeMetadata } from '../../../packages/connectors/src/deterministic-advisor.ts';
import { verifyCitations, verifyEvidence, type ScopedKnowledgeArticle } from './knowledge-rag.ts';

export const AI_ROLES = new Set(['EMPLOYEE', 'CUSTOMER', 'IT_ADMIN', 'CTO']);

export interface TriagePreflight {
  kind: 'triage';
  userId: string; sbuId: string; categoryId: string; inputDigest: string;
  request: TicketTriageRequest;
  outcome: TriageOutcome<AIOrchestrationResult>;
}
export interface ConversationPreflight {
  kind: 'conversation';
  userId: string; sbuId: string; inputDigest: string;
  request: ConversationRequest;
  deviceScanBindings?: DeviceScanBinding[];
  outcome: ConversationOutcome;
}
export type AIPreflight = TriagePreflight | ConversationPreflight;

export function inputDigest(value: unknown) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

/** Adapter so the existing transactional planner consumes a decision computed earlier. */
export function precomputedOrchestrator(decision: AIOrchestrationResult) {
  return { providerName: decision.provider, evaluateTicket: () => structuredClone(decision) };
}

export type TriageSelection =
  | { source: 'preflight'; outcome: TriageOutcome<AIOrchestrationResult> }
  | { source: 'local'; reason: AIRuntimeMetadata['fallbackReason'] };

/** Dispatch-time verification of a triage preflight. */
export function selectTriage(preflight: AIPreflight | undefined, user: Pick<User, 'id' | 'sbuId' | 'sbuCode'>,
  categoryId: string, digest: string, knowledge: ScopedKnowledgeArticle[], external: boolean): TriageSelection {
  if (!external) return { source: 'local', reason: null };
  if (!preflight || preflight.kind !== 'triage') return { source: 'local', reason: 'PREFLIGHT_UNAVAILABLE' };
  if (preflight.userId !== user.id || preflight.sbuId !== user.sbuId || preflight.categoryId !== categoryId ||
      preflight.inputDigest !== digest || preflight.request.sbuCode !== user.sbuCode) return { source: 'local', reason: 'SCOPE_CHANGED' };
  const { dropped } = verifyCitations(user, preflight.outcome.citations, knowledge);
  const evidence = verifyEvidence(user, preflight.request.evidence, knowledge);
  if (dropped.length || evidence.length !== preflight.request.evidence.length) return { source: 'local', reason: 'SCOPE_CHANGED' };
  return { source: 'preflight', outcome: preflight.outcome };
}

export function localTriageRuntime(provider: string, model: string, title: string, description: string, citations: Citation[],
  reason: AIRuntimeMetadata['fallbackReason']): AIRuntimeMetadata {
  return runtimeMetadata(provider, model, detectSupportLanguage(`${title} ${description}`), citations,
    { fallback: reason !== null, fallbackReason: reason });
}

export function verifyConversationPreflight(preflight: AIPreflight | undefined, user: Pick<User, 'id' | 'sbuId' | 'sbuCode'>,
  digest: string, knowledge: ScopedKnowledgeArticle[], devices: DatabaseState['managedDevices'] = [], focusedDeviceId: string | null = null): ConversationOutcome | 'SCOPE_CHANGED' | null {
  if (!preflight || preflight.kind !== 'conversation') return null;
  if (preflight.userId !== user.id || preflight.sbuId !== user.sbuId || preflight.inputDigest !== digest ||
      preflight.request.sbuCode !== user.sbuCode ||
      !verifyDeviceScanBindings(preflight.deviceScanBindings ?? [], devices, { id: user.id, sbuId: user.sbuId, focusedDeviceId })) return 'SCOPE_CHANGED';
  const { dropped } = verifyCitations(user, preflight.outcome.citations, knowledge);
  return dropped.length ? 'SCOPE_CHANGED' : preflight.outcome;
}

const DIAGNOSTIC_MAX_AGE_MS = 15 * 60_000;

/**
 * Fresh, server-verified endpoint evidence for a ticket the user may access in the same
 * business unit. Only sealed/verified storage evidence and recent measured office health
 * events are used; values are flattened to small scalars.
 */
export function endpointDiagnostics(state: DatabaseState, user: Pick<User, 'id' | 'sbuId' | 'roleName'>, ticketId: string | undefined,
  assessStorage: (ticketId: string) => { assessment: string; findings: Array<{ mount: string; usedPercent: number }>; evidence: Array<{ trust: string; finishedAt?: string | null }> },
  now = Date.now()): EndpointDiagnosticEvidence[] {
  if (!ticketId) return [];
  const ticket = state.tickets.find(item => item.id === ticketId || item.ticketNumber === ticketId);
  if (!ticket || ticket.sbuId !== user.sbuId) return [];
  if (!['IT_ADMIN', 'CTO'].includes(user.roleName) && ticket.requesterId !== user.id) return [];
  const result: EndpointDiagnosticEvidence[] = [];
  try {
    const storage = assessStorage(ticket.id);
    if (storage.evidence.length) {
      result.push({
        source: 'verified-storage-diagnostic',
        observedAt: storage.evidence.map(item => item.finishedAt ?? '').sort().at(-1) ?? new Date(now).toISOString(),
        facts: {
          assessment: storage.assessment,
          ...Object.fromEntries(storage.findings.slice(0, 4).map(row => [`usedPercent ${row.mount}`, row.usedPercent])),
          sealedEvidence: storage.evidence.some(item => item.trust === 'SEALED'),
        },
      });
    }
  } catch { /* No endpoint evidence available. */ }
  for (const event of state.ticketEvents.filter(item => item.ticketId === ticket.id &&
    ['SOCC_SYSTEM_HEALTH', 'SOCC_VPN_HEALTH', 'SOCC_OFFICE_DIAGNOSTICS'].includes(item.eventType))) {
    const age = now - Date.parse(event.createdAt);
    if (!Number.isFinite(age) || age < 0 || age > DIAGNOSTIC_MAX_AGE_MS) continue;
    const metadata = event.metadata as Record<string, unknown>;
    if (metadata.status !== 'measured' && metadata.state !== 'measured') continue;
    const measurement = (metadata.measurement ?? metadata.evidence ?? {}) as Record<string, unknown>;
    const facts = Object.fromEntries(Object.entries(measurement).filter(([, value]) =>
      typeof value === 'number' || typeof value === 'boolean' || value === null || (typeof value === 'string' && value.length <= 60)).slice(0, 10)) as EndpointDiagnosticEvidence['facts'];
    result.push({ source: event.eventType.toLowerCase(), observedAt: event.createdAt, facts });
  }
  return result.slice(0, 4);
}

export function approvedKnowledge(articles: KnowledgeArticle[]): ScopedKnowledgeArticle[] {
  return articles.filter(article => article.isApproved);
}

export function evidenceSummary(evidence: KnowledgeEvidence[]) {
  return evidence.map(({ articleId, version, score }) => ({ articleId, version, score }));
}
