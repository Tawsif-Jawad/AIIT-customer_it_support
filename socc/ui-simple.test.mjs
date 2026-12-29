import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tr } from './public/i18n.js';
import { V3_FAULT_CATALOG } from './v3/fault-catalog.mjs';
import { PROBLEMS, EFFECTS, PEOPLE, CATEGORIES, AIIT_REPAIRABLE, lifecycle, isCurrent, affects, plainFailure } from './public/simple-model.js';

test('every SOCC 3.0 catalog fault has exactly one plain-language problem, and nothing extra is invented', () => {
  const catalogKeys = V3_FAULT_CATALOG.map(f => f.key).sort();
  assert.deepEqual(Object.keys(PROBLEMS).sort(), catalogKeys);
  for (const [key, p] of Object.entries(PROBLEMS)) {
    assert.ok(CATEGORIES.some(([c]) => c === p.cat), key);
    assert.ok(EFFECTS[key], `effect text for ${key}`);
  }
});

test('wizard scopes match the backend target types', () => {
  const byKey = Object.fromEntries(V3_FAULT_CATALOG.map(f => [f.key, f]));
  const expected = { EMPLOYEE_DEVICE: 'person', EMPLOYEE_VM_ONLY: 'vm', SHARED_SERVICE: 'office', DEPARTMENT_SEGMENT: 'unit', EMPLOYEE_OR_SBU: 'person-or-unit', WINDOWS_VM: 'unsupported' };
  for (const [key, p] of Object.entries(PROBLEMS)) assert.equal(p.scope, expected[byKey[key].supportedTargetType], key);
});

test('AIIT repair/approval is only claimed for faults that have an AIIT runbook', () => {
  const withRunbook = V3_FAULT_CATALOG.filter(f => f.aiitRunbookKind).map(f => f.key).sort();
  assert.deepEqual([...AIIT_REPAIRABLE].sort(), withRunbook);
});

test('employee registry mirrors the fault engine registry', () => {
  const src = readFileSync(new URL('./v3/fault-engine.mjs', import.meta.url), 'utf8');
  const registered = [...src.match(/VALID_EMPLOYEE_TARGETS = new Set\(\[([^\]]+)\]/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  assert.deepEqual(PEOPLE.map(p => p.id), registered);
});

test('lifecycle never reports solved or active without the matching verified backend state', () => {
  for (const state of ['DRAFT', 'VALIDATED', 'INJECTING', 'FAILED', 'UNSUPPORTED', 'ROLLBACK_FAILED', 'RECOVERING']) {
    const lc = lifecycle({ state }, null);
    assert.ok(!['solved', 'restored', 'active', 'investigating'].includes(lc.key), state);
  }
  assert.equal(lifecycle({ state: 'ACTIVE' }, null).label, 'Problem is happening');
  assert.equal(lifecycle({ state: 'RESOLVED', recoveryAttribution: 'AIIT_APPROVAL_ASSISTED_REPAIR' }, null).label, 'Solved by IT Support');
  assert.equal(lifecycle({ state: 'RESOLVED', recoveryAttribution: 'SOCC_OPERATOR_RECOVERY' }, null).label, 'Restored by an operator');
  assert.equal(lifecycle({ state: 'RESOLVED', recoveryAttribution: 'EMERGENCY_OPERATOR_RESTORE' }, null).label, 'Restored by emergency recovery');
  assert.equal(lifecycle({ state: 'ACTIVE', instanceId: 'x' }, { bridge: { liveLab: { requests: [{ incidentId: 'x', ticketId: 't', status: 'AI_HANDLING', stages: { admittedAt: 'a' } }] } } }).label, 'Waiting for approval');
});

test('scope helpers', () => {
  const e1 = PEOPLE[0], e5 = PEOPLE.find(p => p.id === 'employee-005');
  assert.ok(affects({ target: 'sbu-1' }, e1)); assert.ok(!affects({ target: 'sbu-1' }, e5));
  assert.ok(affects({ target: 'office-mail' }, e5)); assert.ok(!affects({ target: 'employee-001' }, e5));
  assert.ok(!isCurrent({ state: 'DRAFT', createdAt: new Date(Date.now() - 600_000).toISOString() }));
  assert.match(plainFailure('Precondition failed: baseline'), /wasn't working normally/);
});

test('all simplified-UI and workstation text has natural Bangla translations', () => {
  const keys = new Set();
  for (const p of Object.values(PROBLEMS)) { keys.add(p.name); keys.add('{who} ' + p.past + '.'); }
  for (const e of Object.values(EFFECTS)) keys.add(e);
  for (const [, l] of CATEGORIES) keys.add(l);
  for (const f of ['index.html', 'workstation.html']) {
    const html = readFileSync(new URL('./public/' + f, import.meta.url), 'utf8');
    for (const m of html.matchAll(/data-t="([^"]+)"/g)) keys.add(m[1].replace(/&amp;/g, '&'));
  }
  for (const k of keys) assert.notEqual(tr('bn', k), k, k);
});
