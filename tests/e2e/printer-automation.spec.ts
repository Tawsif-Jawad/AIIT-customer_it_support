import { openWorkspaceTab } from './workspace-navigation.ts';
import { test, expect } from '@playwright/test';
import { startOffice } from '../../scripts/synthetic/office.ts';
import { officeLogin } from '../../scripts/synthetic/scenarios.ts';

test('printer queue evidence shows recovery and allows the requester to ask for IT', async ({ page, context }) => {
  test.skip(process.env.DB_REQUIRED !== 'true', 'Printer automation browser test requires disposable PostgreSQL');
  const office = await startOffice(0, false, false, undefined, true);
  try {
    const { cookie } = await officeLogin(office, 'employee1@example.test');
    expect(cookie).toBeTruthy();
    await context.addCookies([{ name: 'itsupport_session', value: cookie.slice('itsupport_session='.length), url: office.publicUrl, httpOnly: true }]);
    await page.goto(office.publicUrl + '/app');
    await expect(page.locator('#workspace-section')).toBeVisible();
    await openWorkspaceTab(page, 'create');
    await page.selectOption('#ticket-category', 'cat-synthetic-printer-queue');
    await page.fill('#ticket-title', 'Print queue unavailable');
    await page.fill('#ticket-description', 'The fictional employee reports a print queue failure.');
    await page.click('#submit-ticket-btn');
    await expect(page.getByTestId('detail-ticket-status')).toHaveText('AI_HANDLING');
    await expect(page.getByRole('heading', { name: 'Synthetic printer diagnostic' })).toBeVisible();
    const run = await office.client.automationRun.findFirstOrThrow();
    office.network.fail('printerQueue', run.sbuId);
    const worker = office.createAutomationWorker()!;
    expect(await worker.runOnce()).toBe(true);
    office.network.repair('printerQueue', run.sbuId);
    await office.client.automationRun.update({ where: { id: run.id }, data: { availableAt: new Date(0) } });
    expect(await worker.runOnce()).toBe(true);
    await page.getByRole('button', { name: 'Refresh diagnostic' }).click();
    await expect(page.getByText('Attempt 1 · PRINT QUEUE UNAVAILABLE · Printer AVAILABLE, queue UNAVAILABLE')).toBeVisible();
    await expect(page.getByText('Attempt 2 · PRINTER HEALTHY · Printer AVAILABLE, queue AVAILABLE')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Printing works · Close request' })).toBeVisible();
    expect((await office.client.ticket.findUniqueOrThrow({ where: { id: run.ticketId } })).resolvedAt).toBeNull();
    await page.locator('#btn-reopen-it').click();
    await expect(page.getByTestId('detail-ticket-status')).toHaveText('ASSIGNED_TO_IT');
  } finally {
    await office.close();
  }
});
