import crypto from 'node:crypto';
import {
  parseCleanupReport, type IncidentRepairRecord, type ManagedDevice, type RepairLifecycleState, type TerminalExecutionJob,
} from '../../../packages/shared/src/index.ts';
import { CACHE_CAPACITY, DISK_CAPACITY, parseMounts, parseScope } from './storage-advisory.ts';
import type { TerminalExecutionService } from './terminal-service.ts';
import { verifyStorageEvidence } from './terminal-service.ts';
import type { DatabaseState } from './store.ts';

/** Allowed transitions. Anything else is a programming error and is refused. */
const NEXT: Record<RepairLifecycleState, RepairLifecycleState[]> = {
  AWAITING_APPROVAL: ['APPROVED', 'CANCELLED', 'APPROVAL_EXPIRED', 'IT_REQUIRED'],
  APPROVED: ['QUEUED', 'CANCELLED', 'APPROVAL_EXPIRED', 'IT_REQUIRED'],
  QUEUED: ['EXECUTING', 'CANCELLED', 'APPROVAL_EXPIRED', 'IT_REQUIRED'],
  EXECUTING: ['AWAITING_VERIFICATION', 'PARTIAL_EXECUTION', 'OUTCOME_UNCERTAIN', 'REPAIR_FAILED', 'CANCELLED'],
  AWAITING_VERIFICATION: ['RECOVERY_VERIFIED', 'VERIFICATION_FAILED', 'RECOVERY_INCONCLUSIVE'],
  PARTIAL_EXECUTION: ['RECOVERY_VERIFIED', 'VERIFICATION_FAILED', 'RECOVERY_INCONCLUSIVE'],
  OUTCOME_UNCERTAIN: ['RECOVERY_VERIFIED', 'VERIFICATION_FAILED', 'RECOVERY_INCONCLUSIVE'],
  REPAIR_FAILED: ['IT_REQUIRED'],
  VERIFICATION_FAILED: ['IT_REQUIRED'],
  RECOVERY_INCONCLUSIVE: ['IT_REQUIRED'],
  RECOVERY_VERIFIED: [],
  IT_REQUIRED: [],
  CANCELLED: [],
  APPROVAL_EXPIRED: [],
};
const VERIFYING = new Set<RepairLifecycleState>(['AWAITING_VERIFICATION', 'PARTIAL_EXECUTION', 'OUTCOME_UNCERTAIN']);
const VERIFY_DEADLINE_MS = 10 * 60_000;
const VERIFY_PREFIX = 'health-storage:';

export function transitionRepair(record: IncidentRepairRecord, next: RepairLifecycleState, at: string, reason?: string) {
  if (!NEXT[record.state].includes(next)) throw new Error(`Illegal repair transition ${record.state} -> ${next}`);
  record.state = next;
  record.history.push({ state: next, at, ...(reason ? { reason } : {}) });
}

export function isRepairVerificationJob(device: ManagedDevice, job: TerminalExecutionJob) {
  const repair = device.capabilities.storageHealth?.incident?.investigation?.repair;
  return Boolean(repair && VERIFYING.has(repair.state) && repair.verificationJobIds.includes(job.id) &&
    job.requestedByRole === 'SYSTEM_SERVICE' && job.idempotencyKey.startsWith(VERIFY_PREFIX) && job.ticketId === null &&
    job.executionMode === 'MODE_A_AI_AUTOMATIC' && job.approvalId === null && [DISK_CAPACITY, CACHE_CAPACITY].includes(job.commandId));
}

/** Uses the existing advisory thresholds: low when cache free space is at most 1%; saturated at 99% used or more. */
export function evaluateRecovery(disk: TerminalExecutionJob, cache: TerminalExecutionJob) {
  const scope = parseScope(cache.stdoutPreview);
  const mounts = parseMounts(disk.stdoutPreview);
  if (!scope || !mounts.length) return null;
  const mount = mounts.filter(row => row.mount === '/' || scope.scopePath === row.mount || scope.scopePath.startsWith(row.mount + '/'))
    .sort((a, b) => b.mount.length - a.mount.length)[0];
  const recovered = scope.freeBytes / scope.totalBytes > 0.01 && !!mount && mount.usedPercent < 99;
  return { recovered, after: { freeBytes: scope.freeBytes, totalBytes: scope.totalBytes, mountUsedPercent: mount?.usedPercent ?? null } };
}

/** Classifies the repair job from its sealed report. A zero exit code alone is never treated as recovery. */
export function classifyExecution(job: TerminalExecutionJob): RepairLifecycleState | null {
  if (job.status === 'CANCELLED') return 'CANCELLED';
  if (job.status === 'INTERRUPTED_NEEDS_REVIEW' || job.status === 'TIMED_OUT') return 'OUTCOME_UNCERTAIN';
  if (!['SUCCEEDED', 'FAILED'].includes(job.status)) return null;
  const report = parseCleanupReport(job.stdoutPreview);
  if (!report) return 'OUTCOME_UNCERTAIN';
  if (report.outcome === 'COMPLETED' && job.status === 'SUCCEEDED') return 'AWAITING_VERIFICATION';
  if (report.outcome === 'PARTIAL') return 'PARTIAL_EXECUTION';
  if (report.outcome === 'OUTCOME_UNCERTAIN' || report.outcome === 'TIMED_OUT') return 'OUTCOME_UNCERTAIN';
  return Array.isArray(report.removed) && report.removed.length ? 'OUTCOME_UNCERTAIN' : 'REPAIR_FAILED';
}

const MESSAGES: Partial<Record<RepairLifecycleState, { employee: string; it: string }>> = {
  RECOVERY_VERIFIED: {
    employee: 'AIIT completed an approved cleanup of the managed cache on your computer and verified that storage is available again.',
    it: 'The approved cleanup finished and independent read-only diagnostics verified recovery. Review the before and after measurements.',
  },
  IT_REQUIRED: {
    employee: 'AIIT could not confirm that the storage problem on your computer is fixed. IT will follow up with you.',
    it: 'The approved cleanup did not produce a verified recovery. IT intervention is required; do not retry without reconciling the endpoint.',
  },
};

/**
 * Drives the durable incident repair record from the job, approval and verification evidence.
 * Never retries a repair; schedules at most one read-only verification pair; notifies once per outcome.
 */
export function advanceIncidentRepair(state: DatabaseState, terminal: TerminalExecutionService, device: ManagedDevice, now = Date.now()) {
  const sample = device.capabilities.storageHealth;
  const incident = sample?.incident;
  const investigation = incident?.investigation;
  const repair = investigation?.repair;
  if (!incident || !investigation || !repair) return false;
  const stamp = new Date(now).toISOString();
  const jobs = state.terminalExecutionJobs ?? [];
  const job = jobs.find(item => item.id === repair.jobId);
  const approval = repair.approvalId ? state.approvals.find(item => item.id === repair.approvalId) : undefined;
  const before = repair.state;
  const audit = (action: string, details: object = {}) => state.auditLogs.unshift({
    id: crypto.randomUUID(), actorId: null, actorEmail: null, actorRole: 'SYSTEM_SERVICE', sbuId: device.sbuId,
    action, resource: 'ManagedDevice', resourceId: device.id, ipAddress: 'internal',
    details: { incidentId: incident.id, jobId: repair.jobId, ...details }, createdAt: stamp,
  });
  if (!job) return false;

  if (['AWAITING_APPROVAL', 'APPROVED', 'QUEUED'].includes(repair.state)) {
    if (approval?.status === 'REJECTED' || job.status === 'CANCELLED') transitionRepair(repair, 'CANCELLED', stamp, approval?.decisionNotes ?? 'Cancelled');
    else if (job.status === 'BLOCKED') {
      transitionRepair(repair, /APPROVAL_EXPIRED/.test(job.policyReason) ? 'APPROVAL_EXPIRED' : 'IT_REQUIRED', stamp, job.policyReason);
    } else if (repair.state === 'AWAITING_APPROVAL' && approval?.status === 'PENDING' && Date.parse(approval.expiresAt ?? '') <= now) {
      transitionRepair(repair, 'APPROVAL_EXPIRED', stamp, 'Approval was not decided before it expired.');
    } else {
      if (repair.state === 'AWAITING_APPROVAL' && approval?.status === 'APPROVED') transitionRepair(repair, 'APPROVED', stamp);
      if (repair.state === 'APPROVED' && job.status !== 'AWAITING_APPROVAL') transitionRepair(repair, 'QUEUED', stamp);
    }
  }
  if (repair.state === 'QUEUED' && !['QUEUED', 'BLOCKED', 'CANCELLED', 'AWAITING_APPROVAL'].includes(job.status)) {
    transitionRepair(repair, 'EXECUTING', stamp);
  }
  if (repair.state === 'EXECUTING') {
    const next = classifyExecution(job);
    if (next) {
      const report = parseCleanupReport(job.stdoutPreview);
      repair.execution = { outcome: String(report?.outcome ?? job.status), removedCount: Number(report?.removedCount ?? 0),
        freedBytes: Number(report?.freedBytes ?? 0), stopCode: typeof report?.stopCode === 'string' ? report.stopCode : null };
      transitionRepair(repair, next, stamp, job.policyReason);
      if (next === 'REPAIR_FAILED') transitionRepair(repair, 'IT_REQUIRED', stamp, 'The cleanup removed nothing.');
    }
  }

  if (VERIFYING.has(repair.state)) {
    repair.verificationRequestedAt ??= stamp;
    const verification = jobs.filter(item => repair.verificationJobIds.includes(item.id));
    const done = (commandId: string) => verification.filter(item => item.commandId === commandId && item.status === 'SUCCEEDED' &&
      verifyStorageEvidence(item, device) === 'SEALED').at(-1);
    const disk = done(DISK_CAPACITY);
    const cache = done(CACHE_CAPACITY);
    const failed = verification.some(item => ['FAILED', 'TIMED_OUT', 'CANCELLED', 'BLOCKED', 'INTERRUPTED_NEEDS_REVIEW'].includes(item.status));
    if (disk && cache) {
      const result = evaluateRecovery(disk, cache);
      if (!result) transitionRepair(repair, 'RECOVERY_INCONCLUSIVE', stamp, 'Verification evidence could not be interpreted.');
      else {
        repair.after = result.after;
        repair.recovered = result.recovered;
        transitionRepair(repair, result.recovered ? 'RECOVERY_VERIFIED' : 'VERIFICATION_FAILED', stamp);
      }
    } else if (failed || now - Date.parse(repair.verificationRequestedAt) >= VERIFY_DEADLINE_MS) {
      transitionRepair(repair, 'RECOVERY_INCONCLUSIVE', stamp, failed ? 'A verification diagnostic did not complete.' : 'Verification deadline passed.');
    } else {
      const active = jobs.some(item => item.deviceId === device.id && ['QUEUED', 'DISPATCHED', 'RUNNING', 'VERIFYING'].includes(item.status));
      const next = [DISK_CAPACITY, CACHE_CAPACITY].find(commandId => !verification.some(item => item.commandId === commandId));
      if (next && !active) {
        try {
          const { job: created } = terminal.createExecutionJob(state, {
            id: sample!.employeeId, roleName: 'SYSTEM_SERVICE', sbuId: device.sbuId, displayName: 'AIIT repair verification',
          }, { deviceId: device.id, commandId: next, commandVersion: '1.0.0', executionMode: 'MODE_A_AI_AUTOMATIC',
            idempotencyKey: `${VERIFY_PREFIX}${incident.id}:verify:${repair.jobId}:${next}`, parameters: {},
            justification: 'Independent read-only verification after an authorized repair.' });
          repair.verificationJobIds.push(created.id);
          audit('REPAIR_VERIFICATION_QUEUED', { verificationJobId: created.id, commandId: next });
        } catch (error) {
          const code = (error as { errorCode?: string }).errorCode;
          if (!['DEVICE_OFFLINE', 'DEVICE_CONCURRENCY_LIMIT', 'GLOBAL_CONCURRENCY_LIMIT'].includes(code ?? '')) throw error;
        }
      }
    }
  }
  if (['VERIFICATION_FAILED', 'RECOVERY_INCONCLUSIVE'].includes(repair.state)) transitionRepair(repair, 'IT_REQUIRED', stamp);

  const message = MESSAGES[repair.state];
  if (message && !(repair.notified ?? []).includes(repair.state)) {
    repair.notified = [...(repair.notified ?? []), repair.state];
    const recipients = [
      { id: sample!.employeeId, body: message.employee },
      ...(investigation.recipientId ? [{ id: investigation.recipientId, body: message.it }] : []),
    ];
    for (const { id, body } of recipients) {
      const user = state.users.find(item => item.id === id && item.isActive);
      if (!user) continue;
      const measured = repair.before && repair.after
        ? ` Free space in the managed cache: ${repair.before.freeBytes} bytes before, ${repair.after.freeBytes} bytes after.` : '';
      state.notifications.unshift({
        id: `repair-${repair.state.toLowerCase()}-${incident.id}-${id}`, ticketId: null, recipientId: id, recipientEmail: user.email,
        channel: 'IN_APP_ONLY', subject: repair.state === 'RECOVERY_VERIFIED' ? 'Storage problem resolved' : 'Storage problem needs IT',
        body: body + (repair.state === 'RECOVERY_VERIFIED' ? measured : ''), status: 'SENT', errorDetails: null, readAt: null,
        sentAt: stamp, createdAt: stamp,
      });
    }
  }
  if (repair.state !== before) audit('REPAIR_LIFECYCLE_' + repair.state, { from: before });
  return repair.state !== before;
}

/** Role-appropriate view: employees see plain status; IT sees authorization, limits and measurements. No file names. */
export function repairView(repair: IncidentRepairRecord | undefined, state: DatabaseState, viewer: { id: string; roleName: string }) {
  if (!repair) return null;
  const base = { state: repair.state, updatedAt: repair.history.at(-1)?.at ?? repair.requestedAt, recovered: repair.recovered ?? null };
  if (viewer.roleName === 'EMPLOYEE') return base;
  const approval = repair.approvalId ? state.approvals.find(item => item.id === repair.approvalId) : undefined;
  return {
    ...base, commandId: repair.commandId, commandVersion: repair.commandVersion, manifestDigest: repair.manifestDigest,
    manifestFiles: repair.manifestFiles, manifestBytes: repair.manifestBytes, requestedById: repair.requestedById,
    approval: approval ? { id: approval.id, status: approval.status, requiredRole: approval.requiredRole, expiresAt: approval.expiresAt ?? null,
      approverId: approval.approverId, decidedAt: approval.decidedAt } : null,
    viewerMayApprove: Boolean(approval?.status === 'PENDING' && viewer.id !== repair.requestedById &&
      (approval.requiredRole === 'IT_ADMIN' ? ['IT_ADMIN', 'CTO'] : ['CTO']).includes(viewer.roleName)),
    selfApprovalProhibited: viewer.id === repair.requestedById,
    execution: repair.execution ?? null, before: repair.before ?? null, after: repair.after ?? null, history: repair.history,
  };
}

/** Summary of the newest manifest dry run on a device: counts and digest only, no file names. */
export function latestManifestView(state: DatabaseState, deviceId: string) {
  const job = (state.terminalExecutionJobs ?? []).filter(item => item.deviceId === deviceId && item.commandId === 'diag.system.cleanup_manifest' && item.commandVersion === '1.1.0')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  if (!job) return null;
  const report = parseCleanupReport(job.stdoutPreview);
  return { jobId: job.id, status: job.status, finishedAt: job.finishedAt, outcome: report?.outcome ?? null,
    manifestDigest: typeof report?.manifestDigest === 'string' ? report.manifestDigest : null,
    files: Number(report?.files ?? 0), bytes: Number(report?.bytes ?? 0), excluded: report?.excluded ?? null, limits: report?.limits ?? null,
    projection: report?.projection ?? null };
}
