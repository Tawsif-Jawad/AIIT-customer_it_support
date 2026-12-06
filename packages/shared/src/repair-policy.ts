import fs from 'node:fs';
import { corporateRepairVersion, corporateRunbooks, isCorporateRepair } from './corporate-runbooks.ts';
import type { CommandRegistryEntry, ExecutionMode, TerminalSystemPolicy } from './terminal-contracts.ts';

/**
 * Optional operator policy file (`AIIT_REPAIR_POLICY_FILE`), re-read on every evaluation so an isolated lab can be
 * configured without restarting. It must be a regular file owned by the service account and not writable by group
 * or others; otherwise it is ignored (deny). Shape: { "highSeverityRepairAllowlist": [], "scopedActivations": [] }.
 */
function policyFile(env: Record<string, string | undefined>): { highSeverityRepairAllowlist: string[]; scopedActivations: string[] } {
  const empty = { highSeverityRepairAllowlist: [], scopedActivations: [] };
  const file = env.AIIT_REPAIR_POLICY_FILE;
  if (!file) return empty;
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() || (process.getuid && st.uid !== process.getuid()) || (st.mode & 0o022) !== 0 || st.size > 16_384) return empty;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    const list = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
    return { highSeverityRepairAllowlist: list(parsed.highSeverityRepairAllowlist), scopedActivations: list(parsed.scopedActivations) };
  } catch {
    return empty;
  }
}

/**
 * Repair authorization policy. Incident severity and repair-action risk are evaluated separately:
 * severity decides whether autonomy is possible at all, risk decides who must approve.
 * Default is denial; prohibited actions are never overridable by any approval.
 */
export type IncidentSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type RepairTier = 'READ_ONLY' | 'LOW_RISK_REPAIR' | 'MEDIUM_RISK_REPAIR' | 'ELEVATED_REPAIR' | 'PROHIBITED';

export interface RepairOrganizationPolicy {
  /** `commandId@version` repairs that may be human-authorized on a HIGH-severity incident. Empty means none. */
  highSeverityRepairAllowlist: readonly string[];
  /** Principal ids explicitly authorized to approve repairs outside their own business unit. Empty means none. */
  crossUnitApprovers: readonly string[];
}

export type RepairPolicyDecision =
  | { decision: 'DENY'; tier: RepairTier; code: string; reason: string }
  | { decision: 'AUTONOMOUS' | 'IT_CONTROLLED'; tier: RepairTier; code: string; reason: string }
  | { decision: 'HUMAN_APPROVAL'; tier: RepairTier; code: string; reason: string;
      requiredRole: 'IT_ADMIN' | 'CTO'; incidentBindingRequired: boolean };

const SEVERE = new Set<IncidentSeverity>(['HIGH', 'CRITICAL']);

/** Reads the organization's repair policy. Configured by the operator, never by request data. */
export function repairOrganizationPolicy(env: Record<string, string | undefined> = process.env): RepairOrganizationPolicy {
  const raw = env.AIIT_HIGH_SEVERITY_REPAIR_ALLOWLIST ?? '';
  const list = (value: string | undefined) => (value ?? '').split(',').map(item => item.trim()).filter(Boolean);
  return {
    highSeverityRepairAllowlist: [...list(raw), ...policyFile(env).highSeverityRepairAllowlist].filter(item => /^[a-z0-9_.]+@\d+\.\d+\.\d+$/.test(item)),
    crossUnitApprovers: list(env.AIIT_CROSS_UNIT_REPAIR_APPROVERS),
  };
}

export function evaluateRepairPolicy(input: {
  entry: CommandRegistryEntry | undefined;
  executionMode: ExecutionMode;
  severity: IncidentSeverity | null;
  policy: Pick<TerminalSystemPolicy, 'aiAutoLowRiskEnabled'>;
  organization: RepairOrganizationPolicy;
}): RepairPolicyDecision {
  const { entry, executionMode, severity, policy, organization } = input;
  if (!entry || !entry.enabled || entry.riskLevel === 'PROHIBITED') {
    return { decision: 'DENY', tier: 'PROHIBITED', code: 'ACTION_PROHIBITED', reason: 'The action is prohibited or not activated.' };
  }
  if (entry.kind !== 'REPAIR') {
    return { decision: 'IT_CONTROLLED', tier: 'READ_ONLY', code: 'READ_ONLY_DIAGNOSTIC', reason: 'Read-only diagnostic policy applies.' };
  }
  if (isCorporateRepair(entry.id, entry.version) && executionMode === 'MODE_A_AI_AUTOMATIC') {
    return { decision: 'DENY', tier: 'MEDIUM_RISK_REPAIR', code: 'AUTONOMOUS_REPAIR_NOT_ENABLED',
      reason: 'Corporate repairs require a separately approved human request.' };
  }
  const severe = severity !== null && SEVERE.has(severity);
  if (severe && executionMode === 'MODE_A_AI_AUTOMATIC') {
    return { decision: 'DENY', tier: 'ELEVATED_REPAIR', code: 'HIGH_SEVERITY_AUTONOMOUS_REPAIR_DENIED',
      reason: `Autonomous repair is never permitted on a ${severity} incident.` };
  }
  if (severity === 'CRITICAL') {
    return { decision: 'DENY', tier: 'ELEVATED_REPAIR', code: 'CRITICAL_INCIDENT_REPAIR_DENIED',
      reason: 'Repairs on CRITICAL incidents are handled outside the repair engine.' };
  }
  if (severe) {
    const key = `${entry.id}@${entry.version}`;
    if (!organization.highSeverityRepairAllowlist.includes(key) || !entry.requiresHumanApproval) {
      return { decision: 'DENY', tier: 'ELEVATED_REPAIR', code: 'HIGH_SEVERITY_REPAIR_NOT_PERMITTED',
        reason: `Organization policy does not permit ${key} on a HIGH-severity incident.` };
    }
    return { decision: 'HUMAN_APPROVAL', tier: 'ELEVATED_REPAIR', code: 'HIGH_SEVERITY_ELEVATED_APPROVAL',
      reason: `${key} is permitted on this HIGH-severity incident only with independent CTO approval.`,
      requiredRole: 'CTO', incidentBindingRequired: true };
  }
  if (entry.riskLevel === 'HIGH') {
    return { decision: 'HUMAN_APPROVAL', tier: 'ELEVATED_REPAIR', code: 'HIGH_RISK_ELEVATED_APPROVAL',
      reason: 'High-risk repair requires independent CTO approval.', requiredRole: 'CTO', incidentBindingRequired: false };
  }
  if (entry.riskLevel === 'MEDIUM' || entry.requiresHumanApproval || entry.networkDisruptionRisk) {
    return { decision: 'HUMAN_APPROVAL', tier: entry.riskLevel === 'LOW' ? 'LOW_RISK_REPAIR' : 'MEDIUM_RISK_REPAIR',
      code: 'INDEPENDENT_APPROVAL_REQUIRED', reason: 'Repair requires independent human approval.',
      requiredRole: entry.requiredApprovalRole === 'CTO' ? 'CTO' : 'IT_ADMIN', incidentBindingRequired: false };
  }
  if (executionMode === 'MODE_A_AI_AUTOMATIC') {
    return policy.aiAutoLowRiskEnabled && entry.allowAiAutoSelection
      ? { decision: 'AUTONOMOUS', tier: 'LOW_RISK_REPAIR', code: 'LOW_RISK_AUTONOMOUS', reason: 'Low-risk repair permitted by policy.' }
      : { decision: 'DENY', tier: 'LOW_RISK_REPAIR', code: 'AUTONOMOUS_REPAIR_NOT_ENABLED', reason: 'Autonomous low-risk repair is not enabled.' };
  }
  return { decision: 'IT_CONTROLLED', tier: 'LOW_RISK_REPAIR', code: 'LOW_RISK_IT_CONTROLLED', reason: 'Low-risk repair initiated by IT.' };
}

/** Approver independence and authority. Uses stable principal ids, never names. */
export function checkApproverIndependence(input: {
  approver: { id: string; roleName: string; sbuId: string; isActive?: boolean } | undefined;
  requesterIds: readonly (string | null | undefined)[];
  requiredRole: string;
  targetSbuId: string;
  organization: RepairOrganizationPolicy;
}): { ok: true } | { ok: false; code: string; reason: string } {
  const { approver, requesterIds, requiredRole, targetSbuId, organization } = input;
  if (!approver || approver.isActive === false || !['IT_ADMIN', 'CTO'].includes(approver.roleName)) {
    return { ok: false, code: 'APPROVER_NOT_AUTHORIZED', reason: 'Only an active IT administrator or CTO may approve repairs.' };
  }
  if (requesterIds.some(id => id && id === approver.id)) {
    return { ok: false, code: 'SELF_APPROVAL_PROHIBITED', reason: 'The requester of a repair cannot approve it.' };
  }
  if (requiredRole === 'CTO' && approver.roleName !== 'CTO') {
    return { ok: false, code: 'APPROVER_AUTHORITY_EXCEEDED', reason: 'This repair requires CTO approval.' };
  }
  if (approver.sbuId !== targetSbuId && !organization.crossUnitApprovers.includes(approver.id)) {
    return { ok: false, code: 'CROSS_UNIT_APPROVAL_DENIED', reason: 'Approvers may only approve repairs in their own business unit.' };
  }
  return { ok: true };
}

/**
 * Scoped runbook activation. Only reviewed versions listed here can ever be activated outside the registry
 * default, and only per device (server: `AIIT_SCOPED_RUNBOOK_ACTIVATION=id@version@deviceId,...`) or per sealed
 * endpoint image (agent: `AIIT_AGENT_SCOPED_ACTIVATION=id@version`). Activation is not approval: every policy,
 * approval and dispatch check still applies. Superseded versions (1.0.0 path cleanup, 1.1.0, 1.2.0) are never eligible.
 */
export const SCOPED_ACTIVATION_ELIGIBLE: ReadonlySet<string> = new Set([
  'repair.system.cleanup_approved_temp@1.3.0',
  ...Object.values(corporateRunbooks).map(({ id }) => `${id}@${corporateRepairVersion}`),
]);

export function isScopedActive(entry: { id: string; version: string } | undefined, deviceId: string | null | undefined,
  env: Record<string, string | undefined> = process.env) {
  if (!entry || !deviceId) return false;
  const key = `${entry.id}@${entry.version}`;
  if (!SCOPED_ACTIVATION_ELIGIBLE.has(key)) return false;
  return [...(env.AIIT_SCOPED_RUNBOOK_ACTIVATION ?? '').split(',').map(item => item.trim()), ...policyFile(env).scopedActivations]
    .includes(`${key}@${deviceId}`);
}

export function isAgentScopedActive(entry: { id: string; version: string } | undefined, env: Record<string, string | undefined> = process.env) {
  if (!entry) return false;
  const key = `${entry.id}@${entry.version}`;
  return SCOPED_ACTIVATION_ELIGIBLE.has(key) && (env.AIIT_AGENT_SCOPED_ACTIVATION ?? '').split(',').map(item => item.trim()).includes(key);
}

/** The registry entry as it applies to one device: enabled if globally enabled or scoped-active for that device. */
export function entryForDevice<T extends { id: string; version: string; enabled: boolean }>(entry: T | undefined, deviceId: string | null | undefined): T | undefined {
  if (!entry || entry.enabled || !isScopedActive(entry, deviceId)) return entry;
  return { ...entry, enabled: true };
}
