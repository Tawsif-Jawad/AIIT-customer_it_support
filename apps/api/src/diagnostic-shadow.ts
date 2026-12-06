import type { ManagedDevice, TerminalExecutionJob, Ticket } from '../../../packages/shared/src/index.ts';
import { planCorporateDiagnostics } from './corporate-diagnostic-plan.ts';
import { summarizeCorporateEvidence } from './corporate-evidence.ts';
import { UNSAFE_TERMINAL_REQUEST } from './storage-advisory.ts';

const symptoms = {
  connectivity: /\bdns\b|\bwi[ -]?fi\b|internet|offline|disconnect|ওয়াইফাই|ইন্টারনেট|নেটওয়ার্ক/iu,
  identity: /sign[ -]?in|log[ -]?in|password|লগইন|পাসওয়ার্ড|ঢুকতে পারছি না/iu,
  performance: /slow|sluggish|freeze|freezing|lagging|ধীর|স্লো|হ্যাং/iu,
  printing: /printer|spooler|print queue|প্রিন্ট/iu,
  application: /crash|keeps closing|ক্র্যাশ|বন্ধ হয়ে যায়/iu,
};
const plannerHints = {connectivity:'internet',identity:'sign in',performance:'slow',printing:'printer',application:'crash'};
type Symptom = keyof typeof symptoms;
const active = new Set(['QUEUED','DISPATCHED','RUNNING','VERIFYING']);

/** Read-only projection rebuilt from the ticket and its persisted jobs. No queue or provider dependency. */
export function projectDiagnosticSession(ticket: Ticket, device: ManagedDevice, jobs: TerminalExecutionJob[],
  sealed: (job: TerminalExecutionJob, device: ManagedDevice) => 'SEALED' | 'LEGACY' | null, now = Date.now()) {
  const text = (ticket.title + ' ' + ticket.description).slice(0,4096).normalize('NFC');
  const reported = (Object.keys(symptoms) as Symptom[]).filter(name => symptoms[name].test(text));
  const base = { ticketId:ticket.id, reported, authorization:'NOT_GRANTED' as const };
  if (ticket.sbuId !== device.sbuId || ticket.requesterId !== device.assignedUserId || device.status !== 'ONLINE' ||
      device.emergencyStopped || ticket.severity === 'CRITICAL' || UNSAFE_TERMINAL_REQUEST.test(text)) {
    return {...base,next:'ESCALATE',reason:'POLICY_OR_ENDPOINT',evidence:[]};
  }
  const scoped = jobs.filter(job => job.ticketId === ticket.id && job.deviceId === device.id && job.sbuId === ticket.sbuId);
  const tools = planCorporateDiagnostics(reported.map(name => plannerHints[name]).join(' '),device.platform);
  const relevant = scoped.filter(job => tools.some(tool => tool.id === job.commandId && tool.version === job.commandVersion));
  const fresh = relevant.filter(job => {
    const age = now - Date.parse(job.finishedAt ?? '');
    return age >= 0 && age <= 15 * 60_000 && sealed(job,device) === 'SEALED';
  });
  const evidence = fresh.map(job => ({jobId:job.id,tool:job.commandId,finishedAt:job.finishedAt}));
  const finding = summarizeCorporateEvidence(fresh);
  const snapshot = {...base,evidence,finding};
  if (!reported.length) return {...snapshot,next:'CLARIFY',reason:'AFFECTED_OPERATION_UNKNOWN'};
  if (relevant.some(job => active.has(job.status))) return {...snapshot,next:'WAIT',reason:'DIAGNOSTIC_IN_PROGRESS'};
  if (relevant.length >= 8) return {...snapshot,next:'ESCALATE',reason:'STEP_LIMIT'};
  const next = tools.find(tool => !relevant.some(job => job.commandId === tool.id));
  if (next) return {...snapshot,next:'SUGGEST_DIAGNOSTIC',tool:next,reason:'MISSING_OBSERVATION'};
  return {...snapshot,next:'ESCALATE',reason:finding ? 'TECHNICIAN_CORRELATION_REQUIRED' : 'INSUFFICIENT_EVIDENCE'};
}
