import { enterpriseEvidence, enterpriseFaults, enterpriseProfiles, healthyEnterprise } from './enterprise.mjs';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { diagnoseScope, healthyScope, recoveryProfiles, scopedEvidence } from './diagnosis.mjs';
import { endpointFaults, endpointIds, incidentIdPattern, labOperations } from './client.mjs';

const kinds = {
  ...enterpriseFaults,
  latency:'latency', 'dns-down':'live-dns', 'dns-repair-test':'live-dns',
  'http-down':'live-http', 'packet-loss':'live-packet', 'packet-repair-test':'live-packet',
  disconnect:'live-link', 'gateway-down':'live-gateway',
};

function grantExpiry(grant, key, scope) {
  if (typeof grant !== 'string' || grant.length > 1024 || !/^[A-Za-z0-9_-]+\.[0-9a-f]{64}$/.test(grant)) return null;
  const [encoded, signature] = grant.split('.');
  const expected = createHmac('sha256',key).update(encoded).digest();
  if (!timingSafeEqual(Buffer.from(signature,'hex'),expected)) return null;
  try {
    const value = JSON.parse(Buffer.from(encoded,'base64url').toString());
    const ttl = value.expiresAt-Date.now();
    if (Object.keys(scope).every(field => value[field] === scope[field]) && Number.isInteger(value.expiresAt) &&
        ttl > 0 && ttl <= 45_000) return value.expiresAt;
  } catch {}
  return null;
}

export function createLiveRecovery({lab, repairToken, grantKey, getState, change, fail, reconcileMs = 30_000, onV3Repaired}) {
  const active = new Set();
  const records = () => getState().liveIncidents ?? {};
  function update(id, apply) {
    change(state => apply(state.liveIncidents[id]));
  }
  function transition(id, status, fields = {}) {
    update(id, record => {
      Object.assign(record.execution, fields, {status});
      record.execution.history.push({status, at:new Date().toISOString()});
    });
  }

  async function snapshot() {
    return lab ? lab() : {status:503,value:{mode:'live-lab',status:'unavailable'}};
  }

  async function readScope(kind, snapshot, employees, delivery) {
    const profile = enterpriseProfiles[kind];
    if (!profile) return scopedEvidence(snapshot.endpoints,employees);
    const response = delivery && profile.service==='mail' ? await lab.deliver(employees[0],delivery) :
      await lab.enterprise(profile.service,employees[0]);
    const evidence = response.status===200 && response.value.epoch===snapshot.epoch && enterpriseEvidence(response.value);
    return evidence ? [evidence] : null;
  }

  function healthy(kind, rows, verifying = false) {
    return enterpriseProfiles[kind] ? healthyEnterprise(rows?.[0],verifying) : healthyScope(rows);
  }

  async function operator(input) {
    const {operation, employeeId = 'employee-003', incidentId} = input;
    if (!labOperations.has(operation) || Object.keys(input).some(key => key !== 'operation' &&
        !(key === 'employeeId' && (endpointFaults.has(operation) || ['account-lockout','smb-permission'].includes(operation)) && endpointIds.has(employeeId)) &&
        !(key === 'incidentId' && operation === 'restore' && incidentIdPattern.test(incidentId)))) fail(400,'Operation denied');
    if (getState().paused && !['restore','emergency-stop'].includes(operation)) fail(409,'SOCC is paused');
    if (!lab) return snapshot();
    const kind = kinds[operation];
    if (!kind) {
      const previous = operation==='emergency-stop' ? await snapshot() : null;
      const result = await lab(operation, incidentId);
      if (operation === 'emergency-stop' && result.status === 200) {
        const readback = await lab(undefined,undefined,true);
        result.value.baselineVerified = readback.status === 200 && readback.value.paused &&
          readback.value.faults.length === 0 && healthyScope(readback.value.endpoints);
        if (result.value.baselineVerified) {
          for (const fault of previous?.value.faults || []) {
            const kind=kinds[fault.kind];
            if (enterpriseProfiles[kind] && !healthy(kind,await readScope(kind,readback.value,fault.affectedEmployees))) {
              result.value.baselineVerified=false;
              break;
            }
          }
        }
        if (!result.value.baselineVerified) return {status:503,value:result.value};
      }
      return result;
    }
    if (Object.keys(records()).length >= 1000) fail(409,'Dedicated live audit capacity reached');
    const before = await snapshot();
    const employees = endpointFaults.has(operation) || enterpriseProfiles[kind] && !enterpriseProfiles[kind].shared
      ? [employeeId] : [...endpointIds];
    if (before.status !== 200) fail(503,'Live baseline unavailable');
    const baseline = await readScope(kind,before.value,employees);
    if (!healthy(kind,baseline) || kind === 'latency' && baseline[0].httpMs >= 75) {
      fail(409,'A healthy scoped baseline is required');
    }
    const id = randomUUID();
    const members = employees.map((employeeId, index) => ({employeeId,id:index === 0 ? id : randomUUID()}));
    const record = {id,kind,members,baseline,epoch:before.value.epoch,createdAt:new Date().toISOString(),
      lifecycle:'requested', tickets:{}};
    change(state => { (state.liveIncidents ??= {})[id] = record; });
    const result = await lab(operation,id,false,{employeeId});
    const fault = result.value.faults?.find(item => item.id === id);
    if (fault) update(id, item => Object.assign(item,{lifecycle:'active',expiresAt:fault.expiresAt}));
    else if (result.status < 500) update(id, item => { if (item.lifecycle === 'requested') item.lifecycle = 'rejected'; });
    return result;
  }

  async function measurements() {
    const result = await snapshot();
    const {endpoints,measuredAt,faults,epoch,paused} = result.value;
    if (result.status === 200) {
      for (const record of Object.values(records())) {
        if (!['requested','active'].includes(record.lifecycle)) continue;
        if (record.v3Managed) {
          const vf = getState().v3Faults?.[record.id];
          if (!vf || vf.state !== 'ACTIVE' || record.epoch !== epoch || (record.expiresAt && Date.now() >= Date.parse(record.expiresAt))) {
            update(record.id, item => {
              item.lifecycle = epoch !== record.epoch ? 'interrupted' : vf?.state === 'EXPIRED' ? 'expired' : 'ended';
              item.endedAt = new Date().toISOString();
            });
          }
          continue;
        }
        const fault = faults.find(item => item.id === record.id);
        const evidence = fault && !record.observed && await readScope(record.kind,result.value,record.members.map(member => member.employeeId));
        if (fault && record.epoch === epoch) {
          const observed = diagnoseScope(evidence,record.baseline[0].httpMs,record.kind) === record.kind;
          if (!record.expiresAt || observed && !record.observed) update(record.id, item => {
            Object.assign(item,{lifecycle:'active',expiresAt:fault.expiresAt});
            if (observed) item.observed = {evidence,measuredAt};
          });
        } else if (record.lifecycle === 'active' || epoch !== record.epoch || Date.now()-Date.parse(record.createdAt) > 15000) {
          update(record.id, item => {
            item.lifecycle = epoch !== record.epoch ? 'interrupted' :
              Date.now() >= Date.parse(item.expiresAt) ? 'expired' : 'ended';
            item.endedAt = new Date().toISOString();
          });
        }
      }
    }

    const candidates = [], receipts = [];
    for (const record of Object.values(records())) {
      if (!record.observed) continue;
      const members = record.members.filter(member => !record.tickets[member.id]);
      if (members.length && !getState().paused && !paused) candidates.push({
        groupId:record.id, members, evidence:record.observed.evidence,
        measuredAt:record.observed.measuredAt, baselineMs:record.baseline[0].httpMs,
        lifecycle:record.lifecycle,expiresAt:record.expiresAt,employeeInitiated:!!record.v3Managed,
      });
      for (const member of record.members) {
        const ticketId = record.tickets[member.id];
        if (ticketId) receipts.push({...member,ticketId,groupId:record.id});
      }
    }
    if (result.status !== 200 && !receipts.length && !candidates.length) return result;
    return {status:200,value:{mode:'live-lab',status:result.status===200?'available':'unavailable',
      source:result.status===200?'guest-probes':undefined,endpoints,measuredAt,candidates,receipts}};
  }

  function proof(record, member) {
    const {action,evidence,target} = recoveryProfiles[record.kind];
    const scope = {incidentId:member.id, groupId:record.id, employeeId:member.employeeId, action,
      target:target.startsWith('employee-') ? member.employeeId+target.replace(/^employee(?:-003)?/,'') : target};
    const execution = record.execution;
    const ticketId = record.tickets[member.id];
    if (!ticketId || !execution?.result) return {...scope,stage:'ready',baselineMs:record.baseline[0].httpMs,expiresAt:record.expiresAt,lifecycle:record.lifecycle};
    return {...scope,stage:'executed',evidence,ticketId,attemptId:execution.attemptId,at:execution.at,
      executionStatus:execution.status,executionOutcome:execution.result.outcome,accepted:execution.result.accepted,
      incidentCleared:execution.result.verified,serviceReachable:execution.result.verified,
      verified:execution.result.verified, scopedProbes:{baseline:record.baseline,before:execution.before,after:execution.result.after},
      baselineMs:record.baseline[0].httpMs??null,observedMs:execution.before[0].httpMs??null,
      recoveredMs:execution.result.after?.[0]?.httpMs ?? null};
  }

  async function reconcile(id, dispatch) {
    if (active.has(id)) return;
    active.add(id);
    try {
      let record = records()[id];
      const execution = record.execution;
      if (execution.result) return;
      const policy = recoveryProfiles[record.kind];
      const authorizationDeadline = Math.min(Date.parse(record.expiresAt),execution.authorizedUntil ?? Date.parse(record.expiresAt));
      if (dispatch && execution.status === 'authorized' && policy.dispatch !== false &&
          !getState().paused && Date.now() < authorizationDeadline) {
        const pre = await lab(undefined,undefined,true);
        const before = pre.status===200 ? await readScope(record.kind,pre.value,record.members.map(member => member.employeeId)) : null;
        const faultPresent = record.v3Managed ? getState().v3Faults?.[id]?.state === 'ACTIVE' : !!pre.value.faults?.some(fault => fault.id === id);
        if (pre.status === 200 && pre.value.epoch === record.epoch && !pre.value.paused &&
            faultPresent &&
            diagnoseScope(before,record.baseline[0].httpMs,record.kind) === record.kind &&
            !getState().paused && Date.now() < authorizationDeadline) {
          transition(id,'running',{before});
          const sent = await lab(policy.action,id,false,{attemptId:execution.attemptId});
          if (sent.status === 200 && sent.value.status === 'acknowledged') transition(id,'verification-pending');
          else if (sent.status === 409 && sent.value.status === 'busy' || sent.status === 429) transition(id,'authorized');
          else transition(id,'outcome-unknown');
        }
      }
      record = records()[id];
      const current = record.execution;
      const ledger = await lab.execution(current.attemptId);
      const readback = await lab(undefined,undefined,true);
      const sameEpoch = readback.value.epoch === record.epoch && ledger.value.epoch === record.epoch;
      const accepted = ledger.status === 200 && ledger.value.status === 'acknowledged' &&
        ledger.value.attemptId === current.attemptId && ledger.value.incidentId === id &&
        ledger.value.action === policy.action;
      const cleared = record.v3Managed ? (accepted && ledger.value.resolution === 'repair') : !readback.value.faults?.some(fault => fault.id === id);
      const witness = accepted && ledger.value.resolution === 'repair' && sameEpoch && cleared;
      const after = readback.status === 200
        ? await readScope(record.kind,readback.value,record.members.map(member => member.employeeId),
                          witness ? current.attemptId : undefined) : null;
      const verified = witness && healthy(record.kind,after,true) &&
        (record.kind !== 'latency' || after[0].httpMs < Math.max(record.baseline[0].httpMs+55,95));
      const timedOut = Date.now() >= Date.parse(current.at)+reconcileMs;
      const expired = Date.now() >= authorizationDeadline;
      const knownFailure = policy.dispatch === false || accepted && sameEpoch && !!after && !cleared;
      const noDispatch = current.status === 'authorized' && (expired || timedOut || getState().paused);
      if (verified || knownFailure || noDispatch || timedOut) {
        const outcome = verified ? 'succeeded' : knownFailure ? 'failed' : noDispatch ? 'timed-out' : 'outcome-unknown';
        if (timedOut && outcome === 'outcome-unknown') {
          transition(id,'timed-out');
          transition(id,'reconciliation-required');
        } else if (!verified) transition(id,outcome);
        transition(id,verified?'succeeded':'referred-to-it',{result:{outcome,accepted,verified,after}});
        if (record.v3Managed && onV3Repaired) {
          onV3Repaired(id, { verified, ticketId: record.tickets[record.members[0].id] ?? null, after });
        }
      } else if (current.status === 'running' || current.status === 'verification-pending' && !sameEpoch) {
        transition(id,'outcome-unknown');
      }
    } finally {
      active.delete(id);
    }
  }

  async function recovery(req, input) {
    if (!lab || !repairToken) fail(409,'Live repair is not enabled');
    const {incidentId, operation, ticketId, grant} = input;
    if (typeof incidentId !== 'string' || !incidentIdPattern.test(incidentId) || !['inspect','execute'].includes(operation) ||
        Object.keys(input).some(key => !['incidentId','operation',...(operation==='execute'?['ticketId','grant']:[])].includes(key))) fail(400,'Invalid recovery request');
    if (operation === 'execute') {
      const supplied = Buffer.from(req.headers['x-socc-live-repair-token'] || '');
      const expected = Buffer.from(repairToken);
      if (supplied.length !== expected.length || !timingSafeEqual(supplied,expected)) fail(403,'Live repair authorization required');
    }
    let record = Object.values(records()).find(item => item.members.some(member => member.id === incidentId));
    if (!record?.observed) fail(404,'Unknown live observation');
    const member = record.members.find(item => item.id === incidentId);
    if (operation === 'execute') {
      if (typeof ticketId !== 'string' || !ticketId.startsWith('ticket-') || !incidentIdPattern.test(ticketId.slice(7))) fail(400,'Invalid AIIT request identity');
      if (record.tickets[member.id] && record.tickets[member.id] !== ticketId ||
          Object.entries(record.tickets).some(([id,ticket]) => id !== member.id && ticket === ticketId)) fail(409,'Repair is bound to another request');
      if (!record.tickets[member.id]) {
        const {target,action} = proof(record,member);
        const authorizedUntil = grantKey
          ? grantExpiry(grant,grantKey,{incidentId,ticketId,target,action,runbookVersion:'1.0.0'})
          : Date.parse(record.expiresAt);
        if (!authorizedUntil) fail(403,'A current ticket authorization is required');
        update(record.id,item => {
          item.tickets[member.id] = ticketId;
          if (!item.execution) {
            const at = new Date().toISOString();
            item.execution = {attemptId:randomUUID(), at, authorizedUntil, authorizedFor:member.id,
              before:item.observed.evidence,status:'authorized',history:[{status:'requested',at},{status:'authorized',at}]};
          }
        });
      }
    }
    record = records()[record.id];
    if (record.tickets[member.id] && !record.execution.result) {
      await reconcile(record.id,operation === 'execute');
      record = records()[record.id];
      if (!record.execution.result) fail(409,'Repair is awaiting independent verification');
    }
    return proof(record,member);
  }

  async function match(service, employeeId, exact) {
    const active = () => Object.values(records()).find(item=>item.lifecycle==='active' &&
      Date.now()<Date.parse(item.expiresAt) && (!exact||item.kind===exact) &&
      (service==='network' ? ['latency','live-dns','live-http'].includes(item.kind) : enterpriseProfiles[item.kind]?.service===service) &&
      item.members.some(member=>member.employeeId===employeeId));
    let record=active();
    if (record && !record.observed) {
      await measurements();
      record=active();
    }
    if (!record?.observed) return null;
    return {kind:record.kind,incidentId:record.members.find(member=>member.employeeId===employeeId).id};
  }

  function history(snapshot) {
    return Object.values(records()).slice(-20).reverse().map(record => ({
      incidentId:record.id,kind:record.kind,employees:record.members.map(member => member.employeeId),
      status:record.execution?.status ?? (snapshot.faults?.some(fault => fault.id === record.id) ? 'awaiting-diagnosis' : record.lifecycle),
    }));
  }
  async function registerV3Incident({ id, kind, employeeId, expiresAt, baselineProbe, observedProbe }) {
    if (!lab) return;
    const snap = await snapshot();
    if (snap.status !== 200) return;
    const record = {
      id,
      kind,
      v3Managed: true,
      members: [{ employeeId, id }],
      baseline: [baselineProbe],
      observed: { evidence: [observedProbe], measuredAt: new Date().toISOString() },
      epoch: snap.value.epoch,
      createdAt: new Date().toISOString(),
      expiresAt,
      lifecycle: 'active',
      tickets: {},
    };
    change(state => { (state.liveIncidents ??= {})[id] = record; });
  }

  return {snapshot,operator,measurements,recovery,history,match,registerV3Incident};
}
