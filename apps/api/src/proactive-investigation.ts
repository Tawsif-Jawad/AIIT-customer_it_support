import { parseWindowsVolumes } from '../../../packages/shared/src/windows-storage.ts';
import crypto from 'node:crypto';
import {
  WINDOWS_STORAGE, getRegistryCommand, selectEscalationRecipient, type ManagedDevice, type StorageInvestigation, type TerminalExecutionJob,
} from '../../../packages/shared/src/index.ts';
import { endpointHealthPolicy } from './endpoint-health.ts';
import { isRepairVerificationJob } from './repair-lifecycle.ts';
import { CACHE_CAPACITY, DISK_CAPACITY, evaluateStorageAdvisory } from './storage-advisory.ts';
import { type TerminalExecutionService, verifyStorageEvidence } from './terminal-service.ts';
import type { DatabaseState } from './store.ts';

const JOB_PREFIX = 'health-storage:';
const ACTIVE = new Set(['QUEUED', 'DISPATCHED', 'RUNNING', 'VERIFYING']);
const TRANSIENT = new Set(['FAILED', 'TIMED_OUT', 'INTERRUPTED_NEEDS_REVIEW']);
const MAX_AGE = 5 * 60_000;
const retryDelay = () => {
  const seconds = Number(process.env.AIIT_PROACTIVE_DIAGNOSTIC_RETRY_SECONDS);
  return 1000 * (Number.isInteger(seconds) && seconds >= 10 && seconds <= 120 ? seconds : 10);
};
const TIMEOUT_MS = 45_000;

export function isProactiveJob(job: TerminalExecutionJob) {
  return job.requestedByRole === 'SYSTEM_SERVICE' && job.idempotencyKey.startsWith(JOB_PREFIX);
}

export function proactivePolicyAllows(sbuId: string) {
  return Boolean(endpointHealthPolicy() && process.env.AIIT_PROACTIVE_DIAGNOSTIC_SBUS?.split(',').some(id => id.trim() === sbuId));
}

function isAuthorizedDevice(state: DatabaseState, device: ManagedDevice) {
  const sample = device.capabilities.storageHealth;
  return Boolean(sample && sample.employeeId === device.assignedUserId && proactivePolicyAllows(device.sbuId) &&
    state.terminalPolicy?.aiAutoLowRiskEnabled && !state.terminalPolicy.emergencyStopActive && !device.emergencyStopped &&
    device.status !== 'REVOKED' && ['linux', 'windows'].includes(device.platform) && device.capabilities.diagnosticCategories.includes('SYSTEM') &&
    device.capabilities.storageDiagnosticVersion === '1.0.0' &&
    state.users.some(user => user.id === sample.employeeId && user.sbuId === device.sbuId && user.isActive && user.roleName === 'EMPLOYEE'));
}

export function allowInvestigationClaim(state: DatabaseState, device: ManagedDevice, job: TerminalExecutionJob) {
  if (!isProactiveJob(job)) return true;
  if (isRepairVerificationJob(device, job)) {
    const entry = getRegistryCommand(job.commandId, job.commandVersion);
    return Boolean(device.platform === 'linux' && device.status === 'ONLINE' && isAuthorizedDevice(state, device) && job.sbuId === device.sbuId &&
      job.commandVersion === '1.0.0' && entry?.kind === 'DIAGNOSTIC' && entry.enabled && entry.riskLevel === 'LOW' && !entry.requiresHumanApproval);
  }
  const incident = device.capabilities.storageHealth?.incident;
  const registryEntry = getRegistryCommand(job.commandId, job.commandVersion);
  return Boolean(device.status === 'ONLINE' && isAuthorizedDevice(state,device) && incident && !incident.recoveredAt &&
    incident.investigation?.state === 'DIAGNOSTICS_RUNNING' && incident.investigation.jobIds.includes(job.id) &&
    Date.now() - Date.parse(incident.openedAt) < MAX_AGE &&
    job.sbuId === device.sbuId && job.deviceId === device.id && job.ticketId === null &&
    job.executionMode === 'MODE_A_AI_AUTOMATIC' && job.approvalId === null &&
    (device.platform === 'windows' ? job.commandId === WINDOWS_STORAGE : [DISK_CAPACITY, CACHE_CAPACITY].includes(job.commandId)) && job.commandVersion === '1.0.0' &&
    registryEntry?.kind === 'DIAGNOSTIC' && registryEntry.enabled && registryEntry.riskLevel === 'LOW' &&
    registryEntry.allowAiAutoSelection && !registryEntry.requiresHumanApproval && !registryEntry.networkDisruptionRisk);
}

export function advanceStorageInvestigation(state: DatabaseState, terminal: TerminalExecutionService, device: ManagedDevice, now = Date.now()) {
  const sample = device.capabilities.storageHealth;
  const incident = sample?.incident;
  if (!incident || sample.employeeId !== device.assignedUserId) return;
  const requester = state.users.find(user => user.id === sample.employeeId && user.sbuId === device.sbuId && user.isActive && user.roleName === 'EMPLOYEE');
  const policy = terminal.getPolicy(state);
  const eligible = isAuthorizedDevice(state, device);
  if (!incident.investigation && (!requester || !proactivePolicyAllows(device.sbuId) || incident.recoveredAt)) return;
  const investigation = incident.investigation ??= { state:'PENDING', jobIds:[] };
  const jobs = (state.terminalExecutionJobs ?? []).filter(job =>
    investigation.jobIds.includes(job.id) && job.deviceId === device.id && isProactiveJob(job));
  const stamp = new Date(now).toISOString();
  function audit(action: string, details: object = {}) {
    state.auditLogs.unshift({
      id:crypto.randomUUID(),actorId:null,actorEmail:null,actorRole:'SYSTEM_SERVICE',sbuId:device.sbuId,
      action,resource:'ManagedDevice',resourceId:device.id,ipAddress:'internal',
      details:{incidentId:incident!.id,...details},createdAt:stamp,
    });
  }
  function stop(job: TerminalExecutionJob, reason: string) {
    if (!ACTIVE.has(job.status)) return;
    job.cancelRequestedAt = stamp;
    job.finishedAt = job.updatedAt = stamp;
    job.status = 'CANCELLED';
    job.policyReason = reason;
    audit('PROACTIVE_DIAGNOSTIC_CANCELLED',{jobId:job.id});
  }
  function route(status: 'IT_REQUIRED' | 'INCONCLUSIVE') {
    investigation.state = status;
    if (investigation.routedAt) return;
    const inUnit = state.users.filter(user => user.sbuId === device.sbuId && user.isActive);
    const recipient = inUnit.filter(user => user.roleName === 'IT_ADMIN').sort((a,b) => a.id.localeCompare(b.id))[0] ??
      selectEscalationRecipient(inUnit);
    investigation.routedAt = stamp;
    investigation.routing = recipient?.roleName === 'IT_ADMIN' ? 'IT_ADMIN' : recipient?.roleName === 'CTO' ? 'CTO' : 'UNIT_QUEUE';
    if (recipient) {
      investigation.recipientId = recipient.id;
      state.notifications.unshift({
        id:'health-it-'+incident!.id,ticketId:null,recipientId:recipient.id,recipientEmail:recipient.email,
        channel:'IN_APP_ONLY',subject:'Device health incident needs IT review',
        body:'AIIT detected a storage problem on a managed device. Review the findings and policy status under Device health.',
        status:'SENT',errorDetails:null,readAt:null,sentAt:stamp,createdAt:stamp,
      });
    }
    audit('PROACTIVE_STORAGE_ROUTED',{routing:investigation.routing,recipientId:recipient?.id ?? null});
  }

  if (incident.recoveredAt) {
    jobs.forEach(job => stop(job,'Storage recovered during investigation.'));
    investigation.state = 'RECOVERED';
    return;
  }
  if (investigation.state === 'IT_REQUIRED' || investigation.state === 'INCONCLUSIVE' || investigation.state === 'RECOVERED') return;
  if (!eligible || now - Date.parse(incident.openedAt) >= MAX_AGE) {
    jobs.forEach(job => stop(job,'Investigation authority or deadline ended.'));
    route('INCONCLUSIVE');
    return;
  }

  for (const job of jobs) {
    if (ACTIVE.has(job.status) && now - Date.parse(job.startedAt || job.createdAt) >= TIMEOUT_MS) {
      job.cancelRequestedAt = stamp;
      job.finishedAt = job.updatedAt = stamp;
      job.status = 'TIMED_OUT';
      audit('PROACTIVE_DIAGNOSTIC_TIMED_OUT',{jobId:job.id});
      // A running agent may still be winding down. Defer retry to a subsequent heartbeat.
      return;
    }
  }
  if (jobs.some(job => ACTIVE.has(job.status))) return;
  const endpoint = terminal.computeEffectiveDeviceStatus(device, policy, now);
  if (endpoint.status !== 'ONLINE') return;

  const advisory = device.platform === 'windows' ? null : evaluateStorageAdvisory({
    id:incident.id, requesterId:sample.employeeId, sbuId:device.sbuId, title:'Managed cache storage pressure',
    description:'Sustained storage pressure reported by an enrolled endpoint.', severity:'HIGH',
  }, endpoint, jobs, verifyStorageEvidence, false, now, investigation.jobIds);
  const next = advisory ? advisory.followup : WINDOWS_STORAGE;
  if (!advisory) {
    const threshold = endpointHealthPolicy()?.lowPercent;
    const sealed = jobs.find(job => job.commandId === WINDOWS_STORAGE && job.finishedAt &&
      now >= Date.parse(job.finishedAt) && now - Date.parse(job.finishedAt) <= MAX_AGE &&
      verifyStorageEvidence(job, device) === 'SEALED');
    if (sealed) {
      const volumes = parseWindowsVolumes(sealed.stdoutPreview);
      investigation.findings = volumes.filter(row => threshold !== undefined && row.freePercent <= threshold)
        .map(({ mount, usedPercent }) => ({ mount, usedPercent }));
      const confirmed = investigation.findings.length > 0;
      investigation.assessment = confirmed ? 'WINDOWS_VOLUME_LOW_SPACE' : 'CAPACITY_CAUSE_NOT_ESTABLISHED';
      route(confirmed ? 'IT_REQUIRED' : 'INCONCLUSIVE');
      return;
    }
  }
  investigation.assessment = advisory?.assessment ?? 'INSUFFICIENT_DISK_EVIDENCE';
  investigation.findings = advisory?.findings ?? [];
  if (advisory?.candidate) {
    const {runbookId, version, eligibility} = advisory.candidate;
    investigation.candidate = {runbookId, version, eligibility};
    route('IT_REQUIRED');
    return;
  }
  if (advisory?.assessment === 'MANAGED_CACHE_LOW_SPACE_NO_COMPATIBLE_RUNBOOK') {
    // Diagnosis confirmed but no reviewed runbook is active for this device: IT must act.
    route('IT_REQUIRED');
    return;
  }
  if (next !== DISK_CAPACITY && next !== CACHE_CAPACITY && next !== WINDOWS_STORAGE) {
    route('INCONCLUSIVE');
    return;
  }
  const entry = getRegistryCommand(next,'1.0.0');
  const prior = jobs.filter(job => job.commandId === next).sort((a,b) => a.createdAt.localeCompare(b.createdAt));
  const latest = prior.at(-1);
  if (!entry?.enabled || entry.kind !== 'DIAGNOSTIC' || entry.riskLevel !== 'LOW' || !entry.allowAiAutoSelection ||
      !entry.adapters[device.platform]?.supported || entry.adapters[device.platform]?.requiresElevation || entry.requiredPrivilege !== 'STANDARD_AGENT' ||
      entry.requiresHumanApproval || entry.networkDisruptionRisk ||
      prior.length >= 2 || (latest && !TRANSIENT.has(latest.status))) {
    route('INCONCLUSIVE');
    return;
  }
  if (latest && now - Date.parse(latest.finishedAt ?? stamp) < retryDelay()) return;
  if ((state.terminalExecutionJobs ?? []).filter(job => ACTIVE.has(job.status)).length >= policy.maxConcurrentJobsGlobal) return;

  try {
    const { job } = terminal.createExecutionJob(state, {
      id:requester!.id,roleName:'SYSTEM_SERVICE',sbuId:device.sbuId,displayName:'AIIT proactive diagnostics',
    }, {
      deviceId:device.id, commandId:next,commandVersion:'1.0.0',executionMode:'MODE_A_AI_AUTOMATIC',
      idempotencyKey:JOB_PREFIX+incident.id+':'+next+':'+prior.length,
      parameters:{},justification:'Approved read-only managed storage investigation.',
    });
    investigation.jobIds.push(job.id);
    investigation.state = 'DIAGNOSTICS_RUNNING';
    audit('PROACTIVE_DIAGNOSTIC_QUEUED',{jobId:job.id,commandId:next});
  } catch (error) {
    const code = (error as { errorCode?: string }).errorCode;
    if (!['DEVICE_CONCURRENCY_LIMIT','GLOBAL_CONCURRENCY_LIMIT','DEVICE_OFFLINE'].includes(code ?? '')) throw error;
  }
}

export function investigationView(investigation: StorageInvestigation | undefined, openedAt: string, online: boolean) {
  if (!investigation) return null;
  if (investigation.state === 'PENDING' || investigation.state === 'DIAGNOSTICS_RUNNING') {
    if (Date.now() - Date.parse(openedAt) >= MAX_AGE) return 'INCONCLUSIVE';
    if (!online) return 'AWAITING_ENDPOINT';
  }
  return investigation.state;
}

export function reconcileOfflineInvestigations(state: DatabaseState, terminal: TerminalExecutionService, now = Date.now()) {
  const policy = terminal.getPolicy(state);
  const due = (state.managedDevices ?? []).filter(device => {
    const incident = device.capabilities.storageHealth?.incident;
    return incident && ['PENDING','DIAGNOSTICS_RUNNING'].includes(incident.investigation?.state ?? '') &&
      (now - Date.parse(incident.openedAt) >= MAX_AGE ||
        (!proactivePolicyAllows(device.sbuId) || policy.emergencyStopActive || device.emergencyStopped || device.status === 'REVOKED'));
  }).slice(0, 32);
  for (const device of due) advanceStorageInvestigation(state, terminal, device, now);
  return due.length;
}
