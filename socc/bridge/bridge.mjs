import { evaluateLiveEvidence } from '../live-lab/evidence-model.mjs';
// SOCC -> AIIT lab ticket intake, blinded diagnostics, policy-gated repair, and independent verification.
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clip = (s, n = 300) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, n);

const AIIT_SBU_CODES = ['OFFICE-ALDER', 'OFFICE-BIRCH', 'OFFICE-CEDAR', 'OFFICE-ELM', 'OFFICE-MAPLE', 'OFFICE-WILLOW'];

/**
 * Map a SOCC observation to an active AIIT synthetic employee identity, SBU, and device.
 * Employees 1..117 in AIIT officeDataset are active (118..120 are disabled for negative tests).
 */
export function resolveEmployeeIdentity(f) {
  const rawEmp = f.complaint?.employeeId || (Array.isArray(f.affectedEmployees) && f.affectedEmployees[0]) || (typeof f.target === 'string' && f.target.startsWith('employee-') ? f.target : null);
  let num = 1;
  if (typeof rawEmp === 'string') {
    const m = /employee-0*(\d+)/i.exec(rawEmp);
    if (m) {
      const parsed = Number(m[1]);
      if (Number.isInteger(parsed) && parsed >= 1) {
        num = ((parsed - 1) % 117) + 1;
      }
    }
  }
  const sbuIndex = (num - 1) % 6;
  return {
    soccEmployeeId: rawEmp || 'employee-001',
    aiitEmployeeNumber: `FIC-${String(num).padStart(3, '0')}`,
    aiitEmail: `employee${num}@example.test`,
    sbuId: `office-sbu-${sbuIndex}`,
    sbuCode: AIIT_SBU_CODES[sbuIndex],
    targetDevice: clip(f.target || 'office', 80),
  };
}

/**
 * Classify a blinded SOCC observation using only visible category, symptom, signal, target, and impact.
 * Never accesses or depends on SOCC's private `key`, `title`, or `action` fields.
 */
export function classifyBlindedObservation(f) {
  const text = `${f.category || ''} ${f.complaint?.message || ''} ${f.symptom || ''} ${f.signal || ''} ${f.target || ''}`.toLowerCase();

  // 1. Network
  if (f.category === 'Network') {
    if (text.includes('dns') || text.includes('names fail to resolve')) {
      return {
        diagnosis: 'NETWORK_DNS_RESOLUTION_FAILURE',
        severity: 'LOW',
        serviceCategoryId: 'cat-internet-conn',
        customFormPayload: { connectionType: 'Wired Ethernet', floorLocation: `Synthetic lab (${clip(f.target, 40)})` },
        proposedAction: 'restart-dns',
        executionPolicy: 'AUTO_LOW_RISK',
        requiresCtoEscalation: false,
      };
    }
    if (text.includes('websites fail to load') || text.includes('connectivity probe failed')) {
      return {
        diagnosis: 'NETWORK_GATEWAY_CONNECTIVITY_OUTAGE',
        severity: 'LOW',
        serviceCategoryId: 'cat-internet-conn',
        customFormPayload: { connectionType: 'Wired Ethernet', floorLocation: `Synthetic lab (${clip(f.target, 40)})` },
        proposedAction: 'restart-gateway',
        executionPolicy: 'AUTO_LOW_RISK',
        requiresCtoEscalation: false,
      };
    }
    if (text.includes('lease') || text.includes('cannot join network') || text.includes('ip')) {
      return {
        diagnosis: 'NETWORK_DHCP_LEASE_FAILURE',
        severity: 'LOW',
        serviceCategoryId: 'cat-internet-conn',
        customFormPayload: { connectionType: 'Wired Ethernet', floorLocation: `Synthetic lab (${clip(f.target, 40)})` },
        proposedAction: 'renew-lease',
        executionPolicy: 'AUTO_LOW_RISK',
        requiresCtoEscalation: false,
      };
    }
    if (text.includes('wireless') || text.includes('wi-fi') || text.includes('wifi')) {
      return {
        diagnosis: 'NETWORK_WIFI_INTERFACE_DISCONNECTED',
        severity: 'LOW',
        serviceCategoryId: 'cat-internet-conn',
        customFormPayload: { connectionType: 'Corporate Wi-Fi', floorLocation: `Synthetic lab (${clip(f.target, 40)})` },
        proposedAction: 'reconnect-wifi',
        executionPolicy: 'AUTO_LOW_RISK',
        requiresCtoEscalation: false,
      };
    }
    if (text.includes('latency') || text.includes('slowly') || text.includes('slow')) {
      return {
        diagnosis: 'NETWORK_HIGH_LATENCY_DEGRADATION',
        severity: 'MEDIUM',
        serviceCategoryId: 'cat-internet-conn',
        customFormPayload: { connectionType: 'Wired Ethernet', floorLocation: `Synthetic lab (${clip(f.target, 40)})` },
        proposedAction: null,
        executionPolicy: 'ESCALATE_IT',
        requiresCtoEscalation: false,
      };
    }
    if (text.includes('vpn') || text.includes('remote employee')) {
      return {
        diagnosis: 'NETWORK_VPN_SERVICE_UNAVAILABLE',
        severity: 'HIGH',
        serviceCategoryId: 'cat-internet-conn',
        customFormPayload: { connectionType: 'Remote VPN', floorLocation: `Synthetic lab (${clip(f.target, 40)})` },
        proposedAction: null,
        executionPolicy: 'ESCALATE_IT',
        requiresCtoEscalation: false,
      };
    }
    return {
      diagnosis: 'NETWORK_GENERAL_INCIDENT',
      severity: 'MEDIUM',
      serviceCategoryId: 'cat-internet-conn',
      customFormPayload: { connectionType: 'Wired Ethernet', floorLocation: 'Synthetic lab (connection type placeholder)' },
      proposedAction: null,
      executionPolicy: 'ESCALATE_IT',
      requiresCtoEscalation: false,
    };
  }

  // 2. Email
  if (f.category === 'Email') {
    if (text.includes('smtp') || text.includes('outgoing messages remain queued')) {
      return {
        diagnosis: 'EMAIL_SMTP_SEND_OUTAGE',
        severity: 'LOW',
        serviceCategoryId: 'cat-outlook-config',
        customFormPayload: { osPlatform: 'macOS' },
        proposedAction: 'restart-mail',
        executionPolicy: 'AUTO_LOW_RISK',
        requiresCtoEscalation: false,
      };
    }
    if (text.includes('retrieval') || text.includes('new messages do not arrive')) {
      return {
        diagnosis: 'EMAIL_RETRIEVAL_SERVICE_OUTAGE',
        severity: 'LOW',
        serviceCategoryId: 'cat-outlook-config',
        customFormPayload: { osPlatform: 'macOS' },
        proposedAction: 'restart-mail',
        executionPolicy: 'AUTO_LOW_RISK',
        requiresCtoEscalation: false,
      };
    }
    if (text.includes('quota') || text.includes('rejected') || text.includes('full')) {
      return {
        diagnosis: 'EMAIL_MAILBOX_QUOTA_EXCEEDED',
        severity: 'MEDIUM',
        serviceCategoryId: 'cat-outlook-config',
        customFormPayload: { osPlatform: 'macOS' },
        proposedAction: null,
        executionPolicy: 'ESCALATE_IT',
        requiresCtoEscalation: false,
      };
    }
    if (text.includes('mail client disconnected') || text.includes('mail application cannot connect')) {
      return {
        diagnosis: 'EMAIL_OUTLOOK_CLIENT_DISCONNECTED',
        severity: 'LOW',
        serviceCategoryId: 'cat-outlook-config',
        customFormPayload: { osPlatform: 'macOS' },
        proposedAction: 'reconnect-mail-client',
        executionPolicy: 'AUTO_LOW_RISK',
        requiresCtoEscalation: false,
      };
    }
    return {
      diagnosis: 'EMAIL_GENERAL_CONFIGURATION',
      severity: 'LOW',
      serviceCategoryId: 'cat-outlook-config',
      customFormPayload: { osPlatform: 'macOS' },
      proposedAction: null,
      executionPolicy: 'ESCALATE_IT',
      requiresCtoEscalation: false,
    };
  }

  // 3. Identity / Active Directory
  if (f.category === 'Identity') {
    if (text.includes('directory health probe failed') || text.includes('multiple users cannot sign in')) {
      return {
        diagnosis: 'AD_DIRECTORY_SERVER_UNAVAILABLE',
        severity: 'CRITICAL',
        serviceCategoryId: 'cat-ad-account',
        customFormPayload: {
          targetAdGroup: 'Synthetic directory service (directory-server)',
          businessJustification: 'Investigate directory server outage; service restart requires human approval.',
        },
        proposedAction: 'restart-directory',
        executionPolicy: 'APPROVAL_REQUIRED',
        requiresCtoEscalation: true,
      };
    }
    if (text.includes('account locked')) {
      return {
        diagnosis: 'AD_ACCOUNT_LOCKED_REQUIRES_APPROVAL',
        severity: 'MEDIUM',
        serviceCategoryId: 'cat-ad-account',
        customFormPayload: {
          targetAdGroup: 'Synthetic directory account unlock',
          businessJustification: 'Investigate reported synthetic account lockout; requires IT verification.',
        },
        proposedAction: null,
        executionPolicy: 'APPROVAL_REQUIRED',
        requiresCtoEscalation: false,
      };
    }
    if (text.includes('expired password') || text.includes('change password')) {
      return {
        diagnosis: 'AD_PASSWORD_EXPIRED_REQUIRES_IT',
        severity: 'MEDIUM',
        serviceCategoryId: 'cat-ad-account',
        customFormPayload: {
          targetAdGroup: 'Synthetic directory password policy',
          businessJustification: 'Investigate reported password expiration; credential changes require human IT.',
        },
        proposedAction: null,
        executionPolicy: 'APPROVAL_REQUIRED',
        requiresCtoEscalation: false,
      };
    }
    if (text.includes('permission denied') || text.includes('restricted folder')) {
      return {
        diagnosis: 'AD_SHARED_FOLDER_PERMISSION_DENIED',
        severity: 'MEDIUM',
        serviceCategoryId: 'cat-ad-account',
        customFormPayload: {
          targetAdGroup: 'Synthetic shared folder ACL',
          businessJustification: 'Investigate shared folder access denial; no autonomous permission grant permitted.',
        },
        proposedAction: null,
        executionPolicy: 'APPROVAL_REQUIRED',
        requiresCtoEscalation: false,
      };
    }
    return {
      diagnosis: 'AD_IDENTITY_ACCESS_REQUEST',
      severity: 'MEDIUM',
      serviceCategoryId: 'cat-ad-account',
      customFormPayload: {
        targetAdGroup: 'Synthetic directory resource',
        businessJustification: 'Investigate reported synthetic access problem; no membership change requested.',
      },
      proposedAction: null,
      executionPolicy: 'APPROVAL_REQUIRED',
      requiresCtoEscalation: false,
    };
  }

  // 4. Computers
  if (f.category === 'Computers') {
    if (text.includes('print queue') || text.includes('print jobs stuck') || text.includes('printer')) {
      return {
        diagnosis: 'COMPUTER_PRINT_QUEUE_STALLED',
        severity: 'LOW',
        serviceCategoryId: 'cat-hardware-incident',
        customFormPayload: { impactedSystems: clip(f.target || 'printer-01', 100), sbuWideImpact: false },
        proposedAction: 'restart-print-queue',
        executionPolicy: 'AUTO_LOW_RISK',
        requiresCtoEscalation: false,
      };
    }
    if (text.includes('application does not respond') || text.includes('application health check failed')) {
      return {
        diagnosis: 'COMPUTER_APPLICATION_FROZEN',
        severity: 'LOW',
        serviceCategoryId: 'cat-hardware-incident',
        customFormPayload: { impactedSystems: clip(f.target || 'workstation-02', 100), sbuWideImpact: false },
        proposedAction: 'restart-application',
        executionPolicy: 'AUTO_LOW_RISK',
        requiresCtoEscalation: false,
      };
    }
    if (text.includes('disk space') || text.includes('save new files')) {
      return {
        diagnosis: 'COMPUTER_STORAGE_CAPACITY_FULL',
        severity: 'MEDIUM',
        serviceCategoryId: 'cat-hardware-incident',
        customFormPayload: { impactedSystems: clip(f.target || 'workstation-01', 100), sbuWideImpact: false },
        proposedAction: null,
        executionPolicy: 'ESCALATE_IT',
        requiresCtoEscalation: false,
      };
    }
    if (text.includes('update service') || text.includes('update installation')) {
      return {
        diagnosis: 'COMPUTER_SOFTWARE_UPDATE_FAILURE',
        severity: 'MEDIUM',
        serviceCategoryId: 'cat-hardware-incident',
        customFormPayload: { impactedSystems: clip(f.target || 'workstation-03', 100), sbuWideImpact: false },
        proposedAction: null,
        executionPolicy: 'ESCALATE_IT',
        requiresCtoEscalation: false,
      };
    }
  }

  // 5. Servers
  if (f.category === 'Servers') {
    if (text.includes('file service') || text.includes('shared documents')) {
      return {
        diagnosis: 'SERVER_FILE_SHARE_SERVICE_DOWN',
        severity: 'MEDIUM',
        serviceCategoryId: 'cat-hardware-incident',
        customFormPayload: { impactedSystems: clip(f.target || 'file-server', 100), sbuWideImpact: false },
        proposedAction: 'restart-file-service',
        executionPolicy: 'AUTO_LOW_RISK',
        requiresCtoEscalation: false,
      };
    }
    if (text.includes('backup')) {
      return {
        diagnosis: 'SERVER_SCHEDULED_BACKUP_FAILURE',
        severity: 'HIGH',
        serviceCategoryId: 'cat-hardware-incident',
        customFormPayload: { impactedSystems: clip(f.target || 'backup-server', 100), sbuWideImpact: true },
        proposedAction: null,
        executionPolicy: 'ESCALATE_CTO',
        requiresCtoEscalation: true,
      };
    }
    if (text.includes('database')) {
      return {
        diagnosis: 'SERVER_DATABASE_UNAVAILABLE',
        severity: 'CRITICAL',
        serviceCategoryId: 'cat-hardware-incident',
        customFormPayload: { impactedSystems: clip(f.target || 'database-server', 100), sbuWideImpact: true },
        proposedAction: null,
        executionPolicy: 'ESCALATE_CTO',
        requiresCtoEscalation: true,
      };
    }
  }

  // 6. Assets
  if (f.category === 'Assets') {
    if (text.includes('does not power on') || text.includes('physical check needed')) {
      return {
        diagnosis: 'ASSET_LAPTOP_HARDWARE_FAILURE',
        severity: 'HIGH',
        serviceCategoryId: 'cat-hardware-incident',
        customFormPayload: { impactedSystems: clip(f.target || 'workstation-04', 100), sbuWideImpact: false },
        proposedAction: null,
        executionPolicy: 'ESCALATE_IT',
        requiresCtoEscalation: false,
      };
    }
    if (text.includes('no assigned computer') || text.includes('allocation pending')) {
      return {
        diagnosis: 'ASSET_EQUIPMENT_HANDOVER_REQUIRED',
        severity: 'MEDIUM',
        serviceCategoryId: 'cat-equipment-handover',
        customFormPayload: {
          equipmentType: 'Laptop',
          handoverDirection: 'Issue / Handover to Employee',
          serialOrAssetTag: clip(f.target || 'PENDING-ALLOCATION', 60),
        },
        proposedAction: null,
        executionPolicy: 'ESCALATE_IT',
        requiresCtoEscalation: false,
      };
    }
    if (text.includes('still has equipment') || text.includes('return confirmation pending')) {
      return {
        diagnosis: 'ASSET_EQUIPMENT_RETURN_PENDING',
        severity: 'MEDIUM',
        serviceCategoryId: 'cat-equipment-handover',
        customFormPayload: {
          equipmentType: 'Laptop',
          handoverDirection: 'Return / Takeover from Employee',
          serialOrAssetTag: clip(f.target || 'PENDING-RETURN', 60),
        },
        proposedAction: null,
        executionPolicy: 'ESCALATE_IT',
        requiresCtoEscalation: false,
      };
    }
  }

  // 7. Security
  if (f.category === 'Security') {
    if (text.includes('suspicious message')) {
      return {
        diagnosis: 'SECURITY_SUSPICIOUS_PHISHING_EMAIL',
        severity: 'HIGH',
        serviceCategoryId: 'cat-hardware-incident',
        customFormPayload: { impactedSystems: clip(f.target || 'employee-01', 100), sbuWideImpact: false },
        proposedAction: null,
        executionPolicy: 'ESCALATE_CTO',
        requiresCtoEscalation: true,
      };
    }
    if (text.includes('endpoint protection') || text.includes('suspicious activity')) {
      return {
        diagnosis: 'SECURITY_ENDPOINT_MALWARE_ALERT',
        severity: 'CRITICAL',
        serviceCategoryId: 'cat-hardware-incident',
        customFormPayload: { impactedSystems: clip(f.target || 'workstation-04', 100), sbuWideImpact: true },
        proposedAction: null,
        executionPolicy: 'ESCALATE_CTO',
        requiresCtoEscalation: true,
      };
    }
    if (text.includes('repeated denied access') || text.includes('access alert')) {
      return {
        diagnosis: 'SECURITY_UNAUTHORIZED_ACCESS_ATTEMPT',
        severity: 'CRITICAL',
        serviceCategoryId: 'cat-hardware-incident',
        customFormPayload: { impactedSystems: clip(f.target || 'employee-04', 100), sbuWideImpact: true },
        proposedAction: null,
        executionPolicy: 'ESCALATE_CTO',
        requiresCtoEscalation: true,
      };
    }
  }

  // 8. Facilities
  if (f.category === 'Facilities') {
    return {
      diagnosis: 'FACILITIES_OFFICE_POWER_OUTAGE',
      severity: 'CRITICAL',
      serviceCategoryId: 'cat-hardware-incident',
      customFormPayload: { impactedSystems: clip(f.target || 'office-power', 100), sbuWideImpact: true },
      proposedAction: null,
      executionPolicy: 'ESCALATE_CTO',
      requiresCtoEscalation: true,
    };
  }

  // Fallback
  return {
    diagnosis: 'GENERAL_INFRASTRUCTURE_INCIDENT',
    severity: f.impact === 'office' ? 'HIGH' : 'MEDIUM',
    serviceCategoryId: 'cat-hardware-incident',
    customFormPayload: { impactedSystems: clip(f.target || 'Synthetic infrastructure', 100), sbuWideImpact: f.impact === 'office' },
    proposedAction: null,
    executionPolicy: 'ESCALATE_IT',
    requiresCtoEscalation: f.impact === 'office',
  };
}

export function ticketInput(f) {
  if (!uuid.test(f.id)) throw Error('Invalid incident ID');
  const symptom = clip(f.complaint?.message || f.symptom, 220);
  if (!symptom) throw Error('Missing complaint');
  const title = `[SOCC:${f.id}] ${symptom.slice(0, 90)}`;
  const identity = resolveEmployeeIdentity(f);
  const classified = classifyBlindedObservation(f);
  const description = `Synthetic complaint: ${symptom}\nObservable signal: ${clip(f.signal)}\nAffected scope: ${clip(f.impact)}; target: ${clip(f.target)}; affected employee count: ${Array.isArray(f.affectedEmployees) ? f.affectedEmployees.length : 0}. No live office activity.`;
  let serviceCategoryId, customFormPayload, mapping = 'conservative-category';
  if (f.category === 'Network') {
    serviceCategoryId = 'cat-internet-conn';
    customFormPayload = { connectionType: 'Wired Ethernet', floorLocation: 'Synthetic lab (connection type placeholder)' };
    mapping = 'network';
  } else if (f.category === 'Email') {
    serviceCategoryId = 'cat-outlook-config';
    customFormPayload = { osPlatform: 'macOS' };
    mapping = 'mail-client proxy (OS placeholder)';
  } else if (f.category === 'Identity') {
    serviceCategoryId = 'cat-ad-account';
    customFormPayload = {
      targetAdGroup: 'Synthetic directory resource',
      businessJustification: 'Investigate reported synthetic access problem; no membership change requested.',
    };
    mapping = 'approval-gated identity proxy';
  } else {
    serviceCategoryId = 'cat-hardware-incident';
    customFormPayload = { impactedSystems: clip(f.target || 'Synthetic infrastructure', 100), sbuWideImpact: f.impact === 'office' };
  }
  return {
    payload: { title, description, serviceCategoryId, severity: classified.severity, customFormPayload },
    mapping,
    identity,
    classified,
  };
}

async function runSoccDiagnostics(socc, f, identity) {
  const diag = { observedSignal: f.signal, target: f.target, impact: f.impact };
  try {
    if ((f.category === 'Network' || f.category === 'Email' || f.category === 'Facilities') && typeof socc.probes === 'function') {
      const probes = await socc.probes();
      diag.probes = { dns: probes.dns, smtp: probes.smtp };
    }
    if (f.category === 'Identity' && typeof socc.directoryCheck === 'function' && identity?.soccEmployeeId) {
      const dir = await socc.directoryCheck(identity.soccEmployeeId);
      diag.directoryStatus = dir.status;
    }
    if (f.category === 'Email' && typeof socc.mailCheck === 'function' && identity?.soccEmployeeId) {
      const mail = await socc.mailCheck(identity.soccEmployeeId);
      diag.mailStatus = { canSend: mail.canSend, canReceive: mail.canReceive };
    }
  } catch {
    // Non-fatal if contract double in unit tests does not implement optional diagnostic methods
  }
  return diag;
}

const itStatuses = new Set(['ASSIGNED_TO_IT', 'IN_PROGRESS', 'AWAITING_APPROVAL', 'ESCALATED_TO_CTO']);

export function createBridge({ socc, aiit, report, runId, enableAutonomousRepair = false, observeLiveLab = false, liveRepairToken, localLiveEvaluator, requireEmployeeIntake = false }) {
  const records = new Map();
  let busy = false;
  let liveLab;
  let stopped = false;

  function publish(state, detail = '') {
    report({
      runId,
      state,
      detail,
      updatedAt: new Date().toISOString(),
      records: [...records.values()],
      ...(observeLiveLab ? { liveLab } : {}),
    });
  }

  const processedLive = new Set();
  // --- Early IT request association (read-only) --------------------------------
  // SOCC learns which AIIT request belongs to an active employee problem as soon as
  // AIIT admits it, not only after IT approval. A link is accepted only when:
  //   * the request was found through the affected employee's own AIIT session,
  //   * its title carries exactly one "[SOCC:<incident id>] " marker match, and
  //   * AIIT recorded a *_ADMITTED event whose metadata.incidentId is that incident.
  // Only identifiers, status and event timestamps are published; no request text,
  // no other employee's data, and nothing is sent to AIIT.
  const requestLinks = new Map();
  const conflictedLinks = new Set();
  const FINAL_REQUEST_STATUSES = new Set(['CLOSED', 'CANCELLED']);
  function requestStages(events = []) {
    const at = pred => events.find(pred)?.createdAt ?? null;
    const reconciled = events.find(e => /^SOCC_LIVE_.*_RECONCILED$/.test(e.eventType));
    return {
      reportedAt: at(e => e.eventType === 'TICKET_CREATED'),
      investigatingAt: at(e => e.eventType === 'AI_HANDLING_STARTED'),
      admittedAt: at(e => /^SOCC_LIVE_.*_ADMITTED$/.test(e.eventType)),
      approvedAt: at(e => e.eventType === 'SOCC_ENTERPRISE_APPROVED'),
      assignedToItAt: at(e => e.eventType === 'ASSIGNED_TO_IT_QUEUE'),
      escalatedToCtoAt: at(e => e.eventType === 'ESCALATED_TO_CTO'),
      repairCheckedAt: reconciled?.createdAt ?? null,
      repairVerified: reconciled ? reconciled.metadata?.verified === true : null,
      closedAt: at(e => e.eventType === 'STATUS_CHANGED_TO_CLOSED'),
    };
  }
  function noteRequestLink(member, ticket, detail) {
    if (conflictedLinks.has(member.id)) return;
    const admitted = (detail?.events || []).some(e => /^SOCC_LIVE_.*_ADMITTED$/.test(e.eventType) && e.metadata?.incidentId === member.id);
    if (!admitted) return;
    const prior = requestLinks.get(member.id);
    const otherIncidentForTicket = [...requestLinks.values()].some(l => l.ticketId === ticket.id && l.incidentId !== member.id);
    if ((prior && prior.ticketId !== ticket.id) || otherIncidentForTicket) {
      // Never guess between two requests: drop the link and stop linking this incident.
      requestLinks.delete(member.id); conflictedLinks.add(member.id); return;
    }
    requestLinks.set(member.id, {
      incidentId: member.id, employeeId: member.employeeId, ticketId: ticket.id,
      ticketNumber: detail.ticket?.ticketNumber ?? ticket.ticketNumber ?? null,
      status: detail.ticket?.status ?? ticket.status ?? null,
      stages: requestStages(detail.events), checkedAt: new Date().toISOString(),
    });
  }
  async function refreshRequestLinks(alreadyChecked, observation) {
    // After a bridge restart, re-learn links for requests SOCC already bound at approval time.
    for (const r of observation?.receipts || []) {
      if (!uuid.test(r.id) || requestLinks.has(r.id) || conflictedLinks.has(r.id) || alreadyChecked.has(r.id)) continue;
      try {
        const detail = await aiit.detail(r.ticketId, emailFor(r.employeeId));
        noteRequestLink({ id: r.id, employeeId: r.employeeId }, { id: r.ticketId }, detail);
        alreadyChecked.add(r.id);
      } catch { /* not linkable now */ }
    }
    for (const link of requestLinks.values()) {
      if (alreadyChecked.has(link.incidentId) || FINAL_REQUEST_STATUSES.has(link.status)) continue;
      if (Date.now() - Date.parse(link.checkedAt) < 3000) continue;
      try {
        const detail = await aiit.detail(link.ticketId, emailFor(link.employeeId));
        noteRequestLink({ id: link.incidentId, employeeId: link.employeeId }, { id: link.ticketId }, detail);
      } catch { /* keep last verified link; it carries its checkedAt time */ }
    }
    liveLab = { ...liveLab, requests: [...requestLinks.values()].slice(-200) };
  }
  const liveDescriptions = {
    'live-account':['SOCC_LIVE_ACCOUNT','Office account is locked','The employee identity was located. The directory reported a lockout and rejected sign-in.','cat-socc-directory'],
    'live-share':['SOCC_LIVE_SHARE','Cannot open the department folder','The department witness file could not be read with the employee account.','cat-socc-files'],
    'live-smtp':['SOCC_LIVE_SMTP','Cannot send office email','The internal mail submission service did not answer while the mailbox service did.','cat-socc-mail'],
    'live-imap':['SOCC_LIVE_IMAP','Cannot receive office email','The internal mailbox service did not answer while mail submission did.','cat-socc-mail'],
    'live-emp-smtp':['SOCC_LIVE_EMP_SMTP','Cannot send office email','Outgoing email submission from this employee workstation failed while inbox retrieval succeeded.','cat-socc-mail'],
    'live-emp-imap':['SOCC_LIVE_EMP_IMAP','Cannot receive office email','Incoming email retrieval on this employee workstation failed while mail submission succeeded.','cat-socc-mail'],
    latency:['SOCC_LATENCY','Slow connection in the virtual office','The internal application responded slowly on this virtual device.'],
    'live-dns':['SOCC_LIVE_DNS','Internal name lookup failure','The office application responded by address, but internal name lookups failed across departments.'],
    'live-packet':['SOCC_LIVE_PACKET','Virtual connection stopped passing traffic','This device link was up but could not reach its local gateway.'],
    'live-link':['SOCC_LIVE_LINK','Virtual employee endpoint disconnected','This virtual device link was down.'],
    'live-gateway':['SOCC_LIVE_GATEWAY','Shared office routing unavailable','Local gateway interfaces responded but the shared application network was unreachable.'],
    'live-http':['SOCC_LIVE_HTTP','Internal application unavailable','Internal name lookups worked, but the application did not respond across departments.'],
  };
  const emailFor = id => 'employee'+Number(id.slice(9))+'@example.test';

  async function processLiveRecovery(observation) {
    if (!liveRepairToken) return;
    const work = new Map();
    const checkedLinks = new Set();
    try {
      await processLiveCandidates(observation, work, checkedLinks);
    } finally {
      await refreshRequestLinks(checkedLinks, observation).catch(() => {});
    }
  }
  async function processLiveCandidates(observation, work, checkedLinks) {
    for (const candidate of observation.candidates || []) {
      const {kind: rawKind} = await evaluateLiveEvidence(candidate.evidence,candidate.baselineMs,localLiveEvaluator);
      const kind = candidate.employeeInitiated && candidate.members?.length === 1 && rawKind === 'live-imap'
        ? 'live-emp-imap'
        : candidate.employeeInitiated && candidate.members?.length === 1 && rawKind === 'live-smtp'
          ? 'live-emp-smtp'
          : rawKind;
      const details = liveDescriptions[kind];
      if (!details) continue;
      for (const member of candidate.members) {
        if (!uuid.test(member.id) || processedLive.has(member.id)) continue;
        try {
          const employee = emailFor(member.employeeId);
          const marker = '[SOCC:' + member.id + ']';
          const found = await aiit.find(marker, employee);
          if (found.length > 1) { conflictedLinks.add(member.id); requestLinks.delete(member.id); throw Error('Conflicting live request association'); }
          const segment = candidate.evidence.find(row => row.employeeId === member.employeeId)?.segment;
          if((requireEmployeeIntake || candidate.employeeInitiated)&&!found.length)continue;
          const ticket = found[0] || await aiit.admitDns(member.id,{
            title:marker+' '+details[1], description:details[2],serviceCategoryId:details[3]||'cat-internet-conn',severity:'LOW',
            customFormPayload:details[3]?{}:{connectionType:'Wired Ethernet',floorLocation:'Virtual office, '+segment},
          },employee,kind);
          const detail = await aiit.detail(ticket.id,employee);
          noteRequestLink(member, ticket, detail); checkedLinks.add(member.id);
          const allowed = detail.events.some(event => event.eventType === details[0]+'_ADMITTED' &&
            event.metadata.incidentId === member.id && event.createdAt === detail.ticket.updatedAt);
          if (allowed && detail.ticket.status === 'AI_HANDLING') {
            if (details[3] && (candidate.lifecycle!=='active'||Date.now()>=Date.parse(candidate.expiresAt))) {
              const result=await aiit.referLive(ticket.id,member.id,employee);
              processedLive.add(member.id);
              liveLab={...liveLab,lastReconciled:{incidentId:member.id,ticketId:ticket.id,status:result.status,verified:false}};
              continue;
            }
            const grant = await aiit.authorizeLive(ticket.id,member.id,employee);
            work.set(member.id,{...member,ticketId:ticket.id,grant});
          }
        } catch (error) {
          liveLab = {...liveLab,recovery:'pending or unavailable',statusCode:Number(error.status)||null};
        }
      }
    }
    for (const receipt of observation.receipts || []) work.set(receipt.id,receipt);
    for (const item of work.values()) {
      if (!uuid.test(item.id) || processedLive.has(item.id)) continue;
      try {
        await socc.executeLiveRepair(item.id,item.ticketId,liveRepairToken,item.grant);
        const result = await aiit.reconcileDns(item.ticketId,item.id,emailFor(item.employeeId));
        processedLive.add(item.id);
        liveLab = {...liveLab,lastReconciled:{incidentId:item.id,ticketId:item.ticketId,status:result.status,verified:result.verified}};
      } catch (error) {
        liveLab = {...liveLab,recovery:'pending or unavailable',statusCode:Number(error.status)||null};
      }
    }
  }

  async function tick() {
    if (busy || stopped) return;
    busy = true;
    try {
      if (observeLiveLab) {
        try { liveLab = await socc.liveMeasurements(); }
        catch { liveLab = { mode: 'live-lab', status: 'unavailable' }; }
      }
      const obs = await socc.observations();
      if (!Array.isArray(obs.incidents)) throw Error('Invalid observation response');
      if (obs.paused) {
        if (observeLiveLab && liveRepairToken) await processLiveRecovery(liveLab);
        publish('paused', 'SOCC emergency stop is active');
        return;
      }
      if (observeLiveLab && liveRepairToken) {
        try { await processLiveRecovery(liveLab); }
        catch (error) {
          liveLab = {...liveLab,recovery:'pending or unavailable',statusCode:Number(error.status)||null};
        }
      }
      for (const f of obs.incidents) {
        if (stopped) break;
        if (!uuid.test(f.id)) throw Error('Invalid observation ID');
        const boundDns = enableAutonomousRepair && f.target === 'dns-server' && f.impact === 'office' &&
          classifyBlindedObservation(f).proposedAction === 'restart-dns' &&
          typeof aiit.admitDns === 'function' && typeof socc.dnsRecovery === 'function';
        let row = records.get(f.id);
        if (!row && f.status !== 'active' && !(boundDns && f.hasDnsReceipt)) continue;
        if (row && f.status !== 'active' && row.verification === true && row.ticketStatus === 'CLOSED') continue;
        if (!row) {
          const { payload, mapping, identity, classified } = ticketInput(f);
          const diagnostics = await runSoccDiagnostics(socc, f, identity);
          row = {
            incidentId: f.id,
            category: f.category,
            symptom: clip(f.symptom, 180),
            mapping,
            identity,
            diagnosis: classified.diagnosis,
            executionPolicy: classified.executionPolicy,
            proposedAction: classified.proposedAction,
            executedAction: null,
            actionAccepted: null,
            diagnostics,
            ticketId: null,
            ticketNumber: null,
            ticketStatus: null,
            verification: null,
            initialProposalUnverified: false,
            acknowledged: false,
          };
          records.set(f.id, row);
          // Search existing requester tickets by exact unique marker before creation. One writer per disposable run.
          const marker = `[SOCC:${f.id}]`;
          const requester = boundDns ? identity.aiitEmail : undefined;
          const found = await aiit.find(marker, requester);
          if (found.length > 1) throw Error('Duplicate ticket correlation: stop for review');
          // Never blindly retry a potentially committed POST. On ambiguous failure halt this run.
          const created = found[0] || (f.status !== 'active' ? null :
            boundDns ? await aiit.admitDns(f.id, payload, requester) : await aiit.create(payload));
          if (!created?.id || !created?.ticketNumber) throw Error('AIIT ticket response missing identifier');
          row.ticketId = created.id;
          row.ticketNumber = created.ticketNumber;
        }
        if (!row.ticketId) throw Error('Uncertain ticket write; do not replay');
        if (!row.acknowledged) {
          await socc.acknowledge(f.id);
          row.acknowledged = true;
        }
        if (boundDns) {
          const requester = row.identity.aiitEmail;
          const detail = await aiit.detail(row.ticketId, requester);
          row.ticketStatus = detail.ticket.status;
          row.lastChecked = new Date().toISOString();
          const prior = detail.events.find(event => event.eventType === 'SOCC_DNS_RECONCILED');
          if (prior) {
            row.executedAction = prior.metadata.action;
            row.actionAccepted = true;
            row.verification = prior.metadata.verified === true;
            row.evidence = 'loopback-protocol';
            row.outcome = row.verification
              ? (row.ticketStatus === 'CLOSED' ? 'verified-closed' : 'service-restored; ticket confirmation separate')
              : 'not independently restored';
            continue;
          }
          const admitted = detail.events.some(event => event.eventType === 'SOCC_DNS_ADMITTED' && event.metadata.incidentId === f.id);
          if (!admitted || row.ticketStatus !== 'AI_HANDLING') continue;
          try {
            if (f.status === 'active') {
              const result = await socc.dnsRecovery(f.id, 'execute', row.ticketId);
              row.executedAction = result.action;
              row.actionAccepted = result.stage === 'executed';
            }
            const result = await aiit.reconcileDns(row.ticketId, f.id, requester);
            row.ticketStatus = result.status;
            row.verification = result.verified === true;
            row.evidence = 'loopback-protocol';
            row.outcome = row.verification ? 'service-restored; ticket confirmation separate' : 'not independently restored';
            if (result.status === 'ASSIGNED_TO_IT' && f.status === 'active') {
              await socc.escalate(f.id, 'IT').catch(error => { if (error.status !== 409) throw error; });
            }
          } catch (error) {
            if (error.code === 'SOCC_REQUEST_CHANGED') continue;
            // Re-read the incident and its receipt on the next poll after a lost response.
            if (error.status !== undefined && ![409, 429, 500, 502, 503, 504].includes(error.status)) throw error;
            row.outcome = 'waiting for repair reconciliation';
          }
          continue;
        }
        let detail = await aiit.detail(row.ticketId);
        let status = detail.ticket.status;
        let evidence = await socc.verify(f.id, false);
        row.verification = evidence.verified === true;
        row.evidence = evidence.evidence;

        // Pending confirmation is a proposal, not a verified repair. Reject via existing employee workflow.
        if (status === 'RESOLVED_PENDING_CONFIRMATION' && !row.verification) {
          row.initialProposalUnverified = true;
          await aiit.reopen(row.ticketId);
          detail = await aiit.detail(row.ticketId);
          status = detail.ticket.status;
        }

        // Phase 4: Execute authorized synthetic repair when enabled and permitted by policy
        if (
          enableAutonomousRepair &&
          f.status === 'active' &&
          !row.verification &&
          row.executionPolicy === 'AUTO_LOW_RISK' &&
          row.proposedAction &&
          !row.executedAction &&
          typeof socc.repair === 'function'
        ) {
          // AIIT approvals do not bind a SOCC incident and action. Privileged
          // operations stay in the human workflow until that contract exists.
          const repairRes = await socc.repair(f.id, row.proposedAction);
          row.executedAction = row.proposedAction;
          row.actionAccepted = repairRes.accepted === true;
          evidence = await socc.verify(f.id, false);
          row.verification = evidence.verified === true;
          row.evidence = evidence.evidence;
          if (typeof aiit.comment === 'function') {
            await aiit.comment(
              row.ticketId,
              row.verification
                ? "We checked that the service is working again. Please tell IT Support if you still need help."
                : "We could not confirm that the service is working again. IT Support can help with the next step.",
            );
          }
        }

        row.ticketStatus = status;
        row.lastChecked = new Date().toISOString();
        if (status === 'CLOSED' && !row.verification && !row.unverifiedClosure) {
          row.unverifiedClosure = true;
          await socc.verify(f.id, true);
        }
        // Mirror only observed AIIT routing. Never escalate inside AIIT automatically or approve on its behalf.
        if (f.status === 'active' && itStatuses.has(status)) {
          let role = f.escalation;
          if (!role) {
            try {
              await socc.escalate(f.id, 'IT');
              role = 'IT';
            } catch (e) {
              if (e.status !== 409) throw e;
            }
          }
          if (status === 'ESCALATED_TO_CTO' && role === 'IT') {
            try {
              await socc.escalate(f.id, 'CTO');
            } catch (e) {
              if (e.status !== 409) throw e;
            }
          }
        }
        if (status === 'CLOSED' && row.verification) row.outcome = 'verified-closed';
        else if (row.verification) row.outcome = 'service-restored; ticket confirmation separate';
        else row.outcome = 'not independently restored';
      }
      publish('connected');
    } catch (e) {
      stopped = true;
      publish('halted', 'Polling stopped; inspect the two systems before restarting. ' + clip(e.message, 150));
      throw e;
    } finally {
      busy = false;
    }
  }

  return {
    tick,
    stop() {
      stopped = true;
      publish('stopped');
    },
    get stopped() {
      return stopped;
    },
  };
}
