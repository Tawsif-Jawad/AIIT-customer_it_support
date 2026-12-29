import { enterpriseProbe, enterpriseRepair, validateEnterpriseProof, type EnterpriseRepair } from './socc-enterprise.ts';
import { createHmac } from 'node:crypto';
import { secureEqual } from './enterprise-auth.ts';

export const soccIncident = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export const soccRunbooks = {
  'live-account': { endpoint: 'live-lab/recovery', target: 'employee-directory', action: 'unlock-live-account', evidence: 'native-enterprise', event: 'SOCC_LIVE_ACCOUNT' },
  'live-share': { endpoint: 'live-lab/recovery', target: 'employee-share', action: 'restore-live-share', evidence: 'native-enterprise', event: 'SOCC_LIVE_SHARE' },
  'live-smtp': { endpoint: 'live-lab/recovery', target: 'office-mail', action: 'restore-live-smtp', evidence: 'native-enterprise', event: 'SOCC_LIVE_SMTP' },
  'live-imap': { endpoint: 'live-lab/recovery', target: 'office-mail', action: 'restore-live-imap', evidence: 'native-enterprise', event: 'SOCC_LIVE_IMAP' },
  'live-emp-smtp': { endpoint: 'live-lab/recovery', target: 'employee-mail', action: 'restore-emp-smtp', evidence: 'native-enterprise', event: 'SOCC_LIVE_EMP_SMTP' },
  'live-emp-imap': { endpoint: 'live-lab/recovery', target: 'employee-mail', action: 'restore-emp-imap', evidence: 'native-enterprise', event: 'SOCC_LIVE_EMP_IMAP' },
  dns: { endpoint: 'dns-recovery', target: 'dns-server', action: 'restart-dns', evidence: 'loopback-protocol', event: 'SOCC_DNS' },
  'live-dns': { endpoint: 'live-lab/recovery', target: 'office-dns', action: 'restart-live-dns', evidence: 'linux-endpoint-dns-http', event: 'SOCC_LIVE_DNS' },
  'live-packet': { endpoint: 'live-lab/recovery', target: 'employee-003-network', action: 'restore-packet-path', evidence: 'linux-endpoint-path', event: 'SOCC_LIVE_PACKET' },
  'live-link': { endpoint: 'live-lab/recovery', target: 'employee-003-network', action: 'restore-endpoint-link', evidence: 'linux-endpoint-path', event: 'SOCC_LIVE_LINK' },
  'live-gateway': { endpoint: 'live-lab/recovery', target: 'office-gateway', action: 'refer-gateway-to-it', evidence: 'linux-endpoint-path', event: 'SOCC_LIVE_GATEWAY' },
  'live-http': { endpoint: 'live-lab/recovery', target: 'office-http', action: 'restart-live-http', evidence: 'linux-endpoint-dns-http', event: 'SOCC_LIVE_HTTP' },
  latency: { endpoint: 'live-lab/recovery', target: 'employee-003-network', action: 'restore-latency', evidence: 'linux-netem-http', event: 'SOCC_LATENCY' },
} as const;
export type SoccRepairKind = keyof typeof soccRunbooks;
type LiveProbeKind = Exclude<SoccRepairKind, 'dns' | 'latency' | EnterpriseRepair>;

export function isSoccRepairKind(value: unknown): value is SoccRepairKind {
  return typeof value === 'string' && Object.hasOwn(soccRunbooks, value);
}

export const incomingMailRepair = {
  employee: 'employee-003',
  device: 'workstation-003',
  kind: 'live-emp-imap',
  action: 'restore-emp-imap',
  version: '1.0.0',
} as const;

export function supportsIncomingMailRepair(
  evidence: {imap?: boolean; smtp?: boolean; smtpAuth?: boolean} | undefined,
  measuredAt: string,
  now = Date.now(),
) {
  const age = now - Date.parse(measuredAt);
  return age >= -2000 && age <= 15_000 && evidence?.imap === false &&
    evidence.smtp === true && evidence.smtpAuth === true;
}

export function configuredSoccRecovery() {
  const port = Number(process.env.AIIT_SOCC_RECOVERY_PORT);
  const token = process.env.AIIT_SOCC_RECOVERY_TOKEN;
  if (process.env.NODE_ENV !== 'test' || !Number.isInteger(port) || port < 1024 || port > 65535 ||
      !token || !/^[a-f0-9]{64}$/.test(token)) return undefined;

  const grantKey = process.env.AIIT_SOCC_REPAIR_GRANT_TOKEN;
  return {
    grant(incidentId: string, ticketId: string, target: string, kind: SoccRepairKind, expiresAt: number) {
      if (kind === 'dns' || !grantKey || !/^[a-f0-9]{64}$/.test(grantKey)) return undefined;
      if (expiresAt <= Date.now() || expiresAt-Date.now()>45_000) return undefined;
      const payload = Buffer.from(JSON.stringify({ incidentId, ticketId, target, action: soccRunbooks[kind].action, runbookVersion: '1.0.0', expiresAt })).toString('base64url');
      return payload+'.'+createHmac('sha256', grantKey).update(payload).digest('hex');
    },
    authorized(value: unknown) {
      return typeof value === 'string' && secureEqual(value, token);
    },
    async match(service: string, employee: string, exact?: SoccRepairKind) {
      const response=await fetch(`http://127.0.0.1:${port}/api/integration/live-lab/match/${service}/${employee}${exact?'?kind='+exact:''}`,{
        headers:{authorization:'Bearer '+token}, redirect:'error',signal:AbortSignal.timeout(8000),
      });
      if (!response.ok) return null;
      const {incident}=await response.json();
      return incident && typeof incident.kind==='string' && isSoccRepairKind(incident.kind) && (exact?incident.kind===exact:enterpriseRepair(incident.kind)) &&
        typeof incident.incidentId==='string' && soccIncident.test(incident.incidentId) ?
        {kind:incident.kind as SoccRepairKind,incidentId:incident.incidentId as string} : null;
    },
    async enterprise(service: 'directory'|'mail'|'files', employee: string) {
      const response=await fetch(`http://127.0.0.1:${port}/api/integration/live-lab/enterprise/${service}/${employee}`,{
        headers:{authorization:'Bearer '+token}, redirect:'error',signal:AbortSignal.timeout(14000),
      });
      if (!response.ok) return null;
      const measured=enterpriseProbe.safeParse(await response.json());
      if (!measured.success || measured.data.employeeId!==employee || measured.data.service!==service) return null;
      const age=Date.now()-Date.parse(measured.data.measuredAt);
      return age>=-2000 && age<=15000 ? measured.data : null;
    },
    async inspect(incidentId: string, kind: SoccRepairKind = 'dns') {
      const runbook = soccRunbooks[kind];
      const response = await fetch(`http://127.0.0.1:${port}/api/integration/${runbook.endpoint}`, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify({ operation: 'inspect', incidentId }),
        redirect: 'error',
        signal: AbortSignal.timeout(kind === 'dns' ? 2500 : 14000),
      });
      if (response.status === 409 || response.status === 404) return null;
      if (!response.ok) throw new Error('SOCC_RECOVERY_READBACK_UNAVAILABLE');
      const proof = await response.json();
      const scoped = kind !== 'dns' && typeof proof?.groupId === 'string' && soccIncident.test(proof.groupId);
      const enterprise = enterpriseRepair(kind);
      const target = scoped && runbook.target.startsWith('employee-') ?
        proof.employeeId + runbook.target.replace(/^employee(?:-003)?/,'') : runbook.target;
      if (enterprise && !scoped) return null;
      if (proof?.incidentId !== incidentId || proof.target !== target || proof.action !== runbook.action) return null;
      const employee = typeof proof.employeeId === 'string' && /^employee-(\d{1,6})$/.exec(proof.employeeId);
      const number = Number(employee ? employee[1] : undefined);
      const allowedScoped = enterprise ? admissibleEnterpriseEmployees : labEmployees;
      if (!Number.isInteger(number) || number < 1 ||
          (scoped ? !allowedScoped.includes(proof.employeeId) : kind !== 'dns' && proof.employeeId !== 'employee-003')) return null;
      const requesterEmail = `employee${((number - 1) % 117) + 1}@example.test`;
      if (proof.stage === 'ready') return { stage: 'ready' as const, requesterEmail, target,
        groupId: scoped ? proof.groupId as string : incidentId,
        expiresAt:typeof proof.expiresAt==='string' ? proof.expiresAt : null,
        lifecycle:typeof proof.lifecycle==='string' ? proof.lifecycle : null };
      const age = typeof proof.at === 'string' ? Date.now() - Date.parse(proof.at) : NaN;
      if (proof.stage !== 'executed' || typeof proof.attemptId !== 'string' || !soccIncident.test(proof.attemptId) ||
          typeof proof.ticketId !== 'string' || !(age >= 0 && (scoped || age <= 24 * 3600_000)) ||
          proof.evidence !== runbook.evidence || kind === 'dns' && proof.incidentCleared !== true ||
          typeof proof.serviceReachable !== 'boolean' || proof.verified !== proof.serviceReachable) return null;
      const measurements = kind === 'latency'
        ? { baselineMs: proof.baselineMs, observedMs: proof.observedMs, recoveredMs: proof.recoveredMs }
        : undefined;
      if (measurements && (Object.values(measurements).some(value =>
          value !== null && (typeof value !== 'number' || !Number.isFinite(value) || value < 0)) ||
          (proof.verified && (proof.incidentCleared !== true || proof.accepted !== true ||
            measurements.baselineMs === null || measurements.observedMs === null || measurements.recoveredMs === null ||
            measurements.baselineMs >= 75 || measurements.observedMs < measurements.baselineMs + 120 ||
            measurements.recoveredMs >= Math.max(measurements.baselineMs + 55, 95))))) return null;
      const probes = kind !== 'dns' && kind !== 'latency' && !scoped && !enterprise
        ? validateLiveServiceProbes(proof.probes, kind, proof.verified, proof.accepted, proof.incidentCleared)
        : undefined;
      if ((kind !== 'dns' && kind !== 'latency') && !scoped && !probes) return null;
      const scopedProbes = scoped && !enterprise ? validateScopedProbes(proof, kind) : undefined;
      if (scoped && !enterprise && !scopedProbes) return null;
      const enterpriseProbes = enterprise ? validateEnterpriseProof(proof.scopedProbes,kind,proof.employeeId,proof.verified) : undefined;
      if (enterprise && (!enterpriseProbes || (proof.verified ?
          proof.executionStatus!=='succeeded' || proof.executionOutcome!=='succeeded' || proof.accepted!==true || proof.incidentCleared!==true :
          proof.executionStatus!=='referred-to-it' || !['failed','timed-out','outcome-unknown'].includes(proof.executionOutcome)))) return null;
      return { stage: 'executed' as const, attemptId: proof.attemptId as string, ticketId: proof.ticketId as string,
        verified: proof.verified as boolean, attemptedAt: proof.at as string, requesterEmail, measurements, probes, enterpriseProbes,
        target, groupId: scoped ? proof.groupId as string : incidentId, scopedProbes,
        executionOutcome: scoped ? proof.executionOutcome as string : undefined,
        authorization: scoped ? kind === 'live-gateway' ? 'staff-review-required' : 'scoped-runbook-approved' : undefined,
        executionAccepted: scoped && typeof proof.accepted === 'boolean' ? proof.accepted : undefined };
    },
  };
}

const labEmployees = ['employee-003', 'employee-005', 'employee-004', 'employee-006', 'employee-007', 'employee-008'];
const admissibleEnterpriseEmployees = ['employee-001', ...labEmployees];
const probeFields = ['dns', 'http', 'application', 'linkUp', 'gatewayReachable'] as const;
type ScopedProbe = Record<typeof probeFields[number], boolean> & {
  employeeId: string; segment: string; address: string; httpMs: number | null;
};

function validateScopedProbes(proof: Record<string, unknown>, kind: Exclude<SoccRepairKind, 'dns'>) {
  const healthy = (row: ScopedProbe) => probeFields.every(field => row[field]) && row.httpMs !== null;
  const raw = proof.scopedProbes as Record<string, unknown> | undefined;
  const shared = ['live-dns', 'live-http', 'live-gateway'].includes(kind);
  const expectedEmployees = shared ? labEmployees : [proof.employeeId];
  const parse = (value: unknown): ScopedProbe[] | null => {
    if (!Array.isArray(value) || value.length !== expectedEmployees.length) return null;
    return value.map((item, index) => {
      if (!item || item.employeeId !== expectedEmployees[index] || !probeFields.every(field => typeof item[field] === 'boolean') ||
          typeof item.segment !== 'string' || !/^Business unit [1-3]$/.test(item.segment) ||
          typeof item.address !== 'string' || !/^10\.220\.1[1-6]\.2$/.test(item.address) ||
          !(item.httpMs === null || typeof item.httpMs === 'number' && Number.isFinite(item.httpMs) && item.httpMs >= 0)) return null;
      const { employeeId, address, segment, dns, http, application, linkUp, gatewayReachable, httpMs } = item;
      return { employeeId, address, segment, dns, http, application, linkUp, gatewayReachable, httpMs };
    }).reduce<ScopedProbe[] | null>((rows, row) => rows && row ? [...rows, row] : null, []);
  };
  const baseline = parse(raw?.baseline), before = parse(raw?.before), after = parse(raw?.after);
  if (!baseline?.every(healthy) || !before || raw?.after !== null && !after) return null;
  const observed = (row: ScopedProbe) => {
    switch (kind) {
      case 'latency': return healthy(row) && row.httpMs! >= baseline[0].httpMs! + 120;
      case 'live-dns': return row.linkUp && row.gatewayReachable && !row.dns && row.http && !row.application;
      case 'live-http': return row.linkUp && row.gatewayReachable && row.dns && !row.http && !row.application;
      case 'live-packet': return row.linkUp && !row.gatewayReachable && !row.dns && !row.http && !row.application;
      case 'live-link': return !row.linkUp && !row.gatewayReachable && !row.dns && !row.http && !row.application;
      case 'live-gateway': return row.linkUp && row.gatewayReachable && !row.dns && !row.http && !row.application;
    }
  };
  if (!before.every(observed)) return null;
  if (proof.verified) {
    if (kind === 'live-gateway' || proof.executionStatus !== 'succeeded' || proof.executionOutcome !== 'succeeded' ||
        proof.incidentCleared !== true || proof.accepted !== true || !after?.every(healthy)) return null;
  } else if (proof.executionStatus !== 'referred-to-it' ||
      !['failed', 'timed-out', 'outcome-unknown'].includes(String(proof.executionOutcome))) return null;
  return { baseline, before, after };
}

function validateLiveServiceProbes(raw: unknown, kind: LiveProbeKind, verified: boolean, accepted: unknown, cleared: unknown) {
  if (!raw || typeof raw !== 'object') return null;
  const data = raw as Record<string, Record<string, unknown> | undefined>;
  const path = ['live-packet', 'live-link', 'live-gateway'].includes(kind);
  const count = (value: unknown) => value === 0 || value === 1 || value === 2;
  const parse = (phase: string) => {
    const value = data[phase];
    if (!value) return null;
    const { dns, directHttp, application, link, gateway } = value;
    if (![dns, directHttp, application].every(count) || (path && ![link, gateway].every(count))) return null;
    return { dns, directHttp, application, ...(path ? { link, gateway } : {}) };
  };
  const baseline = parse('baseline'), before = parse('before'), after = parse('after');
  if (!baseline || !before || !after || !Object.values(baseline).every(value => value === 2)) return null;
  const expected = {
    'live-dns': [0, 2, 0],
    'live-http': [2, 0, 0],
    'live-packet': [1, 1, 1, 2, 1],
    'live-link': [1, 1, 1, 1, 1],
    'live-gateway': [0, 0, 0, 2, 2],
  }[kind];
  if (kind === 'live-gateway' && (verified || accepted !== false)) return null;
  if (verified && (accepted !== true || cleared !== true ||
      !Object.values(before).every((value, index) => value === expected[index]) ||
      !Object.values(after).every(value => value === 2))) return null;
  return { baseline, before, after };
}

export function soccRecoveryNotice(verified: boolean, bangla: boolean, enterprise = false) {
  if (enterprise && verified) return bangla
    ? {subject:'সমাধান যাচাই করা হয়েছে',body:'আবার চেষ্টা করুন এবং আপনার অনুরোধে ফলাফল নিশ্চিত করুন।'}
    : {subject:'Your fix has been verified',body:'Please try again and confirm the result in your support request.'};
  if (verified) return bangla
    ? { subject: 'আপনার ইন্টারনেটের সমস্যাটি ঠিক হয়েছে', body: 'অনুগ্রহ করে দেখুন, এখন ইন্টারনেট ঠিকমতো কাজ করছে কি না। তারপর আপনার অনুরোধে জানিয়ে দিন।' }
    : { subject: 'Your internet problem has been fixed', body: 'Please check whether your internet is working now and confirm in your support request.' };
  return bangla
    ? { subject: 'আইটি সাপোর্ট আপনার অনুরোধটি দেখবে', body: 'সমস্যাটি ঠিক হয়েছে কি না আমরা নিশ্চিত করতে পারিনি। আইটি সাপোর্ট আপনাকে সাহায্য করবে।' }
    : { subject: 'IT Support will help with your request', body: 'We could not verify that your problem was fixed automatically. IT Support will help you.' };
}
