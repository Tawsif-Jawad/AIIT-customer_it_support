/* AIIT workspace shell: role-based navigation, account menu, outline icons and the motion system.
 * Presentation only. It never grants access: the API enforces every role, ownership and SBU rule,
 * and staff-only views stay hidden for other roles. See docs/ui-redesign-2026-12/. */
(() => {
  const root = document.documentElement;
  const body = document.body;
  const byId = id => document.getElementById(id);
  const lang = () => (window.AIIT_I18N?.lang === 'bn' ? 'bn' : 'en');
  const say = (en, bn) => (lang() === 'bn' ? bn : en);

  /* ── Outline icon set (original 24px strokes) ─────────────────────────── */
  const PATHS = {
    home: '<path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z"/>',
    requests: '<path d="M5 4h14v16l-3-2-2 2-2-2-2 2-2-2-3 2z"/><path d="M9 9h6M9 13h4"/>',
    device: '<rect x="3" y="4.5" width="18" height="12" rx="2"/><path d="M8.5 20h7M12 16.5V20"/><path d="M7 11h2.2l1.3-2.6 2 5 1.4-2.4H17"/>',
    bell: '<path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/>',
    book: '<path d="M5 4.5h9.5A3.5 3.5 0 0 1 18 8v12H8.5A3.5 3.5 0 0 1 5 16.5z"/><path d="M5 16.5A3.5 3.5 0 0 1 8.5 13H18"/>',
    grid: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
    spark: '<path d="M12 3.5l2.1 5.4 5.4 2.1-5.4 2.1L12 18.5l-2.1-5.4L4.5 11l5.4-2.1z"/><path d="M19 17v4M17 19h4"/>',
    check: '<path d="M12 3.5 19 6v5.5c0 4.4-2.9 7.6-7 9-4.1-1.4-7-4.6-7-9V6z"/><path d="m8.8 12 2.3 2.3 4.2-4.6"/>',
    terminal: '<rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="m7 10 3 2.5L7 15M12.5 15H17"/>',
    chart: '<path d="M4 20V4M4 20h16"/><path d="M8 16v-4M12 16V8M16 16v-6"/>',
    alert: '<path d="M12 4 21 19.5H3z"/><path d="M12 10v4.5M12 17.2v.3"/>',
    shield: '<path d="M12 3.5 19 6v5.5c0 4.4-2.9 7.6-7 9-4.1-1.4-7-4.6-7-9V6z"/><path d="M12 9v4M12 15.7v.3"/>',
    user: '<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c1.1-3.6 4-5.6 7.5-5.6s6.4 2 7.5 5.6"/>',
    logout: '<path d="M14 4H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h8"/><path d="M10 12h10M16.5 8.5 20 12l-3.5 3.5"/>',
    motion: '<path d="M3 12h4l2.5-6 5 12 2.5-6h4"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    send: '<path d="M12 19V5M6 11l6-6 6 6"/>',
    ok: '<circle cx="12" cy="12" r="9"/><path d="m8 12.3 2.7 2.7L16.2 9.5"/>',
    warn: '<path d="M12 4 21 19.5H3z"/><path d="M12 10v4.5M12 17.2v.3"/>',
    off: '<path d="M2 8.5a15 15 0 0 1 20 0M5.5 12a10 10 0 0 1 13 0M9 15.5a5 5 0 0 1 6 0"/><path d="M3 3l18 18"/>',
    sync: '<path d="M20 11a8 8 0 0 0-14.3-4.6L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.3 4.6L20 16"/><path d="M20 20v-4h-4"/>',
    tool: '<path d="M14.5 6.5a4 4 0 0 0 5 5L12 19a2.1 2.1 0 0 1-3-3z"/><path d="M14.5 6.5 17 4l3 3-2.5 2.5"/>',
    people: '<circle cx="9" cy="8.5" r="3.3"/><path d="M3 19.5c.9-3 3.1-4.8 6-4.8s5.1 1.8 6 4.8"/><path d="M15.5 5.6a3.3 3.3 0 0 1 0 6.1M17.5 14.9c1.6.6 2.8 2 3.5 4.6"/>',
    chevron: '<path d="m9 6 6 6-6 6"/>',
  };
  const icon = (name, cls = 'icon') =>
    '<svg class="' + cls + '" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' + (PATHS[name] || '') + '</svg>';

  /* ── Motion preference: OS setting, then the in-app "Reduce motion" switch ─ */
  const MOTION_KEY = 'aiit_motion';
  const osReduced = matchMedia('(prefers-reduced-motion: reduce)');
  function savedMotion() { try { return localStorage.getItem(MOTION_KEY); } catch { return null; } }
  function applyMotion() {
    const saved = savedMotion();
    if (saved === 'reduced') root.dataset.motion = 'reduced';
    else delete root.dataset.motion;
  }
  const reducedMotion = () => osReduced.matches || root.dataset.motion === 'reduced';
  function setReducedMotion(on) {
    try { localStorage.setItem(MOTION_KEY, on ? 'reduced' : 'full'); } catch { /* Preference lasts for this page only. */ }
    applyMotion();
  }
  applyMotion();
  // Ambient animations stop while the tab is hidden.
  document.addEventListener('visibilitychange', () => root.classList.toggle('motion-paused', document.hidden));

  /* ── Navigation model ─────────────────────────────────────────────────── */
  const LABELS = {
    dashboard: { employee: ['Home', 'হোম'], staff: ['Overview', 'সারসংক্ষেপ'], icon: 'home' },
    tickets: { employee: ['My requests', 'আমার অনুরোধ'], staff: ['Requests', 'অনুরোধসমূহ'], icon: 'requests' },
    assets: { employee: ['Device health', 'ডিভাইসের অবস্থা'], staff: ['Devices', 'ডিভাইস ও সরঞ্জাম'], icon: 'device' },
    notifications: { all: ['Notifications', 'নোটিফিকেশন'], icon: 'bell' },
    kb: { employee: ['Help guides', 'সহায়তা নির্দেশিকা'], staff: ['Knowledge base', 'জ্ঞানভান্ডার'], icon: 'book' },
    catalog: { all: ['IT services', 'আইটি সেবা'], icon: 'grid' },
    assistant: { all: ['Ask AIIT', 'AIIT-কে জিজ্ঞেস করুন'], icon: 'spark' },
    approvals: { all: ['Approvals', 'অনুমোদন'], icon: 'check' },
    terminal: { all: ['Automation', 'অটোমেশন'], icon: 'terminal' },
    sla: { all: ['Reports & SLAs', 'প্রতিবেদন ও সময়সীমা'], icon: 'chart' },
    cto: { all: ['Escalations', 'এসকেলেশন'], icon: 'alert' },
    audit: { it: ['Audit & system', 'অডিট ও সিস্টেম'], cto: ['Security & audit', 'নিরাপত্তা ও অডিট'], icon: 'shield' },
    profile: { all: ['Profile & settings', 'প্রোফাইল ও সেটিংস'], icon: 'user' },
  };
  const LAYOUT = {
    EMPLOYEE: { group: 'employee', primary: ['dashboard', 'tickets', 'assets', 'notifications'], secondary: [], menu: ['profile', 'kb', 'catalog'] },
    CUSTOMER: { group: 'employee', primary: ['dashboard', 'tickets', 'notifications'], secondary: [], menu: ['profile', 'kb', 'catalog'] },
    IT_ADMIN: { group: 'staff', primary: ['dashboard', 'tickets', 'approvals', 'assets', 'terminal', 'kb', 'notifications'],
      secondary: ['sla', 'cto', 'audit'], secondaryLabel: ['Administration', 'প্রশাসন'], menu: ['assistant', 'catalog', 'profile'] },
    CTO: { group: 'staff', primary: ['dashboard', 'cto', 'approvals', 'sla', 'tickets', 'assets', 'notifications'],
      secondary: ['audit', 'terminal', 'kb'], secondaryLabel: ['Governance', 'পরিচালনা'], menu: ['assistant', 'catalog', 'profile'] },
  };
  let currentRole = null;
  const layout = () => LAYOUT[currentRole] || LAYOUT.EMPLOYEE;
  const tabButton = name => byId('tab-btn-' + name);

  function labelFor(name) {
    const entry = LABELS[name];
    if (!entry) return name;
    const pair = entry.all || (currentRole === 'CTO' && entry.cto) || (currentRole === 'IT_ADMIN' && entry.it) ||
      entry[layout().group] || entry.employee || entry.staff || entry.it;
    return say(pair[0], pair[1]);
  }

  function labelNav() {
    for (const name of Object.keys(LABELS)) {
      const button = tabButton(name);
      if (!button) continue;
      const count = button.querySelector('.nav-count');
      button.innerHTML = icon(LABELS[name].icon) + '<span class="nav-label">' + escape(labelFor(name)) + '</span>';
      if (count) button.append(count);
      if (button.closest('#workspace-navigation') && !button.closest('#nav-parking')) button.title = labelFor(name);
    }
    const ticketsTitle = byId('tickets-view-title');
    if (ticketsTitle) ticketsTitle.textContent = labelFor('tickets');
    const sec = byId('nav-secondary-label');
    if (sec) sec.textContent = layout().secondaryLabel ? say(...layout().secondaryLabel) : '';
    const nav = byId('workspace-navigation');
    if (nav) nav.setAttribute('aria-label', say('Main navigation', 'মূল মেনু'));
  }

  function arrange(user) {
    currentRole = user?.roleName || null;
    const parking = byId('nav-parking');
    const primary = byId('nav-primary');
    const secondary = byId('nav-secondary');
    if (!parking || !primary || !secondary) return;
    const conf = layout();
    body.dataset.roleGroup = conf.group;
    body.dataset.role = currentRole || '';
    // Everything returns to the hidden parking area first, so no stale view survives a role change.
    for (const button of document.querySelectorAll('.tab-btn')) parking.append(button);
    for (const name of conf.primary) { const b = tabButton(name); if (b && !b.hidden) primary.append(b); }
    for (const name of conf.secondary) { const b = tabButton(name); if (b && !b.hidden) secondary.append(b); }
    secondary.hidden = !conf.secondary.length;
    labelNav();
    renderAccount();
    requestAnimationFrame(moveIndicator);
  }

  /* ── Account menu (profile, help, services, motion, sign out) ─────────── */
  function initials(name) {
    return String(name || '?').replace(/\(.*?\)/g, '').trim().split(/\s+/).slice(0, 2).map(part => part[0] || '').join('').toUpperCase() || '?';
  }
  function escape(value) {
    return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // Sign-out and an ended session remove the account menu. Its view buttons go back to parking first,
  // so the next person's menu is rebuilt from the same buttons and none of the previous identity remains.
  function clearAccount() {
    const host = byId('user-header-controls');
    if (!host) return;
    toggleMenu(false);
    host.querySelectorAll('.tab-btn').forEach(b => byId('nav-parking')?.append(b));
    host.replaceChildren();
    delete host.dataset.signature;
  }

  function renderAccount() {
    const host = byId('user-header-controls');
    if (!host || typeof currentUser === 'undefined' || !currentUser) return;
    const mod = window.AIIT_I18N;
    const role = currentUser.roleName;
    const friendlyRole = mod ? mod.t('role_' + role) : role;
    const lang = mod ? mod.lang : document.documentElement.lang;
    const signature = [currentUser.id, currentUser.displayName, role, currentUser.sbuCode, lang].join('|');
    const wasOpen = byId('account-menu')?.classList.contains('open') || false;
    if (host.dataset.signature === signature && byId('account-menu-btn')) {
      // Same person and language: keep the open menu and focus where they are; only refresh the view list.
      const views = byId('account-menu-views');
      views.querySelectorAll('.tab-btn').forEach(b => { if (b.hidden) byId('nav-parking')?.append(b); });
      for (const name of layout().menu) { const b = tabButton(name); if (b && !b.hidden && b.parentElement !== views) views.append(b); }
      labelNav();
      return;
    }
    host.dataset.signature = signature;
    const parked = [];
    // Views in the menu are the same tab buttons; keep them before rebuilding.
    host.querySelectorAll('.tab-btn').forEach(b => { parked.push(b); byId('nav-parking')?.append(b); });
    host.innerHTML =
      '<button type="button" class="account-btn" id="account-menu-btn" aria-haspopup="true" aria-expanded="false" aria-controls="account-menu">' +
        '<span class="avatar" aria-hidden="true">' + escape(initials(currentUser.displayName)) + '</span>' +
        '<span class="account-text"><span data-testid="active-user-badge"><strong>' + escape(currentUser.displayName) + '</strong> (' +
          escape(friendlyRole) + '<span class="sr-only"> ' + escape(role) + '</span> • ' + escape(currentUser.sbuCode) + ')</span>' +
        '<span class="account-role" aria-hidden="true">' + escape(friendlyRole) + ' · ' + escape(currentUser.sbuCode) + '</span></span>' +
        '<span class="sr-only">' + escape(say('Open account menu', 'অ্যাকাউন্ট মেনু খুলুন')) + '</span>' +
      '</button>' +
      '<div class="account-menu" id="account-menu" aria-label="' + escape(say('Account', 'অ্যাকাউন্ট')) + '">' +
        '<div class="account-menu-head"><strong>' + escape(currentUser.displayName) + '</strong><span>' + escape(currentUser.email || '') + '</span></div>' +
        '<div id="account-menu-views"></div>' +
        '<div class="menu-sep" role="separator"></div>' +
        '<button type="button" class="menu-item" id="motion-toggle" role="switch" aria-checked="' + String(root.dataset.motion === 'reduced') + '">' +
          icon('motion') + '<span>' + escape(say('Reduce motion', 'অ্যানিমেশন কমান')) + '</span><span class="menu-switch" aria-hidden="true"></span></button>' +
        '<div class="menu-sep" role="separator"></div>' +
        '<button id="logout-btn" class="menu-item danger" type="button">' + icon('logout') + '<span>' + escape(mod ? mod.t('signOut') : 'Sign out') + '</span></button>' +
      '</div>';
    const views = byId('account-menu-views');
    for (const name of layout().menu) { const b = tabButton(name); if (b && !b.hidden) views.append(b); }
    labelNav();
    const button = byId('account-menu-btn');
    const menu = byId('account-menu');
    button.onclick = () => toggleMenu(!menu.classList.contains('open'));
    views.addEventListener('click', event => { if (event.target.closest('.tab-btn')) toggleMenu(false); });
    byId('motion-toggle').onclick = event => {
      const on = root.dataset.motion !== 'reduced';
      setReducedMotion(on);
      event.currentTarget.setAttribute('aria-checked', String(on));
    };
    if (wasOpen) toggleMenu(true);
  }

  function toggleMenu(open, restoreFocus = false) {
    const menu = byId('account-menu');
    const button = byId('account-menu-btn');
    if (!menu || !button) return;
    menu.classList.toggle('open', open);
    button.setAttribute('aria-expanded', String(open));
    if (open) (menu.querySelector('.tab-btn, .menu-item'))?.focus({ preventScroll: true });
    else if (restoreFocus) button.focus();
  }
  document.addEventListener('click', event => {
    const menu = byId('account-menu');
    if (menu?.classList.contains('open') && !event.target.closest('#user-header-controls')) toggleMenu(false);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && byId('account-menu')?.classList.contains('open')) { event.stopPropagation(); toggleMenu(false, true); }
  }, true);
  document.addEventListener('focusin', event => {
    if (byId('account-menu')?.classList.contains('open') && !event.target.closest('#user-header-controls')) toggleMenu(false);
  });
  // The sign-out handler is attached by portal.js; close the menu first so a failure message stays readable.
  document.addEventListener('click', event => { if (event.target.closest('#logout-btn')) toggleMenu(false); }, true);

  /* ── Navigation indicator and view transitions ────────────────────────── */
  function activeNavButton() {
    const view = body.dataset.view;
    const inNav = b => Boolean(b && (b.closest('#nav-primary') || b.closest('#nav-secondary')));
    // Ask AIIT and the request form continue the employee's Home and My requests journeys.
    const target = view === 'assistant' && !inNav(tabButton('assistant')) && layout().group === 'employee' ? 'dashboard'
      : view === 'create' && layout().group === 'employee' ? 'dashboard' : view;
    const button = tabButton(target);
    return inNav(button) ? button : null;
  }
  function moveIndicator() {
    const indicator = byId('nav-indicator');
    const nav = byId('workspace-navigation');
    if (!indicator || !nav) return;
    const button = activeNavButton();
    document.querySelectorAll('#workspace-navigation .tab-btn').forEach(b => b.removeAttribute('aria-current'));
    if (!button || !button.offsetParent) { indicator.classList.remove('ready'); return; }
    button.setAttribute('aria-current', 'page');
    const top = button.getBoundingClientRect().top - nav.getBoundingClientRect().top + nav.scrollTop;
    indicator.style.height = button.offsetHeight + 'px';
    indicator.style.left = button.offsetLeft + 'px';
    indicator.style.width = button.offsetWidth + 'px';
    indicator.style.right = 'auto';
    indicator.style.transform = 'translateY(' + top + 'px)';
    indicator.classList.add('ready');
  }
  addEventListener('resize', () => requestAnimationFrame(moveIndicator));
  byId('workspace-navigation')?.addEventListener('transitionend', event => { if (event.propertyName === 'width') moveIndicator(); });

  const TITLES = { dashboard: null };
  function afterSwitch(name) {
    const previous = body.dataset.view;
    body.dataset.view = name;
    const inner = document.querySelector('.workspace-inner');
    if (inner) inner.classList.toggle('is-home', name === 'dashboard');
    const panel = byId('tab-' + name);
    if (panel && previous !== name && !reducedMotion()) {
      panel.classList.remove('view-enter');
      void panel.offsetWidth; // restart the entrance animation
      panel.classList.add('view-enter');
    }
    if (previous && previous !== name) scrollTo({ top: 0, behavior: 'auto' });
    const label = name === 'dashboard' ? null : labelFor(name);
    document.title = (label && TITLES[name] !== null ? label + ' · ' : '') + 'AIIT';
    toggleMenu(false);
    requestAnimationFrame(moveIndicator);
  }

  function wrapSwitchTab() {
    if (typeof window.switchTab !== 'function' || window.switchTab.__shell) return;
    const original = window.switchTab;
    const wrapped = function (name) { original(name); afterSwitch(name); };
    wrapped.__shell = true;
    window.switchTab = wrapped;
  }
  wrapSwitchTab();

  byId('app-menu')?.addEventListener('click', () => setTimeout(moveIndicator, 340));
  // Mobile drawer: the scrim closes it. (Escape is handled by portal.js and returns focus to the menu button.)
  byId('nav-scrim')?.addEventListener('click', () => {
    body.classList.remove('nav-open');
    if (typeof syncNavigation === 'function') syncNavigation();
  });

  /* ── Counts on navigation items (real summary data only) ──────────────── */
  function setCount(name, value, alert = false) {
    const button = tabButton(name);
    if (!button) return;
    let badge = button.querySelector('.nav-count');
    if (!value) { badge?.remove(); return; }
    if (!badge) { badge = document.createElement('span'); badge.className = 'nav-count'; button.append(badge); }
    badge.textContent = String(value);
    badge.classList.toggle('is-alert', alert);
    badge.setAttribute('aria-label', say(value + ' waiting', value + 'টি অপেক্ষমাণ'));
  }
  function updateCounts(summary) {
    if (!summary || !currentRole) return;
    if (layout().group === 'staff') {
      setCount('approvals', summary.pendingApprovals);
      setCount('cto', summary.escalatedToCTO, true);
      setCount('tickets', 0);
    } else {
      setCount('tickets', summary.aiResolvedPendingConfirmation);
    }
  }
  function wrapRefresh() {
    if (typeof window.refreshAllData !== 'function' || window.refreshAllData.__shell) return;
    const original = window.refreshAllData;
    const wrapped = async function () {
      const result = await original.apply(this, arguments);
      updateCounts(typeof lastSummary !== 'undefined' ? lastSummary : null);
      return result;
    };
    wrapped.__shell = true;
    window.refreshAllData = wrapped;
  }
  wrapRefresh();

  /* ── Count-up for numeric metrics; staggered entrances ────────────────── */
  function countUp(el) {
    const text = el.textContent.trim();
    if (!/^\d{1,6}$/.test(text) || el.dataset.counted === text) return;
    el.dataset.counted = text;
    const target = Number(text);
    if (reducedMotion() || target === 0 || document.hidden) return;
    const start = performance.now();
    const duration = Math.min(900, 360 + target * 40);
    const step = now => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      if (el.dataset.counted !== text) return; // replaced by a newer value
      el.textContent = String(Math.round(target * eased));
      if (t < 1) requestAnimationFrame(step); else el.textContent = text;
    };
    requestAnimationFrame(step);
  }
  function stagger(container) {
    [...container.children].forEach((child, index) => child.style.setProperty('--i', String(Math.min(index, 12))));
  }
  const observer = new MutationObserver(records => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.matches('.metric-value')) countUp(node);
        node.querySelectorAll?.('.metric-value, [data-count]').forEach(countUp);
        if (node.parentElement?.hasAttribute('data-stagger')) stagger(node.parentElement);
        node.querySelectorAll?.('[data-stagger]').forEach(stagger);
      }
    }
  });
  const workspace = byId('workspace-section');
  if (workspace) observer.observe(workspace, { childList: true, subtree: true });

  /* ── Ask AIIT: thinking state, auto-growing composer, smooth scrolling ── */
  const ask = byId('ask-aiit');
  const feedback = byId('assistant-feedback');
  if (ask && feedback) {
    new MutationObserver(() => {
      const busy = Boolean(feedback.textContent.trim()) && byId('assistant-input')?.disabled;
      ask.classList.toggle('is-busy', busy);
      ask.querySelector('.ask-avatar')?.classList.toggle('is-thinking', busy);
      ask.setAttribute('aria-busy', String(busy));
    }).observe(feedback, { childList: true, characterData: true, subtree: true });
  }
  function autoGrow(textarea) {
    if (!textarea) return;
    const fit = () => { textarea.style.height = 'auto'; textarea.style.height = Math.min(textarea.scrollHeight + 2, 200) + 'px'; };
    textarea.addEventListener('input', fit);
    fit();
  }
  autoGrow(byId('assistant-input'));
  const log = byId('assistant-messages');
  if (log) new MutationObserver(() => {
    log.scrollTo({ top: log.scrollHeight, behavior: reducedMotion() ? 'auto' : 'smooth' });
  }).observe(log, { childList: true });

  window.aiitShell = { arrange, labelNav, renderAccount, clearAccount, icon, reducedMotion, setReducedMotion, updateCounts, moveIndicator, autoGrow, closeMenu: () => toggleMenu(false) };

  // A session that was restored before this script loaded still gets its navigation.
  if (typeof currentUser !== 'undefined' && currentUser) arrange(currentUser);
  if (byId('tab-btn-dashboard')?.classList.contains('active')) body.dataset.view = body.dataset.view || 'dashboard';
})();
