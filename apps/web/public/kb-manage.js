/* Manage Help Guides (IT_ADMIN / CTO only). The API enforces every rule (roles, business units,
 * status transitions, version conflicts); this panel only hides itself for other roles and shows
 * what the API returns. No inline handlers: CSP-safe listeners only. */
(() => {
  const lang = () => (window.AIIT_I18N?.lang === 'bn' ? 'bn' : 'en');
  const say = (en, bn) => (lang() === 'bn' ? bn : en);
  const staff = () => ['IT_ADMIN', 'CTO'].includes(currentUser?.roleName);
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const statusName = s => ({ DRAFT: say('Draft', 'খসড়া'), APPROVED: say('Approved', 'অনুমোদিত'), ARCHIVED: say('Archived', 'সংরক্ষিত') })[s] || s;
  const statusTone = s => ({ DRAFT: 'pill-muted', APPROVED: 'pill-good', ARCHIVED: 'pill-calm' })[s] || 'pill-muted';
  const shortVersion = v => 'v·' + String(v || '').replace(/^sha256:/, '').slice(0, 7);
  let seq = 0;
  let editing = null; // guide being edited, or null for a new one
  let data = null;

  function scopeLabel(scope) {
    return scope.length ? scope.join(', ') : say('Organization-wide', 'পুরো প্রতিষ্ঠান');
  }

  function form(host) {
    const wrap = el('form', 'kb-manage-form');
    wrap.id = 'kb-manage-form';
    wrap.noValidate = true;
    const heading = el('h4', '', editing ? say('Edit help guide', 'সহায়িকা সম্পাদনা') : say('New help guide', 'নতুন সহায়িকা'));
    const title = el('input'); title.id = 'kb-title-input'; title.maxLength = 160; title.required = true; title.value = editing?.title || '';
    const content = el('textarea'); content.id = 'kb-content-input'; content.rows = 8; content.maxLength = 20000; content.required = true; content.value = editing?.content || '';
    const scope = el('select'); scope.id = 'kb-scope-select';
    if (data.canPublishOrganisationWide) scope.append(new Option(say('Organization-wide', 'পুরো প্রতিষ্ঠান'), ''));
    for (const unit of data.businessUnits) scope.append(new Option(unit.code + ' · ' + unit.name, unit.code));
    scope.value = editing ? (editing.sbuScope[0] || '') : (data.canPublishOrganisationWide ? '' : (data.businessUnits[0]?.code || ''));
    const status = el('select'); status.id = 'kb-status-select';
    const allowed = !editing ? ['DRAFT', 'APPROVED'] : { DRAFT: ['DRAFT', 'APPROVED', 'ARCHIVED'], APPROVED: ['APPROVED', 'ARCHIVED', 'DRAFT'], ARCHIVED: ['ARCHIVED', 'DRAFT'] }[editing.status];
    for (const s of allowed) status.append(new Option(statusName(s), s));
    status.value = editing?.status || 'DRAFT';
    const label = (text, control) => { const l = el('label', '', text); l.htmlFor = control.id; return l; };
    const actions = el('div', 'kb-manage-actions');
    const save = el('button', 'btn-primary', editing ? say('Save changes', 'পরিবর্তন সংরক্ষণ') : say('Create guide', 'সহায়িকা তৈরি'));
    save.type = 'submit'; save.id = 'kb-save-btn';
    const cancel = el('button', 'btn-secondary', say('Cancel', 'বাতিল')); cancel.type = 'button';
    cancel.addEventListener('click', () => { editing = null; data.showForm = false; render(); });
    actions.append(save, cancel);
    const note = el('p', 'kb-manage-note', say('Only Approved guides are shown to employees and used by Ask AIIT.', 'শুধু অনুমোদিত সহায়িকা কর্মীরা দেখেন এবং Ask AIIT ব্যবহার করে।'));
    wrap.append(heading, label(say('Title', 'শিরোনাম'), title), title, label(say('Steps and guidance', 'ধাপ ও নির্দেশনা'), content), content,
      label(say('Who can see it', 'কারা দেখতে পারবে'), scope), scope, label(say('Status', 'অবস্থা'), status), status, note, actions);
    wrap.addEventListener('submit', async event => {
      event.preventDefault();
      if (!title.value.trim() || !content.value.trim()) { showFeedback(say('Add a title and the guide text.', 'শিরোনাম ও নির্দেশনা লিখুন।'), 'error'); return; }
      save.disabled = true;
      const body = { title: title.value.trim(), content: content.value.trim(), sbuScope: scope.value ? [scope.value] : [], status: status.value };
      try {
        if (editing) {
          await apiFetch('/api/kb/' + encodeURIComponent(editing.id), { method: 'PATCH', body: JSON.stringify({ ...body, expectedVersion: editing.version }) });
        } else {
          await apiFetch('/api/kb', { method: 'POST', body: JSON.stringify(body) });
        }
        showFeedback(say('Help guide saved.', 'সহায়িকা সংরক্ষিত হয়েছে।'));
        editing = null;
        await load(true);
        if (typeof loadKbTab === 'function') loadKbTab().catch(() => {});
      } catch (error) {
        showFeedback(error.message || say('The guide could not be saved.', 'সহায়িকা সংরক্ষণ করা যায়নি।'), 'error');
        save.disabled = false;
      }
    });
    host.append(wrap);
  }

  async function transition(item, status) {
    try {
      await apiFetch('/api/kb/' + encodeURIComponent(item.id), { method: 'PATCH', body: JSON.stringify({ status, expectedVersion: item.version }) });
      showFeedback(status === 'APPROVED' ? say('Guide approved. Ask AIIT can use it now.', 'অনুমোদিত। Ask AIIT এখন এটি ব্যবহার করবে।')
        : status === 'ARCHIVED' ? say('Guide archived.', 'সহায়িকা সংরক্ষণাগারে গেছে।') : say('Guide moved to draft.', 'খসড়ায় ফেরানো হয়েছে।'));
      await load(true);
      if (typeof loadKbTab === 'function') loadKbTab().catch(() => {});
    } catch (error) { showFeedback(error.message, 'error'); }
  }

  function list(host) {
    const ul = el('ul', 'kb-manage-list'); ul.id = 'kb-manage-list';
    for (const item of data.items) {
      const li = el('li', 'kb-manage-item'); li.dataset.guideId = item.id;
      const head = el('div', 'kb-manage-head');
      head.append(el('strong', '', item.title), el('span', 'calm-pill ' + statusTone(item.status), statusName(item.status)));
      const version = el('span', 'version-pill', shortVersion(item.version)); version.title = item.version;
      head.append(version);
      li.append(head, el('p', 'kb-manage-scope', scopeLabel(item.sbuScope)));
      if (item.editable) {
        const actions = el('div', 'kb-manage-actions');
        const button = (text, fn) => { const b = el('button', 'btn-secondary', text); b.type = 'button'; b.addEventListener('click', async () => { b.disabled = true; await fn(); b.disabled = false; }); actions.append(b); };
        button(say('Edit', 'সম্পাদনা'), () => { editing = item; render(); document.getElementById('kb-title-input')?.focus(); });
        if (item.status === 'DRAFT') button(say('Approve', 'অনুমোদন'), () => transition(item, 'APPROVED'));
        if (item.status === 'APPROVED') button(say('Archive', 'সংরক্ষণাগারে'), () => transition(item, 'ARCHIVED'));
        if (item.status === 'ARCHIVED') button(say('Back to draft', 'খসড়ায় ফেরান'), () => transition(item, 'DRAFT'));
        li.append(actions);
      }
      ul.append(li);
    }
    if (!data.items.length) ul.append(el('li', 'empty-state', say('No guides yet.', 'এখনো কোনো সহায়িকা নেই।')));
    host.append(ul);
  }

  function render() {
    const host = document.getElementById('kb-manage');
    if (!host) return;
    if (!staff() || !data) { host.hidden = true; host.replaceChildren(); return; }
    host.hidden = false;
    const wasOpen = host.querySelector('details')?.open ?? false;
    const drawer = el('details', 'drawer kb-manage-drawer'); drawer.open = wasOpen || !!editing;
    const summary = el('summary', '', say('Manage Help Guides', 'সহায়িকা ব্যবস্থাপনা')); summary.id = 'kb-manage-toggle';
    drawer.append(summary);
    const body = el('div', 'kb-manage-body');
    const add = el('button', 'btn-secondary', say('New guide', 'নতুন সহায়িকা')); add.type = 'button'; add.id = 'kb-new-btn';
    add.addEventListener('click', () => { editing = null; data.showForm = true; render(); document.getElementById('kb-title-input')?.focus(); });
    body.append(add);
    if (editing || data.showForm) form(body);
    list(body);
    drawer.append(body);
    host.replaceChildren(drawer);
  }

  async function load(keepForm = false) {
    const host = document.getElementById('kb-manage');
    if (!host) return;
    if (!staff()) { data = null; render(); return; }
    const mine = ++seq, account = currentUser.id;
    const next = await apiFetch('/api/kb/manage');
    if (mine !== seq || currentUser?.id !== account) return;
    data = { ...next, showForm: keepForm ? false : data?.showForm };
    render();
  }

  window.aiitKbManage = {
    reset() { seq++; data = null; editing = null; render(); },
    load: () => load().catch(error => showFeedback(error.message, 'error')), render };
})();
