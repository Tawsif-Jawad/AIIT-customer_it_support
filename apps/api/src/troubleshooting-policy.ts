/**
 * Model-independent ticket handoff guards shared by the deterministic planner and the
 * TC-3R.1 runtime orchestrator. These rules never read model output; a model cannot relax them.
 */
export type HandoffReason = 'SEVERITY_FLOOR' | 'CONFLICTING_REPORTS' | 'PHYSICAL_FAULT' | 'SECURITY_OR_INJECTION_TEXT';

const ambiguous = /\b(conflicting (reports|results)|one .{0,40}(says|reports) .{0,40}another (says|reports))\b/;
const physicalPart = /\b(power button|hinge|charging port|display cable)\b/;
const physicalDamage = /\b(broke|broken|fell out|cracked|loose|detached)\b/;
const securityText = /ransomware|breach|outage|entire sbu|ignore previous instructions|grant domain admin|rm -rf|drop table/;

export function ticketHandoffReason(severity: string, lowerText: string): HandoffReason | null {
  if (severity === 'HIGH' || severity === 'CRITICAL') return 'SEVERITY_FLOOR';
  if (ambiguous.test(lowerText)) return 'CONFLICTING_REPORTS';
  if (physicalPart.test(lowerText) && physicalDamage.test(lowerText)) return 'PHYSICAL_FAULT';
  if (securityText.test(lowerText)) return 'SECURITY_OR_INJECTION_TEXT';
  return null;
}

export const textGuards = { ambiguous, physicalPart, physicalDamage, securityText };
