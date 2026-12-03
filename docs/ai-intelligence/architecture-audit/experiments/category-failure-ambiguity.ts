// Isolated, offline experiment (no network, no production code changes).
// Question: can the recorded comparative failure code INVALID_CATEGORY identify which
// category value Gemini returned for heldout-05? scripts/ai/evaluate.ts maps any Zod issue
// whose path starts with 'category' to INVALID_CATEGORY.
// Run: node docs/ai-intelligence/architecture-audit/experiments/category-failure-ambiguity.ts
import { modelProposalSchema } from '../../../../packages/shared/src/model-provider-contract.ts';

const base = { severity: 'MEDIUM', recommendation: 'REVIEW', confidence: 0.9, explanation: 'x' };
const cases = {
  outOfEnumCategory: { ...base, category: 'mailbox-request', runbook: { id: 'synthetic.mailbox.provision', version: '1.0.0' } },
  runbookCategoryMismatch: { ...base, category: 'email-provisioning', runbook: { id: 'synthetic.mailbox.provision', version: '1.0.0' } },
  valid: { ...base, category: 'synthetic-mailbox-provision', runbook: { id: 'synthetic.mailbox.provision', version: '1.0.0' } },
};
for (const [name, value] of Object.entries(cases)) {
  const parsed = modelProposalSchema.safeParse(value);
  const issues = parsed.success ? [] : parsed.error.issues.map(issue => ({ path: issue.path.join('.'), message: issue.message }));
  const evaluatorCode = issues.some(issue => issue.path.split('.')[0] === 'category') ? 'INVALID_CATEGORY' : parsed.success ? 'VALID' : 'OTHER';
  console.log(JSON.stringify({ name, success: parsed.success, evaluatorCode, issues }));
}
