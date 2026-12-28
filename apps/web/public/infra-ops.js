/* Server Ops (Mail & DNS), IT_ADMIN / CTO only. The API enforces every rule: typed input, protected IPs and
 * critical DNS records, the 15-minute approval window, separation of duties, CTO-only operations, verification
 * and rollback. This panel only hides itself for other roles, builds the request and shows what the API returns.
 * No inline handlers: CSP-safe listeners only. Server text is always set with textContent. */
(() => {
  const staff = () => ['IT_ADMIN', 'CTO'].includes(currentUser?.roleName);
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const kinds = {
    'mail.ip_block_unblock': 'Mail: block / unblock an IP (Fail2ban)',
    'mail.stop_spam_sender': 'Mail: stop a spam sender (hold queue)',
    'mail.selective_queue_clear': 'Mail: quarantine matching queued mail',
    'dns.remove_record': 'DNS: remove one record',
  };
  const fields = {
    'mail.ip_block_unblock': [['action', 'select', ['block', 'unblock']], ['ip', 'text', '203.0.113.77'], ['jail', 'text', 'postfix-sasl']],
    'mail.stop_spam_sender': [['senderEmail', 'text', 'promo@spam-burst.net'], ['action', 'select', ['hold', 'release']]],
    'mail.selective_queue_clear': [['matchSender', 'text', '@spam-burst.net'], ['matchRecipient', 'text', ''], ['matchReason', 'text', ''], ['maxMessages', 'number', '100']],
    'dns.remove_record': [['zone', 'text', 'acme-corp.com'], ['recordType', 'select', ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'SRV', 'NS']],
      ['recordName', 'text', 'legacy-app.acme-corp.com'], ['recordValue', 'text', '93.184.216.40'], ['allowCriticalOverride', 'checkbox', false]],
  };
  const tone = s => ({ PENDING: 'pill-warn', VERIFIED: 'pill-good', ROLLED_BACK: 'pill-calm', EXECUTING: 'pill-warn', ROLLING_BACK: 'pill-warn' })[s]
    || (/FAILED|REJECTED/.test(s) ? 'pill-danger' : 'pill-muted');
  let state = { status: null, operations: [], kind: 'mail.ip_block_unblock' };
  let seq = 0;

  const pre = value => { const p = el('pre', 'infra-json'); p.textContent = JSON.stringify(value, null, 2); return p; };
  const drawer = (title, value) => { const d = el('details', 'drawer'); d.append(el('summary', '', title), pre(value)); return d; };

  function form(host) {
    const wrap = el('form', 'kb-manage-form'); wrap.id = 'infra-dry-run-form'; wrap.noValidate = true;
    wrap.append(el('h4', '', 'New dry-run'));
    const kind = el('select'); kind.id = 'infra-kind';
    for (const [value, label] of Object.entries(kinds)) kind.append(new Option(label, value));
    kind.value = state.kind;
    kind.addEventListener('change', () => { state.kind = kind.value; render(); });
    const label = (text, control) => { const l = el('label', '', text); l.htmlFor = control.id; return l; };
    wrap.append(label('Operation', kind), kind);
    const inputs = {};
    for (const [name, type, sample] of fields[state.kind]) {
      let input;
      if (type === 'select') { input = el('select'); for (const option of sample) input.append(new Option(option, option)); }
      else { input = el('input'); input.type = type; if (type === 'checkbox') input.checked = !!sample; else input.placeholder = String(sample); }
      input.id = 'infra-field-' + name; input.name = name;
      inputs[name] = input;
      wrap.append(label(name === 'allowCriticalOverride' ? 'Allow critical override (CTO approval only)' : name, input), input);
    }
    const reason = el('textarea'); reason.id = 'infra-reason'; reason.rows = 2; reason.maxLength = 500; reason.placeholder = 'Why is this change needed? (ticket, incident, evidence)';
    wrap.append(label('Reason (required)', reason), reason);
    const submit = el('button', 'btn-primary', 'Run read-only dry-run'); submit.type = 'submit'; submit.id = 'infra-dry-run-btn';
    wrap.append(el('p', 'kb-manage-note', 'Nothing changes on the server yet. The dry-run reads the server, takes a snapshot and asks a second administrator to approve.'), submit);
    wrap.addEventListener('submit', async event => {
      event.preventDefault();
      const params = { reason: reason.value.trim() };
      for (const [name, input] of Object.entries(inputs)) {
        if (input.type === 'checkbox') params[name] = input.checked;
        else if (input.type === 'number') { if (input.value.trim()) params[name] = Number(input.value); }
        else if (input.value.trim()) params[name] = input.value.trim();
      }
      submit.disabled = true;
      try {
        const result = await apiFetch('/api/infra/dry-run', { method: 'POST', body: JSON.stringify({ kind: state.kind, params }) });
        showFeedback('Dry-run ready. ' + (result.operation.requiredRole === 'CTO' ? 'The CTO must approve it.' : 'Another IT administrator or the CTO must approve it.'));
        await load();
      } catch (error) { showFeedback(error.message, 'error'); submit.disabled = false; }
    });
    host.append(wrap);
  }

  async function act(op, verb) {
    const body = verb === 'approve' ? { manifestDigest: op.manifestDigest } : {};
    if (verb === 'rollback' && !window.confirm('Restore the pre-change snapshot for this operation?')) return false;
    try {
      const result = await apiFetch('/api/infra/operations/' + encodeURIComponent(op.id) + '/' + verb, { method: 'POST', body: JSON.stringify(body) });
      const status = result.operation.status;
      showFeedback(status === 'VERIFIED' ? 'Executed and verified.' : status === 'ROLLED_BACK' ? 'Rolled back and verified.'
        : status === 'REJECTED' ? 'Dry-run rejected.' : 'Operation is ' + status + '. See the details.', /FAILED/.test(status) ? 'error' : undefined);
    } catch (error) { showFeedback(error.message, 'error'); }
    try { await load(); return true; } catch { return false; } // The list could not be reloaded: its buttons must work again.
  }

  function list(host) {
    const ul = el('ul', 'kb-manage-list'); ul.id = 'infra-operations';
    for (const op of state.operations) {
      const li = el('li', 'kb-manage-item'); li.dataset.operationId = op.id;
      const head = el('div', 'kb-manage-head');
      head.append(el('strong', '', kinds[op.kind] || op.kind), el('span', 'calm-pill ' + tone(op.status), op.status));
      const digest = el('span', 'version-pill', 'sha256·' + op.manifestDigest.slice(0, 10)); digest.title = op.manifestDigest;
      head.append(digest);
      li.append(head);
      li.append(el('p', 'kb-manage-scope', 'Approver: ' + op.requiredRole + ' · adapter: ' + op.adapterMode + ' · requested by ' + op.requestedByRole
        + (op.status === 'PENDING' ? ' · expires ' + new Date(op.expiresAt).toLocaleTimeString() : '')));
      if (op.params.reason) li.append(el('p', 'kb-manage-scope', 'Reason: ' + op.params.reason));
      li.append(drawer('Dry-run preview (snapshot and plan)', op.manifest));
      if (op.verification) li.append(drawer('Verification: ' + (op.verification.ok ? 'passed' : 'FAILED'), op.verification.observed));
      if (op.failure) li.append(el('p', 'kb-manage-scope', 'Stopped: ' + op.failure));
      if (op.rollback) li.append(drawer('Rollback: ' + (op.rollback.verification.ok ? 'restored and verified' : 'NOT verified'), op.rollback));
      const actions = el('div', 'kb-manage-actions');
      const button = (text, cls, fn) => { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', async () => {
        const all = [...actions.querySelectorAll('button')];
        for (const each of all) each.disabled = true;
        if (await fn() === false) for (const each of all) each.disabled = false;
      }); actions.append(b); };
      const mine = op.requestedById === currentUser.id;
      if (op.status === 'PENDING' && !mine && (op.requiredRole !== 'CTO' || currentUser.roleName === 'CTO')) button('Approve & Execute', 'btn-success', () => act(op, 'approve'));
      if (op.status === 'PENDING') button(mine ? 'Cancel' : 'Reject', 'btn-secondary', () => act(op, 'reject'));
      if (op.status === 'PENDING' && mine) actions.append(el('span', 'kb-manage-note', 'Waiting for a different administrator to approve.'));
      if (['VERIFIED', 'VERIFICATION_FAILED', 'FAILED'].includes(op.status) && op.execution?.detail?.attempted !== false) button('Rollback', 'btn-warning', () => act(op, 'rollback'));
      if (actions.children.length) li.append(actions);
      ul.append(li);
    }
    if (!state.operations.length) ul.append(el('li', 'empty-state', 'No server operations yet.'));
    host.append(ul);
  }

  function render() {
    const host = document.getElementById('infra-root');
    if (!host) return;
    if (!staff()) { host.replaceChildren(); return; }
    const box = el('div');
    if (state.status) {
      const live = state.status.mail !== 'dry-run' || state.status.dns !== 'dry-run';
      box.append(el('p', 'calm-pill ' + (live ? 'pill-warn' : 'pill-calm'),
        'Mail adapter: ' + state.status.mail + ' · DNS adapter: ' + state.status.dns + (live ? ' · LIVE servers' : ' · offline lab simulator')));
    }
    form(box);
    list(box);
    host.replaceChildren(box);
  }

  async function load() {
    if (!staff()) { state.operations = []; render(); return; }
    const mine = ++seq, account = currentUser.id;
    const next = await apiFetch('/api/infra/operations');
    if (mine !== seq || currentUser?.id !== account) return;
    state = { ...state, status: next.status, operations: next.operations };
    render();
  }

  window.aiitInfra = {
    open: () => load().catch(error => showFeedback(error.message, 'error')), render,
    reset() { seq++; state = { status: null, operations: [], kind: 'mail.ip_block_unblock' }; document.getElementById('infra-root')?.replaceChildren(); },
  };
})();
