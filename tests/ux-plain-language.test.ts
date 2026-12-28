import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import { createWebServer, getPortalHtml } from '../apps/web/src/server.ts';
import { DeterministicMockAIOrchestrator } from '../packages/connectors/src/index.ts';
import { createInitialSeedState } from '../apps/api/src/store.ts';
import { localizeKnowledgeArticle } from '../apps/api/src/knowledge-localization.ts';
import { planTicketCreation } from '../apps/api/src/ticket-workflow.ts';

function loadI18nContext(initialSavedLang?: string) {
  const storage = new Map<string, string>();
  if (initialSavedLang) storage.set('aiit_lang', initialSavedLang);
  const documentElement = { lang: 'en' };
  const windowObj: Record<string, any> = {};
  const context = vm.createContext({
    window: windowObj,
    document: { documentElement },
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, val: string) => { storage.set(key, val); },
    },
    Date,
    Math,
    Number,
    String,
  });
  const source = fs.readFileSync(new URL('../apps/web/public/i18n.js', import.meta.url), 'utf8');
  vm.runInContext(source, context);
  return { i18n: windowObj.AIIT_I18N, storage, documentElement };
}

test('portal serves allowlisted i18n.js, plain-language navigation, and language selector under strict CSP', async () => {
  const server = createWebServer('http://127.0.0.1:9');
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  const base = 'http://127.0.0.1:' + address.port;
  try {
    const i18nRes = await fetch(base + '/assets/i18n.js');
    assert.equal(i18nRes.status, 200);
    assert.equal(i18nRes.headers.get('x-content-type-options'), 'nosniff');
    const i18nBody = await i18nRes.text();
    assert.match(i18nBody, /window\.AIIT_I18N/);

    assert.match(await (await fetch(base)).text(), /<html lang="en">/);
    const landing = await (await fetch(base + '/?lang=bn')).text();
    assert.match(landing, /<html lang="bn">/);
    assert.match(landing, /অফিসের আইটি সমস্যা/);
    assert.match(landing, /href="\/\?lang=en"/);

    const appRes = await fetch(base + '/app');
    assert.equal(appRes.status, 200);
    const html = await appRes.text();
    assert.match(html, /How can we help you today\?/);
    assert.match(html, /Tell us your IT problem\. We'll help you solve it\./);
    assert.match(html, /id="lang-select"/);
    assert.match(html, /<option value="en">English<\/option>/);
    assert.match(html, /<option value="bn">বাংলা<\/option>/);
    assert.match(html, /Get IT Help/);
    assert.match(html, /Help and Solutions/);
    assert.match(html, /My Equipment/);
    assert.match(html, /My Profile/);

    // Ordinary portal HTML shell must not expose AI confidence score widgets by default
    assert.doesNotMatch(html, /AI Confidence Score/i);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(err => (err ? reject(err) : resolve())));
  }
});

test('English and Bangla localization dictionary persists preference, updates html[lang], and falls back safely', () => {
  const { i18n, storage, documentElement } = loadI18nContext();
  assert.equal(i18n.lang, 'en');
  assert.equal(documentElement.lang, 'en');
  assert.equal(i18n.t('empGreeting'), 'How can we help you today?');

  // Switch to Bangla
  i18n.setLang('bn');
  assert.equal(i18n.lang, 'bn');
  assert.equal(storage.get('aiit_lang'), 'bn');
  assert.equal(documentElement.lang, 'bn');
  assert.match(i18n.t('empGreeting'), /আজ আমরা কীভাবে আপনাকে সাহায্য করতে পারি/);
  assert.match(i18n.t('navGetHelp'), /আইটি সহায়তা নিন/);

  // Missing key falls back safely without throwing
  assert.equal(i18n.t('nonExistentTranslationKey'), 'nonExistentTranslationKey');

  // Reloading context reads persisted Bangla preference
  const reloaded = loadI18nContext('bn');
  assert.equal(reloaded.i18n.lang, 'bn');
  assert.equal(reloaded.documentElement.lang, 'bn');
});

test('all 12 ticket statuses explain what is happening, who is responsible, user action, and next step without false solved claims', () => {
  const { i18n } = loadI18nContext();
  const statuses = [
    'NEW',
    'TRIAGED',
    'AI_HANDLING',
    'AWAITING_USER',
    'ASSIGNED_TO_IT',
    'IN_PROGRESS',
    'AWAITING_APPROVAL',
    'ESCALATED_TO_CTO',
    'RESOLVED_PENDING_CONFIRMATION',
    'CLOSED',
    'REOPENED',
    'FAILED_RETRY',
  ];

  for (const lang of ['en', 'bn'] as const) {
    i18n.setLang(lang);
    for (const status of statuses) {
      const info = i18n.statusInfo(status);
      assert.ok(info.step >= 1 && info.step <= 4, `Invalid step for ${status} (${lang})`);
      assert.ok(typeof info.icon === 'string' && info.icon.length >= 1, `Missing non-color icon for ${status}`);
      assert.ok(info.label.length >= 3, `Missing label for ${status} (${lang})`);
      assert.ok(info.happening.length >= 8, `Missing happening explanation for ${status} (${lang})`);
      assert.ok(info.who.length >= 2, `Missing responsible party for ${status} (${lang})`);
      assert.ok(info.action.length >= 3, `Missing user action guidance for ${status} (${lang})`);
      assert.ok(info.next.length >= 8, `Missing next step explanation for ${status} (${lang})`);

      if (status !== 'RESOLVED_PENDING_CONFIRMATION' && status !== 'CLOSED') {
        assert.doesNotMatch(info.label, /^Problem Solved|^Request Completed|^সমাধান প্রস্তুত|^অনুরোধ সম্পন্ন/);
      }
    }
  }
});

test('friendlyError names the real reason of a refusal, and keeps the permission text for real permission denials', () => {
  const { i18n } = loadI18nContext();
  const cases: [number, string, RegExp, RegExp][] = [
    [403, 'ORIGIN_DENIED', /address AIIT does not accept/, /ঠিকানা/],
    [403, 'CSRF_DENIED', /Reload the page/, /রিলোড/],
    [403, 'DEVICE_PENDING_APPROVAL', /waiting for IT approval/, /অনুমোদনের অপেক্ষায়/],
    [401, 'UNAUTHORIZED', /signed out/, /সাইন আউট/],
    [403, 'SESSION_EXPIRED', /signed out/, /সাইন আউট/],
    [429, 'RATE_LIMIT_EXCEEDED', /wait a few seconds/, /কয়েক সেকেন্ড/],
    [429, 'API_BUSY', /handling many requests/, /অনেক অনুরোধ/],
    [0, 'OFFLINE', /computer is offline/, /অফলাইনে/],
  ];
  for (const [status, code, en, bn] of cases) {
    i18n.setLang('en');
    assert.match(i18n.friendlyError('A verified same-origin request is required.', status, code), en, code);
    assert.doesNotMatch(i18n.friendlyError('x', status, code), /don't have permission/i, code);
    i18n.setLang('bn');
    assert.match(i18n.friendlyError('x', status, code), bn, code + ' bn');
  }
  i18n.setLang('en');
  assert.match(i18n.friendlyError('Only IT Administrators may do this.', 403, 'FORBIDDEN'), /don't have permission/i);
  assert.match(i18n.friendlyError('x', 403, 'constructor'), /don't have permission/i);
});

test('friendlyError explains what happened and next steps in English and Bangla without exposing raw stack traces', () => {
  const { i18n } = loadI18nContext();

  i18n.setLang('en');
  assert.match(i18n.friendlyError('Session expired or invalid', 401), /For your security, you have been signed out/);
  assert.match(i18n.friendlyError('FORBIDDEN_RESOURCE', 403), /don't have permission/i);
  assert.match(i18n.friendlyError('Ticket changed', 409), /updated by someone else/i);
  assert.match(i18n.friendlyError('Too many requests', 429), /wait a few seconds/i);
  assert.match(i18n.friendlyError('Backend API is unavailable.', 502), /temporarily unreachable/i);
  assert.match(i18n.friendlyError('Provider UNAVAILABLE', 503), /temporarily unavailable.*IT Support/i);
  assert.match(i18n.friendlyError('Description must be between 10 and 5000 characters', 400), /describe your problem/i);

  i18n.setLang('bn');
  assert.match(i18n.friendlyError('Session expired or invalid', 401), /সাইন আউট করা হয়েছে/);
  assert.match(i18n.friendlyError('FORBIDDEN_RESOURCE', 403), /অনুমতি আপনার অ্যাকাউন্টে নেই/);
  assert.match(i18n.friendlyError('Backend API is unavailable.', 502), /সংযোগ করা যাচ্ছে না/);
});

test('problem shortcuts and free-text inference understand English, Bangla, and Banglish descriptions', () => {
  const { i18n } = loadI18nContext();
  const seed = createInitialSeedState();
  const categories = seed.serviceCategories;

  assert.equal(i18n.inferCategoryFromFreeText('My office Wi-Fi keeps disconnecting', categories).categoryId, 'cat-internet-conn');
  assert.equal(i18n.inferCategoryFromFreeText('ইন্টারনেট কাজ করছে না', categories).categoryId, 'cat-internet-conn');
  assert.equal(i18n.inferCategoryFromFreeText('আউটলুক ইমেইল যাচ্ছে না', categories).categoryId, 'cat-outlook-config');
  assert.equal(i18n.inferCategoryFromFreeText('mail jacche na outlook e', categories).categoryId, 'cat-outlook-config');
  assert.equal(i18n.inferCategoryFromFreeText('পাসওয়ার্ড ভুলে গেছি লগইন হচ্ছে না', categories).categoryId, 'cat-ad-account');
  assert.equal(i18n.inferCategoryFromFreeText('নতুন ল্যাপটপ দরকার', categories).categoryId, 'cat-equipment-handover');
  assert.equal(i18n.inferCategoryFromFreeText('ল্যাপটপ ফেরত দিতে চাই', categories).categoryId, 'cat-equipment-handover');
  assert.equal(i18n.inferCategoryFromFreeText('I cannot log in to my office account.', categories).categoryId, 'cat-ad-account');
  assert.equal(i18n.inferCategoryFromFreeText('I cannot print my document.', [...categories, {id:'cat-synthetic-printer-queue'}]).categoryId, 'cat-synthetic-printer-queue');
  assert.equal(i18n.inferCategoryFromFreeText('I need a new keyboard.', categories).fields.impactedSystems, 'Keyboard');
  assert.deepEqual(Object.keys(i18n.inferCategoryFromFreeText('I cannot send emails.', categories).fields), []);
  assert.equal(i18n.inferCategoryFromFreeText('Return my monitor', categories).fields.equipmentType, 'Monitor');

});

test('AI orchestrator gives numbered plain-language steps in English and Bangla, handles unavailability, and never requests passwords', () => {
  const ai = new DeterministicMockAIOrchestrator();
  const seed = createInitialSeedState();

  // English internet issue -> numbered steps
  const netEn = ai.evaluateTicket({
    title: 'Cannot open websites on Wi-Fi',
    description: 'My laptop Wi-Fi says connected but websites do not load.',
    categorySlug: 'internet-connectivity',
    sbuCode: 'SBU-TECH',
    knowledgeBase: seed.knowledgeArticles,
  });
  assert.equal(netEn.classification, 'LOW_RISK_NETWORK_DIAGNOSTIC');
  assert.equal(netEn.policyDecision, 'ALLOWED_LOW_RISK');
  assert.match(netEn.suggestedResponse, /1\./);
  assert.match(netEn.suggestedResponse, /2\./);
  assert.match(netEn.suggestedResponse, /Yes, it works now/);
  assert.doesNotMatch(netEn.suggestedResponse, /send us your password|enter your otp/i);

  // Bangla Outlook issue -> Bangla numbered steps
  const mailBn = ai.evaluateTicket({
    title: 'আউটলুক ইমেইল কাজ করছে না',
    description: 'সকাল থেকে আমার কম্পিউটারে আউটলুক ইমেইল আসছে না এবং যাচ্ছেও না।',
    categorySlug: 'outlook-configuration',
    sbuCode: 'SBU-TECH',
    knowledgeBase: seed.knowledgeArticles,
  });
  assert.equal(mailBn.classification, 'LOW_RISK_OUTLOOK_CONFIGURATION');
  assert.match(mailBn.suggestedResponse, /১\./);
  assert.match(mailBn.suggestedResponse, /২\./);
  assert.match(mailBn.suggestedResponse, /কখনো বার্তায় পাসওয়ার্ড লিখবেন না/);

  // Unavailable AI -> safe fallback to IT Support
  ai.setSimulateUnavailable(true);
  try {
    const down = ai.evaluateTicket({
      title: 'Need help with my laptop',
      description: 'My laptop screen flickers every few minutes.',
      categorySlug: 'internet-connectivity',
      sbuCode: 'SBU-TECH',
      knowledgeBase: seed.knowledgeArticles,
    });
    assert.equal(down.classification, 'AI_SERVICE_UNAVAILABLE_FALLBACK');
    assert.equal(down.escalateToIT, true);
    assert.equal(down.canAutoResolve, false);
    assert.match(down.suggestedResponse, /AI Help is temporarily unavailable.*IT Support/i);
  } finally {
    ai.setSimulateUnavailable(false);
  }
});

test('ticket creation notifications use clear plain-language updates without internal enum jargon', () => {
  const seed = createInitialSeedState();
  const ai = new DeterministicMockAIOrchestrator();
  const employee = seed.users.find(u => u.roleName === 'EMPLOYEE')!;
  const itAdmin = seed.users.find(u => u.roleName === 'IT_ADMIN')!;
  const category = seed.serviceCategories.find(c => c.id === 'cat-outlook-config')!;

  const create = (lang: "en" | "bn") => planTicketCreation(
    {
      serviceCategoryId: category.id,
      title: 'Outlook is not syncing inbox',
      description: 'My Outlook inbox stopped updating this morning on Windows 11.',
      severity: 'LOW',
      customFormPayload: { osPlatform: 'Windows 11' },
    },
    category,
    employee,
    itAdmin,
    seed.knowledgeArticles,
    ai,
    'REQ-2026-9001',
    new Date('2026-11-25T05:30:00.000Z'),
    false,
    false,
    lang,
  );
  const planned = create('en');
  const translated = create('bn');
  assert.match(translated.notification.subject, /সম্ভাব্য সমাধান পেয়েছি/);
  assert.match(translated.notification.body, /অনুরোধ নম্বর/);
  assert.equal(translated.ticket.title, planned.ticket.title);

  assert.equal(planned.ticket.status, 'RESOLVED_PENDING_CONFIRMATION');
  const requesterNotice = planned.notification;
  assert.ok(requesterNotice);
  assert.equal(requesterNotice.recipientId, employee.id);
  assert.doesNotMatch(requesterNotice.subject, /RESOLVED_PENDING_CONFIRMATION/);
  assert.match(requesterNotice.subject, /Possible solution ready — please confirm/i);
  assert.match(requesterNotice.body, /Yes, it works now|open AIIT/i);

  // Portal HTML still preserves hidden compatibility anchor cleanly
  assert.ok(getPortalHtml().includes('CTO Escalation Dashboard'));
});

test('Bangla help displays only translations matching the approved content version', () => {
  for (const article of createInitialSeedState().knowledgeArticles) {
    const translated = localizeKnowledgeArticle(article);
    assert.match(translated.title, /[\u0980-\u09ff]/);
    assert.match(translated.content, /[\u0980-\u09ff]/);
    assert.equal(translated.id, article.id);
    const edited = { ...article, content: article.content + '\nUpdated policy.' };
    assert.equal(localizeKnowledgeArticle(edited), edited);
  }
});
