import { test, expect } from '@playwright/test';
import { startOffice } from '../../scripts/synthetic/office.ts';
import { officeLogin } from '../../scripts/synthetic/scenarios.ts';

test('fresh scoped IT review closes an unknown investigation without changing the outcome', async ({ page, context }) => {
  test.skip(process.env.DB_REQUIRED !== 'true', 'Reconciliation requires disposable PostgreSQL');
  const office = await startOffice(0, false, false, undefined, true, true);
  try {
    async function post(email: string, path: string, body: object) {
      const { cookie } = await officeLogin(office, email);
      const auth = await fetch(office.publicUrl + '/api/auth/me', { headers: { cookie } });
      const { csrfToken } = await auth.json();
      return fetch(office.publicUrl + '/api/' + path, {
        method: 'POST', body: JSON.stringify(body),
        headers: { cookie, origin: office.publicUrl, 'x-csrf-token': csrfToken, 'content-type': 'application/json' },
      });
    }
    const submitted = await post('employee1@example.test', 'tickets', {
      serviceCategoryId: 'cat-synthetic-self-unlock', title: 'Fictional unlock investigation',
      description: 'Please review my locked fixture account.',
    });
    expect(submitted.status).toBe(201);
    const { ticket } = await submitted.json();
    const binding = await office.client.automationExecutionAuthorization.findFirstOrThrow({ where: { run: { ticketId: ticket.id } } });
    expect((await post('it1@example.test', 'approvals/' + binding.approvalId + '/decide', {
      decision: 'APPROVED', decisionNotes: 'The fictional account and scope are verified.',
      expectedVersion: 0, bindingDigest: binding.digest,
    })).status).toBe(200);
    const claim = await office.automation!.claim();
    expect(claim).toBeTruthy();
    expect(await office.automation!.authorize(claim!)).toBe(true);
    office.unlockDirectory!.setUnavailable(true);
    await office.automation!.finish(claim!, { failure: 'UNKNOWN' });
    const worker = office.createAutomationWorker()!;
    for (let attempt = 0; attempt < 3; attempt++) {
      await office.client.automationRun.update({ where: { id: binding.runId }, data: { availableAt: new Date(0) } });
      expect(await worker.runOnce()).toBe(true);
    }
    const customer = await office.client.role.findUniqueOrThrow({ where: { name: 'CUSTOMER' } });
    await office.client.user.update({ where: { email: 'employee2@example.test' }, data: { roleId: customer.id } });
    expect((await post('employee2@example.test', 'automation-runs/' + binding.runId + '/reconciliation', {
      decision: 'CLOSE_UNRESOLVED', reason: 'This role cannot review an execution.', expectedVersion: 0,
    })).status).toBe(403);
    const { cookie } = await officeLogin(office, 'it7@example.test');
    expect(cookie).toBeTruthy();
    await context.addCookies([{ name: 'itsupport_session', value: cookie.slice('itsupport_session='.length), url: office.publicUrl, httpOnly: true }]);
    await page.goto(office.publicUrl + '/app');
    await expect(page.locator('#workspace-section')).toBeVisible();
    await page.click('button[data-tab="tickets"]');
    await page.locator('[data-ticket-id="' + ticket.id + '"]').click();
    await page.getByRole('button', { name: 'Review reconciliation' }).click();
    await expect(page.getByText(/UNKNOWN_OUTCOME/)).toBeVisible();
    await page.getByLabel('Disposition').selectOption('CLOSE_UNRESOLVED');
    await page.getByLabel('Reason', { exact: true }).fill('Fixture unavailable. Retain the unknown outcome.');
    await page.getByRole('button', { name: 'Record disposition' }).click();
    await expect(page.getByText('Reconciliation disposition recorded.')).toBeVisible();
    expect((await office.client.automationRun.findUniqueOrThrow({ where: { id: binding.runId } })).outcome).toBe('MANUAL_REVIEW_REQUIRED');
  } finally { await office.close(); }
});
