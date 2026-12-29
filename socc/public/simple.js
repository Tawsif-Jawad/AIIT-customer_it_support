// Simplified SOCC screens: Home, Employees, Problems, History, Settings and the
// "Create an IT problem" wizard. Uses only the existing operator-authenticated
// SOCC 3.0 API (/api/v3/*). Renders with textContent only (no HTML injection).
import { tr } from './i18n.js';
import {
  PEOPLE, UNITS, CATEGORIES, PROBLEMS, EFFECTS, AIIT_REPAIRABLE,
  affects, isCurrent, itRequestFor, requestFor, supportStage, lifecycle, plainFailure,
} from './simple-model.js';

const SIMPLE_PAGES = ['home', 'employees', 'problems', 'activity', 'settings', 'new-problem'];
const $ = id => document.getElementById(id);
const lang = () => (localStorage.getItem('socc-language') === 'bn' ? 'bn' : 'en');
const t = (key, vars = {}) => tr(lang(), key).replace(/\{(\w+)\}/g, (_, v) => (vars[v] ?? ''));
const num = n => Number(n).toLocaleString(lang() === 'bn' ? 'bn-BD' : 'en');
const when = d => (d ? new Date(d).toLocaleString(lang() === 'bn' ? 'bn-BD' : 'en', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const token = () => sessionStorage.getItem('socc-operator') || '';
const page = () => location.hash.slice(1) || 'home';

let ov = null;          // last /api/v3/overview payload
let loadError = '';
let busy = false;
let poll = null;
const ui = {
  open: new Set(),      // expanded detail panels
  wizard: { step: 1, target: null, kind: null, key: null, duration: null, result: null, progress: null },
  filters: { who: 'all', cat: 'all', date: '', outcome: 'all' },
};

function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid !== null && kid !== undefined && kid !== false) e.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return e;
}

const ICON = { ok: '✓', warn: '!', bad: '✕', info: '…', muted: '–' };
function chip(label, tone) {
  return h('span', { class: `chip ${tone}` }, h('span', { 'aria-hidden': 'true', class: 'chip-icon', text: ICON[tone] || '•' }), t(label));
}

async function api(path, body) {
  const headers = { 'X-SOCC-Operator-Token': token() };
  if (body !== undefined) { headers['Content-Type'] = 'application/json'; headers['X-SOCC-Operator'] = '1'; }
  const res = await fetch(path, { method: body === undefined ? 'GET' : 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { $('logout')?.click(); throw Object.assign(new Error(data.error || 'Signed out'), { status: 401 }); }
  if (!res.ok && !data.fault) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status, data });
  return Object.assign(data, { httpStatus: res.status });
}

function toast(msg) {
  const box = $('toast'); if (!box) return;
  box.textContent = msg; box.className = 'show';
  clearTimeout(toast.timer); toast.timer = setTimeout(() => { box.className = ''; }, 5000);
}

// ---------- derived data ----------
function faults() { return ov?.faultHistory || []; }
function currentFaults() { return faults().filter(f => isCurrent(f)); }
function problemName(f) { return t(PROBLEMS[f.key]?.name || f.name); }
function whoLabel(target) {
  if (!target) return '';
  if (target.startsWith('employee-')) return t('Employee {n}', { n: target.slice(-2) });
  if (/^sbu-\d$/.test(target)) return t('Business Unit {n}', { n: target.slice(-1) });
  if (/^dept-\d-\d$/.test(target)) return t('Business Unit {u}, Team {d}', { u: target[5], d: target[7] });
  if (target.startsWith('office-')) return t('Whole office');
  if (target.startsWith('windows')) return t('Windows computer (not available)');
  return target;
}
function deptLabel(p) { return t('Business Unit {u}, Team {d}', { u: p.dept[5], d: p.dept[7] }); }

function personMeasure(p) {
  if (!ov) return { reachable: false, healthy: false };
  if (p.ownComputer) {
    const vm = ov.virtualization?.employeeVm; const net = vm?.telemetry?.network;
    const reachable = Boolean(vm?.ready && vm?.telemetry?.ok && net?.linkUp !== false);
    const healthy = reachable && net?.gatewayReachable !== false && net?.dnsResolvedWeb !== false && net?.intranetHttpReachable !== false;
    return { reachable, healthy };
  }
  const ep = (ov.bridge?.liveLab?.endpoints || []).find(e => e.employeeId === p.id);
  if (!ep) return { reachable: false, healthy: false };
  const reachable = ep.linkUp !== false;
  return { reachable, healthy: reachable && ep.gatewayReachable !== false && ep.dns !== false && ep.http !== false && ep.application !== false };
}

function personStatus(p) {
  const mine = currentFaults().filter(f => affects(f, p) && f.state !== 'DRAFT');
  if (mine.length) {
    const beingFixed = mine.some(f => f.state === 'RECOVERING' || (f.state === 'ACTIVE' && ['approval', 'it', 'cto', 'confirm', 'investigating', 'linked'].includes(supportStage(requestFor(f, ov))?.key)));
    return beingFixed ? { key: 'fixing', label: 'Being fixed', tone: 'info', faults: mine } : { key: 'problem', label: 'Having a problem', tone: 'warn', faults: mine };
  }
  const m = personMeasure(p);
  if (!m.reachable) return { key: 'offline', label: 'Offline', tone: 'muted', faults: [] };
  if (!m.healthy) return { key: 'problem', label: 'Having a problem', tone: 'warn', faults: [] };
  return { key: 'ok', label: 'Working normally', tone: 'ok', faults: [] };
}

function servicesOk() {
  if (!ov) return null;
  return Boolean(ov.virtualization?.infraVm?.ready && ov.services?.mail?.running && ov.services?.directory?.running && ov.network?.ok);
}

// ---------- shared pieces ----------
function pageHead(title, intro, ...actions) {
  return h('div', { class: 's-head' }, h('div', {}, h('h2', { text: t(title) }), intro ? h('p', { text: t(intro) }) : null), actions.length ? h('div', { class: 's-actions' }, ...actions) : null);
}
function button(label, onclick, cls = 'secondary', extra = {}) { return h('button', { type: 'button', class: cls, onclick, ...extra }, t(label)); }
function linkButton(label, href, cls = 'btn-link secondary', newTab = false) {
  return h('a', { class: cls, href, target: newTab ? '_blank' : null, rel: newTab ? 'noopener noreferrer' : null }, t(label));
}
function workstationLink(cls = 'btn-link secondary') { return ov && !ov.virtualization?.employeeVm?.ready ? null : linkButton('Open employee workstation', '/workstation', cls, true); }
let v3Enabled = true;
fetch('/health').then(r => r.json()).then(hh => { if (hh && hh.v3Enabled !== true) { v3Enabled = false; if (SIMPLE_PAGES.includes(page()) && page() !== 'settings') location.hash = 'overview'; renderAll(); } }).catch(() => {});
function stateBlock() {
  if (!v3Enabled) return h('div', { class: 's-note', role: 'status' }, t('This copy of SOCC runs the practice simulator only and has no virtual office.'), ' ', linkButton('Open practice simulator', '#overview', 'text-link'));
  if (!token()) return h('div', { class: 's-empty' }, t('Sign in to see your office.'));
  if (loadError && !ov) return h('div', { class: 's-alert bad', role: 'alert' }, t("We couldn't load the office information. Check that SOCC is running, then try again."), ' ', button('Try again', () => load(true)));
  if (!ov) return h('div', { class: 's-empty', role: 'status' }, t('Loading your office…'));
  return null;
}

// ---------- Home ----------
function renderHome() {
  const root = $('home'); const pending = stateBlock();
  const head = pageHead('Office overview', 'See who is working normally and who needs help.');
  if (pending) return root.replaceChildren(head, pending);
  const statuses = PEOPLE.map(p => ({ p, s: personStatus(p) }));
  const okCount = statuses.filter(x => x.s.key === 'ok').length;
  const problemCount = statuses.filter(x => ['problem', 'fixing'].includes(x.s.key)).length;
  const openRequests = currentFaults().filter(f => { const r = requestFor(f, ov); return r && r.status !== 'CLOSED'; }).length;
  const cards = h('div', { class: 's-cards' },
    summaryCard('Total employees', PEOPLE.length, 'Employees in the practice office'),
    summaryCard('Working normally', okCount, 'No problem found', 'ok'),
    summaryCard('Having problems', problemCount, 'Includes problems being fixed', problemCount ? 'warn' : null),
    summaryCard('Active IT requests', openRequests, 'Problems reported to IT Support and not solved yet'));
  const svc = servicesOk();
  const services = h('p', { class: `s-line ${svc ? 'ok' : 'bad'}`, role: 'status' },
    h('span', { 'aria-hidden': 'true', text: svc ? '✓ ' : '✕ ' }),
    t(svc ? 'Office services are running.' : 'Some office services are not running. Technical staff can check Advanced Tools.'));
  const primary = h('div', { class: 's-hero' },
    h('div', {}, h('h3', { text: t('Want to test how IT Support responds?') }), h('p', { text: t('Create a practice problem for an employee, then follow how it gets fixed.') })),
    h('div', { class: 's-actions' }, button('Create an IT problem', () => startWizard(), 'primary big', { id: 'home-create' }), workstationLink()));
  const current = currentFaults();
  const problems = h('section', { class: 's-panel', 'aria-labelledby': 'home-problems-h' },
    h('div', { class: 's-row-head' }, h('h3', { id: 'home-problems-h', text: t('Current problems') }), linkButton('See all problems', '#problems', 'text-link')),
    current.length ? h('ul', { class: 's-list' }, current.slice(0, 4).map(f => problemSummaryRow(f))) : h('p', { class: 's-empty', text: t(PEOPLE.every(p => personStatus(p).key === 'ok') ? 'No problems right now. Everyone is working normally.' : 'No problems have been created right now.') }));
  const people = h('section', { class: 's-panel', 'aria-labelledby': 'home-people-h' },
    h('div', { class: 's-row-head' }, h('h3', { id: 'home-people-h', text: t('Employees') }), linkButton('See all employees', '#employees', 'text-link')),
    employeeTable(statuses));
  root.replaceChildren(head, primary, cards, services, problems, people);
}
function summaryCard(label, value, hint, tone) {
  return h('div', { class: `s-card ${tone || ''}` }, h('span', { class: 's-card-label', text: t(label) }), h('strong', { text: num(value) }), h('small', { text: t(hint) }));
}
function problemSummaryRow(f) {
  const lc = lifecycle(f, ov);
  return h('li', { class: 's-item' }, h('div', {}, h('strong', { text: `${whoLabel(f.target)} — ${problemName(f)}` }), h('small', { text: t('Started {time}', { time: when(f.createdAt) }) })), chip(lc.label, lc.tone));
}

// ---------- Employees ----------
function employeeTable(statuses, withDetails = false) {
  const table = h('table', { class: 's-table' },
    h('caption', { class: 'sr-only', text: t('Employees and their current status') }),
    h('thead', {}, h('tr', {}, ['Employee', 'Department', 'Computer', 'Status', 'Actions'].map(c => h('th', { scope: 'col', text: t(c) })))),
    h('tbody', {}, statuses.map(({ p, s }) => {
      const detailId = `emp-detail-${p.id}`;
      const open = ui.open.has(detailId);
      const rows = [h('tr', {},
        h('th', { scope: 'row', 'data-label': t('Employee') }, whoLabel(p.id)),
        h('td', { 'data-label': t('Department'), text: deptLabel(p) }),
        h('td', { 'data-label': t('Computer'), text: t(p.ownComputer ? 'Own virtual computer' : 'Network test device') }),
        h('td', { 'data-label': t('Status') }, chip(s.label, s.tone)),
        h('td', { 'data-label': t('Actions'), class: 's-cell-actions' },
          p.ownComputer ? workstationLink('btn-link secondary small') : null,
          withDetails ? button(open ? 'Hide details' : 'View details', () => toggle(detailId), 'secondary small', { 'aria-expanded': String(open), 'aria-controls': detailId }) : linkButton('View details', '#employees', 'btn-link secondary small')))];
      if (withDetails && open) rows.push(h('tr', { class: 's-detail-row', id: detailId }, h('td', { colspan: '5' }, employeeDetail(p, s))));
      return rows;
    })));
  return h('div', { class: 's-table-wrap' }, table);
}
function employeeDetail(p, s) {
  const history = faults().filter(f => affects(f, p));
  return h('div', { class: 's-detail' },
    h('p', { text: t(p.ownComputer
      ? 'Employee 01 has their own virtual office computer (Linux) that you can open in the browser.'
      : 'This employee is represented by a small network test device in the virtual office. It has no desktop to open.') }),
    s.faults.length ? h('ul', { class: 's-list' }, s.faults.map(f => problemSummaryRow(f))) : h('p', { text: t(s.key === 'offline' ? 'We could not reach this computer in the last check.' : s.key === 'problem' ? 'Our last check found a connection problem that was not created from SOCC.' : 'No current problems.') }),
    h('p', { class: 'muted', text: t('Problems in history: {n}', { n: num(history.length) }) }),
    h('div', { class: 's-actions' }, button('Create a problem for this employee', () => startWizard({ target: p.id, kind: 'person' }), 'secondary')));
}
function renderEmployees() {
  const root = $('employees'); const pending = stateBlock();
  const head = pageHead('Employees', 'Everyone in the practice office and how their computer is doing.', button('Create an IT problem', () => startWizard(), 'primary'));
  if (pending) return root.replaceChildren(head, pending);
  const note = h('p', { class: 's-note', text: t('Only Employee 01 has their own virtual computer you can open. The other employees use small network test devices.') });
  root.replaceChildren(head, note, h('section', { class: 's-panel' }, employeeTable(PEOPLE.map(p => ({ p, s: personStatus(p) })), true)));
}

// ---------- Problems ----------
function renderProblems() {
  const root = $('problems'); const pending = stateBlock();
  const head = pageHead('Problems', 'Problems happening now and recently solved ones.', button('Create an IT problem', () => startWizard(), 'primary'));
  if (pending) return root.replaceChildren(head, pending);
  const current = currentFaults();
  const ended = faults().filter(f => !isCurrent(f)).slice(0, 12);
  const currentSection = h('section', { class: 's-panel', 'aria-labelledby': 'cur-h' },
    h('h3', { id: 'cur-h', text: t('Happening now') }),
    current.length ? h('ul', { class: 's-list' }, current.map(f => problemCard(f))) : h('p', { class: 's-empty', text: t(PEOPLE.every(p => personStatus(p).key === 'ok') ? 'No problems right now. Everyone is working normally.' : 'No problems have been created right now.') }));
  const endedSection = h('section', { class: 's-panel', 'aria-labelledby': 'end-h' },
    h('div', { class: 's-row-head' }, h('h3', { id: 'end-h', text: t('Recently finished') }), linkButton('Full history', '#activity', 'text-link')),
    ended.length ? h('ul', { class: 's-list' }, ended.map(f => problemCard(f))) : h('p', { class: 's-empty', text: t('Nothing yet.') }));
  const emergency = h('section', { class: 's-panel s-danger-zone', 'aria-labelledby': 'em-h' },
    h('h3', { id: 'em-h', text: t('Emergency recovery') }),
    h('p', { text: t('Use this only if something is stuck. It immediately restores every problem in the virtual office and checks that everything works again. This is an operator action, not an IT Support repair.') }),
    button('Emergency: restore everything', () => confirmEmergency(), 'danger-solid', { id: 'emergency-all', disabled: busy }));
  root.replaceChildren(head, currentSection, endedSection, emergency);
}
function problemCard(f) {
  const lc = lifecycle(f, ov);
  const id = `pr-${f.instanceId}`; const open = ui.open.has(id);
  const req = requestFor(f, ov); const ticket = req?.ticketId; const st = req?.stages || {};
  const stage = supportStage(req);
  const requestText = req ? (req.ticketNumber ? `${req.ticketNumber} · ${t(stage.label)}` : t(stage.label))
    : AIIT_REPAIRABLE.has(f.key) ? t('Not reported by the employee yet') : t('Not tracked for this type of problem');
  const facts = [
    [t('Started'), when(f.createdAt)],
    [t('IT request'), requestText],
    [t('IT approval'), st.approvedAt ? t('Approved {time}', { time: when(st.approvedAt) }) : AIIT_REPAIRABLE.has(f.key) ? t('Needed before IT Support repairs it') : t('Not used for this problem')],
    [t('Escalated'), st.escalatedToCtoAt || req?.status === 'ESCALATED_TO_CTO' ? t('Sent to the CTO') : st.assignedToItAt || f.recoveryAttribution === 'AIIT_REPAIR_UNVERIFIED_ESCALATED' ? t('Sent to IT staff') : t('No')],
  ];
  if (!isCurrent(f)) {
    // Finished problems: keep the card short; full facts stay under View details.
    facts.length = 1;
    if (f.resolvedAt) facts.push([t('Finished'), when(f.resolvedAt)]);
    if (req) facts.push([t('IT request'), requestText]);
  }
  const canRestore = ['ACTIVE', 'ROLLBACK_FAILED'].includes(f.state);
  const touchesEmp01 = affects(f, PEOPLE[0]);
  return h('li', { class: 's-problem' },
    h('div', { class: 's-problem-top' },
      h('div', {}, h('strong', { class: 's-problem-title', text: `${whoLabel(f.target)} — ${problemName(f)}` }),
        h('dl', { class: 's-facts' }, facts.map(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })]))),
      chip(lc.label, lc.tone)),
    h('div', { class: 's-actions' },
      button(open ? 'Hide details' : 'View details', () => toggle(id), 'secondary small', { 'aria-expanded': String(open), 'aria-controls': id }),
      touchesEmp01 && isCurrent(f) ? workstationLink('btn-link secondary small') : null,
      ticket ? linkButton('Open IT request', ov.aiitPortalUrl, 'btn-link secondary small', true) : null,
      canRestore ? button('Restore normal operation', () => confirmRestore(f), 'primary small', { disabled: busy }) : null),
    open ? h('div', { id, class: 's-detail' }, problemDetail(f)) : null);
}
function problemDetail(f) {
  const steps = (f.history || []).map(x => h('li', {}, h('span', { text: when(x.at) }), ' — ', t(stepWords(x.state, f))));
  const failure = ['FAILED', 'UNSUPPORTED', 'ROLLBACK_FAILED'].includes(f.state) ? h('p', { class: 's-alert warn', text: t(plainFailure(f.history?.at(-1)?.detail)) }) : null;
  return h('div', {},
    h('p', { text: EFFECTS[f.key] ? t(EFFECTS[f.key], { who: whoLabel(f.target) }) : '' }), failure,
    AIIT_REPAIRABLE.has(f.key) && isCurrent(f) && !itRequestFor(f, ov) ? h('p', { class: 'muted', text: t('When the employee reports this in Ask AIIT, the IT request appears here automatically.') }) : null,
    h('h4', { text: t('What happened') }), h('ol', { class: 's-steps' }, steps),
    h('details', { class: 's-tech' }, h('summary', { text: t('Technical details') }),
      h('pre', { class: 'v3-mono', text: JSON.stringify({ faultId: f.faultId, instanceId: f.instanceId, state: f.state, target: f.target, injectionPlane: f.injectionPlane, recoveryAttribution: f.recoveryAttribution, itRequest: requestFor(f, ov), history: f.history, activeVerificationEvidence: f.activeVerificationEvidence, recoveryVerificationEvidence: f.recoveryVerificationEvidence }, null, 2) })));
}
function stepWords(state, f) {
  switch (state) {
    case 'DRAFT': return 'Problem requested';
    case 'VALIDATED': return 'Checked that everything was working normally first';
    case 'INJECTING': return 'Creating the problem';
    case 'ACTIVE': return 'Confirmed that the problem is happening';
    case 'RECOVERING': return f.recoveryAttribution === 'AUTOMATIC_TTL_EXPIRY' ? 'Time limit reached, restoring normal operation' : 'Repair started';
    default: return lifecycle({ ...f, state }, ov).label;
  }
}
function confirmDialog({ title, body, confirm, danger }) {
  return new Promise(resolve => {
    const d = h('dialog', { class: 's-dialog', 'aria-labelledby': 's-dialog-title' },
      h('h2', { id: 's-dialog-title', text: t(title) }), h('p', { text: body }),
      h('div', { class: 's-actions' },
        button('Cancel', () => { d.close(); resolve(false); }, 'secondary'),
        button(confirm, () => { d.close(); resolve(true); }, danger ? 'danger-solid' : 'primary')));
    d.addEventListener('close', () => { d.remove(); resolve(false); });
    document.body.append(d); d.showModal();
  });
}
async function confirmRestore(f) {
  const ok = await confirmDialog({ title: 'Restore normal operation?', body: t('{who} — {problem}. SOCC will undo this problem and check that everything works again. This is recorded as an operator restore, not an IT Support repair.', { who: whoLabel(f.target), problem: problemName(f) }), confirm: 'Restore normal operation' });
  if (!ok) return;
  busy = true; renderAll();
  try {
    const r = await api('/api/v3/faults/rollback', { instanceId: f.instanceId });
    toast(t(r.fault?.state === 'RESOLVED' ? 'Normal operation restored and confirmed.' : 'Restore was attempted but could not be confirmed. It needs attention.'));
  } catch (e) { if (e.status !== 401) toast(t("We couldn't restore it. Try again or use emergency recovery.")); }
  finally { busy = false; await load(true); }
}
async function confirmEmergency() {
  const ok = await confirmDialog({ title: 'Restore everything now?', body: t('Every problem in the virtual office will be undone immediately and checked. History is kept. Only use this if something is stuck.'), confirm: 'Emergency: restore everything', danger: true });
  if (!ok) return;
  busy = true; renderAll();
  try {
    const r = await api('/api/v3/emergency-restore', { confirm: 'EMERGENCY_RESTORE' });
    const unresolved = r.unresolvedFailures?.length || 0;
    toast(unresolved ? t('Emergency recovery finished, but {n} item(s) still need attention.', { n: num(unresolved) }) : t('Emergency recovery finished. Everything was restored and checked.'));
  } catch (e) { if (e.status !== 401) toast(t('Emergency recovery could not finish. Technical staff should check Advanced Tools.')); }
  finally { busy = false; await load(true); }
}
function toggle(id) { ui.open.has(id) ? ui.open.delete(id) : ui.open.add(id); renderAll(); }

// ---------- History ----------
function activityRows() {
  const rows = [];
  for (const f of faults()) {
    const who = whoLabel(f.target); const prob = problemName(f);
    const past = PROBLEMS[f.key]?.past;
    for (const x of f.history || []) {
      let text = null;
      if (x.state === 'DRAFT') text = t('Problem created for {who}: {problem}.', { who, problem: prob });
      else if (x.state === 'ACTIVE') text = past ? t('{who} ' + past + '.', { who }) : t('Confirmed: {who} — {problem}.', { who, problem: prob });
      else if (x.state === 'RECOVERING') text = f.recoveryAttribution === 'AUTOMATIC_TTL_EXPIRY' ? t('Time limit reached. Restoring normal operation.') : f.recoveryAttribution === 'EMERGENCY_OPERATOR_RESTORE' ? t('Emergency recovery started.') : f.recoveryAttribution?.startsWith('AIIT_') ? t('Repair started.') : t('An operator started restoring normal operation.');
      else if (x.state === 'RESOLVED') text = f.recoveryAttribution === 'AIIT_APPROVAL_ASSISTED_REPAIR' ? t('IT Support repaired the problem after IT approval. Confirmed working again.') : f.recoveryAttribution === 'EMERGENCY_OPERATOR_RESTORE' ? t('Emergency recovery restored normal operation. Confirmed working again.') : t('An operator restored normal operation. Confirmed working again.');
      else if (x.state === 'EXPIRED') text = t('The problem ended automatically after its time limit. Confirmed working again.');
      else if (x.state === 'FAILED') text = t('The problem could not be created.') + ' ' + t(plainFailure(x.detail));
      else if (x.state === 'UNSUPPORTED') text = t('This problem is not supported in this office (it needs a Windows computer).');
      else if (x.state === 'ROLLBACK_FAILED') text = t('Restoring normal operation could not be confirmed. It needs attention.');
      if (text) rows.push({ at: x.at, text, f, outcome: outcomeOf(f) });
    }
    const st = requestFor(f, ov)?.stages || {};
    const add = (at, text) => { if (at) rows.push({ at, text, f, outcome: outcomeOf(f) }); };
    add(st.reportedAt, t('{who} reported the problem to IT Support.', { who }));
    add(st.approvedAt, t('IT approved the proposed repair.'));
    add(st.assignedToItAt, t('The request was sent to IT Support staff.'));
    add(st.escalatedToCtoAt, t('The request was sent to the CTO.'));
    if (st.repairCheckedAt) add(st.repairCheckedAt, st.repairVerified ? t('IT Support checked the repair: working again.') : t("IT Support's repair check did not confirm it was working."));
    add(st.closedAt, t('The IT request was closed.'));
  }
  return rows.sort((a, b) => String(b.at).localeCompare(String(a.at)));
}
function outcomeOf(f) {
  if (isCurrent(f)) return 'open';
  if (['RESOLVED', 'EXPIRED'].includes(f.state)) return 'solved';
  return 'failed';
}
function renderActivity() {
  const root = $('activity'); const pending = stateBlock();
  const head = pageHead('History', 'What happened in the office, in plain words.', linkButton('Technical audit records', '#v3-office', 'btn-link secondary'));
  if (pending) return root.replaceChildren(head, pending);
  const F = ui.filters;
  const sel = (id, label, value, options, onchange) => h('label', { for: id }, h('span', { text: t(label) }),
    h('select', { id, onchange: e => { onchange(e.target.value); renderActivity(); document.getElementById(id)?.focus(); } }, options.map(([v, l]) => { const o = h('option', { value: v, text: l }); if (v === value) o.selected = true; return o; })));
  const whoOptions = [['all', t('Everyone')], ...PEOPLE.map(p => [p.id, whoLabel(p.id)]), ...UNITS.map(u => [u, whoLabel(u)]), ['office', t('Whole office')]];
  const filters = h('div', { class: 's-filters' },
    sel('f-who', 'Employee or department', F.who, whoOptions, v => { F.who = v; }),
    sel('f-cat', 'Problem type', F.cat, [['all', t('All types')], ...CATEGORIES.map(([k, l]) => [k, t(l)])], v => { F.cat = v; }),
    h('label', { for: 'f-date' }, h('span', { text: t('Date') }), h('input', { id: 'f-date', type: 'date', value: F.date, onchange: e => { F.date = e.target.value; renderActivity(); document.getElementById('f-date')?.focus(); } })),
    sel('f-out', 'Outcome', F.outcome, [['all', t('All outcomes')], ['solved', t('Solved')], ['open', t('Still happening')], ['failed', t('Not created or needs attention')]], v => { F.outcome = v; }));
  const rows = activityRows().filter(r => {
    const p = PEOPLE.find(x => x.id === F.who);
    if (F.who !== 'all') {
      if (p && !affects(r.f, p)) return false;
      if (UNITS.includes(F.who) && !(r.f.target === F.who || PEOPLE.some(x => x.unit === F.who && r.f.target === x.id))) return false;
      if (F.who === 'office' && !String(r.f.target).startsWith('office-')) return false;
    }
    if (F.cat !== 'all' && PROBLEMS[r.f.key]?.cat !== F.cat) return false;
    if (F.date && !String(r.at).startsWith(F.date) && new Date(r.at).toLocaleDateString('en-CA') !== F.date) return false;
    if (F.outcome !== 'all' && r.outcome !== F.outcome) return false;
    return true;
  }).slice(0, 200);
  const list = rows.length ? h('ol', { class: 's-timeline' }, rows.map(r => h('li', {},
    h('time', { datetime: r.at, text: when(r.at) }),
    h('span', { text: r.text })))) : h('p', { class: 's-empty', text: t('No activity matches these filters.') });
  root.replaceChildren(head, h('section', { class: 's-panel' }, filters, h('p', { class: 'muted', role: 'status', text: t('Showing {n} entries', { n: num(rows.length) }) }), list));
}

// ---------- Settings ----------
function renderSettings() {
  const root = $('settings');
  const langSel = h('select', { id: 'settings-lang', onchange: e => { const l = $('lang'); l.value = e.target.value; l.dispatchEvent(new Event('change')); } },
    h('option', { value: 'en', text: 'English' }), h('option', { value: 'bn', text: 'বাংলা' }));
  langSel.value = lang();
  const svc = servicesOk();
  root.replaceChildren(
    pageHead('Settings', 'Language, sign-out and tools for technical staff.'),
    h('section', { class: 's-panel' }, h('h3', { text: t('Language') }), h('label', { for: 'settings-lang' }, h('span', { text: t('Show the office in') }), langSel)),
    h('section', { class: 's-panel' }, h('h3', { text: t('Your session') }),
      h('p', { text: t('You are signed in as an operator. Sign out when you leave this computer.') }),
      button('Sign out', () => $('logout').click(), 'secondary')),
    h('section', { class: 's-panel' }, h('h3', { text: t('Connected systems') }),
      h('ul', { class: 's-plain' },
        h('li', {}, chip(svc === null ? 'Checking…' : svc ? 'Running' : 'Not running', svc ? 'ok' : 'warn'), ' ', t('Virtual office')),
        h('li', {}, chip(ov?.bridge?.state === 'connected' ? 'Connected' : 'Not connected', ov?.bridge?.state === 'connected' ? 'ok' : 'warn'), ' ', t('Link to IT Support (AIIT)'))),
      ov?.aiitPortalUrl ? linkButton('Open IT Support portal (AIIT)', ov.aiitPortalUrl, 'btn-link secondary', true) : null),
    h('section', { class: 's-panel' }, h('h3', { text: t('Advanced Tools') }),
      h('p', { text: t('For developers and system administrators: network map, virtual machines, addresses, raw logs, recovery journals and the original practice simulator. Nothing was removed — it is all here.') }),
      h('div', { class: 's-actions' }, linkButton('Open infrastructure console', '#v3-office', 'btn-link secondary'), linkButton('Open practice simulator', '#overview', 'btn-link secondary'), linkButton('Help & integration', '#help', 'btn-link secondary'))),
    h('section', { class: 's-panel' }, h('h3', { text: t('How to run a test') }), h('ol', { class: 's-steps' },
      ['Click Create an IT problem and choose an employee.', 'Choose what goes wrong and confirm.', 'Wait until SOCC confirms the problem is happening.', 'Open the employee workstation and see the problem as the employee would.', 'Click Get IT Support and report it in Ask AIIT.', 'Follow the IT approval steps in AIIT, then check that it works again.', 'See the finished problem in History.'].map(s => h('li', { text: t(s) })))));
}

// ---------- Wizard ----------
function startWizard(pre = {}) {
  ui.wizard = { step: pre.target ? 2 : 1, target: pre.target || null, kind: pre.kind || null, key: null, duration: null, result: null, progress: null };
  if (location.hash !== '#new-problem') location.hash = 'new-problem'; else renderWizard();
}
function catalogDef(key) { return (ov?.catalog || []).find(c => c.key === key); }
function problemAllowed(key, kind, target) {
  const p = PROBLEMS[key]; const def = catalogDef(key);
  if (!def) return { ok: false, why: 'Not available in this office.' };
  if (p.scope === 'unsupported') return { ok: false, why: 'Needs a Windows computer, which this office does not have.' };
  if (p.scope === 'office') return kind === 'office' ? { ok: true } : { ok: false, why: 'Affects the whole office. Choose "Whole office" in step 1.' };
  if (kind === 'office') return { ok: false, why: 'Choose an employee or business unit in step 1.' };
  if (p.scope === 'vm') return target === 'employee-001' ? { ok: true } : { ok: false, why: 'Only Employee 01 has their own virtual computer.' };
  if (p.scope === 'unit') return kind === 'unit' ? { ok: true } : { ok: false, why: 'Choose a business unit in step 1.' };
  if (p.scope === 'person') return kind === 'person' ? { ok: true } : { ok: false, why: 'Choose one employee in step 1.' };
  if (p.scope === 'person-or-unit') return { ok: true };
  return { ok: false, why: 'Not available in this office.' };
}
function stepper(step) {
  const names = ['Who has the problem?', 'What is the problem?', 'Confirm'];
  return h('ol', { class: 's-stepper', 'aria-label': t('Steps') }, names.map((n, i) => h('li', { class: i + 1 === step ? 'current' : i + 1 < step ? 'done' : '', 'aria-current': i + 1 === step ? 'step' : null }, h('span', { class: 'n', text: num(i + 1) }), t(n))));
}
function renderWizard() {
  const root = $('new-problem'); const W = ui.wizard; const pending = stateBlock();
  const head = pageHead('Create an IT problem', 'Three short steps. No technical settings needed.');
  if (pending) return root.replaceChildren(head, pending);
  if (W.result || W.progress) return root.replaceChildren(head, wizardOutcome());
  const body = W.step === 1 ? wizardWho() : W.step === 2 ? wizardWhat() : wizardConfirm();
  const focusId = document.activeElement?.id;
  root.replaceChildren(head, stepper(W.step), body);
  if (W.focusedStep !== W.step) { W.focusedStep = W.step; root.querySelector('h3')?.focus(); }
  else if (focusId && document.getElementById(focusId)) document.getElementById(focusId).focus();
}
function choice(name, value, checked, title, sub, chipEl, disabled, onpick) {
  const id = `${name}-${value}`;
  return h('label', { class: `s-choice${checked ? ' selected' : ''}${disabled ? ' disabled' : ''}`, for: id },
    h('input', { type: 'radio', name, id, value, checked, disabled, onchange: () => onpick() }),
    h('span', { class: 's-choice-text' }, h('strong', { text: title }), sub ? h('small', { text: sub }) : null), chipEl || null);
}
function wizardWho() {
  const W = ui.wizard;
  const pick = (target, kind) => { W.target = target; W.kind = kind; if (W.key && !problemAllowed(W.key, kind, target).ok) W.key = null; renderWizard(); };
  const people = h('fieldset', { class: 's-choices' }, h('legend', { text: t('One employee') }),
    PEOPLE.map(p => { const s = personStatus(p); return choice('who', p.id, W.target === p.id, whoLabel(p.id), `${deptLabel(p)} · ${t(p.ownComputer ? 'Own virtual computer' : 'Network test device')}`, chip(s.label, s.tone), false, () => pick(p.id, 'person')); }));
  const units = h('fieldset', { class: 's-choices' }, h('legend', { text: t('A business unit') }),
    UNITS.map(u => choice('who', u, W.target === u, whoLabel(u), t('{n} employees', { n: num(PEOPLE.filter(p => p.unit === u).length) }), null, false, () => pick(u, 'unit'))));
  const office = h('fieldset', { class: 's-choices' }, h('legend', { text: t('Everyone') }),
    choice('who', 'office', W.kind === 'office', t('Whole office'), t('For shared services such as email, files or the office website'), null, false, () => pick('office', 'office')));
  return h('section', { class: 's-panel' }, h('h3', { tabindex: '-1', text: t('Who has the problem?') }), people, units, office,
    h('div', { class: 's-wizard-nav' }, linkButton('Cancel', '#home', 'btn-link secondary'), button('Next', () => { W.step = 2; renderWizard(); }, 'primary', { disabled: !W.target })));
}
function wizardWhat() {
  const W = ui.wizard;
  const groups = CATEGORIES.map(([cat, label]) => {
    const keys = Object.keys(PROBLEMS).filter(k => PROBLEMS[k].cat === cat);
    const items = keys.map(k => { const a = problemAllowed(k, W.kind, W.target); return choice('what', k, W.key === k, t(PROBLEMS[k].name), a.ok ? null : t(a.why), null, !a.ok, () => { W.key = k; W.duration = catalogDef(k)?.defaultDurationSeconds; renderWizard(); }); });
    return h('fieldset', { class: 's-choices' }, h('legend', { text: t(label) }), items);
  });
  return h('section', { class: 's-panel' }, h('h3', { tabindex: '-1', text: t('What is the problem for {who}?', { who: whoLabel(W.kind === 'office' ? 'office-' : W.target) }) }),
    h('p', { class: 'muted', text: t('Grey options cannot be created for your choice. The reason is shown under each one.') }), groups,
    h('div', { class: 's-wizard-nav' }, button('Back', () => { W.step = 1; renderWizard(); }, 'secondary'), button('Next', () => { W.step = 3; renderWizard(); }, 'primary', { disabled: !W.key })));
}
function resolvedTarget() {
  const W = ui.wizard; const def = catalogDef(W.key);
  return W.kind === 'office' ? def?.defaultTarget : W.target;
}
function wizardConfirm() {
  const W = ui.wizard; const def = catalogDef(W.key);
  const who = whoLabel(W.kind === 'office' ? 'office-' : W.target);
  const minutes = Math.round((W.duration || def.defaultDurationSeconds) / 60 * 10) / 10;
  const dur = h('input', { id: 'wiz-duration', type: 'number', min: '1', max: String(Math.floor(def.maxDurationSeconds / 60 * 10) / 10), step: '0.5', value: String(minutes), 'aria-describedby': 'wiz-duration-help',
    onchange: e => { const v = Math.round(Number(e.target.value) * 60); W.duration = Math.max(15, Math.min(def.maxDurationSeconds, Number.isFinite(v) && v > 0 ? v : def.defaultDurationSeconds)); renderWizard(); } });
  return h('section', { class: 's-panel' }, h('h3', { tabindex: '-1', text: t('Check and confirm') }),
    h('div', { class: 's-summary' }, h('strong', { text: `${who} — ${t(PROBLEMS[W.key].name)}` }), h('p', { text: t(EFFECTS[W.key], { who }) }),
      h('p', { text: t('It ends automatically after {m} minutes if nobody fixes it sooner.', { m: num(minutes) }) })),
    h('details', { class: 's-tech' }, h('summary', { text: t('Advanced options') }),
      h('label', { for: 'wiz-duration' }, h('span', { text: t('How long it lasts at most (minutes)') }), dur),
      h('p', { id: 'wiz-duration-help', class: 'muted', text: t('Between 0.25 and {max} minutes for this problem.', { max: num(def.maxDurationSeconds / 60) }) }),
      h('pre', { class: 'v3-mono', text: JSON.stringify({ faultId: def.faultId, target: resolvedTarget(), durationSeconds: W.duration || def.defaultDurationSeconds, scope: def.scopeAndImpact, riskClassification: def.riskClassification, expectedSymptoms: def.expectedSymptoms }, null, 2) })),
    h('div', { class: 's-wizard-nav' }, button('Back', () => { W.step = 2; renderWizard(); }, 'secondary'), button('Create problem', () => submitWizard(), 'primary big', { id: 'wiz-create', disabled: busy || !ov?.virtualization?.infraVm?.ready })));
}
const PROGRESS = [['creating', 'Creating problem'], ['checking', 'Checking that the problem is happening'], ['active', 'Problem is happening']];
async function submitWizard() {
  const W = ui.wizard; const def = catalogDef(W.key); const started = new Date().toISOString();
  const target = resolvedTarget();
  W.progress = 'creating'; busy = true; renderWizard();
  // While the request runs, watch the real record so each step reflects backend state.
  const watcher = setInterval(async () => {
    try {
      const o = await api('/api/v3/overview'); ov = o;
      const rec = (o.faultHistory || []).find(f => f.faultId === def.faultId && f.target === target && f.createdAt >= started);
      if (rec && ['VALIDATED', 'INJECTING'].includes(rec.state) && W.progress === 'creating') { W.progress = 'checking'; renderWizard(); }
    } catch {}
  }, 1500);
  try {
    const r = await api('/api/v3/faults', { faultId: def.faultId, target, durationSeconds: W.duration || def.defaultDurationSeconds });
    W.result = { fault: r.fault };
  } catch (e) {
    W.result = { error: e.data?.error || e.message, fault: e.data?.fault };
  } finally {
    clearInterval(watcher); W.progress = null; busy = false;
    await load(true);
    renderWizard();
    $('wiz-outcome')?.focus();
  }
}
function wizardOutcome() {
  const W = ui.wizard; const f = W.result?.fault;
  if (W.progress) {
    const idx = PROGRESS.findIndex(([k]) => k === W.progress);
    return h('section', { class: 's-panel', 'aria-busy': 'true' }, h('h3', { text: t('Please wait…') }),
      h('ol', { class: 's-progress', 'aria-live': 'polite' }, PROGRESS.map(([k, l], i) => h('li', { class: i < idx ? 'done' : i === idx ? 'current' : '' }, h('span', { 'aria-hidden': 'true', text: i < idx ? '✓' : i === idx ? '…' : '○' }), ' ', t(l)))),
      h('p', { class: 'muted', text: t('SOCC only says the problem is happening after an independent check confirms it. This usually takes 5–20 seconds.') }));
  }
  const ok = f?.state === 'ACTIVE';
  const who = whoLabel(f?.target || ui.wizard.target);
  const reason = ok ? null : (f?.state === 'UNSUPPORTED' ? 'This problem needs a Windows computer, which this practice office does not have.' : plainFailure(f?.history?.at(-1)?.detail || W.result?.error));
  return h('section', { class: 's-panel' },
    h('h3', { id: 'wiz-outcome', tabindex: '-1', class: ok ? 'ok-text' : 'bad-text', text: t(ok ? 'Problem is happening' : 'Unable to create problem') }),
    ok ? h('p', { text: t('Confirmed by an independent check: {who} — {problem}.', { who, problem: t(PROBLEMS[f.key]?.name || f.name) }) }) : h('p', { role: 'alert', text: t(reason) }),
    ok ? h('ol', { class: 's-steps' }, [
      PEOPLE[0] && affects(f, PEOPLE[0]) ? 'Open the employee workstation to see the problem as Employee 01 would.' : 'This employee has no desktop to open. Follow the problem on the Problems page.',
      'The employee can report it with Get IT Support. IT Support then investigates and asks for IT approval.',
      'Follow progress on the Problems page.'].map(s => h('li', { text: t(s) }))) : null,
    f ? h('details', { class: 's-tech' }, h('summary', { text: t('Technical details') }), h('pre', { class: 'v3-mono', text: JSON.stringify({ faultId: f.faultId, instanceId: f.instanceId, state: f.state, target: f.target, history: f.history, error: W.result?.error }, null, 2) })) : W.result?.error ? h('details', { class: 's-tech' }, h('summary', { text: t('Technical details') }), h('pre', { class: 'v3-mono', text: W.result.error })) : null,
    h('div', { class: 's-actions' },
      ok && affects(f, PEOPLE[0]) ? workstationLink('btn-link primary') : null,
      linkButton('Go to Problems', '#problems', 'btn-link secondary'),
      button(ok ? 'Create another problem' : 'Try again', () => startWizard(ok ? {} : { target: ui.wizard.target, kind: ui.wizard.kind }), 'secondary')));
}

// ---------- loading & routing ----------
function focusKey() {
  const a = document.activeElement;
  if (!a || a === document.body || !a.closest('[data-view]')) return null;
  const same = [...a.closest('[data-view]').querySelectorAll(a.tagName)].filter(x => x.textContent === a.textContent);
  return { id: a.id, tag: a.tagName, text: a.textContent, nth: same.indexOf(a) };
}
function restoreFocus(k) {
  if (!k) return;
  const root = document.getElementById(page());
  const el = (k.id && document.getElementById(k.id)) || [...(root?.querySelectorAll(k.tag) || [])].filter(x => x.textContent === k.text)[Math.max(0, k.nth)];
  if (el && el !== document.activeElement) el.focus({ preventScroll: true });
}
let lastSig = '';
function signature() {
  if (!ov) return 'none:' + String(loadError);
  return JSON.stringify([
    faults().map(f => [f.instanceId, f.state, f.recoveryAttribution, requestFor(f, ov)]),
    PEOPLE.map(p => personMeasure(p)), servicesOk(), ov.bridge?.state, ov.virtualization?.infraVm?.ready, ov.virtualization?.employeeVm?.ready, loadError,
  ]);
}
// One plain banner when the office (or SOCC itself) is not answering, so stale
// or missing data is never shown as healthy.
function officeBanner() {
  if (!token() || !v3Enabled) return null;
  if (loadError && ov) return h('div', { class: 's-alert bad s-banner', role: 'alert' }, h('strong', { text: t("We can't reach the Office Control Center right now.") }), ' ', t('The information below may be out of date. We will keep trying.'));
  if (!ov) return null;
  const infra = ov.virtualization?.infraVm?.ready;
  const emp = ov.virtualization?.employeeVm?.ready;
  if (!infra) return h('div', { class: 's-alert bad s-banner', role: 'alert' }, h('strong', { text: t('The virtual office is not responding.') }), ' ', t('Email, files and websites are unavailable for everyone, and new problems cannot be created. Technical staff can restart the office (see the testing guide).'));
  if (!emp) return h('div', { class: 's-alert warn s-banner', role: 'status' }, h('strong', { text: t("Employee 01's computer is not responding.") }), ' ', t('Their workstation cannot be opened right now. Other employees are not affected.'));
  return null;
}
function renderAll() {
  const k = focusKey();
  renderPage();
  const banner = officeBanner();
  if (banner) document.getElementById(page())?.prepend(banner);
  restoreFocus(k);
}
function renderPage() {
  const p = page();
  if (p === 'home') renderHome();
  else if (p === 'employees') renderEmployees();
  else if (p === 'problems') renderProblems();
  else if (p === 'activity') renderActivity();
  else if (p === 'settings') renderSettings();
  else if (p === 'new-problem') renderWizard();
}
async function load(force = false) {
  if (!token()) { ov = null; renderAll(); return; }
  if (!SIMPLE_PAGES.includes(page()) && !force) return;
  if (busy && !force) return;
  try { ov = await api('/api/v3/overview'); loadError = ''; }
  catch (e) { if (e.status === 401) return; loadError = e.message || 'unavailable'; }
  // Don't redraw the wizard's form under the user's hands while they choose,
  // and only redraw other pages when what they show has actually changed.
  if (page() === 'new-problem' && !force && !ui.wizard.progress) return;
  const sig = signature();
  if (!force && sig === lastSig) return;
  lastSig = sig;
  renderAll();
}
window.addEventListener('hashchange', () => {
  if (page() === 'new-problem' && ui.wizard.result && !ui.wizard.progress) ui.wizard = { step: 1, target: null, kind: null, key: null, duration: null, result: null, progress: null };
  if (SIMPLE_PAGES.includes(page())) { renderAll(); load(); }
});
// Chromium moves the keyboard "starting point" into content that was re-rendered,
// so the first Tab would skip the skip-link. Put it back at the top of the page.
function resetTabStart() {
  if (document.activeElement && document.activeElement !== document.body) return;
  const m = document.createElement('span'); m.tabIndex = -1;
  document.body.prepend(m); m.focus({ preventScroll: true }); m.blur(); m.remove();
}
window.addEventListener('socc-auth', e => {
  clearInterval(poll);
  if (e.detail?.loggedIn) { load(true).then(resetTabStart); poll = setInterval(() => { if (!document.hidden) load(); }, 6000); }
  else { ov = null; renderAll(); }
});
document.getElementById('lang')?.addEventListener('change', () => setTimeout(renderAll, 0));
renderAll();
export { startWizard };
