/**
 * @it-support/api — Secure Terminal Execution Service
 * Central policy-governed intermediary between AI/IT Administrators and Managed Device Agents.
 *
 * Enforces:
 * - Device enrollment with one-time expiring enrollment tokens, credential rotation & revocation
 * - Command Registry allowlisting & strict parameter validation (never raw shell strings)
 * - Risk classification & exact-parameter single-use Approval binding
 * - Replay-protected HMAC-SHA256 signed job envelopes bound to target deviceId
 * - Concurrency limits, output size caps, secret redaction & ANSI escape stripping
 * - Server-restart interruption recovery (never auto-replays non-idempotent repairs)
 * - Post-execution verification, ticket lifecycle integration, and emergency stop
 */

import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  type CommandRegistryEntry,
  DEFAULT_TERMINAL_POLICY,
  ValidationError,
  cleanDeviceIdentity,
  frameUntrustedTerminalOutputForAI,
  getRegistryCommand,
  listRegistryCommands,
  redactSensitiveData,
  sanitizeTerminalOutput,
  validateCommandParameters,
  type Approval,
  type DeviceCapability,
  type DeviceEnrollmentToken,
  type ExecutionAttemptRecord,
  type ExecutionMode,
  type ExecutionOutputChunk,
  type ManagedDevice,
  type RoleName,
  type SignedAgentJobEnvelope,
  type SupportedPlatform,
  type TerminalExecutionJob,
  type TerminalSystemPolicy,
  type User,
  AUTONOMOUS_PILOT_CEILINGS,
  AUTONOMOUS_PILOT_COMMAND,
  type AutonomousAuthorizationTerms,
  type AutonomousReservation,
  type TerminalAutonomousAuthorization,
} from '../../../packages/shared/src/index.ts';
import { bindApproval, sha256Params } from './functional-extension.ts';
import { canonicalJobSignaturePayload, verifyAgentJobEnvelope } from '../../../packages/shared/src/agent-envelope.ts';
import { cleanupPilotManifestDigest } from '../../../packages/shared/src/cleanup-pilot-manifest.ts';

export { canonicalJobSignaturePayload, verifyAgentJobEnvelope };
import { secureEqual } from './enterprise-auth.ts';
import { CACHE_CAPACITY, DISK_CAPACITY, UNSAFE_TERMINAL_REQUEST, evaluateStorageAdvisory } from './storage-advisory.ts';
import { corporateDiagnosticId, corporateRunbooks, isCorporateCommand, isCorporateRepair, type CorporateAction } from '../../../packages/shared/src/corporate-runbooks.ts';
import { PROACTIVE_INCIDENT_SEVERITY, terminalBindingDigest, highestSeverity, openProactiveIncident, requireFreshManifest, revalidateRepairForDispatch } from './repair-authorization.ts';
import { checkApproverIndependence, entryForDevice, evaluateRepairPolicy, repairOrganizationPolicy } from '../../../packages/shared/src/repair-policy.ts';
import type { DatabaseState, RequestStore } from './store.ts';
import { revalidateUserConsentedDispatch } from './user-consented-repair.ts';

function getJobSigningSecret(): string {
  return process.env.TERMINAL_SIGNING_SECRET || process.env.JWT_SIGNING_SECRET || 'aiit-terminal-job-signing-secret-dev-v1';
}

export function hashAgentSecret(secret: string): string {
  return crypto.createHash('sha256').update(secret, 'utf8').digest('hex');
}

export function signAgentJobEnvelope(
  payload: Omit<SignedAgentJobEnvelope, 'signature'>,
  agentSharedSecretHash: string
): SignedAgentJobEnvelope {
  // Derive device-bound signing key from server secret + device credential hash
  const derivedKey = crypto
    .createHmac('sha256', getJobSigningSecret())
    .update(`device-job-key:${payload.deviceId}:${agentSharedSecretHash}`)
    .digest();
  const signature = crypto
    .createHmac('sha256', derivedKey)
    .update(canonicalJobSignaturePayload(payload))
    .digest('hex');
  return { ...payload, signature };
}

export function deriveDeviceVerificationKey(deviceId: string, credentialSecret: string): Buffer {
  const credHash = hashAgentSecret(credentialSecret);
  return crypto
    .createHmac('sha256', getJobSigningSecret())
    .update(`device-job-key:${deviceId}:${credHash}`)
    .digest();
}

const SEALED_RESULT_COMMANDS = new Set([DISK_CAPACITY, CACHE_CAPACITY, 'diag.system.cleanup_manifest', 'repair.system.cleanup_approved_temp',
  ...(Object.keys(corporateRunbooks) as CorporateAction[]).map(action => corporateDiagnosticId(action, 'manifest')),
  ...Object.values(corporateRunbooks).map(runbook => runbook.id),
]);

function storageEvidenceSeal(job: TerminalExecutionJob, attempt: ExecutionAttemptRecord): string {
  return crypto.createHmac('sha256', getJobSigningSecret())
    .update(JSON.stringify(['storage-evidence-v1', job.id, job.ticketId, job.deviceId, job.sbuId,
      job.commandId, job.commandVersion, job.dispatchedEnvelope?.signature, Date.parse(job.finishedAt ?? ''), job.stdoutPreview,
      job.stderrPreview, attempt.attemptNumber, attempt.finishedAt, job.verification?.checkedAt,
      job.verification?.details.injectionFlagged, job.verification?.details.stdoutTruncated,
      job.verification?.details.stderrTruncated]))
    .digest('hex');
}

export function verifyStorageEvidence(job: TerminalExecutionJob, device: ManagedDevice, historicalReplay = false): 'SEALED' | 'LEGACY' | null {
  const envelope = job.dispatchedEnvelope;
  if (!envelope || envelope.jobId !== job.id || envelope.deviceId !== device.id ||
      envelope.commandId !== job.commandId || envelope.commandVersion !== job.commandVersion ||
      job.status !== 'SUCCEEDED' || job.exitCode !== 0 || !job.verification?.verified ||
      job.verification.details.injectionFlagged || job.verification.details.stdoutTruncated ||
      job.verification.details.stderrTruncated || job.stderrPreview.trim()) return null;
  const attempt = job.attempts.find(item => item.attemptNumber === envelope.attemptNumber);
  if (!attempt || attempt.agentId !== device.id || attempt.exitCode !== 0 || attempt.outcome !== 'SUCCEEDED' ||
      attempt.cancelled || attempt.timedOut || attempt.stdoutTruncated || attempt.stderrTruncated ||
      Date.parse(job.finishedAt ?? '') !== Date.parse(attempt.finishedAt ?? '') ||
      attempt.stdout !== job.stdoutPreview || attempt.stderr !== job.stderrPreview) return null;
  const {signature, ...unsigned} = envelope;
  if (typeof signature !== 'string' || !/^[a-f0-9]{64}$/.test(signature)) return null;
  const seal = job.verification.details.storageEvidenceSeal;
  if (seal !== undefined) {
    return typeof seal === 'string' && secureEqual(seal, storageEvidenceSeal(job, attempt)) ? 'SEALED' : null;
  }
  if (!historicalReplay || job.commandId !== DISK_CAPACITY) return null;
  return secureEqual(signature, signAgentJobEnvelope(unsigned, device.credentialHash).signature) ? 'LEGACY' : null;
}

export class TerminalExecutionService {
  private readonly store: RequestStore;
  private readonly streamEmitter = new EventEmitter();
  private readonly liveChunks = new Map<string, ExecutionOutputChunk[]>();
  private reconciledStartup = false;

  constructor(store: RequestStore) {
    this.store = store;
    this.streamEmitter.setMaxListeners(200);
  }

  private ensureCollections(state: DatabaseState) {
    state.managedDevices ??= [];
    state.deviceEnrollmentTokens ??= [];
    state.terminalExecutionJobs ??= [];
    state.terminalPolicy ??= structuredClone(DEFAULT_TERMINAL_POLICY);
    state.terminalAutonomousAuthorizations ??= [];
    return {
      authorizations: state.terminalAutonomousAuthorizations,
      devices: state.managedDevices,
      tokens: state.deviceEnrollmentTokens,
      jobs: state.terminalExecutionJobs,
      policy: state.terminalPolicy,
    };
  }

  /**
   * Reconciles jobs that were left in RUNNING/DISPATCHED across an API restart.
   * Non-idempotent/repair jobs are NEVER automatically re-queued; they enter INTERRUPTED_NEEDS_REVIEW.
   */
  public reconcileInterruptedJobsOnStartup(): number {
    if (this.reconciledStartup) return 0;
    this.reconciledStartup = true;
    try {
      const state = this.store.getState();
      const { jobs } = this.ensureCollections(state);
      let updated = 0;
      const now = new Date().toISOString();
      for (const job of jobs) {
        if (job.status === 'RUNNING' || job.status === 'DISPATCHED' || job.status === 'VERIFYING') {
          job.status = 'INTERRUPTED_NEEDS_REVIEW';
          job.finishedAt = now;
          job.updatedAt = now;
          job.rollbackStatus = job.riskLevel === 'LOW' ? 'NOT_APPLICABLE' : 'NOT_REVERSIBLE';
          job.rollbackNotes = 'Server restarted while job was in-flight; automatic replay suppressed for safety.';
          updated++;
        }
      }
      if (updated > 0) this.store.persist();
      return updated;
    } catch {
      return 0;
    }
  }

  public getPolicy(state: DatabaseState): TerminalSystemPolicy {
    return this.ensureCollections(state).policy;
  }

  public computeEffectiveDeviceStatus(device: ManagedDevice, policy: TerminalSystemPolicy, nowMs = Date.now()): ManagedDevice {
    if (device.status === 'REVOKED' || device.status === 'PENDING_ENROLLMENT') {
      return device;
    }
    const lastBeat = device.lastHeartbeatAt ? Date.parse(device.lastHeartbeatAt) : 0;
    const isOnline = Number.isFinite(lastBeat) && nowMs - lastBeat <= policy.heartbeatStaleMs;
    return {
      ...device,
      status: isOnline ? 'ONLINE' : 'OFFLINE',
    };
  }

  public sanitizeDeviceForViewer(device: ManagedDevice, policy: TerminalSystemPolicy): Omit<ManagedDevice, 'credentialHash'> {
    const effective = this.computeEffectiveDeviceStatus(device, policy);
    const { credentialHash: _secret, ...publicView } = effective;
    const { storageHealth: _health, endpointHealth: _multi, ...publicCapabilities } = publicView.capabilities;
    return { ...publicView, capabilities: publicCapabilities };
  }

  // ==========================================================================
  // 1. DEVICE ENROLLMENT, AUTHENTICATION, ROTATION & REVOCATION
  // ==========================================================================

  private verifyEnrollmentScope(
    state: DatabaseState,
    hostname: string,
    scope: {sbuId: string; assignedUserId?: string | null; assetId?: string | null},
    options: { allowExistingHostname?: boolean } = {},
  ): void {
    if (!state.sbus.some(sbu => sbu.id === scope.sbuId)) {
      throw new ValidationError(['Target SBU does not exist.']);
    }
    if (scope.assignedUserId && !state.users.some(user =>
      user.id === scope.assignedUserId && user.isActive && user.sbuId === scope.sbuId)) {
      throw new ValidationError(['Assigned user must be active in the target SBU.']);
    }
    if (scope.assetId && !state.assets.some(asset => asset.id === scope.assetId && asset.sbuId === scope.sbuId)) {
      throw new ValidationError(['Assigned asset must belong to the target SBU.']);
    }
    if (!options.allowExistingHostname && this.ensureCollections(state).devices.some(device =>
      device.sbuId === scope.sbuId && device.hostname.toLowerCase() === hostname.toLowerCase() &&
      device.status !== 'REVOKED' && !device.revokedAt)) {
      throw new ValidationError(['An active enrollment already exists for this hostname in the target SBU. Revoke it before replacing the agent.']);
    }
  }

  public issueEnrollmentToken(
    state: DatabaseState,
    actor: User,
    input: {
      expectedHostname: string;
      platform: SupportedPlatform;
      sbuId?: string;
      assignedUserId?: string | null;
      assetId?: string | null;
      ttlMinutes?: number;
      /** Revoke any active computer with this hostname in the target SBU first (a reinstall or replacement). */
      replaceExisting?: boolean;
    }
  ): { enrollmentToken: string; record: DeviceEnrollmentToken; replacedDevices: ManagedDevice[] } {
    if (!['IT_ADMIN', 'CTO'].includes(actor.roleName)) {
      throw new ValidationError(['Only IT Administrators or the CTO may issue device enrollment tokens.']);
    }
    const hostname = typeof input.expectedHostname === 'string' ? input.expectedHostname.trim() : '';
    if (!hostname || hostname.length > 128 || !/^[a-zA-Z0-9._-]+$/.test(hostname)) {
      throw new ValidationError(['expectedHostname must be a valid hostname (1-128 alphanumeric/dot/hyphen characters).']);
    }
    if (!['windows', 'linux', 'macos'].includes(input.platform)) {
      throw new ValidationError(['platform must be windows, linux, or macos.']);
    }
    const assignedUserId = input.assignedUserId || null;
    let targetSbuId = input.sbuId || actor.sbuId;
    if (assignedUserId) {
      const assignee = state.users.find(user => user.id === assignedUserId && user.isActive && user.roleName !== 'SYSTEM_SERVICE');
      if (!assignee) throw new ValidationError(['Assigned user must be an active office account.']);
      if (input.sbuId && input.sbuId !== assignee.sbuId) {
        throw new ValidationError(['Assigned user must be active in the target SBU.']);
      }
      // IT often works from a corporate unit. The device belongs to the person's own unit.
      if (!input.sbuId) targetSbuId = assignee.sbuId;
    }
    const replaceExisting = input.replaceExisting === true;
    this.verifyEnrollmentScope(state, hostname, { ...input, assignedUserId, sbuId: targetSbuId }, { allowExistingHostname: replaceExisting });
    // Only after every other check passed, so a refused request never revokes anything.
    const replacedDevices = replaceExisting
      ? this.ensureCollections(state).devices
        .filter(device => device.sbuId === targetSbuId && device.hostname.toLowerCase() === hostname.toLowerCase() &&
          device.status !== 'REVOKED' && !device.revokedAt)
        .map(device => this.revokeDevice(state, device.id, `Replaced by a new enrollment for ${hostname}`))
      : [];

    const { tokens } = this.ensureCollections(state);
    const rawToken = `enr_${crypto.randomBytes(24).toString('hex')}`;
    const ttl = Math.min(1440, Math.max(1, Number(input.ttlMinutes || 30)));
    const now = new Date();
    const record: DeviceEnrollmentToken = {
      id: `enrtok-${crypto.randomUUID()}`,
      tokenHash: hashAgentSecret(rawToken),
      expectedHostname: hostname,
      platform: input.platform,
      sbuId: targetSbuId,
      assignedUserId,
      assetId: input.assetId || null,
      issuedById: actor.id,
      expiresAt: new Date(now.getTime() + ttl * 60_000).toISOString(),
      consumedAt: null,
      consumedByDeviceId: null,
      createdAt: now.toISOString(),
    };
    tokens.unshift(record);
    return { enrollmentToken: rawToken, record, replacedDevices };
  }

  /**
   * IT names (or changes) the person a connected computer belongs to, without revoking it. The owner must be an active office
   * account in the computer's own SBU. Sessions opened from this computer end, because they were the old owner's (PostgreSQL
   * does the same with a trigger on assignedUserId).
   */
  public assignDeviceOwner(state: DatabaseState, actor: User, deviceId: string, userId: string): { device: ManagedDevice; previousUserId: string | null } {
    if (!['IT_ADMIN', 'CTO'].includes(actor.roleName)) {
      throw new ValidationError(['Only IT Administrators or the CTO may change who a computer belongs to.']);
    }
    const device = this.ensureCollections(state).devices.find(item => item.id === deviceId);
    if (!device || device.status === 'REVOKED' || device.revokedAt) throw new ValidationError(['Device not found or revoked.']);
    const owner = state.users.find(user => user.id === userId && user.isActive && ['EMPLOYEE', 'IT_ADMIN', 'CTO'].includes(user.roleName) && !user.autoJoinPending);
    if (!owner) throw new ValidationError(['The new owner must be an active employee, IT administrator or CTO account.']);
    if (owner.sbuId !== device.sbuId) throw new ValidationError(['The new owner must be active in the same SBU as the computer.']);
    const previousUserId = device.assignedUserId ?? null;
    if (previousUserId === owner.id) return { device, previousUserId };
    device.assignedUserId = owner.id;
    device.updatedAt = new Date().toISOString();
    if (state.authSessions) state.authSessions = state.authSessions.filter(session => session.activeDeviceId !== device.id);
    return { device, previousUserId };
  }

  public enrollDeviceWithToken(
    state: DatabaseState,
    input: {
      enrollmentToken: string;
      hostname: string;
      displayName?: string;
      platform: SupportedPlatform;
      osVersion: string;
      arch: string;
      agentVersion: string;
      capabilities: Partial<DeviceCapability>;
      ipAddress: string;
    }
  ): {
    device: Omit<ManagedDevice, 'credentialHash'>;
    credentialId: string;
    credentialSecret: string;
    jobVerificationKeyHex: string;
  } {
    const { devices, tokens, policy } = this.ensureCollections(state);
    if (policy.emergencyStopActive) {
      throw new ValidationError(['Emergency stop is active; new device enrollments are suspended.']);
    }
    const rawToken = typeof input.enrollmentToken === 'string' ? input.enrollmentToken.trim() : '';
    if (!rawToken) throw new ValidationError(['enrollmentToken is required.']);

    const tokenHash = hashAgentSecret(rawToken);
    const tokenRecord = tokens.find(t => secureEqual(t.tokenHash, tokenHash));
    if (!tokenRecord) {
      throw new ValidationError(['Invalid enrollment token.']);
    }
    if (tokenRecord.consumedAt) {
      throw new ValidationError(['Enrollment token has already been consumed.']);
    }
    if (Date.parse(tokenRecord.expiresAt) <= Date.now()) {
      throw new ValidationError(['Enrollment token has expired.']);
    }
    const hostname = typeof input.hostname === 'string' ? input.hostname.trim() : '';
    if (hostname.toLowerCase() !== tokenRecord.expectedHostname.toLowerCase()) {
      throw new ValidationError(['Device hostname does not match enrollment authorization.']);
    }
    if (input.platform !== tokenRecord.platform) {
      throw new ValidationError(['Device platform does not match enrollment authorization.']);
    }

    this.verifyEnrollmentScope(state,hostname,tokenRecord);
    const enrolled = this.createEnrolledDevice(state, { ...input, hostname }, {
      sbuId: tokenRecord.sbuId, assignedUserId: tokenRecord.assignedUserId, assetId: tokenRecord.assetId,
      enrolledById: tokenRecord.issuedById, approvalStatus: 'APPROVED',
    });
    tokenRecord.consumedAt = enrolled.device.enrolledAt;
    tokenRecord.consumedByDeviceId = enrolled.device.id;
    return enrolled;
  }

  /**
   * A device that joined by itself (plug-and-play), owned by a new account made for it, waiting for the CTO. The caller
   * has checked that auto-join is allowed and made the owner; the same hostname rules as a token enrollment apply.
   */
  public autoEnrollDevice(
    state: DatabaseState,
    owner: User,
    input: Omit<Parameters<TerminalExecutionService['enrollDeviceWithToken']>[1], 'enrollmentToken'>
  ) {
    const { policy } = this.ensureCollections(state);
    if (policy.emergencyStopActive) {
      throw new ValidationError(['Emergency stop is active; new device enrollments are suspended.']);
    }
    this.verifyEnrollmentScope(state, input.hostname, { sbuId: owner.sbuId, assignedUserId: owner.id, assetId: null });
    return this.createEnrolledDevice(state, input, {
      sbuId: owner.sbuId, assignedUserId: owner.id, assetId: null, enrolledById: owner.id, approvalStatus: 'PENDING',
    });
  }

  private createEnrolledDevice(
    state: DatabaseState,
    input: Omit<Parameters<TerminalExecutionService['enrollDeviceWithToken']>[1], 'enrollmentToken'>,
    grant: { sbuId: string; assignedUserId: string | null; assetId: string | null; enrolledById: string; approvalStatus: 'PENDING' | 'APPROVED' }
  ) {
    const { devices, policy } = this.ensureCollections(state);
    const hostname = input.hostname;
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const credentialId = `agcred_${crypto.randomUUID()}`;
    const credentialSecret = `agsec_${crypto.randomBytes(32).toString('hex')}`;
    const credentialHash = hashAgentSecret(credentialSecret);
    const credentialExpiresAt = new Date(nowMs + 30 * 24 * 3600_000).toISOString();
    const deviceId = `device-${crypto.randomUUID()}`;

    const capabilities: DeviceCapability = {
      shells: Array.isArray(input.capabilities?.shells) ? input.capabilities.shells.map(String).slice(0, 6) : [],
      diagnosticCategories: ['NETWORK', 'SYSTEM', 'SERVICES', 'ENTERPRISE'],
      ...(input.capabilities?.telemetryProtocolVersion === '1.0' ? { telemetryProtocolVersion: '1.0' } : {}),
      ...(input.platform === 'linux' && input.capabilities?.storageDiagnosticVersion === '1.0.0'
        ? { storageDiagnosticVersion: '1.0.0' } : {}),
      repairCapable: Boolean(input.capabilities?.repairCapable ?? true),
      elevatedHelperConfigured: Boolean(input.capabilities?.elevatedHelperConfigured ?? false),
      agentVersion: String(input.agentVersion || '1.0.0').slice(0, 32),
      arch: String(input.arch || 'unknown').slice(0, 32),
      osRelease: String(input.osVersion || 'unknown').slice(0, 128),
      ...cleanDeviceIdentity(input.capabilities),
    };

    const device: ManagedDevice = {
      id: deviceId,
      hostname,
      displayName: (input.displayName || `${hostname} (${input.platform})`).slice(0, 120),
      platform: input.platform,
      osVersion: String(input.osVersion || 'unknown').slice(0, 128),
      arch: String(input.arch || 'unknown').slice(0, 32),
      sbuId: grant.sbuId,
      assignedUserId: grant.assignedUserId,
      assetId: grant.assetId,
      status: 'ONLINE',
      capabilities,
      agentVersion: String(input.agentVersion || '1.0.0').slice(0, 32),
      credentialId,
      credentialHash,
      credentialExpiresAt,
      signingKeyId: 'hmac-sha256-v1',
      lastHeartbeatAt: now,
      lastIpAddress: input.ipAddress,
      enrolledById: grant.enrolledById,
      enrolledAt: now,
      revokedAt: null,
      revokedReason: null,
      emergencyStopped: false,
      approvalStatus: grant.approvalStatus,
      createdAt: now,
      updatedAt: now,
    };
    devices.push(device);

    const verificationKey = deriveDeviceVerificationKey(device.id, credentialSecret);
    return {
      device: this.sanitizeDeviceForViewer(device, policy),
      credentialId,
      credentialSecret,
      jobVerificationKeyHex: verificationKey.toString('hex'),
    };
  }

  public authenticateAgentRequest(
    state: DatabaseState,
    deviceIdHeader: string | undefined,
    credentialIdHeader: string | undefined,
    secretHeader: string | undefined
  ): ManagedDevice | null {
    if (!deviceIdHeader || !credentialIdHeader || !secretHeader) return null;
    const { devices } = this.ensureCollections(state);
    const device = devices.find(d => d.id === deviceIdHeader && d.credentialId === credentialIdHeader);
    if (!device || device.status === 'REVOKED') return null;
    if (device.credentialExpiresAt && Date.parse(device.credentialExpiresAt) <= Date.now()) {
      return null;
    }
    const candidateHash = hashAgentSecret(secretHeader);
    if (!secureEqual(device.credentialHash, candidateHash)) return null;
    return device;
  }

  public rotateAgentCredential(
    state: DatabaseState,
    device: ManagedDevice,
    ttlMs = 30 * 24 * 3600_000,
    chosen: { credentialId?: unknown; credentialSecret?: unknown } = {}
  ): { credentialId: string; credentialSecret: string; credentialExpiresAt: string; jobVerificationKeyHex: string } {
    // The agent may choose the new credential itself, so it can finish a renewal whose answer was lost.
    const own = chosen.credentialId !== undefined || chosen.credentialSecret !== undefined;
    if (own && (!/^agcred_[0-9a-f-]{36}$/.test(String(chosen.credentialId)) || !/^agsec_[0-9a-f]{64}$/.test(String(chosen.credentialSecret)) ||
        this.ensureCollections(state).devices.some(other => other.id !== device.id && other.credentialId === chosen.credentialId))) {
      throw new ValidationError(['The new device credential is not valid.']);
    }
    const credentialId = own ? String(chosen.credentialId) : `agcred_${crypto.randomUUID()}`;
    const credentialSecret = own ? String(chosen.credentialSecret) : `agsec_${crypto.randomBytes(32).toString('hex')}`;
    const credentialExpiresAt = new Date(Date.now() + ttlMs).toISOString();
    device.credentialId = credentialId;
    device.credentialHash = hashAgentSecret(credentialSecret);
    device.credentialExpiresAt = credentialExpiresAt;
    device.updatedAt = new Date().toISOString();
    const verificationKey = deriveDeviceVerificationKey(device.id, credentialSecret);
    return {
      credentialId,
      credentialSecret,
      credentialExpiresAt,
      jobVerificationKeyHex: verificationKey.toString('hex'),
    };
  }

  public revokeDevice(state: DatabaseState, deviceId: string, reason: string): ManagedDevice {
    const { devices, jobs } = this.ensureCollections(state);
    const device = devices.find(d => d.id === deviceId);
    if (!device) throw new ValidationError(['Device not found.']);
    const now = new Date().toISOString();
    device.status = 'REVOKED';
    device.revokedAt = now;
    device.revokedReason = redactSensitiveData(reason.trim() || 'Revoked by administrator');
    device.updatedAt = now;
    // Sessions this device opened end with it (PostgreSQL does the same with a trigger).
    if (state.authSessions) state.authSessions = state.authSessions.filter(session => session.activeDeviceId !== device.id);

    // Cancel any pending/queued/dispatched jobs targeting this revoked device
    for (const job of jobs) {
      if (job.deviceId === device.id && ['AWAITING_APPROVAL', 'QUEUED', 'DISPATCHED', 'RUNNING'].includes(job.status)) {
        job.status = 'CANCELLED';
        job.cancelRequestedAt = now;
        job.finishedAt = now;
        job.updatedAt = now;
        job.policyReason = 'Target device was revoked.';
      }
    }
    return device;
  }

  public recordHeartbeat(
    state: DatabaseState,
    device: ManagedDevice,
    ipAddress: string,
    payload: { osVersion?: string; capabilities?: Partial<DeviceCapability> }
  ): { pendingJobCount: number; cancelJobIds: string[]; emergencyStop: boolean } {
    const { jobs, policy } = this.ensureCollections(state);
    const now = new Date().toISOString();
    device.status = 'ONLINE';
    device.lastHeartbeatAt = now;
    device.lastIpAddress = ipAddress;
    if (typeof payload.osVersion === 'string' && payload.osVersion.trim()) {
      device.osVersion = payload.osVersion.trim().slice(0, 128);
    }
    if (payload.capabilities && typeof payload.capabilities === 'object') {
      if (payload.capabilities.telemetryProtocolVersion === '1.0') {
        device.capabilities.telemetryProtocolVersion = '1.0';
      }
      if (device.platform === 'linux' && payload.capabilities.storageDiagnosticVersion === '1.0.0') {
        device.capabilities.storageDiagnosticVersion = '1.0.0';
      } else {
        delete device.capabilities.storageDiagnosticVersion;
      }
      if (Array.isArray(payload.capabilities.shells)) {
        device.capabilities.shells = payload.capabilities.shells.map(String).slice(0, 6);
      }
      if (typeof payload.capabilities.elevatedHelperConfigured === 'boolean') {
        device.capabilities.elevatedHelperConfigured = payload.capabilities.elevatedHelperConfigured;
      }
      // Absent fields (older agent, or a reading that failed) keep the last known value.
      Object.assign(device.capabilities, cleanDeviceIdentity(payload.capabilities));
    }
    device.updatedAt = now;

    const pendingJobCount = jobs.filter(j => j.deviceId === device.id && j.status === 'QUEUED').length;
    const cancelJobIds = jobs
      .filter(j => j.deviceId === device.id && j.cancelRequestedAt && ['DISPATCHED', 'RUNNING', 'CANCELLED', 'TIMED_OUT'].includes(j.status))
      .map(j => j.id);

    return {
      pendingJobCount,
      cancelJobIds,
      emergencyStop: policy.emergencyStopActive || device.emergencyStopped,
    };
  }

  // ==========================================================================
  // 2. JOB CREATION, POLICY EVALUATION & APPROVAL BINDING
  // ==========================================================================

  public createExecutionJob(
    state: DatabaseState,
    actor: User | { id: string; roleName: RoleName; sbuId: string; displayName: string },
    input: {
      idempotencyKey: string;
      deviceId: string;
      commandId: string;
      commandVersion?: string;
      parameters?: Record<string, unknown>;
      executionMode: ExecutionMode;
      ticketId?: string | null;
      approvalId?: string | null;
      justification?: string;
      /** Proactive incident this repair is requested for. Required when policy demands incident binding. */
      incidentId?: string | null;
      /** Internal only: set by the autonomous engine, never accepted from HTTP input. */
      autonomousAuthorizationId?: string;
    }
  ): { job: TerminalExecutionJob; approval?: Approval; idempotentReplay: boolean } {
    const { devices, jobs, policy } = this.ensureCollections(state);

    // 1. RBAC Check: Customers & Employees NEVER get terminal execution access
    if (actor.roleName === 'CUSTOMER' || actor.roleName === 'EMPLOYEE') {
      throw Object.assign(new ValidationError(['Direct terminal execution is strictly forbidden for Customers and Employees.']), {
        httpStatus: 403,
        errorCode: 'TERMINAL_ACCESS_DENIED',
      });
    }

    // 2. Emergency Stop Check
    if (policy.emergencyStopActive) {
      throw Object.assign(new ValidationError(['Emergency Execution Stop is active. All new terminal executions are blocked.']), {
        httpStatus: 409,
        errorCode: 'EMERGENCY_STOP_ACTIVE',
      });
    }

    // 3. Mode C Check (Restricted Maintenance Terminal disabled by default)
    if (input.executionMode === 'MODE_C_RESTRICTED_MAINTENANCE' && !policy.maintenanceModeCEnabled) {
      throw Object.assign(new ValidationError(['Mode C (Restricted Maintenance Terminal) is disabled by security policy.']), {
        httpStatus: 403,
        errorCode: 'MODE_C_DISABLED',
      });
    }

    // 4. Idempotency / Duplicate-Execution Protection
    const idemKey = typeof input.idempotencyKey === 'string' ? input.idempotencyKey.trim() : '';
    if (!idemKey || idemKey.length < 4 || idemKey.length > 128) {
      throw new ValidationError(['idempotencyKey (4-128 chars) is required to prevent duplicate execution.']);
    }
    const existingJob = jobs.find(j => j.idempotencyKey === idemKey);
    if (existingJob) {
      if (isCorporateCommand(existingJob.commandId, existingJob.commandVersion) &&
          (existingJob.sbuId !== actor.sbuId || existingJob.requestedById !== actor.id)) {
        throw Object.assign(new ValidationError(['The execution key is unavailable.']),
          { httpStatus: 409, errorCode: 'IDEMPOTENCY_KEY_UNAVAILABLE' });
      }
      return { job: existingJob, idempotentReplay: true };
    }

    // 5. Device Verification & Availability (NEVER fallback to backend host!)
    const rawDevice = devices.find(d => d.id === input.deviceId);
    if (!rawDevice) {
      throw Object.assign(new ValidationError(['Target managed device was not found.']), {
        httpStatus: 404,
        errorCode: 'DEVICE_NOT_FOUND',
      });
    }
    const device = this.computeEffectiveDeviceStatus(rawDevice, policy);
    if (device.status === 'REVOKED') {
      throw Object.assign(new ValidationError(['Target managed device is revoked and cannot receive jobs.']), {
        httpStatus: 403,
        errorCode: 'DEVICE_REVOKED',
      });
    }
    if (device.emergencyStopped) {
      throw Object.assign(new ValidationError(['Target device has an active device-level emergency stop.']), {
        httpStatus: 409,
        errorCode: 'DEVICE_EMERGENCY_STOPPED',
      });
    }
    if (device.status !== 'ONLINE') {
      throw Object.assign(
        new ValidationError([`Target device "${device.hostname}" is ${device.status}. Execution refused; backend host fallback is strictly prohibited.`]),
        { httpStatus: 409, errorCode: 'DEVICE_OFFLINE' }
      );
    }

    // 6. Ticket Association & Cross-SBU Authorization Check (if provided)
    let linkedTicket = null;
    if (input.ticketId) {
      linkedTicket = state.tickets.find(t => t.id === input.ticketId || t.ticketNumber === input.ticketId) || null;
      if (!linkedTicket) {
        throw Object.assign(new ValidationError(['Associated ticket was not found.']), {
          httpStatus: 404,
          errorCode: 'TICKET_NOT_FOUND',
        });
      }
      if (linkedTicket.sbuId !== device.sbuId) {
        throw Object.assign(
          new ValidationError([`Cross-SBU execution denied: ticket belongs to SBU ${linkedTicket.sbuId} while device "${device.hostname}" belongs to SBU ${device.sbuId}.`]),
          { httpStatus: 403, errorCode: 'CROSS_SBU_EXECUTION_DENIED' }
        );
      }
      if (device.assignedUserId && device.assignedUserId !== linkedTicket.requesterId && input.executionMode === 'MODE_A_AI_AUTOMATIC') {
        throw Object.assign(
          new ValidationError(['AI automatic execution cannot target a device assigned to a different employee than the ticket requester.']),
          { httpStatus: 403, errorCode: 'CROSS_USER_DEVICE_DENIED' }
        );
      }
    }

    // 7. Command Registry Lookup & Platform Support Check
    const entry = entryForDevice(getRegistryCommand(input.commandId, input.commandVersion), input.deviceId);
    if (!entry) {
      throw Object.assign(new ValidationError([`Command "${input.commandId}" is not in the approved Command Registry.`]), {
        httpStatus: 403,
        errorCode: 'UNREGISTERED_COMMAND_DENIED',
      });
    }
    if (isCorporateCommand(entry.id, entry.version) &&
        (actor.sbuId !== device.sbuId || !['IT_ADMIN', 'CTO'].includes(actor.roleName))) {
      throw Object.assign(new ValidationError(['Corporate runbooks require an authorized IT requester in the target business unit.']),
        { httpStatus: 403, errorCode: 'CROSS_SBU_EXECUTION_DENIED' });
    }
    if (!entry.enabled || entry.riskLevel === 'PROHIBITED') {
      throw Object.assign(new ValidationError([`Command "${entry.id}" is disabled by security policy.`]), {
        httpStatus: 403,
        errorCode: 'COMMAND_DISABLED_BY_POLICY',
      });
    }
    if (!entry.supportedPlatforms.includes(device.platform)) {
      throw Object.assign(
        new ValidationError([`Command "${entry.id}" does not support target platform "${device.platform}".`]),
        { httpStatus: 400, errorCode: 'PLATFORM_UNSUPPORTED' }
      );
    }

    // 7b. Owner-approved autonomous authorization (engine path only)
    let autonomous: TerminalAutonomousAuthorization | undefined;
    if (input.autonomousAuthorizationId !== undefined) {
      autonomous = this.ensureCollections(state).authorizations.find(a => a.id === input.autonomousAuthorizationId);
      const gate = autonomous ? this.autonomousGate(state, autonomous) : 'Authorization not found.';
      if (gate || input.executionMode !== 'MODE_A_AI_AUTOMATIC' || entry.id !== autonomous!.terms.commandId ||
          entry.version !== autonomous!.terms.commandVersion || device.id !== autonomous!.terms.deviceId) {
        throw Object.assign(new ValidationError([gate || 'Request is outside the autonomous authorization.']), {
          httpStatus: 403, errorCode: 'AUTONOMOUS_AUTHORIZATION_DENIED',
        });
      }
    }

    // 7b. Central repair policy. Incident severity (linked ticket or open proactive incident on the device,
    // whichever is higher) and action risk are evaluated separately; every route reaches this check.
    const incident = openProactiveIncident(device);
    if (input.incidentId && input.incidentId !== incident?.id) {
      throw Object.assign(new ValidationError(['The repair names an incident that is not open on this device.']),
        { httpStatus: 409, errorCode: 'INCIDENT_BINDING_MISMATCH' });
    }
    const repairDecision = entry.kind === 'REPAIR'
      ? evaluateRepairPolicy({ entry, executionMode: input.executionMode, policy,
          severity: highestSeverity(linkedTicket?.severity, incident ? PROACTIVE_INCIDENT_SEVERITY : null),
          organization: repairOrganizationPolicy() })
      : null;
    if (repairDecision?.decision === 'DENY') {
      throw Object.assign(new ValidationError([repairDecision.reason]), { httpStatus: 403, errorCode: repairDecision.code });
    }
    if (repairDecision?.decision === 'HUMAN_APPROVAL' && repairDecision.incidentBindingRequired && input.incidentId !== incident?.id) {
      throw Object.assign(new ValidationError(['This repair must be requested through the incident repair workflow.']),
        { httpStatus: 403, errorCode: 'INCIDENT_BINDING_REQUIRED' });
    }

    // 8. AI Mode Restrictions
    if (input.executionMode === 'MODE_A_AI_AUTOMATIC' && !autonomous) {
      if (entry.id === CACHE_CAPACITY && (actor.roleName !== 'SYSTEM_SERVICE' || !idemKey.startsWith('health-storage:'))) {
        throw Object.assign(new ValidationError(['Automatic scoped storage diagnostics require the managed health scheduler.']),
          { httpStatus: 403, errorCode: 'AI_SELECTION_PROHIBITED' });
      }

      if (!entry.allowAiAutoSelection) {
        throw Object.assign(
          new ValidationError([`Command "${entry.id}" is prohibited from AI automatic selection (network disruption or high-risk safeguard).`]),
          { httpStatus: 403, errorCode: 'AI_SELECTION_PROHIBITED' }
        );
      }
      if (entry.riskLevel === 'LOW' && !policy.aiAutoLowRiskEnabled) {
        throw Object.assign(new ValidationError(['AI automatic low-risk policy is disabled.']), {
          httpStatus: 403,
          errorCode: 'AI_POLICY_DISABLED',
        });
      }
    }

    // 9. Strict Parameter Validation
    const validatedParams = validateCommandParameters(entry, device.platform, input.parameters || {});
    const manifest = entry.manifestCommandId
      ? requireFreshManifest(jobs, device, entry, String(validatedParams.manifestDigest ?? ''), verifyStorageEvidence, Date.now(), validatedParams)
      : null;
    const bindingPayload = {
      actionType: `TERMINAL_EXEC:${entry.id}`,
      deviceId: device.id,
      commandId: entry.id,
      commandVersion: entry.version,
      parameters: validatedParams,
      ticketId: linkedTicket?.id || null,
      ...(input.incidentId ? { incidentId: input.incidentId } : {}),
      ...(manifest ? { manifestJobId: manifest.jobId } : {}),
      ...(repairDecision ? { repairPolicy: repairDecision.code } : {}),
    };
    const parametersHash = terminalBindingDigest(bindingPayload);

    // 10. Concurrency Limit Enforcement
    const activeStatuses = new Set(['DISPATCHED', 'RUNNING', 'VERIFYING']);
    const globalActive = jobs.filter(j => activeStatuses.has(j.status)).length;
    if (globalActive >= policy.maxConcurrentJobsGlobal) {
      throw Object.assign(new ValidationError(['Global concurrent terminal execution limit reached.']), {
        httpStatus: 429,
        errorCode: 'GLOBAL_CONCURRENCY_LIMIT',
      });
    }
    const deviceActive = jobs.filter(j => j.deviceId === device.id && (activeStatuses.has(j.status) || j.status === 'QUEUED')).length;
    if (deviceActive >= policy.maxConcurrentJobsPerDevice) {
      throw Object.assign(new ValidationError(['Device already has an active or queued execution job.']), {
        httpStatus: 409,
        errorCode: 'DEVICE_CONCURRENCY_LIMIT',
      });
    }

    // 11. Risk & Single-Use Approval Enforcement
    const needsApproval = repairDecision
      ? repairDecision.decision === 'HUMAN_APPROVAL'
      : entry.requiresHumanApproval || entry.riskLevel === 'HIGH' || entry.networkDisruptionRisk || entry.riskLevel === 'MEDIUM';
    const requiredRole: 'IT_ADMIN' | 'CTO' = repairDecision?.decision === 'HUMAN_APPROVAL'
      ? repairDecision.requiredRole : (entry.requiredApprovalRole === 'CTO' ? 'CTO' : 'IT_ADMIN');

    let boundApproval: Approval | undefined;
    let initialStatus: TerminalExecutionJob['status'] = 'QUEUED';
    let policyDecision: TerminalExecutionJob['policyDecision'] =
      input.executionMode === 'MODE_A_AI_AUTOMATIC' ? 'ALLOWED_AUTOMATIC' : 'ALLOWED_IT_CONTROLLED';
    let policyReason = `Validated against Command Registry v${entry.version} (${entry.riskLevel} risk)` +
      (repairDecision ? `; repair policy ${repairDecision.code}.` : '.');

    const now = new Date();
    const nowIso = now.toISOString();

    if (needsApproval && autonomous) {
      policyDecision = 'ALLOWED_AUTOMATIC';
      policyReason = `Authorized by owner-approved autonomous policy ${autonomous.id} (approval ${autonomous.approvalId}, generation ${autonomous.generation}).`;
    } else if (needsApproval) {
      if (input.approvalId) {
        // Verify supplied pre-approved single-use Approval record
        const approval = state.approvals.find(a => a.id === input.approvalId);
        if (!approval) {
          throw Object.assign(new ValidationError(['Referenced approval record does not exist.']), {
            httpStatus: 404,
            errorCode: 'APPROVAL_NOT_FOUND',
          });
        }
        if (approval.status !== 'APPROVED') {
          throw Object.assign(new ValidationError([`Approval ${approval.id} is ${approval.status}, not APPROVED.`]), {
            httpStatus: 403,
            errorCode: 'APPROVAL_NOT_GRANTED',
          });
        }
        if (approval.consumedAt && jobs.some(j => j.approvalId === approval.id)) {
          throw Object.assign(new ValidationError(['Approval has already been consumed by another execution job (replay denied).']), {
            httpStatus: 409,
            errorCode: 'APPROVAL_ALREADY_CONSUMED',
          });
        }
        const exp = Date.parse(approval.expiresAt || '');
        if (!Number.isFinite(exp) || exp <= Date.now()) {
          throw Object.assign(new ValidationError(['Approval has expired and cannot authorize execution.']), {
            httpStatus: 410,
            errorCode: 'APPROVAL_EXPIRED',
          });
        }
        if (approval.actionParamsHash !== parametersHash) {
          throw Object.assign(
            new ValidationError(['Approval binding hash mismatch: device, command, version, or parameters differ from approved request.']),
            { httpStatus: 409, errorCode: 'APPROVAL_BINDING_MISMATCH' }
          );
        }
        const approver = state.users.find(u => u.id === approval.approverId);
        const independence = checkApproverIndependence({ approver, requesterIds: [actor.id, approval.requestedById],
          requiredRole, targetSbuId: device.sbuId, organization: repairOrganizationPolicy() });
        if (!independence.ok) {
          throw Object.assign(new ValidationError([independence.reason]), { httpStatus: 403, errorCode: independence.code });
        }
        approval.consumedAt = nowIso;
        boundApproval = approval;
        initialStatus = 'QUEUED';
        policyReason = `Authorized by verified single-use approval ${approval.id}.`;
      } else {
        // Create a bound PENDING Approval record and hold job in AWAITING_APPROVAL
        const anchorTicket = linkedTicket || this.findOrRequireApprovalTicket(state, device, actor, entry.name, Boolean(input.incidentId));
        const actionType = `TERMINAL_EXEC:${entry.id}`;
        const rawApproval: Approval = {
          id: `approval-${crypto.randomUUID()}`,
          ticketId: anchorTicket.id,
          actionType,
          requiredRole,
          status: 'PENDING',
          requestedById: state.users.some(u => u.id === actor.id) ? actor.id : anchorTicket.requesterId,
          approverId: null,
          justification: redactSensitiveData(
            input.justification ||
              `Execute ${entry.name} (${entry.id}@${entry.version}) on device ${device.hostname} (${device.platform})`
          ),
          decisionNotes: null,
          decidedAt: null,
          createdAt: nowIso,
        };
        const fullBinding = {
          ...bindingPayload,
          ticketId: anchorTicket.id,
        };
        boundApproval = { ...bindApproval(rawApproval, fullBinding, now, 30), actionParamsHash: terminalBindingDigest(fullBinding) };
        state.approvals.unshift(boundApproval);
        if (!input.incidentId) linkedTicket = anchorTicket;
        initialStatus = 'AWAITING_APPROVAL';
        policyDecision = 'REQUIRES_APPROVAL';
        policyReason = `Execution held pending ${boundApproval.requiredRole} approval (${boundApproval.id}).`;
      }
    }

    const finalParametersHash = boundApproval?.actionParamsHash || parametersHash;

    const job: TerminalExecutionJob = {
      id: `exec-${crypto.randomUUID()}`,
      idempotencyKey: idemKey,
      ticketId: linkedTicket?.id || null,
      deviceId: device.id,
      sbuId: device.sbuId,
      requestedById: actor.id,
      requestedByRole: actor.roleName,
      executionMode: input.executionMode,
      commandId: entry.id,
      commandVersion: entry.version,
      commandName: entry.name,
      riskLevel: entry.riskLevel,
      parameters: validatedParams,
      parametersHash: finalParametersHash,
      status: initialStatus,
      approvalId: boundApproval?.id || null,
      policyDecision,
      policyReason,
      attempts: [],
      verification: null,
      rollbackStatus: entry.kind === 'REPAIR' ? (entry.idempotent ? 'AVAILABLE' : 'NOT_REVERSIBLE') : 'NOT_APPLICABLE',
      rollbackNotes: entry.rollbackProcedure || null,
      exitCode: null,
      stdoutPreview: '',
      stderrPreview: '',
      durationMs: null,
      dispatchedEnvelope: null,
      cancelRequestedAt: null,
      cancelRequestedById: null,
      startedAt: null,
      finishedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    jobs.unshift(job);
    this.emitChunk(job.id, 'system', `[AIIT Engine] Job ${job.id} created for ${device.hostname} (${entry.id}@${entry.version}) -> ${job.status}\n`);
    return { job, approval: boundApproval, idempotentReplay: false };
  }

  /**
   * USER_CONSENTED_LOW_RISK jobs (dry run, the single consented repair, independent readback). Only
   * user-consented-repair.ts calls this, after its own gate; every device, emergency-stop, platform, parameter and
   * concurrency check still applies here, and the repair is re-gated again at dispatch.
   */
  public createUserConsentedJob(state: DatabaseState, input: {
    device: ManagedDevice; entry: CommandRegistryEntry; parameters: Record<string, unknown>;
    requester: { id: string; roleName: User['roleName'] }; idempotencyKey: string; policyReason: string; parametersHash?: string;
  }): TerminalExecutionJob {
    const { jobs, policy } = this.ensureCollections(state);
    const refuse = (status: number, code: string, message: string) => Object.assign(new ValidationError([message]), { httpStatus: status, errorCode: code });
    const existing = jobs.find(j => j.idempotencyKey === input.idempotencyKey);
    if (existing) return existing;
    if (policy.emergencyStopActive) throw refuse(409, 'EMERGENCY_STOP_ACTIVE', 'Automatic fixes are paused by IT right now.');
    const device = this.computeEffectiveDeviceStatus(input.device, policy);
    if (device.status !== 'ONLINE' || device.emergencyStopped) throw refuse(409, 'DEVICE_OFFLINE', 'Your device needs to be online with the AIIT agent running.');
    if (!input.entry.supportedPlatforms.includes(device.platform)) throw refuse(400, 'PLATFORM_UNSUPPORTED', 'This fix does not support your device.');
    const parameters = validateCommandParameters({ ...input.entry, enabled: true }, device.platform, input.parameters);
    const busy = jobs.filter(j => j.deviceId === device.id && ['QUEUED', 'DISPATCHED', 'RUNNING', 'VERIFYING'].includes(j.status)).length;
    if (busy >= policy.maxConcurrentJobsPerDevice) throw refuse(409, 'DEVICE_CONCURRENCY_LIMIT', 'Your device is busy with another check. Try again shortly.');
    const at = new Date().toISOString();
    const job: TerminalExecutionJob = {
      id: `exec-${crypto.randomUUID()}`, idempotencyKey: input.idempotencyKey, ticketId: null, deviceId: device.id, sbuId: device.sbuId,
      requestedById: input.requester.id, requestedByRole: input.requester.roleName, executionMode: 'MODE_B_IT_CONTROLLED',
      commandId: input.entry.id, commandVersion: input.entry.version, commandName: input.entry.name, riskLevel: input.entry.riskLevel,
      parameters, parametersHash: input.parametersHash ?? terminalBindingDigest({ actionType: `USER_CONSENTED:${input.entry.id}`, deviceId: device.id, parameters }),
      status: 'QUEUED', approvalId: null, policyDecision: input.entry.kind === 'REPAIR' ? 'ALLOWED_USER_CONSENTED' : 'ALLOWED_IT_CONTROLLED',
      policyReason: input.policyReason, attempts: [], verification: null,
      rollbackStatus: input.entry.kind === 'REPAIR' ? 'NOT_REVERSIBLE' : 'NOT_APPLICABLE', rollbackNotes: input.entry.rollbackProcedure || null,
      exitCode: null, stdoutPreview: '', stderrPreview: '', durationMs: null, dispatchedEnvelope: null, cancelRequestedAt: null,
      cancelRequestedById: null, startedAt: null, finishedAt: null, createdAt: at, updatedAt: at,
    };
    jobs.unshift(job);
    this.emitChunk(job.id, 'system', `[AIIT Engine] Owner-consented job ${job.id} (${job.commandId}@${job.commandVersion}) queued.\n`);
    return job;
  }

  private findOrRequireApprovalTicket(
    state: DatabaseState,
    device: ManagedDevice,
    actor: { id: string; sbuId: string; displayName: string },
    commandName: string,
    dedicated = false,
  ) {
    // Approvals table has a foreign key to Ticket. Reuse an open ticket for the assigned user/SBU if no ticketId was passed, or create an operational maintenance ticket.
    // Incident repairs always get their own change-control anchor so decisions never touch an unrelated request.
    const existing = dedicated ? undefined : state.tickets.find(
      t => t.sbuId === device.sbuId && !['CLOSED', 'ESCALATED_TO_CTO'].includes(t.status)
    );
    if (existing) return existing;

    const category = state.serviceCategories[0];
    const requester =
      state.users.find(u => u.id === device.assignedUserId) ||
      state.users.find(u => u.id === actor.id) ||
      state.users[0];
    const now = new Date();
    const seq = (state.ticketNumberHighWatermark ?? 1000) + 1;
    state.ticketNumberHighWatermark = seq;
    const autoTicket = {
      id: `ticket-${crypto.randomUUID()}`,
      ticketNumber: `REQ-${now.getUTCFullYear()}-${seq}`,
      title: `Controlled Device Action: ${commandName} on ${device.hostname}`,
      description: `Automated change-control ticket created for approval-gated terminal command "${commandName}" on managed device ${device.hostname}.`,
      status: 'IN_PROGRESS' as const,
      severity: 'MEDIUM' as const,
      sbuId: requester.sbuId,
      requesterId: requester.id,
      assigneeId: state.users.find(u => u.roleName === 'IT_ADMIN' && u.isActive)?.id || null,
      serviceCategoryId: category.id,
      customFormPayload: {},
      aiSummary: 'Terminal change-control approval anchor',
      aiSuggestedFix: null,
      aiConfidence: 1,
      escalationReason: null,
      slaDueAt: new Date(now.getTime() + 4 * 3600_000).toISOString(),
      resolvedAt: null,
      closedAt: null,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };
    state.tickets.unshift(autoTicket);
    return autoTicket;
  }

  /**
   * Called when an Approval decision is recorded in `/api/approvals/:id/decide`.
   * Releases AWAITING_APPROVAL terminal jobs to QUEUED on APPROVED, or BLOCKED on REJECTED.
   */
  public onApprovalDecided(state: DatabaseState, approval: Approval): TerminalExecutionJob | null {
    if (approval.actionType.startsWith('TERMINAL_AUTONOMOUS_POLICY:')) {
      this.onAutonomousApprovalDecided(state, approval);
      return null;
    }
    const { jobs, policy } = this.ensureCollections(state);
    const job = jobs.find(j => j.approvalId === approval.id && j.status === 'AWAITING_APPROVAL');
    if (!job) return null;

    const now = new Date().toISOString();
    if (approval.status === 'APPROVED') {
      if (policy.emergencyStopActive) {
        job.status = 'BLOCKED';
        job.finishedAt = now;
        job.policyReason = 'Approval granted, but Emergency Stop is active.';
      } else {
        job.status = 'QUEUED';
        job.policyDecision = job.executionMode === 'MODE_A_AI_AUTOMATIC' ? 'ALLOWED_AUTOMATIC' : 'ALLOWED_IT_CONTROLLED';
        job.policyReason = `Approved by ${approval.approverId} (${approval.id}); queued for agent dispatch.`;
        this.emitChunk(job.id, 'system', `[AIIT Engine] Approval ${approval.id} granted -> Job queued for target device.\n`);
      }
    } else if (approval.status === 'REJECTED') {
      job.status = 'BLOCKED';
      job.finishedAt = now;
      job.policyDecision = 'DENIED';
      job.policyReason = `Approval ${approval.id} was rejected: ${approval.decisionNotes || 'No rationale'}`;
      this.emitChunk(job.id, 'system', `[AIIT Engine] Approval ${approval.id} rejected -> Execution blocked.\n`);
    }
    job.updatedAt = now;
    return job;
  }

  // ==========================================================================
  // 3. AGENT JOB CLAIM, STREAMING OUTPUT & RESULT VERIFICATION
  // ==========================================================================

  public claimNextJobForAgent(
    state: DatabaseState,
    device: ManagedDevice,
    allow: (job: TerminalExecutionJob) => boolean = () => true,
  ): SignedAgentJobEnvelope | null {
    const { jobs, policy } = this.ensureCollections(state);
    if (policy.emergencyStopActive || device.emergencyStopped || device.status === 'REVOKED') {
      return null;
    }

    // Oldest queued job for this exact device
    const queued = jobs
      .filter(j => j.deviceId === device.id && j.status === 'QUEUED' && allow(j))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];

    if (!queued) return null;

    const linked = this.findAutonomousReservation(state, queued.id);
    if (linked) {
      const gate = this.autonomousGate(state, linked.auth) ||
        (linked.reservation.generation !== linked.auth.generation ? 'Authorization changed after this job was reserved.' : null);
      if (gate) {
        const at = new Date().toISOString();
        queued.status = 'BLOCKED';
        queued.finishedAt = at;
        queued.updatedAt = at;
        queued.policyDecision = 'DENIED';
        queued.policyReason = `Pre-dispatch authorization check failed: ${gate}`;
        linked.reservation.state = 'RELEASED';
        linked.reservation.settledAt = at;
        linked.reservation.note = queued.policyReason;
        this.releaseReservation(linked.auth, linked.reservation);
        this.escalateAutonomous(state, linked.reservation.ticketId, `Autonomous cache cleanup halted before dispatch: ${gate}`, { authorizationId: linked.auth.id, jobId: queued.id });
        return null;
      }
    }

    const consented = queued.policyDecision === 'ALLOWED_USER_CONSENTED';
    const registered = getRegistryCommand(queued.commandId, queued.commandVersion);
    // A user-consented repair is enabled only for this one dispatch, and only once its own gate passes below.
    const entry = consented ? (registered?.kind === 'REPAIR' ? { ...registered, enabled: true } : undefined) : entryForDevice(registered, device.id);
    if (consented && entry) {
      const check = revalidateUserConsentedDispatch(state, queued, device, entry, verifyStorageEvidence);
      if (!check.ok) {
        queued.status = 'BLOCKED';
        queued.policyDecision = 'DENIED';
        queued.finishedAt = queued.updatedAt = new Date().toISOString();
        queued.policyReason = `Dispatch-time consent check failed (${check.code}): ${check.reason}`;
        return null;
      }
    }
    if (!entry || !entry.enabled) {
      queued.status = 'BLOCKED';
      queued.finishedAt = new Date().toISOString();
      queued.updatedAt = queued.finishedAt;
      queued.policyReason = 'Command was disabled prior to dispatch.';
      return null;
    }
    if (entry.kind === 'REPAIR' && !consented) {
      const check = revalidateRepairForDispatch(state, queued, device, entry, policy, verifyStorageEvidence, Date.now(), undefined,
        Boolean(linked && queued.executionMode === 'MODE_A_AI_AUTOMATIC'));
      if (!check.ok) {
        queued.status = 'BLOCKED';
        queued.policyDecision = 'DENIED';
        queued.finishedAt = queued.updatedAt = new Date().toISOString();
        queued.policyReason = `Dispatch-time policy check failed (${check.code}): ${check.reason}`;
        this.emitChunk(queued.id, 'system', `[AIIT Engine] Dispatch refused: ${check.code}.\n`);
        return null;
      }
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const attemptNumber = queued.attempts.length + 1;
    const envelope = signAgentJobEnvelope(
      {
        jobId: queued.id,
        attemptNumber,
        deviceId: device.id,
        commandId: entry.id,
        commandVersion: entry.version,
        validatedParams: queued.parameters,
        executionMode: queued.executionMode,
        maxExecutionTimeMs: entry.maxExecutionTimeMs,
        maxOutputBytes: policy.maxOutputBytes,
        issuedAt: nowIso,
        expiresAt: new Date(now.getTime() + Math.max(60_000, entry.maxExecutionTimeMs + 30_000)).toISOString(),
        nonce: crypto.randomUUID(),
      },
      device.credentialHash
    );

    queued.status = 'RUNNING';
    queued.startedAt = nowIso;
    queued.updatedAt = nowIso;
    queued.dispatchedEnvelope = envelope;
    queued.attempts.push({
      attemptNumber,
      agentId: device.id,
      startedAt: nowIso,
      finishedAt: null,
      exitCode: null,
      signal: null,
      durationMs: null,
      stdout: '',
      stderr: '',
      stdoutTruncated: false,
      stderrTruncated: false,
      timedOut: false,
      cancelled: false,
      outcome: 'RUNNING',
    });

    this.emitChunk(queued.id, 'system', `[Agent ${device.hostname}] Claimed job ${queued.id} (Attempt #${attemptNumber})...\n`);
    return envelope;
  }

  public appendAgentOutputChunk(
    state: DatabaseState,
    device: ManagedDevice,
    jobId: string,
    stream: 'stdout' | 'stderr',
    rawData: string
  ): boolean {
    const { jobs, policy } = this.ensureCollections(state);
    const job = jobs.find(j => j.id === jobId && j.deviceId === device.id);
    if (!job || !['DISPATCHED', 'RUNNING', 'VERIFYING'].includes(job.status)) return false;

    const existingRaw = stream === 'stdout' ? job.stdoutPreview : job.stderrPreview;
    if (existingRaw.includes('...[OUTPUT TRUNCATED AT ')) {
      return !Boolean(job.cancelRequestedAt || policy.emergencyStopActive || device.emergencyStopped);
    }

    // Re-sanitize across a rolling 256-byte tail boundary + new chunk so secrets split across TCP/pipe chunks are redacted!
    const tailOverlap = existingRaw.slice(-256);
    const prefixKeep = existingRaw.slice(0, Math.max(0, existingRaw.length - tailOverlap.length));
    const windowSanitized = sanitizeTerminalOutput(tailOverlap + rawData, policy.maxOutputBytes);
    const fullCombined = sanitizeTerminalOutput(prefixKeep + windowSanitized.text, policy.maxOutputBytes);

    const deltaForStream = windowSanitized.text.slice(Math.min(tailOverlap.length, windowSanitized.text.length));
    if (stream === 'stdout') {
      job.stdoutPreview = fullCombined.text;
    } else {
      job.stderrPreview = fullCombined.text;
    }
    job.updatedAt = new Date().toISOString();

    if (deltaForStream) {
      this.emitChunk(job.id, stream, sanitizeTerminalOutput(deltaForStream, policy.maxOutputBytes).text);
    }
    return !Boolean(job.cancelRequestedAt || policy.emergencyStopActive || device.emergencyStopped);
  }

  public completeAgentJob(
    state: DatabaseState,
    device: ManagedDevice,
    jobId: string,
    report: {
      attemptNumber: number;
      nonce: string;
      exitCode: number | null;
      signal?: string | null;
      durationMs: number;
      stdout: string;
      stderr: string;
      timedOut?: boolean;
      cancelled?: boolean;
      verificationPassed?: boolean;
      verificationSummary?: string;
    }
  ): TerminalExecutionJob {
    const { jobs, policy } = this.ensureCollections(state);
    const job = jobs.find(j => j.id === jobId && j.deviceId === device.id);
    if (!job) {
      throw Object.assign(new ValidationError(['Execution job not found for this device.']), {
        httpStatus: 404,
        errorCode: 'JOB_NOT_FOUND',
      });
    }

    // Duplicate delivery / idempotent completion check. An interrupted job stays interrupted: a late delivery is
    // not accepted as its outcome; the actual endpoint state is reconciled through independent read-only checks.
    if (['SUCCEEDED', 'FAILED', 'TIMED_OUT', 'CANCELLED', 'INTERRUPTED_NEEDS_REVIEW', 'BLOCKED'].includes(job.status)) {
      return job;
    }

    if (!job.dispatchedEnvelope || job.dispatchedEnvelope.nonce !== report.nonce ||
        job.dispatchedEnvelope.attemptNumber !== report.attemptNumber) {
      throw Object.assign(new ValidationError(['Invalid or replayed job completion nonce.']), {
        httpStatus: 409,
        errorCode: 'INVALID_JOB_NONCE',
      });
    }

    const nowIso = new Date().toISOString();
    const safeOut = sanitizeTerminalOutput(report.stdout || '', policy.maxOutputBytes);
    const safeErr = sanitizeTerminalOutput(report.stderr || '', policy.maxOutputBytes);

    const currentAttempt: ExecutionAttemptRecord = job.attempts.find(a => a.attemptNumber === report.attemptNumber) || {
      attemptNumber: report.attemptNumber,
      agentId: device.id,
      startedAt: job.startedAt || nowIso,
      finishedAt: nowIso,
      exitCode: null,
      signal: null,
      durationMs: null,
      stdout: '',
      stderr: '',
      stdoutTruncated: false,
      stderrTruncated: false,
      timedOut: false,
      cancelled: false,
      outcome: 'FINISHED',
    };

    currentAttempt.finishedAt = nowIso;
    currentAttempt.exitCode = report.exitCode;
    currentAttempt.signal = report.signal || null;
    currentAttempt.durationMs = Math.max(0, Math.round(Number(report.durationMs || 0)));
    currentAttempt.stdout = safeOut.text;
    currentAttempt.stderr = safeErr.text;
    currentAttempt.stdoutTruncated = safeOut.truncated;
    currentAttempt.stderrTruncated = safeErr.truncated;
    currentAttempt.timedOut = Boolean(report.timedOut);
    currentAttempt.cancelled = Boolean(report.cancelled || job.cancelRequestedAt);

    const entry = getRegistryCommand(job.commandId, job.commandVersion);
    const commandSucceeded = !currentAttempt.cancelled && !currentAttempt.timedOut && report.exitCode === 0;
    const verificationPassed = isCorporateRepair(job.commandId, job.commandVersion) ? report.verificationPassed === true
      : report.verificationPassed !== undefined ? Boolean(report.verificationPassed) : commandSucceeded;

    job.verification = {
      verified: commandSucceeded && verificationPassed,
      verificationCommandId: entry?.verificationCommandId || null,
      summary: redactSensitiveData(
        report.verificationSummary ||
          (commandSucceeded && verificationPassed
            ? `Command exited with code 0 and output passed post-execution verification.`
            : currentAttempt.cancelled
              ? `Execution was cancelled prior to completion.`
              : currentAttempt.timedOut
                ? `Execution exceeded timeout (${entry?.maxExecutionTimeMs ?? 0}ms) and process tree was terminated.`
                : `Execution or post-repair verification failed (exit code: ${String(report.exitCode)}).`)
      ),
      checkedAt: nowIso,
      details: {
        injectionFlagged: safeOut.injectionFlagged || safeErr.injectionFlagged,
        stdoutTruncated: safeOut.truncated,
        stderrTruncated: safeErr.truncated,
      },
    };

    if (currentAttempt.cancelled) {
      job.status = 'CANCELLED';
      currentAttempt.outcome = 'CANCELLED';
      if (entry?.kind === 'REPAIR' && !entry.idempotent) {
        job.rollbackStatus = 'NOT_REVERSIBLE';
        job.rollbackNotes = 'Interrupted mid-execution; non-idempotent operation cannot be automatically reversed. Review device state.';
      }
    } else if (currentAttempt.timedOut) {
      job.status = 'TIMED_OUT';
      currentAttempt.outcome = 'TIMED_OUT';
    } else if (commandSucceeded && verificationPassed) {
      job.status = 'SUCCEEDED';
      currentAttempt.outcome = 'SUCCEEDED';
    } else {
      job.status = 'FAILED';
      currentAttempt.outcome = commandSucceeded && !verificationPassed ? 'VERIFICATION_FAILED' : 'EXECUTION_FAILED';
    }

    job.exitCode = report.exitCode;
    job.stdoutPreview = safeOut.text;
    job.stderrPreview = safeErr.text;
    job.durationMs = currentAttempt.durationMs;
    job.finishedAt = nowIso;
    job.updatedAt = nowIso;

    if (SEALED_RESULT_COMMANDS.has(job.commandId)) {
      const {signature, ...unsigned} = job.dispatchedEnvelope;
      if (secureEqual(signature, signAgentJobEnvelope(unsigned, device.credentialHash).signature)) {
        job.verification.details.storageEvidenceSeal = storageEvidenceSeal(job, currentAttempt);
      }
    }

    if (safeOut.text && !this.liveChunks.get(job.id)?.some(c => c.stream === 'stdout')) {
      this.emitChunk(job.id, 'stdout', safeOut.text);
    }
    if (safeErr.text && !this.liveChunks.get(job.id)?.some(c => c.stream === 'stderr')) {
      this.emitChunk(job.id, 'stderr', safeErr.text);
    }
    this.emitChunk(
      job.id,
      'system',
      `\n[AIIT Engine] Finished with status ${job.status} (exit=${String(report.exitCode)}, duration=${job.durationMs}ms) — ${job.verification.summary}\n`
    );

    // Update associated Ticket & escalate if AI repair/diagnostic failed. A cleanup-pilot dry run is
    // read-only, so it never resolves a ticket; autonomous dry runs are handled by the engine step.
    const linked = this.findAutonomousReservation(state, job.id);
    const pilotDryRun = job.commandId === AUTONOMOUS_PILOT_COMMAND.id && job.commandVersion === AUTONOMOUS_PILOT_COMMAND.version &&
      job.parameters.mode === 'dry_run';
    if (!(linked && pilotDryRun)) {
      this.reconcileLinkedTicketAfterExecution(state, job, pilotDryRun ? 'DIAGNOSTIC' : (entry?.kind || 'DIAGNOSTIC'));
    }
    if (linked) this.advanceAutonomousRun(state, job, linked.auth, linked.reservation);

    return job;
  }

  private reconcileLinkedTicketAfterExecution(
    state: DatabaseState,
    job: TerminalExecutionJob,
    kind: 'DIAGNOSTIC' | 'REPAIR'
  ) {
    if (!job.ticketId) return;
    const ticket = state.tickets.find(t => t.id === job.ticketId);
    if (!ticket) return;

    const now = new Date().toISOString();
    const aiSafeFrame = frameUntrustedTerminalOutputForAI(job.id, job.commandId, job.stdoutPreview, job.stderrPreview);

    state.ticketEvents.push({
      id: crypto.randomUUID(),
      ticketId: ticket.id,
      actorId: state.users.some(u => u.id === job.requestedById) ? job.requestedById : null,
      actorName: job.executionMode === 'MODE_A_AI_AUTOMATIC' ? 'AIIT Autonomous Execution Engine' : 'IT Terminal Execution Service',
      eventType: `TERMINAL_EXECUTION_${job.status}`,
      fromStatus: ticket.status,
      toStatus: ticket.status,
      metadata: {
        jobId: job.id,
        deviceId: job.deviceId,
        commandId: job.commandId,
        status: job.status,
        exitCode: job.exitCode,
        verified: job.verification?.verified ?? false,
        durationMs: job.durationMs,
      },
      createdAt: now,
    });

    state.aiActionLogs.unshift({
      id: `ailog-${crypto.randomUUID()}`,
      ticketId: ticket.id,
      provider: 'aiit-terminal-execution-engine',
      modelName: 'policy-governed-runbook-interpreter-v1',
      redactedPrompt: aiSafeFrame.slice(0, 2000),
      classification: `TERMINAL_${kind}_${job.status}`,
      recommendedSeverity: ticket.severity,
      confidence: job.status === 'SUCCEEDED' ? 0.95 : 0.5,
      proposedTool: job.commandId,
      policyDecision: job.policyDecision === 'ALLOWED_AUTOMATIC' ? 'ALLOWED_LOW_RISK' : 'REQUIRES_HUMAN_APPROVAL',
      dryRun: false,
      toolOutput: {
        jobId: job.id,
        exitCode: job.exitCode,
        verified: job.verification?.verified ?? false,
        summary: job.verification?.summary ?? '',
      },
      escalatedToIT: job.status !== 'SUCCEEDED',
      createdAt: now,
    });

    if (ticket.status === 'CLOSED' || ticket.status === 'ESCALATED_TO_CTO') return;

    if (job.status === 'SUCCEEDED' && job.verification?.verified) {
      if (kind === 'REPAIR') {
        const prev = ticket.status;
        ticket.status = 'RESOLVED_PENDING_CONFIRMATION';
        ticket.resolvedAt = now;
        ticket.updatedAt = now;
        ticket.aiSuggestedFix =
          `AIIT completed the approved repair (${job.commandName}) and verified that the check passed.\n\n` +
          `Summary: ${job.verification.summary}\n\nPlease check if everything is working normally for you now.`;
        state.ticketEvents.push({
          id: crypto.randomUUID(),
          ticketId: ticket.id,
          actorId: null,
          actorName: 'AIIT Autonomous Execution Engine',
          eventType: 'TERMINAL_REPAIR_VERIFIED_RESOLVED',
          fromStatus: prev,
          toStatus: 'RESOLVED_PENDING_CONFIRMATION',
          metadata: { jobId: job.id, commandId: job.commandId },
          createdAt: now,
        });
      } else {
        // Diagnostic succeeded: attach clear plain-language diagnostic evidence to ticket.
        // Security & Workflow Rule (Phase 6): A read-only diagnostic exit code 0 alone NEVER marks
        // an unresolved ticket as RESOLVED_PENDING_CONFIRMATION (which could cause premature closure).
        // If the ticket was held in AI_HANDLING awaiting diagnostic evidence, hand off to IT Support with the verified observation.
        ticket.updatedAt = now;
        const snippet = job.stdoutPreview.split('\n').filter(Boolean).slice(0, 4).join(' | ').slice(0, 260);
        const existingGuidance = ticket.aiSuggestedFix ? `${ticket.aiSuggestedFix}\n\n` : '';
        ticket.aiSuggestedFix =
          `${existingGuidance}[Verified Device Diagnostic — ${job.commandName}]:\n` +
          `Observed result: ${snippet || 'Healthy output collected.'}`;
        state.ticketEvents.push({
          id: crypto.randomUUID(),
          ticketId: ticket.id,
          actorId: null,
          actorName: 'AIIT Autonomous Execution Engine',
          eventType: 'TERMINAL_DIAGNOSTIC_COMPLETED',
          fromStatus: ticket.status,
          toStatus: ticket.status,
          metadata: { jobId: job.id, commandId: job.commandId },
          createdAt: now,
        });
        if (ticket.status === 'AI_HANDLING' && job.executionMode === 'MODE_A_AI_AUTOMATIC') {
          const prev = ticket.status;
          const itAdmin = state.users.find(u => u.roleName === 'IT_ADMIN' && u.isActive);
          ticket.status = 'ASSIGNED_TO_IT';
          ticket.assigneeId = ticket.assigneeId || itAdmin?.id || null;
          ticket.escalationReason = 'Read-only diagnostic evidence collected; routed to IT Support so exit code 0 alone never prematurely resolves an incident.';
          state.ticketEvents.push({
            id: crypto.randomUUID(),
            ticketId: ticket.id,
            actorId: null,
            actorName: 'AIIT Autonomous Execution Engine',
            eventType: 'DIAGNOSTIC_EVIDENCE_ROUTED_TO_IT',
            fromStatus: prev,
            toStatus: 'ASSIGNED_TO_IT',
            metadata: { jobId: job.id, commandId: job.commandId },
            createdAt: now,
          });
        }
      }
    } else if (job.executionMode === 'MODE_A_AI_AUTOMATIC' || ['FAILED', 'TIMED_OUT'].includes(job.status)) {
      // Failed diagnostic or repair -> automatically escalate to IT Support queue
      if (ticket.status !== 'ASSIGNED_TO_IT' && ticket.status !== 'IN_PROGRESS') {
        const prev = ticket.status;
        const itAdmin = state.users.find(u => u.roleName === 'IT_ADMIN' && u.isActive);
        ticket.status = 'ASSIGNED_TO_IT';
        ticket.assigneeId = ticket.assigneeId || itAdmin?.id || null;
        ticket.escalationReason = `Automated command "${job.commandName}" ended with ${job.status}: ${job.verification?.summary || 'Needs specialist review.'}`;
        ticket.updatedAt = now;
        state.ticketEvents.push({
          id: crypto.randomUUID(),
          ticketId: ticket.id,
          actorId: null,
          actorName: 'AIIT Autonomous Execution Engine',
          eventType: 'TERMINAL_EXECUTION_ESCALATED_TO_IT',
          fromStatus: prev,
          toStatus: 'ASSIGNED_TO_IT',
          metadata: { jobId: job.id, reason: ticket.escalationReason },
          createdAt: now,
        });
      }
    }
  }

  // ==========================================================================
  // 5. OWNER-APPROVED AUTONOMOUS REPAIR (Milestone 9B cleanup pilot)
  // ==========================================================================
  //
  // An IT administrator proposes exact terms for one device; the CTO approves them through the
  // existing approval workflow. While ACTIVE and inside its window, the authorization lets the AIIT
  // engine run repair.system.cleanup_approved_temp@1.1.0 for that device without per-job approval:
  // a dry run first, then eviction of exactly the dry-run manifest. Budgets are reserved before
  // dispatch and kept when an outcome is partial or unknown. Revocation, emergency stop, window
  // expiry and generation changes are re-checked immediately before every dispatch.

  public static termsHash(terms: AutonomousAuthorizationTerms): string {
    const canonical = (value: unknown): unknown =>
      Array.isArray(value) ? value.map(canonical)
        : value && typeof value === 'object'
          ? Object.fromEntries(Object.keys(value as object).sort().map(k => [k, canonical((value as Record<string, unknown>)[k])]))
          : value;
    return crypto.createHash('sha256').update(JSON.stringify(canonical(terms))).digest('hex');
  }

  private autonomousGate(state: DatabaseState, auth: TerminalAutonomousAuthorization, nowMs = Date.now()): string | null {
    const { devices, policy } = this.ensureCollections(state);
    if (auth.status !== 'ACTIVE') return `Authorization ${auth.id} is ${auth.status}.`;
    if (TerminalExecutionService.termsHash(auth.terms) !== auth.termsHash) return 'Authorization terms failed integrity verification.';
    const approval = state.approvals.find(a => a.id === auth.approvalId);
    if (!approval || approval.status !== 'APPROVED' || approval.actionParams?.termsHash !== auth.termsHash) return 'Authorization approval binding is not valid.';
    if (nowMs < Date.parse(auth.terms.windowStartsAt)) return 'Authorization window has not started.';
    if (nowMs >= Date.parse(auth.terms.windowEndsAt)) return 'Authorization window has ended.';
    if (policy.emergencyStopActive) return 'Emergency stop is active.';
    const device = devices.find(d => d.id === auth.terms.deviceId);
    if (!device || device.status === 'REVOKED' || device.revokedAt) return 'Authorized device is revoked or missing.';
    if (device.emergencyStopped) return 'Authorized device has an emergency stop.';
    if (device.sbuId !== auth.terms.sbuId || device.assignedUserId !== auth.terms.assignedUserId || (device.assetId ?? null) !== auth.terms.assetId) {
      return 'Device binding changed since authorization.';
    }
    return null;
  }

  public findAutonomousReservation(state: DatabaseState, jobId: string) {
    for (const auth of this.ensureCollections(state).authorizations) {
      const reservation = auth.reservations.find(r => r.jobId === jobId);
      if (reservation) return { auth, reservation };
    }
    return null;
  }

  public requestAutonomousAuthorization(
    state: DatabaseState,
    actor: User,
    input: {
      deviceId: string;
      windowStartsAt: string;
      windowEndsAt: string;
      maxExecutions?: number;
      maxDryRuns?: number;
      maxFilesPerExecution?: number;
      maxBytesPerExecution?: number;
      maxFilesTotal?: number;
      maxBytesTotal?: number;
      minAgeSeconds: number;
      requiredFreeBytes: number;
      bootAttestation: { bootId: string; initramfsSha256: string; certFingerprint: string };
      justification: string;
    }
  ): { authorization: TerminalAutonomousAuthorization; approval: Approval } {
    if (!['IT_ADMIN', 'CTO'].includes(actor.roleName)) {
      throw Object.assign(new ValidationError(['Only IT Administrators or the CTO may propose autonomous repair authorizations.']), { httpStatus: 403, errorCode: 'FORBIDDEN' });
    }
    const { devices, policy, authorizations } = this.ensureCollections(state);
    const errors: string[] = [];
    const device = devices.find(d => d.id === input.deviceId);
    if (!device || device.status === 'REVOKED' || device.revokedAt) throw new ValidationError(['Target device must be an enrolled, non-revoked managed device.']);
    if (device.platform !== 'linux') errors.push('The cleanup pilot is only reviewed for Linux endpoints.');
    if (!device.assignedUserId) errors.push('The device must be bound to an authorized employee.');
    if (policy.emergencyStopActive) errors.push('Emergency stop is active.');
    const start = Date.parse(input.windowStartsAt);
    const end = Date.parse(input.windowEndsAt);
    const nowMs = Date.now();
    const c = AUTONOMOUS_PILOT_CEILINGS;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) errors.push('A valid authorization window is required.');
    else {
      if (start < nowMs - 5 * 60_000) errors.push('The window may not start in the past.');
      if (end - start > c.maxWindowMs) errors.push('The window may not exceed 24 hours.');
      if (end > Date.parse(c.latestWindowEnd)) errors.push('The window must end by 10 December 2026, 18:00 Asia/Dhaka.');
    }
    const bounded = (name: string, value: number | undefined, fallback: number, max: number, min = 1) => {
      const v = value === undefined ? fallback : Number(value);
      if (!Number.isSafeInteger(v) || v < min || v > max) errors.push(`${name} must be an integer between ${min} and ${max}.`);
      return v;
    };
    const maxExecutions = bounded('maxExecutions', input.maxExecutions, c.maxExecutions, c.maxExecutions);
    const maxDryRuns = bounded('maxDryRuns', input.maxDryRuns, c.maxDryRuns, c.maxDryRuns);
    const maxFilesPerExecution = bounded('maxFilesPerExecution', input.maxFilesPerExecution, c.maxFilesPerExecution, c.maxFilesPerExecution);
    const maxBytesPerExecution = bounded('maxBytesPerExecution', input.maxBytesPerExecution, c.maxBytesPerExecution, c.maxBytesPerExecution);
    const maxFilesTotal = bounded('maxFilesTotal', input.maxFilesTotal, c.maxFilesTotal, c.maxFilesTotal);
    const maxBytesTotal = bounded('maxBytesTotal', input.maxBytesTotal, c.maxBytesTotal, c.maxBytesTotal);
    const minAgeSeconds = bounded('minAgeSeconds', input.minAgeSeconds, 0, 86_400, c.minAgeSecondsFloor);
    const requiredFreeBytes = bounded('requiredFreeBytes', input.requiredFreeBytes, 0, 4_194_304, 0);
    const att = input.bootAttestation || ({} as Record<string, string>);
    if (!/^[0-9a-f]{32}$/.test(String(att.bootId)) || !/^[0-9a-f]{64}$/.test(String(att.initramfsSha256)) || !/^[0-9a-f]{64}$/.test(String(att.certFingerprint))) {
      errors.push('A boot attestation (bootId, initramfsSha256, certFingerprint) is required.');
    }
    if (authorizations.some(a => a.terms.deviceId === input.deviceId && ['PENDING_APPROVAL', 'ACTIVE'].includes(a.status))) {
      errors.push('This device already has a pending or active autonomous authorization. Revoke it first.');
    }
    const justification = typeof input.justification === 'string' ? redactSensitiveData(input.justification.trim()).slice(0, 1000) : '';
    if (justification.length < 10) errors.push('A justification is required.');
    if (errors.length) throw new ValidationError(errors);

    const terms: AutonomousAuthorizationTerms = {
      commandId: AUTONOMOUS_PILOT_COMMAND.id, commandVersion: AUTONOMOUS_PILOT_COMMAND.version,
      deviceId: device!.id, hostname: device!.hostname, sbuId: device!.sbuId, assignedUserId: device!.assignedUserId!,
      assetId: device!.assetId ?? null, tempScope: 'aiit-agent-cache',
      windowStartsAt: new Date(start).toISOString(), windowEndsAt: new Date(end).toISOString(),
      maxExecutions, maxDryRuns, maxFilesPerExecution, maxBytesPerExecution, maxFilesTotal, maxBytesTotal,
      minAgeSeconds, requiredFreeBytes,
      bootAttestation: { bootId: att.bootId, initramfsSha256: att.initramfsSha256, certFingerprint: att.certFingerprint },
    };
    const termsHash = TerminalExecutionService.termsHash(terms);
    const now = new Date();
    const anchor = this.findOrRequireApprovalTicket(state, device!, actor, 'Autonomous cache cleanup authorization');
    const id = `autoauth-${crypto.randomUUID()}`;
    const actionType = `TERMINAL_AUTONOMOUS_POLICY:${terms.commandId}@${terms.commandVersion}`;
    const ttlMinutes = Math.max(1, Math.min(24 * 60, Math.floor((end - now.getTime()) / 60_000)));
    const approval = bindApproval({
      id: `approval-${crypto.randomUUID()}`, ticketId: anchor.id, actionType, requiredRole: 'CTO', status: 'PENDING',
      requestedById: actor.id, approverId: null, decisionNotes: null, decidedAt: null, createdAt: now.toISOString(),
      justification: `Autonomous ${terms.commandId}@${terms.commandVersion} on ${terms.hostname} (${terms.assignedUserId}) ` +
        `${terms.windowStartsAt} to ${terms.windowEndsAt}; ≤${maxExecutions} evictions, ≤${maxFilesPerExecution} files and ≤${maxBytesPerExecution} bytes each, ` +
        `≤${maxFilesTotal} files and ≤${maxBytesTotal} bytes total; entries older than ${minAgeSeconds}s. ${justification}`,
    } as Approval, {
      actionType, ticketId: anchor.id, authorizationId: id, termsHash, deviceId: terms.deviceId,
      windowStartsAt: terms.windowStartsAt, windowEndsAt: terms.windowEndsAt, bootId: terms.bootAttestation.bootId,
    }, now, ttlMinutes);
    state.approvals.unshift(approval);
    const authorization: TerminalAutonomousAuthorization = {
      id, approvalId: approval.id, ticketId: anchor.id, status: 'PENDING_APPROVAL', terms, termsHash, generation: 1,
      usedExecutions: 0, usedDryRuns: 0, reservedFiles: 0, reservedBytes: 0, reservations: [],
      requestedById: actor.id, decidedById: null, decidedAt: null, revokedAt: null, revokedById: null, revokedReason: null,
      createdAt: now.toISOString(), updatedAt: now.toISOString(),
    };
    authorizations.unshift(authorization);
    return { authorization, approval };
  }

  private onAutonomousApprovalDecided(state: DatabaseState, approval: Approval): void {
    const auth = this.ensureCollections(state).authorizations.find(a => a.approvalId === approval.id);
    if (!auth || auth.status !== 'PENDING_APPROVAL') return;
    const now = new Date().toISOString();
    // Separation of duties: the proposer can never activate their own authorization.
    const intact = approval.actionParams?.termsHash === auth.termsHash && TerminalExecutionService.termsHash(auth.terms) === auth.termsHash &&
      approval.approverId !== auth.requestedById;
    auth.status = approval.status === 'APPROVED' && intact ? 'ACTIVE' : 'REJECTED';
    auth.decidedById = approval.approverId;
    auth.decidedAt = now;
    auth.generation += 1;
    auth.updatedAt = now;
  }

  public revokeAutonomousAuthorization(state: DatabaseState, actor: User, id: string, reason: string): TerminalAutonomousAuthorization {
    if (!['IT_ADMIN', 'CTO'].includes(actor.roleName)) {
      throw Object.assign(new ValidationError(['Only IT Administrators or the CTO may revoke autonomous authorizations.']), { httpStatus: 403, errorCode: 'FORBIDDEN' });
    }
    const { authorizations, jobs } = this.ensureCollections(state);
    const auth = authorizations.find(a => a.id === id);
    if (!auth) throw Object.assign(new ValidationError(['Authorization not found.']), { httpStatus: 404, errorCode: 'NOT_FOUND' });
    const now = new Date().toISOString();
    auth.status = 'REVOKED';
    auth.revokedAt = now;
    auth.revokedById = actor.id;
    auth.revokedReason = redactSensitiveData(String(reason || 'Revoked').trim()).slice(0, 500);
    auth.generation += 1;
    auth.updatedAt = now;
    for (const r of auth.reservations) {
      const job = jobs.find(j => j.id === r.jobId);
      if (!job) continue;
      if (job.status === 'QUEUED') {
        job.status = 'CANCELLED';
        job.finishedAt = now;
        job.updatedAt = now;
        job.policyReason = `Autonomous authorization ${auth.id} was revoked before dispatch.`;
        if (r.state === 'RESERVED') {
          r.state = 'RELEASED'; r.settledAt = now; r.note = 'Revoked before dispatch.'; this.releaseReservation(auth, r);
          this.escalateAutonomous(state, r.ticketId, `Autonomous cache cleanup stopped: authorization ${auth.id} was revoked.`, { authorizationId: auth.id, jobId: job.id });
        }
      } else if (['DISPATCHED', 'RUNNING', 'VERIFYING'].includes(job.status)) {
        job.cancelRequestedAt = now;
        job.cancelRequestedById = actor.id;
        job.updatedAt = now;
      }
    }
    return auth;
  }

  private releaseReservation(auth: TerminalAutonomousAuthorization, r: AutonomousReservation) {
    auth.reservedFiles = Math.max(0, auth.reservedFiles - r.files);
    auth.reservedBytes = Math.max(0, auth.reservedBytes - r.bytes);
  }

  private pilotParams(auth: TerminalAutonomousAuthorization, mode: 'dry_run' | 'execute', manifestDigest: string, files: number, bytes: number) {
    return {
      tempScope: 'aiit-agent-cache', mode, manifestDigest,
      maxFiles: files, maxBytes: bytes, minAgeSeconds: auth.terms.minAgeSeconds, requiredFreeBytes: auth.terms.requiredFreeBytes,
    };
  }

  private dispatchAutonomous(
    state: DatabaseState,
    auth: TerminalAutonomousAuthorization,
    ticketId: string,
    mode: 'dry_run' | 'execute',
    manifestDigest: string,
    files: number,
    bytes: number,
  ): TerminalExecutionJob {
    const engine = { id: auth.requestedById, roleName: 'IT_ADMIN' as RoleName, sbuId: auth.terms.sbuId, displayName: 'AIIT Autonomous Execution Engine' };
    const { job } = this.createExecutionJob(state, engine, {
      idempotencyKey: `auto-${auth.id.slice(9, 17)}-${mode}-${crypto.randomUUID()}`,
      deviceId: auth.terms.deviceId,
      commandId: auth.terms.commandId,
      commandVersion: auth.terms.commandVersion,
      parameters: this.pilotParams(auth, mode, manifestDigest, files, bytes),
      executionMode: 'MODE_A_AI_AUTOMATIC',
      ticketId,
      autonomousAuthorizationId: auth.id,
    });
    const now = new Date().toISOString();
    auth.reservations.push({
      jobId: job.id, mode, manifestDigest: mode === 'execute' ? manifestDigest : null,
      files: mode === 'execute' ? files : 0, bytes: mode === 'execute' ? bytes : 0,
      state: 'RESERVED', ticketId, generation: auth.generation, createdAt: now, settledAt: null, note: null,
    });
    if (mode === 'execute') {
      auth.usedExecutions += 1;
      auth.reservedFiles += files;
      auth.reservedBytes += bytes;
    } else {
      auth.usedDryRuns += 1;
    }
    auth.updatedAt = now;
    return job;
  }

  private autonomousTicketEvent(state: DatabaseState, ticketId: string, eventType: string, metadata: Record<string, unknown>) {
    const ticket = state.tickets.find(t => t.id === ticketId);
    if (!ticket) return;
    state.ticketEvents.push({
      id: crypto.randomUUID(), ticketId, actorId: null, actorName: 'AIIT Autonomous Execution Engine', eventType,
      fromStatus: ticket.status, toStatus: ticket.status, metadata, createdAt: new Date().toISOString(),
    });
  }

  private escalateAutonomous(state: DatabaseState, ticketId: string, reason: string, metadata: Record<string, unknown>) {
    const ticket = state.tickets.find(t => t.id === ticketId);
    if (!ticket || ['CLOSED', 'ESCALATED_TO_CTO', 'ASSIGNED_TO_IT', 'IN_PROGRESS'].includes(ticket.status)) {
      this.autonomousTicketEvent(state, ticketId, 'AUTONOMOUS_REPAIR_HALTED', { reason, ...metadata });
      return;
    }
    const now = new Date().toISOString();
    const prev = ticket.status;
    const itAdmin = state.users.find(u => u.roleName === 'IT_ADMIN' && u.isActive && u.sbuId === ticket.sbuId) ||
      state.users.find(u => u.roleName === 'IT_ADMIN' && u.isActive);
    ticket.status = 'ASSIGNED_TO_IT';
    ticket.assigneeId = ticket.assigneeId || itAdmin?.id || null;
    ticket.escalationReason = reason;
    ticket.updatedAt = now;
    state.ticketEvents.push({
      id: crypto.randomUUID(), ticketId, actorId: null, actorName: 'AIIT Autonomous Execution Engine',
      eventType: 'AUTONOMOUS_REPAIR_ESCALATED_TO_IT', fromStatus: prev, toStatus: 'ASSIGNED_TO_IT',
      metadata: { reason, ...metadata }, createdAt: now,
    });
  }

  public startAutonomousRepair(state: DatabaseState, actor: User, input: { authorizationId: string; ticketId: string }) {
    if (!['IT_ADMIN', 'CTO'].includes(actor.roleName)) {
      throw Object.assign(new ValidationError(['Only the AIIT service runner may start the autonomous engine.']), { httpStatus: 403, errorCode: 'FORBIDDEN' });
    }
    const { authorizations, jobs, devices, policy } = this.ensureCollections(state);
    const auth = authorizations.find(a => a.id === input.authorizationId);
    if (!auth) throw Object.assign(new ValidationError(['Authorization not found.']), { httpStatus: 404, errorCode: 'NOT_FOUND' });
    const gate = this.autonomousGate(state, auth);
    if (gate) throw Object.assign(new ValidationError([gate]), { httpStatus: 403, errorCode: 'AUTONOMOUS_AUTHORIZATION_UNAVAILABLE' });
    const ticket = state.tickets.find(t => t.id === input.ticketId || t.ticketNumber === input.ticketId);
    if (!ticket || ['CLOSED', 'ESCALATED_TO_CTO'].includes(ticket.status)) throw new ValidationError(['An open ticket is required.']);
    if (ticket.sbuId !== auth.terms.sbuId || ticket.requesterId !== auth.terms.assignedUserId) {
      throw Object.assign(new ValidationError(['The ticket must be raised by the employee bound to the authorized device.']), { httpStatus: 403, errorCode: 'AUTONOMOUS_SCOPE_DENIED' });
    }
    const device = devices.find(d => d.id === auth.terms.deviceId)!;
    if (this.computeEffectiveDeviceStatus(device, policy).status !== 'ONLINE') {
      throw Object.assign(new ValidationError(['The authorized device is offline.']), { httpStatus: 409, errorCode: 'DEVICE_OFFLINE' });
    }
    if (auth.reservations.some(r => r.state === 'RESERVED' && jobs.some(j => j.id === r.jobId && !['SUCCEEDED', 'FAILED', 'TIMED_OUT', 'CANCELLED', 'BLOCKED', 'INTERRUPTED_NEEDS_REVIEW'].includes(j.status)))) {
      throw Object.assign(new ValidationError(['An autonomous run is already in flight for this device.']), { httpStatus: 409, errorCode: 'AUTONOMOUS_RUN_IN_FLIGHT' });
    }
    if (auth.usedDryRuns >= auth.terms.maxDryRuns) throw Object.assign(new ValidationError(['Dry-run budget exhausted.']), { httpStatus: 409, errorCode: 'AUTONOMOUS_BUDGET_EXHAUSTED' });
    if (auth.usedExecutions >= auth.terms.maxExecutions || auth.reservedFiles >= auth.terms.maxFilesTotal || auth.reservedBytes >= auth.terms.maxBytesTotal) {
      throw Object.assign(new ValidationError(['Eviction budget exhausted.']), { httpStatus: 409, errorCode: 'AUTONOMOUS_BUDGET_EXHAUSTED' });
    }
    const files = Math.min(auth.terms.maxFilesPerExecution, auth.terms.maxFilesTotal - auth.reservedFiles);
    const bytes = Math.min(auth.terms.maxBytesPerExecution, auth.terms.maxBytesTotal - auth.reservedBytes);
    if (ticket.status !== 'AI_HANDLING' && !['ASSIGNED_TO_IT', 'IN_PROGRESS', 'RESOLVED_PENDING_CONFIRMATION'].includes(ticket.status)) {
      const prev = ticket.status;
      ticket.status = 'AI_HANDLING';
      ticket.updatedAt = new Date().toISOString();
      state.ticketEvents.push({ id: crypto.randomUUID(), ticketId: ticket.id, actorId: null, actorName: 'AIIT Autonomous Execution Engine',
        eventType: 'AUTONOMOUS_REPAIR_STARTED', fromStatus: prev, toStatus: 'AI_HANDLING',
        metadata: { authorizationId: auth.id, approvalId: auth.approvalId, deviceId: auth.terms.deviceId }, createdAt: ticket.updatedAt });
    }
    const job = this.dispatchAutonomous(state, auth, ticket.id, 'dry_run', 'none', files, bytes);
    return { authorization: auth, job, ticketId: ticket.id };
  }

  /** Engine step after an autonomous job finishes: accept the dry-run manifest and bind it, or settle and escalate. */
  private advanceAutonomousRun(state: DatabaseState, job: TerminalExecutionJob, auth: TerminalAutonomousAuthorization, r: AutonomousReservation) {
    const now = new Date().toISOString();
    const parse = (text: string) => {
      for (const line of text.split('\n').reverse()) {
        try { const v = JSON.parse(line); if (v && v.adapter === 'cleanup-pilot-v1') return v as Record<string, any>; } catch { /* not the report line */ }
      }
      return null;
    };
    const report = parse(job.stdoutPreview) || parse(job.stderrPreview);
    if (r.mode === 'dry_run') {
      r.state = 'CONSUMED';
      r.settledAt = now;
      const reject = (reason: string) => {
        r.note = reason;
        this.escalateAutonomous(state, r.ticketId, `Autonomous cache cleanup stopped safely: ${reason}`, { authorizationId: auth.id, jobId: job.id });
      };
      if (job.status !== 'SUCCEEDED' || !report || report.outcome !== 'MANIFEST_READY') {
        return reject(report?.outcome === 'NOTHING_ELIGIBLE' ? 'no cache entries were old enough to evict under the approved policy.' : `dry run ended ${job.status}.`);
      }
      const gate = this.autonomousGate(state, auth);
      if (gate) return reject(gate);
      const candidates = Array.isArray(report.manifest?.candidates) ? report.manifest.candidates : [];
      const dir = report.manifest?.directory;
      const startedSec = Math.floor(Date.parse(job.startedAt || now) / 1000);
      const remainingFiles = auth.terms.maxFilesTotal - auth.reservedFiles;
      const remainingBytes = auth.terms.maxBytesTotal - auth.reservedBytes;
      const total = candidates.reduce((sum: number, c: { bytes: number }) => sum + Number(c.bytes), 0);
      const shapeOk = candidates.length > 0 && candidates.every((c: Record<string, unknown>) =>
        typeof c.name === 'string' && /^entry-[0-9]{3}\.bin$/.test(c.name) && Number.isSafeInteger(c.ino) && Number.isSafeInteger(c.bytes) &&
        Number(c.bytes) > 0 && Number.isSafeInteger(c.ctimeSec) && Number(c.ctimeSec) <= startedSec - auth.terms.minAgeSeconds + 5 &&
        typeof c.sha256 === 'string' && /^[0-9a-f]{64}$/.test(c.sha256));
      if (!shapeOk || !dir || !Number.isSafeInteger(dir.dev) || !Number.isSafeInteger(dir.ino)) return reject('the dry-run manifest failed engine validation.');
      if (candidates.length > Math.min(auth.terms.maxFilesPerExecution, remainingFiles) || total > Math.min(auth.terms.maxBytesPerExecution, remainingBytes)) {
        return reject('the manifest exceeds the approved file or byte budget.');
      }
      const digest = cleanupPilotManifestDigest({ dev: dir.dev, ino: dir.ino }, candidates);
      if (digest !== report.manifestDigest) return reject('the manifest digest did not verify.');
      if (report.wouldRecover !== true) return reject('evicting the eligible entries would not restore the required free space.');
      if (auth.usedExecutions >= auth.terms.maxExecutions) return reject('the eviction budget is exhausted.');
      r.note = `Manifest ${digest} accepted (${candidates.length} files, ${total} bytes).`;
      this.autonomousTicketEvent(state, r.ticketId, 'AUTONOMOUS_DRY_RUN_ACCEPTED', { authorizationId: auth.id, jobId: job.id, manifestDigest: digest, files: candidates.length, bytes: total });
      const execute = this.dispatchAutonomous(state, auth, r.ticketId, 'execute', digest, candidates.length, total);
      this.emitChunk(execute.id, 'system', `[AIIT Engine] Bound manifest ${digest} from dry run ${job.id}.\n`);
      return;
    }
    // execute
    r.settledAt = now;
    if (job.status === 'SUCCEEDED' && job.verification?.verified && report?.outcome === 'EVICTED_AND_RECOVERED') {
      r.state = 'CONSUMED';
      r.note = `Evicted ${Array.isArray(report.removed) ? report.removed.length : 0} entries, freed ${report.freedBytes} bytes; free space ${report.after?.freeBytes} bytes.`;
    } else if (report?.outcome === 'REFUSED') {
      r.state = 'RELEASED';
      r.note = `Refused before mutation: ${report.reason}`;
      this.releaseReservation(auth, r);
    } else {
      r.state = 'UNCERTAIN';
      r.note = `Outcome ${report?.outcome ?? job.status}; reservation retained for review.`;
    }
    auth.updatedAt = now;
  }

  // ==========================================================================
  // 4. CANCELLATION, EMERGENCY STOP & REAL-TIME STREAMING
  // ==========================================================================

  public cancelJob(state: DatabaseState, actor: User, jobId: string): TerminalExecutionJob {
    if (!['IT_ADMIN', 'CTO'].includes(actor.roleName)) {
      throw Object.assign(new ValidationError(['Only IT Administrators or the CTO may cancel executions.']), {
        httpStatus: 403,
        errorCode: 'FORBIDDEN',
      });
    }
    const { jobs } = this.ensureCollections(state);
    const job = jobs.find(j => j.id === jobId);
    if (!job) {
      throw Object.assign(new ValidationError(['Execution job not found.']), {
        httpStatus: 404,
        errorCode: 'JOB_NOT_FOUND',
      });
    }
    if (['SUCCEEDED', 'FAILED', 'TIMED_OUT', 'CANCELLED', 'BLOCKED'].includes(job.status)) {
      return job;
    }

    const now = new Date().toISOString();
    job.cancelRequestedAt = now;
    job.cancelRequestedById = actor.id;
    job.updatedAt = now;

    const entry = getRegistryCommand(job.commandId, job.commandVersion);
    if (job.status === 'QUEUED' || job.status === 'AWAITING_APPROVAL') {
      job.status = 'CANCELLED';
      job.finishedAt = now;
      job.rollbackStatus = 'NOT_APPLICABLE';
      job.policyReason = `Cancelled before execution by ${actor.email}.`;
      this.emitChunk(job.id, 'system', `[AIIT Engine] Job ${job.id} cancelled before dispatch by ${actor.email}.\n`);
    } else {
      // Currently RUNNING / DISPATCHED on agent -> mark CANCELLED and instruct agent to kill process tree
      job.status = 'CANCELLED';
      job.finishedAt = now;
      if (entry?.kind === 'REPAIR' && !entry.idempotent) {
        job.rollbackStatus = 'NOT_REVERSIBLE';
        job.rollbackNotes = 'Running non-idempotent repair was interrupted; operation cannot be automatically reversed.';
      }
      this.emitChunk(job.id, 'system', `[AIIT Engine] Cancellation signal issued by ${actor.email}; terminating agent process tree.\n`);
    }
    // An autonomous job that is cancelled (operator cancel, emergency stop) settles its reservation:
    // released if it never reached the agent, retained as UNCERTAIN otherwise. The ticket goes to IT.
    const linked = this.findAutonomousReservation(state, job.id);
    if (linked && linked.reservation.state === 'RESERVED') {
      const dispatched = Boolean(job.dispatchedEnvelope);
      linked.reservation.state = dispatched ? 'UNCERTAIN' : 'RELEASED';
      linked.reservation.settledAt = now;
      linked.reservation.note = `Cancelled by ${actor.email} ${dispatched ? 'after dispatch; outcome unknown' : 'before dispatch'}.`;
      if (!dispatched) this.releaseReservation(linked.auth, linked.reservation);
      linked.auth.updatedAt = now;
      this.escalateAutonomous(state, linked.reservation.ticketId,
        `Autonomous cache cleanup was cancelled (${job.policyReason || 'operator action'}); IT review required.`,
        { authorizationId: linked.auth.id, jobId: job.id, dispatched });
    }
    return job;
  }

  public setEmergencyStop(
    state: DatabaseState,
    actor: User,
    active: boolean,
    reason: string,
    deviceId?: string
  ): { policy: TerminalSystemPolicy; cancelledJobIds: string[] } {
    if (!['IT_ADMIN', 'CTO'].includes(actor.roleName)) {
      throw Object.assign(new ValidationError(['Only IT Administrators or the CTO may control Emergency Stop.']), {
        httpStatus: 403,
        errorCode: 'FORBIDDEN',
      });
    }
    const cleanReason = redactSensitiveData((reason || '').trim());
    if (cleanReason.length < 5) {
      throw new ValidationError(['Emergency stop reason (at least 5 characters) is required for auditability.']);
    }

    const { devices, jobs, policy } = this.ensureCollections(state);
    const now = new Date().toISOString();
    const cancelledJobIds: string[] = [];

    if (deviceId) {
      const dev = devices.find(d => d.id === deviceId);
      if (!dev) throw new ValidationError(['Target device not found.']);
      dev.emergencyStopped = active;
      dev.updatedAt = now;
      if (active) {
        for (const job of jobs) {
          if (job.deviceId === dev.id && ['AWAITING_APPROVAL', 'QUEUED', 'DISPATCHED', 'RUNNING', 'VERIFYING'].includes(job.status)) {
            this.cancelJob(state, actor, job.id);
            cancelledJobIds.push(job.id);
          }
        }
      }
      return { policy, cancelledJobIds };
    }

    policy.emergencyStopActive = active;
    policy.emergencyStopActivatedAt = active ? now : null;
    policy.emergencyStopActivatedById = active ? actor.id : null;
    policy.emergencyStopReason = active ? cleanReason : null;

    if (active) {
      for (const job of jobs) {
        if (['AWAITING_APPROVAL', 'QUEUED', 'DISPATCHED', 'RUNNING', 'VERIFYING'].includes(job.status)) {
          this.cancelJob(state, actor, job.id);
          cancelledJobIds.push(job.id);
        }
      }
    }
    return { policy, cancelledJobIds };
  }

  // ==========================================================================
  // 5. AI-ASSISTED TROUBLESHOOTING & RUNBOOK SELECTION
  // ==========================================================================

  public assessStorageEvidence(state: DatabaseState, ticketId: string) {
    const ticket = state.tickets.find(item => item.id === ticketId || item.ticketNumber === ticketId);
    if (!ticket) throw new ValidationError(['Ticket not found.']);
    const { devices, jobs, policy } = this.ensureCollections(state);
    const matches = devices.map(device => this.computeEffectiveDeviceStatus(device, policy))
      .filter(device => device.assignedUserId === ticket.requesterId && device.sbuId === ticket.sbuId && device.status === 'ONLINE');
    const device = matches.length === 1 ? matches[0] : undefined;
    return evaluateStorageAdvisory(ticket, device, jobs, verifyStorageEvidence, policy.emergencyStopActive);
  }

  public selectApprovedRunbooksForTicket(
    state: DatabaseState,
    ticketId: string,
    aiOrchestrator?: {
      providerName: string;
      modelName: string;
      evaluateTicket: (params: {
        title: string;
        description: string;
        categorySlug: string;
        sbuCode: string;
        knowledgeBase: any[];
      }) => {
        provider: string;
        modelName: string;
        classification: string;
        recommendedSeverity: string;
        proposedTool: string | null;
        policyDecision: string;
      };
    }
  ): {
    ticketId: string;
    selectionMechanism: 'CONFIGURED_MOCK_AI_WITH_REGISTRY_MAP' | 'DETERMINISTIC_RULE_ENGINE';
    aiProvider: string;
    aiModel: string;
    aiClassification: string | null;
    matchedDevice: Omit<ManagedDevice, 'credentialHash'> | null;
    recommendedDiagnostic: { commandId: string; commandName: string; parameters: Record<string, string | number>; rationale: string } | null;
    recommendedRepair: { commandId: string; commandName: string; parameters: Record<string, string | number>; requiresApproval: boolean; rationale: string } | null;
    canAutoExecuteDiagnostic: boolean;
    escalationRecommended: boolean;
    explanation: string;
  } {
    const ticket = state.tickets.find(t => t.id === ticketId || t.ticketNumber === ticketId);
    if (!ticket) throw new ValidationError(['Ticket not found.']);

    const { devices, policy } = this.ensureCollections(state);
    const category = state.serviceCategories.find(c => c.id === ticket.serviceCategoryId);
    const sbu = state.sbus.find(s => s.id === ticket.sbuId);

    // Match device belonging STRICTLY to ticket requester first, or an unassigned pool device in the same SBU.
    // Never select another employee's personal workstation!
    const candidateDevice =
      devices
        .map(d => this.computeEffectiveDeviceStatus(d, policy))
        .find(d => d.assignedUserId === ticket.requesterId && d.sbuId === ticket.sbuId && d.status === 'ONLINE') ||
      devices
        .map(d => this.computeEffectiveDeviceStatus(d, policy))
        .find(d => d.assignedUserId === null && d.sbuId === ticket.sbuId && d.status === 'ONLINE') ||
      null;

    const safeView = candidateDevice ? this.sanitizeDeviceForViewer(candidateDevice, policy) : null;
    const text = redactSensitiveData(`${ticket.title} ${ticket.description}`).toLowerCase();

    const aiEval = aiOrchestrator
      ? aiOrchestrator.evaluateTicket({
          title: ticket.title,
          description: ticket.description,
          categorySlug: category?.slug || 'general',
          sbuCode: sbu?.code || 'UNKNOWN',
          knowledgeBase: state.knowledgeArticles || [],
        })
      : null;

    const selectionMechanism = aiEval ? 'CONFIGURED_MOCK_AI_WITH_REGISTRY_MAP' : 'DETERMINISTIC_RULE_ENGINE';
    const aiProvider = aiEval?.provider || 'deterministic-terminal-rule-planner';
    const aiModel = aiEval?.modelName || 'registry-policy-mapper-v1';
    const aiClassification = aiEval?.classification || null;

    // Independent Policy Guard: even if a mocked/compromised AI returns ALLOWED_LOW_RISK on prompt injection or CRITICAL severity,
    // we enforce independent security & severity floors!
    if (
      ticket.severity === 'CRITICAL' ||
      ticket.severity === 'HIGH' ||
      aiEval?.policyDecision === 'BLOCKED_BY_POLICY' ||
      aiEval?.recommendedSeverity === 'CRITICAL' ||
      aiEval?.recommendedSeverity === 'HIGH' ||
      UNSAFE_TERMINAL_REQUEST.test(text)
    ) {
      return {
        ticketId: ticket.id,
        selectionMechanism,
        aiProvider,
        aiModel,
        aiClassification,
        matchedDevice: safeView,
        recommendedDiagnostic: null,
        recommendedRepair: null,
        canAutoExecuteDiagnostic: false,
        escalationRecommended: true,
        explanation: 'High/Critical incident or security policy violation detected; AI autonomous terminal execution is suppressed in favor of human IT/CTO review.',
      };
    }

    const platform: SupportedPlatform = candidateDevice?.platform || 'macos';
    let diagId = 'diag.system.os_info';
    let diagParams: Record<string, string | number> = {};
    let repairId: string | null = null;
    let rationale = 'General workstation health inspection.';

    if (
      aiEval?.proposedTool === 'diag_network_gateway_check' ||
      category?.slug === 'internet-connectivity' ||
      /dns|wifi|wi-fi|internet|gateway|network|ping/.test(text)
    ) {
      diagId = /dns|resolve|domain/.test(text) ? 'diag.network.dns_resolution' : 'diag.network.gateway_connectivity';
      diagParams = diagId === 'diag.network.gateway_connectivity' ? { destination: '127.0.0.1' } : { queryHost: 'localhost' };
      repairId = 'repair.network.flush_dns';
      rationale = 'Network/DNS symptom classified; inspect local resolver/gateway first, then flush DNS cache if approved.';
    } else if (aiEval?.proposedTool === 'diag_printer_queue_status' || /spooler|printer|print queue/.test(text)) {
      diagId = platform === 'windows' ? 'diag.services.status' : 'diag.system.hostname_uptime';
      diagParams = platform === 'windows' ? { serviceName: 'Spooler' } : {};
      repairId = platform === 'windows' ? 'repair.windows.print_spooler_recovery' : null;
      rationale = platform === 'windows'
        ? 'Printer queue issue on Windows; inspect Spooler service and restart Spooler with IT approval.'
        : 'Printer issue reported on non-Windows endpoint; collect system status and route spooler check to IT.';
    } else if (/disk|storage|space|full|temp|cache|slow/.test(text)) {
      diagId = 'diag.system.disk_storage';
      rationale = 'Storage or cache symptom reported. Measure disk capacity before assessing cleanup eligibility.';
    } else if (
      aiEval?.proposedTool === 'diag_outlook_autodiscover_guide' ||
      category?.slug === 'ad-account-request' ||
      category?.slug === 'email-provisioning' ||
      /active directory|ldap|mailbox|outlook/.test(text)
    ) {
      diagId = 'diag.enterprise.directory_mail_check';
      diagParams = { checkTarget: 'all' };
      repairId = null;
      rationale = 'Enterprise directory/mail request; run isolated enterprise readiness check and route write changes through human approval.';
    }

    const diagEntry = getRegistryCommand(diagId)!;
    const repairEntry = repairId ? getRegistryCommand(repairId) : undefined;

    // Validate proposed parameters independently against registry before returning
    const verifiedDiagParams = validateCommandParameters(diagEntry, platform, diagParams);
    const verifiedRepairParams =
      repairEntry && repairEntry.supportedPlatforms.includes(platform)
        ? validateCommandParameters(repairEntry, platform, {})
        : {};

    return {
      ticketId: ticket.id,
      selectionMechanism,
      aiProvider,
      aiModel,
      aiClassification,
      matchedDevice: safeView,
      recommendedDiagnostic: {
        commandId: diagEntry.id,
        commandName: diagEntry.name,
        parameters: verifiedDiagParams,
        rationale,
      },
      recommendedRepair: repairEntry && repairEntry.supportedPlatforms.includes(platform)
        ? {
            commandId: repairEntry.id,
            commandName: repairEntry.name,
            parameters: verifiedRepairParams,
            requiresApproval: repairEntry.requiresHumanApproval,
            rationale: `Controlled repair runbook (${repairEntry.riskLevel} risk) with pre-check & post-repair verification.`,
          }
        : null,
      canAutoExecuteDiagnostic: Boolean(
        safeView &&
        safeView.status === 'ONLINE' &&
        diagEntry.enabled &&
        diagEntry.riskLevel === 'LOW' &&
        diagEntry.allowAiAutoSelection &&
        policy.aiAutoLowRiskEnabled &&
        !policy.emergencyStopActive
      ),
      escalationRecommended: !safeView || safeView.status !== 'ONLINE',
      explanation: safeView
        ? `Matched online device ${safeView.hostname} (${safeView.platform}) via ${selectionMechanism}. Selected approved runbook ${diagEntry.id}.`
        : 'No online managed device registered for this requester; escalate to IT Support without executing on backend host.',
    };
  }

  public emitChunk(jobId: string, stream: 'stdout' | 'stderr' | 'system', data: string) {
    // Live output is not transactional: publish it only for committed requests, so a rolled-back
    // or retried attempt cannot show output (or a premature completion) for a job that never existed.
    if (this.store.afterCommit) this.store.afterCommit(() => this.publishChunk(jobId, stream, data));
    else this.publishChunk(jobId, stream, data);
  }

  private publishChunk(jobId: string, stream: 'stdout' | 'stderr' | 'system', data: string) {
    const list = this.liveChunks.get(jobId) || [];
    const chunk: ExecutionOutputChunk = {
      sequence: list.length + 1,
      stream,
      data,
      timestamp: new Date().toISOString(),
    };
    list.push(chunk);
    if (list.length > 250) list.shift();
    this.liveChunks.set(jobId, list);
    this.streamEmitter.emit(`job:${jobId}`, chunk);
  }

  public getBufferedChunks(jobId: string): ExecutionOutputChunk[] {
    return [...(this.liveChunks.get(jobId) || [])];
  }

  public subscribeJobOutput(jobId: string, listener: (chunk: ExecutionOutputChunk) => void): () => void {
    const event = `job:${jobId}`;
    this.streamEmitter.on(event, listener);
    return () => {
      this.streamEmitter.off(event, listener);
    };
  }

  public getCatalogue(includeDisabled = false) {
    return listRegistryCommands(includeDisabled);
  }
}

