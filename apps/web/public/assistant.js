/* Conversation state is scoped to the signed-in account and this browser tab. */
(() => {
  const byId = id => document.getElementById(id);
  const log = byId('assistant-messages');
  const input = byId('assistant-input');
  const summary = byId('assistant-context');
  const feedback = byId('assistant-feedback');
  const say = (en, bn) => L()?.lang === 'bn' ? bn : en;
  const fresh = () => ({ messages: [], draft: '', fields: {}, category: null, problem: null, id: null, stage: 0, submitting: false });
  let state = fresh();
  let owner, ticket, recoveryVerified = false, officeReview = false, busy = false, question;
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
    ticket = null;
    recoveryVerified = false;
    officeReview = false;
    try {
      const saved = JSON.parse(sessionStorage.getItem('aiit-ask:' + owner));
      if (saved && Array.isArray(saved.messages)) state = { ...state, ...saved };
    } catch { /* Keep an empty conversation. */ }
    input.value = state.draft;
    feedback.textContent = '';
  }

  function add(text, user = false) {
    state.messages.push({ text, user });
    if (state.messages.length > 40) state.messages.shift();
  }

  function message(text, user = false) {
    const el = document.createElement('div');
    el.className = user ? 'ask-message ask-user' : 'ask-message';
    el.textContent = text;
    log.append(el);
    return el;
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
      buttons(disclosure, [[say('Review device findings', 'ডিভাইসের ফলাফল দেখুন'), () =>
        work(say('Reviewing device findings…', 'ডিভাইসের ফলাফল দেখা হচ্ছে…'), async () => {
          const result = await apiFetch(route(state.id) + '/evidence-advisory', {method:'POST',body:'{}'});
          add((result.advisory.mode === 'GEMINI_VALIDATED' ? 'Gemini advisory: ' : '') + result.advisory.explanation);
        })]]);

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
    for (const item of state.messages) message(item.text, item.user);
    question = !state.id && state.problem && nextField();
    if (state.submitting && !busy) {
      message(say('We could not confirm whether the request was sent. Check My requests before sending again.', 'অনুরোধটি পাঠানো হয়েছে কি না নিশ্চিত হওয়া যায়নি। আবার পাঠানোর আগে আমার অনুরোধ দেখুন।'));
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
    } else {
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
    const conversation = state;
    const detail = await apiFetch(route(conversation.id));
    if (state !== conversation) return;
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
      const conversation = state;
      try {
        const result = await apiFetch(route(state.id) + '/transition', { method: 'POST', body: JSON.stringify({
          status, expectedStatus: ticket.status, expectedUpdatedAt: ticket.updatedAt,
          notes: note || (status === 'CLOSED' ? 'Requester confirmed the result in Ask AIIT.' : 'Requester still needs help after checking the result.'),
        }) });
        if (state === conversation) ticket = result.ticket;
      } catch (error) {
        if (state === conversation && error.status === 409) await refreshTicket();
        throw error;
      }
    });
  }

  function help(routeToIt, note) {
    if (state.id && routeToIt && ticket?.status === 'RESOLVED_PENDING_CONFIRMATION') return transition('REOPENED', note);
    if (state.id && (routeToIt || note) && ticket && ticket.status !== 'CLOSED') {
      return work(say('Adding your message…', 'বার্তাটি যুক্ত হচ্ছে…'), async () => {
        const conversation = state;
        await apiFetch(route(state.id) + '/comments', { method: 'POST', body: JSON.stringify({
          body: note || say('I would like help from IT Support.', 'আইটি সাপোর্টের সাহায্য চাই।'),
          isInternal: false,
        }) });
        if (state !== conversation) return;
        add(say('Your message was added to this request. Check its status above.', 'বার্তাটি এই অনুরোধে যুক্ত হয়েছে। ওপরে অনুরোধের অবস্থা দেখুন।'));
      });
    }
    if (state.id) {
      if (ticket?.status === 'RESOLVED_PENDING_CONFIRMATION' && !routeToIt) state.stage = 2;
      add(say('Open this request to read the details or send a message to IT Support.', 'বিস্তারিত দেখতে বা আইটি সাপোর্টকে বার্তা পাঠাতে অনুরোধটি খুলুন।'));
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
      const conversation = state;
      state.submitting = true;
      save();
      try {
        const result = await apiFetch('/api/tickets', { method: 'POST', body: JSON.stringify({
          serviceCategoryId: state.category, title: state.problem.slice(0, 100),
          description: state.problem, severity: 'LOW', customFormPayload: state.fields,
        }) });
        if (state !== conversation) return;
        state.id = result.ticket.id;
        ticket = result.ticket;
        officeReview = result.diagnosticMode === 'office-diagnostics';
        state.submitting = false;
      } catch (error) {
        if (state === conversation && [400, 403, 404, 422, 429].includes(error.status)) state.submitting = false;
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

  function begin(text, shortcut) {
    if (text.length < 10) {
      feedback.textContent = say('Tell me a little more about what is not working.', 'কী কাজ করছে না, আরেকটু বিস্তারিত বলুন।');
      return;
    }
    state.problem = text;
    const preset = shortcut || L().inferCategoryFromFreeText(text, catalogCategories);
    state.category = preset.categoryId;
    if(currentUser.roleName==='CUSTOMER'&&(['cat-equipment-handover','cat-socc-windows-support',
        'cat-socc-printer-peripheral','cat-socc-remote-access','cat-socc-software-request',
        'cat-socc-security-report','cat-socc-endpoint-health'].includes(state.category))) state.category=support;
    for (const key of ['connectionType', 'handoverType', 'equipmentType', 'lifecycleAction']) {
      if (preset.fields?.[key] !== undefined && state.category === preset.categoryId) state.fields[key] = preset.fields[key];
    }
    add(text, true);
    if (/\b(?:sign[ -]?in|log[ -]?in|locked out|password expir|mfa)\b/i.test(text)) {
      add(say('Identify where sign-in fails: the AIIT portal, a corporate app, or the Windows sign-in screen. Share the exact error and whether you can reach the official sign-in page. Keep passwords and verification codes private.',
        'কোথায় সাইন ইন হচ্ছে না জানান: AIIT পোর্টাল, অফিস অ্যাপ, নাকি Windows। ত্রুটির বার্তা জানান। পাসওয়ার্ড বা কোড শেয়ার করবেন না।'));
    }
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
    if (state.id) {
      add(text, true);
      if (confused.test(text)) return help(false);
      return help(failed.test(text), text);
    }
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
    begin(text);
    if (!state.problem) { input.value = state.draft = text; save(); }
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
    state = fresh();
    ticket = null;
    recoveryVerified = false;
    officeReview = false;
    input.value = feedback.textContent = '';
    save(); render(); input.focus();
  };
  byId('assistant-contact').onclick = () => help(true);
  byId('assistant-requests').onclick = () => switchTab('tickets');

  matchMedia('(max-width:600px)').addEventListener('change', render);

  window.aiitAssistant = {
    render, open,
    /** Starts a conversation from the home composer or a suggestion; the normal send path still applies
     *  (credential guard, follow-up questions, request creation). */
    ask(text) {
      load();
      if (busy || owner !== currentUser?.id) return;
      if (!state.submitting && (state.id || state.problem)) {
        state = fresh();
        ticket = null;
        recoveryVerified = false;
        officeReview = false;
        feedback.textContent = '';
      }
      switchTab('assistant');
      if (state.submitting) return;
      input.value = text;
      state.draft = credential.test(text) ? '' : text;
      save();
      byId('assistant-form').requestSubmit();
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
      busy = false;
      state = fresh();
      input.value = feedback.textContent = '';
      log.replaceChildren();
      summary.replaceChildren();
      summary.hidden = true;
    },
  };
})();
