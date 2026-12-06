import { openWorkspaceTab } from './workspace-navigation.ts';
import { test, expect } from '@playwright/test';
import { startOffice } from '../../scripts/synthetic/office.ts';
import { officeLogin } from '../../scripts/synthetic/scenarios.ts';

test('Outlook guidance shows its source and waits for employee confirmation', async ({ page, context }) => {
  test.skip(process.env.DB_REQUIRED !== 'true', 'Synthetic automation browser test requires disposable PostgreSQL');
  const office = await startOffice(0, false, false, undefined, true);
  try {
    const { cookie } = await officeLogin(office, 'employee1@example.test');
    expect(cookie).toBeTruthy();
    await context.addCookies([{ name: 'itsupport_session', value: cookie.slice('itsupport_session='.length), url: office.publicUrl, httpOnly: true }]);
    await page.goto(office.publicUrl + '/app');
    await expect(page.locator('#workspace-section')).toBeVisible();
    await openWorkspaceTab(page, 'create');
    await page.selectOption('#ticket-category', 'cat-outlook-config');
    await page.selectOption('#ticket-service-osPlatform', 'macOS');
    await page.fill('#ticket-title', 'Outlook account setup');
    await page.fill('#ticket-description', 'The fictional employee wants to set up their Outlook profile.');
    await page.click('#submit-ticket-btn');
    await expect(page.getByTestId('detail-ticket-status')).toHaveText('AI_HANDLING');
    await expect(page.getByRole('heading', { name: 'Synthetic Outlook guidance' })).toBeVisible();
    expect(await office.createAutomationWorker()!.runOnce()).toBe(true);
    await page.getByRole('button', { name: 'Refresh guidance' }).click();
    await expect(page.getByText(/Source synthetic-outlook-setup v1\.0\.0/)).toBeVisible();
    await expect(page.getByTestId('detail-ticket-status')).toHaveText('RESOLVED_PENDING_CONFIRMATION');
    const run = await office.client.automationRun.findFirstOrThrow({ include: { ticket: true } });
    expect(run.ticket.resolvedAt).toBeNull();
    await page.getByRole('button', { name: 'The guidance worked · Close request' }).click();
    await expect(page.getByTestId('detail-ticket-status')).toHaveText('CLOSED');
    expect((await office.client.ticket.findUniqueOrThrow({ where: { id: run.ticketId } })).resolvedAt).not.toBeNull();
  } finally {
    await office.close();
  }
});
