/* Conversation state is scoped to the signed-in account and this browser tab. */
(() => {
  const byId = id => document.getElementById(id);
  const log = byId('assistant-messages');
  const input = byId('assistant-input');
  const summary = byId('assistant-context');
  const feedback = byId('assistant-feedback');
  const say = (en, bn) => L()?.lang === 'bn' ? bn : en;
  const fresh = () => ({ messages: [], draft: '', fields: {}, category: null, problem: null, id: null, stage: 0, submitting: false, clarifying: null, offer: null });
  let state = fresh();
  let owner, ticket, recoveryVerified = false, officeReview = false, busy = false, question;
  // thinking: an Ask AIIT reply is pending. askSeq invalidates replies from an earlier
  // conversation or account; shown counts messages already painted so only new ones animate.
  let thinking = false, askSeq = 0, shown = 0;
  const embedded = () => document.documentElement.dataset.embed === 'workstation';
  const staffView = () => ['IT_ADMIN', 'CTO'].includes(currentUser?.roleName);
  const route = id => '/api/tickets/' + encodeURIComponent(id);
  const support = 'cat-hardware-incident';
  const credential = /\b(?:password|otp|passcode)\s*(?:is\b|[=:])\s*\S|পাসওয়ার্ড\s*[:=]\s*\S/i;
  const failed = /still (?:fails?|failing|broken|not working|need help)|doesn['’]t work|does not work|(?:ask|contact) (?:a person|it support)|real person|do it for me|আইটি সাপোর্টের সাহায্য|কাজ করছে না/i;
  const confused = /understand|where.*click|how.*do (?:it|that)|বুঝতে পারছি না/i;

  function save() {
    if (!owner) return;
    try { sessionStorage.setItem('aiit-ask:' + owner, JSON.stringify(state)); } catch { /* Chat can continue in memory. */ }
  }

  function load() {
    if (owner === currentUser?.id) return;
    owner = currentUser?.id;
    state = fresh();
    shown = 0;
    ticket = null;
    recoveryVerified = false;
    officeReview = false;
    try {
      const saved = JSON.parse(sessionStorage.getItem('aiit-ask:' + owner));
      if (saved && Array.isArray(saved.messages)) state = { ...state, ...saved };
    } catch { /* Keep an empty conversation. */ }
    // A question that was still waiting when the page was reloaded has no answer coming: offer Retry instead of silence.
    for (const item of state.messages) if (item.pending) { delete item.pending; item.failed = { raw: '', status: 0, code: 'INTERRUPTED' }; }
    input.value = state.draft;
    feedback.textContent = '';
  }

  function add(text, user = false, ai = null) {
    state.messages.push(ai ? { text, user, ai } : { text, user });
    if (state.messages.length > 40) { state.messages.shift(); shown = Math.max(0, shown - 1); }
  }

  function message(text, user = false) {
    const el = document.createElement('div');
    el.className = user ? 'ask-message ask-user' : 'ask-message';
    el.textContent = text;
    log.append(el);
    return el;
  }

  function node(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  /** Live metric and culprit from the server's own device view, e.g. "CPU 84% · Google Chrome". */
  function metricLine(item, incident) {
    const scan = item.rootCause;
    if (!scan) return '';
    const memory = incident.signal === 'memory';
    const value = memory ? scan.memoryPercent : scan.cpuPercent;
    const top = (memory ? scan.details?.topMemoryProcesses : scan.details?.topCpuProcesses)?.[0]?.name || '';
    const label = memory ? say('Memory', 'মেমরি') : say('CPU', 'সিপিইউ');
    return [Number.isFinite(value) && ['cpu', 'memory'].includes(incident.signal) ? label + ' ' + Math.round(value) + '%' : '', top].filter(Boolean).join(' · ');
  }
  window.aiitMetricLine = metricLine;

  function versionLabel(version) {
    const value = String(version || '');
    const hash = /^sha256:([a-f0-9]{7})/i.exec(value);
    return hash ? 'v·' + hash[1] : value.length > 12 ? 'v·' + value.slice(0, 10) : 'v' + value;
  }

  // Only display fields are kept: they are saved for this tab and re-rendered as text.
  function aiView(reply) {
    const runtime = reply.aiRuntime || {};
    return {
      disposition: reply.disposition,
      escalate: Boolean(reply.escalate),
      target: reply.escalationTarget || null,
      abstained: Boolean(reply.abstained),
      followUp: reply.followUpQuestion || null,
      checks: (reply.recommendedChecks || []).slice(0, 4).map(check => String(check.instruction || '')).filter(Boolean),
      citations: (reply.citations || []).slice(0, 5).map(c => ({
        articleId: String(c.articleId || ''), version: String(c.version || ''),
        title: String(c.title || ''), excerpt: String(c.excerpt || '').slice(0, 600),
      })),
      fallback: Boolean(runtime.fallback),
      // Device answers (status intent or a proactive-alert guide) may show the owner's Permission Card.
      device: reply.intent === 'DEVICE_STATUS' || (reply.citations || []).some(c => /^kb-proactive-/.test(String(c.articleId || ''))),
      // Exact readings answered from the device's own signed telemetry, not from a model.
      telemetry: (reply.intent === 'DEVICE_STATUS' || runtime.provider === 'device-telemetry') && (reply.deviceStatus || []).some(item => !['OFFLINE', 'UNKNOWN'].includes(item?.status)),
      // No live reading behind it (computer not found, offline, or AIIT must be opened on it): say neither "live" nor "general guidance".
      noReading: ['DEVICE_STATUS', 'DEVICE_LAUNCH_NEEDED'].includes(reply.intent),
      provider: runtime.provider || null,
      model: runtime.model || null,
      modelVersion: runtime.modelVersion || null,
      latencyMs: Number.isFinite(runtime.latencyMs) ? runtime.latencyMs : null,
      deviceSnapshot: snapshotView(reply.deviceSnapshot),
      // Measured by a read-only Tier 1 probe (network, DNS, mail ports, printer, audio).
      diagnostic: reply.intent === 'TIER1_DIAGNOSTIC' || runtime.provider === 'tier1-diagnostics',
      diagnosticReport: reportView(reply.diagnosticReport),
      verifyCommand: verifyView(reply.verifyCommand),
      quickChoices: choicesView(reply.quickChoices),
    };
  }

  /** Choices the server offers with an answer: button text and the message each one sends. Plain text only, capped. */
  function choicesView(choices) {
    return (Array.isArray(choices) ? choices : []).slice(0, 8)
      .filter(item => item && typeof item.label === 'string' && item.label.trim() && typeof item.prompt === 'string' && item.prompt.trim())
      .map(item => ({ label: item.label.slice(0, 300), prompt: item.prompt.slice(0, 300) }));
  }

  /** A server-generated, read-only command the user can run to check the answer: plain text only, capped. */
  function verifyView(cmd) {
    if (!cmd || typeof cmd !== 'object' || typeof cmd.command !== 'string' || !cmd.command.trim()) return null;
    const platform = ['macos', 'linux', 'windows'].includes(cmd.platform) ? cmd.platform : 'macos';
    return { label: String(cmd.label || '').slice(0, 120), platform, command: cmd.command.slice(0, 400) };
  }

  function verifyDrawer(cmd) {
    const drawer = node('details', 'ask-source ask-verify-command');
    const summaryEl = node('summary');
    summaryEl.append(node('span', 'ask-source-title', say('Verify in Terminal', 'টার্মিনালে যাচাই করুন')));
    drawer.append(summaryEl);
    if (cmd.label) drawer.append(node('p', 'ask-note ask-verify-label', cmd.label + ' (' + ({ macos: 'macOS', linux: 'Linux', windows: 'Windows PowerShell' })[cmd.platform] + ')'));
    const pre = node('pre', 'ask-verify-code');
    pre.append(node('code', '', cmd.command));
    const copy = node('button', 'ask-verify-copy', say('Copy command', 'কমান্ড কপি করুন'));
    copy.type = 'button';
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(cmd.command);
        copy.textContent = say('Copied', 'কপি হয়েছে');
      } catch {
        copy.textContent = say('Copy failed — select the text', 'কপি হয়নি, লেখাটি বেছে নিন');
      }
      setTimeout(() => { copy.textContent = say('Copy command', 'কমান্ড কপি করুন'); }, 1500);
    };
    drawer.append(pre, copy);
    return drawer;
  }

  /** The Tier 1 measurements behind an answer: capped plain text, shown collapsed under the answer. */
  function reportView(report) {
    if (!report || typeof report !== 'object' || typeof report.text !== 'string' || !report.text.trim()) return null;
    const repair = report.suggestedRepair && typeof report.suggestedRepair.label === 'string' ? report.suggestedRepair.label.slice(0, 80) : null;
    return { title: String(report.title || '').slice(0, 120), text: report.text.slice(0, 1600), repair };
  }

  function reportDrawer(report) {
    const drawer = node('details', 'ask-source ask-device-snapshot ask-diagnostic-report');
    const summaryEl = node('summary');
    summaryEl.append(node('span', 'ask-source-title', report.title || say('Diagnostic details', 'ডায়াগনস্টিক বিবরণ')));
    drawer.append(summaryEl, node('p', 'ask-excerpt ask-snapshot-text', report.text));
    if (report.repair) drawer.append(node('p', 'ask-note', say('Safe fix available (runs only with your consent): ', 'নিরাপদ সমাধান আছে (শুধু আপনার সম্মতিতে চলে): ') + report.repair));
    return drawer;
  }

  /** The signed device sample behind a diagnosis: kept as capped plain text, shown collapsed under the answer. */
  function snapshotView(snapshot) {
    if (!snapshot || typeof snapshot !== 'object' || typeof snapshot.text !== 'string' || !snapshot.text.trim()) return null;
    const age = Number(snapshot.ageSeconds);
    return {
      sampledAt: String(snapshot.sampledAt || '').slice(0, 40),
      ageSeconds: Number.isFinite(age) && age >= 0 ? Math.floor(age) : 0,
      text: snapshot.text.slice(0, 1200),
    };
  }

  function snapshotDrawer(snapshot) {
    const drawer = node('details', 'ask-source ask-device-snapshot');
    const summaryEl = node('summary');
    summaryEl.append(node('span', 'ask-source-title', say('Live device snapshot (' + snapshot.ageSeconds + ' s ago)',
      'লাইভ ডিভাইস নমুনা (' + snapshot.ageSeconds + ' সেকেন্ড আগে)')));
    const body = node('p', 'ask-excerpt ask-snapshot-text', snapshot.text);
    if (snapshot.sampledAt) body.title = snapshot.sampledAt;
    drawer.append(summaryEl, body);
    return drawer;
  }

  function aiMessage(item, last) {
    const ai = item.ai;
    const el = message(item.text);
    el.classList.add('ask-ai');
    const choices = ai.quickChoices || [];
    // Only under the latest message: picking one, or typing instead, adds a message and takes the buttons away.
    if (last && choices.length) {
      const group = buttons(el, choices.map(({ label, prompt }) => [label, () => askAiit(prompt)]));
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', say('Choose an option', 'একটি বেছে নিন'));
    }
    if (ai.deviceSnapshot) el.append(snapshotDrawer(ai.deviceSnapshot));
    if (ai.diagnosticReport) el.append(reportDrawer(ai.diagnosticReport));
    if (ai.verifyCommand) el.append(verifyDrawer(ai.verifyCommand));
    if (ai.checks.length) {
      el.append(node('p', 'ask-label', say('Safe checks you can do', 'নিরাপদে যা দেখে নিতে পারেন')));
      const list = node('ul', 'ask-checks');
      for (const check of ai.checks) list.append(node('li', '', check));
      el.append(list);
    }
    if (last && ai.followUp && ai.followUp.trim() !== String(item.text).trim() && !question && !state.id) {
      el.append(node('p', 'ask-question', ai.followUp));
    }
    if (ai.citations.length) {
      const sources = node('div', 'ask-sources');
      sources.append(node('p', 'ask-label', say('From approved help guides', 'অনুমোদিত নির্দেশিকা থেকে')));
      for (const citation of ai.citations) {
        const source = node('details', 'ask-source');
        const summaryEl = node('summary');
        summaryEl.append(node('span', 'ask-source-title', citation.title || say('Help guide', 'নির্দেশিকা')));
        const badge = node('span', 'version-pill', versionLabel(citation.version));
        badge.title = say('Article version ', 'নির্দেশিকার সংস্করণ ') + citation.version;
        summaryEl.append(badge);
        source.append(summaryEl, node('p', 'ask-excerpt', citation.excerpt));
        sources.append(source);
      }
      el.append(sources);
    } else if (choices.length) {
      el.append(node('p', 'ask-note', say('Read from your device\'s Outlook settings. Nothing has been tested yet.',
        'আপনার ডিভাইসের Outlook সেটিংস থেকে নেওয়া। এখনও কিছু পরীক্ষা করা হয়নি।')));
    } else if (ai.diagnostic) {
      el.append(node('p', 'ask-note', say('Measured just now by AIIT\'s read-only diagnostics.',
        'AIIT-এর শুধু-পড়ার (read-only) ডায়াগনস্টিক দিয়ে এইমাত্র মাপা হয়েছে।')));
    } else if (ai.telemetry) {
      el.append(node('p', 'ask-note', say('Live reading from your device\'s signed telemetry.',
        'আপনার ডিভাইসের লাইভ স্বাক্ষরিত টেলিমেট্রি থেকে প্রাপ্ত তথ্য।')));
    } else if (ai.noReading) {
      // The answer itself already says what is missing.
    } else if (ai.abstained) {
      el.append(node('p', 'ask-note', say('No approved help guide matched this, so AIIT will not guess.',
        'কোনো অনুমোদিত নির্দেশিকা মেলেনি, তাই AIIT অনুমান করবে না।')));
    } else if (ai.disposition !== 'NEEDS_CLARIFICATION') {
      el.append(node('p', 'ask-note', say('This is general guidance, not taken from a specific approved guide.',
        'এটি সাধারণ পরামর্শ, নির্দিষ্ট কোনো অনুমোদিত নির্দেশিকা থেকে নয়।')));
    }
    if (ai.disposition !== 'NEEDS_CLARIFICATION') {
      el.append(node('p', 'ask-advice', ai.escalate
        ? ai.target === 'CTO'
          ? say('Advice only: nothing was changed on your device. Senior IT leadership will review this.', 'শুধু পরামর্শ: আপনার ডিভাইসে কিছু পরিবর্তন করা হয়নি। ঊর্ধ্বতন আইটি নেতৃত্ব এটি দেখবেন।')
          : say('Advice only: nothing was changed on your device. IT Support will review this.', 'শুধু পরামর্শ: আপনার ডিভাইসে কিছু পরিবর্তন করা হয়নি। আইটি সাপোর্ট এটি দেখবে।')
        : say('Advice only: nothing was changed on your device.', 'শুধু পরামর্শ: আপনার ডিভাইসে কিছু পরিবর্তন করা হয়নি।')));
    }
    if (ai.fallback) {
      el.append(node('p', 'ask-note', say('The AI service was busy, so AIIT used its built-in guidance.', 'AI সেবা ব্যস্ত ছিল, তাই AIIT নিজস্ব নির্দেশনা ব্যবহার করেছে।')));
    }
    if (last && ai.device && currentUser?.roleName === 'EMPLOYEE' && window.aiitSafeFix) {
      // The card is driven only by the server's device-health view, never by this AI answer.
      const host = node('div', 'ask-safe-fix');
      el.append(host);
      apiFetch('/api/device-health').then(data => {
        for (const item of data?.items || []) {
          if (data.activeDeviceId && item.deviceId !== data.activeDeviceId) continue;
          const incident = (item.proactiveIncidents || []).find(inc => inc.status === 'OPEN' && inc.safeFix && inc.safeFix.state !== 'IT_ONLY');
          if (incident) { window.aiitSafeFix.mount(host, incident, metricLine(item, incident)); return; }
        }
      }).catch(() => {});
    }
    if (staffView() && ai.provider) {
      const tech = node('details', 'ask-tech');
      tech.append(node('summary', '', say('Technical details', 'প্রযুক্তিগত তথ্য')),
        node('p', '', [ai.provider, ai.model, ai.modelVersion, ai.latencyMs !== null ? Math.round(ai.latencyMs) + ' ms' : null,
          ai.fallback ? say('fallback', 'বিকল্প') : null].filter(Boolean).join(' · ')));
      el.append(tech);
    }
    return el;
  }

  /** The question above has no answer: say why, and let the person send the same question again or go to IT Support. */
  function askErrorView(item) {
    const el = message('');
    el.classList.add('ask-error');
    el.setAttribute('role', 'alert');
    const { raw, status, code } = item.failed;
    el.append(node('p', 'ask-error-title', say('AIIT could not answer this question', 'AIIT এই প্রশ্নের উত্তর দিতে পারেনি')),
      node('p', 'ask-error-text', code === 'INTERRUPTED'
        ? say('The page was reloaded before the answer arrived.', 'উত্তর আসার আগেই পাতাটি আবার লোড হয়েছে।')
        : L().friendlyError(raw, status, code)));
    if (state.id) el.append(node('p', 'ask-note', say('Your request is still with IT Support.', 'আপনার অনুরোধ আইটি সাপোর্টের কাছেই আছে।')));
    const options = [[say('Retry', 'আবার চেষ্টা করুন'), () => askAiit(item.text, item)]];
    if (!state.id) options.push([say('Open an IT Support request', 'আইটি সাপোর্ট অনুরোধ খুলুন'), () => help(true)]);
    buttons(el, options).firstElementChild.classList.add('ask-retry');
  }

  function buttons(parent, options) {
    const group = document.createElement('div');
    group.className = 'ask-replies';
    for (const [label, action] of options) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn-secondary';
      button.textContent = label;
      button.disabled = busy;
      button.onclick = action;
      group.append(button);
    }
    parent.append(group);
    return group;
  }

  function nextField() {
    return catalogCategories.find(c => c.id === state.category)?.formSchema
      .find(field => field.required && state.fields[field.key] === undefined);
  }

  function fieldPrompt(field) {
    const prompts = {
      connectionType: say('Are you using Wi-Fi or an internet cable?', 'Wi-Fi ব্যবহার করছেন, নাকি ইন্টারনেটের তার?'),
      floorLocation: say('Where are you working? You can give a floor or room if you know it.', 'কোথায় কাজ করছেন? জানা থাকলে তলা বা কক্ষের নাম বলুন।'),
      osPlatform: say('What kind of device are you using?', 'কোন ধরনের ডিভাইস ব্যবহার করছেন?'),
      impactedSystems: say('Which device, app, or piece of equipment needs help?', 'কোন ডিভাইস, অ্যাপ বা সরঞ্জামে সাহায্য দরকার?'),
      sbuWideImpact: say('Do you know if this is affecting your whole department?', 'পুরো বিভাগে এই সমস্যা হচ্ছে কি না জানেন?'),
      handoverType: say('Do you need new equipment, a replacement, or to return something?', 'নতুন সরঞ্জাম চান, বদলাতে চান, নাকি ফেরত দিতে চান?'),
      equipmentType: say('Which equipment do you need help with?', 'কোন সরঞ্জামের জন্য সাহায্য দরকার?'),
      targetAdGroup: say('Which account or shared folder do you need help accessing?', 'কোন অ্যাকাউন্ট বা শেয়ার করা ফোল্ডারে ঢুকতে সমস্যা হচ্ছে?'),
      businessJustification: say('What do you need this access for?', 'কী কাজের জন্য এই অ্যাক্সেস দরকার?'),
    };
    const labels = {
      'Corporate Wi-Fi': say('Wi-Fi', 'Wi-Fi'),
      'Wired Ethernet': say('Internet cable', 'ইন্টারনেটের তার'),
      'Remote VPN': say('Office VPN', 'অফিসের VPN'),
      'Windows 11': 'Windows 11', macOS: 'Mac', 'iOS/Android': say('Phone or tablet', 'ফোন বা ট্যাবলেট'),
      'New Handover': say('New equipment', 'নতুন সরঞ্জাম'),
      'Equipment Return / Takeover': say('Return equipment', 'সরঞ্জাম ফেরত'),
      Replacement: say('Replace equipment', 'সরঞ্জাম বদল'),
      Laptop: say('Laptop', 'ল্যাপটপ'), Monitor: say('Monitor', 'মনিটর'),
      'Docking Station': say('Dock', 'ডক'), 'Security Key': say('Security key', 'নিরাপত্তা চাবি'),
    };
    const options = field.type === 'boolean'
      ? [[say('Yes, the whole department', 'হ্যাঁ, পুরো বিভাগ'), true], [say('No or I’m not sure', 'না বা আমি নিশ্চিত নই'), false]]
      : (field.options || []).map(value => [labels[value] || value, value]);
    if (field.key === 'floorLocation') options.push(
      [say('At the office', 'অফিসে'), 'Office (floor not provided)'],
      [say('From home', 'বাসায়'), 'Working from home'],
      [say('Somewhere else', 'অন্য কোথাও'), 'Other location (not specified)'],
    );
    if (field.type === 'select' || field.key === 'floorLocation') options.push([say('I’m not sure', 'আমি নিশ্চিত নই'), null]);
    return { prompt: prompts[field.key] || say('Please add a little more detail.', 'আরও একটু বিস্তারিত বলুন।'), options };
  }

  function render() {
    load();
    byId('assistant-heading').textContent = 'Ask AIIT';
    byId('assistant-subtitle').textContent = say('Your personal IT assistant', 'আপনার আইটি সহকারী');
    byId('assistant-new').textContent = say('New conversation', 'নতুন কথোপকথন');
    byId('assistant-requests').textContent = say('My requests', 'আমার অনুরোধ');
    byId('assistant-contact').textContent = say('Contact IT Support', 'আইটি সাপোর্টের সাহায্য চাই');
    byId('assistant-privacy').textContent = say('Keep passwords and one-time codes private.', 'পাসওয়ার্ড বা একবার ব্যবহার করার কোড লিখবেন না।');
    byId('assistant-input-label').textContent = say('Your message', 'আপনার বার্তা');
    input.placeholder = say("Tell me what's wrong...", 'আপনার সমস্যাটি লিখুন...');
    byId('assistant-submit-btn').textContent = say('Send', 'পাঠান');
    byId('assistant-submit-btn').disabled = busy || state.submitting;
    byId('assistant-contact').disabled = busy || state.submitting;
    byId('assistant-new').disabled = busy;
    input.disabled = busy || state.submitting;
    byId('tab-assistant').classList.toggle('assistant-is-thinking', thinking);
    log.replaceChildren();
    const previousDisclosure = summary.querySelector('details');
    summary.replaceChildren();
    summary.hidden = !state.id;
    if (state.id) {
      const title = document.createElement('strong');
      title.textContent = state.problem || say('Support request', 'সহায়তার অনুরোধ');
      const status = document.createElement('span');
      status.textContent = ticket ? L().statusInfo(ticket.status).label : say('Loading current status…', 'বর্তমান অবস্থা দেখা হচ্ছে…');
      summary.append(title, status);
      const disclosure = document.createElement('details');
      const toggle = document.createElement('summary');
      toggle.textContent = say('Request options', 'অনুরোধের বিকল্প');
      const mobile = matchMedia('(max-width:600px)').matches;
      disclosure.open = previousDisclosure?.dataset.mobile === String(mobile) ? previousDisclosure.open : !mobile;
      disclosure.dataset.mobile = String(mobile);
      disclosure.append(toggle);
      summary.append(disclosure);
      buttons(disclosure, [[say('View request', 'অনুরোধটি দেখুন'), viewRequest]]);
      disclosure.querySelector('button').id = 'assistant-view-ticket';
      if (ticket?.requesterId === owner && ticket.status !== 'CLOSED') {
        const picker = document.createElement('input');
        picker.type = 'file';
        picker.id = 'assistant-file';
        picker.hidden = true;
        picker.accept = '.txt,.pdf,.png,.jpg,.jpeg,.csv';
        picker.onchange = () => {
          const file = picker.files?.[0];
          if (file) work(say('Attaching your file…', 'ফাইল যুক্ত হচ্ছে…'), async () => {
            await sendRequestAttachment(state.id, file);
            add(say('File attached to this request.', 'অনুরোধে ফাইলটি যুক্ত হয়েছে।'));
          });
        };
        buttons(disclosure, [[say('Attach file', 'ফাইল যুক্ত করুন'), () => picker.click()]]);
        disclosure.append(picker);
      }
    }
    if (!state.messages.length) {
      const greeting = message(say('Hi! How can I help you today?', 'হ্যালো! আজ আপনাকে কীভাবে সাহায্য করতে পারি?'));
      if (!state.id && !state.problem) {
        const shortcuts = [
          ['Internet problem', 'ইন্টারনেটের সমস্যা'], ['Email problem', 'ইমেইলের সমস্যা'],
          ['Computer problem', 'কম্পিউটারে সমস্যা'], ['Printer problem', 'প্রিন্টারে সমস্যা'],
          ['Password problem', 'পাসওয়ার্ডে সমস্যা'],
        ];
        if (currentUser?.roleName === 'EMPLOYEE') shortcuts.push(['Request equipment', 'নতুন সরঞ্জাম চাই']);
        buttons(greeting, shortcuts.map(([en, bn]) => [say(en, bn), () => {
          if (en === 'Request equipment') {
            begin(say(en, bn), { categoryId: 'cat-equipment-handover', fields: { handoverType: 'New Handover' } });
          } else {
            input.value = say(en, bn);
            state.draft = input.value;
            save();
            input.focus();
          }
        }]));
      }
    }
    question = !state.id && state.problem && nextField();
    state.messages.forEach((item, index) => {
      const el = item.ai ? aiMessage(item, index === state.messages.length - 1) : message(item.text, item.user);
      if (index >= shown) el.classList.add('is-new');
      if (item.failed) el.classList.add('is-unanswered');
    });
    const unanswered = !busy && !question && state.messages.at(-1)?.failed ? state.messages.at(-1) : null;
    shown = state.messages.length;
    if (thinking) {
      const dots = node('div', 'ask-message ask-thinking');
      dots.setAttribute('role', 'status');
      dots.setAttribute('aria-label', say('AIIT is thinking', 'AIIT ভাবছে'));
      for (let i = 0; i < 3; i++) dots.append(node('span', 'dot'));
      log.append(dots);
    }
    if (state.submitting && !busy) {
      message(say('We could not confirm whether the request was sent. Check My requests before sending again.', 'অনুরোধটি পাঠানো হয়েছে কি না নিশ্চিত হওয়া যায়নি। আবার পাঠানোর আগে আমার অনুরোধ দেখুন।'));
    } else if (unanswered) {
      askErrorView(unanswered);
    } else if (state.offer && !state.id && !state.problem && !busy) {
      const offer = state.offer;
      const choices = buttons(message(say('What would you like to do next?', 'এরপর কী করতে চান?')), [
        [say('Open an IT Support request', 'আইটি সাপোর্ট অনুরোধ খুলুন'), () => { state.offer = null; begin(offer, undefined, true); }],
        [say('Check my device status', 'আমার ডিভাইসের অবস্থা দেখুন'), () => { state.offer = null; askAiit(say('Please check my device status', 'আমার ডিভাইসের অবস্থা দেখুন')); }],
        [say('Ask another question', 'আরেকটি প্রশ্ন করুন'), () => { state.offer = null; save(); render(); input.focus(); }],
      ]);
      choices?.classList?.add('ask-quick-replies');
    } else if (question && !busy) {
      const { prompt, options } = fieldPrompt(question);
      buttons(message(prompt), options.map(([label, value]) => [label, () => acceptField(value, label)]));
    } else if (ticket && !busy) renderStatus();
    log.scrollTop = log.scrollHeight;
  }

  function renderStatus() {
    if (ticket.status === 'RESOLVED_PENDING_CONFIRMATION') {
      if (state.stage === 2) {
        buttons(message(say('Would you like someone from IT Support to help?', 'আইটি সাপোর্টের একজনের সাহায্য চান?')), [
          [say('Ask for a person', 'একজনের সাহায্য চাই'), () => transition('REOPENED')],
          [say('Show the step again', 'ধাপটি আবার দেখান'), () => { state.stage = 0; save(); render(); input.focus(); }],
        ]);
        return;
      }

      const verified = recoveryVerified;
      const singleStep = ticket.aiSuggestedFix?.split('\n')
        .find(line => /^[1১][.)]\s/.test(line))?.replace(/^[1১][.)]\s*/, '');
      const prompt = state.stage
        ? say('Is it working now?', 'এখন কি কাজ করছে?')
        : verified
          ? say('A fix is ready for you to check. Does it work now?', 'সমাধানটি প্রস্তুত। এখন কি কাজ করছে?')
          : singleStep || (state.category === 'cat-internet-conn'
            ? say('Try opening a website you normally use.', 'পরিচিত একটি ওয়েবসাইট খুলে দেখুন।')
            : say('Try the suggested step in your request, then tell me how it went.', 'অনুরোধে দেওয়া ধাপটি চেষ্টা করে কী হলো জানান।'));
      const replies = state.stage || verified
        ? [[say('Yes, it works now', 'হ্যাঁ, এখন কাজ করছে'), () => transition('CLOSED')],
           [say('No, I still need help', 'না, এখনও সমস্যা হচ্ছে'), () => transition('REOPENED')]]
        : [[say('Done', 'চেষ্টা করেছি'), () => { state.stage = 1; save(); render(); input.focus(); }]];
      replies.push([say('I don’t understand', 'আমি বুঝতে পারছি না'), () => help(false)]);
      if (!singleStep && !verified && !state.stage && state.category !== 'cat-internet-conn') {
        replies.unshift([say('Read the steps', 'ধাপগুলো পড়ুন'), viewRequest]);
      }
      buttons(message(prompt), replies);
    } else if (ticket.status === 'AI_HANDLING') {
      const connection = ticket.serviceCategoryId === 'cat-internet-conn';
      const enterprise = ticket.serviceCategoryId?.startsWith('cat-socc-');
      buttons(message(connection
        ? say('We are checking your connection.', 'আমরা আপনার সংযোগ পরীক্ষা করছি।')
         : enterprise ? say('We are checking the service. IT Support will review any repair.', 'আমরা সেবা পরীক্ষা করছি। আইটি সাপোর্ট সমাধান পর্যালোচনা করবে।')
        : say('AIIT is checking your request. You do not need to do anything yet.', 'AIIT অনুরোধটি দেখছে। এখন আপনার কিছু করার দরকার নেই।')),
        [[say('Check for an update', 'নতুন খবর দেখুন'), open]]);
    } else if (!state.messages.at(-1)?.ai) {
      // After an AIIT answer the banner above (#assistant-context) already shows the request; do not repeat it.
      message(officeReview && ticket.status === 'ASSIGNED_TO_IT' && ticket.aiSuggestedFix
        ? ticket.aiSuggestedFix : L().statusInfo(ticket.status).happening);
    }
  }

  async function work(label, action) {
    if (busy || !owner) return;
    const account = owner;
    busy = true;
    feedback.textContent = label;
    render();
    try {
      await action();
      if (owner === account) feedback.textContent = '';
    } catch (error) {
      if (owner === account) feedback.textContent = error.message;
    } finally {
      if (owner === account) { busy = false; save(); render(); if (!input.disabled) input.focus(); }
    }
  }

  async function refreshTicket() {
    if (!state.id) return;
    const detail = await apiFetch(route(state.id));
    if (detail.ticket.id === state.id && detail.ticket.requesterId === owner) {
      ticket = detail.ticket;
      officeReview = detail.events?.some(event => ['SOCC_OFFICE_DIAGNOSTICS','SOCC_OFFICE_DIAGNOSTIC_JOB'].includes(event.eventType)) ?? false;
      const latestTransition = detail.events?.findLast(event => event.fromStatus !== event.toStatus);
      recoveryVerified = latestTransition?.toStatus === 'RESOLVED_PENDING_CONFIRMATION' &&
        (['SOCC_DNS_RECONCILED', 'SOCC_LATENCY_RECONCILED', 'SOCC_LIVE_DNS_RECONCILED', 'SOCC_LIVE_HTTP_RECONCILED', 'SOCC_LIVE_PACKET_RECONCILED', 'SOCC_LIVE_LINK_RECONCILED', 'SOCC_LIVE_ACCOUNT_RECONCILED', 'SOCC_LIVE_SHARE_RECONCILED', 'SOCC_LIVE_SMTP_RECONCILED', 'SOCC_LIVE_IMAP_RECONCILED', 'SOCC_LIVE_EMP_SMTP_RECONCILED', 'SOCC_LIVE_EMP_IMAP_RECONCILED', 'SOCC_LIFECYCLE_FINISHED'].includes(latestTransition.eventType) ||
          latestTransition.eventType === 'AUTOMATION_COMPLETED' &&
            ['RECOVERED', 'PRINTER_RECOVERED'].includes(detail.automationRun?.outcome));
    }
  }

  function open() {
    load();
    render();
    if (state.id) return work(say('Checking your request…', 'অনুরোধের অবস্থা দেখা হচ্ছে…'), refreshTicket);
  }

  function viewRequest() {
    if (!state.id) return;
    switchTab('tickets');
    inspectTicket(state.id).catch(error => showFeedback(error.message, 'error'));
  }

  function transition(status, note) {
    return work(say('Updating your request…', 'অনুরোধটি আপডেট হচ্ছে…'), async () => {
      if (ticket?.status !== 'RESOLVED_PENDING_CONFIRMATION') return;
      try {
        const result = await apiFetch(route(state.id) + '/transition', { method: 'POST', body: JSON.stringify({
          status, expectedStatus: ticket.status, expectedUpdatedAt: ticket.updatedAt,
          notes: note || (status === 'CLOSED' ? 'Requester confirmed the result in Ask AIIT.' : 'Requester still needs help after checking the result.'),
        }) });
        ticket = result.ticket;
        if (status === 'CLOSED') {
          showFeedback(say('Glad it’s working! Your request is complete.', 'এখন কাজ করছে! আপনার অনুরোধ সম্পন্ন হয়েছে।'));
        }
      } catch (error) {
        if (error.status === 409) await refreshTicket();
        throw error;
      }
    });
  }

  function help(routeToIt, note) {
    if (state.id && routeToIt && ticket?.status === 'RESOLVED_PENDING_CONFIRMATION') return transition('REOPENED', note);
    if (state.id && (routeToIt || note) && ticket && ticket.status !== 'CLOSED') {
      return work(say('Adding your message…', 'বার্তাটি যুক্ত হচ্ছে…'), async () => {
        await apiFetch(route(state.id) + '/comments', { method: 'POST', body: JSON.stringify({
          body: note || say('I would like help from IT Support.', 'আইটি সাপোর্টের সাহায্য চাই।'),
          isInternal: false,
        }) });
        add(say('Your message was added to this request. Check its status above.', 'বার্তাটি এই অনুরোধে যুক্ত হয়েছে। ওপরে অনুরোধের অবস্থা দেখুন।'));
      });
    }
    if (state.id) {
      if (ticket?.status === 'RESOLVED_PENDING_CONFIRMATION' && !routeToIt) state.stage = 2;
      add(say('Open this request to read the details or send a message to IT Support.', 'বিস্তারিত দেখতে বা আইটি সাপোর্টকে বার্তা পাঠাতে অনুরোধটি খুলুন।'));
    } else if (routeToIt && !state.problem && state.offer) {
      const offer = state.offer;
      state.offer = null;
      return begin(offer, { categoryId: support }, true);
    } else if (routeToIt && !state.problem && state.clarifying) {
      return begin(state.clarifying, { categoryId: support }, true);
    } else if (routeToIt && state.problem) {
      state.category = support;
      state.fields = {};
      add(say('I’ll ask for the details IT Support needs.', 'আইটি সাপোর্টের জন্য দরকারি তথ্য জিজ্ঞেস করব।'));
    } else {
      add(say('Tell me what is not working. If you already sent a request, open it under My requests.', 'কী কাজ করছে না বলুন। আগেই জানিয়ে থাকলে আমার অনুরোধ থেকে সেটি খুলুন।'));
    }
    save();
    render();
    input.focus();
  }

  async function submitRequest() {
    if (nextField() || state.id || state.submitting) return;
    return work(say('Sending your request…', 'অনুরোধ পাঠানো হচ্ছে…'), async () => {
      state.submitting = true;
      save();
      try {
        const result = await apiFetch('/api/tickets', { method: 'POST', body: JSON.stringify({
          serviceCategoryId: state.category, title: state.problem.slice(0, 100),
          description: state.problem, severity: 'LOW', customFormPayload: state.fields,
        }) });
        state.id = result.ticket.id;
        ticket = result.ticket;
        officeReview = result.diagnosticMode === 'office-diagnostics';
        state.submitting = false;
      } catch (error) {
        if ([400, 403, 404, 422, 429].includes(error.status)) state.submitting = false;
        throw error;
      }
    });
  }

  function acceptField(value, label) {
    if (busy || !question || state.submitting) return;
    if (value === null && question.key !== 'floorLocation') {
      state.category = support;
      state.fields = {};
      add(label, true);
      add(say('Let’s give IT Support what you know.', 'যা জানেন, তা আইটি সাপোর্টকে জানাই।'));
    } else {
      state.fields[question.key] = value ?? 'Location not provided';
      add(label, true);
    }
    save();
    if (!nextField()) submitRequest();
    else { render(); input.focus(); }
  }

  function begin(text, shortcut, alreadyShown = false) {
    delete state.messages.at(-1)?.failed; // the question continues as a request
    if (text.length < 10) {
      feedback.textContent = say('Tell me a little more about what is not working.', 'কী কাজ করছে না, আরেকটু বিস্তারিত বলুন।');
      if (alreadyShown) { state.clarifying = text; save(); render(); }
      return;
    }
    state.clarifying = null;
    state.problem = text;
    const preset = shortcut || L().inferCategoryFromFreeText(text, catalogCategories);
    state.category = preset.categoryId;
    if(currentUser.roleName==='CUSTOMER'&&(['cat-equipment-handover','cat-socc-windows-support',
        'cat-socc-printer-peripheral','cat-socc-remote-access','cat-socc-software-request',
        'cat-socc-security-report','cat-socc-endpoint-health'].includes(state.category))) state.category=support;
    for (const key of ['connectionType', 'handoverType', 'equipmentType', 'lifecycleAction']) {
      if (preset.fields?.[key] !== undefined && state.category === preset.categoryId) state.fields[key] = preset.fields[key];
    }
    if (!alreadyShown) add(text, true);
    if(state.category==='cat-socc-windows-support'){
      add(say('Note your Windows or Outlook version and the exact error. Leave out passwords and codes.',
        'Windows বা Outlook-এর সংস্করণ ও ত্রুটির বার্তা লিখুন। পাসওয়ার্ড বা কোড দেবেন না।'));
    }else if(state.category==='cat-socc-printer-peripheral'){
      add(say('Check power and cables if safe. Include the asset tag and error without opening the device.',
        'নিরাপদ হলে বিদ্যুৎ ও কেবল পরীক্ষা করুন। যন্ত্র না খুলে অ্যাসেট ট্যাগ ও ত্রুটি লিখুন।'));
    }
    save();
    if (!nextField()) submitRequest();
    else render();
  }

  // Ask AIIT first (advice, citations, one clarifying question), then the existing request flow.
  // The API call never holds the conversation: a newer conversation or account discards it.
  // `again` is the unanswered question being retried: it keeps its bubble instead of adding a second one.
  async function askAiit(text, again = null) {
    if (busy || !owner || state.submitting) return;
    state.offer = null;
    const combined = state.clarifying ? state.clarifying + '\n' + text : text;
    // An AIIT turn carries the Tier 1 drawer it showed, so a follow-up is answered consistently with that measurement.
    const history = state.messages.filter(item => item !== again && !item.failed).slice(-12).map(item => {
      const turn = { role: item.user ? 'user' : 'assistant', text: String(item.text).slice(0, 2000) };
      const report = !item.user && item.ai && item.ai.diagnosticReport;
      if (report && typeof report.text === 'string' && report.text.trim()) {
        turn.report = { title: String(report.title || '').slice(0, 160), text: report.text.slice(0, 1600) };
      }
      return turn;
    }).filter(turn => turn.text.trim());
    // "2" is a full answer to a numbered list; any other single character is not a question.
    const choosing = Boolean(state.messages.at(-1)?.ai?.quickChoices?.length) && /^[1-9১-৯]$/.test(text);
    const tooShort = text.length < 2 && !choosing;
    if (!again) add(text, true);
    const asked = again || state.messages.at(-1);
    delete asked.failed;
    save();
    // Inside an open request the conversation continues with AIIT; it never starts a second request.
    const inRequest = Boolean(state.id);
    if (inRequest && (embedded() || tooShort)) { render(); input.focus(); return; }
    if (embedded() || tooShort) return begin(combined, undefined, true);
    const seq = ++askSeq;
    const account = owner;
    busy = thinking = asked.pending = true;
    feedback.textContent = '';
    save();
    render();
    let reply = null, failure = null;
    try {
      reply = await apiFetch('/api/ai/ask', { method: 'POST',
        body: JSON.stringify({ message: text.slice(0, 2000), history, uiLanguage: L()?.lang === 'bn' ? 'bn' : 'en' }) });
      if (typeof reply?.answer !== 'string') failure = { status: 0, code: 'NETWORK', raw: 'API unavailable or invalid response.' };
    } catch (error) {
      failure = { status: error.status || 0, code: error.code || null, raw: String(error.raw || error.message || '').slice(0, 300) };
      // Signed out: the page has already gone back to sign-in. The question waits as this same account's draft.
      if (error.status === 401 && !owner) {
        try { sessionStorage.setItem('aiit-ask:' + account, JSON.stringify({ ...fresh(), draft: text })); } catch { /* Storage may be disabled. */ }
      }
    }
    if (seq !== askSeq || account !== owner) return;
    busy = thinking = false;
    delete asked.pending;
    if (!failure) {
      add(reply.answer, false, aiView(reply));
      if (reply.disposition === 'NEEDS_CLARIFICATION' && !state.clarifying) {
        state.clarifying = combined;
        save(); render(); input.focus();
        return;
      }
      // An answer is never a request: even when AIIT recommends IT (escalate or abstain), offer next steps.
      // The ticket questions start only from "Open an IT Support request" or "Contact IT Support".
      state.clarifying = null;
      // While AIIT waits for a choice, the choice buttons are the next step.
      state.offer = inRequest || choicesView(reply.quickChoices).length ? null : combined.slice(0, 2000);
      save(); render(); input.focus();
      return;
    }
    // Never turned into a ticket by itself: the person chooses between Retry and IT Support.
    asked.failed = failure;
    state.offer = inRequest ? null : combined.slice(0, 2000);
    save(); render(); input.focus();
  }

  byId('assistant-form').onsubmit = event => {
    event.preventDefault();
    if (busy || state.submitting) return;
    const text = input.value.trim();
    if (!text) return;
    if (credential.test(text)) {
      feedback.textContent = say('Please remove passwords and one-time codes before sending.', 'পাঠানোর আগে পাসওয়ার্ড ও একবার ব্যবহার করার কোড মুছে ফেলুন।');
      return;
    }
    input.value = state.draft = '';
    save();
    // Only the resolution check ("is it working now?") turns a reply into a ticket comment or a reopen.
    // Otherwise, with a request open (assigned, in progress, escalated or closed), keep chatting with AIIT;
    // comments to IT stay available through "View request" in Request options.
    if (state.id && ticket?.status === 'RESOLVED_PENDING_CONFIRMATION') {
      add(text, true);
      if (confused.test(text)) return help(false);
      return help(failed.test(text), text);
    }
    if (state.id) return askAiit(text);
    if (question) {
      const { options } = fieldPrompt(question);
      const match = options.find(([label, value]) =>
        label.toLowerCase() === text.toLowerCase() || String(value).toLowerCase() === text.toLowerCase());
      if (match) return acceptField(match[1], text);
      if (!options.length || question.key === 'floorLocation') return acceptField(text, text);
      input.value = state.draft = text;
      feedback.textContent = say('Choose one of the replies above, or ask IT Support for help.', 'ওপরের উত্তরগুলোর একটি বেছে নিন বা আইটি সাপোর্টের সাহায্য চান।');
      return save();
    }
    askAiit(text);
  };

  input.oninput = () => { state.draft = credential.test(input.value) ? '' : input.value; save(); };
  input.onkeydown = event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      byId('assistant-form').requestSubmit();
    }
  };
  byId('assistant-new').onclick = () => {
    if ((state.submitting || state.draft || state.problem && !state.id) && !confirm(say(
      'Start a new conversation and leave this draft? Check My requests if you already tried sending it.',
      'এই খসড়া ছেড়ে নতুন কথোপকথন শুরু করবেন? পাঠানোর চেষ্টা করে থাকলে আগে আমার অনুরোধ দেখুন।'))) return;
    askSeq++;
    state = fresh();
    shown = 0;
    ticket = null;
    recoveryVerified = false;
    officeReview = false;
    input.value = feedback.textContent = '';
    save(); render(); input.focus();
  };
  byId('assistant-contact').onclick = () => help(true);
  byId('assistant-requests').onclick = () => switchTab('tickets');

  matchMedia('(max-width:600px)').addEventListener('change', render);

  function startFresh() {
    if (state.submitting || busy) return false;
    if (state.id || state.problem || state.clarifying || state.messages.length) {
      askSeq++;
      state = fresh();
      shown = 0;
      ticket = null;
      recoveryVerified = false;
      officeReview = false;
    }
    input.value = '';
    save();
    return true;
  }

  window.aiitAssistant = {
    render, open,
    /** Start a new Ask AIIT conversation with this text (home composer, device health). */
    ask(text) {
      load();
      if (busy || !owner || owner !== currentUser?.id) return false;
      const value = String(text || '').trim();
      if (!value) return false;
      if (credential.test(value)) {
        showFeedback(say('Please remove passwords and one-time codes before sending.', 'পাঠানোর আগে পাসওয়ার্ড ও একবার ব্যবহার করার কোড মুছে ফেলুন।'), 'error');
        return false;
      }
      if (!startFresh()) { switchTab('assistant'); return false; }
      switchTab('assistant');
      askAiit(value.slice(0, 2000));
      return true;
    },
    /** Ask IT Support directly: collect the required details, then send a request. */
    requestIt(text) {
      load();
      if (busy || !owner || owner !== currentUser?.id || !startFresh()) return false;
      switchTab('assistant');
      begin(String(text).slice(0, 500), { categoryId: support });
      input.focus();
      return true;
    },
    draftStorageHelp(requestIt = false) {
      load();
      if (busy || owner !== currentUser?.id) return;
      switchTab('assistant');
      if (!state.id && !input.value.trim()) {
        input.value = requestIt
          ? say('I would like IT help with the low-storage notice on my device.', 'ডিভাইসের স্টোরেজ কম থাকার জন্য আইটি সহায়তা চাই।')
          : say('AIIT detected low storage on my device. What can I safely do?', 'AIIT আমার ডিভাইসে কম স্টোরেজ শনাক্ত করেছে। আমি কী করতে পারি?');
        state.draft = input.value;
        save();
      }
      input.focus();
    },

    adopt(actual) {
      load();
      if (busy || actual.requesterId !== owner) return;
      if (state.id !== actual.id) {
        state = { ...fresh(), id: actual.id, problem: actual.title.replace(/^\[SOCC:[a-f0-9-]+\]\s*/, ''), category: actual.serviceCategoryId };
        input.value = '';
      }
      ticket = actual;
      recoveryVerified = false;
      officeReview = false;
      save();
      switchTab('assistant');
    },
    reset() {
      if (owner) {
        try { sessionStorage.removeItem('aiit-ask:' + owner); } catch { /* Storage may be disabled. */ }
      }
      owner = ticket = null;
      recoveryVerified = false;
      officeReview = false;
      busy = thinking = false;
      askSeq++;
      shown = 0;
      state = fresh();
      input.value = feedback.textContent = '';
      log.replaceChildren();
      summary.replaceChildren();
      summary.hidden = true;
    },
  };
})();
