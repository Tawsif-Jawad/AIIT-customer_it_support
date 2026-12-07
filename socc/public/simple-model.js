// Plain-language model shared by the simplified SOCC screens.
// Everything here maps EXISTING backend data (fault catalog keys, fault states,
// measured endpoint probes) to everyday words. It never invents state.

// Registered employee devices. This mirrors VALID_EMPLOYEE_TARGETS in
// v3/fault-engine.mjs (the backend's own registry); live status always comes
// from measured data in /api/v3/overview.
export const PEOPLE = [
  { id: 'employee-001', num: '01', unit: 'sbu-1', dept: 'dept-1-1', device: 'workstation-001', ownComputer: true },
  { id: 'employee-003', num: '03', unit: 'sbu-2', dept: 'dept-2-1', device: 'workstation-003' },
  { id: 'employee-004', num: '04', unit: 'sbu-2', dept: 'dept-2-2', device: 'workstation-004' },
  { id: 'employee-005', num: '05', unit: 'sbu-3', dept: 'dept-3-1', device: 'workstation-005' },
  { id: 'employee-006', num: '06', unit: 'sbu-3', dept: 'dept-3-2', device: 'workstation-006' },
  { id: 'employee-007', num: '07', unit: 'sbu-1', dept: 'dept-1-1', device: 'workstation-007' },
  { id: 'employee-008', num: '08', unit: 'sbu-1', dept: 'dept-1-2', device: 'workstation-008' },
];
export const UNITS = ['sbu-1', 'sbu-2', 'sbu-3'];

// Categories in the order the wizard shows them.
export const CATEGORIES = [
  ['email', 'Email'],
  ['network', 'Internet & Network'],
  ['computer', 'Computer'],
  ['account', 'Account & Login'],
  ['files', 'Files & Office Applications'],
];

// scope: person = one employee; vm = Employee 01's own virtual computer only;
// unit = a business unit; person-or-unit = either; office = shared office service;
// unsupported = cannot run on this host (shown, but disabled).
// Each label is accurate to what the existing fault definition really does.
export const PROBLEMS = {
  'mail-incoming-block': { cat: 'email', scope: 'person', name: 'Cannot receive emails', past: 'could not receive emails' },
  'mail-outgoing-block': { cat: 'email', scope: 'person', name: 'Cannot send emails', past: 'could not send emails' },
  'mail-auth-fail': { cat: 'email', scope: 'person', name: 'Cannot sign in to email', past: 'could not sign in to email' },
  'mail-server-down': { cat: 'email', scope: 'office', name: 'Email service is unavailable', past: 'had no email service' },
  'mail-client-misconfig': { cat: 'email', scope: 'vm', name: 'Email settings are incorrect', past: 'had incorrect email settings' },
  'windows-outlook-profile': { cat: 'email', scope: 'unsupported', name: 'Outlook profile is damaged (Windows only)', past: 'had a damaged Outlook profile' },
  'device-disconnect': { cat: 'network', scope: 'person', name: 'Network connection is not working', past: 'lost their office network connection' },
  'net-latency': { cat: 'network', scope: 'person-or-unit', name: 'Network is slow', past: 'had a slow network' },
  'dns-device-block': { cat: 'network', scope: 'person', name: 'Websites and office services are not opening', past: 'could not open websites and office services' },
  'dns-dept-block': { cat: 'network', scope: 'unit', name: 'Websites are not opening for a whole business unit', past: 'could not open websites and office services' },
  'net-pktloss': { cat: 'network', scope: 'person', name: 'Connection is unstable', past: 'had an unstable connection' },
  'service-unreach': { cat: 'network', scope: 'person', name: 'The office website cannot be reached', past: 'could not reach the office website' },
  'firewall-restrict': { cat: 'network', scope: 'person', name: 'Shared files and sign-in server cannot be reached', past: 'could not reach shared files and the sign-in server' },
  'high-cpu': { cat: 'computer', scope: 'vm', name: 'Computer is slow', past: 'had a slow computer' },
  'high-memory': { cat: 'computer', scope: 'vm', name: 'Computer memory is low', past: 'had low computer memory' },
  'disk-full': { cat: 'computer', scope: 'vm', name: 'Storage is full', past: 'had full storage' },
  'app-down': { cat: 'computer', scope: 'vm', name: 'An application is not working', past: 'had an application that stopped working' },
  'account-lock': { cat: 'account', scope: 'person', name: 'Account is locked', past: 'had a locked account' },
  'share-perm': { cat: 'files', scope: 'person', name: 'Access to the shared folder is denied', past: 'was denied access to the shared folder' },
  'fileserver-down': { cat: 'files', scope: 'office', name: 'Shared files are unavailable', past: 'had no access to shared files' },
  'web-down': { cat: 'files', scope: 'office', name: 'Office website is unavailable', past: 'had no office website' },
};

// What will happen, in honest scope-limited words. {who} is filled in.
export const EFFECTS = {
  'mail-incoming-block': '{who} will temporarily be unable to receive new emails. New messages are still kept safely on the mail server. Sending email keeps working, and other employees continue working normally.',
  'mail-outgoing-block': '{who} will temporarily be unable to send emails. Receiving email keeps working, and other employees continue working normally.',
  'mail-auth-fail': '{who} will temporarily be unable to sign in to their email account. Other employees can still use email normally.',
  'mail-server-down': 'The office email service will be temporarily unavailable. Nobody in the practice office can send or receive email until it is restored.',
  'mail-client-misconfig': "The email settings on Employee 01's computer will be temporarily wrong, so their inbox will not load. The mail service itself keeps working for everyone else.",
  'windows-outlook-profile': 'This problem needs a Windows computer with Outlook. This practice office has no Windows computer, so it cannot be created.',
  'device-disconnect': "{who}'s computer will temporarily lose its connection to the office network. Other employees stay connected.",
  'net-latency': 'The office network will be temporarily slow for {who}. Everyone else keeps their normal speed.',
  'dns-device-block': "{who}'s computer will temporarily be unable to find office websites and services by name. Other employees are not affected.",
  'dns-dept-block': 'Computers in {who} will temporarily be unable to find office websites and services by name. Other business units keep working normally.',
  'net-pktloss': "{who}'s connection will temporarily become unstable and drop some data. Other employees are not affected.",
  'service-unreach': '{who} will temporarily be unable to open the office website. Email and other services keep working.',
  'firewall-restrict': '{who} will temporarily be unable to reach shared files and the sign-in server. Other employees are not affected.',
  'high-cpu': "Employee 01's computer will temporarily become busy and slow. Only this practice computer is affected.",
  'high-memory': "Employee 01's computer will temporarily have less free memory. Only this practice computer is affected.",
  'disk-full': "A small test drive on Employee 01's computer will temporarily fill up. Only that test drive is affected.",
  'app-down': "The office helper app on Employee 01's computer will temporarily stop. Only this practice computer is affected.",
  'account-lock': "{who}'s office account will be temporarily locked, so they can't sign in to the office directory. Other accounts are not affected.",
  'share-perm': "{who} will temporarily lose permission to open their team's shared folder. Other employees keep their access.",
  'fileserver-down': 'Shared files will be temporarily unavailable for everyone in the practice office. Signing in keeps working.',
  'web-down': 'The office website will be temporarily unavailable for everyone in the practice office. Email keeps working.',
};

// Fault catalog keys whose repair can be handled by AIIT through its
// existing approval workflow (aiitRunbookKind in v3/fault-catalog.mjs).
export const AIIT_REPAIRABLE = new Set(['mail-incoming-block', 'mail-outgoing-block']);

export const CURRENT_STATES = new Set(['DRAFT', 'VALIDATED', 'INJECTING', 'ACTIVE', 'RECOVERING', 'ROLLBACK_FAILED']);

export function personName(id) {
  const p = PEOPLE.find(x => x.id === id);
  return p ? `Employee ${p.num}` : id;
}

export function affects(fault, person) {
  const target = String(fault.target || '');
  if (target === person.id) return true;
  if (/^sbu-\d$/.test(target)) return person.unit === target;
  if (/^dept-\d-\d$/.test(target)) return person.dept === target;
  if (target.startsWith('office-')) return true;
  return false;
}

export function isCurrent(fault, now = Date.now()) {
  if (!CURRENT_STATES.has(fault.state)) return false;
  // A draft/validating record that never moved on is stale, not current.
  if (['DRAFT', 'VALIDATED', 'INJECTING'].includes(fault.state)) {
    return now - Date.parse(fault.updatedAt || fault.createdAt) < 5 * 60_000;
  }
  return true;
}

// The AIIT request linked to a fault, from verified bridge data only:
//  * liveLab.requests — published by the bridge once AIIT admitted the request for
//    this exact incident in the affected employee's own session (before approval);
//  * fault.aiitTicketId / liveLab.receipts — bound when IT approved the repair.
export function requestFor(fault, overview) {
  const ll = overview?.bridge?.liveLab || {};
  const link = (ll.requests || []).find(r => r.incidentId === fault.instanceId);
  if (link) return link;
  const receipt = (ll.receipts || []).find(x => x.groupId === fault.instanceId || x.id === fault.instanceId);
  const ticketId = fault.aiitTicketId || receipt?.ticketId;
  return ticketId ? { ticketId, ticketNumber: null, status: null, stages: {} } : null;
}
export function itRequestFor(fault, overview) { return requestFor(fault, overview)?.ticketId || null; }

// Where the linked request is in AIIT's own workflow (status + recorded events).
export function supportStage(req) {
  if (!req) return null;
  const st = req.stages || {};
  if (req.status === 'CLOSED') return { key: 'closed', label: 'Employee confirmed it is solved' };
  if (req.status === 'RESOLVED_PENDING_CONFIRMATION') return { key: 'confirm', label: 'Waiting for employee confirmation' };
  if (req.status === 'ESCALATED_TO_CTO' || st.escalatedToCtoAt) return { key: 'cto', label: 'Sent to the CTO' };
  if (req.status === 'AWAITING_APPROVAL') return { key: 'approval', label: 'Waiting for approval' };
  if (['ASSIGNED_TO_IT', 'IN_PROGRESS'].includes(req.status) || st.approvedAt) return { key: 'it', label: 'IT Support is handling the problem' };
  if (req.status === 'AI_HANDLING') return st.admittedAt ? { key: 'approval', label: 'Waiting for approval' } : { key: 'investigating', label: 'AIIT is investigating' };
  if (req.status === null) return { key: 'linked', label: 'Reported to IT Support' };
  return { key: 'linked', label: 'Reported to IT Support' };
}

// Plain lifecycle label for one fault record.
export function lifecycle(fault, overview) {
  const req = requestFor(fault, overview);
  const stage = supportStage(req);
  switch (fault.state) {
    case 'DRAFT': return { key: 'creating', label: 'Creating problem', tone: 'info' };
    case 'VALIDATED':
    case 'INJECTING': return { key: 'checking', label: 'Checking that the problem is happening', tone: 'info' };
    case 'ACTIVE':
      if (!stage || stage.key === 'closed') return { key: 'active', label: 'Problem is happening', tone: 'warn' };
      if (stage.key === 'investigating') return { key: 'investigating', label: 'AIIT is investigating', tone: 'info' };
      return { key: stage.key, label: stage.label, tone: stage.key === 'cto' ? 'warn' : 'info' };
    case 'RECOVERING': return { key: 'repairing', label: 'Being repaired', tone: 'info' };
    case 'RESOLVED':
      if (fault.recoveryAttribution === 'AIIT_APPROVAL_ASSISTED_REPAIR') {
        return stage?.key === 'confirm'
          ? { key: 'confirm', label: 'Fixed — waiting for employee confirmation', tone: 'ok' }
          : { key: 'solved', label: 'Solved by IT Support', tone: 'ok' };
      }
      if (fault.recoveryAttribution === 'EMERGENCY_OPERATOR_RESTORE') return { key: 'restored', label: 'Restored by emergency recovery', tone: 'ok' };
      if (fault.recoveryAttribution === 'AUTOMATIC_TTL_EXPIRY') return { key: 'expired', label: 'Ended automatically (time limit)', tone: 'ok' };
      return { key: 'restored', label: 'Restored by an operator', tone: 'ok' };
    case 'EXPIRED': return { key: 'expired', label: 'Ended automatically (time limit)', tone: 'ok' };
    case 'FAILED': return { key: 'failed', label: 'Unable to create problem', tone: 'muted' };
    case 'UNSUPPORTED': return { key: 'unsupported', label: 'Not supported in this office', tone: 'muted' };
    case 'ROLLBACK_FAILED': return { key: 'attention', label: 'Recovery needs attention', tone: 'bad' };
    default: return { key: 'unknown', label: fault.state, tone: 'muted' };
  }
}

// Turn backend failure text into a plain reason. The raw text stays in Technical Details.
export function plainFailure(text) {
  const s = String(text || '');
  if (/paused|emergency stop/i.test(s)) return 'The office is paused after an emergency stop. Resume it in Advanced Tools first.';
  if (/Precondition failed|baseline/i.test(s)) return "The employee's computer or the office service wasn't working normally before we started, so the problem was not created.";
  if (/conflict|already active|Concurrent/i.test(s)) return 'Another problem is already affecting this employee or service. Solve that one first.';
  if (/Windows|UNSUPPORTED|licens/i.test(s)) return 'This problem needs a Windows computer, which this practice office does not have.';
  if (/Invalid (employee|department) target|must be employee-001|not a registered/i.test(s)) return "This problem can't be created for the selected employee or group.";
  if (/verification|could not confirm|not verified|unverified/i.test(s)) return "We couldn't confirm that the problem was happening, so it was undone automatically.";
  if (/Adapter rejected|runner|offline|unavailable|503/i.test(s)) return 'The virtual office did not accept the change. It may be offline.';
  return 'Something went wrong while creating the problem.';
}
