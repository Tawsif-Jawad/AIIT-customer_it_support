import { expect, type Page } from '@playwright/test';

/**
 * Opens a workspace view the way a person would in the role-based navigation (2026-12 redesign):
 * primary and secondary views live in the sidebar (a drawer below 768px), profile/help/services in the
 * account menu, Ask AIIT and the request form start from Home for employees.
 */
export async function openView(page: Page, name: string): Promise<void> {
  const where = await page.evaluate(view => {
    const button = document.querySelector(`button[data-tab="${view}"]`);
    if (!button) return 'none';
    if (button.closest('#account-menu-views')) return 'menu';
    if (button.closest('#nav-primary') || button.closest('#nav-secondary')) return 'nav';
    if (button.id === 'quick-create') return 'heading';
    return 'parked';
  }, name);
  if (where === 'menu') {
    await page.click('#account-menu-btn');
    await page.click(`#account-menu-views button[data-tab="${name}"]`);
  } else if (where === 'nav') {
    if (await page.evaluate(() => innerWidth < 768 && !document.body.classList.contains('nav-open'))) await page.click('#app-menu');
    await page.click(`#workspace-navigation button[data-tab="${name}"]`);
  } else if (name === 'create') {
    if (!(await page.locator('#quick-create').isVisible())) await openView(page, 'dashboard');
    if (await page.locator('#quick-create').isVisible()) await page.click('#quick-create');
    else await page.click('#quick-help-form-link');
  } else if (name === 'assistant') {
    await openView(page, 'dashboard');
    await page.click('#home-open-chat');
  } else {
    throw new Error(`View ${name} is not reachable for this role (${where})`);
  }
  await expect(page.locator('#tab-' + name)).toBeVisible();
}

/** Signs out through the account menu. */
export async function signOut(page: Page): Promise<void> {
  await page.click('#account-menu-btn');
  await page.click('#logout-btn');
}
