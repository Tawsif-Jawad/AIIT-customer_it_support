/* Proactive device health and AI usage views. Read-only except the IT acknowledgement,
 * which the API restricts to IT staff in the same business unit. Every response is
 * checked against the account and request sequence that asked for it, so a slow reply
 * can never paint another user's (or an older) view. */
(() => {
  const lang = () => (window.AIIT_I18N?.lang === 'bn' ? 'bn' : 'en');
  const say = (en, bn) => (lang() === 'bn' ? bn : en);
  const esc = value => (typeof escapeHtml === 'function' ? escapeHtml(String(value ?? '')) : String(value ?? ''));
  const embedded = () => document.documentElement.dataset.embed === 'workstation';
  const staff = () => ['IT_ADMIN', 'CTO'].includes(currentUser?.roleName);
  let seq = 0;
  // Home views re-render on every dashboard refresh; a short per-account cache keeps the
  // extra reads well inside the API's per-client rate limit.
  const cache = new Map();
  function cached(key, ttlMs, load, force = false) {
    const id = (currentUser?.id || '') + ':' + key;
    const hit = cache.get(id);
    if (!force && hit && Date.now() - hit.at < ttlMs) return hit.value;
    const value = load().catch(error => { cache.delete(id); throw error; });
    cache.set(id, { at: Date.now(), value });
    return value;
  }

  const signalName = signal => ({
    cpu: say('Processor', 'প্রসেসর'), memory: say('Memory', 'মেমরি'), storage: say('Storage', 'স্টোরেজ'),
    network: say('Network', 'নেটওয়ার্ক'), services: say('Background services', 'পটভূমির সেবা'),
  })[signal] || signal;
  const severityName = severity => ({
    LOW: say('Low', 'কম'), MEDIUM: say('Medium', 'মাঝারি'), HIGH: say('High', 'বেশি'), CRITICAL: say('Critical', 'গুরুতর'),
  })[severity] || severity;
  const when = iso => (iso ? new Date(iso).toLocaleString(lang() === 'bn' ? 'bn-BD' : undefined) : '');

  function postureCopy(item) {
    const open = (item.proactiveIncidents || []).filter(inc => inc.status === 'OPEN');
    if (open.length || item.status === 'ACTIONABLE' || item.healthPosture === 'UNHEALTHY') return {
      tone: 'warn', pill: say('Needs attention', 'মনোযোগ প্রয়োজন'),
      text: open[0]?.summary || say('AIIT noticed something on your device that may slow you down.', 'AIIT আপনার ডিভাইসে এমন কিছু দেখেছে যা কাজে সমস্যা করতে পারে।'),
      title: open[0]?.title || say('Your device needs a look', 'আপনার ডিভাইসটি দেখা দরকার'), incident: open[0] || null,
    };
    if (item.status === 'WATCHING' || item.healthPosture === 'WATCHING') return {
      tone: 'calm', pill: say('Watching', 'নজরে রাখা হচ্ছে'),
      text: say('AIIT is keeping an eye on your device. Nothing to do right now.', 'AIIT আপনার ডিভাইসে নজর রাখছে। এখন কিছু করার দরকার নেই।'),
    };
    if (item.status === 'RECOVERED' || item.healthPosture === 'RECOVERED') return {
      tone: 'good', pill: say('Recovered', 'স্বাভাবিক হয়েছে'),
      text: say('An earlier device problem has recovered.', 'আগের ডিভাইস সমস্যাটি ঠিক হয়েছে।'),
    };
    if (item.status === 'HEALTHY' || item.healthPosture === 'HEALTHY') return {
      tone: 'good', pill: say('Healthy', 'ভালো আছে'), text: say('Your device looks healthy.', 'আপনার ডিভাইস ভালো আছে।'),
    };
    if (item.status === 'OFFLINE' || item.healthPosture === 'OFFLINE') return {
      tone: 'muted', pill: say('Offline', 'অফলাইন'),
      text: say('Your device has not checked in recently.', 'আপনার ডিভাইস সম্প্রতি সংযোগ করেনি।'),
    };
    return null;
  }

  /** An enrolled computer that has not sent a reading yet. */
  const waitingCopy = () => ({ tone: 'muted', pill: say('Connected', 'সংযুক্ত'),
    text: say('AIIT is waiting for the first health reading from this computer.', 'AIIT এই কম্পিউটারের প্রথম তথ্যের অপেক্ষায় আছে।') });

  function thisComputer(item) {
    const line = document.createElement('p');
    line.className = 'muted-line this-computer';
    line.textContent = say('This computer: ', 'এই কম্পিউটার: ') + (item.displayName || item.hostname);
    return line;
  }

  async function guarded(load) {
    const mine = ++seq;
    const account = currentUser?.id;
    const result = await load();
    return mine === seq && account === currentUser?.id ? result : undefined;
  }

  /** Shown when the computer this browser runs on has no online AIIT device. */
  function launchNeededBanner(platform) {
    const el = document.createElement('section');
    el.className = 'health-banner health-warn';
    el.id = 'device-launch-needed';
    el.setAttribute('aria-label', say('Device health', 'ডিভাইসের অবস্থা'));
    const pill = document.createElement('span');
    pill.className = 'calm-pill pill-warn';
    pill.textContent = say('Not connected', 'যুক্ত নয়');
    const body = document.createElement('div');
    body.className = 'health-banner-body';
    const strong = document.createElement('strong');
    const name = platform === 'windows' ? say('this Windows PC', 'এই উইন্ডোজ কম্পিউটার')
      : platform === 'macos' ? say('this Mac', 'এই ম্যাক') : say('this computer', 'এই কম্পিউটার');
    strong.textContent = say('Open the AIIT app on ' + name, name + '-এ AIIT অ্যাপটি খুলুন');
    const text = document.createElement('p');
    text.textContent = platform === 'windows'
      ? say('Click AIIT in the Start menu or on the desktop. It starts the AIIT agent and opens this page connected to this PC, so checks are about this computer.',
        'স্টার্ট মেনু বা ডেস্কটপে AIIT-এ ক্লিক করুন। এটি AIIT এজেন্ট চালু করবে এবং এই কম্পিউটারের সাথে যুক্ত হয়ে এই পেজটি খুলবে।')
      : platform === 'macos'
        ? say('Open AIIT from the Dock, Applications or Spotlight. It starts the AIIT agent and opens this page connected to this Mac, so checks are about this computer.',
          'ডক, অ্যাপ্লিকেশনস বা স্পটলাইট থেকে AIIT খুলুন। এটি AIIT এজেন্ট চালু করবে এবং এই ম্যাকের সাথে যুক্ত হয়ে এই পেজটি খুলবে।')
        : say('Start the AIIT agent on this computer, then reload this page.', 'এই কম্পিউটারে AIIT এজেন্ট চালু করুন, তারপর পেজটি আবার লোড করুন।');
    body.append(strong, text);
    el.insertAdjacentHTML('afterbegin', supportGraphic('health', 'device-health-ring'));
    el.append(pill, body);
    return el;
  }

  /** The readings could not be fetched: say so, because an empty space would look like "nothing is wrong". */
  function loadFailed(retry) {
    const note = document.createElement('p');
    note.className = 'muted-line';
    note.id = 'device-health-failed';
    const again = document.createElement('button');
    again.type = 'button';
    again.className = 'btn-secondary';
    again.textContent = say('Try again', 'আবার চেষ্টা করুন');
    again.onclick = () => { again.disabled = true; retry().catch(() => {}); };
    note.append(say('Device health could not be loaded. ', 'ডিভাইসের অবস্থা লোড করা যায়নি। '), again);
    return note;
  }

  /** Employee home: one calm pill or banner for the person's own device. */
  async function renderEmployeeHealth() {
    const box = document.getElementById('device-health-banner');
    const panel = document.getElementById('device-health-panel');
    if (panel) panel.replaceChildren();
    if (!box) return;
    if (embedded() || !currentUser || currentUser.roleName !== 'EMPLOYEE') { box.replaceChildren(); return; }
    const data = await guarded(() => cached('health', 20000, () => apiFetch('/api/device-health')).catch(() => null));
    if (data === undefined) return;
    if (!data) { box.replaceChildren(loadFailed(renderEmployeeHealth)); return; }
    const items = data.items || [];
    const entries = items.map(item => ({ item, copy: postureCopy(item) }));
    // Opened from an enrolled computer: always this computer, also when another device of the person has a notice.
    const active = entries.find(entry => data.activeDeviceId && entry.item.deviceId === data.activeDeviceId);
    const copy = active ? { item: active.item, copy: active.copy || waitingCopy() }
      : entries.find(entry => entry.copy?.tone === 'warn') || entries.find(entry => entry.copy);
    box.replaceChildren();
    // This browser's computer is not online in AIIT: ask for the app here, never show another or an old device instead.
    if (data?.launchNeeded) {
      box.append(launchNeededBanner(data.launchNeeded));
      return;
    }
    if (!copy) return;
    const { item, copy: view } = copy;
    const el = document.createElement('section');
    el.className = 'health-banner health-' + view.tone;
    el.setAttribute('aria-label', say('Device health', 'ডিভাইসের অবস্থা'));
    const pill = document.createElement('span');
    pill.className = 'calm-pill pill-' + view.tone;
    pill.textContent = view.pill;
    const body = document.createElement('div');
    body.className = 'health-banner-body';
    const strong = document.createElement('strong');
    strong.textContent = view.title || item.displayName || say('Your device', 'আপনার ডিভাইস');
    const text = document.createElement('p');
    text.textContent = view.text;
    if (active) body.append(thisComputer(item));
    body.append(strong, text);
    el.insertAdjacentHTML('afterbegin', supportGraphic('health', 'device-health-ring'));
    el.append(pill, body);
    if (view.tone === 'warn') {
      const actions = document.createElement('div');
      actions.className = 'health-banner-actions';
      const inspect = document.createElement('button');
      inspect.type = 'button';
      inspect.className = 'btn-primary';
      inspect.id = 'health-inspect-ask';
      inspect.textContent = say('Inspect with Ask AIIT', 'Ask AIIT দিয়ে দেখুন');
      const topic = view.incident ? view.incident.title : say('a device health notice', 'ডিভাইসের অবস্থার সতর্কবার্তা');
      inspect.onclick = () => window.aiitAssistant?.ask(say(
        'AIIT noticed on my device: ' + topic + '. What can I safely check?',
        'AIIT আমার ডিভাইসে দেখেছে: ' + topic + '। আমি নিরাপদে কী দেখতে পারি?'));
      const help = document.createElement('button');
      help.type = 'button';
      help.className = 'btn-secondary';
      help.id = 'health-ask-it';
      help.textContent = say('Ask IT Support', 'আইটি সাপোর্টের সাহায্য চাই');
      help.onclick = () => window.aiitAssistant?.requestIt(say(
        'I would like IT help with a device notice: ' + topic + '.',
        'ডিভাইসের এই সতর্কবার্তার জন্য আইটি সাহায্য চাই: ' + topic + '।'));
      actions.append(inspect, help);
      el.append(actions);
    }
    box.append(el);
    // Permission Card for a confirmed LOW/MEDIUM issue with an eligible safe fix (state comes from the server).
    const fixable = view.incident?.safeFix && view.incident.safeFix.state !== 'NONE' ? view.incident : null;
    if (fixable && window.aiitSafeFix) {
      const host = document.createElement('div');
      host.className = 'safe-fix-slot';
      box.append(host);
      window.aiitSafeFix.mount(host, fixable, window.aiitMetricLine?.(item, fixable) || '');
    }
  }

  function metric(label, value, tone = '') {
    return '<div class="kpi' + (tone ? ' kpi-' + tone : '') + '"><span class="kpi-label">' + esc(label) +
      '</span><span class="kpi-value">' + esc(value) + '</span></div>';
  }

  function evidenceList(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return '';
    const rows = Object.entries(snapshot).slice(0, 12).map(([key, value]) =>
      '<div><dt>' + esc(key) + '</dt><dd>' + esc(typeof value === 'object' ? JSON.stringify(value) : value) + '</dd></div>');
    return rows.length ? '<dl class="evidence-grid">' + rows.join('') + '</dl>' : '';
  }

  function incidentDrawer(inc) {
    const open = inc.status === 'OPEN';
    return '<details class="drawer incident-drawer" data-incident="' + esc(inc.id) + '">' +
      '<summary><span class="calm-pill pill-' + (inc.severity === 'CRITICAL' || inc.severity === 'HIGH' ? 'danger' : open ? 'warn' : 'good') + '">' +
      esc(open ? severityName(inc.severity) : say('Recovered', 'স্বাভাবিক')) + '</span>' +
      '<span class="drawer-title">' + esc(inc.title) + '</span>' +
      '<span class="drawer-meta">' + esc((inc.displayName || inc.hostname || '') + ' · ' + signalName(inc.signal)) + '</span></summary>' +
      '<div class="drawer-body">' +
      '<p>' + esc(inc.technicalSummary || inc.summary || '') + '</p>' +
      '<p class="muted-line">' + esc(say('Opened ', 'শুরু ') + when(inc.openedAt) +
        ' · ' + say('confirmed by ', 'নিশ্চিত ') + inc.confirmationCount + say(' signed samples', 'টি স্বাক্ষরিত নমুনায়') +
        (inc.recoveredAt ? ' · ' + say('recovered ', 'স্বাভাবিক ') + when(inc.recoveredAt) : '')) + '</p>' +
      (inc.metricsSnapshot ? '<h4>' + esc(say('Signed telemetry evidence', 'স্বাক্ষরিত টেলিমেট্রি প্রমাণ')) + '</h4>' + evidenceList(inc.metricsSnapshot) : '') +
      (inc.recommendedDiagnosticCommandIds?.length
        ? '<p class="muted-line">' + esc(say('Read-only diagnostics suggested: ', 'প্রস্তাবিত শুধু-পড়ার পরীক্ষা: ') + inc.recommendedDiagnosticCommandIds.join(', ')) + '</p>' : '') +
      '<div class="drawer-actions">' +
      (inc.acknowledgedAt
        ? '<span class="calm-pill pill-good">' + esc(say('Acknowledged', 'স্বীকৃত')) + '</span>'
        : '<button type="button" class="btn-secondary btn-incident-ack" data-incident-id="' + esc(inc.id) + '">' + esc(say('Acknowledge', 'স্বীকার করুন')) + '</button>') +
      '<button type="button" class="btn-secondary" data-health-jump="approvals">' + esc(say('Review approvals', 'অনুমোদন দেখুন')) + '</button>' +
      '<button type="button" class="btn-secondary" data-health-jump="notifications">' + esc(say('Repair approval and revocation', 'মেরামতের অনুমোদন ও বাতিল')) + '</button>' +
      '</div></div></details>';
  }

  /** IT staff and CTO: fleet posture plus expandable signed evidence for each incident. */
  async function renderStaffHealth(force = false) {
    const panel = document.getElementById('device-health-panel');
    const banner = document.getElementById('device-health-banner');
    if (banner) banner.replaceChildren();
    if (!panel) return;
    if (!staff() || embedded()) { panel.replaceChildren(); return; }
    // One read: device posture plus incidents (staff receive the technical fields).
    const data = await guarded(() => cached('health', 20000, () => apiFetch('/api/device-health'), force).catch(() => null));
    if (data === undefined) return;
    if (!data) { panel.replaceChildren(loadFailed(() => renderStaffHealth(true))); return; }
    const devices = data.items || [];
    const items = devices.flatMap(device => device.proactiveIncidents || [])
      .sort((a, b) => String(b.openedAt).localeCompare(String(a.openedAt)));
    const posture = value => devices.filter(device => device.connectivity !== 'OFFLINE' && device.healthPosture === value).length;
    const summary = {
      monitoringEnabled: data.monitoringEnabled,
      onlineHealthy: posture('HEALTHY'), onlineWatching: posture('WATCHING'), onlineUnhealthy: posture('UNHEALTHY'),
      offline: devices.filter(device => device.healthPosture === 'OFFLINE' || device.connectivity === 'OFFLINE').length,
      openIncidents: items.filter(inc => inc.status === 'OPEN').length,
      criticalOpenIncidents: items.filter(inc => inc.status === 'OPEN' && inc.severity === 'CRITICAL').length,
    };
    const open = items.filter(inc => inc.status === 'OPEN');
    const recovered = items.filter(inc => inc.status !== 'OPEN').slice(0, 5);
    panel.innerHTML = '<section class="card health-card">' +
      '<div class="section-head"><div><h2>' + esc(say('Device health', 'ডিভাইসের অবস্থা')) + '</h2><p>' +
      esc(summary.monitoringEnabled
        ? say('Signed telemetry from managed devices in your business unit.', 'আপনার ইউনিটের পরিচালিত ডিভাইসের স্বাক্ষরিত টেলিমেট্রি।')
        : say('Proactive monitoring is off. Showing the last known state.', 'স্বয়ংক্রিয় পর্যবেক্ষণ বন্ধ আছে। সর্বশেষ জানা অবস্থা দেখানো হচ্ছে।')) +
      '</p></div><span class="calm-pill ' + (summary.criticalOpenIncidents ? 'pill-danger' : summary.openIncidents ? 'pill-warn' : 'pill-good') + '">' +
      esc(summary.openIncidents ? say(summary.openIncidents + ' open', summary.openIncidents + 'টি চলমান') : say('All clear', 'সব ঠিক আছে')) + '</span></div>' +
      '<div class="kpi-row">' +
      metric(say('Healthy', 'ভালো'), summary.onlineHealthy, 'good') +
      metric(say('Watching', 'নজরে'), summary.onlineWatching) +
      metric(say('Unhealthy', 'সমস্যা'), summary.onlineUnhealthy, summary.onlineUnhealthy ? 'warn' : '') +
      metric(say('Offline', 'অফলাইন'), summary.offline) +
      metric(say('Critical incidents', 'গুরুতর ঘটনা'), summary.criticalOpenIncidents, summary.criticalOpenIncidents ? 'danger' : '') +
      '</div>' +
      (open.length ? '<div class="drawer-list">' + open.map(incidentDrawer).join('') + '</div>'
        : '<p class="empty-state">' + esc(say('No open device incidents.', 'কোনো চলমান ডিভাইস সমস্যা নেই।')) + '</p>') +
      (recovered.length ? '<details class="drawer"><summary><span class="drawer-title">' + esc(say('Recently recovered', 'সম্প্রতি স্বাভাবিক')) +
        '</span><span class="drawer-meta">' + recovered.length + '</span></summary><div class="drawer-list">' + recovered.map(incidentDrawer).join('') + '</div></details>' : '') +
      '</section>';
    const active = devices.find(device => data.activeDeviceId && device.deviceId === data.activeDeviceId);
    if (active) {
      const view = postureCopy(active) || waitingCopy();
      const line = thisComputer(active);
      line.textContent += ' · ' + view.pill;
      panel.querySelector('.section-head').after(line);
    }
    panel.querySelectorAll('[data-health-jump]').forEach(button => { button.onclick = () => switchTab(button.dataset.healthJump); });
    panel.querySelectorAll('.btn-incident-ack').forEach(button => {
      button.onclick = async () => {
        button.disabled = true;
        try {
          await apiFetch('/api/device-health/incidents/' + encodeURIComponent(button.dataset.incidentId) + '/acknowledge', { method: 'POST', body: '{}' });
          await renderStaffHealth(true);
        } catch (error) {
          showFeedback(error.message, 'error');
          button.disabled = false;
        }
      };
    });
  }

  function renderHome() {
    const run = staff() ? renderStaffHealth : renderEmployeeHealth;
    return run().catch(() => {});
  }

  /** AI advisory usage from the latest audited activity (IT staff and CTO only). */
  async function renderAiUsage(target) {
    if (!target || !staff()) return;
    const account = currentUser.id;
    const [logs, tickets, sla] = await cached('usage', 60000, () => Promise.all([
      apiFetch('/api/audit-logs').catch(() => null),
      apiFetch('/api/tickets?pageSize=100').catch(() => null),
      apiFetch('/api/sla/status').catch(() => null),
    ]));
    if (account !== currentUser?.id || !target.isConnected) return;
    const runs = (logs?.items || []).map(row => row.details?.ai || row.details?.aiRuntime).filter(Boolean);
    const conversations = (logs?.items || []).filter(row => row.action === 'AI_ASSIST_CONVERSATION').length;
    const fallback = runs.filter(run => run.fallback).length;
    const grounded = runs.filter(run => run.grounded).length;
    const external = runs.filter(run => run.provider && !String(run.provider).startsWith('deterministic')).length;
    const latencies = runs.map(run => Number(run.latencyMs)).filter(Number.isFinite);
    const avgLatency = latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : null;
    const pct = (n, d) => (d ? Math.round((n / d) * 100) + '%' : '—');

    const days = [...Array(7)].map((_, i) => {
      const day = new Date();
      day.setHours(0, 0, 0, 0);
      day.setDate(day.getDate() - (6 - i));
      return day;
    });
    const counts = days.map(day => (tickets?.items || []).filter(t => {
      const created = new Date(t.createdAt);
      return created >= day && created < new Date(day.getTime() + 86400000);
    }).length);
    const peak = Math.max(1, ...counts);
    const slaItems = sla?.items || [];
    const onTarget = slaItems.filter(item => !item.breached).length;

    target.innerHTML = '<section class="card insight-card">' +
      '<div class="section-head"><div><h2>' + esc(say('Reliability and AI advisory', 'নির্ভরযোগ্যতা ও AI পরামর্শ')) + '</h2><p>' +
      esc(say('From the latest 100 audited actions and up to 100 recent requests.', 'সর্বশেষ ১০০টি নিরীক্ষিত কাজ ও সর্বোচ্চ ১০০টি সাম্প্রতিক অনুরোধ থেকে।')) + '</p></div></div>' +
      '<div class="kpi-row">' +
      metric(say('On-target requests', 'সময়মতো অনুরোধ'), pct(onTarget, slaItems.length), 'good') +
      metric(say('AI conversations', 'AI কথোপকথন'), conversations) +
      metric(say('AI runs audited', 'নিরীক্ষিত AI ব্যবহার'), runs.length) +
      metric(say('Grounded in approved guides', 'অনুমোদিত নির্দেশিকা-ভিত্তিক'), pct(grounded, runs.length)) +
      metric(say('Fell back to built-in rules', 'বিল্ট-ইন নিয়মে ফিরে গেছে'), pct(fallback, runs.length), fallback ? 'warn' : '') +
      metric(say('Live model share', 'লাইভ মডেলের অংশ'), pct(external, runs.length)) +
      metric(say('Average AI time', 'গড় AI সময়'), avgLatency === null ? '—' : avgLatency + ' ms') +
      '</div>' +
      '<div class="trend" role="img" aria-label="' + esc(say('Requests opened in the last 7 days: ', 'গত ৭ দিনে খোলা অনুরোধ: ') + counts.join(', ')) + '">' +
      counts.map((count, i) => '<div class="trend-bar"><span style="--h:' + Math.round((count / peak) * 100) + '%"></span><small>' +
        esc(days[i].toLocaleDateString(lang() === 'bn' ? 'bn-BD' : undefined, { weekday: 'short' })) + '</small><b>' + count + '</b></div>').join('') +
      '</div></section>';
  }

  window.aiitInsights = {
    renderHome, renderAiUsage,
    reset() {
      seq++;
      cache.clear();
      for (const id of ['device-health-banner', 'device-health-panel']) document.getElementById(id)?.replaceChildren();
    },
  };
})();
