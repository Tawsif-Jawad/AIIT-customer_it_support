import { enterpriseEvidence } from './enterprise.mjs';
import { diagnoseScope, recoveryProfiles } from './diagnosis.mjs';

const flags = ['dns','http','application','linkUp','gatewayReachable'];

export function modelEvidence(rows, baselineMs) {
  if (Array.isArray(rows) && rows.length === 1 && rows[0]?.source === 'guest-enterprise-probe') {
    const observed=enterpriseEvidence(rows[0]);
    return observed ? {schemaVersion:1,service:observed.service,measurements:observed.data} : null;
  }
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 6 || !Number.isFinite(baselineMs) || baselineMs < 0) return null;
  if (rows.some(row => !row || flags.some(field => typeof row[field] !== 'boolean') ||
      row.httpMs !== null && (!Number.isFinite(row.httpMs) || row.httpMs < 0))) return null;
  return {
    schemaVersion:1,
    baselineMs,
    measurements:rows.map(row=>({...Object.fromEntries(flags.map(field=>[field,row[field]])),httpMs:row.httpMs})),
  };
}

// This boundary accepts an injected local evaluator for fixture testing. Repair policy stays in SOCC.
export async function evaluateLiveEvidence(rows, baselineMs, localEvaluator) {
  const fallback = {kind:diagnoseScope(rows,baselineMs),source:'deterministic-baseline'};
  const input = modelEvidence(rows,baselineMs);
  if (!localEvaluator || !input) return fallback;
  const signal = AbortSignal.timeout(1000);
  try {
    const aborted = new Promise(resolve=>signal.addEventListener('abort',()=>resolve(null),{once:true}));
    const proposal = await Promise.race([localEvaluator(input,signal),aborted]);
    const profile=proposal && Object.hasOwn(recoveryProfiles,proposal.kind) && recoveryProfiles[proposal.kind];
    const shape=profile?.service ? Object.keys(proposal).length===3 &&
      proposal.operation===profile.action && proposal.runbook===proposal.kind :
      proposal && Object.keys(proposal).length===1;
    if (shape && profile && proposal.kind===fallback.kind) {
      return {kind:proposal.kind,source:'local-fixture'};
    }
  } catch {}
  return fallback;
}
