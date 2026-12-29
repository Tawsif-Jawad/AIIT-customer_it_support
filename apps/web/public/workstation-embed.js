/* Reuses the employee portal through the lab workstation API. The API verifies
 * both the workstation context and the current AIIT employee session. */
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

  function blockWorkstationIdentity() {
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
      'This computer is assigned to a specific office account. Open AIIT to sign out, then return here and try again.',
      'এই কম্পিউটারটি নির্দিষ্ট অফিস অ্যাকাউন্টের জন্য বরাদ্দ। সাইন আউট করতে AIIT খুলুন, তারপর এখানে ফিরে আবার চেষ্টা করুন।');
    const out = document.createElement('a');
    out.className = 'btn-primary'; out.href = '/app'; out.target = '_blank'; out.rel = 'noopener';
    out.textContent = say('Open AIIT', 'AIIT খুলুন');
    const retry = document.createElement('button');
    retry.type = 'button'; retry.className = 'btn-secondary';
    retry.textContent = say('Try again', 'আবার চেষ্টা করুন');
    retry.onclick = () => location.reload();
    box.append(h, p, out, retry);
    setState('blocked-role');
  }

  window.blockWorkstationIdentity = blockWorkstationIdentity;
  const original = window.renderAuthenticatedWorkspace;
  if (typeof original === 'function') {
    window.renderAuthenticatedWorkspace = async function embeddedWorkspace() {
      if (!currentUser || currentUser.roleName !== 'EMPLOYEE') { blockWorkstationIdentity(); return; }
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
    switchTab(pendingTab || 'assistant');
    pendingTab = null;
    retitle();
    if (pendingDraft !== null) { applyDraft(pendingDraft); pendingDraft = null; }
  }

  // The existing Ask AIIT engine already offers its own common-problem choices; only the
  // heading wording is adjusted for the workstation.
  function retitle() {
    const heading = byId('assistant-heading'); const sub = byId('assistant-subtitle');
    if (heading) heading.textContent = say('How can I help you?', 'আমি কীভাবে সাহায্য করতে পারি?');
    if (sub) sub.textContent = say("Tell me what's not working on your computer.", 'আপনার কম্পিউটারে কী কাজ করছে না, আমাকে জানান।');
  }
  const headingEl = byId('assistant-heading');
  if (headingEl) new MutationObserver(() => {
    const want = say('How can I help you?', 'আমি কীভাবে সাহায্য করতে পারি?');
    if (state === 'ready' && headingEl.textContent !== want) retitle();
  }).observe(headingEl, { childList: true, characterData: true, subtree: true });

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
    const timer = setInterval(() => {
      if (popup.closed || Date.now() - started > 5 * 60_000) { clearInterval(timer); return; }
      // The IdP is cross-origin. Wait for the callback's same-origin portal redirect
      // before checking the workstation session, so time spent typing uses no API budget.
      try {
        if (popup.location.origin !== location.origin || popup.location.pathname !== '/app') return;
      } catch { return; }
      clearInterval(timer);
      fetch(API_BASE + '/api/auth/me', { signal: AbortSignal.timeout(5000) }).then(response => {
        if (response.ok) { popup.close(); location.reload(); }
        else if (response.status === 403) showFeedback(say(
          'This account cannot use this computer. Sign out in the sign-in window and use the assigned office account.',
          'এই অ্যাকাউন্টটি এই কম্পিউটার ব্যবহার করতে পারবে না। সাইন-ইন উইন্ডো থেকে সাইন আউট করে নির্ধারিত অফিস অ্যাকাউন্ট ব্যবহার করুন।'), 'error');
        else showFeedback(say('Sign-in could not be verified. Try again.', 'সাইন-ইন যাচাই করা যায়নি। আবার চেষ্টা করুন।'), 'error');
      }).catch(() => showFeedback(say('Sign-in could not be verified. Try again.', 'সাইন-ইন যাচাই করা যায়নি। আবার চেষ্টা করুন।'), 'error'));
    }, 500);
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
    if (loginSection.style.display === 'none' || state === 'signed-out') return;
    // The parent discards the previous frame and issues a fresh launch after sign-out.
    setState('signed-out');
  }).observe(loginSection, { attributes: true, attributeFilter: ['style'] });
  setState('loading');
  // The portal may already have rendered before this adapter loaded.
  if (document.body.classList.contains('authenticated') && currentUser) {
    if (currentUser.roleName !== 'EMPLOYEE') blockWorkstationIdentity();
    else { arrange(); setState('ready', { account: currentUser.email }); }
  }
})();
