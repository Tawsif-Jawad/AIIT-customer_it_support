/* Plain-language, role-tailored, bilingual (English / বাংলা) portal views & progressive technical disclosure. */
let overviewSummary = null;
let cachedEmployeeAssets = [];

const SHORTCUT_ITEMS = [
  ['internet', '🌐', 'sc_internet', 'sc_internet_desc'],
  ['wifi', '📶', 'sc_wifi', 'sc_wifi_desc'],
  ['email', '✉️', 'sc_email', 'sc_email_desc'],
  ['computer', '💻', 'sc_computer', 'sc_computer_desc'],
  ['printer', '🖨️', 'sc_printer', 'sc_printer_desc'],
  ['password', '🔑', 'sc_password', 'sc_password_desc'],
  ['software', '🧩', 'sc_software', 'sc_software_desc'],
  ['request-equipment', '📦', 'sc_req_equip', 'sc_req_equip_desc'],
  ['return-equipment', '↩️', 'sc_ret_equip', 'sc_ret_equip_desc'],
  ['other', '💬', 'sc_other', 'sc_other_desc'],
];

function L() {
  return window.AIIT_I18N;
}

function setText(id, text) {
  const el = document.getElementById(id);
  if (el && text !== undefined) el.textContent = text;
}

function populateCategorySelects() {
  const mod = L();
  const ticketSel = document.getElementById('ticket-category');
  const prevTicket = ticketSel.value;

  const optsHtml = catalogCategories
    .map(c => {
      const info = mod ? mod.categoryInfo(c) : { name: c.name };
      const suffix = mod
        ? c.aiEligible
          ? mod.lang === 'bn'
            ? ' (দ্রুত সমাধান সহায়ক)'
            : ' (Instant Guided Help)'
          : mod.lang === 'bn'
            ? ' (আইটি অনুমোদন প্রয়োজন)'
            : ' (Handled by IT Support)'
        : '';
      return '<option value="' + escapeHtml(c.id) + '">' + escapeHtml(info.name + suffix) + '</option>';
    })
    .join('');

  ticketSel.innerHTML = optsHtml;
  if (prevTicket && catalogCategories.some(c => c.id === prevTicket)) ticketSel.value = prevTicket;
}

function applyTranslationsAndRoleChrome() {
  const mod = L();
  if (!mod) return;
  const isBn = mod.lang === 'bn';
  document.documentElement.lang = mod.lang;
  const langSel = document.getElementById('lang-select');
  if (langSel) langSel.value = mod.lang;

  setText('skip-link-el', mod.t('skipToMain'));
  setText('app-header-title', mod.t('appTitle'));
  setText('app-header-subtitle', mod.t('appSubtitle'));
  setText('lang-select-label', mod.t('langLabel') + ':');
  setText('support-safety-banner', mod.t('safeSupportBanner'));
  setText('retry-health', mod.t('retryHealth'));
  window.aiitAssistant?.render();
  document.getElementById('app-menu').setAttribute('aria-label', isBn ? 'মূল মেনু খুলুন বা বন্ধ করুন' : 'Toggle workspace navigation');
  document.getElementById('workspace-navigation').setAttribute('aria-label', isBn ? 'মূল মেনু' : 'Main navigation');
  setText('recent-requests-heading', isBn ? 'সাম্প্রতিক অনুরোধ' : 'Recent Support Requests');
  setText('btn-view-all-requests', mod.t('viewAllRequests'));
  setText('login-heading', mod.t('signInHeading'));
  setText('dev-identity-label', mod.t('devIdentityLabel'));
  setText('login-email-label', mod.t('emailLabel'));
  setText('enterprise-login-btn', mod.t('enterpriseSignIn'));
  setText('login-submit-btn', mod.t('devSignIn'));

  setText('create-form-heading', mod.t('createHeading'));
  setText('create-form-sub', mod.t('createSub'));
  setText('ticket-cat-label', mod.t('catLabel'));
  setText('ticket-title-label', mod.t('titleLabel'));
  document.getElementById('ticket-title').placeholder = mod.t('titlePlaceholder');
  setText('ticket-severity-label', mod.t('urgencyLabel'));
  setText('opt-sev-low', mod.t('urg_LOW'));
  setText('opt-sev-med', mod.t('urg_MEDIUM'));
  setText('opt-sev-high', mod.t('urg_HIGH'));
  setText('opt-sev-crit', mod.t('urg_CRITICAL'));
  setText('ticket-desc-label', mod.t('descLabel'));
  setText('ticket-desc-hint', mod.t('descHint'));
  document.getElementById('ticket-description').placeholder = mod.t('descPlaceholder');
  setText('submit-ticket-btn', mod.t('submitBtn'));

  setText('kb-heading', mod.t('kbHeading'));
  setText('kb-sub', mod.t('kbSub'));
  setText('kb-search-label', mod.t('kbSearchLabel'));
  document.getElementById('kb-search').placeholder = mod.t('kbSearchPlaceholder');

  setText('notifications-heading', mod.t('notifHeading'));
  setText('notifications-sub', mod.t('notifSub'));
  setText('refresh-notifications', mod.t('notifRefresh'));

  setText('approvals-heading', mod.t('approvalsHeading'));
  setText('approvals-sub', mod.t('approvalsSub'));
  setText('approval-reason-label', mod.t('approvalReasonLabel'));
  document.getElementById('approval-reason').placeholder = mod.t('approvalReasonPlaceholder');

  setText('sla-heading', mod.t('slaHeading'));
  setText('sla-review-btn', mod.t('slaReviewBtn'));
  setText('cto-heading', mod.t('ctoHeading'));
  setText('cto-sub', mod.t('ctoSub'));
  setText('audit-heading', mod.t('auditHeading'));
  setText('audit-sub', mod.t('auditSub'));
  setText('profile-heading', mod.t('profileHeading'));
  setText('profile-sub', mod.t('profileSub'));
  setText('quick-create', mod.t('quickGetHelp'));
  setText('refresh-tickets-btn', mod.t('filterRefresh'));

  const statusSel = document.getElementById('filter-status');
  if (statusSel && statusSel.options.length >= 7) {
    statusSel.options[0].text = mod.t('allStatuses');
    statusSel.options[1].text = mod.statusInfo('RESOLVED_PENDING_CONFIRMATION').label;
    statusSel.options[2].text = mod.statusInfo('AI_HANDLING').label;
    statusSel.options[3].text = mod.statusInfo('ASSIGNED_TO_IT').label;
    statusSel.options[4].text = mod.statusInfo('IN_PROGRESS').label;
    statusSel.options[5].text = mod.statusInfo('ESCALATED_TO_CTO').label;
    statusSel.options[6].text = mod.statusInfo('CLOSED').label;
  }
  const sevSel = document.getElementById('filter-severity');
  if (sevSel && sevSel.options.length >= 5) {
    sevSel.options[0].text = mod.t('allPriorities');
    sevSel.options[1].text = mod.t('sev_LOW');
    sevSel.options[2].text = mod.t('sev_MEDIUM');
    sevSel.options[3].text = mod.t('sev_HIGH');
    sevSel.options[4].text = mod.t('sev_CRITICAL');
  }

  if (!currentUser) return;

  const role = currentUser.roleName;
  const friendlyRole = mod.t('role_' + role);
  const isStaff = role === 'IT_ADMIN' || role === 'CTO';

  // Account menu (name, role, profile, help, services, motion setting and sign out) is drawn by ui.js.
  // The active-user badge keeps the raw role code in screen-reader text for automated verification.
  if (window.aiitShell) {
    window.aiitShell.renderAccount();
  } else {
    document.getElementById('user-header-controls').innerHTML =
      '<span data-testid="active-user-badge"><strong>' + escapeHtml(currentUser.displayName) + '</strong> (' +
      escapeHtml(friendlyRole) + '<span class="sr-only"> ' + escapeHtml(role) + '</span> • ' + escapeHtml(currentUser.sbuCode) + ')</span>' +
      '<button id="logout-btn" class="btn-secondary" type="button">' + escapeHtml(mod.t('signOut')) + '</button>';
  }

  document.getElementById('logout-btn').onclick = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch (error) {
      showFeedback('Sign out failed: ' + error.message + ' Your session is still active; retry sign out.', 'error');
      return;
    }
    localStorage.removeItem('itsupport_token');
    authToken = '';
    csrfToken = '';
    sessionEpoch++;
    currentUser = null;
    // Clear the previous person's tickets, selection and views so nothing of theirs stays in the page.
    resetPrivateViews();
    await initAuth();
  };

  // Role-tailored heading & navigation labels
  if (role === 'CTO') {
    setText('workspace-greeting', mod.t('ctoGreeting'));
    setText('workspace-context', mod.t('ctoHomeSub'));
  } else if (role === 'IT_ADMIN') {
    setText('workspace-greeting', mod.t('itGreeting'));
    setText('workspace-context', mod.t('itSub'));
  } else if (role === 'CUSTOMER') {
    setText('workspace-greeting', mod.t('custGreeting'));
    setText('workspace-context', mod.t('custSub'));
  } else {
    setText('workspace-greeting', mod.t('empGreeting'));
    setText('workspace-context', mod.t('empSub'));
  }

  if (window.aiitShell) window.aiitShell.labelNav();
  updateWorkspaceBreadcrumb(document.querySelector('.tab-btn.active')?.dataset.tab || 'dashboard');

  setText('tickets-list-heading', isStaff ? mod.t('requestsListHeadingIt') : mod.t('requestsListHeadingEmp'));
  document.getElementById('filter-search').placeholder = isStaff ? mod.t('searchPlaceholderIt') : mod.t('searchPlaceholderEmp');
  setText('assets-heading', isStaff ? mod.t('equipHeadingIt') : mod.t('equipHeadingEmp'));
  setText('assets-sub', isStaff ? mod.t('equipSubIt') : mod.t('equipSubEmp'));

  populateCategorySelects();
  renderServiceFields('ticket', true);
  renderQuickFilterPills();
}

function applyShortcutToForm(shortcutKey) {
  const mod = L();
  if (!mod) return;
  const preset = mod.inferShortcutPreset(shortcutKey, catalogCategories);
  const catSelect = document.getElementById('ticket-category');
  if (catalogCategories.some(c => c.id === preset.categoryId)) {
    catSelect.value = preset.categoryId;
  }
  renderServiceFields('ticket');
  for (const [k, v] of Object.entries(preset.fields || {})) {
    const fieldEl = document.getElementById('ticket-service-' + k);
    if (fieldEl) fieldEl.value = v;
  }
  if (preset.title) {
    document.getElementById('ticket-title').value = preset.title;
  }
  switchTab('create');
  document.getElementById('ticket-description').focus();
}

/* ── Device health: human-readable states derived only from /api/device-health ──
 * Never reports "healthy" without a fresh monitoring sample: the API already returns UNKNOWN when the
 * newest sample is stale, the device is offline, or execution is stopped. */
const DEVICE_COPY = {
  ok: ['Everything looks good', 'সব ঠিক আছে'],
  watching: ['Needs attention', 'মনোযোগ প্রয়োজন'],
  storageLow: ['Your computer is running low on storage', 'আপনার কম্পিউটারে স্টোরেজ কমে গেছে'],
  checking: ['Checking your device', 'আপনার ডিভাইস পরীক্ষা করা হচ্ছে'],
  fixing: ['Fix in progress', 'সমাধান চলছে'],
  approval: ['Fix waiting for IT approval', 'সমাধান আইটি অনুমোদনের অপেক্ষায়'],
  itRequired: ['IT support is required', 'আইটি সাপোর্টের সাহায্য প্রয়োজন'],
  offline: ['Device connection unavailable', 'ডিভাইসের সংযোগ পাওয়া যাচ্ছে না'],
  unavailable: ['Monitoring unavailable', 'পর্যবেক্ষণ উপলব্ধ নয়'],
  none: ['No managed device yet', 'এখনও কোনো পরিচালিত ডিভাইস নেই'],
};

function deviceHealthState(endpoint, monitoringEnabled) {
  const bn = L()?.lang === 'bn';
  const pick = pair => (bn ? pair[1] : pair[0]);
  const when = endpoint.lastObservedAt ? new Date(endpoint.lastObservedAt).toLocaleString() : null;
  const checked = when ? (bn ? 'সর্বশেষ পরীক্ষা: ' : 'Last checked ') + when : '';
  const incident = endpoint.incident;
  const repair = incident?.repair?.state;
  const investigation = incident?.investigation;
  const state = (key, tone, sub, extra = {}) => ({ key, tone, title: pick(DEVICE_COPY[key]), sub, ...extra });
  if (!monitoringEnabled) {
    return state('unavailable', 'off', bn ? 'এই পরিবেশে নিয়মিত ডিভাইস পর্যবেক্ষণ চালু নেই, তাই AIIT ডিভাইসের অবস্থা নিশ্চিত করতে পারছে না।'
      : 'Continuous device monitoring is not switched on here, so AIIT cannot confirm your device’s health.', { icon: 'off' });
  }
  switch (endpoint.status) {
    case 'HEALTHY':
      return state('ok', 'ok', (bn ? 'AIIT নিয়মিত আপনার ডিভাইস পরীক্ষা করছে। ' : 'AIIT is checking your device regularly. ') + checked, { icon: 'ok', live: true });
    case 'RECOVERED':
      return state('ok', 'ok', (bn ? 'স্টোরেজ আবার স্বাভাবিক হয়েছে। ' : 'Storage is back to normal. ') + checked, { icon: 'ok', live: true });
    case 'WATCHING':
      return state('watching', 'warn', (bn ? 'সাম্প্রতিক পরীক্ষায় স্টোরেজ কম দেখা গেছে। AIIT নজর রাখছে; এখন আপনার কিছু করতে হবে না। ' :
        'A recent check found storage running low. AIIT is keeping an eye on it — you don’t need to do anything yet. ') + checked, { icon: 'warn', live: true });
    case 'ACTIONABLE': {
      if (['APPROVED', 'QUEUED', 'EXECUTING', 'AWAITING_VERIFICATION', 'PARTIAL_EXECUTION', 'OUTCOME_UNCERTAIN'].includes(repair)) {
        return state('fixing', 'info', bn ? 'একটি অনুমোদিত সমাধান চলছে বা যাচাই করা হচ্ছে। যাচাই শেষ না হওয়া পর্যন্ত AIIT সমাধান সম্পন্ন বলবে না।'
          : 'An approved fix is running or being verified. AIIT will only report success after it confirms the result.', { icon: 'sync', busy: true });
      }
      if (repair === 'AWAITING_APPROVAL') {
        return state('approval', 'warn', bn ? 'একটি নিরাপদ পরিষ্কার-করণ প্রস্তুত, তবে চালানোর আগে আইটি কর্মীর অনুমোদন লাগবে।'
          : 'A safe clean-up is ready, but an IT staff member must approve it before it runs.', { icon: 'check' });
      }
      if (['VERIFICATION_FAILED', 'RECOVERY_INCONCLUSIVE', 'REPAIR_FAILED', 'IT_REQUIRED'].includes(repair) || ['IT_REQUIRED', 'INCONCLUSIVE'].includes(investigation)) {
        return state('itRequired', 'bad', bn ? 'স্বয়ংক্রিয়ভাবে সমাধান নিশ্চিত করা যায়নি। আইটি সাপোর্ট বিষয়টি দেখবে।'
          : 'AIIT could not confirm an automatic fix. IT support will look at this for you.', { icon: 'people' });
      }
      if (investigation === 'PENDING' || investigation === 'DIAGNOSTICS_RUNNING') {
        return state('checking', 'info', bn ? 'AIIT স্টোরেজ কম থাকার কারণ পরীক্ষা করছে। এখন আপনার কিছু করতে হবে না।'
          : 'AIIT is looking into why storage is low. You don’t need to do anything right now.', { icon: 'sync', busy: true });
      }
      if (investigation === 'AWAITING_ENDPOINT') {
        return state('checking', 'off', bn ? 'ডিভাইসটি আবার সংযুক্ত হলে AIIT পরীক্ষা চালিয়ে যাবে।' : 'AIIT will continue checking when your device reconnects.', { icon: 'off' });
      }
      return state('storageLow', 'warn', bn ? 'কিছু অ্যাপ ধীর হতে পারে বা ফাইল সংরক্ষণে সমস্যা হতে পারে।' : 'Some applications may become slower or fail to save files.', { icon: 'warn' });
    }
    case 'OFFLINE':
      return state('offline', 'off', bn ? 'আপনার ডিভাইস সাম্প্রতিক সময়ে সংযুক্ত হয়নি। সংযুক্ত না হওয়া পর্যন্ত AIIT এটি পরীক্ষা করতে পারবে না।'
        : 'Your device hasn’t connected recently. AIIT can’t check it until it reconnects.', { icon: 'off' });
    case 'REVOKED':
      return state('unavailable', 'off', bn ? 'এই ডিভাইসটি আর AIIT দ্বারা পরিচালিত নয়।' : 'This device is no longer managed by AIIT.', { icon: 'off' });
    default:
      return state('unavailable', 'off', bn ? 'এই ডিভাইস থেকে সাম্প্রতিক কোনো পরীক্ষার তথ্য নেই, তাই AIIT এর অবস্থা নিশ্চিত করতে পারছে না।'
        : 'AIIT has no recent check from this device, so it can’t confirm its health.', { icon: 'off' });
  }
}

function deviceOrb(st) {
  const ico = window.aiitShell ? window.aiitShell.icon(st.icon || 'device') : '';
  return '<span class="dh-orb" data-tone="' + st.tone + '"' + (st.live ? ' data-live="true"' : '') + (st.busy ? ' data-busy="true"' : '') + ' aria-hidden="true">' + ico + '</span>';
}

/** Worst state first, so the home summary never hides a problem behind a healthy device. */
function summarizeDevices(data) {
  const items = data?.items || [];
  if (!items.length) return null;
  const rank = { bad: 0, warn: 1, info: 2, off: 3, ok: 4 };
  return items.map(item => ({ item, st: deviceHealthState(item, data.monitoringEnabled) }))
    .sort((a, b) => rank[a.st.tone] - rank[b.st.tone])[0];
}

let deviceHealthRequest = 0;
async function loadDeviceHealth() {
  const box = document.getElementById('device-health-container');
  const section = document.getElementById('device-health-section');
  if (!box || !currentUser) return;
  const bn = L()?.lang === 'bn';
  const staff = ['IT_ADMIN', 'CTO'].includes(currentUser.roleName);
  setText('device-health-heading', staff ? (bn ? 'ডিভাইসের অবস্থা' : 'Device health') : (bn ? 'ডিভাইসের অবস্থা' : 'Device health'));
  setText('device-health-sub', staff
    ? (bn ? 'আপনার বিভাগের পরিচালিত ডিভাইস ও সাম্প্রতিক পর্যবেক্ষণ।' : 'Managed devices in your business unit and their latest monitoring result.')
    : (bn ? 'AIIT আপনার পরিচালিত ডিভাইস সম্পর্কে এখন যা জানে।' : 'What AIIT currently knows about your managed devices.'));
  setText('device-health-refresh', bn ? 'আবার দেখুন' : 'Check again');
  if (currentUser.roleName === 'CUSTOMER') { section.hidden = true; return; }
  section.hidden = false;
  const request = ++deviceHealthRequest;
  box.innerHTML = '<p class="loading-note" role="status">Loading…</p>';
  forgetOverviewReads();
  let data;
  try {
    data = await apiFetch('/api/device-health');
  } catch (error) {
    if (request !== deviceHealthRequest) return;
    box.innerHTML = '<div class="dh-summary">' + deviceOrb({ tone: 'off', icon: 'off' }) + '<div><div class="dh-title">' +
      escapeHtml(bn ? DEVICE_COPY.unavailable[1] : DEVICE_COPY.unavailable[0]) + '</div><div class="dh-sub">' + escapeHtml(error.message) + '</div></div></div>';
    return;
  }
  if (request !== deviceHealthRequest) return;
  if (!data.items.length) {
    box.innerHTML = '<div class="dh-summary">' + deviceOrb({ tone: 'off', icon: 'device' }) + '<div><div class="dh-title">' +
      escapeHtml(bn ? DEVICE_COPY.none[1] : DEVICE_COPY.none[0]) + '</div><div class="dh-sub">' +
      escapeHtml(staff ? (bn ? 'এই বিভাগে কোনো ডিভাইস নিবন্ধিত নেই। অটোমেশন থেকে ডিভাইস নিবন্ধন করা যায়।' : 'No devices are enrolled in this business unit. Devices can be enrolled from Automation.')
        : (bn ? 'আপনার নামে কোনো ডিভাইস AIIT পর্যবেক্ষণে নিবন্ধিত নেই, তাই ডিভাইসের অবস্থা দেখানো যাচ্ছে না।' : 'No device assigned to you is enrolled in AIIT monitoring, so there is no health information to show.')) +
      '</div></div></div>';
    return;
  }
  const stages = st => {
    if (!['checking', 'fixing', 'approval'].includes(st.key)) return '';
    const steps = bn ? ['সমস্যা শনাক্ত', 'পরীক্ষা', 'সমাধান', 'যাচাই'] : ['Problem found', 'Checking', 'Fixing', 'Verifying'];
    const current = st.key === 'checking' ? 1 : 2;
    return '<ol class="dh-stages" aria-label="' + escapeHtml(bn ? 'অগ্রগতি' : 'Progress') + '">' + steps.map((label, i) =>
      '<li class="' + (i < current ? 'done' : i === current ? 'current' : '') + '"' + (i === current ? ' aria-current="step"' : '') + '>' + escapeHtml(label) + '</li>').join('') + '</ol>';
  };
  box.innerHTML = data.items.map(item => {
    const st = deviceHealthState(item, data.monitoringEnabled);
    const affects = { ok: bn ? 'না' : 'No', warn: bn ? 'হতে পারে' : 'It may', bad: bn ? 'হ্যাঁ, হতে পারে' : 'It may, yes', info: bn ? 'সম্ভবত না' : 'Probably not', off: bn ? 'অজানা' : 'Unknown' }[st.tone];
    const youDo = st.key === 'itRequired' ? (bn ? 'চাইলে আইটি সাপোর্টের সাথে কথা বলুন।' : 'Nothing required. You can contact IT support if it’s urgent.')
      : st.key === 'storageLow' ? (bn ? 'দরকার না হলে বড় ফাইল মুছে বা সরিয়ে রাখতে পারেন।' : 'Optional: remove or move large files you no longer need.')
      : st.key === 'offline' ? (bn ? 'ডিভাইসটি চালু করে অফিসের নেটওয়ার্কে যুক্ত করুন।' : 'Turn the device on and connect it to the office network.')
      : (bn ? 'কিছু করতে হবে না।' : 'Nothing right now.');
    const aiitDoing = st.busy ? st.sub : st.live ? (bn ? 'নিয়মিত পরীক্ষা চালিয়ে যাচ্ছে।' : 'Continuing regular checks.')
      : st.key === 'approval' ? (bn ? 'আইটি অনুমোদনের অপেক্ষায়।' : 'Waiting for IT approval.')
      : st.key === 'itRequired' ? (bn ? 'আইটি সাপোর্টকে জানানো হয়েছে।' : 'IT support has been told.')
      : (bn ? 'পরীক্ষার জন্য নতুন তথ্যের অপেক্ষায়।' : 'Waiting for new information to check.');
    const technical = staff && item.incident ? '<details class="tech-disclosure" style="margin-top:12px"><summary>' + escapeHtml(bn ? 'প্রযুক্তিগত বিবরণ' : 'Technical details') + '</summary><pre>' +
      escapeHtml(JSON.stringify({ deviceId: item.deviceId, status: item.status, lastObservedAt: item.lastObservedAt, incident: item.incident }, null, 2)) + '</pre></details>' : '';
    const actions = !staff && item.incident && !item.incident.recoveredAt
      ? '<div class="dh-actions"><button type="button" class="btn-secondary btn-sm dh-ask">' + escapeHtml(bn ? 'AIIT-কে জিজ্ঞেস করুন' : 'Ask AIIT about this') + '</button>' +
        '<button type="button" class="btn-secondary btn-sm dh-it">' + escapeHtml(bn ? 'আইটি সাপোর্টের সাহায্য চাই' : 'Ask IT support') + '</button></div>' : '';
    return '<article class="dh-device">' +
      '<div class="dh-summary">' + deviceOrb(st) + '<div><div class="dh-title">' + escapeHtml(st.title) + '</div><div class="dh-sub">' +
        escapeHtml(item.displayName) + '</div></div></div>' +
      '<p style="margin-top:12px">' + escapeHtml(st.sub) + '</p>' + stages(st) +
      (item.incident || st.tone !== 'ok' ? '<div class="dh-facts">' +
        '<div class="dh-fact"><strong>' + escapeHtml(bn ? 'আপনার কাজে প্রভাব পড়বে?' : 'Does it affect you?') + '</strong>' + escapeHtml(affects) + '</div>' +
        '<div class="dh-fact"><strong>' + escapeHtml(bn ? 'AIIT কী করছে' : 'What AIIT is doing') + '</strong>' + escapeHtml(aiitDoing) + '</div>' +
        '<div class="dh-fact"><strong>' + escapeHtml(bn ? 'আপনার করণীয়' : 'Do you need to act?') + '</strong>' + escapeHtml(youDo) + '</div></div>' : '') +
      actions + technical + '</article>';
  }).join('');
  box.querySelectorAll('.dh-ask').forEach(b => { b.onclick = () => window.aiitAssistant?.draftStorageHelp(); });
  box.querySelectorAll('.dh-it').forEach(b => { b.onclick = () => window.aiitAssistant?.draftStorageHelp(true); });
}
document.getElementById('device-health-refresh')?.addEventListener('click', () => loadDeviceHealth());

/* Starting a request in a form remains available for people who prefer it (and for richer service fields). */
function openFormFromText(raw) {
  const mod = L();
  const inferred = mod.inferCategoryFromFreeText(raw, catalogCategories);
  const catSelect = document.getElementById('ticket-category');
  if (catalogCategories.some(c => c.id === inferred.categoryId)) catSelect.value = inferred.categoryId;
  renderServiceFields('ticket');
  for (const [k, v] of Object.entries(inferred.fields || {})) {
    const fieldEl = document.getElementById('ticket-service-' + k);
    if (fieldEl && !fieldEl.value) fieldEl.value = v;
  }
  if (raw) {
    document.getElementById('ticket-title').value = raw.slice(0, 90);
    document.getElementById('ticket-description').value = raw.length >= 10 ? raw : raw + ' — Please help me resolve this issue.';
  }
  switchTab('create');
  const firstMissing = document.querySelector('#ticket-service-fields :invalid');
  (firstMissing || document.getElementById('ticket-title')).focus();
}

const HOME_SUGGESTIONS = ['sug_signin', 'sug_internet', 'sug_slow', 'sug_other'];
let homeRequest = 0;

function renderEmployeeOrCustomerHome(summary) {
  const mod = L();
  const bn = mod.lang === 'bn';
  const isCustomer = currentUser.roleName === 'CUSTOMER';
  const heroBox = document.getElementById('employee-home-hero');
  const draftInput = heroBox.querySelector('#quick-help-input');
  const draftHadFocus = draftInput && document.activeElement === draftInput;
  const roleBox = document.getElementById('role-home-summary');
  const icon = name => (window.aiitShell ? window.aiitShell.icon(name) : '');
  document.getElementById('default-overview-grid').hidden = true;

  heroBox.innerHTML =
    '<div class="home-hero">' +
      '<form id="quick-help-form" class="composer" aria-label="' + escapeHtml(mod.t('quickBoxTitle')) + '">' +
        '<label class="sr-only" for="quick-help-input">' + escapeHtml(mod.t('quickBoxTitle')) + '</label>' +
        '<textarea id="quick-help-input" rows="1" minlength="5" maxlength="500" placeholder="' + escapeHtml(mod.t('quickBoxPlaceholder')) + '" required></textarea>' +
        '<div class="composer-row">' +
          '<span class="composer-hint">' + icon('shield') + escapeHtml(mod.t('quickBoxHint')) + '</span>' +
          '<button type="submit" class="btn-primary send-btn" id="quick-help-submit" aria-label="' + escapeHtml(mod.t('quickBoxBtn')) + '" title="' + escapeHtml(mod.t('quickBoxBtn')) + '">' + icon('send') + '</button>' +
        '</div>' +
      '</form>' +
      '<div class="suggestions" role="group" aria-label="' + escapeHtml(mod.t('homeSuggestions')) + '" data-stagger>' +
        HOME_SUGGESTIONS.map(key => '<button type="button" class="suggestion" data-suggest="' + key + '">' + escapeHtml(mod.t(key)) + '</button>').join('') +
      '</div>' +
      '<div class="home-alt">' +
        '<button type="button" class="btn-ghost btn-sm" id="home-open-chat">' + icon('spark') + escapeHtml(mod.t('quickBoxOpenChat')) + '</button>' +
        '<button type="button" class="btn-ghost btn-sm" id="quick-help-form-link">' + icon('requests') + escapeHtml(mod.t('quickBoxFormLink')) + '</button>' +
      '</div>' +
    '</div>';

  if (draftInput) {
    const newInput = document.getElementById('quick-help-input');
    draftInput.placeholder = newInput.placeholder;
    newInput.replaceWith(draftInput);
    if (draftHadFocus) draftInput.focus({ preventScroll: true });
  }
  const input = document.getElementById('quick-help-input');
  window.aiitShell?.autoGrow(input);
  input.onkeydown = event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); document.getElementById('quick-help-form').requestSubmit(); }
  };
  const askAiit = text => {
    if (window.aiitAssistant?.ask) window.aiitAssistant.ask(text);
    else openFormFromText(text);
  };
  document.getElementById('quick-help-form').onsubmit = e => {
    e.preventDefault();
    const raw = input.value.trim();
    if (!raw) return;
    input.value = '';
    askAiit(raw);
  };
  heroBox.querySelectorAll('[data-suggest]').forEach(btn => {
    btn.onclick = () => askAiit(btn.textContent.trim());
  });
  document.getElementById('home-open-chat').onclick = () => switchTab('assistant');
  document.getElementById('quick-help-form-link').onclick = () => {
    const raw = input.value.trim();
    input.value = '';
    openFormFromText(raw);
  };

  // Requests the employee should know about: waiting on them first, then active ones.
  const order = { RESOLVED_PENDING_CONFIRMATION: 0, AWAITING_USER: 0 };
  const open = currentTickets.filter(t => t.status !== 'CLOSED').sort((a, b) => (order[a.status] ?? 1) - (order[b.status] ?? 1)).slice(0, 4);
  const requestRows = open.length
    ? open.map(t => {
        const st = mod.statusInfo(t.status);
        return '<button type="button" class="req-item" data-open-ticket="' + escapeHtml(t.id) + '">' +
          '<span class="req-main"><span class="req-title">' + escapeHtml(t.title) + '</span><span class="req-sub">' + escapeHtml(t.ticketNumber) + ' · ' + escapeHtml(mod.formatWaitingTime(t.createdAt)) + '</span></span>' +
          '<span class="badge ' + st.badge + '"><span aria-hidden="true">' + escapeHtml(st.icon) + '</span>' + escapeHtml(st.label) + '</span></button>';
      }).join('')
    : '<div class="all-clear">' + icon('ok') + '<span>' + escapeHtml(currentTickets.length ? mod.t('homeAllClear') : mod.t('homeRequestsEmpty')) + '</span></div>';

  roleBox.innerHTML =
    '<div class="home-grid" data-stagger>' +
      (isCustomer ? '' : '<section class="home-panel" aria-labelledby="home-device-title"><h3 id="home-device-title">' + escapeHtml(mod.t('homeDeviceTitle')) +
        '<button type="button" class="btn-ghost btn-sm" data-go-view="assets">' + escapeHtml(mod.t('homeSeeAll')) + '</button></h3><div id="home-device-health"><span class="skeleton" style="height:44px"></span></div></section>') +
      '<section class="home-panel" aria-labelledby="home-requests-title"><h3 id="home-requests-title">' + escapeHtml(mod.t('homeRequestsTitle')) +
        '<button type="button" class="btn-ghost btn-sm" data-go-view="tickets">' + escapeHtml(mod.t('homeSeeAll')) + '</button></h3>' + requestRows + '</section>' +
      '<section class="home-panel" id="home-notifications-panel" aria-labelledby="home-notes-title" hidden><h3 id="home-notes-title">' + escapeHtml(mod.t('homeNotificationsTitle')) +
        '<button type="button" class="btn-ghost btn-sm" data-go-view="notifications">' + escapeHtml(mod.t('homeSeeAll')) + '</button></h3><div id="home-notifications"></div></section>' +
    '</div>';

  roleBox.querySelectorAll('[data-open-ticket]').forEach(btn => {
    btn.onclick = () => {
      switchTab('tickets');
      inspectTicket(btn.getAttribute('data-open-ticket')).catch(err => showFeedback(err.message, 'error'));
    };
  });
  roleBox.querySelectorAll('[data-go-view]').forEach(btn => { btn.onclick = () => switchTab(btn.dataset.goView); });

  refreshHomeLive();
}

// Home's live panels (device summary and unread updates) follow continuous monitoring: they reload
// whenever Home is shown and every minute while it stays visible, so a new sample, a stale device or a
// proactive alert reaches the employee without a manual refresh.
function refreshHomeLive() {
  if (!currentUser || !['EMPLOYEE', 'CUSTOMER'].includes(currentUser.roleName)) return;
  const bn = L()?.lang === 'bn';
  const icon = name => (window.aiitShell ? window.aiitShell.icon(name) : '');
  const isCustomer = currentUser.roleName === 'CUSTOMER';
  const request = ++homeRequest;
  const owner = currentUser.id;
  if (!isCustomer) {
    overviewGet('/api/device-health', 5000).then(data => {
      const box = document.getElementById('home-device-health');
      if (request !== homeRequest || currentUser?.id !== owner || !box) return;
      const top = summarizeDevices(data);
      const st = top ? top.st : { tone: 'off', icon: 'device', title: bn ? DEVICE_COPY.none[1] : DEVICE_COPY.none[0],
        sub: bn ? 'আপনার কোনো ডিভাইস AIIT পর্যবেক্ষণে নিবন্ধিত নেই।' : 'No device assigned to you is enrolled in AIIT monitoring.' };
      box.innerHTML = '<div class="dh-summary">' + deviceOrb(st) + '<div><div class="dh-title">' + escapeHtml(st.title) + '</div><div class="dh-sub">' +
        escapeHtml(st.sub) + '</div></div></div>';
    }).catch(() => {
      const box = document.getElementById('home-device-health');
      if (request !== homeRequest || !box) return;
      box.innerHTML = '<div class="dh-summary">' + deviceOrb({ tone: 'off', icon: 'off' }) + '<div><div class="dh-title">' +
        escapeHtml(bn ? DEVICE_COPY.unavailable[1] : DEVICE_COPY.unavailable[0]) + '</div><div class="dh-sub">' +
        escapeHtml(bn ? 'এখন ডিভাইসের তথ্য আনা যাচ্ছে না।' : 'Device information can’t be loaded right now.') + '</div></div></div>';
    });
  }
  overviewGet('/api/notifications', 5000).then(data => {
    const panel = document.getElementById('home-notifications-panel');
    if (request !== homeRequest || currentUser?.id !== owner || !panel) return;
    const unread = (data.items || []).filter(n => !n.readAt && n.recipientId === owner).slice(0, 3);
    panel.hidden = !unread.length;
    document.getElementById('home-notifications').innerHTML = unread.map(n =>
      '<button type="button" class="req-item" data-go-view="notifications"><span class="req-main"><span class="req-title">' + escapeHtml(n.subject) +
      '</span><span class="req-sub">' + escapeHtml(new Date(n.createdAt).toLocaleString()) + '</span></span>' + icon('chevron') + '</button>').join('');
    panel.querySelectorAll('[data-go-view]').forEach(btn => { btn.onclick = () => switchTab(btn.dataset.goView); });
  }).catch(() => {});
}

const HOME_LIVE_MS = 60_000;
setInterval(() => {
  if (document.visibilityState !== 'visible' || document.body.dataset.view !== 'dashboard') return;
  forgetOverviewReads();
  refreshHomeLive();
}, HOME_LIVE_MS);

/** Horizontal bar list. Values are real counts; widths are relative to `max`. */
function barList(rows, max) {
  const top = Math.max(1, max ?? Math.max(0, ...rows.map(r => r.value)));
  return '<div class="bar-list">' + rows.map(r =>
    '<div class="bar-row"><span class="bar-label">' + escapeHtml(r.label) + '</span><span class="bar-value">' + escapeHtml(String(r.value)) + '</span>' +
    '<span class="bar-track" aria-hidden="true"><span class="bar-fill grow" data-tone="' + (r.tone || '') + '" style="--v:' + (r.value / top).toFixed(4) + '"></span></span></div>').join('') + '</div>';
}

const STAGE_TONE = { CLOSED: 'ok', RESOLVED_PENDING_CONFIRMATION: 'ok', ESCALATED_TO_CTO: 'bad', FAILED_RETRY: 'bad', AWAITING_APPROVAL: 'warn', AWAITING_USER: 'warn' };

function renderStaffOverview(summary) {
  const mod = L();
  const isBn = mod.lang === 'bn';
  const isCto = currentUser.roleName === 'CTO';
  document.getElementById('employee-home-hero').innerHTML = '';
  const grid = document.getElementById('default-overview-grid');
  grid.hidden = isCto;
  const secondaryCard = document.getElementById('overview-secondary-card');
  secondaryCard.style.display = 'block';
  setText('overview-secondary-heading', isBn ? 'অবস্থা অনুযায়ী অনুরোধ' : 'Requests by stage');
  setText('recent-requests-heading', isBn ? 'সাম্প্রতিক অনুরোধ' : 'Recent requests');
  setText('btn-view-all-requests', isBn ? 'সব অনুরোধ দেখুন' : 'Open the request queue');

  const roleBox = document.getElementById('role-home-summary');
  if (isCto) {
    renderExecutiveOverview(summary).catch(error => {
      roleBox.innerHTML = '<div class="alert-error" role="alert">' + escapeHtml(error.message) + '</div>';
    });
  } else {
    roleBox.innerHTML =
      '<div class="queue-pills" role="group" aria-label="' + (isBn ? 'দ্রুত কাজের তালিকা' : 'Work queues') + '" data-stagger>' +
        '<button type="button" class="queue-pill" data-it-filter="ASSIGNED_TO_IT">' + (isBn ? 'নতুন অনুরোধ' : 'New requests') + ' · ' + (summary.assignedToIT ?? 0) + '</button>' +
        '<button type="button" class="queue-pill" data-it-filter="MINE">' + (isBn ? 'আমার দায়িত্বপ্রাপ্ত' : 'Assigned to me') + '</button>' +
        '<button type="button" class="queue-pill" data-it-filter="HIGH">' + (isBn ? 'জরুরি' : 'Urgent') + '</button>' +
        '<button type="button" class="queue-pill" data-it-jump="approvals">' + (isBn ? 'অনুমোদনের অপেক্ষায়' : 'Waiting for approval') + ' · ' + summary.pendingApprovals + '</button>' +
        '<button type="button" class="queue-pill" data-it-filter="CLOSED">' + (isBn ? 'সম্পন্ন' : 'Completed') + '</button>' +
      '</div>';
    roleBox.querySelectorAll('[data-it-filter]').forEach(btn => {
      btn.onclick = () => {
        const f = btn.getAttribute('data-it-filter');
        document.getElementById('filter-status').value = '';
        document.getElementById('filter-severity').value = '';
        document.getElementById('filter-assigned-to-me').checked = false;
        if (f === 'MINE') document.getElementById('filter-assigned-to-me').checked = true;
        else if (f === 'HIGH') document.getElementById('filter-severity').value = 'HIGH';
        else document.getElementById('filter-status').value = f;
        ticketPage = 1;
        switchTab('tickets');
        refreshAllData().catch(err => showFeedback(err.message, 'error'));
      };
    });
    roleBox.querySelectorAll('[data-it-jump]').forEach(btn => {
      btn.onclick = () => switchTab(btn.getAttribute('data-it-jump'));
    });
  }

  const groups = Object.entries(summary.byStatus || {}).sort((a, b) => b[1] - a[1]);
  document.getElementById('overview-distribution').innerHTML = groups.length
    ? barList(groups.map(([status, count]) => ({ label: mod.statusInfo(status).label, value: count, tone: STAGE_TONE[status] })), summary.totalAccessibleTickets)
    : '<p class="empty-state">' + (isBn ? 'এখনও কোনো সাপোর্ট অনুরোধ নেই।' : 'No support requests yet.') + '</p>';
}

/* CTO overview: decisions first, then performance. Only figures returned by the reporting APIs are shown;
 * there is no historical series in the API yet, so no trend lines are drawn. */
let executiveRequest = 0;
async function renderExecutiveOverview(summary) {
  const roleBox = document.getElementById('role-home-summary');
  const bn = L()?.lang === 'bn';
  const icon = name => (window.aiitShell ? window.aiitShell.icon(name) : '');
  const request = ++executiveRequest;
  if (!roleBox.querySelector('.exec-headline')) {
    roleBox.innerHTML = '<div class="exec-headline"><span class="skeleton" style="width:44px;height:44px;border-radius:50%"></span><div style="flex:1"><span class="skeleton" style="height:18px;width:50%"></span><span class="skeleton" style="height:14px;width:70%;margin-top:8px"></span></div></div>';
  }
  const [report, health] = await Promise.all([
    overviewGet('/api/reports/summary'),
    overviewGet('/api/device-health').catch(() => null),
  ]);
  if (request !== executiveRequest || currentUser?.roleName !== 'CTO') return;
  const t = (en, bnText) => (bn ? bnText : en);
  const decisions = report.escalatedTickets + report.pendingApprovals;
  const tone = report.escalatedTickets || report.slaBreaches ? (report.escalatedTickets ? 'bad' : 'warn') : 'ok';
  const headline = tone === 'ok'
    ? t('IT operations are on track', 'আইটি কার্যক্রম স্বাভাবিক আছে')
    : t(decisions + ' item' + (decisions === 1 ? '' : 's') + ' need' + (decisions === 1 ? 's' : '') + ' a decision', decisions + 'টি বিষয়ে সিদ্ধান্ত প্রয়োজন');
  const detail = t(report.escalatedTickets + ' escalated, ' + report.slaBreaches + ' past their support target, ' + report.pendingApprovals + ' waiting for approval.',
    report.escalatedTickets + 'টি এসকেলেটেড, ' + report.slaBreaches + 'টি সময়সীমা পেরিয়েছে, ' + report.pendingApprovals + 'টি অনুমোদনের অপেক্ষায়।');
  const kpi = (label, value, view, note) => '<button type="button" class="metric-card" data-jump="' + view + '" style="text-align:left;cursor:pointer">' +
    '<div class="metric-label">' + escapeHtml(label) + '</div><div class="metric-value">' + escapeHtml(String(value)) + '</div>' +
    (note ? '<div class="metric-note">' + escapeHtml(note) + '</div>' : '') + '</button>';
  const attribution = report.resolutionAttribution || {};
  const resolvedTotal = ['aiit', 'it', 'cto', 'unattributed'].reduce((sum, key) => sum + (attribution[key] || 0), 0);
  const aiitShare = resolvedTotal ? Math.round((attribution.aiit || 0) / resolvedTotal * 100) : null;
  const stageEntries = Object.entries(summary.byStatus || {}).sort((a, b) => b[1] - a[1]);
  const stageTotal = stageEntries.reduce((sum, [, n]) => sum + n, 0);
  const palette = { ok: '#17734f', bad: '#b42335', warn: '#c47f12', '': '#3550d4' };
  const stacked = stageTotal ? '<div class="stacked" role="img" aria-label="' + escapeHtml(stageEntries.map(([s, n]) => L().statusInfo(s).label + ': ' + n).join(', ')) + '">' +
    stageEntries.map(([s, n], i) => '<span style="width:' + (n / stageTotal * 100).toFixed(2) + '%;background:' + palette[STAGE_TONE[s] || ''] + ';opacity:' + (1 - i * 0.08).toFixed(2) + ';animation-delay:' + (i * 60) + 'ms"></span>').join('') + '</div>' +
    '<ul class="legend">' + stageEntries.map(([s, n], i) => '<li><i style="background:' + palette[STAGE_TONE[s] || ''] + ';opacity:' + (1 - i * 0.08).toFixed(2) + '"></i>' + escapeHtml(L().statusInfo(s).label) + ' · ' + n + '</li>').join('') + '</ul>' : '';
  const devices = health?.items || [];
  const deviceGroups = {};
  for (const item of devices) {
    const st = deviceHealthState(item, health.monitoringEnabled);
    deviceGroups[st.title] = deviceGroups[st.title] || { label: st.title, value: 0, tone: st.tone === 'info' ? '' : st.tone };
    deviceGroups[st.title].value++;
  }
  const sbuEntries = Object.entries(summary.bySbu || {}).sort((a, b) => b[1] - a[1]);
  roleBox.innerHTML =
    '<section class="exec-headline" aria-live="polite">' + deviceOrb({ tone, icon: tone === 'ok' ? 'ok' : 'alert' }) +
      '<div style="flex:1;min-width:0"><h3>' + escapeHtml(headline) + '</h3><p>' + escapeHtml(detail) + '</p></div>' +
      (report.escalatedTickets ? '<button type="button" class="btn-primary" data-jump="cto">' + escapeHtml(t('Review escalations', 'এসকেলেশন দেখুন')) + '</button>' : '') +
    '</section>' +
    '<div class="grid-metrics" data-stagger>' +
      kpi(t('Open requests', 'চলমান অনুরোধ'), report.openTickets, 'tickets', t('of ' + report.ticketTotal + ' total', 'মোট ' + report.ticketTotal + 'টির মধ্যে')) +
      kpi(t('Escalated to you', 'আপনার কাছে এসকেলেটেড'), report.escalatedTickets, 'cto') +
      kpi(t('Past support target', 'সময়সীমা পেরিয়েছে'), report.slaBreaches, 'sla') +
      kpi(t('Waiting for approval', 'অনুমোদনের অপেক্ষায়'), report.pendingApprovals, 'approvals') +
    '</div>' +
    '<div class="exec-grid" data-stagger>' +
      '<section class="card" style="margin:0"><h3>' + escapeHtml(t('Resolution pipeline', 'সমাধানের ধাপ')) + '</h3>' +
        (stacked || '<p class="empty-state">' + escapeHtml(t('No requests yet.', 'এখনও কোনো অনুরোধ নেই।')) + '</p>') +
        '<p class="metric-explain">' + escapeHtml(t('Where every request you can see is right now.', 'আপনার দেখা প্রতিটি অনুরোধ এখন কোন ধাপে আছে।')) + '</p></section>' +
      '<section class="card" style="margin:0"><h3>' + escapeHtml(t('Automation effectiveness', 'অটোমেশনের কার্যকারিতা')) + '</h3>' +
        (resolvedTotal ? '<div class="metric-value" style="margin-bottom:12px"><span data-count>' + aiitShare + '</span>%</div>' +
          barList([
            { label: t('Resolved with AIIT', 'AIIT-এর সহায়তায়'), value: attribution.aiit || 0, tone: 'ok' },
            { label: t('Resolved by IT staff', 'আইটি কর্মীদের সমাধান'), value: attribution.it || 0 },
            { label: t('Resolved by CTO', 'সিটিওর সমাধান'), value: attribution.cto || 0, tone: 'warn' },
            { label: t('Not attributed', 'অজানা'), value: attribution.unattributed || 0, tone: 'off' },
          ], resolvedTotal)
          : '<p class="empty-state">' + escapeHtml(t('No resolved requests to measure yet.', 'মাপার মতো কোনো সমাধান হওয়া অনুরোধ নেই।')) + '</p>') +
        '<p class="metric-explain">' + escapeHtml(t('Share of resolved requests where AIIT guidance or automation led to the fix, from audit and ticket history.', 'অডিট ও অনুরোধের ইতিহাস অনুযায়ী যেসব সমাধানে AIIT-এর ভূমিকা ছিল।')) + '</p></section>' +
      '<section class="card" style="margin:0"><h3>' + escapeHtml(t('Employee impact by division', 'বিভাগভিত্তিক প্রভাব')) + '</h3>' +
        (sbuEntries.length ? barList(sbuEntries.map(([code, n]) => ({ label: code, value: n }))) : '<p class="empty-state">' + escapeHtml(t('No requests yet.', 'এখনও কোনো অনুরোধ নেই।')) + '</p>') +
        '<p class="metric-explain">' + escapeHtml(t('Requests raised per business unit.', 'প্রতিটি বিভাগ থেকে আসা অনুরোধ।')) + '</p></section>' +
      '<section class="card" style="margin:0"><h3>' + escapeHtml(t('Device health', 'ডিভাইসের অবস্থা')) + '</h3>' +
        (health ? (devices.length ? barList(Object.values(deviceGroups), devices.length) : '<p class="empty-state">' + escapeHtml(t('No managed devices are enrolled in your business unit.', 'আপনার বিভাগে কোনো পরিচালিত ডিভাইস নিবন্ধিত নেই।')) + '</p>')
          : '<p class="empty-state">' + escapeHtml(t('Device monitoring data is unavailable.', 'ডিভাইস পর্যবেক্ষণের তথ্য পাওয়া যাচ্ছে না।')) + '</p>') +
        '<p class="metric-explain">' + escapeHtml(t('Managed devices in ' + currentUser.sbuCode + '. Devices without a fresh check are counted as unavailable, never as healthy.', currentUser.sbuCode + ' বিভাগের ডিভাইস। সাম্প্রতিক পরীক্ষা না থাকলে "উপলব্ধ নয়" হিসেবে গণ্য।')) + '</p></section>' +
      '<section class="card" style="margin:0"><h3>' + escapeHtml(t('Equipment', 'সরঞ্জাম')) + '</h3>' +
        barList([
          { label: t('Assigned to people', 'ব্যবহারকারীর কাছে'), value: report.assignedAssets },
          { label: t('In maintenance', 'রক্ষণাবেক্ষণে'), value: report.maintenanceAssets, tone: 'warn' },
          { label: t('Retired', 'বাতিল'), value: report.retiredAssets, tone: 'off' },
        ], report.assetTotal) +
        '<p class="metric-explain">' + escapeHtml(t(report.assetTotal + ' assets in inventory.', 'মোট ' + report.assetTotal + 'টি সরঞ্জাম।')) + '</p></section>' +
    '</div>' +
    '<p class="metric-explain" style="margin-top:16px">' + icon('chart') + ' ' + escapeHtml(t('Current figures as of ' + new Date(report.generatedAt).toLocaleString() + '. Historical trends are not recorded by the reporting service yet.',
      new Date(report.generatedAt).toLocaleString() + ' অনুযায়ী বর্তমান তথ্য। ঐতিহাসিক প্রবণতা এখনও সংরক্ষিত হয় না।')) + '</p>';
  roleBox.querySelectorAll('[data-jump]').forEach(btn => { btn.onclick = () => switchTab(btn.dataset.jump); });
}

function renderOverview(summary) {
  overviewSummary = summary;
  const mod = L();
  const box = document.getElementById('overview-tickets');
  box.innerHTML =
    currentTickets
      .slice(0, 5)
      .map(t => {
        const st = mod ? mod.statusInfo(t.status) : { icon: '●', badge: 'badge-status', label: t.status };
        return (
          '<div class="activity-row" style="align-items:center;"><div><strong>' +
          escapeHtml(t.ticketNumber) +
          '</strong><p style="margin-top:4px;color:var(--ink);">' +
          escapeHtml(t.title) +
          '</p></div><span class="badge ' +
          st.badge +
          '">' +
          escapeHtml(st.icon + ' ' + st.label) +
          '</span></div>'
        );
      })
      .join('') ||
    '<div class="empty-state">' +
      (mod?.lang === 'bn'
        ? 'এই মুহূর্তে কোনো অনুরোধ নেই। সাহায্যের প্রয়োজন হলে "আইটি সহায়তা নিন" বোতামে ক্লিক করুন।'
        : 'No support requests yet. Whenever something stops working, click "Get IT Help".') +
      '</div>';

  if (currentUser && ['IT_ADMIN', 'CTO'].includes(currentUser.roleName)) {
    renderStaffOverview(summary);
  } else if (currentUser) {
    renderEmployeeOrCustomerHome(summary);
  }
}

function renderQuickFilterPills() {
  const pillsBox = document.getElementById('tickets-quick-views');
  if (!pillsBox || !currentUser || !L()) return;
  const mod = L();
  const isBn = mod.lang === 'bn';
  const isStaff = ['IT_ADMIN', 'CTO'].includes(currentUser.roleName);
  const pills = isStaff
    ? [
        ['ALL', isBn ? 'সব অনুরোধ' : 'All Requests'],
        ['NEW_IT', isBn ? 'নতুন অনুরোধ' : 'New Requests'],
        ...(currentUser.roleName === 'IT_ADMIN' ? [['MINE', isBn ? 'আমার দায়িত্বপ্রাপ্ত' : 'Requests Assigned to Me']] : []),
        ['URGENT', isBn ? 'জরুরি মনোযোগ প্রয়োজন' : 'Requests Needing Attention'],
        ['SOLVED', isBn ? 'সম্পন্ন অনুরোধ' : 'Completed Requests'],
      ]
    : [
        ['ALL', isBn ? 'সব অনুরোধ' : 'All My Requests'],
        ['REPLY', isBn ? 'আপনার মতামত প্রয়োজন' : 'Needs My Reply'],
        ['ACTIVE', isBn ? 'আইটি কাজ করছে' : 'IT Support Handling'],
        ['SOLVED', isBn ? 'সমাধান সম্পন্ন' : 'Completed'],
      ];

  pillsBox.innerHTML = pills
    .map(([key, label]) => '<button type="button" class="queue-pill" data-qpill="' + key + '">' + escapeHtml(label) + '</button>')
    .join('');

  pillsBox.querySelectorAll('[data-qpill]').forEach(btn => {
    btn.onclick = () => {
      pillsBox.querySelectorAll('.queue-pill').forEach(b => b.classList.toggle('active', b === btn));
      const k = btn.getAttribute('data-qpill');
      document.getElementById('filter-status').value = '';
      document.getElementById('filter-severity').value = '';
      document.getElementById('filter-assigned-to-me').checked = false;
      if (k === 'NEW_IT' || k === 'ACTIVE') document.getElementById('filter-status').value = 'ASSIGNED_TO_IT';
      if (k === 'MINE') document.getElementById('filter-assigned-to-me').checked = true;
      if (k === 'URGENT') document.getElementById('filter-severity').value = 'HIGH';
      if (k === 'REPLY') document.getElementById('filter-status').value = 'RESOLVED_PENDING_CONFIRMATION';
      if (k === 'SOLVED') document.getElementById('filter-status').value = 'CLOSED';
      ticketPage = 1;
      refreshAllData().catch(err => showFeedback(err.message, 'error'));
    };
  });
}

function renderServiceFields(form, preserve = false) {
  const mod = L();
  const categoryId = document.getElementById(form + '-category').value;
  const category = catalogCategories.find(item => item.id === categoryId);
  const container = document.getElementById(form + '-service-fields');
  const previous = preserve && container.dataset.category === categoryId
    ? new Map([...container.querySelectorAll('[data-field-key]')].map(input => [input.dataset.fieldKey, input.value]))
    : new Map();
  container.dataset.category = categoryId;
  container.replaceChildren();
  const banglaLabels = {
    osPlatform: 'আপনার ডিভাইসে কোন সিস্টেম চলছে?',
    outlookVersion: 'Outlook-এর সংস্করণ',
    connectionType: 'কীভাবে ইন্টারনেটে সংযোগ করেন?',
    floorLocation: 'কোথায় কাজ করছেন?',
    handoverType: 'সরঞ্জাম নিয়ে কী করতে চান?',
    equipmentType: 'কোন সরঞ্জাম?',
    targetAdGroup: 'কোন অ্যাকাউন্ট বা ফোল্ডারে ঢুকতে চান?',
    businessJustification: 'কাজের জন্য এটি কেন দরকার?',
    impactedSystems: 'কোন ডিভাইস বা সফটওয়্যারে সমস্যা হচ্ছে?',
    sbuWideImpact: 'পুরো বিভাগের কাজে কি সমস্যা হচ্ছে?',
  };
  const banglaOptions = {
    'Corporate Wi-Fi': 'অফিসের Wi-Fi', 'Wired Ethernet': 'তার দিয়ে সংযোগ', 'Remote VPN': 'অফিসের VPN',
    'New Handover': 'নতুন সরঞ্জাম চাই', 'Equipment Return / Takeover': 'সরঞ্জাম ফেরত দিতে চাই',
    'Replacement': 'সরঞ্জাম বদলাতে চাই', 'Laptop': 'ল্যাপটপ', 'Monitor': 'মনিটর',
    'Docking Station': 'ডকিং স্টেশন', 'Security Key': 'নিরাপত্তা চাবি',
  };

  for (const field of category?.formSchema || []) {
    const group = document.createElement('div');
    group.className = 'form-group';
    const label = document.createElement('label');
    const isSelect = field.type === 'boolean' || field.type === 'select';
    const input = document.createElement(isSelect ? 'select' : field.type === 'textarea' ? 'textarea' : 'input');
    input.id = form + '-service-' + field.key;
    input.dataset.fieldKey = field.key;
    input.dataset.fieldType = field.type;
    input.required = field.required;
    label.htmlFor = input.id;
    // Preserve exact English label text in English mode for Playwright E2E form validation compatibility
    label.textContent = (mod?.lang === 'bn' ? banglaLabels[field.key] || field.label : field.label) +
      (field.required ? (mod?.lang === 'bn' ? ' (দিতে হবে)' : ' (required)') : '');
    if (isSelect) {
      input.add(new Option(mod?.lang === 'bn' ? 'একটি বিকল্প বেছে নিন' : 'Choose an option', ''));
      const options =
        field.type === 'boolean'
          ? [
              [mod?.lang === 'bn' ? 'হ্যাঁ (Yes)' : 'Yes', 'true'],
              [mod?.lang === 'bn' ? 'না (No)' : 'No', 'false'],
            ]
          : (field.options || []).map(value => [mod?.lang === 'bn' ? banglaOptions[value] || value : value, value]);
      for (const [text, value] of options) input.add(new Option(text, value));
    } else {
      input.maxLength = 5000;
      if (field.key === 'managerEmail') input.type = 'email';
      if (field.key === 'desiredEmailPrefix') input.pattern = '[A-Za-z0-9]+(?:[._+\\-][A-Za-z0-9]+)*';
      input.addEventListener('input', () => {
        input.setCustomValidity(field.required && input.value && !input.value.trim() ? 'Please fill in this field.' : '');
      });
    }
    if (previous.has(field.key)) input.value = previous.get(field.key);
    group.append(label, input);
    const hintText = mod ? mod.fieldHint(field.key) : '';
    if (hintText) {
      const hint = document.createElement('p');
      hint.className = 'field-hint';
      hint.textContent = hintText;
      group.append(hint);
    }
    container.append(group);
  }
}

function collectServiceFields(form) {
  const fields = document.getElementById(form + '-service-fields').querySelectorAll('[data-field-key]');
  return Object.fromEntries(
    Array.from(fields)
      .filter(input => input.value.trim() !== '')
      .map(input => [input.dataset.fieldKey, input.dataset.fieldType === 'boolean' ? input.value === 'true' : input.value.trim()])
  );
}

document.getElementById('ticket-category').addEventListener('change', () => renderServiceFields('ticket'));

function setupWorkspace() {
  const mod = L();
  populateCategorySelects();
  renderServiceFields('ticket', true);
  const grid = document.getElementById('catalog-grid');
  grid.innerHTML = catalogCategories
    .map((c, i) => {
      const info = mod ? mod.categoryInfo(c) : { name: c.name, description: c.description };
      const badgeLabel = c.aiEligible
        ? mod?.lang === 'bn'
          ? 'তাৎক্ষণিক নির্দেশনা উপলব্ধ'
          : 'Instant Guided Steps Available'
        : mod?.lang === 'bn'
          ? 'আইটি সাপোর্ট যাচাই করবে'
          : 'Reviewed by IT Support';
      const btnText = mod?.lang === 'bn' ? 'এই বিষয়ে সাহায্য নিন ↗' : 'Get Help with This ↗';
      return (
        '<article class="catalog-item">' +
        '<div class="eyebrow">' +
        String(i + 1).padStart(2, '0') +
        '</div>' +
        '<h3 style="margin-top:16px">' +
        escapeHtml(info.name) +
        '</h3>' +
        '<p style="font-size:13px;">' +
        escapeHtml(info.description) +
        '</p>' +
        '<p><span class="badge ' +
        (c.aiEligible ? 'badge-status' : 'badge-it') +
        '">' +
        escapeHtml(badgeLabel) +
        '</span></p>' +
        '<button class="btn-secondary" type="button" data-service="' +
        escapeHtml(c.id) +
        '">' +
        escapeHtml(btnText) +
        '</button></article>'
      );
    })
    .join('');

  grid.querySelectorAll('[data-service]').forEach(b => {
    b.onclick = () => {
      document.getElementById('ticket-category').value = b.dataset.service;
      renderServiceFields('ticket');
      switchTab('create');
      document.getElementById('ticket-title').focus();
    };
  });
}

function renderRichTicketDetail(detail) {
  const mod = L();
  const isBn = mod?.lang === 'bn';
  const box = document.getElementById('ticket-detail-container');
  const t = detail.ticket;
  const isStaff = ['IT_ADMIN', 'CTO'].includes(currentUser.roleName);
  const st = mod.statusInfo(t.status);
  const sevLabel = mod.t('sev_' + t.severity);
  const waitText = mod.formatWaitingTime(t.createdAt);
  const hasPendingApproval = (detail.approvals || []).some(a => a.status === 'PENDING');

  const guidanceFeedback = detail.automationRun?.outcome === 'GUIDANCE_DELIVERED' && !t.resolvedAt;
  const printerFeedback = detail.automationRun?.outcome === 'PRINTER_RECOVERED' && !t.resolvedAt;

  const liveEnterprise=detail.events.some(event=>/^SOCC_LIVE_(ACCOUNT|SHARE|SMTP|IMAP|EMP_SMTP|EMP_IMAP)_ADMITTED$/.test(event.eventType));
  const lifecycle = t.serviceCategoryId==='cat-socc-lifecycle';
  const lifecycleApproved = detail.events.some(event=>event.eventType==='SOCC_LIFECYCLE_APPROVED');
  const lifecycleRequested = detail.events.find(event=>event.eventType==='SOCC_LIFECYCLE_REQUESTED');
  function liveEvidence(event) {
    if(isStaff&&['SOCC_OFFICE_DIAGNOSTICS','SOCC_SYSTEM_HEALTH','SOCC_VPN_HEALTH','SOCC_SOFTWARE_FINISHED'].includes(event.eventType)){
      return '<details><summary>Measured guest evidence</summary><pre>'+
        escapeHtml(JSON.stringify(event.metadata,null,2))+'</pre></details>';
    }

    if (isStaff && event.eventType==='SOCC_REASONING_ADVISORY') {
      const details=event.metadata;
      return '<details><summary>Local fixture recommendation</summary><pre>' +
        escapeHtml(JSON.stringify(details,null,2)) + '</pre></details>';
    }
    if (isStaff && event.eventType==='SOCC_LIFECYCLE_FINISHED') {
      return '<details><summary>Account and equipment checks</summary><pre>' +
        escapeHtml(JSON.stringify(event.metadata,null,2)) + '</pre></details>';
    }
    const service=event.metadata?.enterpriseProbes;
    if (isStaff && service) {
      return '<details><summary>Measured service evidence</summary><p>' +
        escapeHtml([event.metadata.target,event.metadata.action,event.metadata.executionOutcome].join(' · ')) +
        '</p><pre>' + escapeHtml(JSON.stringify(service,null,2)) + '</pre></details>';
    }
    const evidence = event.metadata?.scopedProbes;
    if (!isStaff || !Array.isArray(evidence?.before)) return '';
    const meta = event.metadata;
    const show = rows => rows ? rows.map(row => {
      const state = [row.linkUp, row.gatewayReachable, row.dns, row.http, row.application]
        .map(value => value ? '✓' : '×').join(' / ');
      return row.employeeId + ' · ' + row.segment + ' · ' + row.address + ' · ' + state +
        (row.httpMs === null ? '' : ' · ' + row.httpMs + ' ms');
    }).join('\n') : 'No independent readback available';
    return '<details><summary>Infrastructure evidence</summary><p>' +
      escapeHtml([meta.target, meta.action, meta.executionOutcome].join(' · ')) +
      '</p><p>' + escapeHtml(meta.authorization === 'staff-review-required' ? 'A staff decision is required before a write.' :
        meta.executionAccepted ? 'The runner acknowledged the authorized operation.' : 'The authorized operation has no runner acknowledgement.') +
      '</p><p>' + escapeHtml('Incident ' + meta.incidentId + ' · Group ' + meta.groupId) +
      '</p><p>Probe order is link, gateway, DNS, HTTP and application.</p><pre>' +
      escapeHtml('Baseline\n' + show(evidence.baseline) + '\n\nBefore\n' + show(evidence.before) +
        '\n\nAfter\n' + show(evidence.after)) +
      '</pre>' + (meta.nextStep ? '<p>' + escapeHtml(meta.nextStep) + '</p>' : '') + '</details>';
  }

  let actionsHtml = '';
  if (currentUser.roleName==='IT_ADMIN' && lifecycle && t.status==='AI_HANDLING' && lifecycleRequested) {
    if (!lifecycleApproved && lifecycleRequested.actorId!==currentUser.id) {
      actionsHtml += '<button class="btn-primary" id="btn-lifecycle-approve" type="button">' +
        escapeHtml(isBn?'পরিবর্তন অনুমোদন করুন':'Approve account change')+'</button>';
    } else if (lifecycleApproved) {
      actionsHtml += '<button class="btn-primary" id="btn-lifecycle-run" type="button">' +
        escapeHtml(isBn?'অনুমোদিত পরিবর্তন শুরু করুন':'Run approved change')+'</button> '+
        '<button class="btn-secondary" id="btn-lifecycle-read" type="button">'+
        escapeHtml(isBn?'যাচাইয়ের ফল দেখুন':'Check verified result')+'</button>';
    }
  }
  if(currentUser.roleName==='IT_ADMIN'&&t.serviceCategoryId==='cat-socc-software-request'&&t.status==='ASSIGNED_TO_IT'&&
      t.customFormPayload?.software==='SOCC Office Diagnostic'&&['Install','Remove'].includes(t.customFormPayload?.problemType)&&
      detail.approvals?.some(approval=>approval.status==='APPROVED')&&
      !detail.events.some(event=>event.eventType==='SOCC_SOFTWARE_FINISHED')){
    actionsHtml+='<button class="btn-primary" id="btn-software-run" type="button">Run approved software change</button> '+
      '<button class="btn-secondary" id="btn-software-check" type="button">Check software result</button>';
  }
  if (currentUser.roleName==='IT_ADMIN' && liveEnterprise && t.status==='AI_HANDLING' &&
      !detail.events.some(event=>event.eventType==='SOCC_ENTERPRISE_APPROVED')) {
    actionsHtml += '<button class="btn-primary" id="btn-approve-live" type="button">' +
      escapeHtml(isBn?'সমাধান অনুমোদন করুন':'Approve measured repair')+'</button>';
  }
  if (t.status === 'RESOLVED_PENDING_CONFIRMATION' && (t.requesterId === currentUser.id || isStaff)) {
    if ((!guidanceFeedback && !printerFeedback) || t.requesterId === currentUser.id) {
      const confirmLabel = guidanceFeedback
        ? (isBn ? 'ধাপগুলো কাজে দিয়েছে' : 'The guidance worked · Close request')
        : printerFeedback
          ? (isBn ? 'এখন প্রিন্ট হচ্ছে' : 'Printing works · Close request')
          : mod.t('btnYesSolved');
      actionsHtml += '<button class="btn-success" id="btn-confirm-close" type="button">' + escapeHtml(confirmLabel) + '</button> ';
    }
    actionsHtml += '<button class="btn-warning" id="btn-reopen-it" type="button">' + escapeHtml(mod.t('btnNoNeedHelp')) + '</button> ';
    if (!isStaff) {
      actionsHtml += '<button class="btn-secondary" id="btn-dont-understand" type="button">' + escapeHtml(mod.t('btnDontUnderstand')) + '</button> ';
      actionsHtml += '<button class="btn-secondary" id="btn-contact-it" type="button">' + escapeHtml(mod.t('btnContactIt')) + '</button> ';
    }
  } else if (!isStaff && t.status !== 'CLOSED') {
    actionsHtml += '<button class="btn-secondary" id="btn-contact-it" type="button">' + escapeHtml(mod.t('btnContactIt')) + '</button> ';
  }

  if (isStaff && ['ASSIGNED_TO_IT', 'IN_PROGRESS'].includes(t.status)) {
    if (t.status === 'ASSIGNED_TO_IT') {
      actionsHtml += '<button class="btn-primary" id="btn-start-progress" type="button">' + escapeHtml(mod.t('btnStartWork')) + '</button> ';
    }
    if (!liveEnterprise && !lifecycle) actionsHtml += '<button class="btn-success" id="btn-it-resolve" type="button">' + escapeHtml(mod.t('btnMarkSolved')) + '</button> ';
  }
  if (isStaff && t.status !== 'ESCALATED_TO_CTO' && t.status !== 'CLOSED') {
    actionsHtml += '<button class="btn-danger" id="btn-escalate-cto" type="button">' + escapeHtml(mod.t('btnSendToCto')) + '</button>';
  }
  if (currentUser.roleName === 'CTO' && t.status === 'ESCALATED_TO_CTO') {
    actionsHtml += '<button class="btn-success" id="btn-cto-resolve" type="button">' + escapeHtml(mod.t('btnCtoResolve')) + '</button>';
  }

  if (!isStaff && t.requesterId === currentUser.id) {
    actionsHtml += '<button class="btn-secondary" type="button" id="btn-ask-about-request">' +
      escapeHtml(isBn ? 'AIIT-এর সাথে এই অনুরোধ নিয়ে কথা বলুন' : 'Continue in Ask AIIT') + '</button>';
  }

  // 4-stage visual lifecycle bar
  const stepLabels = isBn
    ? ['১. গৃহীত', '২. পরীক্ষা চলছে', '৩. সমাধান চলছে', t.status === 'CLOSED' ? '৪. সম্পন্ন' : '৪. ফল যাচাই করুন']
    : ['1. Received', '2. Checking', '3. Working on Fix', t.status === 'CLOSED' ? '4. Complete' : '4. Check the result'];
  const stepperHtml =
    '<div class="lifecycle-steps" aria-label="Request progress">' +
    stepLabels
      .map((lbl, idx) => {
        const sNum = idx + 1;
        const cls = t.status === 'CLOSED' || sNum < st.step ? 'done' : sNum === st.step ? 'current' : '';
        return '<div class="lifecycle-step ' + cls + '">' + escapeHtml(lbl) + '</div>';
      })
      .join('') +
    '</div>';

  // Essential IT context block for IT Support & CTO (simple answers first!)
  let itSummaryHtml = '';
  if (isStaff) {
    const nextItAction = hasPendingApproval
      ? isBn
        ? 'অনুমোদন ট্যাবে গিয়ে অপেক্ষমাণ অনুমোদন পর্যালোচনা করুন।'
        : 'Review the pending approval in "Waiting for Approval" before executing changes.'
      : t.status === 'ASSIGNED_TO_IT'
        ? isBn
          ? '"কাজ শুরু করুন" বোতামে চাপুন এবং ব্যবহারকারীর সমস্যাটি পরীক্ষা করুন।'
          : 'Click "Start Working on Request" to let the user know you are on it.'
        : t.status === 'IN_PROGRESS'
          ? isBn
            ? 'সমাধান হয়ে গেলে "সমাধান সম্পন্ন" চাপুন অথবা গুরুতর হলে সিটিওর কাছে পাঠান।'
            : 'Finish the fix and click "Mark Problem Solved", or send to CTO if office-wide.'
          : t.status === 'ESCALATED_TO_CTO'
            ? isBn
              ? 'সিটিও পর্যালোচনা ও চূড়ান্ত সিদ্ধান্তের অপেক্ষায়।'
              : 'Awaiting CTO executive review and resolution.'
            : isBn
              ? 'ব্যবহারকারীর নিশ্চিতকরণের অপেক্ষায়।'
              : 'Waiting for the requester to confirm everything works.';

    itSummaryHtml =
      '<div class="it-context-grid">' +
        '<div><strong>' + escapeHtml(mod.t('whoNeedsHelp')) + ':</strong><br>' + escapeHtml(t.requesterName) + ' (' + escapeHtml(t.requesterEmail || t.sbuCode) + ')</div>' +
        '<div><strong>' + escapeHtml(mod.t('urgencyHeader')) + ':</strong><br>' + escapeHtml(sevLabel) + (t.slaBreached ? ' · <span class="badge badge-cto">Taking Longer Than Target</span>' : '') + '</div>' +
        '<div><strong>' + escapeHtml(mod.t('waitingTimeLabel')) + ':</strong><br>' + escapeHtml(waitText) + '</div>' +
        '<div><strong>' + escapeHtml(isBn ? 'অনুমোদন প্রয়োজন?' : 'Approval Required?') + ':</strong><br><span class="badge ' + (hasPendingApproval ? 'badge-it' : 'badge-resolved') + '">' +
          escapeHtml(hasPendingApproval ? mod.t('approvalNeededBadge') : mod.t('noApprovalNeededBadge')) + '</span></div>' +
        '<div style="grid-column:1/-1;"><strong>' + escapeHtml(mod.t('itNextStepTitle')) + ':</strong> ' + escapeHtml(nextItAction) + '</div>' +
      '</div>';
  }

  const assignment = detail.assignment;
  const assignmentForm =
    assignment && assignment.candidates.length
      ? '<form id="ticket-assignment-form" style="margin-top:14px;padding:14px;border:1px solid var(--line);border-radius:8px;background:#faf9fc;">' +
        '<div class="form-group"><label for="assignment-assignee">Assign to IT administrator</label>' +
        '<select id="assignment-assignee" required><option value="">Select an administrator</option>' +
        assignment.candidates
          .map(
            user =>
              '<option value="' +
              escapeHtml(user.id) +
              '"' +
              (user.id === t.assigneeId ? ' selected' : '') +
              '>' +
              escapeHtml(user.displayName) +
              '</option>'
          )
          .join('') +
        '</select></div>' +
        '<div class="form-group"><label for="assignment-reason">Assignment reason</label>' +
        '<textarea id="assignment-reason" required minlength="10" maxlength="500" style="min-height:70px;"></textarea></div>' +
        '<button type="submit" class="btn-secondary">Save assignment</button></form>'
      : '';

  // Progressive disclosure: technical details expandable for IT/CTO, hidden from ordinary users
  const techDetailsHtml = isStaff
    ? '<details class="tech-disclosure">' +
      '<summary>' + escapeHtml(mod.t('techDetailsToggle')) + '</summary>' +
      '<div style="margin-top:10px;font-size:12.5px;line-height:1.6;">' +
      '<p><strong>Internal Status:</strong> <code>' + escapeHtml(t.status) + '</code> · <strong>SBU:</strong> <code>' + escapeHtml(t.sbuCode) + '</code></p>' +
      (t.aiSummary ? '<p><strong>AI Triage &amp; Confidence:</strong> ' + escapeHtml(t.aiSummary) + '</p>' : '') +
      '<p><strong>Support Time Target (SLA):</strong> ' + escapeHtml(new Date(t.slaResolutionDueAt || t.slaDueAt).toLocaleString()) + '</p>' +
      (detail.aiLogs?.length
        ? '<pre style="background:#24232a;color:#f4f1fa;padding:10px;border-radius:6px;overflow:auto;margin-top:8px;">' +
          escapeHtml(JSON.stringify(detail.aiLogs[0], null, 2)) +
          '</pre>'
        : '') +
      '</div></details>'
    : '';

  box.innerHTML =
    '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:0.75rem;flex-wrap:wrap;">' +
      '<div>' +
        '<span style="font-size:0.84rem;color:var(--text-muted);">' +
          escapeHtml(mod.t('requestNumberLabel') + ': ' + t.ticketNumber) +
          ' • ' +
          escapeHtml(t.categoryName || '') +
        '</span>' +
        '<h2 style="margin-top:0.25rem;">' + escapeHtml(t.title) + '</h2>' +
      '</div>' +
      '<div>' +
        '<span class="badge ' + st.badge + '">' + escapeHtml(st.icon + ' ' + st.label) + '</span>' +
        '<span class="sr-only" data-testid="detail-ticket-status">' + escapeHtml(t.status) + '</span>' +
      '</div>' +
    '</div>' +
    '<div class="lifecycle-box">' +
      stepperHtml +
      '<div class="lifecycle-grid">' +
        '<div><strong>' + escapeHtml(mod.t('whatHappening')) + '</strong>' + escapeHtml(st.happening) + '</div>' +
        '<div><strong>' + escapeHtml(mod.t('whoResponsible')) + '</strong>' + escapeHtml(detail.assigneeName || st.who) + '</div>' +
        '<div><strong>' + escapeHtml(mod.t('yourActionNeeded')) + '</strong>' + escapeHtml(st.action) + '</div>' +
        '<div><strong>' + escapeHtml(mod.t('whatNext')) + '</strong>' + escapeHtml(st.next) + '</div>' +
      '</div>' +
    '</div>' +
    itSummaryHtml +
    '<p style="margin:0.85rem 0;font-size:0.95rem;white-space:pre-wrap;">' + escapeHtml(t.description) + '</p>' +
    (t.aiSuggestedFix
      ? '<div class="ai-box" data-testid="ai-decision-box">' +
          '<strong style="display:block;margin-bottom:6px;">' + escapeHtml(isStaff ? mod.t('aiTriedTitle') : mod.t('aiHelpTitle')) + '</strong>' +
          escapeHtml(t.aiSuggestedFix) +
          '<span class="sr-only"> ' + escapeHtml(t.aiSummary || '') + '</span>' +
        '</div>'
      : '') +
    (t.escalationReason
      ? '<div class="alert-success" style="background:#f5f2fc;border-color:#d8cef0;color:#3f2d6d;"><strong>' +
        (isBn ? 'হস্তান্তরের কারণ: ' : 'Why IT Support is handling this: ') +
        '</strong>' +
        escapeHtml(t.escalationReason) +
        '</div>'
      : '') +
    '<div style="display:flex;flex-wrap:wrap;gap:0.6rem;margin:1rem 0;">' + actionsHtml + '</div>' +
    (isStaff ? '<details><summary>Device diagnostics</summary><button type="button" id="btn-review-ticket-evidence" class="btn-secondary">Review device findings</button>' +
      '<p id="ticket-evidence-message" aria-live="polite"></p><div id="ticket-diagnostic-options"></div></details>' : '') +
    (detail.assigneeName !== undefined
      ? '<p style="font-size:0.88rem;color:var(--muted);">Assigned to ' +
        escapeHtml(detail.assigneeName || (t.assigneeId ? 'Unavailable administrator' : 'No administrator')) +
        (detail.assigneeIsActive === false ? ' (inactive)' : '') +
        '</p>'
      : '') +
    assignmentForm +
    techDetailsHtml +
    '<h3 style="font-size:0.98rem;margin-top:1.35rem;margin-bottom:0.6rem;">' + escapeHtml(mod.t('historyHeading')) + '</h3>' +
    '<div>' +
    detail.events
      .map(
        ev =>
          '<div class="timeline-item">' +
            '<strong>' + escapeHtml(mod.eventLabel(ev.eventType)) + '</strong>' +
            (isStaff ? ' <span style="font-size:11px;color:var(--muted);">(' + escapeHtml(ev.eventType) + ')</span>' : '<span class="sr-only"> ' + escapeHtml(ev.eventType) + '</span>') +
            liveEvidence(ev) +
            (ev.eventType === 'TICKET_REASSIGNED' && ev.metadata?.reason ? '<div>' + escapeHtml(ev.metadata.reason) + '</div>' : '') +
            '<div style="color:var(--text-muted);font-size:0.78rem;">' +
              escapeHtml(ev.actorName || 'AIIT Support') +
              ' • ' +
              new Date(ev.createdAt).toLocaleTimeString() +
            '</div>' +
          '</div>'
      )
      .join('') +
    '</div>';

  renderTicketExtras(detail);

  const assignmentElement = document.getElementById('ticket-assignment-form');
  if (assignmentElement) {
    assignmentElement.onsubmit = async event => {
      event.preventDefault();
      const submit = assignmentElement.querySelector('button');
      if (submit.disabled) return;
      submit.disabled = true;
      try {
        const result = await apiFetch('/api/tickets/' + encodeURIComponent(t.id) + '/assign', {
          method: 'POST',
          body: JSON.stringify({
            assigneeId: document.getElementById('assignment-assignee').value,
            expectedAssigneeId: t.assigneeId,
            expectedRevision: assignment.revision,
            reason: document.getElementById('assignment-reason').value,
          }),
        });
        showFeedback(result.changed ? 'Assignment saved.' : 'Ticket already assigned to this administrator.');
        if (result.changed) await refreshAllData();
      } catch (error) {
        showFeedback(error.message, 'error');
        if (error.status === 409 && selectedTicketId === t.id) {
          const reason = assignmentElement.querySelector('textarea').value;
          await inspectTicket(t.id).catch(() => {});
          if (selectedTicketId === t.id) {
            const refreshedReason = document.getElementById('assignment-reason');
            if (refreshedReason) refreshedReason.value = reason;
          }
        }
      } finally {
        submit.disabled = false;
      }
    };
  }

  let transitionPending = false;
  const requestTransition = async (targetStatus, notes) => apiFetch('/api/tickets/' + encodeURIComponent(t.id) + '/transition', {
    method: 'POST', body: JSON.stringify({
      status: targetStatus, notes, expectedStatus: t.status, expectedUpdatedAt: t.updatedAt,
    }),
  });
  const transitionFailure = async error => {
    if (error.status === 409 && selectedTicketId === t.id) {
      try {
        await inspectTicket(t.id);
        if (selectedTicketId === t.id) {
          showFeedback(isBn ? 'অনুরোধের সর্বশেষ অবস্থা দেখানো হচ্ছে।' : 'The request now shows its latest status.');
        }
        return;
      } catch {
        // Keep the original action error when authoritative details could not be loaded.
      }
    }
    showFeedback(error.message, 'error');
  };
  const bindTransition = (btnId, targetStatus, notesPrompt, successMsg) => {
    const el = document.getElementById(btnId);
    if (!el) return;
    el.onclick = async () => {
      if (transitionPending) return;
      transitionPending = true;
      el.disabled = true;
      try {
        await requestTransition(targetStatus, notesPrompt);
        showFeedback(successMsg);
        await refreshAllData();
      } catch (error) {
        await transitionFailure(error);
      } finally {
        transitionPending = false;
        el.disabled = false;
      }
    };
  };

  for (const [id,operation] of [['btn-lifecycle-approve','approve'],['btn-lifecycle-run','run'],['btn-lifecycle-read','reconcile']]) {
    const button=document.getElementById(id);
    if (!button) continue;
    button.onclick=async()=>{
      button.disabled=true;
      try {
        const response=await apiFetch('/api/tickets/'+encodeURIComponent(t.id)+'/lifecycle',{
          method:'POST',body:JSON.stringify({operation}),
        });
        await inspectTicket(t.id);
        showFeedback(response.state==='running'?'The change is running. Check again for independent verification.':
          response.state==='approved'?'Approval recorded. The scoped change is ready to run.':'The request now shows its latest account checks.');
      } catch(error) {await transitionFailure(error);}
      finally {button.disabled=false;}
    };
  }

  for(const [id,operation] of [['btn-software-run','run'],['btn-software-check','reconcile']]){
    const button=document.getElementById(id);
    if(!button)continue;
    button.onclick=async()=>{
      button.disabled=true;
      try{
        const response=await apiFetch('/api/tickets/'+encodeURIComponent(t.id)+'/socc-software',
          {method:'POST',body:JSON.stringify({operation})});
        await inspectTicket(t.id);
        showFeedback(response.verified?'The software change was verified.':
          response.state?'Waiting for independent package verification.':'IT Support will investigate the software change.');
      }catch(error){await transitionFailure(error);}
      finally{button.disabled=false;}
    };
  }

  const approveLive=document.getElementById('btn-approve-live');
  if (approveLive) approveLive.onclick=async ()=>{
    approveLive.disabled=true;
    try {
      await apiFetch('/api/tickets/'+encodeURIComponent(t.id)+'/socc-approve',{method:'POST',body:'{}'});
      await inspectTicket(t.id);
      showFeedback(isBn?'অনুমোদন নথিভুক্ত হয়েছে।':'Approval recorded. The repair will be checked independently.');
    } catch(error) {await transitionFailure(error);}
    finally {approveLive.disabled=false;}
  };

  bindTransition(
    'btn-confirm-close',
    'CLOSED',
    'User confirmed the problem is solved.',
    isBn ? 'ধন্যবাদ! আপনার অনুরোধটি সম্পন্ন হিসেবে বন্ধ করা হয়েছে।' : 'Glad it is working! Your support request is now complete.'
  );
  bindTransition(
    'btn-reopen-it',
    'REOPENED',
    'Problem is still happening; user asked for IT Support assistance.',
    isBn ? 'আমরা আপনার অনুরোধটি সরাসরি আইটি সাপোর্ট টিমের কাছে পাঠিয়েছি।' : 'We sent your request to IT Support. A team member will help you soon.'
  );
  bindTransition(
    'btn-start-progress',
    'IN_PROGRESS',
    'IT Support specialist started working on this request.',
    isBn ? 'অনুরোধের কাজ শুরু হয়েছে।' : 'Request marked as in progress.'
  );
  bindTransition(
    'btn-it-resolve',
    'RESOLVED_PENDING_CONFIRMATION',
    'IT Support completed the fix; waiting for user confirmation.',
    isBn ? 'সমাধান রেকর্ড করা হয়েছে এবং ব্যবহারকারীর নিশ্চিতকরণের জন্য পাঠানো হয়েছে।' : 'Marked as solved — we asked the user to confirm.'
  );
  bindTransition(
    'btn-cto-resolve',
    'RESOLVED_PENDING_CONFIRMATION',
    'CTO reviewed and authorized resolution.',
    isBn ? 'সিটিও অনুমোদন ও সমাধান সম্পন্ন হয়েছে।' : 'CTO resolution recorded — waiting for user confirmation.'
  );

  const dontUnderstandBtn = document.getElementById('btn-dont-understand');
  if (dontUnderstandBtn) {
    dontUnderstandBtn.onclick = async () => {
      if (transitionPending) return;
      transitionPending = true;
      dontUnderstandBtn.disabled = true;
      try {
        await requestTransition('REOPENED', isBn
          ? 'আমি প্রস্তাবিত ধাপগুলো বুঝতে পারছি না। আইটি সাপোর্টের সাহায্য চাই।'
          : 'I do not understand these steps and would like help from IT Support.');
        showFeedback(isBn ? 'অনুরোধটি আইটি সাপোর্টে পাঠানো হয়েছে।' : 'Your request has been sent to IT Support.');
        await refreshAllData();
      } catch (error) {
        await transitionFailure(error);
      } finally {
        transitionPending = false;
        dontUnderstandBtn.disabled = false;
      }
    };
  }

  const reviewEvidence = document.getElementById('btn-review-ticket-evidence');
  if (reviewEvidence) reviewEvidence.onclick = async () => {
    const message = document.getElementById('ticket-evidence-message');
    const options = document.getElementById('ticket-diagnostic-options');
    const route = '/api/tickets/' + encodeURIComponent(t.id);
    options.replaceChildren();
    reviewEvidence.disabled = true;
    try {
      const { advisory } = await apiFetch(route+'/evidence-advisory',{method:'POST',body:'{}'});
      message.textContent = (advisory.mode === 'GEMINI_VALIDATED' ? 'Gemini advisory: ' : '') + advisory.explanation;
      for (const check of advisory.suggestedDiagnostics || []) {
        const button = document.createElement('button');
        button.className = 'btn-secondary';
        button.type = 'button';
        button.textContent = 'Run read-only check: ' + check.label;
        button.onclick = async () => {
          button.disabled = true;
          try {
            await apiFetch(route+'/diagnostic-check',{method:'POST',body:JSON.stringify({check:check.id})});
            message.textContent = 'Diagnostic requested. Review the findings again after the endpoint reports.';
          } catch (error) {
            message.textContent = error.message;
            button.disabled = false;
          }
        };
        options.append(button);
      }
    } catch (error) {
      message.textContent = error.message;
    } finally {
      reviewEvidence.disabled = false;
    }
  };

  const chatButton = document.getElementById('btn-ask-about-request');
  if (chatButton) chatButton.onclick = () => window.aiitAssistant?.adopt(t);

  const contactItBtn = document.getElementById('btn-contact-it');
  if (contactItBtn) {
    contactItBtn.onclick = async () => {
      if (t.status === 'RESOLVED_PENDING_CONFIRMATION') {
        if (transitionPending) return;
        transitionPending = true;
        contactItBtn.disabled = true;
        try {
          await requestTransition('REOPENED', 'User requested direct contact with IT Support.');
          showFeedback(isBn ? 'আপনার অনুরোধটি সরাসরি আইটি সাপোর্টে পাঠানো হয়েছে।' : 'Your request has been sent directly to IT Support.');
          await refreshAllData();
          return;
        } catch (error) {
          await transitionFailure(error);
          return;
        } finally {
          transitionPending = false;
          contactItBtn.disabled = false;
        }
      }
      const commentBox = document.getElementById('ticket-comment');
      if (commentBox) {
        commentBox.focus();
        if (!commentBox.value) {
          commentBox.value = isBn ? 'হ্যালো আইটি সাপোর্ট, এই বিষয়ে আমার সাহায্য প্রয়োজন: ' : 'Hi IT Support, could someone please help me with this: ';
        }
      }
    };
  }

  const escBtn = document.getElementById('btn-escalate-cto');
  if (escBtn) {
    escBtn.onclick = async () => {
      try {
        await apiFetch('/api/tickets/' + encodeURIComponent(t.id) + '/escalate-cto', {
          method: 'POST',
          body: JSON.stringify({ reason: 'Sent to the CTO by IT Support due to critical office impact or policy requirement.' }),
        });
        showFeedback(isBn ? 'অনুরোধ ' + t.ticketNumber + ' সিটিও পর্যালোচনায় পাঠানো হয়েছে।' : 'Request ' + t.ticketNumber + ' sent to the CTO for review.');
        await refreshAllData();
      } catch (err) {
        showFeedback(err.message, 'error');
      }
    };
  }
}

function updateWorkspaceBreadcrumb(name) {
  const mod = L();
  const isBn = mod?.lang === 'bn';
  const titles = {
    dashboard: mod ? mod.t('navHome') : 'Home',
    tickets: mod ? mod.t('navMyRequests') : 'Requests',
    create: mod ? mod.t('navGetHelp') : 'Get IT Help',
    assistant: mod ? mod.t('navAskAiit') : 'Ask AIIT',
    catalog: mod ? mod.t('navCommonServices') : 'Common Services',
    assets: mod ? mod.t('navMyEquipment') : 'Equipment',
    kb: mod ? mod.t('navHelpSolutions') : 'Help and Solutions',
    notifications: mod ? mod.t('navNotifications') : 'Notifications',
    approvals: mod ? mod.t('navApprovals') : 'Waiting for Approval',
    terminal: mod ? mod.t('navTerminal') : 'Terminal & Automation',
    sla: mod ? mod.t('navReports') : 'Reports',
    cto: mod ? mod.t('navCtoReview') : 'CTO Review',
    audit: mod ? mod.t('navActivityHistory') : 'Activity History',
    profile: mod ? mod.t('navProfile') : 'My Profile',
  };
  document.getElementById('workspace-breadcrumb').textContent = (isBn ? 'মেনু / ' : 'Menu / ') + (titles[name] || name);
}

function onWorkspaceTab(name) {
  updateWorkspaceBreadcrumb(name);
  if (name === 'dashboard') refreshHomeLive();
  if (name === 'assistant') window.aiitAssistant?.open();
  if (name === 'notifications') loadNotifications();
  if (name === 'sla') loadSlaStatus();
  if (name === 'profile') renderProfileTab();
  if (name === 'assets') loadDeviceHealth();
}

async function loadNotifications() {
  const mod = L();
  const isBn = mod?.lang === 'bn';
  const box = document.getElementById('notifications-list');
  box.innerHTML = '<p class="loading-note">' + (isBn ? 'আপডেট লোড হচ্ছে…' : 'Loading your notifications…') + '</p>';
  forgetOverviewReads();
  try {
    const [data, health] = await Promise.all([
      apiFetch('/api/notifications'),
      ['EMPLOYEE', 'IT_ADMIN', 'CTO'].includes(currentUser?.roleName) ? apiFetch('/api/device-health').catch(() => null) : null,
    ]);
    const healthByIncident = new Map((health?.items || []).filter(item => item.incident).map(item => [item.incident.id, item]));
    const healthStatus = {
      ACTIONABLE: isBn ? 'স্টোরেজ কম' : 'Storage is low',
      RECOVERED: isBn ? 'স্টোরেজ স্বাভাবিক হয়েছে' : 'Storage has recovered',
      OFFLINE: isBn ? 'ডিভাইস অফলাইন' : 'Device is offline',
      UNKNOWN: isBn ? 'বর্তমান অবস্থা জানা যায়নি' : 'Current status is unavailable',
      REVOKED: isBn ? 'ডিভাইস আর পরিচালিত নয়' : 'Device is no longer managed',
    };
    const staff = ['IT_ADMIN', 'CTO'].includes(currentUser?.roleName);
    const progress = {
      PENDING: 'AIIT is preparing to investigate.',
      DIAGNOSTICS_RUNNING: 'AIIT is checking the device.',
      AWAITING_ENDPOINT: 'AIIT is waiting for the device to reconnect.',
      IT_REQUIRED: 'AIIT confirmed that low storage may prevent apps from saving files. IT review is required.',
      INCONCLUSIVE: 'AIIT could not confirm a solution. IT should review the device.',
      RECOVERED: 'Recent device checks show storage has recovered.',
    };
    const repairText = {
      AWAITING_APPROVAL: 'An approved cleanup is waiting for independent IT approval.',
      APPROVED: 'The cleanup was approved and will run shortly.',
      QUEUED: 'The approved cleanup is queued for your device.',
      EXECUTING: 'The approved cleanup is running on your device.',
      AWAITING_VERIFICATION: 'The cleanup finished. AIIT is checking that storage has really recovered.',
      PARTIAL_EXECUTION: 'The cleanup finished only partly. AIIT is checking the result.',
      OUTCOME_UNCERTAIN: 'AIIT could not confirm what the cleanup did and is checking the device.',
      RECOVERY_VERIFIED: 'The approved cleanup is complete and AIIT verified that storage is available again.',
      VERIFICATION_FAILED: 'The cleanup ran, but storage is still low. IT will follow up.',
      RECOVERY_INCONCLUSIVE: 'AIIT could not verify the result. IT will follow up.',
      REPAIR_FAILED: 'The cleanup could not be completed. IT will follow up.',
      IT_REQUIRED: 'IT assistance is required to finish fixing this problem.',
      CANCELLED: 'The cleanup was cancelled before it ran.',
      APPROVAL_EXPIRED: 'The cleanup approval expired before it ran.',
    };
    function repairSection(incident) {
      const repair = incident.repair;
      if (!staff) return repair ? '<p>' + escapeHtml(repairText[repair.state] || repair.state) + '</p>' : '';
      const manifest = incident.latestManifest;
      const bytes = value => value == null ? 'unknown' : Number(value).toLocaleString() + ' bytes';
      if (!repair) {
        if (incident.recoveredAt || !incident.candidate) return '';
        return '<div class="repair-panel"><p><strong>Bounded cleanup</strong> (repair.system.cleanup_approved_temp@1.3.0). ' +
          'Removes only files listed in a reviewed manifest, each verified in an agent-only quarantine first: at most 10 files and 1 MiB, each older than 24 hours.</p>' +
          (manifest ? '<p>' + escapeHtml('Latest manifest: ' + (manifest.outcome || manifest.status) + ' · ' + manifest.files + ' file(s) · ' +
            bytes(manifest.bytes) + (manifest.finishedAt ? ' · ' + new Date(manifest.finishedAt).toLocaleString() : '')) + '</p>' +
            (manifest.projection ? '<p>' + escapeHtml('Projected free space after cleanup: ' + bytes(manifest.projection.projectedFreeBytes) +
              (manifest.projection.meetsRecoveryCriterion ? ' (meets the recovery criterion)' : ' (would NOT meet the recovery criterion)')) + '</p>' : '') : '') +
          '<button type="button" class="btn-secondary btn-repair-manifest" data-incident-id="' + escapeHtml(incident.id) + '">Run read-only manifest</button> ' +
          (manifest && manifest.outcome === 'MANIFEST_READY' && manifest.manifestDigest
            ? '<button type="button" class="btn-secondary btn-repair-request" data-incident-id="' + escapeHtml(incident.id) +
              '" data-digest="' + escapeHtml(manifest.manifestDigest) + '">Request approval for this manifest</button>' : '') + '</div>';
      }
      const approval = repair.approval;
      const rows = [
        'State: ' + repair.state,
        'Runbook: ' + repair.commandId + '@' + repair.commandVersion,
        'Manifest: ' + repair.manifestFiles + ' file(s), ' + bytes(repair.manifestBytes) + ' · ' + String(repair.manifestDigest).slice(0, 16) + '…',
        approval ? 'Approval: ' + approval.status + ' · requires ' + approval.requiredRole +
          (approval.expiresAt ? ' · expires ' + new Date(approval.expiresAt).toLocaleString() : '') : 'Approval: not required',
        repair.execution ? 'Execution: ' + repair.execution.outcome + ' · removed ' + repair.execution.removedCount + ' file(s), ' + bytes(repair.execution.freedBytes) : '',
        repair.before ? 'Free space before: ' + bytes(repair.before.freeBytes) : '',
        repair.after ? 'Free space after (independently verified): ' + bytes(repair.after.freeBytes) +
          (repair.after.mountUsedPercent != null ? ' · filesystem ' + repair.after.mountUsedPercent + '% used' : '') : '',
      ].filter(Boolean).map(row => '<li>' + escapeHtml(row) + '</li>').join('');
      const history = (repair.history || []).map(h => '<li>' + escapeHtml(new Date(h.at).toLocaleString() + ' · ' + h.state) + '</li>').join('');
      const pending = approval && approval.status === 'PENDING';
      return '<div class="repair-panel"><ul>' + rows + '</ul>' + (history ? '<details><summary>Repair history</summary><ul>' + history + '</ul></details>' : '') +
        (repair.selfApprovalProhibited && pending ? '<p>You requested this repair, so an independent ' + escapeHtml(approval.requiredRole === 'CTO' ? 'CTO' : 'IT administrator or CTO') +
          ' must approve it. Requesters can never approve their own repairs.</p>' : '') +
        (repair.viewerMayApprove ? '<button type="button" class="btn-secondary btn-repair-decide" data-approval-id="' + escapeHtml(approval.id) +
          '" data-decision="APPROVED">Approve this exact cleanup</button> <button type="button" class="btn-secondary btn-repair-decide" data-approval-id="' +
          escapeHtml(approval.id) + '" data-decision="REJECTED">Reject</button> ' : '') +
        (approval && (pending || (approval.status === 'APPROVED' && ['APPROVED', 'QUEUED'].includes(repair.state)))
          ? '<button type="button" class="btn-secondary btn-repair-revoke" data-approval-id="' + escapeHtml(approval.id) + '">Revoke before it runs</button>' : '') +
        '</div>';
    }
    function details(endpoint) {
      const incident = endpoint.incident;
      const state = progress[incident.investigation] || healthStatus[endpoint.status] || healthStatus.UNKNOWN;
      const findings = staff ? (incident.findings || []).map(row => escapeHtml(row.mount + ' · ' + row.usedPercent + '% used')).join('<br>') : '';
      const candidate = staff && incident.candidate
        ? '<p>' + escapeHtml(incident.candidate.runbookId + '@' + incident.candidate.version + ' · ' + incident.candidate.eligibility) + '</p>'
        : '';
      return '<details class="health-incident" style="margin-top:8px"><summary>' +
        escapeHtml(isBn ? 'ডিভাইসের অবস্থা' : 'Device health') + '</summary><p>' +
        escapeHtml(endpoint.displayName + ' · ' + new Date(incident.openedAt).toLocaleString()) + '</p><p>' +
        escapeHtml(state) + '</p><button type="button" class="btn-secondary btn-health-evidence" data-health-id="' +
        escapeHtml(incident.id) + '">Review device findings</button><p class="health-evidence-result" aria-live="polite"></p>' + (findings ? '<p>' + findings + '</p>' : '') + candidate + repairSection(incident) +
        (staff ? '<p>' + escapeHtml(incident.routing === 'UNIT_QUEUE' ? 'Awaiting assignment in the business-unit queue' :
          incident.routing === 'CTO' ? 'Routed to the CTO' : incident.routing === 'IT_ADMIN' ? 'Routed to IT Support' : 'Routing pending') + '</p>' +
          (incident.acknowledgedAt ? '<p>IT acknowledged this incident.</p>' : incident.routing
            ? '<button type="button" class="btn-secondary btn-health-ack" data-health-id="' + escapeHtml(incident.id) +
              '">Acknowledge review</button>' : '') :
          '<button type="button" class="btn-secondary btn-health-ask">Continue in Ask AIIT</button> ' +
          '<button type="button" class="btn-secondary btn-health-help">Request IT assistance</button>') + '</details>';
    }
    box.innerHTML =
      data.items
        .map(n => {
          const isRead = Boolean(n.readAt);
          const ownNotif = currentUser && n.recipientId === currentUser.id;
          const repairKey = n.id.startsWith('repair-') ? [...healthByIncident.keys()].find(id => n.id.includes('-' + id + '-')) : undefined;
          const endpoint = ownNotif ? healthByIncident.get(repairKey || n.id.replace(/^health-it-/, '')) : undefined;
          return (
            '<article class="activity-row" style="align-items:flex-start;">' +
              '<div>' +
                '<strong>' + escapeHtml(n.subject) + '</strong>' +
                '<p style="white-space:pre-wrap;font-size:13.5px;margin:8px 0;color:var(--ink);">' + escapeHtml(n.body) + '</p>' +
                (n.errorDetails === 'SMTP_OUTCOME_UNKNOWN'
                  ? '<small style="display:block;color:var(--muted);">' +
                    escapeHtml(isBn ? 'ইমেইল পৌঁছেছে কি না নিশ্চিত নয়। আপডেটটি এখানে আছে।'
                      : 'Email delivery could not be confirmed. This update is available here.') + '</small>'
                  : '') +
                '<small style="color:var(--muted);">' + escapeHtml(new Date(n.createdAt).toLocaleString()) + '</small>' +
                (endpoint ? details(endpoint) : '') +
                (ownNotif && n.ticketId
                  ? '<div><button type="button" class="btn-secondary btn-open-notice" data-ticket-id="' + escapeHtml(n.ticketId) + '">' +
                    escapeHtml(isBn ? 'অনুরোধটি খুলুন' : 'Open support request') + '</button></div>'
                  : '') +
              '</div>' +
              '<div style="display:flex;flex-direction:column;align-items:flex-end;gap:6px;">' +
                '<span class="badge ' + (isRead ? 'badge-resolved' : 'badge-status') + '">' +
                  escapeHtml(isRead ? mod.t('readBadge') : mod.t('newBadge')) +
                '</span>' +
                (!isRead && ownNotif
                  ? '<button type="button" class="btn-secondary btn-mark-read" data-notif-id="' + escapeHtml(n.id) + '" style="padding:5px 10px;min-height:34px;font-size:12px;">' +
                    escapeHtml(mod.t('markReadBtn')) +
                    '</button>'
                  : '') +
              '</div>' +
            '</article>'
          );
        })
        .join('') || '<div class="empty-state">' + escapeHtml(mod ? mod.t('notifEmpty') : 'You have no notifications right now.') + '</div>';

    if (staff && healthByIncident.size) {
      const incidents = [...healthByIncident.values()];
      const open = incidents.filter(endpoint => !endpoint.incident.recoveredAt).length;
      const list = incidents.map(details).join('');
      box.insertAdjacentHTML('beforeend', '<section aria-label="Device health incidents"><h3>Device health incidents</h3><p>' +
        escapeHtml(String(open) + ' open') + '</p>' + list + '</section>');
    }
    const repairAction = (selector, run) => box.querySelectorAll(selector).forEach(button => {
      button.onclick = async () => {
        button.disabled = true;
        try {
          if (await run(button) !== false) await loadNotifications();
          else button.disabled = false;
        } catch (error) {
          showFeedback(error.message, 'error');
          button.disabled = false;
        }
      };
    });
    repairAction('.btn-repair-manifest', button => apiFetch('/api/terminal/incidents/' + encodeURIComponent(button.dataset.incidentId) +
      '/cleanup-manifest', { method: 'POST', body: '{}' }));
    repairAction('.btn-repair-request', button => {
      const justification = window.prompt('Why should this exact cleanup run? An independent approver will review it.');
      if (!justification) return false;
      return apiFetch('/api/terminal/incidents/' + encodeURIComponent(button.dataset.incidentId) + '/repair-request',
        { method: 'POST', body: JSON.stringify({ manifestDigest: button.dataset.digest, justification }) });
    });
    repairAction('.btn-repair-decide', button => {
      const decisionNotes = window.prompt(button.dataset.decision === 'APPROVED'
        ? 'Confirm you reviewed the device, incident, manifest and limits. Rationale:' : 'Reason for rejecting:');
      if (!decisionNotes) return false;
      return apiFetch('/api/approvals/' + encodeURIComponent(button.dataset.approvalId) + '/decide',
        { method: 'POST', body: JSON.stringify({ decision: button.dataset.decision, decisionNotes }) });
    });
    repairAction('.btn-repair-revoke', button => {
      const reason = window.prompt('Reason for revoking this repair before it runs:');
      if (!reason) return false;
      return apiFetch('/api/approvals/' + encodeURIComponent(button.dataset.approvalId) + '/revoke', { method: 'POST', body: JSON.stringify({ reason }) });
    });
    box.querySelectorAll('.btn-health-evidence').forEach(button => {
      button.onclick = async () => {
        button.disabled = true;
        const result = button.parentElement.querySelector('.health-evidence-result');
        try {
          const {advisory} = await apiFetch('/api/device-health/' + encodeURIComponent(button.dataset.healthId) +
            '/evidence-advisory', {method:'POST',body:'{}'});
          result.textContent = (advisory.mode === 'GEMINI_VALIDATED' ? 'Gemini advisory: ' : '') + advisory.explanation;
          if (advisory.recommendation?.uncertainty === 'RECLAIMABLE_DATA_UNVERIFIED') {
            result.textContent += ' The amount of safely reclaimable data still needs verification.';
          }
        } catch {
          result.textContent = 'Device findings are temporarily unavailable.';
        } finally {
          button.disabled = false;
        }
      };
    });
    box.querySelectorAll('.btn-health-ack').forEach(button => {
      button.onclick = async () => {
        button.disabled = true;
        try {
          await apiFetch('/api/device-health/' + encodeURIComponent(button.dataset.healthId) + '/acknowledge', { method:'POST', body:'{}' });
          await loadNotifications();
        } catch (error) {
          showFeedback(error.message, 'error');
          button.disabled = false;
        }
      };
    });
    box.querySelectorAll('.btn-health-ask').forEach(button => {
      button.onclick = () => window.aiitAssistant?.draftStorageHelp();
    });
    box.querySelectorAll('.btn-health-help').forEach(button => {
      button.onclick = () => {
        if (window.aiitAssistant?.draftStorageHelp) window.aiitAssistant.draftStorageHelp(true);
        else switchTab('create');
      };
    });
    box.querySelectorAll('.btn-open-notice').forEach(button => {
      button.onclick = () => {
        switchTab('tickets');
        inspectTicket(button.dataset.ticketId).catch(error => showFeedback(error.message, 'error'));
      };
    });
    box.querySelectorAll('.btn-mark-read').forEach(btn => {
      btn.onclick = async () => {
        try {
          await apiFetch('/api/notifications/' + encodeURIComponent(btn.getAttribute('data-notif-id')) + '/read', { method: 'POST', body: '{}' });
          await loadNotifications();
        } catch (err) {
          showFeedback(err.message, 'error');
        }
      };
    });
  } catch (error) {
    box.innerHTML = '<div class="alert-error">' + escapeHtml(error.message) + '</div>';
  }
}

async function renderRichAssetsTab() {
  const mod = L();
  const isBn = mod?.lang === 'bn';
  const box = document.getElementById('assets-container');
  const actionsBar = document.getElementById('assets-quick-actions');

  if (currentUser.roleName === 'CUSTOMER') {
    actionsBar.innerHTML = '';
    box.innerHTML = '<p class="empty-state">' + escapeHtml(isBn ? 'গ্রাহকের অ্যাকাউন্টে অফিসের সরঞ্জাম দেখানো হয় না। সাহায্য লাগলে আইটি সহায়তা নিন।' : 'This account has no office equipment. You can still ask IT Support for help.') + '</p>';
    return;
  }

  if (currentUser.roleName === 'EMPLOYEE') {
    actionsBar.innerHTML =
      '<button type="button" class="btn-primary" id="btn-req-new-equip">' + escapeHtml(mod.t('reqNewEquipBtn')) + '</button>' +
      '<button type="button" class="btn-secondary" id="btn-ret-equip">' + escapeHtml(mod.t('returnEquipBtn')) + '</button>' +
      '<button type="button" class="btn-secondary" id="btn-dmg-equip">' + escapeHtml(mod.t('reportDamagedBtn')) + '</button>';
    document.getElementById('btn-req-new-equip').onclick = () => applyShortcutToForm('request-equipment');
    document.getElementById('btn-ret-equip').onclick = () => applyShortcutToForm('return-equipment');
    document.getElementById('btn-dmg-equip').onclick = () => applyShortcutToForm('computer');
  } else {
    actionsBar.innerHTML = '';
  }

  const data = await apiFetch('/api/assets');
  if (!data.items.length) {
    box.innerHTML = '<p class="empty-state">' + escapeHtml(isBn ? 'এখানে দেখানোর মতো কোনো সরঞ্জাম নেই।' : 'There is no equipment to show here yet.') + '</p>';
    return;
  }

  const mapAssetStatus = s => {
    if (s === 'ASSIGNED') return isBn ? 'ব্যবহারে বরাদ্দ' : 'Assigned';
    if (s === 'AVAILABLE') return isBn ? 'স্টকে উপলব্ধ' : 'Available in Stock';
    if (s === 'HANDOVER_PENDING_ACK') return isBn ? 'প্রাপ্তি নিশ্চিতকরণের অপেক্ষায়' : 'Waiting for Receipt Confirmation';
    if (s === 'TAKEOVER_PENDING_ACK') return isBn ? 'ফেরত প্রক্রিয়াধীন' : 'Return in Progress';
    if (s === 'MAINTENANCE') return isBn ? 'রক্ষণাবেক্ষণে' : 'In Maintenance';
    if (s === 'RETIRED') return isBn ? 'বাতিলকৃত' : 'Retired';
    return s;
  };

  box.innerHTML =
    '<table><thead><tr>' +
      '<th>' + (isBn ? 'সরঞ্জাম কোড' : 'Equipment Tag') + '</th>' +
      '<th>' + (isBn ? 'মডেল ও ধরন' : 'Equipment Details') + '</th>' +
      '<th>' + (isBn ? 'সিরিয়াল নম্বর' : 'Serial Number') + '</th>' +
      '<th>' + (isBn ? 'বর্তমান অবস্থা' : 'Equipment Status') + '</th>' +
      '<th>' + (isBn ? 'প্রাপ্তির অবস্থা' : 'Receipt Confirmation') + '</th>' +
      '<th>' + (isBn ? 'করণীয়' : 'Action') + '</th>' +
    '</tr></thead><tbody>' +
    data.items
      .map(
        a =>
          '<tr>' +
            '<td><strong>' + escapeHtml(a.assetTag) + '</strong></td>' +
            '<td>' + escapeHtml((a.category ? a.category + ' — ' : '') + a.modelName) + '</td>' +
            '<td>' + escapeHtml(a.serialNumber) + '</td>' +
            '<td><span class="badge badge-status">' + escapeHtml(mapAssetStatus(a.status)) + '</span></td>' +
            '<td>' +
              (a.handoverAckStatus === 'ACKNOWLEDGED'
                ? '<span class="badge badge-resolved">' + escapeHtml(mod.t('confirmedBadge')) + '<span class="sr-only"> ACKNOWLEDGED</span></span>'
                : escapeHtml(a.handoverAckStatus === 'PENDING_EMPLOYEE_ACK' ? mod.t('pendingConfirmBadge') : a.handoverAckStatus)) +
            '</td>' +
            '<td>' +
              (a.handoverAckStatus === 'PENDING_EMPLOYEE_ACK'
                ? '<button class="btn-success btn-ack-asset" data-id="' + escapeHtml(a.id) + '" type="button">' +
                  escapeHtml(mod.t('confirmReceivedBtn')) +
                  '<span class="sr-only"> Acknowledge Custody</span></button>'
                : a.handoverAckStatus === 'ACKNOWLEDGED'
                  ? escapeHtml(isBn ? 'নিশ্চিতকৃত' : 'Confirmed')
                  : escapeHtml(isBn ? 'প্রযোজ্য নয়' : 'No action needed')) +
            '</td>' +
          '</tr>'
      )
      .join('') +
    '</tbody></table>';

  if (currentUser.roleName === 'IT_ADMIN') {
    box.insertAdjacentHTML(
      'beforeend',
      '<details class="tech-disclosure" style="margin-top:20px"><summary>' +
        (isBn ? 'নতুন সরঞ্জাম নিবন্ধন বা অবস্থা পরিবর্তন (আইটি সাপোর্ট)' : 'Register New Equipment or Update Equipment Status (IT Support)') +
        '</summary>' +
        '<form id="asset-register-form" class="card" style="margin-top:12px">' +
        '<h3>' + (isBn ? 'নতুন সরঞ্জাম যোগ করুন' : 'Add Equipment to Inventory') + '</h3>' +
        '<div class="catalog-grid" style="margin-top:10px;">' +
        '<input name="assetTag" required aria-label="Equipment tag" placeholder="Equipment tag (e.g. ASSET-500)" />' +
        '<input name="serialNumber" required aria-label="Serial number" placeholder="Serial number" />' +
        '<input name="category" required aria-label="Equipment type" placeholder="Type (Laptop, Monitor...)" />' +
        '<input name="modelName" required aria-label="Model name" placeholder="Model name" />' +
        '<input name="location" aria-label="Office or floor location" placeholder="Office / Floor location" />' +
        '</div>' +
        '<button class="btn-primary" type="submit" style="margin-top:12px;">' + (isBn ? 'সরঞ্জাম নিবন্ধন করুন' : 'Register Equipment') + '</button></form>' +
        '<form id="asset-lifecycle-form" class="card" style="margin-top:12px">' +
        '<h3>' + (isBn ? 'সরঞ্জাম হস্তান্তর, ফেরত বা রক্ষণাবেক্ষণ' : 'Assign, Hand Over, Return, or Maintain Equipment') + '</h3>' +
        '<div class="catalog-grid" style="margin-top:10px;">' +
        '<select name="assetId" required aria-label="Equipment">' +
        data.items.map(asset => '<option value="' + escapeHtml(asset.id) + '">' + escapeHtml(asset.assetTag) + ' — ' + escapeHtml(asset.modelName) + '</option>').join('') +
        '</select>' +
        '<select name="action" required aria-label="Change to make">' +
        '<option value="assign">Assign to Employee</option>' +
        '<option value="reassign">Reassign to Another Employee</option>' +
        '<option value="handover">Prepare Equipment Handover</option>' +
        '<option value="takeover">Start Equipment Return</option>' +
        '<option value="return">Complete Return to Stock</option>' +
        '<option value="maintenance">Send to Maintenance</option>' +
        '<option value="retire">Retire Equipment</option>' +
        '</select>' +
        '<input name="assigneeId" aria-label="Employee ID" placeholder="Employee ID (when assigning)" />' +
        '<input name="notes" aria-label="Short note" placeholder="Short note" />' +
        '</div>' +
        '<button class="btn-secondary" type="submit" style="margin-top:12px;">' + (isBn ? 'পরিবর্তন সংরক্ষণ করুন' : 'Update Equipment Status') + '</button></form></details>'
    );

    const registerForm = box.querySelector('#asset-register-form');
    registerForm.onsubmit = async event => {
      event.preventDefault();
      const form = new FormData(registerForm);
      try {
        await apiFetch('/api/assets', {
          method: 'POST',
          body: JSON.stringify({
            assetTag: form.get('assetTag'),
            serialNumber: form.get('serialNumber'),
            category: form.get('category'),
            modelName: form.get('modelName'),
            location: form.get('location'),
            sbuId: currentUser.sbuId,
          }),
        });
        showFeedback(isBn ? 'নতুন সরঞ্জাম যুক্ত হয়েছে।' : 'Equipment added to inventory.');
        await loadAssetsTab();
      } catch (error) {
        showFeedback(error.message, 'error');
      }
    };

    const lifecycleForm = box.querySelector('#asset-lifecycle-form');
    lifecycleForm.onsubmit = async event => {
      event.preventDefault();
      const form = new FormData(lifecycleForm);
      try {
        await apiFetch('/api/assets/' + encodeURIComponent(form.get('assetId')) + '/lifecycle', {
          method: 'POST',
          body: JSON.stringify({ action: form.get('action'), assigneeId: form.get('assigneeId'), notes: form.get('notes') }),
        });
        showFeedback(isBn ? 'সরঞ্জামের অবস্থা হালনাগাদ হয়েছে।' : 'Equipment status updated.');
        await loadAssetsTab();
      } catch (error) {
        showFeedback(error.message, 'error');
      }
    };
  }

  box.querySelectorAll('.btn-ack-asset').forEach(btn => {
    btn.onclick = async () => {
      try {
        await apiFetch('/api/assets/' + encodeURIComponent(btn.getAttribute('data-id')) + '/acknowledge', { method: 'POST' });
        showFeedback(isBn ? 'সরঞ্জাম প্রাপ্তি সফলভাবে নিশ্চিত হয়েছে।' : 'Confirmed! Equipment receipt has been recorded.');
        await loadAssetsTab();
      } catch (error) {
        showFeedback(error.message, 'error');
      }
    };
  });
}

async function renderRichApprovalsTab() {
  const mod = L();
  const isBn = mod?.lang === 'bn';
  const data = await apiFetch('/api/approvals');
  const box = document.getElementById('approvals-container');
  if (!data.items.length) {
    box.innerHTML = '<p class="empty-state">' + (isBn ? 'এই মুহূর্তে অনুমোদনের জন্য কোনো অনুরোধ অপেক্ষমাণ নেই।' : 'No approval requests are waiting for review.') + '</p>';
    return;
  }

  box.innerHTML =
    '<table><thead><tr>' +
      '<th>' + (isBn ? 'অনুরোধ নম্বর' : 'Request Number') + '</th>' +
      '<th>' + (isBn ? 'অনুমোদনের বিষয়' : 'What Needs Approval') + '</th>' +
      '<th>' + (isBn ? 'অনুমোদনকারী' : 'Approver Role') + '</th>' +
      '<th>' + (isBn ? 'কারণ' : 'Reason') + '</th>' +
      '<th>' + (isBn ? 'অবস্থা' : 'Status') + '</th>' +
      '<th>' + (isBn ? 'সিদ্ধান্ত' : 'Decision') + '</th>' +
    '</tr></thead><tbody>' +
    data.items
      .map(
        a =>
          '<tr>' +
            '<td><strong>' + escapeHtml(a.ticketNumber) + '</strong></td>' +
            '<td>' +
              '<strong>' + escapeHtml(a.actionType.replaceAll('_', ' ')) + '</strong>' +
              '<span class="sr-only"> ' + escapeHtml(a.actionType) + '</span>' +
              (a.execution
                ? '<p style="font-size:12px;margin-top:4px;">Fictional target ' +
                  escapeHtml(a.actionParams.targetId) +
                  ' · Requester ' +
                  escapeHtml(a.actionParams.requesterId) +
                  ' · SBU ' +
                  escapeHtml(a.actionParams.sbuId) +
                  '</p><details class="tech-disclosure"><summary>Technical Parameters</summary><pre style="font-size:11px;">' +
                  escapeHtml(JSON.stringify(a.actionParams, null, 2)) +
                  '</pre></details>'
                : '') +
            '</td>' +
            '<td><span class="badge badge-status">' + escapeHtml(a.requiredRole === 'CTO' ? 'CTO' : 'IT Support') + '<span class="sr-only"> ' + escapeHtml(a.requiredRole) + '</span></span></td>' +
            '<td>' + escapeHtml(a.justification) + '</td>' +
            '<td>' +
              escapeHtml(a.status) +
              (a.execution ? '<p style="font-size:12px;color:var(--muted);">Execution ' + escapeHtml(a.execution.state) + '</p>' : '') +
            '</td>' +
            '<td>' +
              (a.status === 'PENDING' &&
              (!['SYNTHETIC_ACCOUNT_UNLOCK', 'SYNTHETIC_MAILBOX_PROVISION'].includes(a.actionType) ||
                (a.execution?.state === 'AWAITING_APPROVAL' &&
                  (!a.actionParams?.authorizedReviewerId || a.actionParams.authorizedReviewerId === currentUser.id))) &&
              (a.requiredRole === currentUser.roleName || currentUser.roleName === 'CTO')
                ? '<button class="btn-success btn-decide" data-id="' +
                  escapeHtml(a.id) +
                  '" data-binding-digest="' +
                  escapeHtml(a.execution ? a.actionParamsHash : '') +
                  '" data-action-params="' +
                  escapeHtml(JSON.stringify(a.actionParams || {})) +
                  '" data-expected-version="' +
                  escapeHtml(String(a.expectedVersion || 0)) +
                  '" data-decision="APPROVED" type="button">Approve</button> ' +
                  '<button class="btn-danger btn-decide" data-id="' +
                  escapeHtml(a.id) +
                  '" data-binding-digest="' +
                  escapeHtml(a.execution ? a.actionParamsHash : '') +
                  '" data-action-params="' +
                  escapeHtml(JSON.stringify(a.actionParams || {})) +
                  '" data-expected-version="' +
                  escapeHtml(String(a.expectedVersion || 0)) +
                  '" data-decision="REJECTED" type="button">Reject</button>'
                : escapeHtml(a.decisionNotes || '')) +
            '</td>' +
          '</tr>'
      )
      .join('') +
    '</tbody></table>';

  box.querySelectorAll('.btn-decide').forEach(btn => {
    btn.onclick = async () => {
      try {
        if (document.getElementById('approval-reason').value.trim().length < 5) {
          throw new Error(isBn ? 'অনুগ্রহ করে সিদ্ধান্তের কারণ লিখুন (কমপক্ষে ৫ অক্ষর)।' : 'Please write a short reason (at least 5 characters) for your decision.');
        }
        await apiFetch('/api/approvals/' + encodeURIComponent(btn.getAttribute('data-id')) + '/decide', {
          method: 'POST',
          body: JSON.stringify({
            decision: btn.getAttribute('data-decision'),
            decisionNotes: document.getElementById('approval-reason').value.trim(),
            ...(btn.dataset.bindingDigest
              ? { bindingDigest: btn.dataset.bindingDigest }
              : { actionParams: btn.dataset.actionParams ? JSON.parse(btn.dataset.actionParams) : null }),
            expectedVersion: Number(btn.dataset.expectedVersion || 0),
          }),
        });
        showFeedback(isBn ? 'অনুমোদনের সিদ্ধান্ত সংরক্ষিত হয়েছে।' : 'Approval decision saved.');
        await loadApprovalsTab();
      } catch (err) {
        showFeedback(err.message, 'error');
      }
    };
  });
}

async function renderRichSlaAndReports() {
  const isBn = L()?.lang === 'bn';
  const [sla, report] = await Promise.all([apiFetch('/api/sla/status'), apiFetch('/api/reports/summary')]);
  document.getElementById('sla-status-container').innerHTML =
    '<div class="catalog-grid">' +
      '<div class="metric-card"><div class="metric-label">' + (isBn ? 'প্রাথমিক সাড়ায় বিলম্ব' : 'First-Reply Target Missed') + '</div><div class="metric-value">' + sla.summary.responseBreaches + '</div></div>' +
      '<div class="metric-card"><div class="metric-label">' + (isBn ? 'সমাধানে নির্ধারিত সময়ের বেশি লাগছে' : 'Support Taking Longer Than Expected') + '</div><div class="metric-value">' + sla.summary.resolutionBreaches + '</div></div>' +
      '<div class="metric-card"><div class="metric-label">' + (isBn ? 'সিটিও পর্যালোচনায় পাঠানো' : 'Sent to CTO for Review') + '</div><div class="metric-value">' + sla.summary.escalated + '</div></div>' +
    '</div>' +
    (sla.items
      .filter(item => item.responseBreached || item.resolutionBreached)
      .map(
        item =>
          '<div class="activity-row"><div><strong>' +
          escapeHtml(item.ticketNumber) +
          '</strong><p>' +
          escapeHtml(L().statusInfo(item.status).label) +
          '</p></div><span class="badge badge-cto">' +
          escapeHtml(item.resolutionBreached ? 'Support Taking Longer Than Expected' : 'First Reply Delayed') +
          '</span></div>'
      )
      .join('') || '<p class="empty-state">' + (isBn ? 'নির্ধারিত সময় অতিক্রম করা কোনো অনুরোধ নেই।' : 'All open requests are within their support time targets.') + '</p>');

  document.getElementById('reports-container').innerHTML =
    '<h3 style="margin-bottom:12px;">' + (isBn ? 'সাপোর্ট ও সরঞ্জাম প্রতিবেদন' : 'Support & Equipment Summary Report') + '</h3>' +
    '<div class="catalog-grid">' +
      '<div class="metric-card"><div class="metric-label">' + (isBn ? 'চলমান অনুরোধ' : 'Open Support Requests') + '</div><div class="metric-value">' + report.openTickets + '</div></div>' +
      '<div class="metric-card"><div class="metric-label">' + (isBn ? 'বিলম্বিত অনুরোধ' : 'Delayed Requests') + '</div><div class="metric-value">' + report.slaBreaches + '</div></div>' +
      '<div class="metric-card"><div class="metric-label">' + (isBn ? 'অনুমোদনের অপেক্ষায়' : 'Waiting for Approval') + '</div><div class="metric-value">' + report.pendingApprovals + '</div></div>' +
      (report.requesterFeedback ? '<div class="metric-card"><div class="metric-label">' + (isBn ? 'অনুরোধকারী সমাধান নিশ্চিত করেছেন' : 'Requests confirmed resolved by requester') + '</div><div class="metric-value">' + escapeHtml(String(report.requesterFeedback.confirmed)) + '</div></div>' +
      '<div class="metric-card"><div class="metric-label">' + (isBn ? 'অনুরোধকারী পুনরায় খুলেছেন' : 'Requests reopened by requester') + '</div><div class="metric-value">' + escapeHtml(String(report.requesterFeedback.reopened)) + '</div></div>' : '') +
      '<div class="metric-card"><div class="metric-label">' + (isBn ? 'বরাদ্দকৃত সরঞ্জাম' : 'Assigned Office Equipment') + '</div><div class="metric-value">' + report.assignedAssets + ' / ' + report.assetTotal + '</div></div>' +
    '</div>';
}

async function renderRichCtoDashboard() {
  const ctoBox = document.getElementById('cto-escalation-container');
  const execSummary = document.getElementById('cto-executive-summary');
  if (!ctoBox || !currentUser || !['IT_ADMIN', 'CTO'].includes(currentUser.roleName)) return;
  const isBn = L()?.lang === 'bn';

  const [escData, report, summary] = await Promise.all([
    apiFetch('/api/tickets?status=ESCALATED_TO_CTO&pageSize=100'),
    overviewGet('/api/reports/summary').catch(() => null),
    Promise.resolve(lastSummary || apiFetch('/api/analytics/summary').catch(() => null)),
  ]);

  // The CTO sees the full picture on the executive overview; here only the figures behind these decisions.
  if (execSummary && report && currentUser.roleName === 'CTO') {
    execSummary.innerHTML = '<div class="grid-metrics">' +
      '<div class="metric-card"><div class="metric-label">' + (isBn ? 'সিটিওর মনোযোগ প্রয়োজন' : 'Requiring CTO attention') + '</div><div class="metric-value">' + report.escalatedTickets + '</div></div>' +
      '<div class="metric-card"><div class="metric-label">' + (isBn ? 'অনুমোদনের অপেক্ষায়' : 'Waiting for approval') + '</div><div class="metric-value">' + report.pendingApprovals + '</div></div>' +
      '<div class="metric-card"><div class="metric-label">' + (isBn ? 'সময়সীমা পেরিয়েছে' : 'Past support target') + '</div><div class="metric-value">' + report.slaBreaches + '</div></div>' +
    '</div>';
  }
  if (execSummary && report && summary && currentUser.roleName !== 'CTO') {
    const sbuEntries = Object.entries(summary.bySbu || {});
    const closedOrAwaitingConfirmation = summary.aiResolvedPendingConfirmation + (summary.byStatus?.CLOSED || 0);
    const attribution = report.resolutionAttribution;
    const attributionLabels = isBn
      ? ['AIIT-এর সহায়তায়', 'আইটি কর্মীদের সমাধান', 'সিটিওর সমাধান', 'সমাধানকারী অজানা']
      : ['AIIT-assisted resolutions', 'IT resolutions', 'CTO resolutions', 'Unattributed resolutions'];
    execSummary.innerHTML =
      '<div class="grid-metrics">' +
        '<div class="metric-card"><div class="metric-label">' + (isBn ? 'মোট অনুরোধ' : 'Total Support Requests') + '</div><div class="metric-value">' + report.ticketTotal + '</div></div>' +
        '<div class="metric-card"><div class="metric-label">' + (isBn ? 'সিটিওর মনোযোগ প্রয়োজন' : 'Requiring CTO Attention') + '</div><div class="metric-value" style="color:var(--critical);">' + report.escalatedTickets + '</div></div>' +
        '<div class="metric-card"><div class="metric-label">' + (isBn ? 'অনুমোদনের অপেক্ষায়' : 'Waiting for Approval') + '</div><div class="metric-value">' + report.pendingApprovals + '</div></div>' +
        '<div class="metric-card"><div class="metric-label">' + (isBn ? 'বিলম্বিত অনুরোধ' : 'Delayed Requests') + '</div><div class="metric-value">' + report.slaBreaches + '</div></div>' +
        '<div class="metric-card"><div class="metric-label">' + (isBn ? 'ব্যবহৃত অফিস সরঞ্জাম' : 'Equipment Assigned') + '</div><div class="metric-value">' + report.assignedAssets + ' / ' + report.assetTotal + '</div></div>' +
        '<div class="metric-card"><div class="metric-label">' + (isBn ? 'বন্ধ বা নিশ্চিতকরণের অপেক্ষায়' : 'Closed or Awaiting Confirmation') + '</div><div class="metric-value">' + closedOrAwaitingConfirmation + '</div></div>' +
        (attribution ? ['aiit','it','cto','unattributed'].map((key,index) =>
          '<div class="metric-card"><div class="metric-label">' + attributionLabels[index] +
          '</div><div class="metric-value">' + attribution[key] + '</div></div>').join('') : '') +
      '</div>' +
      (sbuEntries.length
        ? '<div class="card" style="background:#faf9fc;"><h3>' + (isBn ? 'বিভাগভিত্তিক (SBU) অনুরোধের সংখ্যা' : 'Requests by Office Division (SBU)') + '</h3>' +
          '<div class="queue-pills" style="margin-top:10px;">' +
          sbuEntries.map(([code, cnt]) => '<span class="badge badge-status">' + escapeHtml(code + ': ' + cnt) + '</span>').join('') +
          '</div></div>'
        : '');
  }

  const escalated = escData.items || [];
  if (escalated.length === 0) {
    ctoBox.innerHTML = '<p class="empty-state">' + (isBn ? 'বর্তমানে সিটিওর পর্যালোচনার জন্য কোনো জরুরি সমস্যা নেই।' : 'No critical problems are waiting for CTO review right now.') + '</p>';
    return;
  }

  const impactExplanation = t => {
    if (t.severity === 'CRITICAL') {
      return isBn ? 'উচ্চ ব্যবসায়িক প্রভাব — অফিস বা বিভাগের কাজ ব্যাহত হতে পারে' : 'High business impact — department or office work may be blocked';
    }
    return isBn ? 'নীতিগত বা ব্যবস্থাপনা পর্যায়ের অনুমোদন প্রয়োজন' : 'Requires leadership review or policy sign-off';
  };

  ctoBox.innerHTML =
    '<table><thead><tr>' +
      '<th>' + (isBn ? 'অনুরোধ নম্বর' : 'Request') + '</th>' +
      '<th>' + (isBn ? 'বিভাগ' : 'Division') + '</th>' +
      '<th>' + (isBn ? 'জরুরি মাত্রা' : 'Urgency') + '</th>' +
      '<th>' + (isBn ? 'সমস্যা' : 'Problem') + '</th>' +
      '<th>' + (isBn ? 'ব্যবসায়িক প্রভাব ও কারণ' : 'Business Impact & Reason') + '</th>' +
    '</tr></thead><tbody>' +
    escalated
      .map(
        t =>
          '<tr data-testid="cto-escalated-row">' +
            '<td><strong>' + escapeHtml(t.ticketNumber) + '</strong></td>' +
            '<td>' + escapeHtml(t.sbuCode) + '</td>' +
            '<td><span class="badge badge-cto">' + escapeHtml(L().t('sev_' + t.severity)) + '</span></td>' +
            '<td>' + escapeHtml(t.title) + '</td>' +
            '<td><strong>' + escapeHtml(impactExplanation(t)) + '</strong><br><span style="color:var(--muted);">' + escapeHtml(t.escalationReason || '') + '</span></td>' +
          '</tr>'
      )
      .join('') +
    '</tbody></table>';
}

function renderProfileTab() {
  const box = document.getElementById('profile-details-box');
  if (!box || !currentUser || !L()) return;
  const mod = L();
  const friendlyRole = mod.t('role_' + currentUser.roleName);
  box.innerHTML =
    '<div class="it-context-grid" style="grid-template-columns:repeat(auto-fit,minmax(220px,1fr));">' +
      '<div><strong>' + escapeHtml(mod.t('profileName')) + '</strong><br>' + escapeHtml(currentUser.displayName) + '</div>' +
      '<div><strong>' + escapeHtml(mod.t('profileEmail')) + '</strong><br>' + escapeHtml(currentUser.email) + '</div>' +
      '<div><strong>' + escapeHtml(mod.t('profileRole')) + '</strong><br>' + escapeHtml(friendlyRole) + '</div>' +
      '<div><strong>' + escapeHtml(mod.t('profileDivision')) + '</strong><br>' + escapeHtml(currentUser.sbuCode) + '</div>' +
    '</div>' +
    '<div class="form-group" style="margin-top:18px;max-width:300px;">' +
      '<label for="profile-lang-select">' + escapeHtml(mod.t('profileLangPref')) + '</label>' +
      '<select id="profile-lang-select">' +
        '<option value="en"' + (mod.lang === 'en' ? ' selected' : '') + '>English</option>' +
        '<option value="bn"' + (mod.lang === 'bn' ? ' selected' : '') + '>বাংলা (Bangla)</option>' +
      '</select>' +
    '</div>' +
    '<div class="lifecycle-box" style="margin-top:18px;">' +
      '<strong>' + escapeHtml(mod.t('profileNeedDirectHelp')) + '</strong>' +
      '<p style="margin-top:6px;font-size:13.5px;">' + escapeHtml(mod.t('profileDirectHelpDesc')) + '</p>' +
      '<button type="button" class="btn-primary" id="profile-get-help-btn" style="margin-top:12px;">' + escapeHtml(mod.t('quickGetHelp')) + '</button>' +
    '</div>';

  document.getElementById('profile-lang-select').onchange = e => {
    mod.setLang(e.target.value);
    saveNotificationLanguage(mod.lang);
    applyTranslationsAndRoleChrome();
    refreshAllData().catch(() => {});
    renderProfileTab();
  };
  document.getElementById('profile-get-help-btn').onclick = () => switchTab('create');
}

async function refreshAttachmentList(ticketId) {
  const box = document.getElementById('attachment-list-' + ticketId);
  if (!box) return;
  const mod = L();
  try {
    const data = await apiFetch('/api/tickets/' + encodeURIComponent(ticketId) + '/attachments');
    box.innerHTML =
      data.items
        .map(
          item =>
            '<div class="activity-row"><div><strong>' +
            escapeHtml(item.fileName) +
            '</strong><p>' +
            escapeHtml(item.mimeType) +
            ' · ' +
            Math.max(1, Math.round(item.sizeBytes / 1024)) +
            ' KB</p></div></div>'
        )
        .join('') || '<p class="empty-state" style="padding:12px 0;">' + escapeHtml(mod ? mod.t('noAttachments') : 'No files attached yet.') + '</p>';
  } catch (error) {
    box.innerHTML = '<div class="alert-error">' + escapeHtml(error.message) + '</div>';
  }
}

function renderTicketExtras(detail) {
  const mod = L();
  const isBn = mod?.lang === 'bn';
  const box = document.getElementById('ticket-detail-container');
  const run = detail.automationRun;
  if (run) {
    const diagnostics = document.createElement('section');
    diagnostics.className = 'card';
    diagnostics.style.marginTop = '16px';
    diagnostics.style.background = '#faf9fc';
    const outlook = run.runbookId === 'synthetic.outlook.configuration.guidance';
    const mailbox = run.runbookId === 'synthetic.mailbox.provision';
    const unlock = run.runbookId === 'synthetic.ad.account.unlock';
    const printer = run.runbookId === 'synthetic.printer.queue.diagnostic';
    // Keep exact English heading names for Stage 2-5B automated E2E verification while adding plain-language explanation
    diagnostics.innerHTML =
      '<h3>' +
      (mailbox
        ? 'Fictional mailbox provisioning'
        : unlock
          ? 'Fictional account unlock'
          : outlook
            ? 'Synthetic Outlook guidance'
            : printer
              ? 'Synthetic printer diagnostic'
              : 'Synthetic network diagnostic') +
      '</h3><p role="status" style="font-weight:600;margin:6px 0;">' +
      escapeHtml(run.state.replaceAll('_', ' ')) +
      (run.outcome ? ' · ' + escapeHtml(run.outcome.replaceAll('_', ' ')) : '') +
      '</p><p style="white-space:pre-wrap;">' +
      escapeHtml(
        run.guidance ||
          (unlock || mailbox
            ? 'Waiting for IT Support approval before making any account or mailbox change.'
            : outlook
              ? 'Preparing simple step-by-step email setup instructions for you.'
              : 'AIIT is checking the office connection for you now.')
      ) +
      '</p>';
    const history = document.createElement('ul');
    history.style.margin = '10px 0 10px 18px';
    history.style.fontSize = '12.5px';
    for (const step of run.steps) {
      const item = document.createElement('li');
      const evidence = step.evidence;
      item.textContent =
        'Attempt ' +
        step.number +
        ' · ' +
        (step.outcome || step.state).replaceAll('_', ' ') +
        (evidence?.kind === 'outlook-guidance'
          ? ' · Source ' + evidence.source.slug + ' v' + evidence.source.version
          : evidence?.verified
            ? mailbox
              ? ' · Verified fictional mailbox ' + evidence.observed.address
              : ' · Fictional account verified unlocked'
            : evidence?.printerId
              ? ' · Printer ' + evidence.printer + ', queue ' + evidence.queue
              : evidence
                ? ' · Gateway ' + evidence.gateway + ', DNS ' + evidence.dns
                : '');
      history.append(item);
    }
    diagnostics.append(history);
    if (['AWAITING_APPROVAL', 'QUEUED', 'RUNNING', 'RETRY_PENDING', 'NEEDS_RECONCILIATION'].includes(run.state)) {
      const refresh = document.createElement('button');
      refresh.type = 'button';
      refresh.className = 'btn-secondary';
      refresh.textContent = outlook ? 'Refresh guidance' : 'Refresh diagnostic';
      refresh.onclick = () => inspectTicket(detail.ticket.id).catch(error => showFeedback(error.message, 'error'));
      diagnostics.append(refresh);
    }
    if ((unlock || mailbox) && currentUser.roleName === 'IT_ADMIN' && run.finishedAt && ['NEEDS_RECONCILIATION', 'SUCCEEDED'].includes(run.state)) {
      const review = document.createElement('button');
      review.type = 'button';
      review.className = 'btn-secondary';
      review.style.marginLeft = '8px';
      review.textContent = 'Review reconciliation';
      const panel = document.createElement('div');
      review.onclick = async () => {
        try {
          const path = '/api/automation-runs/' + encodeURIComponent(run.id) + '/reconciliation';
          const evidence = await apiFetch(path);
          const source = document.createElement('pre');
          source.style.whiteSpace = 'pre-wrap';
          source.textContent = JSON.stringify(evidence, null, 2);
          panel.replaceChildren(source);
          if (evidence.disposition || evidence.approval.approverId === currentUser.id) return;
          const help = document.createElement('p');
          const signIn = document.createElement('a');
          signIn.href = '/api/auth/oidc/login';
          signIn.textContent = 'Sign in again';
          help.append('A fresh sign-in is required to record a disposition. ', signIn);
          panel.append(help);
          const form = document.createElement('form');
          form.innerHTML =
            '<label>Disposition <select required></select></label>' +
            '<label>Reason <textarea required minlength="15" maxlength="1000"></textarea></label>' +
            '<button type="submit" class="btn-secondary">Record disposition</button>';
          const decisions =
            run.state === 'SUCCEEDED'
              ? [['ACKNOWLEDGE_VERIFIED', 'Acknowledge verified outcome']]
              : [
                  ['CLOSE_UNRESOLVED', 'Close review as unresolved'],
                  ['REFER_INVESTIGATION', 'Refer for investigation'],
                ];
          for (const [value, label] of decisions) form.querySelector('select').add(new Option(label, value));
          form.onsubmit = async event => {
            event.preventDefault();
            const submit = form.querySelector('button');
            submit.disabled = true;
            try {
              await apiFetch(path, {
                method: 'POST',
                body: JSON.stringify({
                  decision: form.querySelector('select').value,
                  reason: form.querySelector('textarea').value,
                  expectedVersion: evidence.expectedVersion,
                }),
              });
              showFeedback('Reconciliation disposition recorded.');
              await review.onclick();
            } catch (error) {
              showFeedback(error.message, 'error');
            } finally {
              submit.disabled = false;
            }
          };
          panel.append(form);
        } catch (error) {
          showFeedback(error.message, 'error');
        }
      };
      diagnostics.append(review, panel);
    }
    box.append(diagnostics);
  }

  const extras = document.createElement('section');
  extras.style.marginTop = '22px';
  const admin = ['IT_ADMIN', 'CTO'].includes(currentUser.roleName);
  extras.innerHTML =
    '<h3 style="font-size:16px;margin-bottom:12px">' +
    escapeHtml(mod ? mod.t('conversationHeading') : 'Messages & Updates') +
    '</h3><div>' +
    (detail.comments || [])
      .map(
        c =>
          '<div class="bubble" style="background:var(--paper);font-size:13px">' +
            '<strong>' +
            escapeHtml(c.authorName) +
            (c.isInternal ? ' · INTERNAL NOTE (IT & CTO Only)' : '') +
            '</strong><p style="white-space:pre-wrap">' +
            escapeHtml(c.body) +
            '</p><small class="muted">' +
            escapeHtml(new Date(c.createdAt).toLocaleString()) +
            '</small></div>'
      )
      .join('') +
    '</div><form id="ticket-comment-form"><label for="ticket-comment">' +
    escapeHtml(mod ? mod.t('addMessageLabel') : 'Send a message or update') +
    '</label><textarea id="ticket-comment" minlength="2" maxlength="2000" required placeholder="' +
    escapeHtml(mod ? mod.t('addMessagePlaceholder') : 'Write a reply or ask a question…') +
    '"></textarea>' +
    (admin
      ? '<label style="display:flex;gap:10px;align-items:center;margin:12px 0"><input id="comment-internal" type="checkbox" style="width:18px;min-height:18px">' +
        (isBn ? 'অভ্যন্তরীণ নোট (শুধু IT ও CTO দেখতে পাবেন)' : 'Internal note (visible only to IT Support and CTO)') +
        '</label>'
      : '') +
    '<button class="btn-secondary" type="submit" style="margin-top:10px">' +
    escapeHtml(mod ? mod.t('sendMessageBtn') : 'Send Message') +
    '</button></form>' +
    (detail.approvals?.length
      ? '<h3 style="font-size:16px;margin:22px 0 10px">' +
        (isBn ? 'অনুমোদনের অবস্থা' : 'Approval Status') +
        '</h3>' +
        detail.approvals
          .map(
            a =>
              '<p style="font-size:13px;margin:8px 0">' +
              escapeHtml(a.actionType.replaceAll('_', ' ')) +
              ' · <strong>' +
              escapeHtml(a.status) +
              '</strong></p>'
          )
          .join('')
      : '');
  box.append(extras);

  extras.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const button = e.target.querySelector('button');
    button.disabled = true;
    try {
      await apiFetch('/api/tickets/' + encodeURIComponent(detail.ticket.id) + '/comments', {
        method: 'POST',
        body: JSON.stringify({
          body: extras.querySelector('textarea').value,
          isInternal: extras.querySelector('#comment-internal')?.checked || false,
        }),
      });
      showFeedback(isBn ? 'আপনার বার্তাটি পাঠানো হয়েছে।' : 'Your message has been sent.');
      await inspectTicket(detail.ticket.id);
    } catch (error) {
      showFeedback(error.message, 'error');
    } finally {
      button.disabled = false;
    }
  };

  const attachmentSection = document.createElement('section');
  attachmentSection.innerHTML =
    '<h3 style="font-size:16px;margin:22px 0 12px">' +
    escapeHtml(mod ? mod.t('attachmentsHeading') : 'Attached Files & Screenshots') +
    '</h3><div id="attachment-list-' +
    escapeHtml(detail.ticket.id) +
    '"></div><form id="attachment-form-' +
    escapeHtml(detail.ticket.id) +
    '"><label class="sr-only" for="file-input-' +
    escapeHtml(detail.ticket.id) +
    '">Choose a file to attach</label><input id="file-input-' +
    escapeHtml(detail.ticket.id) +
    '" type="file" accept=".txt,.pdf,.png,.jpg,.jpeg,.csv" required /><button class="btn-secondary" type="submit" style="margin-top:10px">' +
    escapeHtml(mod ? mod.t('uploadAttachmentBtn') : 'Attach File') +
    '</button></form>';
  extras.append(attachmentSection);

  const attachmentForm = attachmentSection.querySelector('form');
  attachmentForm.onsubmit = async event => {
    event.preventDefault();
    const file = attachmentForm.querySelector('input[type=file]').files?.[0];
    if (!file) return;
    try {
      await sendRequestAttachment(detail.ticket.id, file);
      showFeedback(isBn ? 'ফাইলটি যুক্ত করা হয়েছে।' : 'File attached successfully.');
      await refreshAttachmentList(detail.ticket.id);
    } catch (error) {
      showFeedback(error.message, 'error');
    }
  };
  refreshAttachmentList(detail.ticket.id);
}

let languageSave = Promise.resolve();
function saveNotificationLanguage(language) {
  if (!currentUser) return;
  const owner = currentUser.id;
  languageSave = languageSave.then(async () => {
    if (currentUser?.id === owner) await apiFetch('/api/auth/language', {
      method: 'POST', body: JSON.stringify({ language }),
    });
  }).catch(error => {
    if (currentUser?.id === owner) showFeedback(error.message, 'error');
  });
}

// Language selector event binding
const headerLangSelect = document.getElementById('lang-select');
if (headerLangSelect && L()) {
  headerLangSelect.value = L().lang;
  headerLangSelect.onchange = () => {
    L().setLang(headerLangSelect.value);
    saveNotificationLanguage(L().lang);
    applyTranslationsAndRoleChrome();
    void loadHealth();
    if (currentUser) {
      setupWorkspace();
      refreshAllData().catch(() => {});
      if (document.querySelector('.tab-btn[data-tab="kb"].active')) {
        loadKbTab().catch(error => showFeedback(error.message, 'error'));
      }
    }
  };
  applyTranslationsAndRoleChrome();
}

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && document.body.classList.contains('nav-open')) {
    document.body.classList.remove('nav-open');
    document.getElementById('app-menu').setAttribute('aria-expanded', 'false');
    document.getElementById('app-menu').focus();
    syncNavigation();
  }
});
document.getElementById('quick-create').onclick = () => switchTab('create');
document.querySelectorAll('[data-go]').forEach(b => (b.onclick = () => switchTab(b.dataset.go)));
document.getElementById('refresh-notifications').onclick = loadNotifications;

const slaReviewButton = document.getElementById('sla-review-btn');
if (slaReviewButton) {
  slaReviewButton.onclick = async () => {
    try {
      const result = await apiFetch('/api/sla/review', { method: 'POST', body: '{}' });
      showFeedback('Checked ' + result.reviewed + ' open requests; ' + result.escalated + ' delayed requests sent to CTO.');
      await loadSlaStatus();
    } catch (error) {
      showFeedback(error.message, 'error');
    }
  };
}

async function loadSlaStatus() {
  if (!document.getElementById('sla-status-container')) return;
  try {
    await renderRichSlaAndReports();
  } catch (error) {
    showFeedback(error.message, 'error');
  }
}

document.getElementById('previous-page').onclick = () => {
  if (ticketPage > 1) {
    ticketPage--;
    refreshAllData().catch(e => showFeedback(e.message, 'error'));
  }
};
document.getElementById('next-page').onclick = () => {
  if (ticketPage < ticketPages) {
    ticketPage++;
    refreshAllData().catch(e => showFeedback(e.message, 'error'));
  }
};
document.getElementById('previous-page').setAttribute('aria-label', 'Previous request page');
document.getElementById('next-page').setAttribute('aria-label', 'Next request page');

async function sendRequestAttachment(ticketId, file) {
  if (file.size > 1024 * 1024) {
    throw new Error(L()?.lang === 'bn' ? '১ মেগাবাইটের চেয়ে ছোট ফাইল বেছে নিন।' : 'Please choose a file no larger than 1 MB.');
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let start = 0; start < bytes.length; start += 8192) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 8192));
  }
  await apiFetch('/api/tickets/' + encodeURIComponent(ticketId) + '/attachments', {
    method: 'POST',
    body: JSON.stringify({ fileName: file.name, mimeType: file.type || 'application/octet-stream', contentBase64: btoa(binary) }),
  });
}

const mobileNavigation = matchMedia('(max-width: 767px)');
function syncNavigation() {
  const isMobile = mobileNavigation.matches;
  // The workstation embed shows its three views as a fixed row, never as a drawer.
  const open = document.body.classList.contains('aiit-embed') ||
    (isMobile ? document.body.classList.contains('nav-open') : !document.body.classList.contains('nav-collapsed'));
  document.getElementById('workspace-navigation').inert = !open;
  document.getElementById('app-menu').setAttribute('aria-expanded', String(open));
}
document.getElementById('app-menu').onclick = () => {
  if (mobileNavigation.matches) document.body.classList.toggle('nav-open');
  else document.body.classList.toggle('nav-collapsed');
  syncNavigation();
};
mobileNavigation.addEventListener('change', syncNavigation);
syncNavigation();
const originalOnWorkspaceTab = onWorkspaceTab;
onWorkspaceTab = name => {
  originalOnWorkspaceTab(name);
  syncNavigation();
};
document.getElementById('kb-search').oninput = () => loadKbTab().catch(error => showFeedback(error.message, 'error'));

// Overview panels read the same summaries when people move between views. Share one in-flight
// request and reuse its answer for a few seconds so navigation stays light on the API budget.
// Entries are keyed by user and session, cleared on sign-out, and dropped whenever a full view loads fresh data.
const overviewReads = new Map();
function overviewGet(path, ttlMs = 15000) {
  const key = (currentUser?.id || '') + '|' + (typeof sessionEpoch === 'number' ? sessionEpoch : '') + '|' + path;
  const hit = overviewReads.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.promise;
  const promise = apiFetch(path);
  overviewReads.set(key, { at: Date.now(), promise });
  promise.catch(() => { if (overviewReads.get(key)?.promise === promise) overviewReads.delete(key); });
  return promise;
}
function forgetOverviewReads() { overviewReads.clear(); }

function resetPrivateViews() {
  forgetOverviewReads();
  window.aiitShell?.clearAccount();
  if (typeof lastSummary !== 'undefined') lastSummary = null;
  window.aiitAssistant?.reset();
  window.aiitTerminal?.reset();
  currentTickets = [];
  selectedTicketId = null;
  ticketPage = 1;
  overviewSummary = null;
  cachedEmployeeAssets = [];
  for (const id of [
    'global-feedback',
    'ticket-list-container',
    'ticket-detail-container',
    'overview-tickets',
    'overview-distribution',
    'employee-home-hero',
    'role-home-summary',
    'metrics-container',
    'notifications-list',
    'assets-container',
    'assets-quick-actions',
    'kb-container',
    'approvals-container',
    'cto-escalation-container',
    'cto-executive-summary',
    'audit-logs-container',
    'connector-health-box',
    'assistant-context',
    'ticket-service-fields',
    'profile-details-box',
    'device-health-container',
  ]) {
    const el = document.getElementById(id);
    if (el) el.replaceChildren();
  }
  document.getElementById('approval-reason').value = '';
  document.getElementById('ticket-title').value = '';
  document.getElementById('ticket-description').value = '';
  document.getElementById('app-menu').setAttribute('aria-expanded', 'false');
  syncNavigation();
}
