import type { AuditLog, Ticket, TicketEvent } from '../../../packages/shared/src/index.ts';

type Resolver = 'aiit' | 'it' | 'cto' | 'unattributed';
const resolved = new Set(['CLOSED', 'RESOLVED_PENDING_CONFIRMATION']);

export function resolutionAttribution(tickets: Ticket[], events: TicketEvent[], audit: AuditLog[]) {
  const active = new Set(tickets.filter(ticket => resolved.has(ticket.status)).map(ticket => ticket.id));
  const legacy = new Map<string, AuditLog[]>();
  for (const record of audit) {
    if (record.action === 'TICKET_STATUS_TRANSITION' && record.details.toStatus === 'RESOLVED_PENDING_CONFIRMATION' && record.resourceId) {
      const records = legacy.get(record.resourceId) ?? [];
      records.push(record);
      legacy.set(record.resourceId, records);
    }
  }
  const latest = new Map<string, Resolver>();
  for (const event of events) {
    if (!active.has(event.ticketId)) continue;
    if (event.toStatus === 'REOPENED') latest.delete(event.ticketId);
    if (event.toStatus !== 'RESOLVED_PENDING_CONFIRMATION' || event.fromStatus === event.toStatus) continue;
    let source: Resolver = 'unattributed';
    if (event.eventType === 'STATUS_CHANGED_TO_RESOLVED_PENDING_CONFIRMATION') {
      const historicalRoles = new Set((legacy.get(event.ticketId) ?? [])
        .filter(record => record.actorId === event.actorId &&
          Math.abs(Date.parse(record.createdAt) - Date.parse(event.createdAt)) <= 5000)
        .map(record => record.actorRole));
      const role = event.metadata.resolverRole ?? (historicalRoles.size === 1 ? [...historicalRoles][0] : null);
      if (role === 'IT_ADMIN') source = 'it';
      if (role === 'CTO') source = 'cto';
    } else if (event.eventType === 'AI_PROPOSED_RESOLUTION' ||
      event.eventType === 'AI_AUTONOMOUS_RESOLUTION_PROPOSED' ||
      event.eventType === 'AUTOMATION_COMPLETED' ||
      /^SOCC_(?:LATENCY|(?:LIVE_)?(?:DNS|PACKET|LINK|HTTP))_RECONCILED$/.test(event.eventType) && event.metadata.verified === true) {
      source = 'aiit';
    }
    latest.set(event.ticketId, source);
  }
  const counts = { aiit: 0, it: 0, cto: 0, unattributed: 0 };
  for (const id of active) counts[latest.get(id) ?? 'unattributed']++;
  return counts;
}

/** Count distinct scoped tickets with a recorded requester response to a proposed resolution. */
export function requesterFeedback(tickets: Ticket[], events: TicketEvent[]) {
  const owners = new Map(tickets.map(ticket => [ticket.id,ticket.requesterId]));
  const confirmed = new Set<string>();
  const reopened = new Set<string>();
  for (const event of events) {
    if (!event.actorId || event.actorId !== owners.get(event.ticketId) || event.fromStatus !== 'RESOLVED_PENDING_CONFIRMATION') continue;
    if (event.toStatus === 'CLOSED' && event.eventType === 'STATUS_CHANGED_TO_CLOSED') confirmed.add(event.ticketId);
    if (event.toStatus === 'REOPENED' && event.eventType === 'STATUS_CHANGED_TO_REOPENED') reopened.add(event.ticketId);
  }
  return {confirmed:confirmed.size,reopened:reopened.size};
}
