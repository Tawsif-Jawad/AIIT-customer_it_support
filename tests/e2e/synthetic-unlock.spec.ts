import { openWorkspaceTab } from './workspace-navigation.ts';
import { test, expect, type BrowserContext } from '@playwright/test';
import { startOffice } from '../../scripts/synthetic/office.ts';
import { officeLogin } from '../../scripts/synthetic/scenarios.ts';

test('employee submits fictional unlock, scoped IT reviews exact action and verifies completion', async ({ browser }) => {
  test.skip(process.env.DB_REQUIRED !== 'true', 'Synthetic unlock browser test requires disposable PostgreSQL');
  const office = await startOffice(0, false, false, undefined, true, true);
  const contexts: BrowserContext[] = [];
  try {
    async function signIn(email: string) {
      const { cookie } = await officeLogin(office, email);
      expect(cookie).toBeTruthy();
      const context = await browser.newContext();
      contexts.push(context);
      await context.addCookies([{ name: 'itsupport_session', value: cookie.slice('itsupport_session='.length), url: office.publicUrl, httpOnly: true }]);
      const page = await context.newPage();
      await page.goto(office.publicUrl + '/app');
      await expect(page.locator('#workspace-section')).toBeVisible();
      return page;
    }
    const employee = await signIn('employee1@example.test');
    await openWorkspaceTab(employee, 'create');
    await employee.selectOption('#ticket-category', 'cat-synthetic-self-unlock');
    await employee.fill('#ticket-title', 'Unlock my fictional account');
    await employee.fill('#ticket-description', 'My synthetic fixture account is locked.');
    await employee.click('#submit-ticket-btn');
    await expect(employee.getByRole('heading', { name: 'Fictional account unlock' })).toBeVisible();
    await expect(employee.getByText('AWAITING APPROVAL', { exact: true })).toBeVisible();

    const reviewer = await signIn('it1@example.test');
    await openWorkspaceTab(reviewer, 'approvals');
    const row = reviewer.getByRole('row').filter({ hasText: 'SYNTHETIC_ACCOUNT_UNLOCK' });
    await expect(row).toContainText('Fictional target FIC-001');
    await expect(row).toContainText('expectedRevision');
    await reviewer.locator('#approval-reason').fill('Verified the fictional account scope.');
    await row.getByRole('button', { name: 'Approve' }).click();
    await expect(row).toContainText('Execution QUEUED');
    expect(await office.createAutomationWorker()!.runOnce()).toBe(true);
    await employee.getByRole('button', { name: 'Refresh diagnostic' }).click();
    await expect(employee.getByText('SUCCEEDED · SYNTHETIC UNLOCK VERIFIED', { exact: true })).toBeVisible();
    await expect(employee.getByTestId('detail-ticket-status')).toHaveText('ASSIGNED_TO_IT');
    expect(office.unlockDirectory!.fixture.inspect('FIC-001')?.locked).toBe(false);
  } finally {
    for (const context of contexts) await context.close();
    await office.close();
  }
});
