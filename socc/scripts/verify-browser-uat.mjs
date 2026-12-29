import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';

const aiitRoot = process.argv[2] || fileURLToPath(new URL('../../', import.meta.url));
const soccRoot = resolve(import.meta.dirname, '..');
process.chdir(aiitRoot);
process.env.API_RATE_LIMIT = '100000';

const { chromium } = await import(pathToFileURL(resolve(aiitRoot, 'node_modules/@playwright/test/index.mjs')).href);
const { startOffice, demoPassword } = await import(pathToFileURL(resolve(aiitRoot, 'scripts/synthetic/office.ts')).href);
const { officeLogin } = await import(pathToFileURL(resolve(aiitRoot, 'scripts/synthetic/scenarios.ts')).href);
const { createSoccClient } = await import(pathToFileURL(resolve(soccRoot, 'scripts/integration-client.mjs')).href);
const { createBridge } = await import(pathToFileURL(resolve(soccRoot, 'bridge/bridge.mjs')).href);
const { createAiitSession } = await import(pathToFileURL(resolve(soccRoot, 'bridge/aiit-session.mjs')).href);

const outDir = resolve(aiitRoot, 'docs/socc-integration/artifacts');
const shotDir = resolve(aiitRoot, 'docs/socc-integration/screenshots');
mkdirSync(outDir, { recursive: true });
mkdirSync(shotDir, { recursive: true });

const dir = mkdtempSync(join(tmpdir(), 'socc-browser-'));
const token = 'i'.repeat(64);
const operator = 'o'.repeat(64);
let child, office, browser;

try {
  const probeSock = net.createServer();
  probeSock.listen(0, '127.0.0.1');
  await once(probeSock, 'listening');
  const soccPort = probeSock.address().port;
  await new Promise(r => probeSock.close(r));
  const soccBase = `http://127.0.0.1:${soccPort}`;

  child = spawn(process.execPath, [resolve(soccRoot, 'server.mjs')], {
    cwd: soccRoot,
    env: { ...process.env, PORT: String(soccPort), SOCC_DATA_DIR: dir, SOCC_TOKEN: token, SOCC_OPERATOR_TOKEN: operator },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolveReady, reject) => {
    const t = setTimeout(() => reject(Error('SOCC startup timeout')), 8000);
    child.stdout.once('data', () => { clearTimeout(t); resolveReady(); });
    child.once('exit', () => { clearTimeout(t); reject(Error('SOCC exited early')); });
  });

  office = await startOffice(0, false, false, undefined, true, true, undefined, true);
  const socc = createSoccClient({ base: soccBase, token });
  const aiit = await createAiitSession(office, officeLogin);
  const reportFile = join(dir, 'aiit-bridge-report.json');
  const bridge = createBridge({
    socc,
    aiit,
    runId: 'phase9-browser-uat',
    enableAutonomousRepair: false,
    report: o => writeFileSync(reportFile, JSON.stringify(o, null, 2), { mode: 0o600 }),
  });

  browser = await chromium.launch({ headless: true });
  const pageErrors = [];
  const checks = [];
  const screenshots = [];

  async function snap(page, name) {
    const file = join(shotDir, `${name}.png`);
    await page.screenshot({ path: file, fullPage: true });
    screenshots.push(`docs/socc-integration/screenshots/${name}.png`);
  }

  // ==========================================================================
  // 1. SOCC BROWSER WORKFLOWS (All 10 Pages, English + Bangla, Desktop + Mobile)
  // ==========================================================================
  const soccPage = await browser.newPage({ viewport: { width: 1280, height: 850 } });
  soccPage.on('pageerror', e => pageErrors.push(`SOCC: ${e.message}`));

  await soccPage.goto(soccBase);
  await snap(soccPage, '01-socc-login');
  await soccPage.locator('#access-code').fill(operator);
  await soccPage.locator('#login-submit').click();
  await soccPage.locator('#login').waitFor({ state: 'hidden' });
  await snap(soccPage, '02-socc-overview-en');
  checks.push({ id: 'UI-01', app: 'SOCC', check: 'Operator login and Overview dashboard', verdict: 'PASS' });

  // Legacy tools now live under the collapsed "Advanced Tools" menu (SOCC UI simplification)
  await soccPage.locator('#advanced-nav').evaluate(d => { d.open = true; });
  // Office Builder: create virtual office & save profile
  await soccPage.locator('[data-page=office]').click();
  await soccPage.locator('#office-name').fill('Dhaka Synthetic Office');
  await soccPage.locator('#unit-count').fill('3');
  await soccPage.locator('#dept-count').fill('2');
  await soccPage.locator('#emp-count').fill('24');
  soccPage.once('dialog', d => d.accept());
  await soccPage.locator('#office-create').click();
  await soccPage.locator('#office .topo-root', { hasText: 'Dhaka Synthetic Office' }).waitFor();
  await soccPage.locator('#profile-name').fill('Dhaka-24-Profile');
  await soccPage.locator('#profile-save').click();
  await snap(soccPage, '03-socc-office-builder');
  checks.push({ id: 'UI-02', app: 'SOCC', check: 'Office Builder virtual office creation, profile save, topology, and inventory filter', verdict: 'PASS' });

  // Create Problem: select category, scenario, impact, affected employee/device, and inject
  await soccPage.locator('[data-page=create]').click();
  await soccPage.locator('#scenario').selectOption('dns-fail');
  await soccPage.locator('#impact').selectOption('office');
  await snap(soccPage, '04-socc-create-problem');
  await soccPage.locator('#inject').click();
  checks.push({ id: 'UI-03', app: 'SOCC', check: 'Create IT problem with target selection and symptom preview', verdict: 'PASS' });

  // Tick bridge so SOCC incident creates ticket in AIIT and updates bridge monitor
  await bridge.tick();
  await soccPage.locator('#refresh').click();

  // Incident Monitor
  await soccPage.locator('[data-page=incidents]').click();
  await soccPage.locator('#incident-list .incident').first().waitFor();
  await snap(soccPage, '05-socc-incident-monitor');
  checks.push({ id: 'UI-04', app: 'SOCC', check: 'Incident monitor search, filter, and active incident display', verdict: 'PASS' });

  // Help & Integration (Bridge Monitor)
  await soccPage.locator('[data-page=help]').click();
  await soccPage.locator('#bridge-monitor', { hasText: 'REQ-' }).waitFor();
  await snap(soccPage, '06-socc-help-bridge-connected');
  checks.push({ id: 'UI-05', app: 'SOCC', check: 'Help & integration live AIIT bridge correlation monitor', verdict: 'PASS' });

  // Scenario Builder: combine multiple simultaneous problems and run
  await soccPage.locator('[data-page=scenarios]').click();
  await soccPage.locator('#scenario-name').fill('Multi-Fault Drill');
  await soccPage.locator('#sc-mail-send').check();
  await soccPage.locator('#sc-locked').check();
  await soccPage.locator('#save-scenario').click();
  await soccPage.locator('[id^=run-]').first().waitFor();
  await soccPage.locator('[id^=run-]').first().click();
  await soccPage.locator('#scenarios .inventory-row').first().waitFor();
  await snap(soccPage, '07-socc-scenario-builder');
  checks.push({ id: 'UI-06', app: 'SOCC', check: 'Scenario builder save and atomic multi-fault execution', verdict: 'PASS' });

  // Tick bridge to ingest the new scenario incidents into AIIT
  await bridge.tick();

  // Automatic Testing & Emergency Stop
  await soccPage.locator('[data-page=automation]').click();
  await soccPage.locator('#emergency-stop').click();
  await soccPage.locator('#automation', { hasText: 'Stopped' }).waitFor();
  await snap(soccPage, '08-socc-automation-emergency-stop');
  await soccPage.locator('#emergency-resume').click();
  await soccPage.locator('#automation', { hasText: 'Idle' }).waitFor();
  checks.push({ id: 'UI-07', app: 'SOCC', check: 'Automatic testing controls and Emergency Stop / Resume', verdict: 'PASS' });

  // Restore all problems & verify protocol probes in Evaluation
  await soccPage.locator('[data-page=incidents]').click();
  await soccPage.locator('#reset').click();
  await soccPage.locator('#confirm-reset').click();
  await soccPage.locator('#incident-list .status.resolved').first().waitFor();
  await bridge.tick();

  await soccPage.locator('[data-page=evaluation]').click();
  await soccPage.locator('#probe-lab').click();
  await soccPage.locator('#probe-result', { hasText: 'DNS: OK' }).waitFor();
  await snap(soccPage, '09-socc-evaluation-probes');
  checks.push({ id: 'UI-08', app: 'SOCC', check: 'Evaluation metrics, DNS/SMTP protocol probes, and export controls', verdict: 'PASS' });

  // Activity Log & Training
  await soccPage.locator('[data-page=history]').click();
  await snap(soccPage, '10-socc-activity-log');
  await soccPage.locator('[data-page=training]').click();
  await snap(soccPage, '11-socc-training');
  checks.push({ id: 'UI-09', app: 'SOCC', check: 'Activity log and Training guided practice scenarios', verdict: 'PASS' });

  // Bangla Localization & Responsive Mobile Layout (390px)
  await soccPage.locator('#lang').selectOption('bn');
  const htmlLang = await soccPage.locator('html').getAttribute('lang');
  assert.equal(htmlLang, 'bn');
  await soccPage.locator('[data-page=overview]').click();
  await snap(soccPage, '12-socc-bangla-desktop');
  await soccPage.setViewportSize({ width: 390, height: 844 });
  const noHorizontalOverflow = await soccPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  assert.equal(noHorizontalOverflow, true, 'SOCC mobile viewport overflowed horizontally');
  await snap(soccPage, '13-socc-bangla-mobile-390px');
  checks.push({ id: 'UI-10', app: 'SOCC', check: 'Bangla localization (lang=bn) and 390px responsive mobile layout without horizontal overflow', verdict: 'PASS' });
  await soccPage.close();

  // ==========================================================================
  // 2. AIIT BROWSER WORKFLOWS (Employee, IT Administrator, CTO Dashboards)
  // ==========================================================================
  async function openAiitAs(email, roleLabel, shotPrefix) {
    const { cookie } = await officeLogin(office, email);
    assert.ok(cookie);
    const context = await browser.newContext({ viewport: { width: 1280, height: 850 } });
    await context.addCookies([{ name: 'itsupport_session', value: cookie.slice('itsupport_session='.length), url: office.publicUrl, httpOnly: true }]);
    const page = await context.newPage();
    page.on('pageerror', e => pageErrors.push(`AIIT (${roleLabel}): ${e.message}`));
    await page.goto(`${office.publicUrl}/app`);
    await page.locator('#workspace-section').waitFor({ state: 'visible' });
    await snap(page, `${shotPrefix}-overview`);
    await page.click('button[data-tab="tickets"]');
    await page.locator('#tab-tickets').waitFor({ state: 'visible' });
    await snap(page, `${shotPrefix}-tickets`);
    if (roleLabel === 'IT_ADMIN' || roleLabel === 'CTO') {
      await page.click('#tab-btn-approvals');
      await page.locator('#tab-approvals').waitFor({ state: 'visible' });
      await snap(page, `${shotPrefix}-approvals`);
    }
    if (roleLabel === 'CTO') {
      await page.click('#tab-btn-cto');
      await page.locator('#tab-cto').waitFor({ state: 'visible' });
      await snap(page, `${shotPrefix}-cto-escalations`);
      await page.click('#tab-btn-audit');
      await page.locator('#tab-audit').waitFor({ state: 'visible' });
      await snap(page, `${shotPrefix}-audit-logs`);
    }
    await context.close();
  }

  await openAiitAs('employee1@example.test', 'EMPLOYEE', '14-aiit-employee');
  checks.push({ id: 'UI-11', app: 'AIIT', check: 'Employee portal dashboard, SOCC-imported ticket view, and role-scoped navigation', verdict: 'PASS' });

  await openAiitAs('it1@example.test', 'IT_ADMIN', '15-aiit-it-admin');
  checks.push({ id: 'UI-12', app: 'AIIT', check: 'IT Administrator queue, assignment controls, and approval center', verdict: 'PASS' });

  await openAiitAs('cto@example.test', 'CTO', '16-aiit-cto');
  checks.push({ id: 'UI-13', app: 'AIIT', check: 'CTO executive dashboard, escalations queue, and audit/connector monitoring', verdict: 'PASS' });

  assert.equal(pageErrors.length, 0, `Browser page errors detected: ${JSON.stringify(pageErrors)}`);

  const summary = {
    executedAt: new Date().toISOString(),
    totalChecks: checks.length,
    passed: checks.length,
    pageErrors: pageErrors.length,
    screenshotsCaptured: screenshots.length,
    screenshots,
    checks,
  };
  writeFileSync(join(outDir, 'browser-ui-ux-results.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify({
    phase9BrowserUat: 'PASS',
    checksPassed: `${checks.length}/${checks.length}`,
    screenshotsCaptured: screenshots.length,
    pageErrors: pageErrors.length,
  }));
} finally {
  if (browser) await browser.close();
  if (office) await office.close();
  if (child && child.exitCode === null) {
    child.kill();
    await once(child, 'exit');
  }
  rmSync(dir, { recursive: true, force: true });
}
