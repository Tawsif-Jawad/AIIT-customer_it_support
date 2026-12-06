/* Permission Card: Detect -> Ask permission -> Auto-fix -> Verify for one allowlisted safe fix on the
 * employee's own device. The server decides everything (eligibility, preview digest, single-use consent,
 * dispatch, independent readback); this card only shows honest state and sends the owner's explicit click.
 * Nothing here is driven by AI text. */
(() => {
  const lang = () => (window.AIIT_I18N?.lang === 'bn' ? 'bn' : 'en');
  const say = (en, bn) => (lang() === 'bn' ? bn : en);
  const nonces = new Map();
  const polls = new Map();
  const el = (tag, cls, text) => { const node = document.createElement(tag); if (cls) node.className = cls; if (text !== undefined) node.textContent = text; return node; };
  const route = (id, path) => '/api/device-health/incidents/' + encodeURIComponent(id) + '/' + path;
  const post = (id, path, body = {}) => apiFetch(route(id, path), { method: 'POST', body: JSON.stringify(body) });

  const STATES = {
    PREPARING: () => say('Checking exactly what the safe fix would touch…', 'নিরাপদ সমাধান ঠিক কী কী স্পর্শ করবে তা দেখা হচ্ছে…'),
    RUNNING: () => say('Running safe fix…', 'নিরাপদ সমাধান চলছে…'),
    VERIFYING: () => say('Verifying result…', 'ফলাফল যাচাই করা হচ্ছে…'),
  };

  function button(cls, id, text, onclick) {
    const b = el('button', cls, text);
    b.type = 'button';
    if (id) b.id = id;
    b.onclick = onclick;
    return b;
  }

  function handOff(incident, handoff) {
    const text = handoff?.description || say('I would like IT help with a device notice: ', 'ডিভাইসের এই সতর্কবার্তার জন্য আইটি সাহায্য চাই: ') + incident.title;
    window.aiitAssistant?.requestIt(text);
  }

  /** Renders (or re-renders) the card for one incident into `host`. */
  function render(host, incident, metricLine) {
    const fix = incident?.safeFix;
    host.replaceChildren();
    if (!fix || fix.state === 'NONE') return;
    const card = el('section', 'safe-fix-card safe-fix-' + fix.state.toLowerCase());
    card.id = 'safe-fix-card';
    card.setAttribute('aria-live', 'polite');
    card.dataset.state = fix.state;

    const detected = el('div', 'safe-fix-detected');
    detected.append(el('span', 'safe-fix-label', say('What AIIT detected', 'AIIT যা শনাক্ত করেছে')),
      el('strong', '', incident.title), el('p', '', incident.summary || ''));
    if (metricLine) detected.append(el('p', 'safe-fix-metric', metricLine));
    card.append(detected);

    if (fix.state === 'IT_ONLY') {
      card.append(el('p', 'safe-fix-note', fix.reason || say('IT Support handles this issue.', 'এই সমস্যাটি আইটি সাপোর্ট দেখবে।')));
      host.append(card);
      return;
    }

    const plan = el('div', 'safe-fix-plan');
    plan.append(el('span', 'safe-fix-label', say('Safe fix', 'নিরাপদ সমাধান')), el('strong', '', fix.title || ''), el('p', '', fix.willDo || ''));
    const wont = el('ul', 'safe-fix-wont');
    for (const line of fix.wontTouch || []) wont.append(el('li', '', line));
    plan.append(wont);
    if (fix.preview && typeof fix.preview.files === 'number' && fix.preview.files > 0) {
      plan.append(el('p', 'safe-fix-metric', say(fix.preview.files + ' temporary items will move to a holding folder.', fix.preview.files + 'টি অস্থায়ী ফাইল একটি নিরাপদ ফোল্ডারে সরানো হবে।')));
    }
    card.append(plan);

    const actions = el('div', 'safe-fix-actions');
    const askIt = () => button('btn-secondary', 'safe-fix-ask-it', say('Ask IT Support Instead', 'এর বদলে আইটি সাপোর্টকে বলুন'), () => handOff(incident));
    const status = el('p', 'safe-fix-status');
    status.setAttribute('role', 'status');

    if (fix.state === 'AVAILABLE' || fix.state === 'EXPIRED' || (fix.state === 'READY' && !nonces.has(incident.id))) {
      actions.append(button('btn-primary', 'safe-fix-preview', say('Preview Safe Fix', 'নিরাপদ সমাধান দেখুন'), async event => {
        event.target.disabled = true;
        try {
          const data = await post(incident.id, 'prepare-safe-fix');
          if (data.consentNonce) nonces.set(incident.id, data.consentNonce);
          incident.safeFix = data.safeFix;
          render(host, incident, metricLine);
          watch(host, incident, metricLine);
        } catch (error) { status.textContent = error.message; event.target.disabled = false; }
      }), askIt());
    } else if (fix.state === 'READY') {
      actions.append(button('btn-primary', 'safe-fix-approve', say('Approve & Run Safe Fix', 'অনুমোদন দিন ও নিরাপদ সমাধান চালান'), async event => {
        event.target.disabled = true;
        try {
          const data = await post(incident.id, 'consent-fix', { manifestDigest: fix.manifestDigest, consentNonce: nonces.get(incident.id) });
          nonces.delete(incident.id);
          incident.safeFix = data.safeFix;
          render(host, incident, metricLine);
          watch(host, incident, metricLine);
        } catch (error) { nonces.delete(incident.id); status.textContent = error.message; event.target.disabled = false; }
      }), askIt());
    } else if (STATES[fix.state]) {
      const progress = el('p', 'safe-fix-progress', STATES[fix.state]());
      progress.prepend(el('span', 'safe-fix-spinner'));
      card.append(progress);
    } else if (fix.state === 'FIXED') {
      card.append(el('p', 'safe-fix-done', say('Fixed — Ready for you to check', 'ঠিক হয়েছে — এখন আপনি দেখে নিন')));
      actions.append(button('btn-primary', 'safe-fix-working', say("Yes, it's working", 'হ্যাঁ, এখন ঠিক আছে'), async () => {
        const data = await post(incident.id, 'safe-fix/feedback', { working: true });
        incident.safeFix = data.safeFix;
        render(host, incident, metricLine);
      }), button('btn-secondary', 'safe-fix-trouble', say('Still having trouble', 'এখনও সমস্যা হচ্ছে'), async () => {
        const data = await post(incident.id, 'safe-fix/feedback', { working: false });
        incident.safeFix = data.safeFix;
        render(host, incident, metricLine);
        handOff(incident, data.handoff);
      }));
    } else if (fix.state === 'FAILED' || fix.state === 'UNAVAILABLE') {
      card.append(el('p', 'safe-fix-note', (fix.reason ? fix.reason + ' ' : '') +
        say('AIIT is passing this to IT Support with the details.', 'AIIT বিস্তারিতসহ এটি আইটি সাপোর্টকে পাঠাচ্ছে।')));
      actions.append(button('btn-primary', 'safe-fix-handoff', say('Send to IT Support', 'আইটি সাপোর্টকে পাঠান'), async () => {
        const data = await post(incident.id, 'safe-fix/feedback', { working: false }).catch(() => ({}));
        handOff(incident, data.handoff);
      }));
    } else if (fix.state === 'CONFIRMED') {
      card.append(el('p', 'safe-fix-done', say('Great — glad it is working again.', 'দারুণ — এখন আবার ঠিকমতো চলছে।')));
    } else if (fix.state === 'HANDED_OFF') {
      card.append(el('p', 'safe-fix-note', say('IT Support has the details and will follow up.', 'আইটি সাপোর্টের কাছে বিস্তারিত আছে, তারা যোগাযোগ করবে।')));
    }
    if (actions.childElementCount) card.append(actions);
    card.append(status);
    host.append(card);
  }

  /** Polls while the server is working; stops on any settled state or after three minutes. */
  function watch(host, incident, metricLine) {
    clearTimeout(polls.get(incident.id));
    const started = Date.now();
    const tick = async () => {
      if (!host.isConnected || Date.now() - started > 180000) return;
      if (!['PREPARING', 'RUNNING', 'VERIFYING'].includes(incident.safeFix?.state)) return;
      try {
        const data = await apiFetch(route(incident.id, 'safe-fix'));
        if (data.safeFix) incident.safeFix = data.safeFix;
        render(host, incident, metricLine);
        if (['FAILED', 'UNAVAILABLE'].includes(data.safeFix?.state) && data.handoff) host.dataset.handoff = JSON.stringify(data.handoff);
      } catch { /* keep the last honest state */ }
      polls.set(incident.id, setTimeout(tick, 2000));
    };
    polls.set(incident.id, setTimeout(tick, 1500));
  }

  window.aiitSafeFix = {
    /** Shows the card for the first open incident on the person's own device that has a safe-fix view. */
    mount(host, incident, metricLine) {
      render(host, incident, metricLine);
      watch(host, incident, metricLine);
    },
  };
})();
