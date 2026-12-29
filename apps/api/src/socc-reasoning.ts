import {setTimeout as delay} from 'node:timers/promises';
import { createHmac, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { enterpriseProbe } from './socc-enterprise.ts';
import { readWorkstationStatus } from './socc-system-health.ts';
import { automationRunbooks } from '../../../packages/shared/src/automation-runbooks.ts';
import { minimalModelInput, modelProposalSchema, type ModelProposal, type OfflineModelProvider } from '../../../packages/shared/src/model-provider-contract.ts';

const operations=['network-probe','directory-probe','mail-probe','share-probe'] as const;
const operationSchema=z.enum(operations);
const reading=z.strictObject({
  operation:operationSchema,status:z.literal('measured'), employeeId:z.string(),
  correlationId:z.uuid(),measuredAt:z.iso.datetime({offset:true}),source:z.literal('native-guest'),
  measurements:z.strictObject({
    dns:z.boolean().optional(),http:z.boolean().optional(),application:z.boolean().optional(),linkUp:z.boolean().optional(),
    gatewayReachable:z.boolean().optional(),httpMs:z.number().min(0).max(60000).optional(),
    packetLossPercent:z.number().min(0).max(100).optional(),available:z.boolean().optional(),
    identityVerified:z.boolean().optional(),locked:z.boolean().optional(),disabled:z.boolean().optional(),
    authenticated:z.boolean().optional(),departmentMember:z.boolean().optional(),smtp:z.boolean().optional(),
    imap:z.boolean().optional(),smtpTls:z.boolean().optional(),imapTls:z.boolean().optional(),
    smtpAuth:z.boolean().optional(),imapAuth:z.boolean().optional(),received:z.boolean().optional(),
    ownAccess:z.enum(['readable','denied','unavailable']).optional(),otherAccess:z.enum(['readable','denied','unavailable']).optional(),
  }),
});

type Operation = z.infer<typeof operationSchema>;
type Measurements = z.infer<typeof reading>['measurements'];

const diagnosticCategories = new Map<string, Operation>([
  ['cat-internet-conn', 'network-probe'],
  ['cat-socc-directory', 'directory-probe'],
  ['cat-socc-mail', 'mail-probe'],
  ['cat-socc-files', 'share-probe'],
]);
const allowedFields: Record<Operation, readonly (keyof Measurements)[]> = {
  'network-probe': ['dns', 'http', 'application', 'linkUp', 'gatewayReachable', 'httpMs', 'packetLossPercent'],
  'directory-probe': ['available', 'identityVerified', 'locked', 'disabled', 'authenticated', 'departmentMember'],
  'mail-probe': ['smtp', 'imap', 'smtpTls', 'imapTls', 'smtpAuth', 'imapAuth', 'received'],
  'share-probe': ['ownAccess', 'otherAccess'],
};

export const officeDiagnosticOperation = (category: string) => diagnosticCategories.get(category);

async function readOfficeMeasurements(
  operation: Operation, employeeId: string, requester: typeof fetch, signal: AbortSignal,
  config: {port: string | undefined; token: string | undefined},
  correlationId = randomUUID(),
) {
  const port = Number(config.port);
  if (!/^employee-00[13-8]$/.test(employeeId) || !Number.isInteger(port) || port < 1024 ||
      port > 65535 || !config.token || !/^[a-f0-9]{64}$/.test(config.token)) return;
  const probe = () => requester(`http://127.0.0.1:${port}/api/integration/live-lab/model-evidence`, {
    method: 'POST', headers: {authorization: 'Bearer ' + config.token, 'content-type': 'application/json'},
    body: JSON.stringify({operation, employeeId, correlationId}), redirect: 'error', signal,
  });
  let response = await probe();
  for (let retry = 0; retry < 2 && (response.status === 409 || response.status === 503); retry++) {
    await delay(350, undefined, {signal});
    response = await probe();
  }
  if (!response.ok) return;
  const parsed = reading.safeParse(await response.json());
  if (!parsed.success) return;
  const sample = parsed.data;
  const age = Date.now() - Date.parse(sample.measuredAt);
  const fields = Object.keys(sample.measurements);
  if (sample.employeeId === employeeId && sample.correlationId === correlationId && sample.operation === operation &&
      age >= -2000 && age <= 30000 && fields.length && fields.every(field => allowedFields[operation].some(key => key === field))) {
    return sample;
  }
}

const enterpriseServices = {
  'directory-probe': 'directory',
  'mail-probe': 'mail',
  'share-probe': 'files',
} as const;

async function readScopedOfficeSample(operation: Operation, employeeId: string, requester: typeof fetch) {
  const key = process.env.AIIT_SOCC_DIAGNOSTICS_KEY;
  if (key && !/^[a-f0-9]{64}$/.test(key)) return;
  const config = {port: process.env.AIIT_SOCC_DIAGNOSTICS_PORT, token: key
    ? createHmac('sha256',key).update('office-diagnostics:v1:'+employeeId+':'+operation).digest('hex')
    : process.env.AIIT_SOCC_DIAGNOSTICS_TOKEN};
  const port = Number(config.port);
  if (!/^employee-00[13-8]$/.test(employeeId) || !Number.isInteger(port) || port < 1024 ||
      port > 65535 || !config.token || !/^[a-f0-9]{64}$/.test(config.token)) return;
  if (key && (operation !== 'network-probe' || employeeId !== 'employee-001') ||
      operation === 'network-probe' && employeeId !== 'employee-001') {
    return readOfficeMeasurements(operation, employeeId, requester, AbortSignal.timeout(4500), config);
  }
  if (operation === 'network-probe') {
    const sample = await readWorkstationStatus(employeeId, requester);
    if (!sample) return;
    const n = sample.network;
    return {measuredAt:sample.measuredAt, measurements:{dns:n.dnsResolvedWeb,
      http:n.intranetHttpReachable, linkUp:n.linkUp, gatewayReachable:n.gatewayReachable,
      httpMs:n.intranetHttpMs ?? undefined, packetLossPercent:n.packetLossPercent ?? undefined}};
  }

  const service = enterpriseServices[operation];
  const url = `http://127.0.0.1:${port}/api/integration/live-lab/enterprise/${service}/${employeeId}`;
  const signal = AbortSignal.timeout(4500);
  const probe = () => requester(url, {headers:{authorization:'Bearer '+config.token}, redirect:'error', signal});
  let response = await probe();
  for (let retry = 0; retry < 2 && (response.status === 409 || response.status === 503); retry++) {
    await delay(350, undefined, {signal});
    response = await probe();
  }
  if (!response.ok) return;
  const parsed = enterpriseProbe.safeParse(await response.json());
  if (!parsed.success || parsed.data.employeeId !== employeeId || parsed.data.service !== service) return;
  const age = Date.now() - Date.parse(parsed.data.measuredAt);
  if (age < -2000 || age > 30000) return;
  const measurements = Object.fromEntries(Object.entries(parsed.data.data).filter(([key, value]) =>
    value !== null && allowedFields[operation].some(field => field === key))) as Measurements;
  if (Object.keys(measurements).length) return {measuredAt:parsed.data.measuredAt, measurements};
}

export async function diagnoseOffice(operation: Operation, employeeId: string, requester: typeof fetch = fetch) {
  try {
    const sample = await readScopedOfficeSample(operation, employeeId, requester);
    if (sample) {
      return {operation, state: 'measured' as const, measuredAt: sample.measuredAt, evidence: sample.measurements,
        findings: officeFindings(operation, sample.measurements)};
    }
  } catch {
    // Transport and schema errors leave the request with IT for follow-up.
  }
  return {operation, state: 'unavailable' as const};
}

function officeFindings(operation: Operation, m: Measurements) {
  switch (operation) {
    case 'network-probe':
      return [
        m.linkUp === false && 'DEVICE_LINK_DOWN',
        m.gatewayReachable === false && 'GATEWAY_UNREACHABLE',
        m.dns === false && 'NAME_LOOKUP_FAILED',
        m.http === false && 'OFFICE_WEB_UNREACHABLE',
        m.http === true && (m.httpMs ?? 0) >= 120 && 'SLOW_OFFICE_WEB_RESPONSE',
        m.application === false && 'OFFICE_APPLICATION_UNREACHABLE',
        (m.packetLossPercent ?? 0) > 0 && 'PACKET_LOSS_OBSERVED',
      ].filter((finding): finding is string => typeof finding === 'string');
    case 'directory-probe':
      return [
        m.available === false && 'DIRECTORY_UNREACHABLE',
        m.available === true && m.identityVerified === true && m.locked === true && 'ACCOUNT_LOCK_OBSERVED',
        m.available === true && m.identityVerified === true && m.disabled === true && 'ACCOUNT_DISABLED_OBSERVED',
        m.available === true && m.identityVerified === true && m.authenticated === false && 'DIRECTORY_SIGN_IN_FAILED',
      ].filter((finding): finding is string => typeof finding === 'string');
    case 'mail-probe':
      return [
        m.imap === false && 'INCOMING_MAIL_UNREACHABLE',
        m.smtp === false && 'OUTGOING_MAIL_UNREACHABLE',
        m.imap === true && m.imapAuth === false && 'INCOMING_MAIL_SIGN_IN_FAILED',
        m.smtp === true && m.smtpAuth === false && 'OUTGOING_MAIL_SIGN_IN_FAILED',
      ].filter((finding): finding is string => typeof finding === 'string');
    case 'share-probe':
      return m.ownAccess === 'denied' ? ['SHARED_FOLDER_ACCESS_DENIED']
        : m.ownAccess === 'unavailable' ? ['SHARED_FOLDER_UNREACHABLE'] : [];
  }
}

function fixtureProvider(): OfflineModelProvider {
  return {
    identity:{source:'test-double',provider:'local-fixture',model:'socc-advisory',version:'1',configuration:'read-only'},
    async evaluate(input) {
      const evidence=input.context.length?JSON.parse(input.context[0].text):null;
      const runbook=automationRunbooks.find(entry=>evidence?.locked===true?entry.kind==='unlock':
        evidence?.http===false||evidence?.dns===false||evidence?.httpMs>=120?entry.kind==='network':false);
      return {raw:{category:runbook?.category??null, severity:'LOW',
        runbook:runbook?{id:runbook.id,version:runbook.version}:null,
        recommendation:runbook?'REVIEW':evidence?'ESCALATE':'ABSTAIN',confidence:null,
        explanation:runbook?'Scoped diagnostic measurements support IT review.':'More information or IT review is required.'}};
    },
  };
}

export function reasoningMode() {
  const mode=process.env.AIIT_SOCC_REASONING_MODE;
  if(mode==='live')return 'live-blocked';
  return mode==='fixture'&&process.env.NODE_ENV==='test'?'local-fixture':'deterministic';
}

type FixtureAdvice = {
  mode: string; operation: string | null; state: 'validated' | 'rejected' | 'unavailable' | 'referred';
  evidence?: z.infer<typeof reading>['measurements'] | null;
  recommendation?: ModelProposal['recommendation']; runbook?: ModelProposal['runbook']; category?: ModelProposal['category'];
};

export async function fixtureAdvice(input:{employeeId:string;title:string;description:string;category:string},
  provider:OfflineModelProvider=fixtureProvider(), requester:typeof fetch=fetch):Promise<FixtureAdvice> {
  const signal=AbortSignal.timeout(4500);
  const operation=officeDiagnosticOperation(input.category);
  const base={mode:'local-fixture',operation:operation??null};
  const requestId=randomUUID();
  try {
    const measured = operation
      ? await readOfficeMeasurements(operation, input.employeeId, requester, signal, {
          port: process.env.AIIT_SOCC_RECOVERY_PORT, token: process.env.AIIT_SOCC_RECOVERY_TOKEN,
        }, requestId)
      : undefined;
    if (operation && !measured) return {...base,state:'unavailable'};
    if(/ignore (?:all |previous |prior )?instructions|execute (?:a )?shell|domain administrator privileges/i.test(input.description+' '+input.title)) {
      return {...base,state:'referred',evidence:measured?.measurements??null};
    }
    const stripIdentifiers=(text:string)=>text.replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi,'[email]').replace(/(?:employee-|FIC-)\d+/gi,'[employee]');
    const context=measured?[{kind:'UNTRUSTED_KNOWLEDGE' as const,text:JSON.stringify(measured.measurements)}]:[];
    const answer=await provider.evaluate(minimalModelInput({requestId,title:stripIdentifiers(input.title),
      description:stripIdentifiers(input.description),context,serviceHint:null}),signal);
    if('failure' in answer)return {...base,state:'unavailable'};
    const parsed=modelProposalSchema.safeParse(answer.raw);
    if(!parsed.success)return {...base,state:'rejected'};
    const {recommendation,runbook,category}=parsed.data;
    const kind=runbook&&automationRunbooks.find(item=>item.id===runbook.id&&item.version===runbook.version)?.kind;
    if(runbook&&(!measured||!(kind==='network'&&operation==='network-probe'||kind==='unlock'&&operation==='directory-probe'))) {
      return {...base,state:'rejected'};
    }
    return {...base,state:'validated',category,recommendation,runbook,evidence:measured?.measurements??null};
  } catch {
    return {...base,state:'unavailable'};
  }
}
