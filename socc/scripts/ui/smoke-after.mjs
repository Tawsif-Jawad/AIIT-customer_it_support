// Quick visual smoke of the simplified UI (read-only: creates no problems).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
const ROOT = resolve(import.meta.dirname, '../..');
const { chromium } = createRequire(join(ROOT, '../package.json'))('@playwright/test');
const OUT = join(ROOT, 'docs/socc-3.0/ui-simplification/screenshots/after');
const BASE = 'http://127.0.0.1:17651';
const token = readFileSync(join(ROOT, 'data/v3-runtime/operator-token'), 'utf8').trim();
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
await page.goto(BASE + '/');
await page.waitForSelector('#login[open]');
await page.screenshot({ path: join(OUT, '01-login.png') });
await page.fill('#access-code', token); await page.click('#login-submit');
await page.waitForSelector('#home .s-card', { timeout: 20000 });
await page.screenshot({ path: join(OUT, '02-home.png'), fullPage: true });
for (const p of ['employees', 'problems', 'activity', 'settings']) {
  await page.goto(BASE + '/#' + p); await page.waitForTimeout(1200);
  await page.screenshot({ path: join(OUT, `03-${p}.png`), fullPage: true });
}
await page.goto(BASE + '/#home'); await page.click('#home-create'); await page.waitForTimeout(500);
await page.screenshot({ path: join(OUT, '04-wizard-step1.png'), fullPage: true });
await page.check('#who-employee-001', { force: true }); await page.getByRole('button', { name: 'Next' }).click();
await page.screenshot({ path: join(OUT, '05-wizard-step2.png'), fullPage: true });
await page.check('#what-mail-incoming-block', { force: true }); await page.getByRole('button', { name: 'Next' }).click();
await page.screenshot({ path: join(OUT, '06-wizard-step3.png'), fullPage: true });
await page.goto(BASE + '/#v3-office'); await page.waitForSelector('#v3-root .v3-card', { timeout: 20000 });
await page.screenshot({ path: join(OUT, '07-advanced-tools-infrastructure.png') });
await page.goto(BASE + '/#overview'); await page.waitForTimeout(800);
await page.screenshot({ path: join(OUT, '08-advanced-tools-practice-simulator.png') });
console.log('errors:', errors);
await browser.close();
