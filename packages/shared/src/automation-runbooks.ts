import { mailboxRunbook } from './synthetic-mailbox.ts';
import { unlockRunbook } from './synthetic-unlock.ts';
import { networkRunbook } from './synthetic-network.ts';
import { printerRunbook } from './synthetic-printer.ts';

export const outlookRunbook = {
  ...networkRunbook,
  id: 'synthetic.outlook.configuration.guidance',
  category: 'outlook-configuration',
  tool: 'diag_outlook_autodiscover_guide',
} as const;

export const automationRunbooks = [
  { ...networkRunbook, kind: 'network', role: 'EMPLOYEE', inputSchema: 'scoped-segment-and-network-symptom', outputSchema: 'fixture-observation-v1', disposition: 'recovery-or-it' },
  { ...outlookRunbook, kind: 'outlook', role: 'EMPLOYEE', inputSchema: 'scoped-ticket-and-outlook-topic', outputSchema: 'approved-guidance-v1', disposition: 'employee-feedback-or-it' },
  { ...printerRunbook, kind: 'printer', role: 'EMPLOYEE', inputSchema: 'scoped-segment-printer-and-symptom', outputSchema: 'printer-queue-observation-v1', disposition: 'recovery-or-it' },
  { ...unlockRunbook, kind: 'unlock', role: 'EMPLOYEE', inputSchema: 'approval-bound-self-unlock-v1', outputSchema: 'verified-synthetic-unlock-receipt-v1', disposition: 'it-review' },
  { ...mailboxRunbook, kind: 'mailbox', role: 'EMPLOYEE', inputSchema: 'approval-bound-fictional-mailbox-v1', outputSchema: 'verified-synthetic-mailbox-receipt-v1', disposition: 'it-review' },
] as const;

export type RegisteredRunbook = (typeof automationRunbooks)[number];

export function selectRunbook(category: string, tool: string | null) {
  return automationRunbooks.find(entry => entry.category === category && entry.tool === tool);
}

export function resolveRunbook(id: string, version: string) {
  return automationRunbooks.find(entry => entry.id === id && entry.version === version);
}
