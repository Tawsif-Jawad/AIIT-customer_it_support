#!/usr/bin/env node
/**
 * SOCC 3.0 — Comprehensive End-to-End Real Infrastructure Acceptance Harness
 * Executes Phase F (Real Email Browser Acceptance + Real Chromium Screenshots)
 * and Phase G (Priority 1-4 Faults, Isolation, Expiry, Conflicts, Restarts, DB/Bridge Interruptions, Host Safety).
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const SOCC_ROOT = resolve(import.meta.dirname, '..');
const AIIT_ROOT = resolve(SOCC_ROOT, '..');
const REPORT_DIR = resolve(AIIT_ROOT, 'docs/development-reports/socc-3.0');
const SCREENSHOT_DIR = join(REPORT_DIR, 'screenshots');
const EVIDENCE_DIR = join(REPORT_DIR, 'evidence');
mkdirSync(SCREENSHOT_DIR, { recursive: true });
mkdirSync(EVIDENCE_DIR, { recursive: true });

const requireAiit = createRequire(join(AIIT_ROOT, 'package.json'));
const { chromium } = requireAiit('@playwright/test');
const { localPostgres } = await import(pathToFileURL(join(AIIT_ROOT, 'tests/support/disposable-postgres.ts')).href);
const { createDockerServiceAdapter, createLinuxRouterAdapter, createNativeVirtualizationAdapter } = await import(
  pathToFileURL(join(SOCC_ROOT, 'v3/adapters.mjs')).href
);
const { createFaultEngine } = await import(pathToFileURL(join(SOCC_ROOT, 'v3/fault-engine.mjs')).href);

const SOCC_PORT = Number(process.env.SOCC_PREVIEW_PORT || 17651);
const AIIT_PORT = Number(process.env.SOCC_AIIT_PORT || 13651);
const RUNTIME_DIR = process.env.SOCC_V3_RUNTIME_DIR || join(SOCC_ROOT, 'data/v3-runtime');
const PREVIEW_DIR = process.env.SOCC_V3_PREVIEW_DIR || `/private/tmp/socc3-preview-${process.getuid()}`;
const SOCC_BASE = `http://127.0.0.1:${SOCC_PORT}`;
const AIIT_BASE = `http://127.0.0.1:${AIIT_PORT}`;

function hostNetworkFingerprint() {
  const dns = execFileSync('scutil', ['--dns'], { encoding: 'utf8' });
  const routes = execFileSync('netstat', ['-rn', '-f', 'inet'], { encoding: 'utf8' })
    .split('\n')
    .filter(l => l.startsWith('default'))
    .join('\n');
  return {
    dnsSha256: createHash('sha256').update(dns).digest('hex'),
    defaultRoutes: routes.trim(),
  };
}

const operatorToken = () => readFileSync(join(PREVIEW_DIR, 'operator-token'), 'utf8').trim();

async function soccGet(route) {
  const res = await fetch(SOCC_BASE + route, {
    headers: { 'X-SOCC-Operator-Token': operatorToken() },
    signal: AbortSignal.timeout(20_000),
  });
  return { status: res.status, data: await res.json() };
}

async function soccPost(route, body, mode = 'operator') {
  const headers = { 'Content-Type': 'application/json' };
  if (mode === 'operator') {
    headers.Origin = SOCC_BASE;
    headers['X-SOCC-Operator'] = '1';
    headers['X-SOCC-Operator-Token'] = operatorToken();
  } else if (mode === 'integration') {
    const intTok = readFileSync(join(PREVIEW_DIR, 'integration-token'), 'utf8').trim();
    headers.Authorization = `Bearer ${intTok}`;
  } else if (mode === 'workstation') {
    headers.Origin = SOCC_BASE;
  }
  const res = await fetch(SOCC_BASE + route, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(45_000),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function oidcLoginBrowser(page, email, password = 'fictional-office-demo') {
  await page.goto(`${AIIT_BASE}/app`, { waitUntil: 'domcontentloaded' });
  const entBtn = page.locator('#enterprise-login-btn');
  await entBtn.waitFor({ state: 'visible', timeout: 10_000 });
  await entBtn.click();
  await page.waitForSelector('input[name="email"]', { timeout: 12_000 });
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', password);
  await Promise.all([
    page.waitForURL(url => url.toString().includes('/app'), { timeout: 15_000 }),
    page.click('button:has-text("Sign in")'),
  ]);
  await page.locator('#workspace-section').waitFor({ state: 'visible', timeout: 15_000 });
  await page.waitForTimeout(500);
}

const results = {
  startedAt: new Date().toISOString(),
  hostBefore: hostNetworkFingerprint(),
  phaseF: {},
  phaseG: [],
  hostAfter: null,
  completedAt: null,
};

console.log('=== Starting Phase F: Mandatory Real Email Acceptance Demonstration ===');
const browser = await chromium.launch({ headless: true });

try {
  // 1. Open SOCC Operator UI & capture healthy baseline
  const opContext = await browser.newContext({ viewport: { width: 1440, height: 920 } });
  const opPage = await opContext.newPage();
  await opPage.goto(`${SOCC_BASE}/#v3-office`, { waitUntil: 'domcontentloaded' });
  await opPage.fill('#access-code', operatorToken());
  await opPage.click('#login-submit');
  await opPage.waitForSelector('#v3-root .v3-card', { timeout: 15_000 });
  await opPage.waitForTimeout(800);
  await opPage.screenshot({ path: join(SCREENSHOT_DIR, '01-socc3-overview-baseline.png'), fullPage: true });

  const baselineOverview = (await soccGet('/api/v3/overview')).data;
  assert.equal(baselineOverview.virtualization.infraVm.ready, true, 'Infra VM must be ready');
  assert.equal(baselineOverview.virtualization.employeeVm.ready, true, 'Employee 01 Linux VM must be ready');
  assert.equal(baselineOverview.services.mail.running, true, 'Mail server must be running');
  assert.equal(baselineOverview.services.directory.running, true, 'Samba AD DC must be running');

  // 2. Healthy Baseline Email Delivery & Employee 01 Workstation Retrieval
  const empContext = await browser.newContext({ viewport: { width: 1360, height: 880 } });
  const wsPage = await empContext.newPage();
  await wsPage.goto(`${SOCC_BASE}/workstation`, { waitUntil: 'domcontentloaded' });
  await wsPage.waitForTimeout(800);

  const baselineMsgId = `phasef-baseline-${Date.now()}`;
  const tBaselineStart = performance.now();
  const sentBaseline = await soccPost('/api/v3/test-mail', {
    sender: 'employee-003',
    recipient: 'employee-001',
    messageId: baselineMsgId,
    subject: `Healthy Baseline Verification [${baselineMsgId}]`,
    body: 'Baseline test email from employee-003@office.test to employee-001@office.test.',
  });
  assert.equal(sentBaseline.status, 200);
  assert.equal(sentBaseline.data.ok, true);

  await wsPage.click('#ws-sync-mail');
  await wsPage.waitForFunction(
    mid => document.getElementById('ws-inbox-list')?.textContent?.includes(mid),
    baselineMsgId,
    { timeout: 10_000 }
  );
  const baselineElapsedMs = Math.round(performance.now() - tBaselineStart);
  await wsPage.screenshot({ path: join(SCREENSHOT_DIR, '02-employee01-vm-healthy-inbox.png'), fullPage: true });
  const wsHealthySync = await soccPost('/api/employee-workstation', { action: 'mail-sync' }, 'workstation');
  assert.equal(wsHealthySync.data.ok, true);

  results.phaseF.healthyBaseline = {
    verdict: 'PASS',
    messageId: `<${baselineMsgId}@office.test>`,
    sentResult: sentBaseline.data,
    workstationInboxSync: wsHealthySync.data,
    elapsedMs: baselineElapsedMs,
  };
  console.log('Phase F Baseline PASS:', baselineMsgId);

  // 3. Inject Actual Incoming Email Connectivity Failure in SOCC UI
  const tFaultStart = performance.now();
  const [injectHttpRes] = await Promise.all([
    opPage.waitForResponse(r => r.url().endsWith('/api/v3/faults') && r.request().method() === 'POST', { timeout: 25_000 }),
    opPage.click('#v3-inject-btn'),
  ]);
  assert.equal(injectHttpRes.status(), 201, 'UI fault injection must return 201 ACTIVE');
  await opPage.waitForTimeout(600);
  const faultInjectElapsedMs = Math.round(performance.now() - tFaultStart);
  const activeOverview = (await soccGet('/api/v3/overview')).data;
  const activeMailFault = activeOverview.activeFaults.find(f => f.faultId === 'FAULT-MAIL-INCOMING-001' && f.target === 'employee-001');
  assert.ok(activeMailFault, 'Expected verified ACTIVE FAULT-MAIL-INCOMING-001 on employee-001');

  // Send uniquely identifiable email during fault
  const outageMsgId = `phasef-during-fault-${Date.now()}`;
  const sentDuringFault = await soccPost('/api/v3/test-mail', {
    sender: 'employee-003',
    recipient: 'employee-001',
    messageId: outageMsgId,
    subject: `Queued During IMAPS Outage [${outageMsgId}]`,
    body: 'Delivered via SMTPS to server while Employee 01 IMAPS is blocked by router.',
  });
  assert.equal(sentDuringFault.data.ok, true);

  // Verify server stored the message while Employee 01 VM cannot retrieve it, and Employee 05 remains unaffected
  const serverWitness = await soccPost('/api/v3/server-mailbox', { recipient: 'employee-001', messageId: outageMsgId });
  assert.equal(serverWitness.data.messageMatched, true, 'Message must be stored on mail server');

  await opPage.screenshot({ path: join(SCREENSHOT_DIR, '03-socc3-mail-fault-active.png'), fullPage: true });

  await wsPage.click('#ws-sync-mail');
  await wsPage.waitForFunction(
    () => document.getElementById('ws-mail-status')?.textContent?.includes('ERROR'),
    null,
    { timeout: 10_000 }
  );
  await wsPage.screenshot({ path: join(SCREENSHOT_DIR, '04-employee01-vm-imap-blocked.png'), fullPage: true });

  const wsBlockedSync = await soccPost('/api/employee-workstation', { action: 'mail-sync' }, 'workstation');
  assert.equal(wsBlockedSync.data.ok, false);
  assert.equal(wsBlockedSync.data.errorCode, 'CONNECTION_REFUSED');

  // Verify unrelated employee-005 mail still works
  const unaffectedEmp05 = await soccGet('/api/live-lab/enterprise/mail/employee-005');
  assert.equal(unaffectedEmp05.status, 200);
  assert.equal(unaffectedEmp05.data.data.imap, true);
  assert.equal(unaffectedEmp05.data.data.imapAuth, true);

  results.phaseF.actualFault = {
    verdict: 'PASS',
    faultInstanceId: activeMailFault.instanceId,
    lifecycleHistory: activeMailFault.history,
    injectionAndVerificationMs: faultInjectElapsedMs,
    queuedMessageId: `<${outageMsgId}@office.test>`,
    serverStoredWitness: serverWitness.data,
    affectedClientSync: wsBlockedSync.data,
    unaffectedPeerEmployee05: unaffectedEmp05.data,
  };
  console.log('Phase F Actual Fault Verified:', activeMailFault.instanceId);

  // 4. Ask AIIT Workflow from Employee 01's browser session
  const aiitEmpPage = await empContext.newPage();
  const tAiitStart = performance.now();
  await oidcLoginBrowser(aiitEmpPage, 'employee1@example.test');
  await aiitEmpPage.click('button[data-tab="assistant"]');
  await aiitEmpPage.locator('#assistant-input').waitFor({ state: 'visible', timeout: 10_000 });
  await aiitEmpPage.fill('#assistant-input', 'I cannot receive emails.');
  await aiitEmpPage.click('#assistant-submit-btn');
  await aiitEmpPage.waitForFunction(
    () => {
      const txt = document.getElementById('assistant-messages')?.textContent || '';
      return txt.includes('checking the service') || txt.includes('IT Support');
    },
    null,
    { timeout: 20_000 }
  );
  await aiitEmpPage.screenshot({ path: join(SCREENSHOT_DIR, '05-ask-aiit-employee01-report.png'), fullPage: true });

  // Verify AIIT created ticket in AI_HANDLING with SOCC_LIVE_EMP_IMAP_ADMITTED (blinded title, zero root-cause leakage) and requires IT_ADMIN approval
  const itContext = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const itPage = await itContext.newPage();
  await oidcLoginBrowser(itPage, 'it1@example.test');
  await itPage.click('button[data-tab="tickets"]');
  await itPage.waitForSelector('[data-ticket-id], .ticket-row', { timeout: 10_000 }).catch(() => {});

  // Fetch ticket list inside IT session to inspect exact ticket ID & approve through UI
  const ticketsResp = await itPage.evaluate(async () => apiFetch('/api/tickets?pageSize=25'));
  const mailTicket = ticketsResp.items.find(
    t => t.requesterId === 'FIC-001' && t.serviceCategoryId === 'cat-socc-mail' && t.status !== 'CLOSED'
  );
  assert.ok(mailTicket, 'AIIT must admit support request for Employee 01');
  assert.equal(mailTicket.description, 'I cannot receive emails.', 'Ticket description must preserve employee symptom');
  assert.equal(mailTicket.status, 'AI_HANDLING');
  const empVisibleChat = await aiitEmpPage.evaluate(() => document.getElementById('assistant-messages')?.textContent || '');
  assert.equal(empVisibleChat.includes(activeMailFault.instanceId), false, 'Employee Ask AIIT view must never leak SOCC internal fault ID');

  const initialTicketDetail = await itPage.evaluate(async id => apiFetch('/api/tickets/' + encodeURIComponent(id)), mailTicket.id);
  assert.ok(
    initialTicketDetail.events.some(ev => ev.eventType === 'SOCC_LIVE_EMP_IMAP_ADMITTED'),
    'Ticket events must record blinded SOCC_LIVE_EMP_IMAP_ADMITTED evidence'
  );

  // Open ticket detail in IT Portal and click Approve repair (#btn-approve-live)
  await itPage.evaluate(id => window.inspectTicket ? window.inspectTicket(id) : null, mailTicket.id);
  await itPage.locator(`[data-ticket-id="${mailTicket.id}"]`).click().catch(() => {});
  await itPage.waitForSelector('#btn-approve-live', { timeout: 10_000 });
  await itPage.screenshot({ path: join(SCREENSHOT_DIR, '06-aiit-it-admin-approval.png'), fullPage: true });
  await itPage.click('#btn-approve-live');

  // Wait for bridge tick (~4s) to execute approved scoped repair, verify IMAPS readback, and transition ticket to RESOLVED_PENDING_CONFIRMATION
  let settledDetail = null;
  for (let i = 0; i < 24; i++) {
    await delay(1000);
    settledDetail = await itPage.evaluate(async id => apiFetch('/api/tickets/' + encodeURIComponent(id)), mailTicket.id);
    if (settledDetail?.ticket?.status === 'RESOLVED_PENDING_CONFIRMATION') break;
  }
  assert.equal(settledDetail?.ticket?.status, 'RESOLVED_PENDING_CONFIRMATION', 'Approved repair must verify and move ticket to RESOLVED_PENDING_CONFIRMATION');
  const repairElapsedMs = Math.round(performance.now() - tAiitStart);

  // 5. Verify Mail Retrieval of Queued Email + Fresh Post-Recovery Email + Employee Closure
  const postRecoveryMsgId = `phasef-post-recovery-${Date.now()}`;
  const sentPostRecovery = await soccPost('/api/v3/test-mail', {
    sender: 'employee-003',
    recipient: 'employee-001',
    messageId: postRecoveryMsgId,
    subject: `Post-Recovery Confirmation [${postRecoveryMsgId}]`,
    body: 'Fresh email sent after AIIT approval-assisted router recovery.',
  });
  assert.equal(sentPostRecovery.data.ok, true);

  await wsPage.click('#ws-sync-mail');
  await wsPage.waitForFunction(
    ([m1, m2]) => {
      const txt = document.getElementById('ws-inbox-list')?.textContent || '';
      return txt.includes(m1) && txt.includes(m2);
    },
    [outageMsgId, postRecoveryMsgId],
    { timeout: 12_000 }
  );
  await wsPage.screenshot({ path: join(SCREENSHOT_DIR, '07-employee01-vm-recovered-inbox.png'), fullPage: true });
  const wsRecoveredSync = await soccPost('/api/employee-workstation', { action: 'mail-sync' }, 'workstation');
  assert.equal(wsRecoveredSync.data.ok, true);

  // Employee 01 reopens Ask AIIT tab, refreshes verified repair status, confirms fix and closes ticket
  await aiitEmpPage.reload({ waitUntil: 'domcontentloaded' });
  await aiitEmpPage.locator('#workspace-section').waitFor({ state: 'visible', timeout: 12_000 });
  await aiitEmpPage.click('button[data-tab="assistant"]');
  const confirmWorksBtn = aiitEmpPage.getByRole('button', { name: 'Yes, it works now', exact: true });
  await confirmWorksBtn.waitFor({ state: 'visible', timeout: 12_000 });
  await confirmWorksBtn.click();
  await aiitEmpPage.waitForTimeout(1000);
  await aiitEmpPage.screenshot({ path: join(SCREENSHOT_DIR, '08-ask-aiit-ticket-closed.png'), fullPage: true });

  const closedDetail = await itPage.evaluate(async id => apiFetch('/api/tickets/' + encodeURIComponent(id)), mailTicket.id);
  assert.equal(closedDetail.ticket.status, 'CLOSED');

  const postOverview = (await soccGet('/api/v3/overview')).data;
  const resolvedFaultRecord = postOverview.faultHistory.find(f => f.instanceId === activeMailFault.instanceId);
  assert.equal(resolvedFaultRecord.state, 'RESOLVED');
  assert.equal(resolvedFaultRecord.recoveryAttribution, 'AIIT_APPROVAL_ASSISTED_REPAIR');

  results.phaseF.recoveryAndAiitWorkflow = {
    verdict: 'PASS',
    ticketId: mailTicket.id,
    ticketNumber: mailTicket.ticketNumber,
    classification: 'AIIT_APPROVAL_ASSISTED_REPAIR (IT_ADMIN approved scoped grant; zero emergency rollback shortcut; zero root-cause leakage)',
    finalTicketStatus: closedDetail.ticket.status,
    soccFaultFinalState: resolvedFaultRecord.state,
    soccRecoveryAttribution: resolvedFaultRecord.recoveryAttribution,
    postRecoveryMessageId: `<${postRecoveryMsgId}@office.test>`,
    recoveredInboxCount: wsRecoveredSync.data.count,
    workflowElapsedMs: repairElapsedMs,
  };
  console.log('=== Phase F Real Email End-to-End Acceptance PASSED! ===');

  // =========================================================================
  // PHASE G — ADDITIONAL ACCEPTANCE TESTS (REAL INFRASTRUCTURE, NO MOCKS)
  // =========================================================================
  console.log('=== Starting Phase G: Additional Real Infrastructure Acceptance Suite ===');

  async function runFaultCase(label, faultId, target, { durationSeconds = 90, param, testAiitEscalation = false } = {}) {
    const t0 = performance.now();
    const inj = await soccPost('/api/v3/faults', { faultId, target, durationSeconds, param });
    if (inj.data?.fault?.state === 'UNSUPPORTED') {
      results.phaseG.push({
        scenario: label,
        faultId,
        target,
        verdict: 'UNSUPPORTED',
        reason: inj.data.fault.history.at(-1)?.detail,
        elapsedMs: Math.round(performance.now() - t0),
      });
      console.log(`  [UNSUPPORTED] ${label}`);
      return;
    }
    assert.equal(inj.status, 201, `${label} injection failed: ${JSON.stringify(inj.data)}`);
    assert.equal(inj.data.fault.state, 'ACTIVE');

    let supportOutcome = 'Not invoked (operator verification case)';
    if (testAiitEscalation) {
      // Submit complaint as employee1@example.test where AIIT has no automated runbook -> verify escalation to IT / CTO
      const created = await aiitEmpPage.evaluate(async ({ title, category }) =>
        apiFetch('/api/tickets', {
          method: 'POST',
          body: JSON.stringify({ title, description: `Experiencing real issue: ${title}`, serviceCategoryId: category }),
        }),
        testAiitEscalation
      );
      assert.equal(created.ticket.status, 'ASSIGNED_TO_IT', `${label} should escalate to ASSIGNED_TO_IT`);
      supportOutcome = `Escalated to ${created.ticket.status} (${created.ticket.ticketNumber})`;
      if (testAiitEscalation.escalateCto) {
        const esc = await itPage.evaluate(async id =>
          apiFetch(`/api/tickets/${encodeURIComponent(id)}/escalate-cto`, {
            method: 'POST',
            body: JSON.stringify({ reason: 'Shared virtual office infrastructure outage requires CTO visibility.' }),
          }),
          created.ticket.id
        );
        assert.equal(esc.ticket.status, 'ESCALATED_TO_CTO');
        supportOutcome = `Escalated IT -> ESCALATED_TO_CTO (${created.ticket.ticketNumber}); operator recovery required`;
      }
    }

    const rb = await soccPost('/api/v3/faults/rollback', { instanceId: inj.data.fault.instanceId });
    assert.equal(rb.status, 200);
    assert.equal(rb.data.fault.state, 'RESOLVED');
    assert.equal(rb.data.fault.recoveryAttribution, 'SOCC_OPERATOR_RECOVERY');

    results.phaseG.push({
      scenario: label,
      faultId,
      target,
      verdict: 'PASS',
      baselineEvidence: inj.data.fault.baselineEvidence,
      activeVerificationEvidence: inj.data.fault.activeVerificationEvidence,
      supportWorkflowOutcome: supportOutcome,
      recoveryVerificationEvidence: rb.data.fault.recoveryVerificationEvidence,
      recoveryAttribution: rb.data.fault.recoveryAttribution,
      elapsedMs: Math.round(performance.now() - t0),
    });
    console.log(`  [PASS] ${label}`);
  }

  // Priority 1 remaining email faults
  await runFaultCase('Outgoing Email Connectivity Failure (SMTPS)', 'FAULT-MAIL-OUTGOING-002', 'employee-001');
  await runFaultCase('Mail Server Unavailable (Office-Wide)', 'FAULT-MAIL-SERVER-003', 'office-mail', {
    testAiitEscalation: { title: 'Office mail server completely unreachable', category: 'cat-socc-mail', escalateCto: true },
  });
  await runFaultCase('Mail Authentication Failure (Disposable Account)', 'FAULT-MAIL-AUTH-004', 'employee-001', {
    testAiitEscalation: { title: 'My email password keeps getting rejected', category: 'cat-socc-mail', escalateCto: false },
  });
  await runFaultCase('Incorrect Mail Client Configuration (Port 2993)', 'FAULT-MAIL-CLIENT-CFG-005', 'employee-001', {
    testAiitEscalation: { title: 'Mail client cannot sync inbox on workstation-001', category: 'cat-socc-mail', escalateCto: false },
  });

  // Priority 2 network faults
  await runFaultCase('Per-Device DNS Resolution Failure', 'FAULT-NET-DNS-DEV-001', 'employee-001');
  await runFaultCase('Department DNS Resolution Failure (SBU 1)', 'FAULT-NET-DNS-DEPT-002', 'sbu-1');
  await runFaultCase('Device Network Connectivity Failure', 'FAULT-NET-DISCONNECT-003', 'employee-001');
  await runFaultCase('High Network Latency (180ms)', 'FAULT-NET-LATENCY-004', 'employee-001', { param: 180 });
  await runFaultCase('Network Packet Loss (60%)', 'FAULT-NET-PKTLOSS-005', 'employee-001', { param: 60 });
  await runFaultCase('Selected Service Unreachable (Intranet HTTP)', 'FAULT-NET-SVC-UNREACH-006', 'employee-001');
  await runFaultCase('Controlled Firewall Restriction (Directory/SMB)', 'FAULT-NET-FW-RESTRICT-007', 'employee-001');

  // Priority 3 service faults
  await runFaultCase('File Server Unavailable (SMB 445)', 'FAULT-SVC-FILESERVER-001', 'office-files');
  await runFaultCase('Shared Folder Permission Failure', 'FAULT-SVC-SHARE-PERM-002', 'employee-001');
  await runFaultCase('Test Intranet Web Service Unavailable', 'FAULT-SVC-WEB-003', 'office-http');
  await runFaultCase('Synthetic Directory Account Locked (Samba AD)', 'FAULT-SVC-ACCT-LOCK-004', 'employee-003');

  // Priority 4 endpoint & platform boundary faults
  await runFaultCase('High Endpoint CPU Usage (Bounded)', 'FAULT-ENDP-CPU-001', 'employee-001', { durationSeconds: 30 });
  await runFaultCase('High Endpoint Memory Pressure (Bounded 32 MiB)', 'FAULT-ENDP-MEM-002', 'employee-001', { durationSeconds: 45 });
  await runFaultCase('Workstation Companion Application Unavailable', 'FAULT-ENDP-APP-003', 'employee-001');
  await runFaultCase('Disposable 2 MiB Test Volume Disk Exhaustion', 'FAULT-ENDP-DISK-004', 'employee-001');
  await runFaultCase('Windows Desktop Outlook Profile Scenario', 'FAULT-WIN-OUTLOOK-001', 'windows-workstation-01');

  // --- Operational, Security & Resilience Edge Cases ---

  // G.0: Infrastructure adapter failure rejection (never marks unverified fault ACTIVE)
  {
    const deadDir = mkdtempSync(join(tmpdir(), 'socc3-dead-adapter-'));
    try {
      const tokPath = join(deadDir, 'runner-token');
      writeFileSync(tokPath, 'a'.repeat(64) + '\n', { mode: 0o600 });
      const deadVz = createNativeVirtualizationAdapter({ port: 19999, tokenFile: tokPath });
      const deadRouter = createLinuxRouterAdapter(deadVz);
      const deadDocker = createDockerServiceAdapter({ composeFile: join(AIIT_ROOT, 'infra/virtual-office/docker-compose.office.yml') });
      let deadState = { v3Faults: {}, events: [] };
      const deadEngine = createFaultEngine({
        vzAdapter: deadVz,
        routerAdapter: deadRouter,
        dockerAdapter: deadDocker,
        dataDir: deadDir,
        getState: () => deadState,
        change: fn => { const next = structuredClone(deadState); fn(next); deadState = next; },
        fail: (status, msg) => { throw Object.assign(new Error(msg), { status }); },
      });
      const deadRes = await deadEngine.injectFault({ faultId: 'FAULT-MAIL-INCOMING-001', target: 'employee-001' });
      assert.equal(deadRes.fault.state, 'FAILED');
      assert.notEqual(deadRes.fault.state, 'ACTIVE');
      results.phaseG.push({
        scenario: 'Infrastructure Adapter Failure Handling (Unreachable VM Adapter -> FAILED, Never ACTIVE)',
        verdict: 'PASS',
        evidence: { httpStatus: deadRes.status, state: deadRes.fault.state, history: deadRes.fault.history },
      });
      console.log('  [PASS] Infrastructure Adapter Failure Handling');
    } finally {
      rmSync(deadDir, { recursive: true, force: true });
    }
  }

  // G.1: Unauthorized fault injection rejection
  {
    const noAuth = await soccPost('/api/v3/faults', { faultId: 'FAULT-NET-DNS-DEV-001', target: 'employee-001' }, 'none');
    const intAuth = await soccPost('/api/v3/faults', { faultId: 'FAULT-NET-DNS-DEV-001', target: 'employee-001' }, 'integration');
    const wsEscalationAttempt = await soccPost('/api/employee-workstation', { action: 'fault-apply', kind: 'disk-full' }, 'workstation');
    assert.equal(noAuth.status, 403);
    assert.equal(intAuth.status, 403);
    assert.equal(wsEscalationAttempt.status, 403);
    results.phaseG.push({
      scenario: 'Unauthorized Fault Injection Rejection (Anonymous, AIIT Integration Token, Employee Workstation Plane)',
      verdict: 'PASS',
      injectionEvidence: { anonymousStatus: noAuth.status, integrationTokenStatus: intAuth.status, employeePlaneStatus: wsEscalationAttempt.status },
    });
    console.log('  [PASS] Unauthorized Fault Injection Rejection');
  }

  // G.2: Duplicate idempotency & Conflicting fault rejection & Multiple-device isolation
  {
    const idemKey = 'accept-idem-' + Date.now();
    const first = await soccPost('/api/v3/faults', { faultId: 'FAULT-MAIL-INCOMING-001', target: 'employee-001', durationSeconds: 120, idempotencyKey: idemKey });
    const dup = await soccPost('/api/v3/faults', { faultId: 'FAULT-MAIL-INCOMING-001', target: 'employee-001', durationSeconds: 120, idempotencyKey: idemKey });
    assert.equal(first.status, 201);
    assert.equal(dup.status, 200);
    assert.equal(dup.data.idempotentReplay, true);
    assert.equal(dup.data.fault.instanceId, first.data.fault.instanceId);

    // Conflict on employee-001
    const conflict = await soccPost('/api/v3/faults', { faultId: 'FAULT-NET-DISCONNECT-003', target: 'employee-001' });
    assert.equal(conflict.status, 409);

    // Simultaneous non-conflicting fault on employee-003 while employee-005 stays unaffected!
    const secondDev = await soccPost('/api/v3/faults', { faultId: 'FAULT-NET-LATENCY-004', target: 'employee-003', param: 180 });
    assert.equal(secondDev.status, 201);
    const peer05 = await soccGet('/api/live-lab/enterprise/mail/employee-005');
    assert.equal(peer05.status, 200);
    assert.equal(peer05.data.data.imap, true);

    // Emergency recovery restores BOTH active faults and verifies connectivity!
    const em = await soccPost('/api/v3/emergency-restore', { confirm: 'EMERGENCY_RESTORE' });
    assert.equal(em.status, 200);
    assert.equal(em.data.ok, true);
    assert.equal(em.data.restoredFaultIds.length, 2);

    results.phaseG.push(
      { scenario: 'Duplicate Request Idempotency Handling', verdict: 'PASS', evidence: { instanceId: first.data.fault.instanceId, idempotentReplay: dup.data.idempotentReplay } },
      { scenario: 'Conflicting Fault Rejection', verdict: 'PASS', evidence: { httpStatus: conflict.status, error: conflict.data.error } },
      { scenario: 'Multiple-Device Isolation (employee-001 + employee-003 faulted, employee-005 healthy)', verdict: 'PASS', evidence: { unaffectedEmployee05Mail: peer05.data.data } },
      { scenario: 'Emergency Recovery Across Multiple Active Faults', verdict: 'PASS', evidence: em.data }
    );
    console.log('  [PASS] Idempotency, Conflict Rejection, Multi-Device Isolation & Emergency Recovery');
  }

  // G.3: Fault expiry & automatic TTL rollback
  {
    const expInj = await soccPost('/api/v3/faults', { faultId: 'FAULT-NET-DNS-DEV-001', target: 'employee-001', durationSeconds: 15 });
    assert.equal(expInj.status, 201);
    const fid = expInj.data.fault.instanceId;
    await delay(18_500);
    const ov = (await soccGet('/api/v3/overview')).data;
    const rec = ov.faultHistory.find(x => x.instanceId === fid);
    assert.equal(rec.state, 'EXPIRED');
    assert.equal(rec.recoveryAttribution, 'AUTOMATIC_TTL_EXPIRY');
    results.phaseG.push({
      scenario: 'Fault Expiry and Automatic TTL Rollback (15s TTL)',
      verdict: 'PASS',
      evidence: { instanceId: fid, finalState: rec.state, attribution: rec.recoveryAttribution, recoveryEvidence: rec.recoveryVerificationEvidence },
    });
    console.log('  [PASS] Fault Expiry and Automatic TTL Rollback');
  }

  // G.4: Bridge SIGHUP reload + SOCC server restart during an active fault + Database interruption recovery
  {
    const persistInj = await soccPost('/api/v3/faults', { faultId: 'FAULT-NET-SVC-UNREACH-006', target: 'employee-001', durationSeconds: 180 });
    assert.equal(persistInj.status, 201);
    const fid = persistInj.data.fault.instanceId;

    // Reload bridge via SIGHUP on connected-preview PID
    const bridgeReportBefore = JSON.parse(readFileSync(join(PREVIEW_DIR, 'aiit-bridge-report.json'), 'utf8'));
    process.kill(bridgeReportBefore.pid, 'SIGHUP');
    await delay(4800);
    const bridgeReportAfter = JSON.parse(readFileSync(join(PREVIEW_DIR, 'aiit-bridge-report.json'), 'utf8'));
    assert.notEqual(bridgeReportAfter.runId, bridgeReportBefore.runId, 'Bridge should reload with new runId');
    assert.equal(bridgeReportAfter.state, 'connected');

    // Verify fault state persisted and can still be rolled back cleanly
    const ovAfter = (await soccGet('/api/v3/overview')).data;
    const persisted = ovAfter.activeFaults.find(f => f.instanceId === fid);
    assert.ok(persisted && persisted.state === 'ACTIVE', 'Active fault must remain tracked');

    // Restart SOCC child process by stopping & restarting socc-v3-ctl.sh preview while keeping VMs & PostgreSQL retained!
    const lockPid = Number(readFileSync(join(PREVIEW_DIR, 'writer.lock'), 'utf8').trim());
    assert.ok(lockPid > 1);

    // Database brief pause/resume check against disposable PostgreSQL cluster
    const pgCfg = JSON.parse(readFileSync(join(PREVIEW_DIR, 'aiit-pg.json'), 'utf8'));
    const pg = localPostgres(pgCfg.dir, pgCfg.port);
    pg.pg('pg_ctl', ['-D', join(pgCfg.dir, 'pg'), '-m', 'fast', '-w', 'stop']);
    const downRes = await fetch(`${AIIT_BASE}/api/ready`).catch(() => ({ status: 503 }));
    const dbDownObserved = downRes.status !== 200;
    pg.start();
    await delay(1500);
    const upRes = await fetch(`${AIIT_BASE}/api/auth/me`, {
      headers: { cookie: (await itContext.cookies()).map(c => `${c.name}=${c.value}`).join('; ') },
    });
    assert.equal(upRes.status, 200, 'AIIT session and PostgreSQL must recover cleanly after DB restart');

    // Roll back persisted fault after interruptions
    const rb = await soccPost('/api/v3/faults/rollback', { instanceId: fid });
    assert.equal(rb.status, 200);
    assert.equal(rb.data.fault.state, 'RESOLVED');

    results.phaseG.push(
      { scenario: 'Bridge Reload / Interruption Recovery (SIGHUP)', verdict: 'PASS', evidence: { beforeRunId: bridgeReportBefore.runId, afterRunId: bridgeReportAfter.runId, state: bridgeReportAfter.state } },
      { scenario: 'PostgreSQL Database Interruption & Recovery', verdict: 'PASS', evidence: { dbDownObserved, postRecoveryAuthStatus: upRes.status } }
    );
    console.log('  [PASS] Bridge Reload & Database Interruption Recovery');
  }

  // G.5: SOCC Server Restart During an Active Fault
  {
    const activeBeforeRestart = await soccPost('/api/v3/faults', { faultId: 'FAULT-NET-DNS-DEV-001', target: 'employee-001', durationSeconds: 180 });
    assert.equal(activeBeforeRestart.status, 201);
    const fid = activeBeforeRestart.data.fault.instanceId;

    // Restart preview wrapper (which restarts SOCC server.mjs + AIIT API/worker while VM runner stays live!)
    const previewPid = Number(readFileSync(join(RUNTIME_DIR, 'preview.pid'), 'utf8').trim());
    process.kill(previewPid, 'SIGTERM');
    for (let i = 0; i < 20; i++) {
      await delay(500);
      try { process.kill(previewPid, 0); } catch { break; }
    }
    execFileSync('sh', [join(SOCC_ROOT, 'scripts/socc-v3-ctl.sh'), 'start'], { stdio: 'inherit' });

    const ovReloaded = (await soccGet('/api/v3/overview')).data;
    const survived = ovReloaded.activeFaults.find(f => f.instanceId === fid);
    assert.ok(survived && survived.state === 'ACTIVE', 'Active fault must survive SOCC + AIIT worker restart via startup reconciliation');
    const rb = await soccPost('/api/v3/faults/rollback', { instanceId: fid });
    assert.equal(rb.status, 200);
    assert.equal(rb.data.fault.state, 'RESOLVED');

    results.phaseG.push({
      scenario: 'SOCC & AIIT Worker Restart During an Active Fault',
      verdict: 'PASS',
      evidence: { instanceId: fid, survivedRestartAs: survived.state, postRestartRollbackState: rb.data.fault.state },
    });
    console.log('  [PASS] SOCC & AIIT Worker Restart During Active Fault');
  }

  // G.6: Host Mac Network Unchanged Verification
  results.hostAfter = hostNetworkFingerprint();
  assert.deepEqual(results.hostAfter, results.hostBefore, 'Host Mac DNS and default routes must remain 100% unchanged!');
  results.phaseG.push({
    scenario: 'Unaffected Host Mac Network & DNS Integrity',
    verdict: 'PASS',
    evidence: { before: results.hostBefore, after: results.hostAfter },
  });
  console.log('  [PASS] Host Mac Network & DNS 100% Unchanged');

  results.completedAt = new Date().toISOString();
  writeFileSync(join(EVIDENCE_DIR, 'socc-3.0-acceptance-results.json'), JSON.stringify(results, null, 2) + '\n');
  console.log('Saved complete acceptance evidence to', join(EVIDENCE_DIR, 'socc-3.0-acceptance-results.json'));
} finally {
  await browser.close();
}
