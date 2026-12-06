/**
 * USER_CONSENTED_LOW_RISK: Detect -> Ask permission -> Auto-fix -> Verify, for one allowlisted, reversible fix on
 * the signed-in employee's own enrolled device.
 *
 * Security wall
 * - AI output never authorizes or dispatches anything; the only inputs are the signed-in requester, their own
 *   enrolled device and a server-confirmed LOW/MEDIUM incident on it.
 * - Every fix needs: a fresh signed read-only dry run (manifest digest), an explicit click that creates a single-use
 *   15-minute consent bound to that digest, device, runbook version and parameters (immutable audit event), exactly
 *   one dispatch (re-checked immediately before signing), and a separate read-only readback job afterwards.
 * - Records live in `device.capabilities.userConsentedRepairs` (JSON on both stores); the nonce is stored hashed.
 */
import crypto from 'node:crypto';
import { getRegistryCommand, validateCommandParameters } from '../../../packages/shared/src/command-registry.ts';
import { corporateActionFor, corporateDiagnosticId, corporateRepairVersion, corporateRunbooks, type CorporateAction } from '../../../packages/shared/src/corporate-runbooks.ts';
import { USER_CONSENT_TTL_MS, evaluateUserConsentedRepair } from '../../../packages/shared/src/repair-policy.ts';
import type {
  CommandRegistryEntry, ManagedDevice, ProactiveHealthIncident, TerminalExecutionJob, User,
} from '../../../packages/shared/src/index.ts';
import { ValidationError } from '../../../packages/shared/src/index.ts';
import { requireFreshManifest, terminalBindingDigest } from './repair-authorization.ts';
import type { DatabaseState } from './store.ts';

export type SafeFixState = 'PREPARING' | 'READY' | 'UNAVAILABLE' | 'EXPIRED' | 'RUNNING' | 'VERIFYING' | 'FIXED' | 'FAILED' | 'CONFIRMED' | 'HANDED_OFF';

export interface UserConsentedRepairRecord {
  id: string;
  incidentId: string;
  deviceId: string;
  sbuId: string;
  requesterId: string;
  action: CorporateAction;
  commandId: string;
  commandVersion: string;
  parameters: Record<string, string>;
  state: SafeFixState;
  reason: string | null;
  nonceHash: string;
  manifestJobId: string;
  manifestDigest: string | null;
  manifestFinishedAt: string | null;
  preview: { files: number | null; bytes: number | null } | null;
  consent: { id: string; approvedAt: string; expiresAt: string; bindingDigest: string; dispatchedAt: string | null } | null;
  repairJobId: string | null;
  verifyJobId: string | null;
  audited: string[];
  createdAt: string;
  updatedAt: string;
}

type Verify = (job: TerminalExecutionJob, device: ManagedDevice) => 'SEALED' | 'LEGACY' | null;
type Audit = (action: string, device: ManagedDevice, details: Record<string, unknown>, actor?: User | null) => void;
export interface ConsentJobFactory {
  createUserConsentedJob(state: DatabaseState, input: {
    device: ManagedDevice; entry: CommandRegistryEntry; parameters: Record<string, unknown>; requester: User;
    idempotencyKey: string; policyReason: string; parametersHash?: string;
  }): TerminalExecutionJob;
}

const MANIFEST_TTL_MS = 10 * 60_000;
const ACTIVE: SafeFixState[] = ['PREPARING', 'READY', 'RUNNING', 'VERIFYING'];
const fail = (httpStatus: number, code: string, message: string) => Object.assign(new ValidationError([message]), { httpStatus, errorCode: code });
const hash = (value: string) => crypto.createHash('sha256').update('user-consent-nonce:' + value).digest('hex');
const records = (device: ManagedDevice) => {
  const caps = device.capabilities as typeof device.capabilities & { userConsentedRepairs?: UserConsentedRepairRecord[] };
  caps.userConsentedRepairs ??= [];
  return caps.userConsentedRepairs;
};

/** Plain-language preview for each self-service fix. */
const COPY: Record<string, { title: string; will: string; wont: string }> = {
  dns: { title: 'Refresh network address lookups', will: 'Clear your computer\'s saved website address lookups (DNS cache) so sites are looked up fresh.',
    wont: 'Your Wi-Fi, VPN and network settings are not changed.' },
  cache: { title: 'Clear the company app\'s temporary cache', will: 'Move the company app\'s temporary cache into a safe holding folder. It can be put back.',
    wont: 'Your documents and app settings are not touched.' },
  browser: { title: 'Clear the browser\'s temporary cache', will: 'Move the browser\'s temporary web and graphics cache into a safe holding folder. It can be put back. Please close the browser first.',
    wont: 'Your bookmarks, saved passwords, cookies, history and profile stay exactly as they are.' },
  audio: { title: 'Restart the sound service', will: 'Restart your computer\'s sound service. Sound may pause for a few seconds.',
    wont: 'Your sound settings and devices are not changed.' },
  mail: { title: 'Clear the mail app\'s attachment cache', will: 'Move the mail app\'s temporary attachment cache into a safe holding folder. It can be put back. Please close the mail app first.',
    wont: 'Your emails, mailboxes, accounts and passwords are not touched.' },
};
const NOT_TOUCHED = 'No personal files or passwords will be touched.';

const REASONS: Record<string, string> = {
  APP_RUNNING: 'Please close the app first, then try again.',
  CACHE_UNSAFE_CHANGED_OR_UNAVAILABLE: 'There is nothing safe to clear right now.',
  TARGET_UNAVAILABLE: 'This fix is not available on your device right now.',
  READBACK_FAILED: 'The fix ran but the check afterwards did not pass.',
};

/** Picks the one self-service fix that matches a confirmed incident and its root cause. AI output is not consulted. */
export function safeFixFor(incident: Pick<ProactiveHealthIncident, 'signal' | 'title' | 'technicalSummary'>, device: ManagedDevice):
  { action: CorporateAction; parameters: Record<string, string> } | null {
  const rootCause = device.capabilities.endpointHealth?.latestRootCause?.details;
  const top = [rootCause?.topCpuProcesses?.[0]?.name, rootCause?.topMemoryProcesses?.[0]?.name].filter(Boolean).join(' ');
  const text = `${incident.title} ${incident.technicalSummary}`;
  if (incident.signal === 'network') return { action: 'dns', parameters: {} };
  if (incident.signal === 'storage') return { action: 'cache', parameters: { cacheScope: 'aiit-corporate-app-cache' } };
  if (incident.signal === 'services' && /audio|sound|coreaudio|audiosrv|pipewire|pulse/i.test(text)) return { action: 'audio', parameters: {} };
  if (incident.signal === 'cpu' || incident.signal === 'memory') {
    const culprit = `${top} ${text}`;
    if (/google chrome|\bchrome\b/i.test(culprit)) return { action: 'browser', parameters: { browser: 'chrome' } };
    if (/microsoft edge|msedge/i.test(culprit)) return { action: 'browser', parameters: { browser: 'edge' } };
    if (/outlook/i.test(culprit)) return { action: 'mail', parameters: { mailClient: 'outlook' } };
    if (/(^|\s)mail(\s|$)/i.test(top)) return { action: 'mail', parameters: { mailClient: 'apple-mail' } };
  }
  return null;
}

function findOwn(state: DatabaseState, user: User, incidentId: string) {
  for (const device of state.managedDevices ?? []) {
    const incident = device.capabilities.endpointHealth?.incidents?.find(item => item.id === incidentId);
    // Another person's device is reported as not found, never as forbidden.
    if (incident && device.assignedUserId === user.id) return { device, incident };
  }
  throw fail(404, 'INCIDENT_NOT_FOUND', 'This issue is not available.');
}

function gate(state: DatabaseState, user: User, device: ManagedDevice, incident: ProactiveHealthIncident | undefined, commandId: string) {
  const storage = device.capabilities.storageHealth?.incident;
  return evaluateUserConsentedRepair({
    entry: getRegistryCommand(commandId, corporateRepairVersion), requester: state.users.find(u => u.id === user.id), device,
    incident: incident ?? null, otherSeverities: storage && !storage.recoveredAt ? ['HIGH'] : [],
  });
}

export function viewRecord(record: UserConsentedRepairRecord | null, incident?: ProactiveHealthIncident, device?: ManagedDevice) {
  const fix = !record && incident && device ? safeFixFor(incident, device) : null;
  const action = record?.action ?? fix?.action ?? null;
  const copy = action ? COPY[action] : null;
  return {
    incidentId: record?.incidentId ?? incident?.id ?? null,
    state: record?.state ?? (fix ? 'AVAILABLE' : 'NONE'),
    fixId: record?.id ?? null,
    runbook: action ? { id: corporateRunbooks[action].id, version: corporateRepairVersion } : null,
    title: copy?.title ?? null,
    willDo: copy?.will ?? null,
    wontTouch: copy ? [NOT_TOUCHED, copy.wont] : [],
    manifestDigest: record?.state === 'READY' ? record.manifestDigest : null,
    preview: record?.preview ?? null,
    consentExpiresAt: record?.consent?.expiresAt ?? null,
    reason: record?.reason ? (REASONS[record.reason] ?? 'This fix could not finish.') : null,
    repairAuthorized: false as const,
  };
}

/** Starts (or restarts) the read-only dry run and returns a fresh single-use consent nonce. */
export function prepareSafeFix(state: DatabaseState, service: ConsentJobFactory, user: User, incidentId: string, audit: Audit, now = Date.now()) {
  const { device, incident } = findOwn(state, user, incidentId);
  const fix = safeFixFor(incident, device);
  if (!fix) throw fail(409, 'NO_SAFE_FIX', 'There is no self-service fix for this issue. IT Support can help.');
  const commandId = corporateRunbooks[fix.action].id;
  const decision = gate(state, user, device, incident, commandId);
  if (!decision.ok) {
    audit('USER_CONSENTED_REPAIR_DENIED', device, { incidentId, commandId, code: decision.code }, user);
    throw fail(403, decision.code, decision.reason);
  }
  const list = records(device);
  const nonce = crypto.randomBytes(24).toString('hex');
  const at = new Date(now).toISOString();
  let record = list.find(item => item.incidentId === incidentId && item.requesterId === user.id && ACTIVE.includes(item.state));
  if (record && (record.state === 'RUNNING' || record.state === 'VERIFYING')) return { record, nonce: null };
  if (record && record.state === 'READY' && now - Date.parse(record.manifestFinishedAt ?? '') <= MANIFEST_TTL_MS) {
    record.nonceHash = hash(nonce);
    record.updatedAt = at;
    return { record, nonce };
  }
  if (record) { record.state = 'EXPIRED'; record.updatedAt = at; }
  const manifestEntry = getRegistryCommand(corporateDiagnosticId(fix.action, 'manifest'), corporateRepairVersion)!;
  const id = `ucr-${crypto.randomUUID()}`;
  const job = service.createUserConsentedJob(state, {
    device, entry: manifestEntry, parameters: fix.parameters, requester: user, idempotencyKey: `user-consent:${id}:manifest`,
    policyReason: 'USER_CONSENTED_LOW_RISK read-only dry run requested by the device owner.',
  });
  record = {
    id, incidentId, deviceId: device.id, sbuId: device.sbuId, requesterId: user.id, action: fix.action, commandId,
    commandVersion: corporateRepairVersion, parameters: fix.parameters, state: 'PREPARING', reason: null, nonceHash: hash(nonce),
    manifestJobId: job.id, manifestDigest: null, manifestFinishedAt: null, preview: null, consent: null, repairJobId: null,
    verifyJobId: null, audited: [], createdAt: at, updatedAt: at,
  };
  list.unshift(record);
  list.splice(20);
  audit('USER_CONSENTED_REPAIR_PREVIEW_REQUESTED', device, { incidentId, fixId: id, commandId, manifestJobId: job.id }, user);
  return { record, nonce };
}

/** Binding of the consent: device, runbook version, exact parameters, digest, incident, manifest job, requester. */
function consentBinding(record: UserConsentedRepairRecord, consentId: string) {
  return terminalBindingDigest({
    actionType: 'USER_CONSENTED_REPAIR', consentId, deviceId: record.deviceId, commandId: record.commandId, commandVersion: record.commandVersion,
    parameters: { ...record.parameters, manifestDigest: record.manifestDigest }, incidentId: record.incidentId,
    manifestJobId: record.manifestJobId, requesterId: record.requesterId,
  });
}

export function consentToFix(state: DatabaseState, service: ConsentJobFactory, user: User, incidentId: string,
  body: { manifestDigest?: unknown; consentNonce?: unknown }, verify: Verify, audit: Audit, now = Date.now()) {
  const { device, incident } = findOwn(state, user, incidentId);
  const record = records(device).find(item => item.incidentId === incidentId && item.requesterId === user.id && item.state !== 'EXPIRED');
  if (!record) throw fail(409, 'PREVIEW_REQUIRED', 'Review the safe fix preview first.');
  if (record.consent) throw fail(409, 'CONSENT_ALREADY_USED', 'This fix was already approved once.');
  if (record.state !== 'READY') throw fail(409, 'PREVIEW_NOT_READY', 'The preview is not ready yet.');
  const deny = (code: string, message: string, status = 409) => {
    audit('USER_CONSENTED_REPAIR_DENIED', device, { incidentId, fixId: record.id, code }, user);
    return fail(status, code, message);
  };
  if (typeof body.consentNonce !== 'string' || !/^[a-f0-9]{48}$/.test(body.consentNonce) ||
      !crypto.timingSafeEqual(Buffer.from(hash(body.consentNonce)), Buffer.from(record.nonceHash))) {
    throw deny('CONSENT_NONCE_INVALID', 'This approval link is no longer valid. Review the preview again.');
  }
  if (body.manifestDigest !== record.manifestDigest) throw deny('MANIFEST_MISMATCH', 'The preview changed. Review it again.');
  const decision = gate(state, user, device, incident, record.commandId);
  if (!decision.ok) throw deny(decision.code, decision.reason, 403);
  const entry = { ...getRegistryCommand(record.commandId, record.commandVersion)!, enabled: true };
  const parameters = validateCommandParameters(entry, device.platform, { ...record.parameters, manifestDigest: record.manifestDigest });
  try {
    const manifest = requireFreshManifest(state.terminalExecutionJobs ?? [], device, entry, String(record.manifestDigest), verify, now, parameters);
    if (manifest.jobId !== record.manifestJobId) throw fail(409, 'MANIFEST_MISMATCH', 'A newer preview exists.');
  } catch (error) {
    record.state = 'EXPIRED';
    throw deny((error as { errorCode?: string }).errorCode ?? 'MANIFEST_INVALID', 'The preview expired. Review it again.');
  }
  const at = new Date(now).toISOString();
  const consentId = `consent-${crypto.randomUUID()}`;
  record.consent = { id: consentId, approvedAt: at, expiresAt: new Date(now + USER_CONSENT_TTL_MS).toISOString(),
    bindingDigest: consentBinding(record, consentId), dispatchedAt: null };
  record.nonceHash = hash(crypto.randomBytes(24).toString('hex')); // single use
  audit('USER_CONSENTED_REPAIR_APPROVED', device, {
    incidentId, fixId: record.id, consentId, commandId: record.commandId, commandVersion: record.commandVersion,
    manifestDigest: record.manifestDigest, manifestJobId: record.manifestJobId, expiresAt: record.consent.expiresAt,
    severity: incident.severity, authorization: 'USER_CONSENTED_LOW_RISK', repairAuthorizedByAi: false,
  }, user);
  const job = service.createUserConsentedJob(state, {
    device, entry, parameters, requester: user, idempotencyKey: `user-consent:${record.id}:repair`, parametersHash: record.consent.bindingDigest,
    policyReason: `USER_CONSENTED_LOW_RISK consent ${consentId} by the device owner; single dispatch.`,
  });
  record.repairJobId = job.id;
  record.state = 'RUNNING';
  record.updatedAt = at;
  return record;
}

/**
 * Immediately before a user-consented repair is signed for the agent: the consent must exist, be unexpired and unused,
 * still bind this exact job, and the whole gate must still pass on the current incident and manifest.
 */
export function revalidateUserConsentedDispatch(state: DatabaseState, job: TerminalExecutionJob, device: ManagedDevice,
  entry: CommandRegistryEntry, verify: Verify, now = Date.now()): { ok: true } | { ok: false; code: string; reason: string } {
  const deny = (code: string, reason: string) => ({ ok: false as const, code, reason });
  const record = records(device).find(item => item.repairJobId === job.id);
  if (!record?.consent) return deny('CONSENT_REQUIRED', 'No owner consent is bound to this repair.');
  if (record.consent.dispatchedAt) return deny('CONSENT_ALREADY_DISPATCHED', 'The consent was already used for one dispatch.');
  if (Date.parse(record.consent.expiresAt) <= now) return deny('CONSENT_EXPIRED', 'The consent expired before dispatch.');
  if (consentBinding(record, record.consent.id) !== record.consent.bindingDigest || job.parametersHash !== record.consent.bindingDigest ||
      job.deviceId !== record.deviceId || job.commandId !== record.commandId || job.commandVersion !== record.commandVersion ||
      job.requestedById !== record.requesterId || job.parameters.manifestDigest !== record.manifestDigest) {
    return deny('CONSENT_BINDING_MISMATCH', 'The consent does not bind this exact repair.');
  }
  const requester = state.users.find(u => u.id === record.requesterId);
  const incident = device.capabilities.endpointHealth?.incidents?.find(item => item.id === record.incidentId);
  if (!requester) return deny('REQUESTER_NOT_AUTHORIZED', 'The requester is unavailable.');
  const decision = gate(state, requester, device, incident, entry.id);
  if (!decision.ok) return deny(decision.code, decision.reason);
  try {
    const manifest = requireFreshManifest(state.terminalExecutionJobs ?? [], device, entry, String(record.manifestDigest), verify, now, job.parameters);
    if (manifest.jobId !== record.manifestJobId) return deny('MANIFEST_MISMATCH', 'A newer manifest supersedes the consent.');
  } catch (error) {
    return deny((error as { errorCode?: string }).errorCode ?? 'MANIFEST_INVALID', (error as Error).message);
  }
  record.consent.dispatchedAt = new Date(now).toISOString();
  return { ok: true };
}

const done = (status: TerminalExecutionJob['status']) => !['AWAITING_APPROVAL', 'QUEUED', 'DISPATCHED', 'RUNNING', 'VERIFYING'].includes(status);
const outcome = (job: TerminalExecutionJob) => { try { return String(JSON.parse(job.stdoutPreview).outcome ?? ''); } catch { return ''; } };

/** Moves every user-consented fix on this device forward. Safe to call repeatedly. */
export function advanceUserConsentedRepairs(state: DatabaseState, service: ConsentJobFactory, device: ManagedDevice, verify: Verify, audit: Audit, now = Date.now()) {
  const jobs = state.terminalExecutionJobs ?? [];
  const find = (id: string | null) => (id ? jobs.find(job => job.id === id) : undefined);
  const once = (record: UserConsentedRepairRecord, action: string, details: Record<string, unknown>) => {
    if (record.audited.includes(action)) return;
    record.audited.push(action);
    audit(action, device, { incidentId: record.incidentId, fixId: record.id, consentId: record.consent?.id ?? null,
      commandId: record.commandId, commandVersion: record.commandVersion, ...details });
  };
  let changed = false;
  for (const record of device.capabilities ? records(device) : []) {
    const before = record.state;
    const at = new Date(now).toISOString();
    if (record.state === 'PREPARING') {
      const job = find(record.manifestJobId);
      if (job && done(job.status)) {
        let report: { outcome?: string; manifestDigest?: string; files?: number; bytes?: number } = {};
        try { report = JSON.parse(job.stdoutPreview); } catch { /* invalid evidence */ }
        if (job.status === 'SUCCEEDED' && report.outcome === 'MANIFEST_READY' && verify(job, device) === 'SEALED' && /^[a-f0-9]{64}$/.test(report.manifestDigest ?? '')) {
          Object.assign(record, { state: 'READY', manifestDigest: report.manifestDigest, manifestFinishedAt: job.finishedAt,
            preview: { files: typeof report.files === 'number' ? report.files : null, bytes: typeof report.bytes === 'number' ? report.bytes : null } });
        } else {
          Object.assign(record, { state: 'UNAVAILABLE', reason: report.outcome || 'TARGET_UNAVAILABLE' });
        }
      }
    } else if (record.state === 'READY' && now - Date.parse(record.manifestFinishedAt ?? '') > MANIFEST_TTL_MS) {
      record.state = 'EXPIRED';
    } else if (record.state === 'RUNNING') {
      const job = find(record.repairJobId);
      if (record.consent?.dispatchedAt) once(record, 'USER_CONSENTED_REPAIR_DISPATCHED', { jobId: record.repairJobId, dispatchedAt: record.consent.dispatchedAt });
      if (job && done(job.status)) {
        if (job.status === 'SUCCEEDED') {
          // Independent readback: a separate read-only job, signed and dispatched on its own.
          const verifyEntry = getRegistryCommand(corporateDiagnosticId(record.action, 'verify'), corporateRepairVersion)!;
          try {
            const check = service.createUserConsentedJob(state, {
              device, entry: verifyEntry, parameters: { ...record.parameters, manifestDigest: record.manifestDigest },
              requester: state.users.find(u => u.id === record.requesterId)!, idempotencyKey: `user-consent:${record.id}:verify`,
              policyReason: 'USER_CONSENTED_LOW_RISK independent post-fix readback.',
            });
            Object.assign(record, { state: 'VERIFYING', verifyJobId: check.id });
          } catch {
            Object.assign(record, { state: 'FAILED', reason: 'READBACK_FAILED' });
          }
        } else {
          Object.assign(record, { state: 'FAILED', reason: outcome(job) || job.status });
        }
      }
    } else if (record.state === 'VERIFYING') {
      const job = find(record.verifyJobId);
      if (job && done(job.status)) {
        if (job.status === 'SUCCEEDED' && outcome(job) === 'VERIFIED') record.state = 'FIXED';
        else Object.assign(record, { state: 'FAILED', reason: 'READBACK_FAILED' });
      }
    }
    if (record.state === 'FIXED') once(record, 'USER_CONSENTED_REPAIR_VERIFIED', { repairJobId: record.repairJobId, verifyJobId: record.verifyJobId });
    if (record.state === 'FAILED' && record.consent) once(record, 'USER_CONSENTED_REPAIR_FAILED', { repairJobId: record.repairJobId, verifyJobId: record.verifyJobId, reason: record.reason });
    if (record.state !== before) { record.updatedAt = at; changed = true; }
  }
  return changed;
}

export function safeFixStatus(state: DatabaseState, user: User, incidentId: string) {
  const { device, incident } = findOwn(state, user, incidentId);
  const record = records(device).find(item => item.incidentId === incidentId && item.requesterId === user.id) ?? null;
  return { device, incident, record };
}

/** "Yes, it's working" closes the loop; "Still having trouble" hands over to IT with the full context. */
export function recordSafeFixFeedback(state: DatabaseState, user: User, incidentId: string, working: boolean, audit: Audit, now = Date.now()) {
  const { device, incident, record } = safeFixStatus(state, user, incidentId);
  if (!record || !['FIXED', 'FAILED', 'UNAVAILABLE'].includes(record.state)) throw fail(409, 'FEEDBACK_NOT_EXPECTED', 'There is no finished fix to confirm.');
  record.state = working && record.state === 'FIXED' ? 'CONFIRMED' : 'HANDED_OFF';
  record.updatedAt = new Date(now).toISOString();
  audit(record.state === 'CONFIRMED' ? 'USER_CONSENTED_REPAIR_CONFIRMED_BY_USER' : 'USER_CONSENTED_REPAIR_HANDED_OFF', device,
    { incidentId, fixId: record.id, consentId: record.consent?.id ?? null }, user);
  return { record, handoff: record.state === 'HANDED_OFF' ? handoffDraft(record, incident) : null };
}

export function handoffDraft(record: UserConsentedRepairRecord | null, incident: ProactiveHealthIncident) {
  const action = record?.action;
  return {
    title: `Device issue: ${incident.title}`.slice(0, 140),
    description: [
      `AIIT detected: ${incident.employeeSummary}`,
      action ? `Self-service fix tried: ${COPY[action].title} (${corporateRunbooks[action].id}@${corporateRepairVersion}).` : 'No self-service fix was run.',
      record?.state === 'FAILED' ? 'The check after the fix did not pass.' : record ? 'The issue continued after the fix.' : '',
      `Incident: ${incident.id} (${incident.severity}).`,
    ].filter(Boolean).join('\n'),
  };
}

export { corporateActionFor };

/** What the device owner sees for one incident: AVAILABLE only when the whole gate passes right now; IT_ONLY otherwise. */
export function safeFixForViewer(state: DatabaseState, user: User, device: ManagedDevice, incident: ProactiveHealthIncident) {
  if (device.assignedUserId !== user.id) return null;
  const record = records(device).find(item => item.incidentId === incident.id && item.requesterId === user.id) ?? null;
  if (record && record.state !== 'EXPIRED') return viewRecord(record);
  if (incident.status !== 'OPEN') return null;
  const fix = safeFixFor(incident, device);
  const decision = fix ? gate(state, user, device, incident, corporateRunbooks[fix.action].id) : null;
  const view = viewRecord(null, incident, device);
  return decision?.ok ? view : { ...view, state: 'IT_ONLY', reason: decision && !decision.ok ? decision.reason : 'IT Support can help with this issue.' };
}
