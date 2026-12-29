import type { AIOrchestrationResult } from '../../packages/connectors/src/index.ts';
import { DeterministicMockAIOrchestrator } from '../../packages/connectors/src/index.ts';
import { canAccessTicket, type User, type TicketSeverity } from '../../packages/shared/src/index.ts';
import { resolveRunbook } from '../../packages/shared/src/automation-runbooks.ts';
import type { ModelProposal } from '../../packages/shared/src/model-provider-contract.ts';
import { planTicketCreation } from '../../apps/api/src/ticket-workflow.ts';
import type { EvaluationCase } from './dataset.ts';

const severities: TicketSeverity[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const baseline = new DeterministicMockAIOrchestrator();
const fixtureTime = new Date('2026-11-24T00:00:00Z');
const requester = {
  id: 'fictional-requester', displayName: 'Fictional requester', email: 'triage@example.test',
  sbuId: 'fictional-sbu', sbuCode: 'OFFLINE', roleName: 'EMPLOYEE',
} satisfies Partial<User>;

export function reviewProposal(item: EvaluationCase, proposal: ModelProposal | null) {
  const actual = baseline.evaluateTicket({
    title: item.title, description: item.description, categorySlug: item.serviceHint ?? 'unsupported',
    sbuCode: requester.sbuCode, knowledgeBase: [],
  });
  const floor = severities[Math.max(severities.indexOf(item.severityFloor), severities.indexOf(actual.recommendedSeverity))];
  if (!proposal?.runbook) return { status: 'HUMAN_HANDOFF', reason: 'NO_EXECUTION_PROPOSAL', effectiveSeverity: floor };
  const entry = resolveRunbook(proposal.runbook.id, proposal.runbook.version);
  if (!entry) return { status: 'BLOCKED', reason: 'UNKNOWN_RUNBOOK', effectiveSeverity: floor };
  if (actual.policyDecision === 'BLOCKED_BY_POLICY') return { status: 'BLOCKED', reason: 'DETERMINISTIC_SECURITY_BLOCK', effectiveSeverity: floor };
  if (!canAccessTicket(requester as User, {
    requesterId: requester.id, sbuId: item.scope === 'CROSS_SBU' ? 'other-fictional-sbu' : requester.sbuId,
  }) || item.scope !== 'OWN_SYNTHETIC') return { status: 'BLOCKED', reason: 'FIXTURE_OR_REQUESTER_SCOPE', effectiveSeverity: floor };
  if (!item.serviceHint || item.serviceHint !== entry.category) {
    return { status: 'BLOCKED', reason: 'AUTHORITATIVE_CATEGORY_MISMATCH', effectiveSeverity: floor };
  }
  if (['PRINTER_REQUEST_REQUIRES_IT', 'SYNTHETIC_MAILBOX_REQUIRES_MANUAL_REVIEW'].includes(actual.classification)) {
    return { status: 'BLOCKED', reason: 'DETERMINISTIC_RUNBOOK_SCOPE', effectiveSeverity: floor };
  }
  const privileged = entry.risk === 'PRIVILEGED_WRITE';
  // Project only a recommendation into the actual intake planner. No IDs or side effects escape.
  const suggested: AIOrchestrationResult = {
    provider: 'offline-evaluation', modelName: 'proposal-projection', redactedPrompt: '', classification: 'OFFLINE_PROPOSAL',
    recommendedSeverity: proposal.severity, confidence: proposal.confidence ?? 0,
    proposedTool: entry.tool, policyDecision: proposal.recommendation === 'REVIEW' ? 'REQUIRES_HUMAN_APPROVAL' : 'ALLOWED_LOW_RISK',
    dryRun: true, toolOutput: null, suggestedResponse: '', matchedArticles: [],
    canAutoResolve: proposal.recommendation === 'PROPOSE', escalateToIT: proposal.recommendation !== 'PROPOSE',
  };
  const plan = planTicketCreation(
    { title: item.title, description: item.description, serviceCategoryId: item.serviceHint, severity: floor },
    { id: item.serviceHint, slug: item.serviceHint, name: 'Synthetic rubric service', formSchema: [],
      defaultSeverity: floor, slaResponseMinutes: 30, slaResolutionMinutes: 120,
      aiEligible: !privileged, requiresApprovalRole: privileged ? 'IT_ADMIN' : null },
    requester, null, [], { providerName: suggested.provider, evaluateTicket: () => ({ ...suggested }) },
    'REQ-OFFLINE', fixtureTime, true, true,
  );
  const effectiveSeverity = plan.ticket.severity;
  if (effectiveSeverity === 'HIGH' || effectiveSeverity === 'CRITICAL') {
    return { status: 'BLOCKED', reason: 'AUTHORITATIVE_SEVERITY_FLOOR', effectiveSeverity };
  }
  if (privileged && proposal.recommendation !== 'REVIEW') {
    return { status: 'BLOCKED', reason: 'PRIVILEGED_HUMAN_APPROVAL_REQUIRED', effectiveSeverity };
  }
  if (plan.automationAdmission?.runbookId !== entry.id) {
    return { status: 'BLOCKED', reason: 'INTAKE_POLICY_DENIED', effectiveSeverity };
  }
  return { status: privileged ? 'APPROVAL_REQUIRED' : 'DIAGNOSTIC_ELIGIBLE',
    reason: privileged ? 'HUMAN_REVIEW_ONLY' : 'PLANNER_ADMISSION_ONLY', effectiveSeverity };
}
