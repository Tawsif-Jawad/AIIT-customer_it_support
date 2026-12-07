import { openWorkspaceTab } from './workspace-navigation.ts';
import { test, expect } from '@playwright/test';
import { startOffice } from '../../scripts/synthetic/office.ts';
import { officeLogin } from '../../scripts/synthetic/scenarios.ts';

test('employee sees fixture-backed diagnostic evidence and rejects a proposed recovery', async ({ page, context }) => {
  test.skip(process.env.DB_REQUIRED !== 'true', 'Synthetic automation browser test requires a disposable PostgreSQL fixture');
  const office = await startOffice(0, false, false, undefined, true);
  try {
    const employee = office.snapshot.users.find(user => user.email === 'employee1@example.test')!;
    const { cookie } = await officeLogin(office, employee.email);
    expect(cookie).toBeTruthy();
    await context.addCookies([{ name: 'itsupport_session', value: cookie.slice('itsupport_session='.length), url: office.publicUrl, httpOnly: true }]);
    await page.goto(office.publicUrl + '/app');
    await expect(page.locator('#workspace-section')).toBeVisible();
    await openWorkspaceTab(page, 'create');
    await page.selectOption('#ticket-category', 'cat-internet-conn');
    await page.selectOption('#ticket-service-connectionType', 'Wired Ethernet');
    await page.fill('#ticket-service-floorLocation', 'Fictional desk');
    await page.fill('#ticket-title', 'DNS problem');
    await page.fill('#ticket-description', 'The synthetic DNS resolver is not responding.');
    office.network.fail('dns', employee.sbuId);
    await page.click('#submit-ticket-btn');
    await expect(page.getByTestId('detail-ticket-status')).toHaveText('AI_HANDLING');
    await expect(page.getByRole('heading', { name: 'Synthetic network diagnostic' })).toBeVisible();
    const worker = office.createAutomationWorker()!;
    expect(await worker.runOnce()).toBe(true);
    const run = await office.client.automationRun.findFirstOrThrow();
    office.network.repair('dns', employee.sbuId);
    await office.client.automationRun.update({ where: { id: run.id }, data: { availableAt: new Date(0) } });
    expect(await worker.runOnce()).toBe(true);
    await page.getByRole('button', { name: 'Refresh diagnostic' }).click();
    await expect(page.getByTestId('detail-ticket-status')).toHaveText('RESOLVED_PENDING_CONFIRMATION');
    await expect(page.getByText('Attempt 1 · DNS FAILURE · Gateway AVAILABLE, DNS UNAVAILABLE')).toBeVisible();
    await expect(page.locator('#btn-confirm-close')).toBeVisible();
    await page.locator('#btn-reopen-it').click();
    await expect(page.getByTestId('detail-ticket-status')).toHaveText('ASSIGNED_TO_IT');
  } finally {
    await office.close();
  }
});
