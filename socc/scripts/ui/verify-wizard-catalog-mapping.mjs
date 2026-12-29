#!/usr/bin/env node
// Runs every problem the wizard offers against the REAL fault engine (inject -> verified ACTIVE -> operator restore -> verified RESOLVED)
// using exactly the target the wizard would send. Confirms the plain-language catalog maps to supported backend faults.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PROBLEMS } from '../../public/simple-model.js';
const ROOT = resolve(import.meta.dirname, '../..');
const SOCC = 'http://127.0.0.1:17651';
const token = readFileSync(join(ROOT, 'data/v3-runtime/operator-token'), 'utf8').trim();
async function api(path, body) {
  const headers = { 'X-SOCC-Operator-Token': token };
  if (body) Object.assign(headers, { 'Content-Type': 'application/json', 'X-SOCC-Operator': '1', Origin: SOCC });
  const r = await fetch(SOCC + path, { method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body) });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
const catalog = (await api('/api/v3/overview')).data.catalog;
const rows = [];
for (const [key, p] of Object.entries(PROBLEMS)) {
  const def = catalog.find(c => c.key === key);
  const target = p.scope === 'office' ? def.defaultTarget : p.scope === 'unit' ? 'sbu-1' : p.scope === 'unsupported' ? 'windows-workstation-01' : key === 'account-lock' ? 'employee-003' : 'employee-001';
  const t0 = Date.now();
  const inj = await api('/api/v3/faults', { faultId: def.faultId, target, durationSeconds: Math.min(60, def.maxDurationSeconds) });
  const st = inj.data.fault?.state || inj.data.error;
  let restored = null;
  if (st === 'ACTIVE') { const rb = await api('/api/v3/faults/rollback', { instanceId: inj.data.fault.instanceId }); restored = rb.data.fault?.state; }
  const ok = p.scope === 'unsupported' ? st === 'UNSUPPORTED' : st === 'ACTIVE' && restored === 'RESOLVED';
  rows.push({ plainName: p.name, scope: p.scope, faultId: def.faultId, target, injected: st, restored, ms: Date.now() - t0, verdict: ok ? 'PASS' : 'FAIL' });
  console.log(ok ? 'PASS' : 'FAIL', p.name, '->', def.faultId, target, st, restored ?? '');
}
mkdirSync(join(ROOT, 'docs/socc-3.0/ui-simplification/evidence'), { recursive: true });
writeFileSync(join(ROOT, 'docs/socc-3.0/ui-simplification/evidence/wizard-catalog-mapping.json'), JSON.stringify({ at: new Date().toISOString(), rows }, null, 2));
const fails = rows.filter(r => r.verdict !== 'PASS').length;
console.log(`${rows.length - fails}/${rows.length} passed`);
process.exitCode = fails ? 1 : 0;
