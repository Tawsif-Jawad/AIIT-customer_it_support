import crypto from 'node:crypto';
import { z } from 'zod';

/**
 * Fixed, data-minimized plain-language copy for desktop notifications.
 * Never includes filesystem paths, drive capacities, terminal output, runbooks, or employee PII.
 */
export const DESKTOP_ALERT_COPY = {
  INCIDENT_OPENED: {
    title: 'Your computer is running low on storage',
    body: 'Low storage can prevent apps from saving files. Open AIIT Device Health to check status or request IT assistance.',
  },
  INCIDENT_RECOVERED: {
    title: 'Storage issue resolved on your computer',
    body: 'Available storage has returned to a healthy level. Open AIIT Device Health if you still need assistance.',
  },
} as const;

export type DesktopAlertKind = keyof typeof DESKTOP_ALERT_COPY;

const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const navPathRegex = /^\/app\?incident=[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Strictly validates an individual Windows user SID (local/AD domain `S-1-5-21-...` with RID >= 1000 or >= 500,
 * excluding well-known shared/service/group SIDs, or Entra ID / AzureAD user SID `S-1-12-1-...`).
 * Rejects Everyone (S-1-1-0), Authenticated Users (S-1-5-11), Users (S-1-5-32-545), SYSTEM, LocalService, etc.
 */
export function isSpecificWindowsUserSid(sid: string): boolean {
  if (typeof sid !== 'string') return false;
  if (/^S-1-12-1(?:-\d{1,12}){4}$/.test(sid)) return true;
  const domainMatch = sid.match(/^S-1-5-21(?:-\d{1,12}){3,}-(\d{1,12})$/);
  if (!domainMatch) return false;
  const rid = Number(domainMatch[1]);
  // Reject well-known domain group RIDs (512 Domain Admins, 513 Domain Users, 514 Domain Guests, 515 Domain Computers)
  if (!Number.isSafeInteger(rid) || rid < 1000) return false;
  return true;
}

export function validateHttpsPortalOrigin(originInput: string): string | null {
  try {
    const parsed = new URL(originInput);
    if (
      parsed.protocol !== 'https:' ||
      parsed.username ||
      parsed.password ||
      parsed.pathname !== '/' ||
      parsed.search ||
      parsed.hash
    ) {
      return null;
    }
    if (originInput !== parsed.origin && originInput !== `${parsed.origin}/`) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function buildSafeIncidentPortalUrl(portalOrigin: string, navigationPath: string): string | null {
  const safeOrigin = validateHttpsPortalOrigin(portalOrigin);
  if (!safeOrigin || !navPathRegex.test(navigationPath)) return null;
  const full = new URL(navigationPath, safeOrigin);
  if (full.origin !== safeOrigin || full.protocol !== 'https:' || full.pathname !== '/app') return null;
  const incident = full.searchParams.get('incident');
  if (!incident || !uuidRegex.test(incident) || [...full.searchParams.keys()].length !== 1) return null;
  return `${safeOrigin}/app?incident=${incident.toLowerCase()}`;
}

export const desktopAlertItemSchema = z.strictObject({
  alertId: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:(?:INCIDENT_OPENED|INCIDENT_RECOVERED)$/i),
  incidentId: z.string().regex(uuidRegex),
  kind: z.enum(['INCIDENT_OPENED', 'INCIDENT_RECOVERED']),
  occurredAt: z.iso.datetime(),
  title: z.enum([DESKTOP_ALERT_COPY.INCIDENT_OPENED.title, DESKTOP_ALERT_COPY.INCIDENT_RECOVERED.title]),
  body: z.enum([DESKTOP_ALERT_COPY.INCIDENT_OPENED.body, DESKTOP_ALERT_COPY.INCIDENT_RECOVERED.body]),
  navigationPath: z.string().regex(navPathRegex),
}).refine(
  row =>
    row.alertId.toLowerCase() === `${row.incidentId.toLowerCase()}:${row.kind.toLowerCase()}` &&
    row.title === DESKTOP_ALERT_COPY[row.kind].title &&
    row.body === DESKTOP_ALERT_COPY[row.kind].body &&
    row.navigationPath.toLowerCase() === `/app?incident=${row.incidentId.toLowerCase()}`,
  { message: 'Alert fields must match canonical incident ID and fixed copy.' },
);

export type DesktopAlertItem = z.infer<typeof desktopAlertItemSchema>;

export const desktopAlertEnvelopeSchema = z.strictObject({
  version: z.literal(1),
  generatedAt: z.iso.datetime(),
  portalOrigin: z.string().refine(val => validateHttpsPortalOrigin(val) !== null, {
    message: 'Portal origin must be an explicit HTTPS origin.',
  }),
  alerts: z.array(desktopAlertItemSchema).max(8),
});

export type DesktopAlertEnvelope = z.infer<typeof desktopAlertEnvelopeSchema>;

export function createDesktopAlertItem(incidentId: string, kind: DesktopAlertKind, occurredAt: string): DesktopAlertItem {
  const normalizedId = incidentId.toLowerCase();
  const copy = DESKTOP_ALERT_COPY[kind];
  return desktopAlertItemSchema.parse({
    alertId: `${normalizedId}:${kind}`,
    incidentId: normalizedId,
    kind,
    occurredAt,
    title: copy.title,
    body: copy.body,
    navigationPath: `/app?incident=${normalizedId}`,
  });
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function desktopToastTag(alertId: string): string {
  // Windows WinRT ToastNotification.Tag is limited to 16 characters (64 in newer builds; 16 is universally safe).
  return crypto.createHash('sha256').update(alertId, 'utf8').digest('hex').slice(0, 16);
}

export function buildWindowsToastXml(alert: DesktopAlertItem, portalOrigin: string): string | null {
  const parsed = desktopAlertItemSchema.safeParse(alert);
  if (!parsed.success) return null;
  const launchUrl = buildSafeIncidentPortalUrl(portalOrigin, parsed.data.navigationPath);
  if (!launchUrl) return null;
  return [
    `<toast activationType="protocol" launch="${escapeXml(launchUrl)}">`,
    `  <visual>`,
    `    <binding template="ToastGeneric">`,
    `      <text>${escapeXml(parsed.data.title)}</text>`,
    `      <text>${escapeXml(parsed.data.body)}</text>`,
    `    </binding>`,
    `  </visual>`,
    `</toast>`,
  ].join('\n');
}

export interface DesktopNotificationPolicyState {
  orgToastDisabled?: boolean;
  userOrFocusAssistSuppressed?: boolean;
}

const MAX_SEEN_LEDGER = 128;

export function reconcileDesktopAlerts(
  rawEnvelope: unknown,
  expectedPortalOrigin: string,
  seenAlertIds: readonly string[],
  policy: DesktopNotificationPolicyState = {},
): {
  validEnvelope: boolean;
  suppressedByPolicy: boolean;
  deliverable: Array<{ alert: DesktopAlertItem; launchUrl: string; toastTag: string; toastXml: string }>;
  nextSeenAlertIds: string[];
} {
  const safeExpectedOrigin = validateHttpsPortalOrigin(expectedPortalOrigin);
  const parsed = desktopAlertEnvelopeSchema.safeParse(rawEnvelope);
  if (!safeExpectedOrigin || !parsed.success || validateHttpsPortalOrigin(parsed.data.portalOrigin) !== safeExpectedOrigin) {
    return {
      validEnvelope: false,
      suppressedByPolicy: false,
      deliverable: [],
      nextSeenAlertIds: [...seenAlertIds].slice(-MAX_SEEN_LEDGER),
    };
  }

  if (policy.orgToastDisabled || policy.userOrFocusAssistSuppressed) {
    return {
      validEnvelope: true,
      suppressedByPolicy: true,
      deliverable: [],
      nextSeenAlertIds: [...seenAlertIds].slice(-MAX_SEEN_LEDGER),
    };
  }

  const seen = new Set(seenAlertIds);
  const ordered = [...parsed.data.alerts].sort((a, b) => {
    const timeDiff = Date.parse(a.occurredAt) - Date.parse(b.occurredAt);
    if (timeDiff !== 0) return timeDiff;
    return a.kind === 'INCIDENT_OPENED' ? -1 : 1;
  });

  const deliverable: Array<{ alert: DesktopAlertItem; launchUrl: string; toastTag: string; toastXml: string }> = [];
  const updatedLedger = [...seenAlertIds];

  for (const alert of ordered) {
    if (seen.has(alert.alertId)) continue;
    const launchUrl = buildSafeIncidentPortalUrl(safeExpectedOrigin, alert.navigationPath);
    const toastXml = buildWindowsToastXml(alert, safeExpectedOrigin);
    if (!launchUrl || !toastXml) continue;
    seen.add(alert.alertId);
    updatedLedger.push(alert.alertId);
    deliverable.push({
      alert,
      launchUrl,
      toastTag: desktopToastTag(alert.alertId),
      toastXml,
    });
  }

  return {
    validEnvelope: true,
    suppressedByPolicy: false,
    deliverable,
    nextSeenAlertIds: updatedLedger.slice(-MAX_SEEN_LEDGER),
  };
}
