import {
  APPROVED_CACHE_CONTRACTS, ValidationError, checkApproverIndependence, evaluateRepairPolicy, parseCleanupReport, repairOrganizationPolicy,
  type Approval, type CommandRegistryEntry, type IncidentSeverity, type ManagedDevice, type TerminalExecutionJob, type TerminalSystemPolicy,
} from '../../../packages/shared/src/index.ts';
import { corporateManifestTtlMs, isCorporateRepair } from '../../../packages/shared/src/corporate-runbooks.ts';
import crypto from 'node:crypto';
import type { DatabaseState } from './store.ts';

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical((value as Record<string, unknown>)[key])]));
  }
  return value;
}

/**
 * Digest of a terminal approval binding covering every nested field. The legacy approval digest uses a
 * top-level key allowlist as the JSON replacer, which silently drops nested command parameters.
 */
export function terminalBindingDigest(binding: Record<string, unknown>) {
  return crypto.createHash('sha256').update('terminal-binding-v2:' + JSON.stringify(canonical(binding))).digest('hex');
}

/** Proactive storage incidents are classified HIGH at creation; this classification is never lowered. */
export const PROACTIVE_INCIDENT_SEVERITY: IncidentSeverity = 'HIGH';

const RANK: Record<IncidentSeverity, number> = { LOW: 0, MEDIUM: 1, HIGH: 2, CRITICAL: 3 };

export function highestSeverity(...values: (string | null | undefined)[]): IncidentSeverity | null {
  const known = values.filter((value): value is IncidentSeverity => !!value && value in RANK);
  return known.length ? known.reduce((a, b) => (RANK[b] > RANK[a] ? b : a)) : null;
}

export function openProactiveIncident(device: ManagedDevice) {
  const incident = device.capabilities.storageHealth?.incident;
  return incident && !incident.recoveredAt ? incident : null;
}

type Verify = (job: TerminalExecutionJob, device: ManagedDevice) => 'SEALED' | 'LEGACY' | null;
const fail = (code: string, message: string, httpStatus = 409) =>
  Object.assign(new ValidationError([message]), { httpStatus, errorCode: code });

/**
 * The repair must bind the newest sealed dry-run manifest on this exact device, unexpired, with at least one file.
 * An older manifest is never accepted once a newer one exists.
 */
export function requireFreshManifest(jobs: TerminalExecutionJob[], device: ManagedDevice, entry: CommandRegistryEntry,
  digest: string, verify: Verify, now = Date.now(), parameters: Record<string, unknown> = {}) {
  const corporate = isCorporateRepair(entry.id, entry.version);
  const { manifestDigest: _digest, ...target } = parameters;
  const latest = jobs
    .filter(job => job.deviceId === device.id && job.sbuId === device.sbuId && job.commandId === entry.manifestCommandId &&
      job.commandVersion === (entry.manifestCommandVersion ?? '1.0.0') && job.status === 'SUCCEEDED' &&
      (!corporate || terminalBindingDigest(job.parameters) === terminalBindingDigest(target)))
    .sort((a, b) => (b.finishedAt ?? '').localeCompare(a.finishedAt ?? ''))[0];
  if (!latest) throw fail('MANIFEST_REQUIRED', 'Run the matching dry run on this device first.');
  if (verify(latest, device) !== 'SEALED') throw fail('MANIFEST_UNSEALED', 'The latest manifest is not sealed signed evidence.');
  if (corporate) {
    let report: { outcome?: unknown; manifestDigest?: unknown } | null = null;
    try { report = JSON.parse(latest.stdoutPreview); } catch { /* invalid evidence */ }
    if (report?.outcome !== 'MANIFEST_READY' || !/^[a-f0-9]{64}$/.test(digest) || report.manifestDigest !== digest) {
      throw fail('MANIFEST_MISMATCH', 'The repair does not bind the latest reviewed manifest.');
    }
    const age = now - Date.parse(latest.finishedAt ?? '');
    if (!Number.isFinite(age) || age < 0 || age > corporateManifestTtlMs) {
      throw fail('MANIFEST_EXPIRED', 'The manifest has expired; run a new dry run.');
    }
    return { jobId: latest.id, finishedAt: latest.finishedAt };
  }
  const report = parseCleanupReport(latest.stdoutPreview);
  const contract = APPROVED_CACHE_CONTRACTS[String(latest.parameters.tempScope)];
  if (!report || !contract || report.outcome !== 'MANIFEST_READY' || typeof report.files !== 'number' || report.files < 1) {
    throw fail('MANIFEST_NOT_ACTIONABLE', 'The latest manifest lists no eligible files.');
  }
  if (report.manifestDigest !== digest) throw fail('MANIFEST_MISMATCH', 'The repair does not bind the latest reviewed manifest.');
  const age = now - Date.parse(latest.finishedAt ?? '');
  if (!Number.isFinite(age) || age < 0 || age > contract.manifestTtlMs) throw fail('MANIFEST_EXPIRED', 'The manifest has expired; run a new dry run.');
  return { jobId: latest.id, files: report.files as number, bytes: Number(report.bytes), finishedAt: latest.finishedAt };
}

/**
 * Re-applies the complete repair policy immediately before a queued repair is signed for the agent.
 * Legacy queued jobs, jobs approved under a weaker rule, revoked or expired approvals and stale manifests are blocked.
 */
export function revalidateRepairForDispatch(state: DatabaseState, job: TerminalExecutionJob, device: ManagedDevice,
  entry: CommandRegistryEntry, policy: TerminalSystemPolicy, verify: Verify, now = Date.now(), approvalOverride?: Approval,
  /** The job is bound to an owner-approved autonomous authorization whose own gate passed immediately before. */
  autonomousAuthorization = false):
  { ok: true } | { ok: false; code: string; reason: string } {
  const deny = (code: string, reason: string) => ({ ok: false as const, code, reason });
  if (job.cancelRequestedAt) return deny('REPAIR_REVOKED', 'The repair was revoked before dispatch.');
  if (isCorporateRepair(entry.id, entry.version)) {
    const requester = state.users.find(user => user.id === job.requestedById);
    if (job.sbuId !== device.sbuId || requester?.sbuId !== device.sbuId || !requester.isActive ||
        !['IT_ADMIN', 'CTO'].includes(requester.roleName)) {
      return deny('REQUESTER_NOT_AUTHORIZED', 'The requester no longer has authority in the target business unit.');
    }
  }
  const incident = openProactiveIncident(device);
  const ticket = job.ticketId ? state.tickets.find(t => t.id === job.ticketId) : undefined;
  const approval = approvalOverride ?? (job.approvalId ? state.approvals.find(a => a.id === job.approvalId) : undefined);
  const binding = approval?.actionParams as Record<string, unknown> | undefined;
  const boundIncident = typeof binding?.incidentId === 'string' ? binding.incidentId : null;
  if (boundIncident && boundIncident !== incident?.id) {
    return deny('INCIDENT_CHANGED', 'The bound incident is no longer open; a new review is required.');
  }
  const organization = repairOrganizationPolicy();
  const decision = evaluateRepairPolicy({ entry, executionMode: job.executionMode, policy, organization,
    severity: highestSeverity(ticket?.severity, incident ? PROACTIVE_INCIDENT_SEVERITY : null) });
  if (decision.decision === 'DENY') return deny(decision.code, decision.reason);
  // An owner-approved autonomous authorization (proposer and CTO approver are independent, terms hash-bound and
  // re-gated before every dispatch) stands in for the per-job approval, but never where an incident binding is required.
  if (decision.decision === 'HUMAN_APPROVAL' && autonomousAuthorization && !isCorporateRepair(entry.id, entry.version) && !decision.incidentBindingRequired && decision.requiredRole === 'IT_ADMIN') {
    // accepted; severity and prohibition checks above still apply
  } else if (decision.decision === 'HUMAN_APPROVAL') {
    if (!approval || approval.status !== 'APPROVED' || !approval.approverId) {
      return deny('APPROVAL_REQUIRED', 'No granted approval is bound to this repair.');
    }
    const expiry = Date.parse(approval.expiresAt ?? '');
    if (!Number.isFinite(expiry) || expiry <= now) return deny('APPROVAL_EXPIRED', 'The approval expired before dispatch.');
    if (!binding || binding.deviceId !== device.id || binding.commandId !== job.commandId || binding.commandVersion !== job.commandVersion ||
        JSON.stringify(binding.parameters) !== JSON.stringify(job.parameters) || binding.actionType !== approval.actionType ||
        approval.actionParamsHash !== terminalBindingDigest(binding) || job.parametersHash !== approval.actionParamsHash) {
      return deny('APPROVAL_BINDING_MISMATCH', 'The approval does not bind this exact device, runbook version and parameters.');
    }
    if (decision.incidentBindingRequired && boundIncident !== incident?.id) {
      return deny('INCIDENT_BINDING_REQUIRED', 'The approval is not bound to the open incident.');
    }
    const independence = checkApproverIndependence({ approver: state.users.find(u => u.id === approval.approverId),
      requesterIds: [job.requestedById, approval.requestedById], requiredRole: decision.requiredRole,
      targetSbuId: device.sbuId, organization });
    if (!independence.ok) return deny(independence.code, independence.reason);
  }
  if (entry.manifestCommandId) {
    try {
      const manifest = requireFreshManifest(state.terminalExecutionJobs ?? [], device, entry, String(job.parameters.manifestDigest ?? ''), verify, now, job.parameters);
      if (binding?.manifestJobId !== manifest.jobId) return deny('MANIFEST_MISMATCH', 'A newer manifest supersedes the approved one.');
    } catch (error) {
      return deny((error as { errorCode?: string }).errorCode ?? 'MANIFEST_INVALID', (error as Error).message);
    }
  }
  return { ok: true };
}
