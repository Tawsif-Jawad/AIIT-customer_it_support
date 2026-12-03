import crypto from 'node:crypto';
import { z } from 'zod';
import {
  createDesktopAlertItem,
  type DesktopAlertItem,
  type EndpointStorageHealth,
  type ManagedDevice,
} from '../../../packages/shared/src/index.ts';
import type { DatabaseState } from './store.ts';

const sampleSchema = z.strictObject({
  at: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  freePercent: z.number().min(0).max(100).nullable(),
});

function readInteger(name: string, defaultValue: number, min: number, max: number) {
  const val = Number(process.env[name]);
  return Number.isInteger(val) && val >= min && val <= max ? val : defaultValue;
}

export function endpointHealthPolicy() {
  if (process.env.AIIT_ENDPOINT_HEALTH !== '1') return null;
  const lowPercent = readInteger('AIIT_ENDPOINT_HEALTH_LOW_PERCENT', 5, 1, 25);
  return {
    intervalMs: 1000 * readInteger('AIIT_ENDPOINT_HEALTH_INTERVAL_SECONDS', 300, 10, 3600),
    lowPercent,
    recoveryPercent: Math.max(lowPercent + 1, readInteger('AIIT_ENDPOINT_HEALTH_RECOVERY_PERCENT', 10, 2, 90)),
  };
}

export function observeEndpointHealth(state: DatabaseState, device: ManagedDevice, input: unknown, now = Date.now()) {
  const policy = endpointHealthPolicy();
  const parsed = sampleSchema.safeParse(input);
  if (!policy || !['linux', 'windows'].includes(device.platform) || !parsed.success ||
      device.status !== 'ONLINE' || device.emergencyStopped || state.terminalPolicy?.emergencyStopActive) return;
  const employee = state.users.find(user => user.id === device.assignedUserId && user.sbuId === device.sbuId &&
    user.isActive && user.roleName === 'EMPLOYEE');
  if (!employee) return;

  const {at, freePercent} = parsed.data;
  const existing = device.capabilities.storageHealth;
  const previous = existing?.employeeId === employee.id ? existing : undefined;
  if (at > now + 5_000 || now - at > 30_000 ||
      (previous && (at <= previous.lastSampleAt || now - previous.receivedAt < policy.intervalMs * 0.9))) return;

  const consecutive = previous && now - previous.receivedAt <= policy.intervalMs * 2.5;
  const low = freePercent !== null && freePercent <= policy.lowPercent;
  const recovered = freePercent !== null && freePercent >= policy.recoveryPercent;
  const health: EndpointStorageHealth = {
    employeeId: employee.id, lastSampleAt: at, receivedAt: now, freePercent,
    lowCount: low ? Math.min(2, 1 + (consecutive ? previous.lowCount : 0)) : 0,
    recoveryCount: recovered ? Math.min(2, 1 + (consecutive ? previous.recoveryCount : 0)) : 0,
    incident: previous?.incident ?? null,
  };
  device.capabilities.storageHealth = health;
  const stamp = new Date(now).toISOString();

  let event: 'ENDPOINT_STORAGE_INCIDENT_OPENED' | 'ENDPOINT_STORAGE_INCIDENT_RECOVERED';
  if (health.lowCount === 2 && (!health.incident || (health.incident.recoveredAt &&
      now - Date.parse(health.incident.recoveredAt) >= policy.intervalMs * 2))) {
    const id = crypto.randomUUID();
    health.incident = { id, openedAt: stamp, recoveredAt: null };
    state.notifications.unshift({
      id, ticketId: null, recipientId: employee.id, recipientEmail: employee.email, channel: 'IN_APP_ONLY',
      subject: 'Your computer is running low on storage',
      body: 'Low storage can prevent apps from saving files. Open Device health from this notification to see the current status or request IT assistance.',
      status: 'SENT', errorDetails: null, readAt: null, sentAt: stamp, createdAt: stamp,
    });
    event = 'ENDPOINT_STORAGE_INCIDENT_OPENED';
  } else if (health.recoveryCount === 2 && health.incident && !health.incident.recoveredAt) {
    health.incident = { ...health.incident, recoveredAt: stamp };
    event = 'ENDPOINT_STORAGE_INCIDENT_RECOVERED';
  } else {
    return;
  }
  state.auditLogs.unshift({
    id: crypto.randomUUID(), actorId: null, actorEmail: null, actorRole: null,
    sbuId: device.sbuId, action: event, resource: 'ManagedDevice', resourceId: device.id,
    ipAddress: 'internal', details: { incidentId: health.incident.id }, createdAt: stamp,
  });
}

export function buildDesktopAlertsForDevice(state: DatabaseState, device: ManagedDevice): DesktopAlertItem[] {
  const policy = endpointHealthPolicy();
  if (
    !policy ||
    !['linux', 'windows'].includes(device.platform) ||
    device.status !== 'ONLINE' ||
    device.emergencyStopped ||
    state.terminalPolicy?.emergencyStopActive
  ) {
    return [];
  }
  const employee = state.users.find(
    user =>
      user.id === device.assignedUserId &&
      user.sbuId === device.sbuId &&
      user.isActive &&
      user.roleName === 'EMPLOYEE',
  );
  const sample = device.capabilities.storageHealth;
  if (!employee || !sample || sample.employeeId !== employee.id || !sample.incident) {
    return [];
  }
  const alerts: DesktopAlertItem[] = [
    createDesktopAlertItem(sample.incident.id, 'INCIDENT_OPENED', sample.incident.openedAt),
  ];
  if (sample.incident.recoveredAt) {
    alerts.push(createDesktopAlertItem(sample.incident.id, 'INCIDENT_RECOVERED', sample.incident.recoveredAt));
  }
  return alerts;
}
