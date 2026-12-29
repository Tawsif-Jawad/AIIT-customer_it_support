import { test, expect } from '@playwright/test';
import { openView, signOut } from '../support/navigation.ts';

test.describe('Enterprise IT Support Portal Browser Workflows', () => {
  test('the test-account list always shows the account the email box will sign in', async ({ page }) => {
    await page.goto('/app');
    await expect(page.locator('#login-identity-select option')).not.toHaveCount(0);
    await page.fill('#login-email-input', 'it@example.test');
    await expect(page.locator('#login-identity-select')).toHaveValue('it@example.test');
    await page.fill('#login-email-input', 'employee1@example.test');
    expect(await page.locator('#login-identity-select').evaluate(select => (select as HTMLSelectElement).selectedIndex)).toBe(-1);
    // Clearing the box again signs in the account the list shows, so the list shows one.
    await page.fill('#login-email-input', '');
    const shown = await page.locator('#login-identity-select').inputValue();
    expect(shown).not.toBe('');
    await page.click('#login-submit-btn');
    await expect(page.locator('body.authenticated')).toBeVisible();
  });

  test('signing out clears the previous person\'s requests before the next person signs in', async ({ page }) => {
    await page.goto('/app');
    await page.fill('#login-email-input', 'employee@example.test');
    await page.click('#login-submit-btn');
    await expect(page.getByTestId('active-user-badge')).toContainText('Synthetic Employee');
    await openView(page, 'create');
    await page.selectOption('#ticket-category', 'cat-outlook-config');
    await page.selectOption('#ticket-service-osPlatform', 'macOS');
    await page.fill('#ticket-title', 'Private request that must not outlive sign-out');
    await page.fill('#ticket-description', 'Please provide steps to configure IMAP 993 and SMTP 587 STARTTLS.');
    await page.click('#submit-ticket-btn');
    await expect(page.getByTestId('detail-ticket-status')).toBeVisible();

    await signOut(page);
    await expect(page.locator('#login-section')).toBeVisible();
    expect(await page.evaluate('selectedTicketId')).toBeNull();
    expect(await page.evaluate('currentTickets.length')).toBe(0);
    expect(await page.evaluate('lastSummary')).toBeNull();
    // The header no longer names the previous person or keeps their account menu.
    await expect(page.locator('#user-header-controls')).not.toContainText('Synthetic Employee');
    await expect(page.locator('#account-menu-btn')).toHaveCount(0);
    await expect(page.locator('#ticket-detail-container')).not.toContainText('Private request');
    await expect(page.locator('#ticket-list-container')).not.toContainText('Private request');

    await page.fill('#login-email-input', 'customer@example.test');
    await page.click('#login-submit-btn');
    await expect(page.getByTestId('active-user-badge')).toContainText('Customer');
    await expect(page.locator('body')).not.toContainText('Private request');
    await expect(page.locator('body')).not.toContainText('Unable to load ticket');
    // The next person's account menu is rebuilt with its views.
    await openView(page, 'profile');
    await expect(page.locator('#user-header-controls')).not.toContainText('Synthetic Employee');
  });

  test('a rejected sign-in names the email problem and a valid sign-in then succeeds', async ({ page }) => {
    await page.goto('/app');
    await page.fill('#login-email-input', 'not-a-user@example.test');
    const rejected = page.waitForResponse(r => new URL(r.url()).pathname === '/api/auth/login');
    await page.click('#login-submit-btn');
    expect((await rejected).status()).toBe(401);
    await expect(page.locator('#global-feedback')).toContainText('could not find an active account for that email');
    await expect(page.locator('#global-feedback')).not.toContainText('signed out');
    await expect(page.locator('body.authenticated')).toHaveCount(0);

    await page.fill('#login-email-input', 'employee@example.test');
    await page.click('#login-submit-btn');
    await expect(page.getByTestId('active-user-badge')).toContainText('Synthetic Employee');
    await page.reload();
    await expect(page.getByTestId('active-user-badge')).toContainText('Synthetic Employee');
  });

  test('Employee uses development sign-in, submits a ticket, and views mock AI guidance', async ({ page }) => {
    await page.goto('/app');
    await expect(page.locator('h1')).toContainText('AIIT');

    // Authenticate as Employee Synthetic Employee
    await page.fill('#login-email-input', 'employee@example.test');
    await page.click('#login-submit-btn');

    await expect(page.getByTestId('active-user-badge')).toContainText('Synthetic Employee');

    // Submit a new Outlook configuration ticket
    await openView(page, 'create');
    await page.selectOption('#ticket-category', 'cat-outlook-config');
    await page.selectOption('#ticket-service-osPlatform', 'macOS');
    await page.fill('#ticket-title', 'Outlook STARTTLS setup prompt on macOS');
    await page.fill('#ticket-description', 'Please provide steps to configure IMAP 993 and SMTP 587 STARTTLS.');
    const creation = page.waitForResponse(response =>
      new URL(response.url()).pathname === '/api/tickets' && response.request().method() === 'POST');
    await page.click('#submit-ticket-btn');
    expect((await creation).status()).toBe(201);

    await expect(page.getByTestId('detail-ticket-status')).toContainText('RESOLVED_PENDING_CONFIRMATION');
    await expect(page.getByTestId('ai-decision-box')).toContainText('LOW_RISK_OUTLOOK_CONFIGURATION');
  });
});

for(const [email,label,privileged] of [
 ['customer@example.test','Synthetic Customer',false],
 ['it@example.test','Synthetic IT Administrator',true],
 ['cto@example.test','Synthetic CTO',true],
] as const) test(`${label} dashboard, navigation and session restoration`,async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('/app');await page.fill('#login-email-input',email);await page.click('#login-submit-btn');
 await expect(page.getByTestId('active-user-badge')).toContainText(label);
 if(privileged){await page.click('#tab-btn-approvals');await expect(page.locator('#approvals-container')).toBeVisible();}
 else await expect(page.locator('#tab-btn-approvals')).toBeHidden();
 // Customers have no managed equipment or devices, so that view is not offered to them.
 for(const tab of privileged?['catalog','notifications','assets','kb']:['catalog','notifications','kb']) await openView(page,tab);
 if(!privileged) await expect(page.locator('#tab-btn-assets')).toBeHidden();
 if(email==='cto@example.test') {await page.click('#tab-btn-cto');await expect(page.locator('#tab-cto')).toBeVisible();await page.click('#tab-btn-audit');await expect(page.locator('#tab-audit')).toBeVisible();}
 await page.reload();await expect(page.getByTestId('active-user-badge')).toContainText(label);
 expect(await page.evaluate(()=>localStorage.getItem('itsupport_token'))).toBeNull();
 expect(errors).toEqual([]);
});

test('slow initial data cannot reset an early support-form navigation',async({page})=>{
 let release!:()=>void;
 const gate=new Promise<void>(resolve=>{release=resolve;});
 await page.route('**/api/analytics/summary',async route=>{await gate;await route.continue();});
 await page.goto('/app');await page.fill('#login-email-input','employee@example.test');await page.click('#login-submit-btn');
 await expect(page.getByTestId('active-user-badge')).toContainText('Synthetic Employee');
 // Identity is known, but initial data is deliberately held. Navigation must
 // remain unavailable until initialization can no longer switch the user's tab.
 await expect(page.locator('#workspace-section')).toBeHidden();
 release();await expect(page.locator('#workspace-section')).toBeVisible();
 await openView(page,'create');await page.fill('#ticket-title','Form survives initialization');
 await expect(page.locator('#tab-create')).toBeVisible();await expect(page.locator('#ticket-title')).toHaveValue('Form survives initialization');
});

for (const width of [390, 1280]) {
  test(`M1 catalog fields validate and retain unrelated input at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/app');
    await page.fill('#login-email-input', 'employee@example.test');
    await page.click('#login-submit-btn');
    await expect(page.getByTestId('active-user-badge')).toBeVisible();
    await openView(page, 'create');
    const form = page.locator('#create-ticket-form');
    const category = form.locator('#ticket-category');
    await category.selectOption('cat-outlook-config');
    await form.getByLabel('Operating System (required)').selectOption('macOS');
    await form.getByLabel('Outlook Version').fill('16.90');
    await page.fill('#ticket-title', 'M1 synthetic category switching');
    await page.fill('#ticket-description', 'M1 synthetic request to review access requirements.');
    await category.selectOption('cat-ad-account');
    await expect(form.getByLabel('Operating System (required)')).toHaveCount(0);
    await expect(page.locator('#ticket-title')).toHaveValue('M1 synthetic category switching');
    await expect(page.locator('#ticket-description')).toHaveValue('M1 synthetic request to review access requirements.');
    await page.click('#submit-ticket-btn');
    const group = form.getByLabel('Target AD Security Group / Resource (required)');
    await expect(group).toBeFocused();
    expect(await group.evaluate(input => (input as HTMLInputElement).validationMessage)).toBeTruthy();
    await group.fill('Synthetic readers');
    await form.getByLabel('Business Justification (required)').fill('Review fixture access');
    await category.selectOption('cat-outlook-config');
    await expect(form.getByLabel('Operating System (required)')).toHaveValue('');
    await expect(form.getByLabel('Outlook Version')).toHaveValue('');
    await category.selectOption('cat-ad-account');
    await expect(group).toHaveValue('');
    await group.fill('Synthetic readers');
    await form.getByLabel('Business Justification (required)').fill('Review fixture access');
    const posted = page.waitForResponse(response => response.url().endsWith('/api/tickets') && response.request().method() === 'POST');
    await page.click('#submit-ticket-btn');
    const response = await posted;
    expect(response.status()).toBe(201);
    expect(response.request().postDataJSON().customFormPayload).toEqual({
      targetAdGroup: 'Synthetic readers', businessJustification: 'Review fixture access',
    });
    await expect(page.getByTestId('detail-ticket-status')).toHaveText('ASSIGNED_TO_IT');
  });
}


test('development sign-in waits for initialization and keeps the entered identity', async ({ page }) => {
  let release!: () => void;
  const identities = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/auth/identities', async route => {
    await identities;
    await route.continue();
  });
  await page.goto('/app');
  const button = page.locator('#login-submit-btn');
  const email = page.locator('#login-email-input');
  try {
    await expect(button).toBeDisabled();
    await email.fill('customer@example.test');
  } finally { release(); }
  await expect(button).toBeEnabled();
  await expect(email).toHaveValue('customer@example.test');
  await button.click();
  await expect(page.getByTestId('active-user-badge')).toContainText('Synthetic Customer');
});


test('the initial identity stays in the selector and can sign in with an empty email field', async ({ page }) => {
  await page.goto('/app');
  const button = page.locator('#login-submit-btn');
  await expect(button).toBeEnabled();
  await expect(page.locator('#login-email-input')).toHaveValue('');
  await expect(page.locator('#login-identity-select')).toHaveValue('employee@example.test');
  await button.click();
  await expect(page.getByTestId('active-user-badge')).toContainText('Synthetic Employee');
});


test('home composer keeps the employee’s draft when the dashboard refreshes in another language', async ({ page }) => {
  await page.goto('/app');
  await page.locator('#login-email-input').fill('employee@example.test');
  await page.locator('#login-submit-btn').click();
  const draft = page.locator('#quick-help-input');
  const text = 'I cannot send emails.';
  await draft.fill(text);
  const refresh = page.waitForResponse(response => new URL(response.url()).pathname === '/api/analytics/summary');
  await page.locator('#lang-select').selectOption('bn');
  expect((await refresh).ok()).toBe(true);
  await expect(draft).toHaveValue(text);
  // The optional form keeps the same category inference as before the redesign.
  await page.locator('#quick-help-form-link').click();
  await expect(page.locator('#ticket-description')).toHaveValue(text);
  await expect(page.locator('#ticket-category')).toHaveValue('cat-outlook-config');
  await expect(page.locator('#ticket-service-osPlatform')).toHaveValue('');
});

test('the home composer starts an Ask AIIT conversation that asks one follow-up question at a time', async ({ page }) => {
  await page.goto('/app');
  await page.locator('#login-email-input').fill('employee@example.test');
  await page.locator('#login-submit-btn').click();
  await expect(page.locator('#workspace-greeting')).toHaveText('How can we help you today?');
  await expect(page.locator('#metrics-container')).toBeHidden();
  await expect(page.locator('#workspace-navigation .tab-btn:visible')).toHaveCount(4);
  await page.locator('#quick-help-input').fill('My internet is not working at my desk');
  await page.locator('#quick-help-input').press('Enter');
  await expect(page.locator('#tab-assistant')).toBeVisible();
  await expect(page.locator('#assistant-messages')).toContainText('My internet is not working at my desk');
  await expect(page.getByRole('button', { name: 'Wi-Fi', exact: true })).toBeVisible();
  await expect(page.locator('#assistant-messages .ask-replies')).toHaveCount(1);
});

test('device health never reports a healthy device without monitoring data', async ({ page }) => {
  await page.goto('/app');
  await page.locator('#login-email-input').fill('employee@example.test');
  await page.locator('#login-submit-btn').click();
  await expect(page.locator('#home-device-health')).not.toContainText('Everything looks good');
  await openView(page, 'assets');
  await expect(page.locator('#device-health-container')).toBeVisible();
  await expect(page.locator('#device-health-container')).not.toContainText('Everything looks good');
  await expect(page.locator('#assets-container table')).toBeVisible();
});

test('reduce motion is a persistent account setting and the account menu closes with Escape', async ({ page }) => {
  await page.goto('/app');
  await page.locator('#login-email-input').fill('it@example.test');
  await page.locator('#login-submit-btn').click();
  await page.click('#account-menu-btn');
  await expect(page.locator('#account-menu')).toBeVisible();
  const toggle = page.locator('#motion-toggle');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  expect(await page.evaluate(() => document.documentElement.dataset.motion)).toBe('reduced');
  await page.keyboard.press('Escape');
  await expect(page.locator('#account-menu')).toBeHidden();
  await expect(page.locator('#account-menu-btn')).toBeFocused();
  await page.reload();
  expect(await page.evaluate(() => document.documentElement.dataset.motion)).toBe('reduced');
});

test('Ask AIIT rejects a credential from the home composer before saving the draft', async ({page}) => {
  await page.goto('/app');
  await page.locator('#login-email-input').fill('employee@example.test');
  await page.locator('#login-submit-btn').click();
  const input = page.locator('#quick-help-input');
  await input.fill('My password is fixture-secret');
  await input.press('Enter');
  await expect(page.locator('#assistant-feedback')).toContainText('Please remove passwords');
  const history = await page.evaluate(() => Object.entries(sessionStorage)
    .filter(([key]) => key.startsWith('aiit-ask:')).map(([,value]) => value).join(''));
  expect(history).not.toContain('fixture-secret');
});
