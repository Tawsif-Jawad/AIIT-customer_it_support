import { expect, type Page } from '@playwright/test';

export async function revealWorkspaceTab(page: Page, name: string) {
  await expect(page.locator('#workspace-section')).toBeVisible();
  const tab = page.locator('#tab-btn-' + name);
  const group = tab.locator('xpath=ancestor::details[contains(@class, "nav-group")]');
  if (await group.count() && !(await group.evaluate((element: HTMLDetailsElement) => element.open))) {
    await group.locator('summary').click();
  }
  return tab;
}

export async function openWorkspaceTab(page: Page, name: string) {
  await (await revealWorkspaceTab(page, name)).click();
}
