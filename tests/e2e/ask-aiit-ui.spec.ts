/** Step 2 UI: Ask AIIT wiring, citations, device health alerts, language and motion. */
import { test as baseTest, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApiServer } from '../../apps/api/src/app.ts';
import { createWebServer } from '../../apps/web/src/server.ts';
import { openWorkspaceTab } from './workspace-navigation.ts';

// A disposable API and web server per test keeps each test inside its own rate-limit budget.
const test = baseTest.extend({
  baseURL: async ({}, use) => {
    process.env.NODE_ENV = 'test'; process.env.AUTH_MODE = 'dev_oidc'; process.env.MAIL_PROVIDER = 'mock';
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-step2-ui-'));
    const app = createApiServer(path.join(dir, 'db.json'));
    await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve));
    const web = createWebServer('http://127.0.0.1:' + (app.server.address() as { port: number }).port);
    await new Promise<void>(resolve => web.listen(0, '127.0.0.1', resolve));
    try {
      await use('http://127.0.0.1:' + (web.address() as { port: number }).port);
    } finally {
      await new Promise<void>(resolve => web.close(() => resolve()));
      await new Promise<void>(resolve => app.server.close(() => resolve()));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
});

async function signIn(page: Page, email = 'employee@example.test') {
  await page.goto('/app');
  await page.fill('#login-email-input', email);
  await page.click('#login-submit-btn');
  await expect(page.locator('#workspace-section')).toBeVisible();
}

const openIncident = {
  id: 'pinc-00000000-0000-4000-8000-000000000001', deviceId: 'dev-1', hostname: 'emp-laptop', displayName: 'Work laptop',
  sbuId: 'sbu-1', assignedUserId: 'user-emp-tawsif', signal: 'memory', severity: 'HIGH', status: 'OPEN',
  title: 'Memory is running low', summary: 'Your laptop is short on memory, so apps may feel slow.',
  openedAt: new Date().toISOString(), lastConfirmedAt: new Date().toISOString(), recoveredAt: null, acknowledgedAt: null,
  confirmationCount: 3,
};

test('home composer asks AIIT, shows cited guides, keeps the conversation after refresh', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await signIn(page);
  const asked = page.waitForRequest(request => request.url().endsWith('/api/ai/ask') && request.method() === 'POST');
  await page.fill('#quick-help-input', 'Outlook is not connecting to mail on my laptop');
  await page.press('#quick-help-input', 'Enter');
  expect((await asked).postDataJSON()).toEqual({ message: 'Outlook is not connecting to mail on my laptop', history: [], uiLanguage: 'en' });
  await expect(page.locator('#tab-assistant')).toBeVisible();
  const answer = page.locator('.ask-message.ask-ai').first();
  await expect(answer).toContainText('Advice only: nothing was changed on your device.');
  await expect(answer.locator('.ask-source').first()).toBeVisible();
  await expect(answer.locator('.version-pill').first()).toHaveText(/^v/);
  await answer.locator('.ask-source summary').first().click();
  await expect(answer.locator('.ask-excerpt').first()).toBeVisible();
  // An answer does not trap the employee in the ticket form: quick replies come first.
  await expect(page.getByRole('button', { name: 'Open an IT Support request', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Check my device status', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mac', exact: true })).toHaveCount(0);
  await expect(page.locator('#assistant-messages')).not.toContainText('Which device, app, or piece of equipment needs help?');
  await page.reload();
  await expect(page.locator('#workspace-section')).toBeVisible();
  await page.click('button[data-tab="assistant"]');
  await expect(page.locator('.ask-message.ask-ai .ask-source').first()).toBeVisible();
  // Choosing to open a request continues the existing flow, one required question at a time.
  await page.getByRole('button', { name: 'Open an IT Support request', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Mac', exact: true })).toBeVisible();
  await expect(page.locator('.ask-question')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Home shows six illustrated topics and opens the selected support path', async ({ page }) => {
  await signIn(page);
  await expect(page.locator('.nav-primary .tab-btn')).toHaveCount(4);
  await expect(page.locator('#metrics-container')).toBeHidden();
  await expect(page.locator('#retry-health')).toBeHidden();
  await expect(page.locator('.home-topics button:has(svg use)')).toHaveCount(6);

  await page.getByRole('button', { name: 'Office equipment', exact: true }).click();
  await expect(page.locator('#ticket-category')).toHaveValue('cat-equipment-handover');
  await page.locator('#tab-btn-dashboard').click();

  const asked = page.waitForRequest(request => request.url().endsWith('/api/ai/ask'));
  await page.getByRole('button', { name: 'Wi-Fi & Internet', exact: true }).click();
  expect((await asked).postDataJSON().message).toContain('Wi-Fi');
  await expect(page.locator('#tab-assistant')).toBeVisible();
});

test('the connection notice appears only when support is unavailable and clears on retry', async ({ page }) => {
  await page.route('**/api/health', route => route.fulfill({
    status: 503, json: { error: { message: 'Synthetic outage' } },
  }));
  await signIn(page);
  await expect(page.locator('#connection-status')).toHaveAttribute('data-state', 'down');
  await expect(page.locator('#connection-notice')).toContainText('trouble connecting');
  await page.unroute('**/api/health');
  await page.locator('#retry-health').click();
  await expect(page.locator('#connection-notice')).toBeHidden();
  await expect(page.locator('#connection-status')).toHaveAttribute('data-state', 'ready');
});

test('a vague message gets one clarifying question before any request is sent', async ({ page }) => {
  await signIn(page);
  await page.click('button[data-tab="assistant"]');
  let tickets = 0;
  page.on('request', request => { if (request.url().endsWith('/api/tickets') && request.method() === 'POST') tickets++; });
  await page.fill('#assistant-input', 'It is broken');
  await page.press('#assistant-input', 'Enter');
  await expect(page.locator('.ask-message.ask-ai')).toHaveCount(1);
  await expect(page.locator('.ask-message.ask-ai')).toContainText('Which application or device');
  expect(tickets).toBe(0);
  const second = page.waitForRequest(request => request.url().endsWith('/api/ai/ask'));
  await page.fill('#assistant-input', 'The office printer shows a paper jam');
  await page.press('#assistant-input', 'Enter');
  const body = (await second).postDataJSON();
  expect(body.history.map((turn: { role: string }) => turn.role)).toEqual(['user', 'assistant']);
  await expect(page.locator('.ask-message.ask-ai')).toHaveCount(2);
});

test('Ask AIIT failure: one bubble, the reason and Retry; nothing becomes a request by itself; credentials are never sent', async ({ page }) => {
  await signIn(page);
  await page.click('button[data-tab="assistant"]');
  const asks: { message: string; history: unknown[] }[] = [];
  let outcome: { status: number; body: unknown } | 'offline' | 'real' = { status: 503, body: { error: { code: 'PERSISTENCE_FAILURE', message: 'Unavailable' } } };
  await page.route('**/api/ai/ask', route => {
    asks.push(route.request().postDataJSON());
    if (outcome === 'real') return route.continue();
    if (outcome === 'offline') return route.abort('internetdisconnected');
    return route.fulfill({ status: outcome.status, contentType: 'application/json', body: JSON.stringify(outcome.body) });
  });
  const users = page.locator('.ask-message.ask-user'), failure = page.locator('.ask-error'), retry = page.getByRole('button', { name: 'Retry', exact: true });
  await page.fill('#assistant-input', 'My password is Hunter22 and Outlook fails');
  await page.press('#assistant-input', 'Enter');
  await expect(page.locator('#assistant-feedback')).toContainText('remove passwords');
  expect(asks).toHaveLength(0);
  await page.reload();
  await expect(page.locator('#workspace-section')).toBeVisible();
  await page.click('button[data-tab="assistant"]');
  await expect(page.locator('#assistant-input')).toHaveValue('');

  await page.fill('#assistant-input', 'Outlook cannot send email from my laptop');
  await page.press('#assistant-input', 'Enter');
  await expect(failure).toContainText('AIIT could not answer this question');
  await expect(failure).toContainText('temporarily unavailable');
  await expect(page.getByRole('button', { name: 'Mac', exact: true })).toHaveCount(0);

  for (const [next, text] of [
    [{ status: 403, body: { error: { code: 'ORIGIN_DENIED', message: 'A verified same-origin request is required.' } } }, 'address AIIT does not accept'],
    [{ status: 403, body: { error: { code: 'DEVICE_PENDING_APPROVAL', message: 'Pending' } } }, 'waiting for IT approval'],
    [{ status: 429, body: { error: { code: 'RATE_LIMIT_EXCEEDED', message: 'Too many requests' } } }, 'wait a few seconds'],
    ['offline', 'temporarily unreachable'],
    [{ status: 200, body: { unexpected: true } }, 'temporarily unreachable'],
  ] as const) {
    outcome = next as typeof outcome;
    await retry.click();
    await expect(failure).toContainText(text);
    await expect(failure).not.toContainText("don't have permission");
    await expect(users).toHaveCount(1);
  }
  // A reload keeps the unanswered question and its Retry.
  await page.reload();
  await expect(page.locator('#workspace-section')).toBeVisible();
  await page.click('button[data-tab="assistant"]');
  await expect(failure).toBeVisible();
  // Asking something else leaves the failed question out of what the model is told.
  await page.fill('#assistant-input', 'The office printer shows a paper jam');
  outcome = 'real';
  await page.press('#assistant-input', 'Enter');
  await expect(page.locator('.ask-message.ask-ai')).toHaveCount(1);
  expect(asks.at(-1)!.history).toEqual([]);
  await expect(failure).toHaveCount(0);
});

test('Ask AIIT Retry answers in place, and IT Support can be chosen instead', async ({ page }) => {
  await signIn(page);
  await page.click('button[data-tab="assistant"]');
  let fail = true;
  await page.route('**/api/ai/ask', route => fail ? route.abort() : route.continue());
  await page.fill('#assistant-input', 'Outlook is not connecting to mail on my laptop');
  await page.press('#assistant-input', 'Enter');
  await expect(page.locator('.ask-error')).toBeVisible();
  fail = false;
  await page.getByRole('button', { name: 'Retry', exact: true }).dblclick();
  await expect(page.locator('.ask-message.ask-ai')).toHaveCount(1);
  await expect(page.locator('.ask-message.ask-user')).toHaveCount(1);
  await expect(page.locator('.ask-error')).toHaveCount(0);
  await expect(page.locator('.is-unanswered')).toHaveCount(0);
  fail = true;
  await page.fill('#assistant-input', 'Outlook still cannot send email from my laptop');
  await page.press('#assistant-input', 'Enter');
  await page.locator('.ask-error').getByRole('button', { name: 'Open an IT Support request', exact: true }).click();
  await expect(page.locator('.ask-error')).toHaveCount(0);
  await expect(page.locator('#assistant-messages')).toContainText('Which device, app, or piece of equipment needs help?');
});

test('an expired session explains itself on the sign-in page and keeps the question for the same person', async ({ page, context }) => {
  await signIn(page);
  await page.click('button[data-tab="assistant"]');
  await context.clearCookies();
  await page.fill('#assistant-input', 'Why is my laptop so slow today?');
  await page.press('#assistant-input', 'Enter');
  await expect(page.locator('#login-section')).toBeVisible();
  await expect(page.locator('#global-feedback')).toContainText('signed out');
  await page.waitForTimeout(7500);
  await expect(page.locator('#global-feedback')).toContainText('signed out');
  await signIn(page, 'customer@example.test');
  await expect(page.locator('#global-feedback')).toBeEmpty();
  await page.click('button[data-tab="assistant"]');
  await expect(page.locator('#assistant-input')).toHaveValue('');
  await page.click('#logout-btn');
  await expect(page.locator('#login-section')).toBeVisible();
  await signIn(page);
  await page.click('button[data-tab="assistant"]');
  await expect(page.locator('#assistant-input')).toHaveValue('Why is my laptop so slow today?');
});

test('a slow AI reply from a signed-out session never appears for the next account', async ({ page }) => {
  await signIn(page);
  await page.click('button[data-tab="assistant"]');
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/ai/ask', async route => { await gate; await route.continue().catch(() => {}); });
  await page.fill('#assistant-input', 'Outlook is not connecting to mail');
  await page.press('#assistant-input', 'Enter');
  await expect(page.locator('.ask-thinking')).toBeVisible();
  await page.click('#logout-btn');
  await expect(page.locator('#login-section')).toBeVisible();
  await page.fill('#login-email-input', 'customer@example.test');
  await page.click('#login-submit-btn');
  await expect(page.locator('#workspace-section')).toBeVisible();
  await page.click('button[data-tab="assistant"]');
  release();
  await page.waitForTimeout(500);
  await expect(page.locator('.ask-message.ask-ai')).toHaveCount(0);
  await expect(page.locator('.ask-message.ask-user')).toHaveCount(0);
});

test('Bangla conversation and reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await signIn(page);
  await page.selectOption('#lang-select', 'bn');
  const topic = page.getByRole('button', { name: 'ওয়াই-ফাই ও ইন্টারনেট', exact: true });
  await expect(topic).toBeVisible();
  expect(await topic.evaluate(el => getComputedStyle(el).animationName)).toBe('none');
  expect(await topic.evaluate(el => getComputedStyle(el).transitionDuration)).toBe('0s');
  expect(await page.locator('.home-orb').evaluate(el => getComputedStyle(el).animationName)).toBe('none');
  await page.click('button[data-tab="assistant"]');
  await page.fill('#assistant-input', 'আমার Outlook ইমেইল সংযোগ হচ্ছে না');
  await page.press('#assistant-input', 'Enter');
  const answer = page.locator('.ask-message.ask-ai').first();
  await expect(answer).toContainText('অনুমোদিত নির্দেশিকা থেকে');
  await expect(answer).toContainText('শুধু পরামর্শ');
  expect(await answer.evaluate(el => getComputedStyle(el).animationName)).toBe('none');
  expect(await page.locator('#tab-assistant').evaluate(el => getComputedStyle(el).animationName)).toBe('none');
});

test('employee device health alert opens Ask AIIT; IT sees signed evidence and can acknowledge', async ({ page }) => {
  await page.route('**/api/device-health', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    monitoringEnabled: true,
    items: [{ deviceId: 'dev-1', displayName: 'Work laptop', status: 'ACTIONABLE', connectivity: 'ONLINE', healthPosture: 'UNHEALTHY',
      proactiveIncidents: [openIncident] }],
  }) }));
  await signIn(page);
  const banner = page.locator('#device-health-banner .health-banner');
  await expect(banner).toContainText('Memory is running low');
  await expect(banner).toContainText('Needs attention');
  const asked = page.waitForRequest(request => request.url().endsWith('/api/ai/ask'));
  await page.click('#health-inspect-ask');
  expect((await asked).postDataJSON().message).toContain('Memory is running low');
  await expect(page.locator('#tab-assistant')).toBeVisible();
  await page.click('#logout-btn');
  await expect(page.locator('#login-section')).toBeVisible();

  await page.unroute('**/api/device-health');
  let acknowledged = false;
  await page.route('**/api/device-health', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    monitoringEnabled: true,
    items: [{ deviceId: 'dev-1', displayName: 'Work laptop', status: 'ACTIONABLE', connectivity: 'ONLINE', healthPosture: 'UNHEALTHY',
      proactiveIncidents: [{ ...openIncident, technicalSummary: 'memory 94% used for 3 samples', metricsSnapshot: { usedPercent: 94 },
        recommendedDiagnosticCommandIds: ['diag.memory.top'], acknowledgedAt: acknowledged ? new Date().toISOString() : null }] }],
  }) }));
  await page.route('**/api/device-health/incidents/*/acknowledge', route => { acknowledged = true; return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }); });
  await page.fill('#login-email-input', 'it@example.test');
  await page.click('#login-submit-btn');
  const drawer = page.locator('#device-health-panel .incident-drawer').first();
  await expect(drawer).toBeVisible();
  await expect(page.locator('#device-health-banner')).toBeEmpty();
  await drawer.locator('summary').click();
  await expect(drawer).toContainText('Signed telemetry evidence');
  await expect(drawer).toContainText('usedPercent');
  await drawer.getByRole('button', { name: 'Acknowledge', exact: true }).click();
  await expect(page.locator('#device-health-panel')).toContainText('Acknowledged');
});

test('CTO overview shows reliability and AI advisory metrics', async ({ page }) => {
  await signIn(page, 'cto@example.test');
  const card = page.locator('#cto-home-insights .insight-card');
  await expect(card).toContainText('Reliability and AI advisory');
  await expect(card).toContainText('AI conversations');
  await expect(card.locator('.trend-bar')).toHaveCount(7);
});

test('IT staff see AI advisory provenance in an expandable drawer; employees see plain guidance', async ({ page, baseURL }) => {
  await signIn(page);
  const created = await page.request.post(baseURL + '/api/tickets', { headers: { origin: baseURL! }, data: {
    title: 'Outlook provenance drawer check', description: 'Outlook keeps asking for settings and does not connect.',
    serviceCategoryId: 'cat-outlook-config', customFormPayload: { osPlatform: 'macOS' }, severity: 'LOW' } });
  expect(created.status()).toBe(201);
  const ticket = (await created.json()).ticket;
  await page.click('button[data-tab="tickets"]');
  await page.click('#refresh-tickets-btn');
  await page.locator(`[data-ticket-id="${ticket.id}"]`).click();
  await expect(page.locator('.advice-note')).toBeVisible();
  await expect(page.getByTestId('ai-advisory-drawer')).toHaveCount(0);
  await page.click('#logout-btn');
  await page.fill('#login-email-input', 'it@example.test');
  await page.click('#login-submit-btn');
  await expect(page.locator('#workspace-section')).toBeVisible();
  await page.click('button[data-tab="tickets"]');
  await page.fill('#filter-search', ticket.ticketNumber);
  await page.click('#refresh-tickets-btn');
  await page.locator(`[data-ticket-id="${ticket.id}"]`).click();
  const drawer = page.getByTestId('ai-advisory-drawer');
  await drawer.locator('summary').click();
  await expect(drawer).toContainText('deterministic-mock-ai-provider');
  await expect(drawer).toContainText('advisory only');
});

test('device status question is answered plainly without the ticket intake question', async ({ page }) => {
  await signIn(page);
  await page.fill('#quick-help-input', 'Please check my device status');
  await page.press('#quick-help-input', 'Enter');
  const answer = page.locator('.ask-message.ask-ai').last();
  await expect(answer).toContainText(/online in AIIT yet|No device is enrolled for you yet/);
  // Nothing was measured, so nothing may claim a live reading.
  await expect(answer).not.toContainText('Live reading');
  await expect(page.locator('#assistant-messages')).not.toContainText('Which device, app, or piece of equipment needs help?');
  await page.getByRole('button', { name: 'Ask another question', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Open an IT Support request', exact: true })).toHaveCount(0);
  await expect(page.locator('#assistant-input')).toBeFocused();
});

test('CTO creates and approves a help guide, Ask AIIT cites it, employees see no management controls', async ({ page }) => {
  await signIn(page, 'cto@example.test');
  await openWorkspaceTab(page, 'kb');
  const manage = page.locator('#kb-manage');
  await expect(manage).toBeVisible();
  await page.click('#kb-manage-toggle');
  await page.click('#kb-new-btn');
  await page.fill('#kb-title-input', 'Reset the quantum badge printer');
  await page.fill('#kb-content-input', 'Quantum badge printer: open the side door, press the blue reset key for five seconds, then print a test badge.');
  await expect(page.locator('#kb-scope-select')).toHaveValue('');
  await page.click('#kb-save-btn');
  const item = manage.locator('.kb-manage-item', { hasText: 'Reset the quantum badge printer' });
  await expect(item.locator('.calm-pill')).toHaveText('Draft');
  await expect(item.locator('.version-pill')).toHaveText(/^v·[0-9a-f]{7}$/);
  await item.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(item.locator('.calm-pill')).toHaveText('Approved');
  await expect(page.locator('#kb-container')).toContainText('Reset the quantum badge printer');
  await page.click('#logout-btn');
  await expect(page.locator('#login-section')).toBeVisible();

  await signIn(page, 'employee@example.test');
  await page.fill('#quick-help-input', 'How do I reset the quantum badge printer?');
  await page.press('#quick-help-input', 'Enter');
  await expect(page.locator('.ask-message.ask-ai').last().locator('.ask-source').first()).toContainText('Reset the quantum badge printer');
  await openWorkspaceTab(page, 'kb');
  await expect(page.locator('#kb-container')).toContainText('Reset the quantum badge printer');
  await expect(page.locator('#kb-manage')).toBeHidden();
  await expect(page.locator('#kb-new-btn')).toHaveCount(0);
});

test('after a request is assigned to IT, new questions go to Ask AIIT instead of becoming ticket comments', async ({ page, baseURL }) => {
  await signIn(page);
  const created = await page.request.post(baseURL + '/api/tickets', { headers: { origin: baseURL! }, data: {
    title: 'Outlook keeps disconnecting', description: 'Outlook keeps disconnecting from the mail server on my laptop.',
    serviceCategoryId: 'cat-outlook-config', customFormPayload: { osPlatform: 'macOS' }, severity: 'LOW' } });
  expect(created.status()).toBe(201);
  const ticket = (await created.json()).ticket;
  // The request is now with a person: serve its detail as ASSIGNED_TO_IT.
  await page.route(`**/api/tickets/${ticket.id}`, async route => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const detail = await response.json();
    detail.ticket = { ...detail.ticket, status: 'ASSIGNED_TO_IT' };
    return route.fulfill({ response, json: detail });
  });
  await page.evaluate(({ owner, id }) => sessionStorage.setItem('aiit-ask:' + owner, JSON.stringify({
    messages: [{ text: 'Outlook keeps disconnecting from the mail server on my laptop.', user: true }], draft: '', fields: {},
    category: 'cat-outlook-config', problem: 'Outlook keeps disconnecting from the mail server on my laptop.', id, stage: 0,
    submitting: false, clarifying: null, offer: null,
  })), { owner: ticket.requesterId, id: ticket.id });
  await page.reload();
  await expect(page.locator('#workspace-section')).toBeVisible();
  await page.click('button[data-tab="assistant"]');
  const log = page.locator('#assistant-messages');
  await expect(log).toContainText('Your request is with our human IT Support team.');
  await expect(page.locator('#assistant-context')).toBeVisible();

  let comments = 0;
  page.on('request', request => { if (request.url().endsWith('/comments') && request.method() === 'POST') comments++; });
  const asked = page.waitForRequest(request => request.url().endsWith('/api/ai/ask') && request.method() === 'POST');
  await page.fill('#assistant-input', 'Meanwhile my Wi-Fi feels slow, can you check my internet?');
  await page.press('#assistant-input', 'Enter');
  expect((await asked).postDataJSON().message).toBe('Meanwhile my Wi-Fi feels slow, can you check my internet?');
  await expect(page.locator('.ask-message.ask-ai')).toHaveCount(1);
  await expect(log).not.toContainText('Your message was added to this request');
  // The status bubble is not repeated under the AI answer; the request banner stays.
  await expect(page.locator('#assistant-messages > .ask-message').last()).toHaveClass(/ask-ai/);
  await expect(page.locator('#assistant-context')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open an IT Support request', exact: true })).toHaveCount(0);
  expect(comments).toBe(0);
});

test('a device reading shows a Verify in Terminal drawer with a read-only command and a Copy button', async ({ page, context, baseURL }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL });
  await signIn(page);
  const command = 'top -l 2 -n 5 -o cpu -stats pid,command,cpu | tail -n 15';
  await page.route('**/api/ai/ask', route => route.fulfill({ json: {
    answer: 'Work laptop: CPU 23%.', disposition: 'READ_ONLY_CHECKS', severity: 'LOW', confirmedFacts: [], hypotheses: [], followUpQuestion: null,
    recommendedChecks: [], escalate: false, escalationTarget: null, abstained: false, repairAuthorized: false, citations: [], intent: 'DEVICE_STATUS',
    metricFocus: 'cpu', deviceStatus: [], aiRuntime: { provider: 'device-telemetry', fallback: false },
    verifyCommand: { label: 'Check CPU usage and the busiest processes', platform: 'macos', command: command + '<img src=x onerror=alert(1)>' },
  } }));
  await page.click('button[data-tab="assistant"]');
  await page.fill('#assistant-input', 'What is my CPU usage now?');
  await page.press('#assistant-input', 'Enter');
  const drawer = page.locator('.ask-message.ask-ai .ask-verify-command');
  await expect(drawer.locator('summary')).toHaveText('Verify in Terminal');
  await drawer.locator('summary').click();
  await expect(drawer.locator('pre.ask-verify-code code')).toHaveText(command + '<img src=x onerror=alert(1)>');
  await expect(drawer.locator('img')).toHaveCount(0);
  await drawer.getByRole('button', { name: 'Copy command' }).click();
  await expect(drawer.getByRole('button', { name: 'Copied' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(command + '<img src=x onerror=alert(1)>');
});

test('two Outlook accounts: AIIT offers buttons, and a click or a typed number sends the pick', async ({ page }) => {
  const sent: { message: string; history: { role: string; text: string }[] }[] = [];
  const question = 'I found 2 mail accounts in Outlook. Which one should I check?\n1. Account 1 (company.com) — IMAP\n2. Account 2 (office365.com) — Exchange';
  await page.route('**/api/ai/ask', async route => {
    const body = route.request().postDataJSON();
    sent.push(body);
    const base = { disposition: 'READ_ONLY_CHECKS', intent: 'TIER1_DIAGNOSTIC', citations: [], recommendedChecks: [], followUpQuestion: null, aiRuntime: { provider: 'tier1-diagnostics' } };
    await route.fulfill({ json: body.message === 'check outlook' ? { ...base, answer: question, quickChoices: [{ label: 'Account 1 (company.com)', prompt: 'Check Outlook account 1 (company.com)' },
      { label: 'Account 2 (office365.com)', prompt: 'Check Outlook account 2 (office365.com)' }, { label: 'Check all', prompt: 'Check all Outlook accounts' }] } : { ...base, answer: 'Both servers answer normally.' } });
  });
  await signIn(page);
  await page.click('button[data-tab="assistant"]');
  const send = async (text: string) => { await page.fill('#assistant-input', text); await page.press('#assistant-input', 'Enter'); };
  const choices = page.getByRole('group', { name: 'Choose an option' });

  await send('check outlook');
  await expect(choices.getByRole('button')).toHaveText(['Account 1 (company.com)', 'Account 2 (office365.com)', 'Check all']);
  await expect(page.locator('#assistant-messages')).toContainText('Nothing has been tested yet.');
  await expect(page.getByRole('button', { name: 'Open an IT Support request', exact: true })).toHaveCount(0);
  if (process.env.AIIT_SHOT) await page.locator('#tab-assistant').screenshot({ path: process.env.AIIT_SHOT });
  await choices.getByRole('button', { name: 'Account 2 (office365.com)' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#assistant-messages')).toContainText('Both servers answer normally.');
  await expect(choices).toHaveCount(0);
  expect(sent[1]!.message).toBe('Check Outlook account 2 (office365.com)');

  await send('check outlook');
  await expect(choices).toBeVisible();
  await send('2');
  await expect(choices).toHaveCount(0);
  await expect.poll(() => sent.length).toBe(4);
  expect(sent[3]!.message).toBe('2');
  expect(sent[3]!.history.at(-1)).toMatchObject({ role: 'assistant', text: question });
});
