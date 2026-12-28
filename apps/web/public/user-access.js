/* User Access & Role Management (CTO only). The API enforces every rule; this panel only hides itself
 * for other roles and shows what the API returns. No inline handlers: CSP-safe listeners only. */
(() => {
  const ROLES = ['EMPLOYEE', 'IT_ADMIN', 'CTO'];
  const say = (en, bn) => (window.AIIT_I18N?.lang === 'bn' ? bn : en);
  const isCto = () => currentUser?.roleName === 'CTO';
  const host = () => document.getElementById('user-access-root');
  const deviceHost = () => document.getElementById('device-access-root');
  const ROLE_LABELS = { EMPLOYEE: ['Employee', 'কর্মী'], IT_ADMIN: ['IT Admin', 'আইটি অ্যাডমিন'], CTO: ['CTO', 'সিটিও'] };
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  let seq = 0;

  function reset() {
    seq++;
    for (const root of [host(), deviceHost()]) if (root) { root.hidden = true; root.replaceChildren(); }
  }

  const when = value => {
    if (!value) return say('Not yet', 'এখনও না');
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleString(window.AIIT_I18N?.lang === 'bn' ? 'bn-BD' : undefined, { dateStyle: 'medium', timeStyle: 'short' });
  };

  /** One computer: what it is, and inline name, business unit and role for its owner. Revoking asks first. */
  function deviceRow(device, businessUnits) {
    const row = el('tr');
    row.dataset.deviceId = device.deviceId;
    const what = el('td');
    const title = el('strong', '', device.hostname);
    const badge = el('span', 'badge ' + (device.approvalStatus === 'PENDING' ? 'badge-it live-dot live-dot-pending' : 'badge-resolved'),
      device.approvalStatus === 'PENDING' ? say('Pending', 'অপেক্ষমাণ') : say('Approved', 'অনুমোদিত'));
    badge.style.marginLeft = '0.5rem';
    const details = el('div', '', [device.hardwareModel, device.osName].filter(Boolean).join(' · ') || device.platform);
    const seen = el('div', '', say('Last seen: ', 'সর্বশেষ দেখা: ') + when(device.lastSeenAt));
    for (const line of [details, seen]) line.style.cssText = 'color:var(--text-muted);font-size:0.8rem;';
    what.append(title, badge, details, seen);

    const name = el('input');
    name.maxLength = 120; name.value = device.ownerDisplayName || device.hostname;
    name.setAttribute('aria-label', say('Name for ', 'নাম: ') + device.hostname);
    const unit = el('select');
    for (const item of businessUnits) unit.append(new Option(item.code + ' · ' + item.name, item.code));
    unit.value = device.sbuCode || businessUnits[0]?.code || '';
    unit.setAttribute('aria-label', say('Department for ', 'বিভাগ: ') + device.hostname);
    const role = el('select');
    for (const value of ROLES) role.append(new Option(say(...ROLE_LABELS[value]), value));
    role.value = ROLES.includes(device.ownerRole) ? device.ownerRole : 'EMPLOYEE';
    role.setAttribute('aria-label', say('Role for ', 'ভূমিকা: ') + device.hostname);

    const assign = el('button', 'btn-primary', say('Assign Role', 'ভূমিকা দিন'));
    const revoke = el('button', 'btn-danger', say('Revoke', 'বাতিল করুন'));
    assign.type = revoke.type = 'button';
    const busy = on => { for (const control of [name, unit, role, assign, revoke]) control.disabled = on; };
    assign.addEventListener('click', async () => {
      const displayName = name.value.trim();
      if (!displayName) { showFeedback(say('Enter a name for this computer\'s user.', 'এই কম্পিউটারের ব্যবহারকারীর নাম লিখুন।'), 'error'); name.focus(); return; }
      busy(true);
      try {
        const result = await apiFetch('/api/admin/devices/' + encodeURIComponent(device.deviceId) + '/assign', { method: 'PATCH',
          body: JSON.stringify({ displayName, sbuCode: unit.value, roleName: role.value }) });
        feedback(say(device.hostname + ' is approved: ' + result.device.ownerDisplayName + ', ' + say(...ROLE_LABELS[result.device.ownerRole]) + ', ' + result.device.sbuCode + '.',
          device.hostname + ' অনুমোদিত: ' + result.device.ownerDisplayName + ', ' + say(...ROLE_LABELS[result.device.ownerRole]) + ', ' + result.device.sbuCode + '।'), result.activeCtoCount);
      } catch (error) { showFeedback(error.message, 'error'); }
      await load();
      busy(false); // The row is normally replaced by now; it stays when the list could not be reloaded.
    });
    revoke.addEventListener('click', async () => {
      if (!window.confirm(say('Revoke ' + device.hostname + '? Its agent stops working and anyone using AIIT from it is signed out.',
        device.hostname + ' বাতিল করবেন? এর এজেন্ট বন্ধ হবে এবং এখান থেকে AIIT ব্যবহারকারী সাইন আউট হবেন।'))) return;
      busy(true);
      try {
        await apiFetch('/api/admin/devices/' + encodeURIComponent(device.deviceId) + '/revoke', { method: 'POST', body: JSON.stringify({ reason: 'Revoked by the CTO' }) });
        showFeedback(say(device.hostname + ' was revoked.', device.hostname + ' বাতিল করা হয়েছে।'), 'success');
      } catch (error) { showFeedback(error.message, 'error'); }
      await load();
      busy(false);
    });
    const cell = control => { const td = el('td'); td.append(control); return td; };
    const actions = el('td');
    actions.style.whiteSpace = 'nowrap';
    actions.append(assign, ' ', revoke);
    row.append(what, cell(name), cell(unit), cell(role), actions);
    return row;
  }

  function renderDevices(data) {
    const root = deviceHost();
    if (!root) return;
    const heading = el('h2', '', say('Connected & Pending Devices (Assign Role)', 'সংযুক্ত ও অপেক্ষমাণ কম্পিউটার (ভূমিকা দিন)'));
    const intro = el('p', '', data.pendingCount
      ? say(data.pendingCount + ' new computer(s) joined by themselves and wait for you. Until you assign a role, they can only use Ask AIIT, see their own health and open help requests.',
        data.pendingCount + 'টি নতুন কম্পিউটার নিজে যুক্ত হয়ে আপনার অপেক্ষায় আছে। ভূমিকা না দেওয়া পর্যন্ত এগুলো শুধু Ask AIIT, নিজের অবস্থা এবং সাহায্যের অনুরোধ ব্যবহার করতে পারে।')
      : say('No computer is waiting. Connected computers are listed here; you can change who uses them, or revoke them.',
        'কোনো কম্পিউটার অপেক্ষায় নেই। সংযুক্ত কম্পিউটারগুলো এখানে আছে; ব্যবহারকারী বদলাতে বা বাতিল করতে পারেন।'));
    intro.style.cssText = 'color:var(--text-muted);font-size:0.9rem;margin-bottom:1rem;';
    if (!data.items.length) {
      root.replaceChildren(heading, intro);
      root.hidden = false;
      return;
    }
    const table = el('table'), head = el('tr'), thead = el('thead'), body = el('tbody');
    table.id = 'device-access-list';
    for (const text of [say('Computer', 'কম্পিউটার'), say('Name', 'নাম'), say('Department / SBU', 'বিভাগ'), say('Role', 'ভূমিকা'), '']) head.append(el('th', '', text));
    thead.append(head);
    body.append(...data.items.map(device => deviceRow(device, data.businessUnits)));
    table.append(thead, body);
    const scroll = el('div');
    scroll.style.overflowX = 'auto';
    scroll.append(table);
    root.replaceChildren(heading, intro, scroll);
    root.hidden = false;
  }

  function roleSelect(selected) {
    const select = el('select');
    for (const role of ROLES) select.append(new Option(role, role));
    if (!ROLES.includes(selected)) { // for example CUSTOMER: shown, but it cannot be chosen again
      const current = new Option(selected, selected);
      current.disabled = true;
      select.prepend(current);
    }
    select.value = selected;
    return select;
  }

  /** Escalations go to exactly one active CTO, so the count after a change matters to the person making it. */
  function feedback(message, ctoCount) {
    showFeedback(ctoCount > 1 ? message + ' ' + say('There are now ' + ctoCount + ' active CTOs. Escalation to the CTO is blocked until only one remains.',
      'এখন ' + ctoCount + ' জন সক্রিয় সিটিও আছেন। একজন না থাকা পর্যন্ত সিটিওর কাছে অনুরোধ পাঠানো বন্ধ থাকবে।') : message, ctoCount > 1 ? 'error' : 'success');
  }

  function userRow(user) {
    const row = el('tr');
    row.dataset.userId = user.id;
    const person = el('td');
    person.append(el('strong', '', user.displayName), el('div', '', user.email));
    const role = el('td'), action = el('td');
    row.append(person, el('td', '', user.sbuCode), role, action);
    if (user.roleName === 'SYSTEM_SERVICE') { role.textContent = user.roleName; return row; }
    const select = roleSelect(user.roleName);
    select.setAttribute('aria-label', say('Role for ', 'ভূমিকা: ') + user.displayName);
    const save = el('button', 'btn-secondary', say('Save Role', 'ভূমিকা সংরক্ষণ'));
    save.type = 'button';
    save.disabled = true;
    select.addEventListener('change', () => { save.disabled = select.value === user.roleName; });
    save.addEventListener('click', async () => {
      save.disabled = true;
      try {
        const result = await apiFetch('/api/admin/users/' + encodeURIComponent(user.id) + '/role', { method: 'PATCH', body: JSON.stringify({ roleName: select.value }) });
        feedback(say(user.displayName + ' is now ' + result.user.roleName + '.', user.displayName + '-এর ভূমিকা এখন ' + result.user.roleName + '।'), result.activeCtoCount);
      } catch (error) { showFeedback(error.message, 'error'); }
      await load();
      save.disabled = false;
    });
    role.append(select);
    action.append(save);
    return row;
  }

  function addForm(businessUnits) {
    const form = el('form');
    form.id = 'user-access-add-form';
    form.style.marginTop = '1.5rem';
    const field = (id, text, control) => {
      control.id = id;
      control.required = true;
      const group = el('div', 'form-group'), label = el('label', '', text);
      label.htmlFor = id;
      group.append(label, control);
      return group;
    };
    const name = el('input'), email = el('input'), unit = el('select'), role = roleSelect('EMPLOYEE');
    name.maxLength = 120;
    email.type = 'email';
    email.maxLength = 254;
    for (const item of businessUnits) unit.append(new Option(item.code + ' · ' + item.name, item.code));
    const add = el('button', 'btn-primary', say('Add User', 'ব্যবহারকারী যোগ করুন'));
    add.type = 'submit';
    const grid = el('div', 'it-context-grid');
    grid.append(field('user-access-name', say('Full name', 'পুরো নাম'), name), field('user-access-email', say('Work email', 'অফিসের ইমেইল'), email),
      field('user-access-unit', say('Business unit', 'বিভাগ'), unit), field('user-access-role', say('Role', 'ভূমিকা'), role));
    form.append(el('h3', '', say('Add Employee / User', 'কর্মী / ব্যবহারকারী যোগ করুন')), grid, add);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      add.disabled = true;
      try {
        const result = await apiFetch('/api/admin/users', { method: 'POST', body: JSON.stringify({
          displayName: name.value.trim(), email: email.value.trim(), sbuCode: unit.value, roleName: role.value }) });
        feedback(say(result.user.displayName + ' was added as ' + result.user.roleName + '.', result.user.displayName + ' যোগ হয়েছে (' + result.user.roleName + ')।'), result.activeCtoCount);
        await load();
      } catch (error) {
        showFeedback(error.message, 'error');
        add.disabled = false;
      }
    });
    return form;
  }

  async function load() {
    const root = host();
    if (!root) return;
    if (!isCto()) { reset(); return; }
    const mine = ++seq;
    const failed = error => { if (mine === seq) showFeedback(error.message, 'error'); return null; };
    const [data, devices] = await Promise.all([apiFetch('/api/admin/users').catch(failed), apiFetch('/api/admin/devices/plug-and-play').catch(failed)]);
    if (mine !== seq || !isCto()) return;
    if (devices) renderDevices(devices);
    if (!data) return;
    const table = el('table'), head = el('tr'), body = el('tbody'), thead = el('thead');
    table.id = 'user-access-list';
    for (const text of [say('Person', 'ব্যক্তি'), say('Division', 'বিভাগ'), say('Role', 'ভূমিকা'), '']) head.append(el('th', '', text));
    thead.append(head);
    body.append(...data.items.map(userRow));
    table.append(thead, body);
    const scroll = el('div');
    scroll.style.overflowX = 'auto';
    scroll.append(table);
    const intro = el('p', '', say('Only the CTO can see this section. Every change is recorded in Activity History.', 'এই অংশ শুধু সিটিও দেখতে পান। প্রতিটি পরিবর্তন কার্যক্রমের ইতিহাসে লেখা থাকে।'));
    intro.style.cssText = 'color:var(--text-muted);font-size:0.9rem;margin-bottom:1rem;';
    root.replaceChildren(el('h2', '', say('User Access & Role Management', 'ব্যবহারকারীর প্রবেশাধিকার ও ভূমিকা')), intro, scroll, addForm(data.businessUnits));
    root.hidden = false;
  }

  window.aiitUserAccess = { open: () => void load(), reset };
})();
