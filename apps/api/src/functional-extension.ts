import crypto from 'node:crypto';
import type { Approval, AssetStatus, Ticket } from '../../../packages/shared/src/index.ts';

export function sha256Params(params: Record<string, unknown>): string {
  const canonical = JSON.stringify(params, Object.keys(params).sort());
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export function approvalParamsForAction(actionType: string, ticket: Ticket): Record<string, unknown> {
  return {
    actionType,
    ticketId: ticket.id,
    ticketNumber: ticket.ticketNumber,
    severity: ticket.severity,
  };
}

export function bindApproval(approval: Approval, params: Record<string, unknown>, now = new Date(), ttlMinutes = 60): Approval {
  return {
    ...approval,
    expiresAt: new Date(now.getTime() + ttlMinutes * 60_000).toISOString(),
    actionParams: params,
    actionParamsHash: sha256Params(params),
    consumedAt: null,
    expectedVersion: 0,
  };
}

export function calculateSlaDeadlines(categoryResponseMinutes: number, categoryResolutionMinutes: number, createdAt: Date) {
  return {
    responseDueAt: new Date(createdAt.getTime() + categoryResponseMinutes * 60_000).toISOString(),
    resolutionDueAt: new Date(createdAt.getTime() + categoryResolutionMinutes * 60_000).toISOString(),
  };
}

export type AssetLifecycleAction = 'assign' | 'handover' | 'takeover' | 'return' | 'maintenance' | 'restore' | 'reassign' | 'retire';
export const ASSET_LIFECYCLE_ACTIONS: readonly AssetLifecycleAction[] = ['assign', 'handover', 'takeover', 'return', 'maintenance', 'restore', 'reassign', 'retire'];

/**
 * Asset lifecycle state machine (D-04, D-06, D-07). RETIRED is terminal. Custody
 * changes always pass through an employee acknowledgement or an IT return, and
 * equipment in maintenance must be restored before it can be issued again.
 */
const ASSET_TRANSITIONS: Record<AssetLifecycleAction, readonly AssetStatus[]> = {
  assign: ['AVAILABLE'],
  handover: ['ASSIGNED', 'HANDOVER_PENDING_ACK'],
  takeover: ['ASSIGNED', 'HANDOVER_PENDING_ACK'],
  return: ['ASSIGNED', 'HANDOVER_PENDING_ACK', 'TAKEOVER_PENDING_ACK'],
  maintenance: ['AVAILABLE', 'MAINTENANCE'],
  restore: ['MAINTENANCE'],
  reassign: ['ASSIGNED'],
  retire: ['AVAILABLE', 'MAINTENANCE'],
};

export function isAssetLifecycleAction(value: unknown): value is AssetLifecycleAction {
  return typeof value === 'string' && (ASSET_LIFECYCLE_ACTIONS as readonly string[]).includes(value);
}

export function validateAssetTransition(status: AssetStatus, action: AssetLifecycleAction): boolean {
  return ASSET_TRANSITIONS[action].includes(status);
}

/** A returned asset that is damaged or needs repair goes to maintenance, never back to stock. */
export function statusAfterReturn(condition: 'GOOD' | 'DAMAGED' | 'NEEDS_REPAIR'): AssetStatus {
  return condition === 'GOOD' ? 'AVAILABLE' : 'MAINTENANCE';
}
