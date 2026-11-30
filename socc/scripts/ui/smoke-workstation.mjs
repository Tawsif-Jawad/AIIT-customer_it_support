// Visual smoke of the redesigned workstation (real VM calls; read-only except none).
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
const ROOT = resolve(import.meta.dirname, '../..');
const { chromium } = createRequire(join(ROOT, '../package.json'))('@playwright/test');
const OUT = join(ROOT, 'docs/socc-3.0/ui-simplification/screenshots/after');
const BASE = 'http://127.0.0.1:17651';
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 } });
const page = await ctx.newPage(); const errors = [];
page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(BASE + '/workstation'); await page.waitForSelector('.wsx-app');
await page.screenshot({ path: join(OUT, '10-workstation-desktop.png') });
await page.click('#app-email'); await page.waitForSelector('.wsx-mail-row, .wsx-problem', { timeout: 20000 });
await page.screenshot({ path: join(OUT, '11-email-inbox.png') });
await page.locator('.wsx-mail-row').first().click(); await page.waitForTimeout(300);
await page.screenshot({ path: join(OUT, '12-email-open.png') });
for (const [id, file] of [['web', '13-office-website.png'], ['files', '14-my-files.png'], ['apps', '15-office-apps.png'], ['computer', '16-my-computer.png'], ['support', '17-it-support.png']]) {
  await page.goto(BASE + '/workstation#' + id); await page.waitForTimeout(id === 'web' ? 300 : 2500);
  if (id === 'web') { await page.click('#ws-browse-btn'); await page.waitForSelector('.wsx-page, .wsx-problem', { timeout: 15000 }); }
  await page.screenshot({ path: join(OUT, file), fullPage: true });
}
console.log('errors:', errors);
await browser.close();
