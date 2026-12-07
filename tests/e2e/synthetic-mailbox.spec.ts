import { openWorkspaceTab } from './workspace-navigation.ts';
import { test, expect, type BrowserContext } from '@playwright/test';
import { startOffice } from '../../scripts/synthetic/office.ts';
import { officeLogin } from '../../scripts/synthetic/scenarios.ts';

test('employee requests fictional mailbox, IT approves the bound address and readback verifies it', async ({ browser }) => {
  test.skip(process.env.DB_REQUIRED !== 'true', 'Synthetic mailbox browser test requires disposable PostgreSQL');
  const office = await startOffice(0, false, false, undefined, true, true, undefined, true);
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
    await employee.selectOption('#ticket-category', 'cat-synthetic-mailbox');
    await employee.fill('#ticket-title', 'Provision a fictional mailbox');
    await employee.fill('#ticket-description', 'I need a mailbox in this fictional office.');
    await employee.click('#submit-ticket-btn');
    await expect(employee.getByRole('heading', { name: 'Fictional mailbox provisioning' })).toBeVisible();
    await expect(employee.getByText('AWAITING APPROVAL', { exact: true })).toBeVisible();

    const reviewer = await signIn('it1@example.test');
    await openWorkspaceTab(reviewer, 'approvals');
    const row = reviewer.getByRole('row').filter({ hasText: 'SYNTHETIC_MAILBOX_PROVISION' });
    await expect(row).toContainText('Fictional target FIC-001');
    await expect(row).toContainText('fic-001@example.test');
    await reviewer.locator('#approval-reason').fill('Verified the fictional account scope.');
    await row.getByRole('button', { name: 'Approve' }).click();
    await expect(row).toContainText('Execution QUEUED');
    expect(await office.createAutomationWorker()!.runOnce()).toBe(true);
    await employee.getByRole('button', { name: 'Refresh diagnostic' }).click();
    await expect(employee.getByText('SUCCEEDED · SYNTHETIC MAILBOX VERIFIED', { exact: true })).toBeVisible();
    await expect(employee.getByTestId('detail-ticket-status')).toHaveText('ASSIGNED_TO_IT');
    expect((await office.mailboxDirectory!.fixture.inspect('FIC-001'))?.address).toBe('fic-001@example.test');
  } finally {
    for (const context of contexts) await context.close();
    await office.close();
  }
});
