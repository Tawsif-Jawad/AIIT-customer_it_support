/* AIIT employee support view embedded in the SOCC virtual workstation.
 * Served only from /app/workstation when AIIT_WORKSTATION_EMBED_ORIGIN is configured.
 * It reuses the normal AIIT portal, conversation engine and APIs; it adds no new backend
 * capability. Authorization stays in the AIIT API; this adapter only:
 *  - shows the three employee sections (Ask AIIT, My Requests, Notifications),
 *  - refuses to show the workspace for a non-employee session (accidental IT/CTO reuse),
 *  - opens the existing office sign-in in a top-level popup (the identity provider forbids framing),
 *  - talks to exactly one parent origin with postMessage (prefill a draft, open a section).
 * Prepared text is never sent automatically: the employee reviews and presses Send. */
(() => {
  const root = document.documentElement;
  const parentOrigin = root.dataset.embedParent;
  if (root.dataset.embed !== 'workstation' || !parentOrigin) return;
  if (window.top === window) { location.replace('/app'); return; } // only meaningful inside the workstation
  document.body.classList.add('aiit-embed');
  const lang = () => (window.AIIT_I18N?.lang === 'bn' ? 'bn' : 'en');
  const say = (en, bn) => (lang() === 'bn' ? bn : en);
  const byId = id => document.getElementById(id);
  const post = message => { try { window.parent.postMessage({ source: 'aiit-embed', ...message }, parentOrigin); } catch { /* parent gone */ } };
  let pendingDraft = null;
  let pendingTab = null;
  let state = 'loading';

  function setState(next, extra = {}) { state = next; post({ type: 'aiit:status', state: next, lang: lang(), ...extra }); }

  // ---- role guard: the workstation app is for employees only -------------------------
  function blockForRole(user) {
    byId('workspace-section').style.display = 'none';
    byId('login-section').style.display = 'none';
    let box = byId('embed-role-block');
    if (!box) {
      box = document.createElement('section');
      box.id = 'embed-role-block';
      box.className = 'card embed-role-block';
      byId('global-feedback').after(box);
    }
    box.hidden = false;
    box.replaceChildren();
    const h = document.createElement('h2');
    h.textContent = say('This IT Support app is for employees', 'এই আইটি সাপোর্ট অ্যাপ কর্মীদের জন্য');
    const p = document.createElement('p');
    p.textContent = say(
      'This browser is signed in to AIIT with a staff account (' + (user.roleName === 'CTO' ? 'CTO' : 'IT') + '). Staff tools are not available inside the employee computer. Sign out, then sign in with the employee\'s own office account.',
      'এই ব্রাউজারে AIIT-এ একটি কর্মী-নয় এমন (স্টাফ) অ্যাকাউন্টে সাইন ইন করা আছে। কর্মীর কম্পিউটারে স্টাফ সরঞ্জাম পাওয়া যায় না। সাইন আউট করে কর্মীর নিজের অফিস অ্যাকাউন্টে সাইন ইন করুন।');
    const out = document.createElement('button');
    out.type = 'button'; out.className = 'btn-primary'; out.id = 'embed-role-signout';
    out.textContent = say('Sign out', 'সাইন আউট');
    out.onclick = async () => { try { await apiFetch('/api/auth/logout', { method: 'POST', body: '{}' }); } catch { /* reload either way */ } location.reload(); };
    box.append(h, p, out);
    setState('blocked-role');
  }

  const original = window.renderAuthenticatedWorkspace;
  if (typeof original === 'function') {
    window.renderAuthenticatedWorkspace = async function embeddedWorkspace() {
      if (!currentUser || currentUser.roleName !== 'EMPLOYEE') { blockForRole(currentUser || {}); return; }
      const box = byId('embed-role-block'); if (box) box.hidden = true;
      await original.apply(this, arguments);
      arrange();
      setState('ready', { account: currentUser.email });
    };
  }

  // ---- employee layout: Ask AIIT, My Requests, Notifications -------------------------
  const SECTIONS = ['assistant', 'tickets', 'notifications'];
  function arrange() {
    document.querySelectorAll('#workspace-navigation .tab-btn').forEach(b => { b.hidden = !SECTIONS.includes(b.dataset.tab); });
    const nav = byId('workspace-navigation');
    for (const tab of SECTIONS) { const b = byId('tab-btn-' + tab); if (b) nav.append(b); }
    const heading = byId('assistant-heading'); const sub = byId('assistant-subtitle');
    if (heading) heading.textContent = say('How can I help you?', 'আমি কীভাবে সাহায্য করতে পারি?');
    if (sub) sub.textContent = say("Tell me what's not working on your computer.", 'আপনার কম্পিউটারে কী কাজ করছে না, আমাকে জানান।');
    addShortcuts();
    switchTab(pendingTab || 'assistant');
    pendingTab = null;
    if (pendingDraft !== null) { applyDraft(pendingDraft); pendingDraft = null; }
  }

  const SHORTCUTS = [
    ['Email problem', 'ইমেইলের সমস্যা', 'I have a problem with my email.', 'আমার ইমেইলে সমস্যা হচ্ছে।'],
    ['Network problem', 'নেটওয়ার্কের সমস্যা', 'I have a problem with the office network.', 'অফিস নেটওয়ার্কে আমার সমস্যা হচ্ছে।'],
    ['Computer problem', 'কম্পিউটারের সমস্যা', 'I have a problem with my computer.', 'আমার কম্পিউটারে সমস্যা হচ্ছে।'],
    ['File access problem', 'ফাইল খোলার সমস্যা', 'I cannot access my shared office files.', 'আমি অফিসের শেয়ার করা ফাইল খুলতে পারছি না।'],
    ['Account or login problem', 'অ্যাকাউন্ট বা লগইনের সমস্যা', 'I cannot sign in to my account.', 'আমি আমার অ্যাকাউন্টে সাইন ইন করতে পারছি না।'],
  ];
  function addShortcuts() {
    let bar = byId('embed-shortcuts');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'embed-shortcuts';
      bar.className = 'embed-shortcuts';
      bar.setAttribute('role', 'group');
      byId('assistant-form')?.before(bar);
    }
    bar.setAttribute('aria-label', say('Common problems', 'সাধারণ সমস্যা'));
    bar.replaceChildren(...SHORTCUTS.map(([en, bn, textEn, textBn]) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'btn-secondary';
      b.textContent = say(en, bn);
      b.onclick = () => applyDraft(say(textEn, textBn)); // prepares text only; never sends
      return b;
    }));
  }

  function applyDraft(text) {
    const input = byId('assistant-input');
    if (!input) return;
    switchTab('assistant');
    input.value = String(text).slice(0, 2000);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
    const fb = byId('assistant-feedback');
    if (fb) fb.textContent = say('We prepared a description from what your computer showed. Check it, change it if you like, then press Send.',
      'আপনার কম্পিউটারে যা দেখা গেছে তা থেকে একটি বিবরণ লিখে দিয়েছি। দেখে নিন, চাইলে বদলান, তারপর পাঠান চাপুন।');
  }

  // ---- sign-in in a top-level popup (the identity provider refuses to be framed) ------
  document.addEventListener('click', event => {
    const link = event.target.closest?.('#enterprise-login-btn');
    if (!link) return;
    event.preventDefault();
    const popup = window.open(link.getAttribute('href'), 'aiit-signin', 'popup,width=520,height=720');
    if (!popup) { showFeedback(say('Allow pop-ups for this page to sign in.', 'সাইন ইন করতে এই পাতার পপ-আপ চালু করুন।'), 'error'); return; }
    const started = Date.now();
    const timer = setInterval(async () => {
      if (Date.now() - started > 5 * 60_000) { clearInterval(timer); return; }
      const me = await fetch('/api/auth/me', { headers: { Accept: 'application/json' } }).then(r => (r.ok ? r.json() : null)).catch(() => null);
      if (me?.user) { clearInterval(timer); try { popup.close(); } catch { /* user closed it */ } location.reload(); }
      else if (popup.closed) clearInterval(timer);
    }, 1000);
  }, true);

  // ---- messages from the workstation (one exact origin, from the parent window only) --
  window.addEventListener('message', event => {
    if (event.origin !== parentOrigin || event.source !== window.parent) return;
    const data = event.data;
    if (!data || data.source !== 'socc-workstation' || typeof data.type !== 'string') return;
    if (data.type === 'aiit:prefill' && typeof data.text === 'string') {
      if (state === 'ready') applyDraft(data.text); else pendingDraft = data.text;
    } else if (data.type === 'aiit:open' && SECTIONS.includes(data.tab)) {
      if (state === 'ready') switchTab(data.tab); else pendingTab = data.tab;
    } else if (data.type === 'aiit:lang' && ['en', 'bn'].includes(data.lang) && data.lang !== lang()) {
      const select = byId('lang-select');
      if (select) { select.value = data.lang; select.dispatchEvent(new Event('change', { bubbles: true })); }
      if (state === 'ready') arrange();
    } else if (data.type === 'aiit:ping') {
      setState(state);
    }
  });

  // Report sign-in state once the portal has decided.
  const loginSection = byId('login-section');
  new MutationObserver(() => {
    if (loginSection.style.display !== 'none' && state !== 'signed-out') setState('signed-out');
  }).observe(loginSection, { attributes: true, attributeFilter: ['style'] });
  setState('loading');
  // The portal may already have rendered before this adapter loaded.
  if (document.body.classList.contains('authenticated') && currentUser) {
    if (currentUser.roleName !== 'EMPLOYEE') blockForRole(currentUser);
    else { arrange(); setState('ready', { account: currentUser.email }); }
  }
})();
