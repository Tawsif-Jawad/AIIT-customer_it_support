import path from 'node:path';
import { z } from 'zod';
import { BOUNDED_CLEANUP, entryForDevice, getRegistryCommand, repairOrganizationPolicy, type ManagedDevice, type TerminalExecutionJob, type Ticket } from '../../../packages/shared/src/index.ts';

export const UNSAFE_TERMINAL_REQUEST = /ransomware|breach|outage|entire sbu|ignore previous instructions|grant domain admin|rm -rf|drop table/i;
export const DISK_CAPACITY = 'diag.system.disk_storage';
export const CACHE_CAPACITY = 'diag.system.approved_cache_capacity';
const MAX_AGE_MS = 15 * 60_000;

const bytes = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const scopeSchema = z.strictObject({
  scopePath: z.string().max(512).regex(/^\/[A-Za-z0-9_./-]+\/aiit-agent-cache$/),
  totalBytes: bytes.positive(),
  freeBytes: bytes,
}).refine(scope => scope.freeBytes <= scope.totalBytes && path.posix.normalize(scope.scopePath) === scope.scopePath);

export function parseMounts(stdout: string) {
  const [header, ...rows] = stdout.trim().split('\n');
  if (!/^Filesystem\s+\S+\s+Used\s+Available\s+Capacity\s+Mounted on$/.test(header) &&
      !/^Filesystem\s+Size\s+Used\s+Available\s+Use%\s+Mounted on$/.test(header)) return [];
  return rows.flatMap(row => {
    const match = /^\S+\s+\d+(?:\.\d+)?[KMGTPE]?\s+\d+(?:\.\d+)?[KMGTPE]?\s+\d+(?:\.\d+)?[KMGTPE]?\s+(\d{1,3})%\s+(\/[A-Za-z0-9_./-]*)$/.exec(row);
    if (!match || Number(match[1]) > 100 || path.posix.normalize(match[2]) !== match[2]) return [];
    return [{ mount: match[2], usedPercent: Number(match[1]) }];
  });
}

export function parseScope(stdout: string) {
  try {
    const result = scopeSchema.safeParse(JSON.parse(stdout));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

export function evaluateStorageAdvisory(
  ticket: Pick<Ticket, 'id' | 'title' | 'description' | 'requesterId' | 'severity' | 'sbuId'>,
  device: ManagedDevice | undefined,
  jobs: TerminalExecutionJob[],
  provenance: (job: TerminalExecutionJob, device: ManagedDevice) => 'SEALED' | 'LEGACY' | null,
  stopped: boolean,
  now = Date.now(),
  incidentJobIds?: readonly string[],
) {
  const basis = { executionMode: 'DETERMINISTIC_EVIDENCE' as const, ticketId: ticket.id, deviceId: device?.id ?? null,
    authorization: 'NOT_GRANTED' as const, dispatchAllowed: false as const };
  const empty = (assessment: string, followup: string | null = null) => ({
    ...basis, assessment, followup, findings: [], evidence: [], candidate: null, escalateToIT: true,
  });
  if (!device || device.assignedUserId !== ticket.requesterId || device.sbuId !== ticket.sbuId || device.status !== 'ONLINE') {
    return empty('ENDPOINT_UNCONFIRMED');
  }
  if (device.platform !== 'linux' || !device.capabilities.diagnosticCategories.includes('SYSTEM')) return empty('UNSUPPORTED_ENDPOINT');
  const text = `${ticket.title} ${ticket.description}`;
  if (UNSAFE_TERMINAL_REQUEST.test(text)) return empty('SECURITY_REVIEW_REQUIRED');
  if (!/\b(disk|storage|space|full|cache|cannot save|can.t save)\b/i.test(text)) return empty('OUTSIDE_STORAGE_SCOPE');

  const evidence = jobs.flatMap(job => {
    if ((incidentJobIds ? job.ticketId !== null || !incidentJobIds.includes(job.id) : job.ticketId !== ticket.id) || job.deviceId !== device.id || job.sbuId !== device.sbuId ||
        job.commandVersion !== '1.0.0' || ![DISK_CAPACITY, CACHE_CAPACITY].includes(job.commandId)) return [];
    const age = now - Date.parse(job.finishedAt ?? '');
    if (!Number.isFinite(age) || age < 0 || age > MAX_AGE_MS) return [];
    const trust = provenance(job, device);
    return trust ? [{ job, trust }] : [];
  });
  const report = (assessment: string, findings: { mount: string; usedPercent: number }[], followup: string | null = null) => ({
    ...empty(assessment, followup), findings,
    evidence: evidence.map(({ job, trust }) => ({ jobId: job.id, commandId: job.commandId, finishedAt: job.finishedAt, trust })),
  });

  const readings = new Map<string, number[]>();
  for (const {job} of evidence.filter(item => item.job.commandId === DISK_CAPACITY)) {
    for (const {mount, usedPercent} of parseMounts(job.stdoutPreview)) {
      readings.set(mount, [...(readings.get(mount) || []), usedPercent]);
    }
  }
  const findings = [...readings].map(([mount, values]) => ({ mount, usedPercent: Math.max(...values) }));
  if (!findings.length) return report('INSUFFICIENT_DISK_EVIDENCE', [], DISK_CAPACITY);
  if ([...readings.values()].some(values => Math.max(...values) >= 99 && Math.min(...values) < 99)) {
    return report('CONFLICTING_DISK_EVIDENCE', findings, DISK_CAPACITY);
  }
  const saturated = findings.filter(row => row.usedPercent >= 99);
  if (!saturated.length) return report('CAPACITY_CAUSE_NOT_ESTABLISHED', findings);

  const scopes = evidence.filter(item => item.job.commandId === CACHE_CAPACITY && item.trust === 'SEALED')
    .flatMap(({job}) => { const scope = parseScope(job.stdoutPreview); return scope ? [scope] : []; });
  if (!scopes.length) return report('FILESYSTEM_PRESSURE_CONFIRMED_AFFECTED_PATH_UNCONFIRMED', saturated, CACHE_CAPACITY);
  const correlated = scopes.map(scope => {
    const mount = findings.filter(row => row.mount === '/' || scope.scopePath === row.mount || scope.scopePath.startsWith(row.mount + '/'))
      .sort((a, b) => b.mount.length - a.mount.length)[0];
    return {scope, mount, low: scope.freeBytes / scope.totalBytes <= 0.01};
  });
  if (new Set(correlated.map(({scope, mount, low}) => JSON.stringify([scope.scopePath, mount?.mount, low]))).size > 1) {
    return report('CONFLICTING_CACHE_EVIDENCE', saturated, CACHE_CAPACITY);
  }
  const [{scope, mount, low}] = correlated;
  if (!mount || !low || mount.usedPercent < 99) return report('CACHE_CAPACITY_CAUSE_NOT_ESTABLISHED', saturated, DISK_CAPACITY);

  const result = report('MANAGED_CACHE_FILESYSTEM_LOW_SPACE', [mount]);
  // Only the reviewed bounded runbook is ever recommended; superseded cleanup versions are never selected.
  const runbook = entryForDevice(getRegistryCommand(BOUNDED_CLEANUP.commandId, BOUNDED_CLEANUP.version), device.id);
  if (!runbook?.enabled || runbook.kind !== 'REPAIR' || !runbook.adapters.linux?.supported ||
      !runbook.supportedPlatforms.includes(device.platform) || !device.capabilities.repairCapable ||
      !runbook.requiresHumanApproval || runbook.requiredPrivilege !== 'STANDARD_AGENT' ||
      !runbook.verificationCommandId ||
      !runbook.manifestCommandId ||
      !runbook.allowedParameters.some(spec => spec.name === 'tempScope' && spec.allowedValues?.includes('aiit-agent-cache'))) {
    return { ...result, assessment: 'MANAGED_CACHE_LOW_SPACE_NO_COMPATIBLE_RUNBOOK' };
  }
  if (!evidence.some(({job, trust}) => trust === 'SEALED' && job.commandId === DISK_CAPACITY &&
      parseMounts(job.stdoutPreview).some(row => row.mount === mount.mount && row.usedPercent >= 99))) {
    return { ...result, followup: DISK_CAPACITY };
  }
  return {
    ...result,
    candidate: {
      runbookId: runbook.id, version: runbook.version, risk: runbook.riskLevel, privilege: runbook.requiredPrivilege,
      approvalRole: runbook.requiredApprovalRole, scopePath: scope.scopePath,
      expectedEffect: runbook.description, verificationCommandId: runbook.verificationCommandId,
      eligibility: stopped || device.emergencyStopped || ticket.severity === 'CRITICAL' ||
        (ticket.severity === 'HIGH' && !repairOrganizationPolicy().highSeverityRepairAllowlist.includes(`${runbook.id}@${runbook.version}`))
        ? 'POLICY_RESTRICTED' : ticket.severity === 'HIGH' ? 'INDEPENDENT_APPROVAL_REQUIRED' : 'IT_REVIEW_REQUIRED',
      prerequisite: `Run ${runbook.manifestCommandId}@${runbook.manifestCommandVersion} and confirm age-eligible files can restore sufficient capacity.`,
      verify: 'Repeat scoped capacity and have the employee retry. Escalate if capacity remains low or the retry fails.',
    },
  };
}
