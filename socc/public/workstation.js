// Employee 01 virtual office computer (browser front end for the real Linux VM).
// Every action calls the existing /api/employee-workstation endpoint, which runs the
// operation INSIDE the employee VM. Nothing here pretends success: results shown
// are the VM's actual results. No SOCC operator controls or tokens are used here.
import { tr } from './i18n.js';

const $ = id => document.getElementById(id);
const lang = () => (localStorage.getItem('socc-language') === 'bn' ? 'bn' : 'en');
const t = (key, vars = {}) => tr(lang(), key).replace(/\{(\w+)\}/g, (_, v) => (vars[v] ?? ''));
const when = d => { const x = new Date(d); return Number.isNaN(x.getTime()) ? String(d || '') : x.toLocaleString(lang() === 'bn' ? 'bn-BD' : 'en', { dateStyle: 'medium', timeStyle: 'short' }); };
const num = n => Number(n).toLocaleString(lang() === 'bn' ? 'bn-BD' : 'en');

const COLLEAGUES = [
  ['employee-003@office.test', 'Employee 03'], ['employee-004@office.test', 'Employee 04'],
  ['employee-005@office.test', 'Employee 05'], ['employee-006@office.test', 'Employee 06'],
  ['employee-007@office.test', 'Employee 07'], ['employee-008@office.test', 'Employee 08'],
  ['employee-001@office.test', 'Myself (Employee 01)'],
];
// White outline icons (Lucide-style paths, ISC licence), drawn as inline SVG; no emoji.
const ICONS = {
  mail: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/><path d="M2 10h20"/>',
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  sheet: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M3 15h18"/><path d="M12 3v18"/>',
  monitor: '<rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/>',
  headset: '<path d="M3 11h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5Zm0 0a9 9 0 1 1 18 0m0 0v5a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3Z"/><path d="M21 16v2a4 4 0 0 1-4 4h-5"/>',
  grid: '<circle cx="7" cy="7" r="3"/><circle cx="17" cy="7" r="3"/><circle cx="7" cy="17" r="3"/><circle cx="17" cy="17" r="3"/>',
  wifi: '<path d="M12 20h.01"/><path d="M2 8.82a15 15 0 0 1 20 0"/><path d="M5 12.859a10 10 0 0 1 14 0"/><path d="M8.5 16.429a5 5 0 0 1 7 0"/>',
  wifiOff: '<path d="M12 20h.01"/><path d="M8.5 16.429a5 5 0 0 1 7 0"/><path d="M5 12.859a10 10 0 0 1 5.17-2.69"/><path d="M19 12.859a10 10 0 0 0-2.007-1.523"/><path d="M2 8.82a15 15 0 0 1 4.177-2.643"/><path d="M22 8.82a15 15 0 0 0-11.288-3.764"/><path d="m2 2 20 20"/>',
  back: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  compose: '<path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.4 2.6a1 1 0 0 1 3 3L12.4 14.6a2 2 0 0 1-.85.5l-2.87.84a.5.5 0 0 1-.62-.62l.84-2.87a2 2 0 0 1 .5-.85z"/>',
  inbox: '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  send: '<path d="M14.5 21.7a.5.5 0 0 0 .94-.03l6.5-19a.5.5 0 0 0-.64-.64l-19 6.5a.5.5 0 0 0-.02.94l7.93 3.18a2 2 0 0 1 1.11 1.11z"/><path d="m21.85 2.15-10.94 10.94"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
  activity: '<path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2"/>',
};
function icon(name, size = 24, extraClass = '') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false', class: 'wsx-ico ' + extraClass })) svg.setAttribute(k, v);
  svg.innerHTML = ICONS[name]; // static, trusted markup from the table above
  return svg;
}
const APPS = [
  { id: 'email', icon: 'mail', color: '#397DF0', name: 'Email', desc: 'Read and send office email' },
  { id: 'web', icon: 'globe', color: '#0D9488', name: 'Office Website', desc: 'Open the office intranet' },
  { id: 'files', icon: 'folder', color: '#D97706', name: 'My Files', desc: 'Open your shared folders' },
  { id: 'apps', icon: 'grid', color: '#7C3AED', name: 'Office Apps', desc: 'View documents and spreadsheets' },
  { id: 'computer', icon: 'monitor', color: '#64748B', name: 'My Computer', desc: 'See how your computer is doing' },
  { id: 'support', icon: 'headset', color: '#16A34A', name: 'IT Support', desc: 'Tell us what happened' },
];
const appBadge = (a, size = 'lg') => { const b = h('span', { class: `wsx-badge ${size}` }, icon(a.icon, size === 'lg' ? 40 : 20)); b.style.background = a.color; return b; };

const S = {
  config: null, status: null, statusError: null,
  mail: { messages: null, lastOk: null, error: null, loading: false, open: null, view: 'inbox', sent: [], sendResult: null, sending: false, draft: { to: COLLEAGUES[0][0], subject: '', body: '' } },
  web: { result: null, loading: false },
  files: { result: null, loading: false },
  observed: [], // plain-language symptoms the employee actually saw (for the IT Support report)
};

function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid !== null && kid !== undefined && kid !== false) e.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return e;
}
const btn = (label, onclick, cls = 'secondary', extra = {}) => h('button', { type: 'button', class: cls, onclick, ...extra }, t(label));
const toast = msg => { const b = $('toast'); b.textContent = msg; b.className = 'show'; clearTimeout(toast.tm); toast.tm = setTimeout(() => { b.className = ''; }, 4500); };

async function call(body) {
  try {
    const res = await fetch('/api/employee-workstation', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok && data.ok === undefined) data.ok = false;
    if (res.status === 503 && !data.errorCode) data.errorCode = 'COMPUTER_OFFLINE';
    return { ...data, httpStatus: res.status };
  } catch (err) {
    return { ok: false, errorCode: 'COMPUTER_OFFLINE', errorDetail: String(err), httpStatus: 0 };
  }
}

// ----- translating real failures into everyday words -----
function mailProblem(code, sending) {
  const m = {
    CONNECTION_REFUSED: sending ? "Your email couldn't be sent. We couldn't connect to your email service." : "We couldn't connect to your email service.",
    NETWORK_TIMEOUT_OR_UNREACHABLE: sending ? "Your email couldn't be sent. The email service is not responding." : 'The email service is not responding right now.',
    DNS_RESOLUTION_FAILED: sending ? "Your email couldn't be sent. Your computer couldn't find the email service." : "Your computer couldn't find the email service. The office network may have a problem.",
    IMAP_AUTH_OR_PROTOCOL_ERROR: "We couldn't sign in to your email account.",
    SMTP_AUTH_FAILED: "Your email couldn't be sent because we couldn't sign in to your email account.",
    SMTP_PROTOCOL_ERROR: "Your email couldn't be sent. Please try again.",
    TLS_HANDSHAKE_FAILED: "We couldn't open a secure connection to your email service.",
    NOT_PROVISIONED: 'Your email account is not set up yet.',
    COMPUTER_OFFLINE: 'Your computer is not available right now. Please try again in a moment.',
  };
  return m[code] || (sending ? "Your email couldn't be sent. Please try again." : "We couldn't check your email. Please try again.");
}
function webProblem(r) {
  if (r.errorCode === 'COMPUTER_OFFLINE') return 'Your computer is not available right now. Please try again in a moment.';
  if (S.status && S.status.network && S.status.network.linkUp === false) return 'Your network connection is unavailable.';
  if (r.errorCode === 'DNS_RESOLUTION_FAILED') return 'This website cannot be reached. Your computer could not find it on the office network.';
  if (/timed out|timeout/i.test(r.errorDetail || '')) return 'The connection is taking too long.';
  return 'The office website is temporarily unavailable.';
}
function observe(text) {
  const entry = `${t(text)} (${when(new Date())})`;
  S.observed = [entry, ...S.observed.filter(x => !x.startsWith(t(text)))].slice(0, 4);
}
function techPanel(data) {
  return h('details', { class: 's-tech' }, h('summary', { text: t('Technical details (for IT staff)') }), h('pre', { class: 'v3-mono', text: JSON.stringify(data, null, 2) }));
}
function problemBox(message, retry, data) {
  return h('div', { class: 'wsx-problem', role: 'alert' },
    h('p', {}, h('span', { 'aria-hidden': 'true', class: 'wsx-problem-icon', text: '!' }), h('strong', { text: t(message) })),
    h('div', { class: 's-actions' }, retry ? btn('Try again', retry, 'secondary') : null, h('a', { class: 'btn-link primary', href: '#support' }, t('Get IT Support'))),
    data ? techPanel(data) : null);
}

// ----- views -----
function appWindow(app, ...body) {
  return h('section', { class: 'wsx-window', 'aria-labelledby': 'wsx-title' },
    h('div', { class: 'wsx-titlebar' },
      h('a', { class: 'wsx-tb-btn', href: '#desktop', title: t('Back to desktop') }, icon('back', 18), h('span', { class: 'wsx-tb-label', text: t('Desktop') })),
      h('h1', { id: 'wsx-title', tabindex: '-1' }, appBadge(app, 'sm'), h('span', { text: t(app.name) })),
      h('a', { class: 'wsx-tb-btn wsx-close', href: '#desktop', 'aria-label': t('Close {app}', { app: t(app.name) }), title: t('Close') }, icon('close', 18))),
    h('div', { class: 'wsx-body' }, ...body));
}
function desktop() {
  return h('section', { class: 'wsx-desktop', 'aria-labelledby': 'wsx-welcome' },
    h('h1', { id: 'wsx-welcome', tabindex: '-1', text: t('Welcome!') }),
    h('p', { class: 'wsx-sub', text: t('What would you like to open?') }),
    S.statusError ? h('p', { class: 'wsx-desk-alert', role: 'status', text: t('Your computer is not available right now. Please try again in a moment.') }) : null,
    h('ul', { class: 'wsx-apps', 'aria-label': t('Apps') }, APPS.map(a => h('li', {}, h('a', { class: 'wsx-app', href: '#' + a.id, id: 'app-' + a.id, title: t(a.desc), 'aria-label': `${t(a.name)} — ${t(a.desc)}` },
      appBadge(a), h('span', { class: 'wsx-app-name', text: t(a.name) }))))));
}
function dock() {
  const r = route();
  const items = [{ id: 'desktop', icon: 'grid', color: 'transparent', name: 'All apps' }, APPS[0], APPS[1], APPS[2], APPS[5]];
  return h('nav', { class: 'wsx-dock', 'aria-label': t('Dock') }, items.map(a => {
    const link = h('a', { class: 'wsx-dock-item' + (r === a.id ? ' active' : ''), href: '#' + a.id, title: t(a.name), 'aria-label': t(a.name), 'aria-current': r === a.id ? 'page' : null, id: a.id === 'support' ? 'ws-get-support' : 'dock-' + a.id },
      icon(a.id === 'desktop' ? 'grid' : a.icon, 26));
    return link;
  }));
}
function networkIndicator() {
  const n = S.status?.network;
  const state = S.statusError ? 'off' : !n ? 'checking' : n.linkUp && n.gatewayReachable ? 'on' : 'off';
  const label = state === 'on' ? 'Connected' : state === 'off' ? 'Not connected' : 'Checking…';
  return h('span', { class: `wsx-net ${state}`, role: 'status', title: t('Office network: {state}', { state: t(label) }) }, icon(state === 'off' ? 'wifiOff' : 'wifi', 24), h('span', { class: 'sr-only', text: t('Office network: {state}', { state: t(label) }) }));
}

function emailView() {
  const M = S.mail; const app = APPS[0];
  const tab = (id, label, ic, extra = '') => h('button', { type: 'button', role: 'tab', class: `wsx-folder-tab ${extra} ${M.view === id ? 'active' : ''}`, 'aria-selected': String(M.view === id), onclick: () => { M.view = id; M.open = null; M.sendResult = null; render(); } }, icon(ic, 18), h('span', { text: t(label) }));
  const side = h('div', { class: 'wsx-mail-side', role: 'tablist', 'aria-label': t('Mail folders'), 'aria-orientation': 'vertical' },
    tab('compose', 'Write new email', 'compose', 'compose'), tab('inbox', 'Inbox', 'inbox'), tab('sent', 'Sent', 'send'));
  const toolbar = h('div', { class: 'wsx-mail-toolbar' },
    h('span', { class: 'wsx-account', text: t('Signed in as {a}', { a: S.status?.mailClientConfig?.account || 'employee-001@office.test' }) }),
    h('span', { class: 'wsx-toolbar-actions' },
      h('button', { type: 'button', id: 'ws-sync-mail', class: 'secondary small', onclick: syncMail, disabled: M.loading }, icon('refresh', 16), h('span', { text: M.loading ? t('Checking…') : t('Refresh inbox') })),
      h('a', { class: 'btn-link secondary small', href: '#support' }, icon('headset', 16), h('span', { text: t('Get IT Support') }))));
  let content;
  if (M.view === 'compose') content = composeView();
  else if (M.view === 'sent') content = sentView();
  else if (M.open) content = messageView(M.open);
  else content = inboxView();
  return appWindow(app, h('div', { class: 'wsx-mail' }, side, h('div', { class: 'wsx-mail-main' }, toolbar, content)));
}
function inboxView() {
  const M = S.mail;
  const parts = [];
  if (M.loading && !M.messages) parts.push(h('p', { role: 'status', text: t('Checking for new email…') }));
  if (M.error) {
    parts.push(problemBox(mailProblem(M.error.errorCode, false), syncMail, M.error));
    if (M.messages) parts.push(h('p', { class: 'muted', text: t('Showing messages from your last successful check ({time}).', { time: when(M.lastOk) }) }));
  } else if (M.lastOk) {
    parts.push(h('p', { class: 'wsx-ok', role: 'status' }, h('span', { 'aria-hidden': 'true', text: '✓ ' }), t('Inbox up to date · {n} messages · checked {time}', { n: num(M.total ?? M.messages.length), time: when(M.lastOk) })));
  }
  if (M.messages) {
    if (!M.messages.length) parts.push(h('p', { class: 's-empty', text: t('Your inbox is empty.') }));
    else parts.push(h('ul', { class: 'wsx-mail-list', 'aria-label': t('Inbox') }, M.messages.map(m => h('li', {},
      h('button', { type: 'button', class: 'wsx-mail-row', onclick: () => { M.open = m; render(); } },
        h('strong', { class: 'from', text: friendlyAddress(m.from) || t('Unknown sender') }),
        h('span', { class: 'subject', text: m.subject }),
        h('small', { class: 'date', text: m.date ? when(m.date) : '' }))))));
  }
  return h('div', {}, ...parts);
}
function friendlyAddress(addr) {
  const m = String(addr || '').match(/employee-0(\d\d)@office\.test/i);
  return m ? t('Employee {n}', { n: m[1].padStart(2, '0') }) : addr;
}
function messageView(m) {
  const cut = (m.snippet || '').length >= 240;
  return h('article', { class: 'wsx-message', 'aria-labelledby': 'msg-subject' },
    btn('← Back to inbox', () => { S.mail.open = null; render(); }, 'secondary small'),
    h('h2', { id: 'msg-subject', text: m.subject }),
    h('dl', { class: 's-facts' }, h('dt', { text: t('From') }), h('dd', { text: friendlyAddress(m.from) + (m.from ? ` <${m.from}>` : '') }), h('dt', { text: t('To') }), h('dd', { text: m.to || '' }), h('dt', { text: t('Date') }), h('dd', { text: m.date ? when(m.date) : '' })),
    h('p', { class: 'wsx-message-body', text: m.snippet || t('(This message has no text.)') }),
    cut ? h('p', { class: 'muted', text: t('Only the beginning of long messages is shown.') }) : null,
    h('div', { class: 's-actions' }, btn('Reply', () => { const M = S.mail; M.draft = { to: COLLEAGUES.find(c => m.from.includes(c[0]))?.[0] || COLLEAGUES[0][0], subject: 'Re: ' + m.subject, body: '' }; M.view = 'compose'; M.open = null; render(); }, 'secondary')));
}
function composeView() {
  const M = S.mail; const d = M.draft;
  const form = h('form', { class: 'wsx-compose', novalidate: true, onsubmit: e => { e.preventDefault(); sendMail(); } },
    h('label', { for: 'ws-send-to' }, h('span', { text: t('To') }), h('select', { id: 'ws-send-to', onchange: e => { d.to = e.target.value; } }, COLLEAGUES.map(([v, l]) => { const o = h('option', { value: v, text: `${t(l)} — ${v}` }); if (v === d.to) o.selected = true; return o; }))),
    h('label', { for: 'ws-send-subject' }, h('span', { text: t('Subject') }), h('input', { id: 'ws-send-subject', type: 'text', maxlength: '160', value: d.subject, oninput: e => { d.subject = e.target.value; } })),
    h('label', { for: 'ws-send-body' }, h('span', { text: t('Message') }), Object.assign(h('textarea', { id: 'ws-send-body', rows: '7', maxlength: '4000', oninput: e => { d.body = e.target.value; } }), { value: d.body })),
    h('p', { id: 'compose-hint', class: 'muted', text: t('You can email people in the practice office only.') }),
    h('div', { class: 's-actions' }, h('button', { type: 'submit', id: 'ws-send-btn', class: 'primary', disabled: M.sending }, M.sending ? t('Sending…') : t('Send'))));
  const res = M.sendResult;
  return h('div', {}, form,
    res ? (res.ok ? h('p', { class: 'wsx-ok', role: 'status' }, h('span', { 'aria-hidden': 'true', text: '✓ ' }), t('Your email to {to} was sent.', { to: friendlyAddress(res.to) })) : problemBox(mailProblem(res.errorCode, true), sendMail, res)) : null);
}
function sentView() {
  const sent = S.mail.sent;
  return h('div', {},
    h('p', { class: 'muted', text: t('Emails you sent from this window. The mail service does not keep a Sent folder for this practice computer yet.') }),
    sent.length ? h('ul', { class: 'wsx-mail-list' }, sent.map(m => h('li', { class: 'wsx-mail-row static' }, h('strong', { class: 'from', text: t('To: {to}', { to: friendlyAddress(m.to) }) }), h('span', { class: 'subject', text: m.subject }), h('small', { class: 'date', text: when(m.at) })))) : h('p', { class: 's-empty', text: t('Nothing sent yet.') }));
}

function webView() {
  const W = S.web; const r = W.result;
  return appWindow(APPS[1],
    h('div', { class: 'wsx-browserbar' }, h('span', { class: 'wsx-address', 'aria-label': t('Website address') }, 'intranet.office.test'), btn(W.loading ? 'Opening…' : r ? 'Reload' : 'Open', openWeb, 'primary', { id: 'ws-browse-btn', disabled: W.loading })),
    h('p', { class: 'muted', text: t('Only office websites can be opened on this computer.') }),
    !r ? h('p', { class: 's-empty', text: t('Click Open to load the office website.') })
      : r.ok ? h('div', { class: 'wsx-page' }, h('p', { class: 'wsx-ok', role: 'status' }, h('span', { 'aria-hidden': 'true', text: '✓ ' }), t('Office website opened.')), h('pre', { class: 'wsx-page-text', text: r.body || '' }), techPanel(r))
        : problemBox(webProblem(r), openWeb, r));
}
const FOLDER_NAMES = { 'dept-1-1': ['My team folder', 'Your team’s shared folder on the office file server'], 'dept-2-1': ["Another team's folder", 'You are not a member of this team, so “Access denied” is normal'] };
const fileSize = n => (n < 1024 ? t('{n} bytes', { n: num(n) }) : t('{n} KB', { n: num(Math.round(n / 102.4) / 10) }));
function accessChip(v) {
  const [w, tone] = v === 'readable' ? ['Available', 'ok'] : v === 'denied' ? ['Access denied', 'warn'] : ['Unavailable', 'muted'];
  return h('span', { class: `chip ${tone}` }, h('span', { class: 'chip-icon', 'aria-hidden': 'true', text: tone === 'ok' ? '✓' : tone === 'warn' ? '!' : '–' }), t(w));
}
function csvTable(text) {
  const rows = text.trim().split(/\r?\n/).slice(0, 200).map(r => r.split(','));
  const [head, ...body] = rows;
  return h('div', { class: 's-table-wrap' }, h('table', { class: 's-table wsx-sheet' },
    h('thead', {}, h('tr', {}, head.map(c => h('th', { scope: 'col', text: c })))),
    h('tbody', {}, body.map(r => h('tr', {}, r.map(c => h('td', { text: c })))))));
}
function downloadFile(name, content) {
  const url = URL.createObjectURL(new Blob([content], { type: name.endsWith('.csv') ? 'text/csv' : 'text/plain' }));
  const a = h('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function fileView(o) {
  const back = btn('← Back to folders', () => { S.files.open = null; render(); }, 'secondary small');
  if (o.loading) return h('div', {}, back, h('p', { role: 'status', text: t('Opening {name}…', { name: o.name }) }));
  if (!o.result?.ok) {
    const msg = o.result?.access === 'denied' ? "You don't have permission to open this file." : 'This file is unavailable right now.';
    return h('div', {}, back, problemBox(msg, () => openFile(o.share, o.name), o.result));
  }
  const r = o.result;
  return h('article', { class: 'wsx-message', 'aria-labelledby': 'file-title' }, back,
    h('h2', { id: 'file-title', class: 'wsx-file-title' }, icon(r.name.endsWith('.csv') ? 'sheet' : 'file', 22), h('span', { text: r.name })),
    h('p', { class: 'muted', text: t(FOLDER_NAMES[r.share][0]) }),
    r.name.endsWith('.csv') ? csvTable(r.content) : h('pre', { class: 'wsx-page-text wsx-doc', text: r.content }),
    r.truncated ? h('p', { class: 'muted', text: t('Only the beginning of this file is shown.') }) : null,
    h('div', { class: 's-actions' }, btn('Download', () => downloadFile(r.name, r.content), 'secondary', { id: 'file-download' })),
    h('p', { class: 'muted', text: t('Shared folders are read-only. You can view and download files, but not change them.') }));
}
function filesView() {
  const F = S.files; const r = F.result;
  if (F.open) return appWindow(APPS[2], fileView(F.open));
  const parts = [h('div', { class: 's-actions' }, btn(F.loading ? 'Checking…' : 'Refresh', loadFiles, 'secondary', { id: 'files-refresh', disabled: F.loading }))];
  if (!r && F.loading) parts.push(h('p', { role: 'status', text: t('Checking your shared folders…') }));
  if (r && r.ok === false) parts.push(problemBox(r.errorCode === 'COMPUTER_OFFLINE' ? 'Your computer is not available right now. Please try again in a moment.' : "We couldn't check your shared folders.", loadFiles, r));
  for (const f of r?.folders || []) {
    const [name, note] = FOLDER_NAMES[f.share] || [f.share, ''];
    const own = f.share === 'dept-1-1';
    const sec = h('section', { class: 'wsx-folder-block', 'aria-label': t(name) },
      h('div', { class: 'wsx-file' }, h('span', { class: 'wsx-folder' }, icon('folder', 26)), h('span', { class: 'wsx-file-text' }, h('strong', { text: t(name) }), h('small', { text: t(note) })), accessChip(f.access)));
    if (f.access === 'readable') {
      sec.append(f.files.length ? h('ul', { class: 'wsx-files wsx-filelist' }, f.files.map(x => h('li', {},
        h('button', { type: 'button', class: 'wsx-mail-row wsx-file-row', 'data-file': `${f.share}/${x.name}`, onclick: () => openFile(f.share, x.name) },
          h('strong', { class: 'from wsx-fname' }, icon(x.name.endsWith('.csv') ? 'sheet' : 'file', 18), h('span', { text: x.name })),
          h('span', { class: 'subject', text: x.name.endsWith('.csv') ? t('Spreadsheet') : t('Document') }),
          h('small', { class: 'date', text: fileSize(x.size) }))))) : h('p', { class: 's-empty', text: t('This folder is empty.') }));
    } else if (own) {
      sec.append(problemBox(f.access === 'denied' ? "You don't have permission to open your team folder right now." : 'The shared folders are unavailable right now.', loadFiles, f));
    }
    parts.push(sec);
  }
  return appWindow(APPS[2], ...parts);
}
function appsView() {
  const running = S.status?.metrics?.companionAppRunning;
  const tile = (ic, color, name, desc) => { const b = h('span', { class: 'wsx-badge md' }, icon(ic, 26)); b.style.background = color; return h('li', {}, h('a', { class: 'wsx-viewer', href: '#files' }, b, h('span', {}, h('strong', { text: t(name) }), h('small', { text: t(desc) })))); };
  return appWindow(APPS[3],
    h('ul', { class: 'wsx-viewers' }, tile('file', '#7C3AED', 'Document viewer', 'Read text documents from your shared folders'), tile('sheet', '#0D9488', 'Spreadsheet viewer', 'Read spreadsheets (.csv) from your shared folders')),
    h('p', { class: 's-note', text: t('Editing documents and full office programs (like a word processor) are not available on this practice computer. Shared folders are read-only.') }),
    h('ul', { class: 'wsx-files' }, h('li', { class: 'wsx-file' }, h('span', { class: 'wsx-folder' }, icon('activity', 24)), h('span', { class: 'wsx-file-text' }, h('strong', { text: t('Office helper (runs in the background)') }), h('small', { text: t('A small background program used to test application problems.') })),
      running === undefined ? h('span', { class: 'chip muted', text: t('Unknown') }) : h('span', { class: `chip ${running ? 'ok' : 'warn'}` }, h('span', { class: 'chip-icon', 'aria-hidden': 'true', text: running ? '✓' : '!' }), t(running ? 'Running' : 'Not running')))),
    running === false ? problemBox('An application on your computer has stopped working.', loadStatus, null) : null);
}
function computerView() {
  const s = S.status; const m = s?.metrics || {}; const n = s?.network || {};
  if (!s) return appWindow(APPS[4], S.statusError ? problemBox('Your computer is not available right now. Please try again in a moment.', loadStatus, S.statusError) : h('p', { role: 'status', text: t('Checking your computer…') }));
  const memFree = m.memoryTotalKiB ? Math.round(m.memoryAvailableKiB / m.memoryTotalKiB * 100) : null;
  const diskFree = m.testDiskTotalBytes ? Math.round(m.testDiskFreeBytes / m.testDiskTotalBytes * 100) : null;
  const line = (label, value, good) => h('li', { class: 'wsx-stat' }, h('span', { text: t(label) }), h('strong', { class: good === false ? 'bad-text' : '' }, h('span', { 'aria-hidden': 'true', text: good === false ? '! ' : good ? '✓ ' : '' }), value));
  return appWindow(APPS[4],
    h('ul', { class: 'wsx-stats' },
      line('Computer name', s.hostname || '—'),
      line('Office network', t(n.linkUp && n.gatewayReachable ? 'Connected' : 'Not connected'), Boolean(n.linkUp && n.gatewayReachable)),
      line('Speed', t((m.cpuBusyPercent ?? 0) >= 80 ? 'Very busy' : 'Normal'), (m.cpuBusyPercent ?? 0) < 80),
      line('Free memory', memFree === null ? '—' : t('{p}% free', { p: num(memFree) }), memFree === null ? undefined : memFree >= 15),
      line('Test storage', diskFree === null ? '—' : t('{p}% free', { p: num(diskFree) }), diskFree === null ? undefined : diskFree >= 10),
      line('Email account', s.mailClientConfig?.account || '—')),
    h('div', { class: 's-actions' }, btn('Refresh', loadStatus, 'secondary')),
    h('p', { class: 'muted', text: t('Last checked {time}', { time: when(s.measuredAt) }) }),
    techPanel(s));
}
function supportView() {
  const portal = (S.config?.aiitPortalUrl || '') + (lang() === 'bn' ? (S.config?.aiitPortalUrl?.includes('?') ? '&' : '?') + 'lang=bn' : '');
  const report = S.observed.length
    ? `${t('Hello IT Support,')}\n${S.observed.map(x => '- ' + x).join('\n')}\n${t('Please help. — Employee 01')}`
    : '';
  const ta = Object.assign(h('textarea', { id: 'ws-report', rows: '6', 'aria-labelledby': 'report-title', 'aria-describedby': 'report-help' }), { value: report });
  return appWindow(APPS[5],
    h('ol', { class: 'wsx-steps' },
      h('li', {}, h('strong', { id: 'report-title', text: t('Tell us what happened') }), h('p', { id: 'report-help', text: t('Write what you saw in your own words. We filled in what this computer noticed — you can change it.') }), ta,
        h('div', { class: 's-actions' }, btn('Copy description', async () => { try { await navigator.clipboard.writeText(ta.value); toast(t('Copied. Paste it into Ask AIIT.')); } catch { ta.select(); toast(t('Select the text and copy it.')); } }, 'secondary'))),
      h('li', {}, h('strong', { text: t('Open Ask AIIT and sign in') }), h('p', { text: t('Use your own employee account ({email}). IT Support never asks for this computer’s settings.', { email: S.config?.aiitEmail || 'employee1@example.test' }) }),
        portal ? h('a', { class: 'btn-link primary', href: portal, target: '_blank', rel: 'noopener noreferrer', id: 'ws-open-aiit' }, t('Open IT Support (Ask AIIT)')) : null),
      h('li', {}, h('strong', { text: t('Follow your request') }), h('ul', { class: 'wsx-status-words' },
        ['We are checking your problem.', 'IT Support is reviewing your request.', 'Your problem may be fixed. Please check.'].map(s => h('li', { text: t(s) }))))),
    h('section', { class: 's-panel' }, h('h2', { text: t('Is everything working now?') }), h('p', { text: t('After IT Support says it is fixed, check your email and the office website again.') }),
      h('div', { class: 's-actions' }, h('a', { class: 'btn-link secondary', href: '#email' }, t('Check my email')), h('a', { class: 'btn-link secondary', href: '#web' }, t('Check the office website')))));
}

// ----- actions (all real VM operations) -----
async function loadConfig() { try { S.config = await (await fetch('/api/employee-workstation/config')).json(); } catch {} }
async function loadStatus() {
  const r = await call({ action: 'status' });
  if (r.ok) { S.status = r; S.statusError = null; } else S.statusError = r;
  render();
}
async function syncMail() {
  const M = S.mail; M.loading = true; render();
  const r = await call({ action: 'mail-sync' });
  M.loading = false;
  if (r.ok) { M.messages = r.messages || []; M.total = r.count; M.lastOk = new Date().toISOString(); M.error = null; }
  else { M.error = r; observe(mailProblem(r.errorCode, false)); }
  render();
}
async function sendMail() {
  const M = S.mail; const d = M.draft;
  if (!d.subject.trim()) { toast(t('Please add a subject.')); $('ws-send-subject')?.focus(); return; }
  M.sending = true; M.sendResult = null; render();
  const r = await call({ action: 'mail-send', to: d.to, subject: d.subject, body: d.body });
  M.sending = false; M.sendResult = r;
  if (r.ok) { M.sent.unshift({ to: d.to, subject: d.subject, at: new Date().toISOString() }); M.draft = { to: d.to, subject: '', body: '' }; }
  else observe(mailProblem(r.errorCode, true));
  render();
}
async function openWeb() {
  S.web.loading = true; render();
  const r = await call({ action: 'web-browse' });
  S.web.loading = false; S.web.result = r;
  if (!r.ok) observe(webProblem(r));
  render();
}
async function loadFiles() {
  S.files.loading = true; render();
  const r = await call({ action: 'files-list' });
  S.files.loading = false; S.files.result = r;
  const own = (r.folders || []).find(f => f.share === 'dept-1-1');
  if (r.ok === false || (own && own.access !== 'readable')) observe(own?.access === 'denied' ? "You don't have permission to open your team folder right now." : 'The shared folders are unavailable right now.');
  render();
}
async function openFile(share, name) {
  S.files.open = { share, name, loading: true }; render();
  const r = await call({ action: 'files-read', share, name });
  if (S.files.open?.name !== name) return;
  S.files.open = { share, name, loading: false, result: r };
  if (!r.ok) observe(r.access === 'denied' ? "You don't have permission to open this file." : 'This file is unavailable right now.');
  render();
}

// ----- routing -----
const route = () => location.hash.slice(1) || 'desktop';
function render() {
  const r = route();
  const views = { desktop, email: emailView, web: webView, files: filesView, apps: appsView, computer: computerView, support: supportView };
  const view = (views[r] || desktop)();
  const main = $('ws-main');
  const focusId = document.activeElement?.id;
  main.replaceChildren(view);
  $('ws-dock-slot').replaceChildren(dock());
  $('ws-net-slot').replaceChildren(networkIndicator());
  document.body.classList.toggle('wsx-app-open', r !== 'desktop' && !!views[r]);
  if (focusId && $(focusId)) $(focusId).focus();
  document.querySelectorAll('[data-t]').forEach(e => { e.textContent = t(e.dataset.t); });
  document.documentElement.lang = lang();
  $('ws-lang').value = lang();
  document.title = `${t(APPS.find(a => a.id === r)?.name || "Employee 01's computer")} | ${t('Practice office')}`;
}
let lastRoute = null;
window.addEventListener('hashchange', () => {
  const r = route();
  render();
  ($('wsx-title') || $('wsx-welcome'))?.focus();
  if (r === lastRoute) return; lastRoute = r;
  if (r === 'email' && !S.mail.loading) syncMail();
  if (r === 'files' && !S.files.loading) { S.files.open = null; loadFiles(); }
  if (r === 'computer' || r === 'apps') loadStatus();
});
$('ws-lang').addEventListener('change', e => { localStorage.setItem('socc-language', e.target.value); render(); });
await loadConfig();
lastRoute = route();
render();
loadStatus();
// Keep the network indicator honest: re-measure in the VM every 20 s and update only the indicator.
setInterval(async () => {
  if (document.hidden) return;
  const r = await call({ action: 'status' });
  if (r.ok) { S.status = r; S.statusError = null; } else S.statusError = r;
  $('ws-net-slot').replaceChildren(networkIndicator());
}, 20000);
if (route() === 'email') syncMail();
if (route() === 'files') loadFiles();
