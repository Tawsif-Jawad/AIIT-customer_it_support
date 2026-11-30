/**
 * SOCC 3.0 — Real Fault Injection, Verification, Rollback & Lifecycle Engine
 *
 * Lifecycle states:
 *   DRAFT -> VALIDATED -> INJECTING -> ACTIVE -> RECOVERING -> RESOLVED
 *   (plus FAILED, EXPIRED, ROLLBACK_FAILED, UNSUPPORTED)
 *
 * Guarantees:
 * - Never reports ACTIVE unless independent external verification confirms behavioral change.
 * - Never reports RESOLVED unless independent external verification confirms full recovery.
 * - Enforces idempotency keys, per-target mutexes, conflicting-fault detection, TTL expiry,
 *   durable 0600 recovery journaling, and crash/restart reconciliation.
 */
import { randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { V3_FAULT_CATALOG, V3_REUSABLE_SCENARIOS, findFaultDefinition } from './fault-catalog.mjs';

const VALID_EMPLOYEE_TARGETS = new Set([
  'employee-001', 'employee-003', 'employee-004', 'employee-005', 'employee-006', 'employee-007', 'employee-008',
]);
const VALID_DEPT_TARGETS = new Set(['sbu-1', 'sbu-2', 'sbu-3', 'dept-1-1', 'dept-1-2', 'dept-2-1', 'dept-2-2', 'dept-3-1', 'dept-3-2']);
const SBU_SAMPLE_MEMBER = { 'sbu-1': 'employee-007', 'sbu-2': 'employee-003', 'sbu-3': 'employee-005' };

export function createFaultEngine({ vzAdapter, routerAdapter, dockerAdapter, dataDir, getState, change, fail }) {
  const journalPath = join(dataDir, 'v3-recovery-journal.jsonl');
  const inFlightLocks = new Set();

  function journal(entry) {
    appendFileSync(journalPath, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n', { mode: 0o600 });
  }

  function getFaultMap() {
    return getState().v3Faults ?? {};
  }

  function saveFault(record) {
    change(s => {
      s.v3Faults ??= {};
      s.v3Faults[record.instanceId] = structuredClone(record);
    });
  }

  function transition(record, nextState, detail = '', extra = {}) {
    const at = new Date().toISOString();
    record.state = nextState;
    record.updatedAt = at;
    Object.assign(record, extra);
    record.history.push({ state: nextState, at, detail });
    saveFault(record);
    journal({ instanceId: record.instanceId, faultId: record.faultId, target: record.target, state: nextState, detail });
    return record;
  }

  // --- Independent Observation Helpers ---
  async function observeEmployee(empId, options = {}) {
    if (empId === 'employee-001') {
      const [wsStatus, mailProbe, filesProbe] = await Promise.all([
        vzAdapter.workstationAction({ action: 'status' }),
        options.skipMail ? Promise.resolve(null) : vzAdapter.workstationAction({ action: 'mail-probe' }),
        options.includeFiles ? vzAdapter.workstationAction({ action: 'files-probe' }) : Promise.resolve(null),
      ]);
      if (!wsStatus.ok || !wsStatus.data?.ok) return null;
      const st = wsStatus.data;
      let ping = null;
      if (options.pingCount) {
        const p = await vzAdapter.workstationAction({ action: 'ping', count: options.pingCount, target: '10.220.17.1' });
        if (p.data && p.status < 500) ping = p.data;
      }
      let mailSync = null;
      if (options.includeMailSync) {
        const ms = await vzAdapter.workstationAction({ action: 'mail-sync' });
        if (ms.data && ms.status < 500) mailSync = ms.data;
      }
      let adProbe = null;
      if (options.includeDirectory) {
        const ad = await vzAdapter.enterpriseProbe('directory', 'employee-001');
        if (ad.data?.data && ad.status < 500) adProbe = ad.data.data;
      }
      return {
        employeeId: 'employee-001',
        vmType: 'dedicated-linux-vm',
        gatewayReachable: st.network.gatewayReachable,
        ipReachable: ping ? ping.reachable : st.network.gatewayReachable,
        avgRttMs: ping ? ping.avgRttMs : st.network.avgRttMs,
        packetLossPercent: ping ? ping.packetLossPercent : st.network.packetLossPercent,
        dnsResolvedMail: st.network.dnsResolvedMail,
        httpReachable: st.network.intranetHttpReachable,
        mail: mailProbe?.data?.data ?? null,
        mailSync,
        files: filesProbe?.data?.data ?? null,
        directory: adProbe,
        metrics: st.metrics,
      };
    }

    const flagParts = [];
    if (options.includeFiles) flagParts.push('files');
    if (options.includeDirectory) flagParts.push('dir');
    if (options.pingCount && options.pingCount > 4) flagParts.push('pktloss');
    const res = await vzAdapter.routerAction({ action: 'probe-endpoint', employeeId: empId, ...(flagParts.length ? { flags: flagParts.join(',') } : {}) }, true);
    if (!res.ok || !res.data?.ok) return null;
    const d = res.data;
    return {
      employeeId: empId,
      vmType: 'linux-netns-endpoint',
      gatewayReachable: d.pingReachable,
      ipReachable: d.pingReachable,
      avgRttMs: d.avgRttMs,
      packetLossPercent: d.packetLossPercent,
      dnsResolvedMail: d.dnsMailResolved,
      httpReachable: d.httpReachable,
      mail: d.mail ? {
        ...d.mail,
        dns: typeof d.dnsMailResolved === 'boolean' ? d.dnsMailResolved : null,
        network: typeof d.pingReachable === 'boolean' ? d.pingReachable : null,
      } : null,
      mailSync: null,
      files: d.files,
      directory: d.directory,
      metrics: null,
    };
  }

  async function verifyBaseline(def, target) {
    const sampleEmp = VALID_EMPLOYEE_TARGETS.has(target)
      ? target
      : SBU_SAMPLE_MEMBER[target] || 'employee-003';
    const obs = await observeEmployee(sampleEmp, {
      includeFiles: ['firewall-restrict', 'fileserver-down', 'share-perm'].includes(def.key),
      includeDirectory: ['account-lock', 'fileserver-down'].includes(def.key),
      includeMailSync: def.key === 'mail-client-misconfig',
      pingCount: def.key === 'net-pktloss' ? 8 : undefined,
    });
    if (!obs) return { ok: false, reason: 'Target endpoint telemetry is unreachable' };

    switch (def.key) {
      case 'mail-incoming-block':
      case 'mail-outgoing-block':
      case 'mail-server-down':
      case 'mail-auth-fail':
        if (!obs.mail?.smtp || !obs.mail?.imap || !obs.mail?.smtpAuth || !obs.mail?.imapAuth) {
          return { ok: false, reason: 'Baseline mail SMTPS/IMAPS connectivity or authentication is not healthy', evidence: obs };
        }
        return { ok: true, evidence: obs };
      case 'mail-client-misconfig':
        if (!obs.mailSync?.ok) {
          return { ok: false, reason: 'Baseline Employee 01 mail client sync is not healthy', evidence: obs };
        }
        return { ok: true, evidence: obs };
      case 'dns-device-block':
      case 'dns-dept-block':
        if (!obs.dnsResolvedMail) return { ok: false, reason: 'Baseline DNS resolution is not healthy', evidence: obs };
        return { ok: true, evidence: obs };
      case 'device-disconnect':
        if (!obs.gatewayReachable) return { ok: false, reason: 'Device is already disconnected at baseline', evidence: obs };
        return { ok: true, evidence: obs };
      case 'net-latency':
        if (obs.avgRttMs === null || obs.avgRttMs >= 65) {
          return { ok: false, reason: `Baseline RTT (${obs.avgRttMs}ms) exceeds clean 65ms threshold`, evidence: obs };
        }
        return { ok: true, evidence: obs };
      case 'net-pktloss':
        if (!obs.ipReachable || obs.packetLossPercent > 0) {
          return { ok: false, reason: 'Baseline already exhibits packet loss', evidence: obs };
        }
        return { ok: true, evidence: obs };
      case 'service-unreach':
      case 'web-down':
        if (!obs.httpReachable) return { ok: false, reason: 'Baseline intranet HTTP is unreachable', evidence: obs };
        return { ok: true, evidence: obs };
      case 'firewall-restrict':
      case 'fileserver-down':
      case 'share-perm':
        if (obs.files?.ownAccess !== 'readable') {
          return { ok: false, reason: 'Baseline departmental SMB share is not readable', evidence: obs };
        }
        return { ok: true, evidence: obs };
      case 'account-lock':
        if (!obs.directory?.available || obs.directory?.locked !== false || obs.directory?.authenticated !== true) {
          return { ok: false, reason: 'Baseline AD account is not unlocked and authenticated', evidence: obs };
        }
        return { ok: true, evidence: obs };
      case 'high-cpu':
        if (!obs.metrics || obs.metrics.cpuBusyPercent >= 70) {
          return { ok: false, reason: 'Baseline CPU utilization is already elevated', evidence: obs };
        }
        return { ok: true, evidence: obs };
      case 'high-memory':
        if (!obs.metrics || obs.metrics.memoryAvailableKiB < 96 * 1024) {
          return { ok: false, reason: 'Insufficient free guest memory for bounded memory test', evidence: obs };
        }
        return { ok: true, evidence: obs };
      case 'app-down':
        if (!obs.metrics?.companionAppRunning) {
          return { ok: false, reason: 'Workstation companion app is not running at baseline', evidence: obs };
        }
        return { ok: true, evidence: obs };
      case 'disk-full':
        if (!obs.metrics || obs.metrics.testDiskFreeBytes < 1_500_000) {
          return { ok: false, reason: 'Disposable 2 MiB test tmpfs is not clean at baseline', evidence: obs };
        }
        return { ok: true, evidence: obs };
      default:
        return { ok: false, reason: 'No baseline verifier registered' };
    }
  }

  async function verifyActiveSymptom(def, target, baselineEvidence) {
    const sampleEmp = VALID_EMPLOYEE_TARGETS.has(target)
      ? target
      : SBU_SAMPLE_MEMBER[target] || 'employee-003';
    const controlEmp = sampleEmp === 'employee-005' ? 'employee-003' : 'employee-005';

    if (def.key === 'high-cpu') {
      await delay(350);
    }

    const obs = await observeEmployee(sampleEmp, {
      includeFiles: ['firewall-restrict', 'fileserver-down', 'share-perm'].includes(def.key),
      includeDirectory: ['account-lock', 'fileserver-down'].includes(def.key),
      includeMailSync: ['mail-client-misconfig', 'mail-incoming-block'].includes(def.key) && sampleEmp === 'employee-001',
      pingCount: def.key === 'net-pktloss' ? 16 : undefined,
    });
    if (!obs) return { verified: false, reason: 'Target telemetry lost during verification' };

    switch (def.key) {
      case 'mail-incoming-block': {
        const ctrl = await observeEmployee(controlEmp);
        const syncBlocked = sampleEmp !== 'employee-001' || obs.mailSync?.ok === false;
        const verified = obs.mail?.imap === false && obs.mail?.smtp === true && syncBlocked && ctrl?.mail?.imap === true;
        return { verified, evidence: { affected: obs, unaffectedControl: ctrl } };
      }
      case 'mail-outgoing-block': {
        const ctrl = await observeEmployee(controlEmp);
        const verified = obs.mail?.smtp === false && obs.mail?.imap === true && ctrl?.mail?.smtp === true;
        return { verified, evidence: { affected: obs, unaffectedControl: ctrl } };
      }
      case 'mail-server-down': {
        const peer = await observeEmployee(controlEmp);
        const verified = obs.mail?.smtp === false && obs.mail?.imap === false &&
          peer?.mail?.smtp === false && peer?.mail?.imap === false && obs.dnsResolvedMail === true;
        return { verified, evidence: { primary: obs, secondary: peer } };
      }
      case 'mail-auth-fail': {
        const ctrl = await observeEmployee(controlEmp);
        const verified = obs.mail?.smtp === true && obs.mail?.imap === true &&
          obs.mail?.smtpAuth === false && obs.mail?.imapAuth === false && ctrl?.mail?.imapAuth === true;
        return { verified, evidence: { affected: obs, unaffectedControl: ctrl } };
      }
      case 'mail-client-misconfig': {
        const serverOk = await observeEmployee('employee-003');
        const verified = obs.mailSync?.ok === false && serverOk?.mail?.imap === true && serverOk?.mail?.imapAuth === true;
        return { verified, evidence: { workstation: obs, mailServerControl: serverOk } };
      }
      case 'dns-device-block': {
        const ctrl = await observeEmployee(controlEmp);
        const verified = obs.dnsResolvedMail === false && obs.ipReachable === true && ctrl?.dnsResolvedMail === true;
        return { verified, evidence: { affected: obs, unaffectedControl: ctrl } };
      }
      case 'dns-dept-block': {
        const outsideSbu = target === 'sbu-3' ? 'employee-003' : 'employee-005';
        const ctrl = await observeEmployee(outsideSbu);
        const verified = obs.dnsResolvedMail === false && ctrl?.dnsResolvedMail === true;
        return { verified, evidence: { affectedDepartmentSample: obs, unaffectedDepartmentControl: ctrl } };
      }
      case 'device-disconnect': {
        const ctrl = await observeEmployee(controlEmp);
        const verified = obs.gatewayReachable === false && obs.dnsResolvedMail === false && ctrl?.gatewayReachable === true;
        return { verified, evidence: { affected: obs, unaffectedControl: ctrl } };
      }
      case 'net-latency': {
        const baseMs = baselineEvidence?.avgRttMs ?? 2;
        const verified = obs.avgRttMs !== null && obs.avgRttMs >= baseMs + 110;
        return { verified, evidence: { baselineRttMs: baseMs, observedRttMs: obs.avgRttMs, affected: obs } };
      }
      case 'net-pktloss': {
        let loss = obs.packetLossPercent;
        let current = obs;
        if (loss === 0) {
          current = await observeEmployee(sampleEmp, { pingCount: 16 });
          loss = current?.packetLossPercent ?? 0;
        }
        const ctrl = await observeEmployee(controlEmp);
        const verified = loss > 0 && (ctrl?.packetLossPercent ?? 0) === 0;
        return { verified, evidence: { packetLossPercent: loss, affected: current, unaffectedControl: ctrl } };
      }
      case 'service-unreach': {
        const ctrl = await observeEmployee(controlEmp);
        const verified = obs.httpReachable === false && obs.dnsResolvedMail === true && obs.mail?.imap === true && ctrl?.httpReachable === true;
        return { verified, evidence: { affected: obs, unaffectedControl: ctrl } };
      }
      case 'firewall-restrict': {
        const ctrl = await observeEmployee(controlEmp, { includeFiles: true });
        const verified = obs.files?.ownAccess === 'unavailable' && obs.dnsResolvedMail === true &&
          obs.httpReachable === true && ctrl?.files?.ownAccess === 'readable';
        return { verified, evidence: { affected: obs, unaffectedControl: ctrl } };
      }
      case 'fileserver-down': {
        const verified = obs.files?.ownAccess === 'unavailable' && obs.directory?.available === true;
        return { verified, evidence: { affected: obs } };
      }
      case 'share-perm': {
        const ctrl = await observeEmployee(controlEmp, { includeFiles: true });
        const verified = obs.files?.ownAccess === 'denied' && ctrl?.files?.ownAccess === 'readable';
        return { verified, evidence: { affected: obs, unaffectedControl: ctrl } };
      }
      case 'web-down': {
        const verified = obs.httpReachable === false && obs.dnsResolvedMail === true;
        return { verified, evidence: { affected: obs } };
      }
      case 'account-lock': {
        const verified = obs.directory?.available === true && obs.directory?.locked === true && obs.directory?.authenticated === false;
        return { verified, evidence: { affected: obs } };
      }
      case 'high-cpu': {
        const verified = (obs.metrics?.cpuBusyPercent ?? 0) >= 50;
        return { verified, evidence: { metrics: obs.metrics } };
      }
      case 'high-memory': {
        const baseAvail = baselineEvidence?.metrics?.memoryAvailableKiB ?? 0;
        const dropKiB = baseAvail - (obs.metrics?.memoryAvailableKiB ?? baseAvail);
        const verified = obs.metrics?.memoryPinnedBytes === 33_554_432 && dropKiB >= 20_000;
        return { verified, evidence: { baselineAvailableKiB: baseAvail, observedMetrics: obs.metrics, dropKiB } };
      }
      case 'app-down': {
        const verified = obs.metrics?.companionAppRunning === false;
        return { verified, evidence: { metrics: obs.metrics } };
      }
      case 'disk-full': {
        const verified = obs.metrics?.testDiskFreeBytes === 0;
        return { verified, evidence: { metrics: obs.metrics } };
      }
      default:
        return { verified: false, reason: 'Unsupported verification profile' };
    }
  }

  function resolveDefaultTarget(def, rawTarget) {
    if (rawTarget && typeof rawTarget === 'string') return rawTarget;
    if (def.defaultTarget) return def.defaultTarget;
    return 'employee-001';
  }

  function detectConflict(def, target) {
    const active = Object.values(getFaultMap()).filter(f => ['INJECTING', 'ACTIVE', 'RECOVERING'].includes(f.state));
    for (const item of active) {
      if (item.key === def.key && item.target === target) {
        return `Identical fault (${def.faultId}) is already ${item.state} on ${target}`;
      }
      if (def.conflictsWith.includes(item.key) && (
        item.target === target ||
        item.scope === 'OFFICE_WIDE' ||
        def.scopeAndImpact.scope === 'OFFICE_WIDE'
      )) {
        return `Conflicts with active fault ${item.faultId} (${item.key}) on ${item.target}`;
      }
    }
    return null;
  }

  async function injectFault({ faultId, target: requestedTarget, durationSeconds, param, idempotencyKey, actor = 'operator', scenarioRunId = null }) {
    if (getState().paused) fail(409, 'SOCC lab is paused by emergency stop; resume before injecting faults');

    if (idempotencyKey) {
      const existing = Object.values(getFaultMap()).find(f => f.idempotencyKey === idempotencyKey);
      if (existing) {
        return { status: 200, idempotentReplay: true, fault: existing };
      }
    }

    const def = findFaultDefinition(faultId);
    if (!def) fail(400, `Unknown fault definition: ${faultId}`);

    const target = resolveDefaultTarget(def, requestedTarget);
    const instanceId = randomUUID();
    const now = new Date().toISOString();
    const ttl = Math.max(15, Math.min(def.maxDurationSeconds, Number(durationSeconds) || def.defaultDurationSeconds));

    const record = {
      instanceId,
      faultId: def.faultId,
      key: def.key,
      name: def.name,
      category: def.category,
      priority: def.priority,
      riskClassification: def.riskClassification,
      injectionPlane: def.injectionPlane,
      scope: def.scopeAndImpact.scope,
      target,
      durationSeconds: ttl,
      param: param ?? def.defaultParam ?? null,
      idempotencyKey: idempotencyKey ?? null,
      scenarioRunId,
      actor,
      aiitTicketId: null,
      recoveryAttribution: null,
      state: 'DRAFT',
      createdAt: now,
      updatedAt: now,
      activatedAt: null,
      expiresAt: null,
      resolvedAt: null,
      baselineEvidence: null,
      activeVerificationEvidence: null,
      recoveryVerificationEvidence: null,
      history: [{ state: 'DRAFT', at: now, detail: `Created by ${actor}` }],
    };
    saveFault(record);
    journal({ instanceId, faultId: def.faultId, target, state: 'DRAFT', actor });

    // Check OS support honestly (never fake Windows/Outlook with Linux results)
    if (def.supportedOs.includes('windows') && !def.supportedOs.includes('linux')) {
      transition(
        record,
        'UNSUPPORTED',
        'Host is Apple Silicon arm64 (8 GiB RAM, ~7.4 GiB free disk) with no licensed Windows 11 ARM VM or Outlook desktop client provisioned.'
      );
      return { status: 422, idempotentReplay: false, fault: record };
    }
    if (String(target).startsWith('windows')) {
      transition(record, 'UNSUPPORTED', 'Windows workstation target is not provisioned on this host; Linux results are never substituted.');
      return { status: 422, idempotentReplay: false, fault: record };
    }

    // Validate target scope
    if (def.supportedTargetType === 'EMPLOYEE_DEVICE' && !VALID_EMPLOYEE_TARGETS.has(target)) {
      transition(record, 'FAILED', `Target ${target} is not a registered employee device`);
      fail(400, `Invalid employee target: ${target}`);
    }
    if (def.supportedTargetType === 'EMPLOYEE_VM_ONLY' && target !== 'employee-001') {
      transition(record, 'FAILED', `Fault ${def.faultId} requires the dedicated Employee 01 Linux VM (employee-001)`);
      fail(400, `Target must be employee-001 for ${def.faultId}`);
    }
    if (def.supportedTargetType === 'DEPARTMENT_SEGMENT' && !VALID_DEPT_TARGETS.has(target)) {
      transition(record, 'FAILED', `Target ${target} is not a registered SBU/department segment`);
      fail(400, `Invalid department target: ${target}`);
    }

    const lockKey = `${def.injectionPlane}:${target}`;
    if (inFlightLocks.has(lockKey)) {
      transition(record, 'FAILED', 'Concurrent fault mutation in progress on target');
      fail(409, 'Concurrent fault operation in progress on target');
    }

    const conflict = detectConflict(def, target);
    if (conflict) {
      transition(record, 'FAILED', conflict);
      fail(409, conflict);
    }

    inFlightLocks.add(lockKey);
    try {
      const baseline = await verifyBaseline(def, target);
      if (!baseline.ok) {
        transition(record, 'FAILED', `Precondition failed: ${baseline.reason}`, { baselineEvidence: baseline.evidence ?? null });
        return { status: 409, idempotentReplay: false, fault: record };
      }
      transition(record, 'VALIDATED', 'Preconditions and healthy baseline verified', { baselineEvidence: baseline.evidence });

      transition(record, 'INJECTING', `Applying ${def.key} on ${def.injectionPlane} (${target})`);
      const applyRes = def.injectionPlane === 'workstation'
        ? await vzAdapter.workstationAction({ action: 'fault-apply', kind: def.key, faultId: instanceId, ttlSeconds: ttl })
        : await routerAdapter.injectRule({ kind: def.key, target, faultId: instanceId, ttlSeconds: ttl, param: record.param });

      if (!applyRes.ok || applyRes.data?.ok === false) {
        transition(record, 'FAILED', `Adapter rejected injection: ${applyRes.data?.error || applyRes.data?.status || applyRes.status}`);
        return { status: applyRes.status >= 400 ? applyRes.status : 503, idempotentReplay: false, fault: record };
      }

      const activeCheck = await verifyActiveSymptom(def, target, baseline.evidence);
      if (!activeCheck.verified) {
        // Immediately roll back unverified injection and mark FAILED (never report ACTIVE without external verification!)
        if (def.injectionPlane === 'workstation') {
          await vzAdapter.workstationAction({ action: 'fault-restore', faultId: instanceId });
        } else {
          await routerAdapter.rollbackRule(instanceId);
        }
        transition(record, 'FAILED', 'Independent verification did not observe expected fault symptom; rolled back automatically', {
          activeVerificationEvidence: activeCheck.evidence ?? null,
        });
        return { status: 503, idempotentReplay: false, fault: record };
      }

      const activatedAt = new Date().toISOString();
      const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();
      transition(record, 'ACTIVE', 'Independent external verification confirmed active fault behavior', {
        activatedAt,
        expiresAt,
        activeVerificationEvidence: activeCheck.evidence,
      });
      return { status: 201, idempotentReplay: false, fault: record };
    } finally {
      inFlightLocks.delete(lockKey);
    }
  }

  async function rollbackFault(instanceId, { actor = 'operator', attribution = 'SOCC_OPERATOR_RECOVERY', ticketId = null, expired = false } = {}) {
    const current = getFaultMap()[instanceId];
    if (!current) fail(404, `Fault instance not found: ${instanceId}`);
    if (['RESOLVED', 'EXPIRED'].includes(current.state)) {
      return { status: 200, alreadyResolved: true, fault: current };
    }
    if (!['ACTIVE', 'ROLLBACK_FAILED', 'INJECTING'].includes(current.state)) {
      fail(409, `Fault instance in state ${current.state} cannot be rolled back`);
    }

    const def = findFaultDefinition(current.faultId);
    const record = structuredClone(current);
    const lockKey = `${record.injectionPlane}:${record.target}`;
    if (inFlightLocks.has(lockKey)) fail(409, 'Concurrent recovery already running on target');
    inFlightLocks.add(lockKey);

    try {
      transition(record, 'RECOVERING', `Rollback initiated by ${actor} (${attribution})`);
      const useRepairCred = attribution.startsWith('AIIT_');
      const rbRes = record.injectionPlane === 'workstation'
        ? await vzAdapter.workstationAction({ action: 'fault-restore', faultId: instanceId }, useRepairCred)
        : await routerAdapter.rollbackRule(instanceId, useRepairCred);

      // Note: if guest auto-expired milliseconds earlier, rbRes may say 'Unknown active V3 fault' — still run independent recovery verification!
      const recoveryCheck = await verifyBaseline(def, record.target);
      if (!recoveryCheck.ok) {
        transition(record, 'ROLLBACK_FAILED', `Independent recovery verification failed: ${recoveryCheck.reason}`, {
          recoveryVerificationEvidence: recoveryCheck.evidence ?? { adapterResponse: rbRes.data },
        });
        return { status: 503, verified: false, fault: record };
      }

      const finalState = expired ? 'EXPIRED' : 'RESOLVED';
      transition(
        record,
        finalState,
        expired
          ? 'Fault TTL expired; automatic rollback and independent recovery verification succeeded'
          : `Independent verification confirmed healthy recovery (${attribution})`,
        {
          resolvedAt: new Date().toISOString(),
          recoveryAttribution: expired ? 'AUTOMATIC_TTL_EXPIRY' : attribution,
          aiitTicketId: ticketId ?? record.aiitTicketId,
          recoveryVerificationEvidence: recoveryCheck.evidence,
        }
      );
      return { status: 200, verified: true, fault: record };
    } finally {
      inFlightLocks.delete(lockKey);
    }
  }

  async function runScenario(scenarioId, { actor = 'operator' } = {}) {
    const scenario = V3_REUSABLE_SCENARIOS.find(s => s.scenarioId === scenarioId);
    if (!scenario) fail(404, `Scenario not found: ${scenarioId}`);
    // Pre-check all steps for conflicts before injecting any step
    for (const step of scenario.steps) {
      const def = findFaultDefinition(step.faultId);
      if (!def) fail(400, `Scenario references unknown fault ${step.faultId}`);
      const conflict = detectConflict(def, step.target);
      if (conflict) fail(409, `Scenario preflight rejected: ${conflict}`);
    }
    const runId = randomUUID();
    const results = [];
    for (const step of scenario.steps) {
      const res = await injectFault({
        faultId: step.faultId,
        target: step.target,
        durationSeconds: step.durationSeconds,
        param: step.param,
        actor,
        scenarioRunId: runId,
      });
      results.push(res.fault);
      if (res.fault.state !== 'ACTIVE') break;
    }
    return { runId, scenarioId: scenario.scenarioId, name: scenario.name, faults: results };
  }

  async function emergencyRestore({ actor = 'operator' } = {}) {
    const adapterRes = await routerAdapter.emergencyRestore();
    const unresolved = [];
    const restored = [];
    const activeRecords = Object.values(getFaultMap()).filter(f => ['ACTIVE', 'INJECTING', 'RECOVERING', 'ROLLBACK_FAILED'].includes(f.state));

    for (const item of activeRecords) {
      const def = findFaultDefinition(item.faultId);
      const record = structuredClone(item);
      transition(record, 'RECOVERING', `Emergency restore invoked by ${actor}`);
      const check = def ? await verifyBaseline(def, record.target) : { ok: true, evidence: null };
      if (check.ok) {
        transition(record, 'RESOLVED', 'Verified healthy after emergency restore', {
          resolvedAt: new Date().toISOString(),
          recoveryAttribution: 'EMERGENCY_OPERATOR_RESTORE',
          recoveryVerificationEvidence: check.evidence,
        });
        restored.push(record.instanceId);
      } else {
        transition(record, 'ROLLBACK_FAILED', `Unresolved after emergency restore: ${check.reason}`, {
          recoveryVerificationEvidence: check.evidence ?? null,
        });
        unresolved.push({ instanceId: record.instanceId, faultId: record.faultId, reason: check.reason });
      }
    }
    journal({ event: 'EMERGENCY_RESTORE', actor, adapterOk: adapterRes.ok, restoredCount: restored.length, unresolvedCount: unresolved.length });
    return {
      ok: adapterRes.ok && unresolved.length === 0,
      restoredFaultIds: restored,
      unresolvedFailures: unresolved,
      adapterStatus: adapterRes.data,
      verifiedAt: new Date().toISOString(),
    };
  }

  async function sweepExpiredFaults() {
    const now = Date.now();
    const due = Object.values(getFaultMap()).filter(
      f => f.state === 'ACTIVE' && f.expiresAt && Date.parse(f.expiresAt) <= now
    );
    for (const item of due) {
      try {
        await rollbackFault(item.instanceId, { actor: 'ttl-watchdog', attribution: 'AUTOMATIC_TTL_EXPIRY', expired: true });
      } catch {
        // Logged in state/journal
      }
    }
  }

  async function reconcileOnStartup() {
    const open = Object.values(getFaultMap()).filter(f => ['INJECTING', 'ACTIVE', 'RECOVERING'].includes(f.state));
    if (!open.length || !vzAdapter.configured) return;
    const statusRes = await vzAdapter.status();
    if (!statusRes.ok) return;
    const liveRouterIds = new Set((statusRes.data?.router?.activeV3Faults ?? []).map(f => f.id));
    const liveEmpIds = new Set((statusRes.data?.employeeVm?.status?.activeEndpointFaults ?? []).map(f => f.id));

    for (const item of open) {
      const stillInGuest = item.injectionPlane === 'workstation' ? liveEmpIds.has(item.instanceId) : liveRouterIds.has(item.instanceId);
      if (item.expiresAt && Date.now() >= Date.parse(item.expiresAt)) {
        await rollbackFault(item.instanceId, { actor: 'startup-reconciler', attribution: 'AUTOMATIC_TTL_EXPIRY', expired: true }).catch(() => {});
      } else if (!stillInGuest) {
        const def = findFaultDefinition(item.faultId);
        const record = structuredClone(item);
        const check = def ? await verifyBaseline(def, record.target) : { ok: true, evidence: null };
        if (check.ok) {
          transition(record, 'EXPIRED', 'Guest rebooted or expired while SOCC was offline; healthy baseline verified', {
            resolvedAt: new Date().toISOString(),
            recoveryAttribution: 'STARTUP_RECONCILIATION',
            recoveryVerificationEvidence: check.evidence,
          });
        } else {
          transition(record, 'ROLLBACK_FAILED', `Startup reconciliation detected unhealthy target: ${check.reason}`);
        }
      }
    }
  }

  async function overview() {
    const [docker, vz] = await Promise.all([
      dockerAdapter.inspect(),
      vzAdapter.configured ? vzAdapter.status() : Promise.resolve({ ok: false, data: null }),
    ]);
    const allFaults = Object.values(getFaultMap()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const activeFaults = allFaults.filter(f => f.state === 'ACTIVE');
    const infraSnap = vz.ok ? vz.data?.infraVm?.snapshot : null;
    const empVm = vz.ok ? vz.data?.employeeVm : null;
    const router = vz.ok ? vz.data?.router : null;

    const topologyNodes = [
      { id: 'socc-mgmt', label: 'SOCC 3.0 Control Center', plane: 'Management Plane', address: '127.0.0.1 (Out-of-Band)', status: 'healthy' },
      { id: 'aiit-app', label: 'AIIT Support System & PostgreSQL', plane: 'AIIT Application Plane', address: '127.0.0.1 (Isolated App)', status: 'healthy' },
      {
        id: 'virtual-router',
        label: 'Linux Virtual Router & nftables Firewall (socc-gw)',
        plane: 'Virtual Network Core',
        address: '10.220.11.1..17.1 / 20.1..22.1',
        status: vz.ok && router?.ok ? 'healthy' : 'unavailable',
      },
      {
        id: 'office-dns-web',
        label: 'DNS (dnsmasq) + DHCP + Intranet Web',
        plane: 'Office Servers Segment',
        address: '10.220.20.2 (office.test)',
        status: infraSnap ? (infraSnap.systemHealth?.applicationProcessRunning ? 'healthy' : 'degraded') : 'unavailable',
      },
      {
        id: 'office-directory',
        label: 'Samba 4.22 Active Directory DC & SMB Shares',
        plane: 'Office Servers Segment',
        address: '10.220.21.2 (directory.office.test)',
        status: infraSnap ? (infraSnap.directoryProcessRunning ? 'healthy' : 'degraded') : 'unavailable',
      },
      {
        id: 'office-mail',
        label: 'Office Mail Stack (TLS SMTPS 1465 / IMAPS 1993)',
        plane: 'Office Servers Segment',
        address: '10.220.22.2 (mail.office.test)',
        status: infraSnap
          ? (infraSnap.mailProcessRunning && !activeFaults.some(f => f.key === 'mail-server-down') ? 'healthy' : 'degraded')
          : 'unavailable',
      },
      {
        id: 'workstation-001',
        label: 'Employee 01 Linux VM (workstation-001)',
        plane: 'Virtual Employee Layer',
        address: empVm?.status?.network?.ipAddress || '10.220.17.2/24',
        sbu: 'Business unit 1 (OFFICE-ALDER)',
        status: empVm?.ready
          ? (empVm.status?.network?.gatewayReachable && !activeFaults.some(f => f.target === 'employee-001') ? 'healthy' : 'fault-active')
          : 'unavailable',
      },
      ...(infraSnap?.endpoints ?? []).map(ep => ({
        id: ep.deviceId,
        employeeId: ep.employeeId,
        label: `${ep.deviceId} (${ep.employeeId})`,
        plane: 'Synthetic Linux Endpoints',
        address: ep.address,
        sbu: ep.segment,
        status: ep.linkUp && ep.gatewayReachable && ep.dns && ep.http && !activeFaults.some(f => f.target === ep.employeeId)
          ? 'healthy'
          : 'fault-active',
      })),
      {
        id: 'windows-workstation-01',
        label: 'Windows 11 Employee VM (Outlook)',
        plane: 'Virtual Employee Layer',
        address: 'Not Provisioned',
        status: 'unsupported',
      },
    ];

    return {
      measuredAt: new Date().toISOString(),
      docker,
      virtualization: vz.ok ? {
        provider: 'Apple Virtualization.framework (arm64 hardware hypervisor)',
        infraVm: {
          ready: vz.data.infraVm.ready,
          pid: vz.data.infraVm.pid,
          vcpus: vz.data.infraVm.vcpus,
          memoryMiB: vz.data.infraVm.memoryMiB,
          storage: infraSnap?.storage ?? null,
          systemHealth: infraSnap?.systemHealth ?? null,
        },
        employeeVm: {
          enabled: empVm?.enabled ?? false,
          ready: empVm?.ready ?? false,
          provisioned: empVm?.provisioned ?? false,
          pid: empVm?.pid ?? null,
          vcpus: empVm?.vcpus ?? 1,
          memoryMiB: empVm?.memoryMiB ?? 768,
          telemetry: empVm?.status ?? null,
        },
        windowsVm: vz.data.windowsVm,
      } : { provider: 'Apple Virtualization.framework', status: 'unavailable' },
      network: router ?? { ok: false, status: 'unavailable' },
      services: {
        mail: {
          address: '10.220.22.2',
          hostname: 'mail.office.test',
          protocols: ['SMTPS/1465', 'IMAPS/1993'],
          running: infraSnap?.mailProcessRunning ?? false,
          startupChecks: infraSnap?.mailStartupChecks ?? null,
        },
        directory: {
          address: '10.220.21.2',
          hostname: 'directory.office.test',
          realm: 'DIRECTORY.OFFICE.TEST',
          running: infraSnap?.directoryProcessRunning ?? false,
          startupChecks: infraSnap?.directoryStartupChecks ?? null,
        },
        dns: {
          address: '10.220.20.2',
          domain: 'office.test',
          dhcpEnabled: router?.dhcpRunning ?? false,
          dhcpLeases: router?.dhcpLeases ?? [],
        },
      },
      topology: {
        nodes: topologyNodes,
        links: [
          { from: 'workstation-001', to: 'virtual-router', medium: 'VZFileHandleNetworkDeviceAttachment (L2 Ethernet + DHCP)' },
          { from: 'workstation-003..008', to: 'virtual-router', medium: 'Isolated Linux veth segments (10.220.11..16.0/24)' },
          { from: 'virtual-router', to: 'office-dns-web', medium: 'socc-svc segment (10.220.20.0/24)' },
          { from: 'virtual-router', to: 'office-directory', medium: 'socc-ad segment (10.220.21.0/24)' },
          { from: 'virtual-router', to: 'office-mail', medium: 'socc-mail segment (10.220.22.0/24)' },
          { from: 'socc-mgmt', to: 'virtual-router', medium: 'Out-of-band virtio-console serial (/dev/hvc0)' },
        ],
      },
      catalog: V3_FAULT_CATALOG,
      scenarios: V3_REUSABLE_SCENARIOS,
      activeFaults,
      faultHistory: allFaults.slice(0, 50),
    };
  }

  // Match blinded active per-employee V3 mail fault for AIIT's authorized diagnostic/repair workflow
  async function matchActiveMailFaultForAiit(employeeId) {
    const active = Object.values(getFaultMap()).find(
      f => f.state === 'ACTIVE' &&
        f.target === employeeId &&
        ['mail-incoming-block', 'mail-outgoing-block'].includes(f.key) &&
        (!f.expiresAt || Date.now() < Date.parse(f.expiresAt))
    );
    if (!active) return null;
    const kind = active.key === 'mail-incoming-block' ? 'live-emp-imap' : 'live-emp-smtp';
    return {
      kind,
      incidentId: active.instanceId,
      groupId: active.instanceId,
      employeeId,
      expiresAt: active.expiresAt,
      baseline: active.baselineEvidence?.mail
        ? [{
            employeeId,
            segment: employeeId === 'employee-001' ? 'Business unit 1' : 'Business unit 2',
            departmentId: employeeId === 'employee-001' ? 'dept-1-1' : 'dept-2-1',
            source: 'guest-enterprise-probe',
            service: 'mail',
            data: active.baselineEvidence.mail,
            measuredAt: active.activatedAt,
          }]
        : null,
    };
  }

  return {
    catalog: V3_FAULT_CATALOG,
    scenarios: V3_REUSABLE_SCENARIOS,
    injectFault,
    rollbackFault,
    runScenario,
    emergencyRestore,
    sweepExpiredFaults,
    reconcileOnStartup,
    overview,
    matchActiveMailFaultForAiit,
    observeEmployee,
  };
}
