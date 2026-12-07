#!/usr/bin/env node
// Bangla, accessibility (labels, names, keyboard, focus, contrast) and responsive checks
// for the simplified SOCC and workstation. Read-only: creates no problems.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
const ROOT = resolve(import.meta.dirname, '../..');
const { chromium } = createRequire(join(ROOT, '../package.json'))('@playwright/test');
const OUT = join(ROOT, 'docs/socc-3.0/ui-simplification/screenshots/after');
const SOCC = 'http://127.0.0.1:17651';
const token = readFileSync(join(ROOT, 'data/v3-runtime/operator-token'), 'utf8').trim();
const res = { checks: [] };
const ok = (name, extra = {}) => { res.checks.push({ name, verdict: 'PASS', ...extra }); console.log('PASS', name); };

// --- contrast of the design tokens actually used for text ---
const lum = hex => { const c = hex.match(/\w\w/g).map(x => parseInt(x, 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const pairs = [['body text', '17212b', 'f5f7fa'], ['muted text', '4f5d6b', 'ffffff'], ['primary button', 'ffffff', '1d5fc4'], ['green chip', '16703f', 'e6f4ec'], ['amber chip', '8a5300', 'fff4dc'], ['red chip', 'a32626', 'fdeaea'], ['blue chip', '174c9c', 'e8f0fc'], ['grey chip', '5b6673', 'eef1f4'], ['danger button', 'ffffff', 'a32626'], ['nav text', 'dce9ef', '1b2733']];
const contrast = pairs.map(([n, f, b]) => ({ pair: n, ratio: Math.round(ratio(f, b) * 100) / 100 }));
for (const c of contrast) assert.ok(c.ratio >= 4.5, `${c.pair} contrast ${c.ratio} < 4.5`);
ok('Text colour contrast ≥ 4.5:1 for all status and button colours', { contrast });

async function a11yAudit(page, where) {
  const issues = await page.evaluate(() => {
    const out = [];
    const visible = e => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
    for (const e of document.querySelectorAll('input,select,textarea')) {
      if (!visible(e) || e.type === 'hidden') continue;
      const named = e.labels?.length || e.getAttribute('aria-label') || e.getAttribute('aria-labelledby');
      if (!named) out.push('unlabelled ' + e.tagName + '#' + e.id);
    }
    for (const e of document.querySelectorAll('button,a[href]')) {
      if (!visible(e)) continue;
      if (!(e.textContent.trim() || e.getAttribute('aria-label'))) out.push('unnamed ' + e.tagName + ' ' + e.outerHTML.slice(0, 60));
      const r = e.getBoundingClientRect(); if (e.tagName === 'BUTTON' && r.height < 32) out.push('small target ' + e.textContent.trim().slice(0, 30));
    }
    if (document.documentElement.scrollWidth > window.innerWidth + 1) out.push(`horizontal overflow ${document.documentElement.scrollWidth} > ${window.innerWidth}`);
    return out;
  });
  assert.deepEqual(issues, [], `${where}: ${issues.join('; ')}`);
}

const browser = await chromium.launch({ headless: true });
try {
  // ---------- desktop English: labels, names, keyboard ----------
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
  const page = await ctx.newPage();
  await page.goto(SOCC + '/');
  await page.locator('#login').waitFor({ state: 'visible' });
  await a11yAudit(page, 'login');
  await page.fill('#access-code', token); await page.keyboard.press('Enter');
  await page.waitForSelector('#home .s-card');
  for (const p of ['home', 'employees', 'problems', 'activity', 'settings', 'new-problem']) {
    await page.goto(SOCC + '/#' + p); await page.waitForTimeout(700); await a11yAudit(page, p);
  }
  ok('Every visible control has a label or name; buttons ≥ 32px; no overflow (desktop)');

  // keyboard: skip link first, then complete wizard step 1 with keys only
  await page.goto(SOCC + '/#home'); await page.waitForSelector('#home .s-card');
  await page.reload(); await page.waitForSelector('#home .s-card');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.className), 'skip', 'First Tab reaches the skip link');
  await page.locator('#home-create').focus(); await page.keyboard.press('Enter');
  await page.waitForSelector('#who-employee-001');
  await page.locator('#who-employee-001').focus(); await page.keyboard.press('Space');
  const outline = await page.evaluate(() => getComputedStyle(document.activeElement.closest('label')).outlineStyle);
  assert.notEqual(outline, 'none', 'Selected choice shows a visible focus ring');
  await page.screenshot({ path: join(OUT, '30-keyboard-focus-wizard.png') });
  await page.getByRole('button', { name: 'Next', exact: true }).focus(); await page.keyboard.press('Enter');
  await page.waitForSelector('#what-mail-incoming-block');
  ok('Keyboard: skip link, wizard choice with Space, Next with Enter, visible focus ring');

  // ---------- Bangla ----------
  await page.goto(SOCC + '/#home');
  await page.selectOption('#lang', 'bn'); await page.waitForTimeout(600);
  const bnHome = await page.locator('main').innerText();
  for (const s of ['অফিসের সংক্ষিপ্ত চিত্র', 'আইটি সমস্যা তৈরি করুন', 'মোট কর্মী', 'স্বাভাবিকভাবে কাজ করছে']) assert.ok(bnHome.includes(s), 'Bangla home: ' + s);
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'bn');
  await page.screenshot({ path: join(OUT, '40-bn-home.png'), fullPage: true });
  await page.goto(SOCC + '/#home'); await page.waitForSelector('#home-create'); await page.click('#home-create');
  await page.locator('label[for="who-employee-001"]').click();
  await page.getByRole('button', { name: 'পরবর্তী', exact: true }).click();
  assert.ok((await page.locator('main').innerText()).includes('ইমেইল আসছে না'));
  await page.screenshot({ path: join(OUT, '41-bn-wizard-step2.png'), fullPage: true });
  for (const p of ['problems', 'activity']) { await page.goto(SOCC + '/#' + p); await page.waitForTimeout(700); await page.screenshot({ path: join(OUT, `42-bn-${p}.png`), fullPage: true }); }
  const ws = await ctx.newPage();
  await ws.goto(SOCC + '/workstation'); await ws.waitForSelector('.wsx-app');
  assert.ok((await ws.locator('body').innerText()).includes('স্বাগতম, কর্মী ০১'), 'Workstation follows the chosen language');
  await ws.screenshot({ path: join(OUT, '43-bn-workstation.png') });
  await ws.click('#app-email'); await ws.waitForSelector('.wsx-mail-list, .wsx-problem', { timeout: 20000 });
  await ws.screenshot({ path: join(OUT, '44-bn-workstation-email.png') });
  await a11yAudit(ws, 'workstation email (bn)');
  await page.selectOption('#lang', 'en');
  ok('Bangla: SOCC Home, wizard, Problems, History and workstation translated');
  await ws.close();

  // ---------- mobile + tablet ----------
  for (const [label, vp] of [['mobile', { width: 390, height: 844 }], ['tablet', { width: 820, height: 1180 }]]) {
    const m = await browser.newContext({ viewport: vp, deviceScaleFactor: 2, isMobile: label === 'mobile', hasTouch: true });
    await m.addInitScript(tok => sessionStorage.setItem('socc-operator', tok), token);
    const mp = await m.newPage();
    for (const p of ['home', 'problems', 'new-problem']) {
      await mp.goto(SOCC + '/#' + p); await mp.waitForTimeout(1500); await a11yAudit(mp, `${label} ${p}`);
      if (label === 'mobile') await mp.screenshot({ path: join(OUT, `50-mobile-${p}.png`), fullPage: true });
    }
    for (const p of ['desktop', 'email', 'files', 'apps', 'support']) {
      await mp.goto(SOCC + '/workstation#' + p); await mp.waitForTimeout(['email', 'files'].includes(p) ? 4000 : 1200); await a11yAudit(mp, `${label} workstation ${p}`);
      if (label === 'mobile') await mp.screenshot({ path: join(OUT, `51-mobile-workstation-${p}.png`), fullPage: true });
    }
    await m.close();
    ok(`${label}: no horizontal overflow, labelled controls, usable targets`);
  }
  res.verdict = 'PASS';
} catch (e) { res.verdict = 'FAIL'; res.error = String(e?.stack || e); console.error(e); process.exitCode = 1; }
finally {
  mkdirSync(join(ROOT, 'docs/socc-3.0/ui-simplification/evidence'), { recursive: true });
  writeFileSync(join(ROOT, 'docs/socc-3.0/ui-simplification/evidence/language-a11y-responsive.json'), JSON.stringify(res, null, 2));
  await browser.close();
}
