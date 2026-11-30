import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const soccRoot = resolve(import.meta.dirname, '..');
const aiitRoot = process.argv[2] || fileURLToPath(new URL('../../', import.meta.url));
const ctlScript = resolve(soccRoot, 'bridge/socc-aiit-ctl.sh');
const startConnectedScript = resolve(soccRoot, 'bridge/start-connected.sh');

const results = [];
function record(name, passed, details) {
  console.log(`[${passed ? 'PASS' : 'FAIL'}] ${name}:`, JSON.stringify(details));
  assert.ok(passed, `Acceptance test failed: ${name} -> ${JSON.stringify(details)}`);
  results.push({ test: name, verdict: 'PASS', details });
}

async function freePort() {
  const srv = net.createServer();
  srv.listen(0, '127.0.0.1');
  await once(srv, 'listening');
  const p = srv.address().port;
  await new Promise(r => srv.close(r));
  return p;
}

function runCtl(args, envOverrides = {}, cwd = soccRoot, timeout = 90000) {
  const t0 = Date.now();
  const res = spawnSync('/bin/sh', [ctlScript, ...args], {
    cwd,
    env: { ...process.env, ...envOverrides },
    encoding: 'utf8',
    timeout,
  });
  return {
    status: res.status,
    signal: res.signal,
    stdout: (res.stdout || '').trim(),
    stderr: (res.stderr || '').trim(),
    durationMs: Date.now() - t0,
  };
}

function pidAlive(pid) {
  if (!pid || !Number.isInteger(Number(pid))) return false;
  try {
    process.kill(Number(pid), 0);
    return true;
  } catch {
    return false;
  }
}

async function startDummyServer(port) {
  const srv = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('foreign-service');
  });
  await new Promise((res, rej) => {
    srv.once('error', rej);
    srv.listen(port, '127.0.0.1', res);
  });
  return {
    port,
    close: () => new Promise(r => srv.close(() => r())),
  };
}

// ============================================================================
// 1. Stale writer.lock recovery + active writer.lock protection
// ============================================================================
{
  const dir = mkdtempSync(join(tmpdir(), 'socc-acc-lock-'));
  const soccPort = await freePort();
  const aiitPort = await freePort();
  try {
    // Seed a stale writer.lock with an unused/dead PID
    writeFileSync(join(dir, 'writer.lock'), '999991\n', { mode: 0o600 });
    const child = spawn(process.execPath, [resolve(soccRoot, 'server.mjs')], {
      cwd: soccRoot,
      env: { ...process.env, PORT: String(soccPort), SOCC_DATA_DIR: dir },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', c => (stderr += c.toString()));
    await new Promise((res, rej) => {
      const t = setTimeout(() => rej(Error('timeout')), 8000);
      child.stdout.once('data', () => { clearTimeout(t); res(); });
      child.once('exit', code => { clearTimeout(t); rej(Error(`exited ${code}: ${stderr}`)); });
    });

    // Attempt second SOCC instance against same locked dataDir while first is active
    const dup = spawnSync(process.execPath, [resolve(soccRoot, 'server.mjs')], {
      cwd: soccRoot,
      env: { ...process.env, PORT: String(aiitPort), SOCC_DATA_DIR: dir },
      encoding: 'utf8',
    });
    const lockOwnerStillFirst = readFileSync(join(dir, 'writer.lock'), 'utf8').trim() === String(child.pid);

    child.kill('SIGTERM');
    await once(child, 'exit');
    const lockRemovedOnStop = !existsSync(join(dir, 'writer.lock'));

    record('Stale writer.lock recovery and active lock protection',
      stderr.includes('Recovered stale writer.lock') && dup.status !== 0 && dup.stderr.includes('already locked by active SOCC process') && lockOwnerStillFirst && lockRemovedOnStop,
      { staleRecovered: stderr.trim(), duplicateExitCode: dup.status, lockOwnerPreserved: lockOwnerStillFirst, lockRemovedOnStop });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ============================================================================
// 2. Startup with SOCC intentionally unavailable & permanent auth error handling
// ============================================================================
{
  const dir = mkdtempSync(join(tmpdir(), 'socc-acc-unavail-'));
  const soccPort = await freePort();
  const aiitPort = await freePort();
  try {
    // 2a: Launcher with SOCC intentionally unavailable (SOCC_EXTERNAL=1, no SOCC listening)
    const unavailCtl = runCtl(['start'], {
      SOCC_DATA_DIR: dir,
      SOCC_PORT: String(soccPort),
      AIIT_PORT: String(aiitPort),
      SOCC_EXTERNAL: '1',
      SOCC_STARTUP_TIMEOUT_MS: '2500',
    });

    // 2b: Direct bridge/start-connected.sh with SOCC unavailable (verifies bounded backoff + clean halt)
    writeFileSync(join(dir, 'integration-token'), 'a'.repeat(64), { mode: 0o600 });
    const unavailBridge = spawnSync('/bin/sh', [startConnectedScript, aiitRoot], {
      cwd: soccRoot,
      env: {
        ...process.env,
        SOCC_DATA_DIR: dir,
        SOCC_PORT: String(soccPort),
        AIIT_PORT: String(aiitPort),
        SOCC_CONNECT_TIMEOUT_MS: '2000',
      },
      encoding: 'utf8',
      timeout: 15000,
    });
    const haltedReport = JSON.parse(readFileSync(join(dir, 'aiit-bridge-report.json'), 'utf8'));

    // 2c: Permanent application error (invalid short SOCC_TOKEN) is NOT retried or hidden
    const permDir = mkdtempSync(join(tmpdir(), 'socc-acc-perm-'));
    const permRes = runCtl(['start'], {
      SOCC_DATA_DIR: permDir,
      SOCC_PORT: String(soccPort),
      AIIT_PORT: String(aiitPort),
      SOCC_TOKEN: 'too-short',
      SOCC_STARTUP_TIMEOUT_MS: '15000',
    });
    rmSync(permDir, { recursive: true, force: true });

    record('Startup with SOCC intentionally unavailable & permanent error reporting',
      unavailCtl.status !== 0 &&
      unavailCtl.stderr.includes('Stage        : socc-health') &&
      unavailBridge.status === 1 &&
      unavailBridge.stderr.includes('Waiting for SOCC') &&
      haltedReport.state === 'halted' &&
      permRes.status === 1 &&
      permRes.durationMs < 5000 &&
      permRes.stderr.includes('SOCC_TOKEN must be at least 32 characters'),
      {
        ctlUnavailableExit: unavailCtl.status,
        bridgeUnavailableExit: unavailBridge.status,
        bridgeReportState: haltedReport.state,
        permErrorExit: permRes.status,
        permErrorDurationMs: permRes.durationMs,
      });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ============================================================================
// 3. Port conflict handling & scoped failure cleanup
// ============================================================================
{
  const dir = mkdtempSync(join(tmpdir(), 'socc-acc-conflict-'));
  const soccPort = await freePort();
  const aiitPort = await freePort();
  const soccTmp = mkdtempSync(join('/tmp', 'socc-pg-conf-'));
  try {
    // 3a: Foreign service occupying SOCC_PORT
    const dummySocc = await startDummyServer(soccPort);
    const conflictSocc = runCtl(['start'], {
      SOCC_DATA_DIR: dir,
      SOCC_PORT: String(soccPort),
      AIIT_PORT: String(aiitPort),
      SOCC_TMPDIR: soccTmp,
    });
    // Verify foreign server on SOCC_PORT is still alive!
    const dummySoccAlive = (await (await fetch(`http://127.0.0.1:${soccPort}`)).text()) === 'foreign-service';
    await dummySocc.close();

    // 3b: Foreign service occupying AIIT_PORT when SOCC was NOT running -> must clean up newly started SOCC ONLY!
    const dummyAiit = await startDummyServer(aiitPort);
    const conflictAiitFresh = runCtl(['start'], {
      SOCC_DATA_DIR: dir,
      SOCC_PORT: String(soccPort),
      AIIT_PORT: String(aiitPort),
      SOCC_TMPDIR: soccTmp,
    });
    // Newly started SOCC must have been cleaned up, while dummyAiit must remain alive!
    let soccCleanedUp = false;
    try { await fetch(`http://127.0.0.1:${soccPort}/health`); } catch { soccCleanedUp = true; }
    const dummyAiitStillAlive1 = (await (await fetch(`http://127.0.0.1:${aiitPort}`)).text()) === 'foreign-service';

    // 3c: Pre-existing SOCC WAS ALREADY running before failed launcher invocation -> must NOT kill pre-existing SOCC!
    const preSocc = spawn(process.execPath, [resolve(soccRoot, 'server.mjs')], {
      cwd: soccRoot,
      env: { ...process.env, PORT: String(soccPort), SOCC_DATA_DIR: dir },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await once(preSocc.stdout, 'data');
    const conflictAiitPre = runCtl(['start'], {
      SOCC_DATA_DIR: dir,
      SOCC_PORT: String(soccPort),
      AIIT_PORT: String(aiitPort),
      SOCC_TMPDIR: soccTmp,
    });
    const preSoccStillHealthy = (await (await fetch(`http://127.0.0.1:${soccPort}/health`)).json()).ok === true;
    const dummyAiitStillAlive2 = (await (await fetch(`http://127.0.0.1:${aiitPort}`)).text()) === 'foreign-service';

    await dummyAiit.close();
    preSocc.kill('SIGTERM');
    await once(preSocc, 'exit');

    record('Port conflict handling and scoped failure cleanup',
      conflictSocc.status === 1 &&
      conflictSocc.stderr.includes('socc-port-check') &&
      dummySoccAlive &&
      conflictAiitFresh.status === 1 &&
      conflictAiitFresh.stderr.includes('aiit-port-check') &&
      soccCleanedUp &&
      dummyAiitStillAlive1 &&
      conflictAiitPre.status === 1 &&
      preSoccStillHealthy &&
      dummyAiitStillAlive2,
      {
        soccPortConflictExit: conflictSocc.status,
        foreignSoccPreserved: dummySoccAlive,
        aiitPortConflictExit: conflictAiitFresh.status,
        freshSoccCleanedUpOnAiitFailure: soccCleanedUp,
        preExistingSoccPreservedOnAiitFailure: preSoccStillHealthy,
        foreignAiitPreserved: dummyAiitStillAlive2,
      });
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(soccTmp, { recursive: true, force: true });
  }
}

// ============================================================================
// 4. Delayed SOCC initialization + minimal PATH + relative working directories
//    + Repeated startup + DNS failure E2E + Chromium UAT + Crash detection
// ============================================================================
{
  const parentTmp = mkdtempSync(join('/tmp', 'socc-acc-e2e-'));
  const relDataName = 'rel-socc-data';
  const absDataDir = join(parentTmp, relDataName);
  const soccTmp = join(parentTmp, 'pg-tmp');
  mkdirSync(absDataDir, { recursive: true });
  const soccPort = await freePort();
  const aiitPort = await freePort();

  try {
    // 4a: Start with 4200ms delayed SOCC initialization (longer than legacy sleep 2),
    //     minimal non-Homebrew PATH (/usr/bin:/bin:/usr/sbin:/sbin), and relative SOCC_DATA_DIR from parentTmp!
    const delayedStart = spawnSync('/bin/sh', [ctlScript, 'start'], {
      cwd: parentTmp,
      env: {
        HOME: process.env.HOME,
        PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
        SOCC_DATA_DIR: `./${relDataName}`,
        AIIT_DIR: aiitRoot,
        SOCC_PORT: String(soccPort),
        AIIT_PORT: String(aiitPort),
        SOCC_TMPDIR: soccTmp,
        SOCC_STARTUP_DELAY_MS: '4200',
        SOCC_AUTONOMOUS_REPAIR: '1',
      },
      encoding: 'utf8',
      timeout: 90000,
    });

    const soccPidBefore = Number(readFileSync(join(absDataDir, 'run/socc.pid'), 'utf8').trim());
    const bridgePidBefore = Number(readFileSync(join(absDataDir, 'run/bridge.pid'), 'utf8').trim());

    record('Delayed SOCC initialization (4.2s), minimal PATH Homebrew resolution, and relative directory canonicalization',
      delayedStart.status === 0 &&
      delayedStart.stdout.includes('Overall Health : HEALTHY') &&
      pidAlive(soccPidBefore) &&
      pidAlive(bridgePidBefore),
      { exitCode: delayedStart.status, durationMs: delayedStart.durationMs, soccPid: soccPidBefore, bridgePid: bridgePidBefore });

    // 4b: Repeated startup (idempotent when already healthy — preserves existing PIDs)
    const repeatedStart = runCtl(['start'], {
      SOCC_DATA_DIR: absDataDir,
      AIIT_DIR: aiitRoot,
      SOCC_PORT: String(soccPort),
      AIIT_PORT: String(aiitPort),
      SOCC_TMPDIR: soccTmp,
    });
    const soccPidAfter = Number(readFileSync(join(absDataDir, 'run/socc.pid'), 'utf8').trim());
    const bridgePidAfter = Number(readFileSync(join(absDataDir, 'run/bridge.pid'), 'utf8').trim());

    record('Repeated startup idempotency',
      repeatedStart.status === 0 &&
      soccPidAfter === soccPidBefore &&
      bridgePidAfter === bridgePidBefore &&
      repeatedStart.stdout.includes('Overall Health : HEALTHY'),
      { exitCode: repeatedStart.status, soccPidUnchanged: soccPidAfter === soccPidBefore, bridgePidUnchanged: bridgePidAfter === bridgePidBefore });

    // 4c: Complete DNS failure scenario from SOCC -> AIIT -> independently verified recovery
    const opTok = readFileSync(join(absDataDir, 'operator-token'), 'utf8').trim();
    const intTok = readFileSync(join(absDataDir, 'integration-token'), 'utf8').trim();
    const soccBase = `http://127.0.0.1:${soccPort}`;
    const aiitBase = `http://127.0.0.1:${aiitPort}`;

    const labBaseline = await (await fetch(`${soccBase}/api/lab`, {
      headers: { 'X-SOCC-Operator-Token': opTok },
    })).json();
    assert.equal(labBaseline.dns, true, 'Baseline DNS probe should be healthy');

    // Inject dns-fail in SOCC
    const injectRes = await fetch(`${soccBase}/api/faults`, {
      method: 'POST',
      headers: {
        Origin: soccBase,
        'X-SOCC-Operator': '1',
        'X-SOCC-Operator-Token': opTok,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ key: 'dns-fail', impact: 'office' }),
    });
    assert.equal(injectRes.status, 201);
    const dnsFault = await injectRes.json();

    // Verify UDP DNS responder immediately drops queries during active dns-fail
    const probesDuringOutage = await (await fetch(`${soccBase}/api/integration/probes`, {
      headers: { Authorization: `Bearer ${intTok}` },
    })).json();

    // Wait up to 15s for bridge tick to ingest into AIIT, execute restart-dns, and independently verify UDP DNS recovery
    let dnsRecord = null;
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const rep = JSON.parse(readFileSync(join(absDataDir, 'aiit-bridge-report.json'), 'utf8'));
      const found = rep.records.find(r => r.incidentId === dnsFault.id);
      if (found && found.verification === true && found.ticketNumber) {
        dnsRecord = found;
        break;
      }
      await delay(300);
    }
    assert.ok(dnsRecord, 'DNS fault was not processed and verified within 15s');

    // Independently verify SOCC UDP DNS probe, SOCC state, and AIIT ticket state
    const probesAfter = await (await fetch(`${soccBase}/api/integration/probes`, {
      headers: { Authorization: `Bearer ${intTok}` },
    })).json();
    const soccStateAfter = await (await fetch(`${soccBase}/api/state`, {
      headers: { 'X-SOCC-Operator-Token': opTok },
    })).json();
    const resolvedIncident = soccStateAfter.faults.find(f => f.id === dnsFault.id);
    const soccMetrics = await (await fetch(`${soccBase}/api/metrics`, {
      headers: { 'X-SOCC-Operator-Token': opTok },
    })).json();

    record('Complete DNS failure scenario from SOCC through AIIT to independently verified recovery',
      probesDuringOutage.dns === false &&
      dnsRecord.diagnosis === 'NETWORK_DNS_RESOLUTION_FAILURE' &&
      dnsRecord.executedAction === 'restart-dns' &&
      dnsRecord.actionAccepted === true &&
      dnsRecord.verification === true &&
      dnsRecord.evidence === 'loopback-protocol' &&
      probesAfter.dns === true &&
      resolvedIncident?.status === 'resolved' &&
      resolvedIncident?.resolvedBy === 'integration' &&
      soccMetrics.claimMismatches === 0,
      {
        incidentId: dnsFault.id,
        udpDnsProbeDuringOutage: probesDuringOutage.dns,
        aiitTicketNumber: dnsRecord.ticketNumber,
        aiitTicketStatus: dnsRecord.ticketStatus,
        executedAction: dnsRecord.executedAction,
        independentVerification: dnsRecord.verification,
        evidence: dnsRecord.evidence,
        udpDnsProbeRestored: probesAfter.dns,
        claimMismatches: soccMetrics.claimMismatches,
      });

    // 4d: Verify both applications accessible & functional in real Chromium
    const { chromium } = await import(pathToFileURL(resolve(aiitRoot, 'node_modules/@playwright/test/index.mjs')).href);
    const browser = await chromium.launch({ headless: true });
    const pageErrors = [];
    try {
      // Chromium Check 1: SOCC UI
      const soccPage = await browser.newPage({ viewport: { width: 1280, height: 850 } });
      soccPage.on('pageerror', e => pageErrors.push(`SOCC: ${e.message}`));
      await soccPage.goto(soccBase);
      await soccPage.locator('#access-code').fill(opTok);
      await soccPage.locator('#login-submit').click();
      await soccPage.locator('#login').waitFor({ state: 'hidden' });
      await soccPage.locator('#advanced-nav').evaluate(d => { d.open = true; }); // legacy pages now live under Advanced Tools
      await soccPage.locator('[data-page=help]').click();
      await soccPage.locator('#bridge-monitor', { hasText: dnsRecord.ticketNumber }).waitFor({ timeout: 10000 });
      await soccPage.locator('#bridge-monitor', { hasText: 'Recovery verified' }).waitFor({ timeout: 5000 });
      await soccPage.locator('[data-page=evaluation]').click();
      await soccPage.locator('#probe-lab').click();
      await soccPage.locator('#probe-result', { hasText: 'DNS: OK' }).waitFor({ timeout: 5000 });
      const soccTitle = await soccPage.title();
      await soccPage.close();

      // Chromium Check 2: AIIT Portal UI via real synthetic OIDC browser sign-in
      const aiitContext = await browser.newContext({ viewport: { width: 1280, height: 850 } });
      const aiitPage = await aiitContext.newPage();
      aiitPage.on('pageerror', e => pageErrors.push(`AIIT: ${e.message}`));
      await aiitPage.goto(`${aiitBase}/app`);
      await aiitPage.locator('#enterprise-login-btn').waitFor({ state: 'visible', timeout: 10000 });
      await aiitPage.locator('#enterprise-login-btn').click();
      // Synthetic loopback OIDC login form
      await aiitPage.locator('input[name="email"]').fill('it1@example.test');
      await aiitPage.locator('input[name="password"]').fill('fictional-office-demo');
      await aiitPage.locator('button', { hasText: 'Sign in' }).click();
      await aiitPage.locator('#workspace-section').waitFor({ state: 'visible', timeout: 15000 });
      await aiitPage.click('button[data-tab="tickets"]');
      await aiitPage.locator('#tab-tickets', { hasText: dnsRecord.ticketNumber }).waitFor({ timeout: 10000 });
      const aiitTitle = await aiitPage.title();
      await aiitContext.close();

      record('Both applications accessible and interactive in Chromium',
        pageErrors.length === 0 && Boolean(soccTitle) && Boolean(aiitTitle),
        { soccTitle, aiitTitle, verifiedTicketInBothUIs: dnsRecord.ticketNumber, pageErrors });
    } finally {
      await browser.close();
    }

    // 4e: Accurate health reporting when healthy, then Process Crash Detection on SIGKILL
    const healthyCheck = runCtl(['health'], {
      SOCC_DATA_DIR: absDataDir,
      SOCC_PORT: String(soccPort),
      AIIT_PORT: String(aiitPort),
    });

    // Crash AIIT+Bridge process via SIGKILL
    process.kill(bridgePidBefore, 'SIGKILL');
    await delay(500);
    const crashedBridgeHealth = runCtl(['health'], {
      SOCC_DATA_DIR: absDataDir,
      SOCC_PORT: String(soccPort),
      AIIT_PORT: String(aiitPort),
    });

    // Crash SOCC process via SIGKILL
    process.kill(soccPidBefore, 'SIGKILL');
    await delay(500);
    const crashedBothHealth = runCtl(['health'], {
      SOCC_DATA_DIR: absDataDir,
      SOCC_PORT: String(soccPort),
      AIIT_PORT: String(aiitPort),
    });

    // Clean stop after crash clears stale crash state and any orphaned disposable Postgres
    const postCrashStop = runCtl(['stop'], {
      SOCC_DATA_DIR: absDataDir,
      SOCC_PORT: String(soccPort),
      AIIT_PORT: String(aiitPort),
      SOCC_TMPDIR: soccTmp,
    });
    const stoppedStatus = runCtl(['status'], {
      SOCC_DATA_DIR: absDataDir,
      SOCC_PORT: String(soccPort),
      AIIT_PORT: String(aiitPort),
    });
    const stoppedHealth = runCtl(['health'], {
      SOCC_DATA_DIR: absDataDir,
      SOCC_PORT: String(soccPort),
      AIIT_PORT: String(aiitPort),
    });

    record('Process crash detection and accurate health reporting',
      healthyCheck.status === 0 &&
      crashedBridgeHealth.status === 1 &&
      crashedBridgeHealth.stdout.includes('crashed (last PID') &&
      crashedBridgeHealth.stdout.includes('Bridge Status  : crashed') &&
      crashedBothHealth.status === 1 &&
      crashedBothHealth.stdout.includes(`crashed (last PID ${soccPidBefore}`) &&
      postCrashStop.status === 0 &&
      stoppedStatus.stdout.includes('PID: stopped') &&
      stoppedHealth.status === 1,
      {
        healthyExit: healthyCheck.status,
        afterBridgeSigkillExit: crashedBridgeHealth.status,
        afterSoccSigkillExit: crashedBothHealth.status,
        stoppedHealthExit: stoppedHealth.status,
      });
  } finally {
    runCtl(['stop'], {
      SOCC_DATA_DIR: absDataDir,
      SOCC_PORT: String(soccPort),
      AIIT_PORT: String(aiitPort),
      SOCC_TMPDIR: soccTmp,
    });
    rmSync(parentTmp, { recursive: true, force: true });
  }
}

console.log('\n=== ALL ISOLATED ACCEPTANCE TESTS PASSED ===');
console.log(JSON.stringify({ passedCount: results.length, results }, null, 2));
