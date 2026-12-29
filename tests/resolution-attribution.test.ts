import assert from 'node:assert/strict';
import test from 'node:test';
import type { AuditLog, Ticket, TicketEvent } from '../packages/shared/src/index.ts';
import { resolutionAttribution } from '../apps/api/src/resolution-attribution.ts';

test('attributes active resolutions from recorded outcomes and historical roles after employee closure and reopening', () => {
  const ids = ['ai', 'it', 'cto', 'legacy', 'closed-without-proof', 'reopened'];
  const tickets = ids.map(id => ({ id, status: id === 'reopened' ? 'ASSIGNED_TO_IT' : 'CLOSED' }) as Ticket);
  function event(ticketId: string, eventType: string, metadata: TicketEvent['metadata'] = {}, extra: Partial<TicketEvent> = {}): TicketEvent {
    return { id: ticketId+eventType, ticketId, eventType, metadata, actorId: null,
      fromStatus: 'IN_PROGRESS', toStatus: 'RESOLVED_PENDING_CONFIRMATION', createdAt:'2026-11-28T12:00:00Z', ...extra };
  }
  const staff = 'STATUS_CHANGED_TO_RESOLVED_PENDING_CONFIRMATION';
  const events = [
    event('ai','AI_PROPOSED_RESOLUTION'),
    event('it','AI_PROPOSED_RESOLUTION'),
    event('it','STATUS_CHANGED_TO_REOPENED',{}, {toStatus:'REOPENED'}),
    event('it',staff,{resolverRole:'IT_ADMIN'}),
    event('it','STATUS_CHANGED_TO_CLOSED',{}, {toStatus:'CLOSED'}),
    event('cto',staff,{resolverRole:'CTO'}),
    event('legacy',staff,{}, {actorId:'historic-admin'}),
    event('reopened','AI_PROPOSED_RESOLUTION'),
  ];
  const audit: AuditLog[] = [{ id:'history', actorEmail:null, sbuId:null, resource:'Ticket', ipAddress:'127.0.0.1', actorId:'historic-admin', actorRole:'IT_ADMIN', resourceId:'legacy', action:'TICKET_STATUS_TRANSITION',
    details:{toStatus:'RESOLVED_PENDING_CONFIRMATION'},createdAt:'2026-11-28T12:00:00Z' }];
  assert.deepEqual(resolutionAttribution(tickets,events,audit),{aiit:1,it:2,cto:1,unattributed:1});
});

test('feedback counts distinct requester decisions only within the visible ticket set', async () => {
  const {requesterFeedback} = await import('../apps/api/src/resolution-attribution.ts');
  const tickets = [{id:'own',requesterId:'employee'}] as Ticket[];
  const closed = {ticketId:'own',actorId:'employee',fromStatus:'RESOLVED_PENDING_CONFIRMATION',
    toStatus:'CLOSED',eventType:'STATUS_CHANGED_TO_CLOSED'} as TicketEvent;
  const reopened = {...closed,toStatus:'REOPENED',eventType:'STATUS_CHANGED_TO_REOPENED'} as TicketEvent;
  assert.deepEqual(requesterFeedback(tickets,[closed,closed,reopened,{...closed,ticketId:'foreign'},
    {...closed,actorId:'technician'}]),{confirmed:1,reopened:1});
  assert.deepEqual(requesterFeedback(tickets,[{...closed,actorId:'technician'}]),{confirmed:0,reopened:0});
});
