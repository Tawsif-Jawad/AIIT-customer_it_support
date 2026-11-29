/**
 * Shared ticket metrics (DW-2A). Every dashboard and report counts tickets with
 * these definitions so the JSON and PostgreSQL stores, and the employee, IT and
 * CTO views, agree on the same numbers.
 *
 * Status partition (exact; each ticket is in exactly one bucket):
 *   open                 = every status except the two below
 *   awaitingConfirmation = RESOLVED_PENDING_CONFIRMATION
 *   closed               = CLOSED
 *   open + awaitingConfirmation + closed = total
 *
 * Resolution outcomes are counted only over CLOSED tickets, from the history of
 * who proposed the resolution the requester confirmed:
 *   autonomous        automation verified a fix (RECOVERED / PRINTER_RECOVERED)
 *   aiGuided          AI or automation guidance, confirmed by the requester
 *   aiAssistedHuman   IT/CTO resolved after an AI or automation attempt
 *   human             IT/CTO resolved with no prior AI or automation attempt
 *   unattributedLegacy no requester-confirmed resolution in the history
 *   autonomous + aiGuided + aiAssistedHuman + human + unattributedLegacy = closed
 */
import type { RoleName, TicketStatus } from '../../../packages/shared/src/index.ts';

export type StatusBucket = 'open' | 'awaitingConfirmation' | 'closed';
export type ResolutionOutcome = 'AUTONOMOUS' | 'AI_GUIDED' | 'AI_ASSISTED_HUMAN' | 'HUMAN' | 'UNATTRIBUTED_LEGACY';

export const METRICS_VERSION = 'dw2a-1';

export function statusBucket(status: TicketStatus | string): StatusBucket {
  if (status === 'CLOSED') return 'closed';
  if (status === 'RESOLVED_PENDING_CONFIRMATION') return 'awaitingConfirmation';
  return 'open';
}

export interface OutcomeEvent {
  eventType: string;
  actorId: string | null;
  actorRole?: RoleName | null;
  toStatus: string | null;
  metadata?: unknown;
  createdAt: string;
}

const AI_PROPOSALS = new Set(['AI_PROPOSED_RESOLUTION', 'AI_AUTONOMOUS_RESOLUTION_PROPOSED']);
const VERIFIED_FIXES = new Set(['RECOVERED', 'PRINTER_RECOVERED']);

function outcomeOf(event: OutcomeEvent): string | undefined {
  const metadata = event.metadata;
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return undefined;
  const value = (metadata as Record<string, unknown>).outcome;
  return typeof value === 'string' ? value : undefined;
}

/** An AI or automation attempt that a human may later have built on. */
function isMachineAttempt(event: OutcomeEvent) {
  return AI_PROPOSALS.has(event.eventType) || event.eventType === 'AUTOMATION_COMPLETED' ||
    /^SYNTHETIC_(UNLOCK|MAILBOX)_DISPOSITION$/.test(event.eventType);
}

export function classifyResolution(
  ticket: { status: TicketStatus | string; requesterId: string },
  history: readonly OutcomeEvent[],
): ResolutionOutcome | null {
  return resolutionDetail(ticket, history)?.outcome ?? null;
}

function resolutionDetail(
  ticket: { status: TicketStatus | string; requesterId: string },
  history: readonly OutcomeEvent[],
): { outcome: ResolutionOutcome; resolverRole?: RoleName | null } | null {
  if (ticket.status !== 'CLOSED') return null;
  const events = history
    .map((event, index) => ({ event, index }))
    .sort((a, b) => a.event.createdAt.localeCompare(b.event.createdAt) || a.index - b.index)
    .map(({ event }) => event);
  let closing = -1;
  for (let i = events.length - 1; i >= 0; i--) if (events[i].toStatus === 'CLOSED') { closing = i; break; }
  const legacy = { outcome: 'UNATTRIBUTED_LEGACY' as const };
  if (closing < 0 || events[closing].actorId !== ticket.requesterId) return legacy;
  let resolving = -1;
  for (let i = closing - 1; i >= 0; i--) if (events[i].toStatus === 'RESOLVED_PENDING_CONFIRMATION') { resolving = i; break; }
  if (resolving < 0) return legacy;
  const resolution = events[resolving];
  if (resolution.eventType === 'AUTOMATION_COMPLETED') {
    return { outcome: VERIFIED_FIXES.has(outcomeOf(resolution) ?? '') ? 'AUTONOMOUS' : 'AI_GUIDED' };
  }
  if (AI_PROPOSALS.has(resolution.eventType)) return { outcome: 'AI_GUIDED' };
  if (resolution.actorRole === 'IT_ADMIN' || resolution.actorRole === 'CTO') {
    return {
      outcome: events.slice(0, resolving).some(isMachineAttempt) ? 'AI_ASSISTED_HUMAN' : 'HUMAN',
      resolverRole: resolution.actorRole,
    };
  }
  return legacy;
}

export interface StatusPartition { total: number; open: number; awaitingConfirmation: number; closed: number }
export interface ResolutionOutcomes {
  closed: number;
  autonomous: number;
  aiGuided: number;
  aiAssistedHuman: number;
  human: number;
  humanByRole: { IT_ADMIN: number; CTO: number };
  unattributedLegacy: number;
}

export function partitionStatuses(statuses: Iterable<TicketStatus | string>): StatusPartition {
  const partition: StatusPartition = { total: 0, open: 0, awaitingConfirmation: 0, closed: 0 };
  for (const status of statuses) { partition.total++; partition[statusBucket(status)]++; }
  return partition;
}

export function summarizeOutcomes(
  closedTickets: Iterable<{ status: TicketStatus | string; requesterId: string; history: readonly OutcomeEvent[] }>,
): ResolutionOutcomes {
  const outcomes: ResolutionOutcomes = {
    closed: 0, autonomous: 0, aiGuided: 0, aiAssistedHuman: 0, human: 0,
    humanByRole: { IT_ADMIN: 0, CTO: 0 }, unattributedLegacy: 0,
  };
  for (const ticket of closedTickets) {
    const detail = resolutionDetail(ticket, ticket.history);
    if (!detail) continue;
    const { outcome } = detail;
    outcomes.closed++;
    if (outcome === 'AUTONOMOUS') outcomes.autonomous++;
    else if (outcome === 'AI_GUIDED') outcomes.aiGuided++;
    else if (outcome === 'AI_ASSISTED_HUMAN') outcomes.aiAssistedHuman++;
    else if (outcome === 'UNATTRIBUTED_LEGACY') outcomes.unattributedLegacy++;
    else {
      outcomes.human++;
      if (detail.resolverRole === 'CTO') outcomes.humanByRole.CTO++;
      else outcomes.humanByRole.IT_ADMIN++;
    }
  }
  return outcomes;
}

/**
 * Response SLA (D-02): a response breach means no staff response arrived by the
 * response due time. A late first response stays a breach; a timely one never is.
 */
export function responseBreached(
  ticket: { status: TicketStatus | string; firstRespondedAt?: string | null },
  responseDueAt: number,
  now: number,
): boolean {
  if (ticket.firstRespondedAt) return Date.parse(ticket.firstRespondedAt) > responseDueAt;
  return now > responseDueAt && statusBucket(ticket.status) === 'open';
}

/** Earliest staff response in a ticket history; used to backfill legacy JSON tickets. */
export function firstStaffResponse(history: readonly OutcomeEvent[]): string | null {
  const responses = history.filter(event => (event.actorRole === 'IT_ADMIN' || event.actorRole === 'CTO') &&
    (event.eventType === 'COMMENT_ADDED' || event.eventType === 'ESCALATED_TO_CTO' || event.eventType.startsWith('STATUS_CHANGED_TO_')));
  return responses.map(event => event.createdAt).sort()[0] ?? null;
}
