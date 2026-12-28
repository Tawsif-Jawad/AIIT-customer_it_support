/*
 * Phase 2D.2B Step 4 — Native Interruption Validation on a Separate Disposable Lab (Read-Only Diagnostics Only).
 *
 * Builds an isolated endpoint guest image from exact reviewed commit d461658f69ea4677c8455915334b0dd0d0b79b62
 * on a brand-new disposable lab directory and unused loopback port (13972), leaving ports 13961, 13962, 13964,
 * 13970, and 13971 completely untouched.
 *
 * Executes three genuine OS-level native interruptions previously covered only by fixtures:
 *   a) API interruption (SIGKILL of live AIIT server during an active agent heartbeat + RUNNING read-only diagnostic)
 *   b) Network / relay interruption (L4 severing of active & new vsock->gateway sockets across heartbeatStaleMs)
 *   c) PostgreSQL interruption (pg_ctl -m immediate stop/start under active heartbeats, workers, and low-storage telemetry)
 *
 * Strictly read-only diagnostics: zero repair activations, zero allowlist entries, zero repair jobs/dispatches.
 * Performs full teardown of only the new disposable lab and verifies SysV shared-memory segments before and after.
 */
import assert from 'node:assert/strict';
import { createHash, verify } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../../..');
const REVIEWER_ROOT = path.resolve(REPO_ROOT, '../m9d-reviewer-workspace');
const LAUNCHER_BIN = path.resolve(REPO_ROOT, '../m9d-endpoint-lab/bin/boot-endpoint');
const ENDPOINT_SCRIPTS = path.join(REVIEWER_ROOT, 'socc/live-lab/endpoint');
const APK_CACHE = path.join(REVIEWER_ROOT, 'apk-cache');
const PG_BINDIR = '/opt/homebrew/opt/postgresql@18/bin';
const TARGET_COMMIT = 'd461658f69ea4677c8455915334b0dd0d0b79b62';
const PROTECTED_PORTS = [13961, 13962, 13964, 13970, 13971];
const DISPOSABLE_PORT = Number(process.env.AIIT_2D2B_INTERRUPTION_PORT || 13972);
assert.ok(!PROTECTED_PORTS.includes(DISPOSABLE_PORT), 'Must never use a protected or retained lab port');

const { login, sleep } = await import(pathToFileURL(path.join(ENDPOINT_SCRIPTS, 'aiit-client.mjs')).href);

const sha256 = input => createHash('sha256').update(input).digest('hex');
const TERMINAL_JOB_STATES = ['SUCCEEDED', 'FAILED', 'BLOCKED', 'TIMED_OUT', 'CANCELLED', 'INTERRUPTED_NEEDS_REVIEW'];

function readSysvShm() {
  const raw = execFileSync('ipcs', ['-m'], { encoding: 'utf8' });
  const segments = [];
  for (const line of raw.split('\n')) {
    const m = /^m\s+(\d+)\s+(0x[0-9a-fA-F]+)\s+(\S+)\s+(\S+)\s+(\S+)/.exec(line.trim());
    if (m) segments.push({ id: Number(m[1]), key: m[2], mode: m[3], owner: m[4], group: m[5] });
  }
  return { count: segments.length, segments, raw: raw.trim() };
}

async function isTcpOpen(port) {
  return new Promise(resolve => {
    const s = net.connect({ host: '127.0.0.1', port, timeout: 1000 });
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('error', () => { s.destroy(); resolve(false); });
    s.once('timeout', () => { s.destroy(); resolve(false); });
  });
}

async function until(check, timeoutSeconds = 120, intervalMs = 500, label = 'condition') {
  const deadline = Date.now() + timeoutSeconds * 1000;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await sleep(intervalMs);
  }
  throw new Error(`Timed out after ${timeoutSeconds}s waiting for ${label}`);
}

function createSwitchableUnixRelay(listenSockPath, upstreamSockPath) {
  const activePairs = new Set();
  const stats = { open: true, acceptedWhenOpen: 0, droppedWhenClosed: 0, severedActivePairs: 0 };
  try { fs.unlinkSync(listenSockPath); } catch { /* ignore */ }

  const server = net.createServer(client => {
    if (!stats.open) {
      stats.droppedWhenClosed++;
      client.destroy();
      return;
    }
    stats.acceptedWhenOpen++;
    const upstream = net.connect(upstreamSockPath);
    const pair = { client, upstream };
    activePairs.add(pair);
    const cleanup = () => {
      activePairs.delete(pair);
      client.destroy();
      upstream.destroy();
    };
    client.pipe(upstream);
    upstream.pipe(client);
    client.on('error', cleanup);
    upstream.on('error', cleanup);
    client.on('close', cleanup);
    upstream.on('close', cleanup);
  });

  return {
    stats,
    async start() {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(listenSockPath, () => {
          fs.chmodSync(listenSockPath, 0o600);
          resolve();
        });
      });
    },
    sever() {
      stats.open = false;
      for (const pair of [...activePairs]) {
        stats.severedActivePairs++;
        pair.client.destroy();
        pair.upstream.destroy();
        activePairs.delete(pair);
      }
    },
    restore() {
      stats.open = true;
    },
    async close() {
      this.sever();
      await new Promise(resolve => server.close(() => resolve()));
    },
  };
}

const timeline = [];
const log = entry => {
  const item = { at: new Date().toISOString(), ...entry };
  timeline.push(item);
  console.log(JSON.stringify(item).slice(0, 360));
};

const sysvBefore = readSysvShm();
assert.equal(await isTcpOpen(DISPOSABLE_PORT), false, `Disposable port ${DISPOSABLE_PORT} is already in use`);

const lab = fs.mkdtempSync('/tmp/aiit-2d2b-int.');
fs.chmodSync(lab, 0o700);
const sockHash = sha256(path.resolve(lab)).slice(0, 10);
const sockDir = `/tmp/socc9b-${sockHash}`;

let aiitChild = null;
let labChild = null;
let relayProxy = null;
let pgClusterInfo = null;
let summary = null;

function control(route, body) {
  return JSON.parse(execFileSync('curl', [
    '-fsS', '--max-time', '90', '--unix-socket', path.join(lab, 'control.sock'),
    ...(body ? ['-H', 'content-type: application/json', '-d', '@-'] : ['-X', route === '/status' || route === '/audit' ? 'GET' : 'POST']),
    'http://localhost' + route,
  ], { input: body ? JSON.stringify(body) : '', encoding: 'utf8' }));
}

function pgSql(sql) {
  assert.ok(pgClusterInfo, 'PostgreSQL cluster info not initialized');
  return execFileSync(path.join(PG_BINDIR, 'psql'), [
    '-h', pgClusterInfo.dir, '-p', String(pgClusterInfo.port), '-U', 'aiit_test',
    '-X', '-Aqt', '-v', 'ON_ERROR_STOP=1', '-d', pgClusterInfo.database, '-c', sql,
  ], { encoding: 'utf8', maxBuffer: 16 << 20 }).trim();
}

function pgJson(expr) {
  const out = pgSql(`BEGIN READ ONLY; SELECT (${expr})::text; COMMIT;`);
  const line = out.split('\n').find(l => l.trim().startsWith('{') || l.trim().startsWith('['));
  return JSON.parse(line);
}

async function startDisposableAiit(resume) {
  const infoPath = path.join(lab, 'aiit-instance.json');
  const pgInfoPath = path.join(lab, 'pg-cluster.json');
  try { fs.unlinkSync(infoPath); } catch { /* fresh */ }
  const startedMs = Date.now();
  const child = spawn(process.execPath, [path.join(lab, 'disposable-aiit.mjs'), resume ? '--resume' : '--init'], {
    cwd: path.join(lab, 'aiit'),
    env: {
      ...process.env,
      TMPDIR: '/tmp',
      PG_BINDIR,
      PATH: `${PG_BINDIR}:${process.env.PATH}`,
      AIIT_ENDPOINT_HEALTH: '1',
      AIIT_ENDPOINT_HEALTH_INTERVAL_SECONDS: '10',
      AIIT_PROACTIVE_DIAGNOSTIC_SBUS: 'office-sbu-0',
      AIIT_REPAIR_POLICY_FILE: path.join(lab, 'repair-policy.json'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const logFile = path.join(lab, resume ? 'aiit-resumed.log' : 'aiit-initial.log');
  child.stderr.on('data', chunk => fs.appendFileSync(logFile, chunk));
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out starting disposable AIIT')), 90_000);
    child.once('exit', (code, sig) => {
      clearTimeout(timer);
      reject(new Error(`Disposable AIIT exited early (code=${code}, sig=${sig})`));
    });
    createInterface({ input: child.stdout }).on('line', line => {
      fs.appendFileSync(logFile, line + '\n');
      if (line.includes('"AIIT_INSTANCE_READY"')) {
        clearTimeout(timer);
        resolve();
      }
    });
  });
  aiitChild = child;
  pgClusterInfo = JSON.parse(fs.readFileSync(pgInfoPath, 'utf8'));
  const info = JSON.parse(fs.readFileSync(infoPath, 'utf8'));
  return { child, info, startupMs: Date.now() - startedMs };
}

try {
  log({ stage: 'preflight', lab, disposablePort: DISPOSABLE_PORT, protectedPortsUntouched: PROTECTED_PORTS, sysvBeforeCount: sysvBefore.count });

  // 1. Checkout exact reviewed commit d461658 in isolated disposable clone (leaves main repo & worktrees untouched)
  const aiitDir = path.join(lab, 'aiit');
  execFileSync('git', ['clone', '--quiet', '--no-checkout', REPO_ROOT, aiitDir]);
  execFileSync('git', ['-C', aiitDir, 'checkout', '--quiet', '--detach', TARGET_COMMIT]);
  const headCommit = execFileSync('git', ['-C', aiitDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  assert.equal(headCommit, TARGET_COMMIT);
  fs.symlinkSync(path.join(REPO_ROOT, 'node_modules'), path.join(aiitDir, 'node_modules'));

  // 2. Build measured endpoint image from d461658 (read-only diagnostics only; zero repair activations)
  const builderDir = path.join(lab, 'builder');
  fs.mkdirSync(builderDir, { recursive: true, mode: 0o700 });
  for (const name of ['build_endpoint_image.py', 'endpoint.py', 'init', 'endpoint-packages.lock']) {
    fs.copyFileSync(path.join(ENDPOINT_SCRIPTS, name), path.join(builderDir, name));
  }
  let builderSrc = fs.readFileSync(path.join(builderDir, 'build_endpoint_image.py'), 'utf8');
  builderSrc = builderSrc.replace(
    "    'packages/shared/src/agent-envelope.ts',\n",
    "    'packages/shared/src/agent-envelope.ts',\n    'apps/worker/src/bounded-cleanup.ts',\n    'packages/shared/src/cleanup-contract.ts',\n    'packages/shared/src/repair-policy.ts',\n"
  );
  fs.writeFileSync(path.join(builderDir, 'build_endpoint_image.py'), builderSrc);

  fs.mkdirSync(path.join(lab, 'bin'), { recursive: true, mode: 0o700 });
  fs.copyFileSync(LAUNCHER_BIN, path.join(lab, 'bin/boot-endpoint'));
  fs.chmodSync(path.join(lab, 'bin/boot-endpoint'), 0o755);

  const imageBuildStart = Date.now();
  execFileSync('python3', [
    path.join(builderDir, 'build_endpoint_image.py'),
    '--aiit-root', aiitDir,
    '--out', path.join(lab, 'image'),
    '--cache', APK_CACHE,
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  const imageManifest = JSON.parse(fs.readFileSync(path.join(lab, 'image/image-manifest.json'), 'utf8'));
  assert.equal(imageManifest.agentBundle.aiitCommit, TARGET_COMMIT);
  log({
    stage: 'image-built',
    buildMs: Date.now() - imageBuildStart,
    aiitCommit: imageManifest.agentBundle.aiitCommit,
    treeSha256: imageManifest.agentBundle.treeSha256,
    kernelSha256: imageManifest.kernelSha256,
    initramfsSha256: imageManifest.initramfsSha256,
  });

  // 3. Write strictly read-only policy file (empty scopedActivations, empty highSeverityRepairAllowlist)
  const policyFile = path.join(lab, 'repair-policy.json');
  fs.writeFileSync(policyFile, JSON.stringify({ scopedActivations: [], highSeverityRepairAllowlist: [] }, null, 2) + '\n', { mode: 0o600 });

  // 4. Write disposable AIIT launcher supporting --init and --resume against the same disposable PostgreSQL cluster
  const runnerWrapper = `
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const resume = process.argv.includes('--resume');
const labDir = ${JSON.stringify(lab)};
const aiitRoot = ${JSON.stringify(aiitDir)};
const port = ${DISPOSABLE_PORT};
const pgFile = path.join(labDir, 'pg-cluster.json');
const infoFile = path.join(labDir, 'aiit-instance.json');

process.chdir(aiitRoot);
process.env.TMPDIR = '/tmp';

const { disposablePostgres, localPostgres } = await import(pathToFileURL(path.join(aiitRoot, 'tests/support/disposable-postgres.ts')).href);
const { startOffice } = await import(pathToFileURL(path.join(aiitRoot, 'scripts/synthetic/office.ts')).href);

let cluster;
let expectedSystemId;
if (!resume) {
  cluster = await disposablePostgres('/tmp');
  expectedSystemId = cluster.systemId();
  fs.writeFileSync(pgFile, JSON.stringify({
    dir: cluster.dir,
    port: cluster.port,
    database: cluster.database,
    url: cluster.url,
    systemId: expectedSystemId,
  }, null, 2), { mode: 0o600 });
} else {
  const saved = JSON.parse(fs.readFileSync(pgFile, 'utf8'));
  cluster = localPostgres(saved.dir, saved.port, saved.database);
  expectedSystemId = saved.systemId;
}

const office = await startOffice(port, true, false, undefined, true, true, {
  cluster,
  resume,
  expectedSystemId,
});

fs.writeFileSync(infoFile, JSON.stringify({
  publicUrl: office.publicUrl,
  issuer: office.issuer.issuer,
  databaseUrl: cluster.url,
  pid: process.pid,
  aiitRoot,
  resume,
  startedAt: new Date().toISOString(),
}, null, 2), { mode: 0o600 });

console.log(JSON.stringify({ event: 'AIIT_INSTANCE_READY', publicUrl: office.publicUrl, pid: process.pid, resume }));

let closing = false;
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    if (closing) return;
    closing = true;
    try { await office.close(); } finally { process.exit(0); }
  });
}
setInterval(() => {}, 1 << 30);
`;
  fs.writeFileSync(path.join(lab, 'disposable-aiit.mjs'), runnerWrapper, { mode: 0o600 });

  let { info, startupMs: initialAiitStartupMs } = await startDisposableAiit(false);
  assert.equal(info.publicUrl, `http://127.0.0.1:${DISPOSABLE_PORT}`);
  log({ stage: 'aiit-started', publicUrl: info.publicUrl, aiitPid: info.pid, pgDir: pgClusterInfo.dir, pgPort: pgClusterInfo.port, pgSystemId: pgClusterInfo.systemId, startupMs: initialAiitStartupMs });

  // 5. Start endpoint-lab.mjs and interpose switchable L4 Unix-socket relay on gateway.sock BEFORE booting VM
  labChild = spawn(process.execPath, [path.join(ENDPOINT_SCRIPTS, 'endpoint-lab.mjs'), 'serve', lab, path.join(lab, 'image'), info.publicUrl], {
    cwd: aiitDir,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const labLogFile = path.join(lab, 'endpoint-lab.log');
  labChild.stderr.on('data', chunk => fs.appendFileSync(labLogFile, chunk));
  const labReady = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out starting endpoint-lab.mjs')), 30_000);
    createInterface({ input: labChild.stdout }).on('line', line => {
      fs.appendFileSync(labLogFile, line + '\n');
      if (line.includes('"ENDPOINT_LAB_READY"')) {
        clearTimeout(timer);
        resolve(JSON.parse(line));
      }
    });
  });

  const gatewaySock = labReady.gatewaySock;
  const gatewayUpstreamSock = gatewaySock + '.upstream';
  fs.renameSync(gatewaySock, gatewayUpstreamSock);
  relayProxy = createSwitchableUnixRelay(gatewaySock, gatewayUpstreamSock);
  await relayProxy.start();

  // 6. Boot isolated guest VM, verify Ed25519 boot attestation, enroll mTLS identity, and stage read-only-observed cache pressure
  control('/boot');
  const bootStatus = await until(() => {
    const s = control('/status');
    return s.guestReady && s.attestation && s;
  }, 180, 1000, 'guest VM ready & attested');
  const bootId = bootStatus.bootId;
  const att = JSON.parse(fs.readFileSync(path.join(lab, `boot-${bootId}/attestation.json`), 'utf8'));
  assert.ok(verify(null, Buffer.from(JSON.stringify(att.attestation)), fs.readFileSync(path.join(lab, 'pki/launcher-ed25519.pub.pem')), Buffer.from(att.signature, 'base64')));
  assert.equal(att.attestation.devices.network, 'none');
  assert.equal(att.attestation.sealedImmutable, true);
  assert.equal(att.attestation.remeasuredAfterStart, true);
  assert.equal(att.attestation.aiitCommit, TARGET_COMMIT);

  let emp = await login(info, 'employee1@example.test');
  let it = await login(info, 'it1@example.test');
  const issuedToken = await it.post('/api/terminal/devices/enrollment-tokens', {
    expectedHostname: 'workstation-001',
    platform: 'linux',
    sbuId: emp.user.sbuId,
    assignedUserId: emp.user.id,
  });
  assert.equal(issuedToken.status, 201);
  const enrolled = control('/enroll', { enrollmentToken: issuedToken.data.enrollmentToken });
  assert.equal(enrolled.provision.ok, true);
  const binding = await until(() => {
    const b = control('/status').binding;
    return b?.deviceId && b;
  }, 30, 500, 'device enrollment binding');
  const deviceId = binding.deviceId;
  execFileSync('/opt/homebrew/opt/openssl@3/bin/openssl', [
    'verify', '-purpose', 'sslclient', '-CAfile', path.join(lab, 'pki/terminal-ca.pem'),
    path.join(lab, `boot-${bootId}/device.pem`),
  ], { stdio: 'pipe' });

  const runReadOnlyManifest = async (sessionIt, label) => {
    const t0 = Date.now();
    const created = await sessionIt.post('/api/terminal/executions', {
      idempotencyKey: `2d2b-int-manifest-${label}-${Date.now()}`,
      deviceId,
      commandId: 'diag.system.cleanup_manifest',
      commandVersion: '1.1.0',
      parameters: { tempScope: 'aiit-agent-cache' },
      executionMode: 'MODE_B_IT_CONTROLLED',
      justification: `Phase 2D.2B native interruption read-only diagnostic (${label})`,
    });
    assert.equal(created.status, 201, `Manifest queue failed (${label}): ${JSON.stringify(created.data)}`);
    const job = await until(async () => {
      const r = await sessionIt.get('/api/terminal/executions/' + created.data.job.id);
      return r.status === 200 && TERMINAL_JOB_STATES.includes(r.data.job?.status) && r.data.job;
    }, 90, 400, `manifest completion (${label})`);
    assert.equal(job.status, 'SUCCEEDED');
    assert.equal(job.verification?.verified, true);
    const dbEnvelope = pgJson(`json_build_object('signature', (SELECT "dispatchedEnvelope"->>'signature' FROM "TerminalExecutionJob" WHERE id='${job.id}'), 'deviceId', (SELECT "dispatchedEnvelope"->>'deviceId' FROM "TerminalExecutionJob" WHERE id='${job.id}'))`);
    assert.equal(dbEnvelope.deviceId, deviceId);
    assert.match(dbEnvelope.signature ?? '', /^[0-9a-f]{64}$/);
    const report = JSON.parse(job.stdoutPreview.trim().split('\n').at(-1));
    return { jobId: job.id, status: job.status, verified: job.verification.verified, envelopeSigned: true, roundTripMs: Date.now() - t0, outcome: report.outcome, excluded: report.excluded, manifestDigest: report.manifestDigest };
  };

  const baselineHealthyManifest = await runReadOnlyManifest(it, 'baseline-healthy');
  assert.equal(baselineHealthyManifest.outcome, 'NO_ELIGIBLE_FILES');

  // Stage bounded tmpfs pressure on this disposable guest so active low-storage sampling runs across all 3 interruptions
  const cacheBefore = control('/guest/cache-observe', {});
  const fillBytes = cacheBefore.freeBytes - 4096;
  for (let rem = fillBytes, idx = 1; rem > 0; idx++) {
    const chunk = Math.min(524288, rem);
    const wr = control('/guest/cache-write', { name: `entry-${String(idx).padStart(3, '0')}.bin`, bytes: chunk });
    assert.equal(wr.result, 'written');
    rem -= chunk;
  }
  const cacheStaged = control('/guest/cache-observe', {});
  assert.equal(cacheStaged.freeBytes, 4096);
  assert.equal(cacheStaged.probe.result, 'ENOSPC');
  assert.equal(cacheStaged.control.sha256, cacheBefore.control.sha256);

  const baselineIncidentItem = await until(async () => {
    const r = await it.get('/api/device-health');
    const item = r.data.items?.find(d => d.deviceId === deviceId);
    return item?.incident?.investigation === 'IT_REQUIRED' && item;
  }, 240, 1000, 'proactive storage incident & signed read-only investigation');
  const incidentId = baselineIncidentItem.incident.id;

  const readReconciliationSnapshot = () => pgJson(`json_build_object(
    'lastHeartbeatAt', (SELECT "lastHeartbeatAt" FROM "ManagedDevice" WHERE id='${deviceId}'),
    'incidentOpenedAudits', (SELECT count(*)::int FROM "AuditLog" WHERE action='ENDPOINT_STORAGE_INCIDENT_OPENED' AND "resourceId"='${deviceId}'),
    'proactiveRoutedAudits', (SELECT count(*)::int FROM "AuditLog" WHERE action='PROACTIVE_STORAGE_ROUTED' AND "resourceId"='${deviceId}'),
    'employeeNotifications', (SELECT count(*)::int FROM "Notification" WHERE "recipientId"='FIC-001'),
    'itNotifications', (SELECT count(*)::int FROM "Notification" WHERE id='health-it-${incidentId}'),
    'totalNotifications', (SELECT count(*)::int FROM "Notification"),
    'notificationJobs', (SELECT count(*)::int FROM "NotificationJob"),
    'tickets', (SELECT count(*)::int FROM "Ticket" WHERE "requesterId"='FIC-001'),
    'repairJobs', (SELECT count(*)::int FROM "TerminalExecutionJob" WHERE "commandId" LIKE 'repair.%'),
    'repairDispatches', (SELECT count(*)::int FROM "TerminalExecutionJob" WHERE "commandId" LIKE 'repair.%' AND "dispatchedEnvelope" IS NOT NULL),
    'interruptedJobs', (SELECT count(*)::int FROM "TerminalExecutionJob" WHERE status='INTERRUPTED_NEEDS_REVIEW'),
    'runningOrDispatchedJobs', (SELECT count(*)::int FROM "TerminalExecutionJob" WHERE status IN ('DISPATCHED','RUNNING','VERIFYING')),
    'terminalApprovals', (SELECT count(*)::int FROM "Approval" WHERE "actionType" LIKE 'TERMINAL_EXEC:%')
  )`);

  const baselineCounts = readReconciliationSnapshot();
  assert.equal(baselineCounts.incidentOpenedAudits, 1);
  assert.equal(baselineCounts.employeeNotifications, 1);
  assert.equal(baselineCounts.itNotifications, 1);
  assert.equal(baselineCounts.repairJobs, 0);
  assert.equal(baselineCounts.repairDispatches, 0);
  log({ stage: 'baseline-ready', bootId, deviceId, incidentId, controlSha256: cacheBefore.control.sha256, baselineCounts });

  // =========================================================================
  // TEST A: Native API Interruption during active heartbeat + RUNNING read-only diagnostic
  // =========================================================================
  const agentBeforeA = control('/guest/agent-status', {});
  const gwBeforeA = control('/status').gateway;

  // Queue ping diagnostic (~1,020ms runtime in guest) and catch it in RUNNING state before SIGKILLing AIIT API
  let inFlightJobId = null;
  for (let attempt = 1; attempt <= 3 && !inFlightJobId; attempt++) {
    const q = await it.post('/api/terminal/executions', {
      idempotencyKey: `2d2b-int-api-inflight-${attempt}-${Date.now()}`,
      deviceId,
      commandId: 'diag.network.gateway_connectivity',
      commandVersion: '1.0.0',
      parameters: { destination: '127.0.0.1' },
      executionMode: 'MODE_B_IT_CONTROLLED',
      justification: 'Read-only ping diagnostic to interrupt mid-execution via native API SIGKILL',
    });
    assert.equal(q.status, 201);
    const candidateId = q.data.job.id;
    const deadline = Date.now() + 6_000;
    while (Date.now() < deadline) {
      const r = await it.get('/api/terminal/executions/' + candidateId);
      if (r.data.job?.status === 'RUNNING') {
        inFlightJobId = candidateId;
        break;
      }
      if (TERMINAL_JOB_STATES.includes(r.data.job?.status)) break;
      await sleep(60);
    }
  }
  assert.ok(inFlightJobId, 'Expected to catch read-only diagnostic in RUNNING state');

  const oldAiitPid = info.pid;
  const apiKilledAtMs = Date.now();
  const apiKilledAtIso = new Date(apiKilledAtMs).toISOString();
  process.kill(oldAiitPid, 'SIGKILL');
  await new Promise(resolve => aiitChild.once('exit', resolve));
  aiitChild = null;

  // Confirm port is natively unreachable while guest agent continues heartbeating every 2s for ~10s
  let portRefusedDuringApiOutage = false;
  try {
    await fetch(`${info.publicUrl}/api/health`, { signal: AbortSignal.timeout(1500) });
  } catch {
    portRefusedDuringApiOutage = true;
  }
  assert.equal(portRefusedDuringApiOutage, true);
  await sleep(10_000);

  const gwDuringA = control('/status').gateway;
  const agentDuringA = control('/guest/agent-status', {});
  const upstreamUnavailableDelta = (gwDuringA.byReason?.UPSTREAM_UNAVAILABLE || 0) - (gwBeforeA.byReason?.UPSTREAM_UNAVAILABLE || 0);
  assert.ok(upstreamUnavailableDelta >= 1, 'Gateway must observe native UPSTREAM_UNAVAILABLE during API outage');
  assert.equal(agentDuringA.running, true);
  assert.equal(agentDuringA.pid, agentBeforeA.pid, 'Guest agent process must survive API outage without crashing');

  const apiOutageDurationMs = Date.now() - apiKilledAtMs;
  const resumed = await startDisposableAiit(true);
  info = resumed.info;
  const apiReadyAtMs = Date.now();
  const apiReadyAtIso = new Date(apiReadyAtMs).toISOString();

  emp = await login(info, 'employee1@example.test');
  it = await login(info, 'it1@example.test');

  await until(() => {
    const snap = readReconciliationSnapshot();
    return Date.parse(snap.lastHeartbeatAt) >= apiReadyAtMs && snap;
  }, 30, 300, 'post-API-recovery signed heartbeat');
  const apiHeartbeatRecoveryMs = Date.now() - apiReadyAtMs;

  const reconciledJob = (await it.get('/api/terminal/executions/' + inFlightJobId)).data.job;
  assert.equal(reconciledJob.status, 'INTERRUPTED_NEEDS_REVIEW');
  assert.equal(reconciledJob.attempts.length, 1, 'In-flight interrupted job must never be automatically replayed');

  const postApiManifest = await runReadOnlyManifest(it, 'post-api-interruption');
  const countsAfterA = readReconciliationSnapshot();
  assert.equal(countsAfterA.incidentOpenedAudits, 1);
  assert.equal(countsAfterA.employeeNotifications, 1);
  assert.equal(countsAfterA.itNotifications, 1);
  assert.equal(countsAfterA.interruptedJobs, 1);
  assert.equal(countsAfterA.runningOrDispatchedJobs, 0);
  assert.equal(countsAfterA.repairJobs, 0);
  assert.equal(countsAfterA.repairDispatches, 0);

  const testAResult = {
    test: 'api_interruption',
    verdict: 'PASS',
    killedAiitPid: oldAiitPid,
    resumedAiitPid: info.pid,
    guestAgentPidUnchanged: agentDuringA.pid === agentBeforeA.pid,
    guestAgentPid: agentDuringA.pid,
    inFlightDiagnosticJobId: inFlightJobId,
    inFlightReconciledStatus: reconciledJob.status,
    inFlightAttemptCount: reconciledJob.attempts.length,
    apiKilledAt: apiKilledAtIso,
    apiReadyAt: apiReadyAtIso,
    apiOutageDurationMs,
    resumeStartupMs: resumed.startupMs,
    heartbeatRecoveryAfterReadyMs: apiHeartbeatRecoveryMs,
    gatewayUpstreamUnavailableCount: upstreamUnavailableDelta,
    postRecoveryManifest: postApiManifest,
    reconciliationCounts: countsAfterA,
  };
  log({ stage: 'test-a-api-interruption', ...testAResult });

  // =========================================================================
  // TEST B: Native Network / Relay Interruption (Guest VM vsock <-> Launcher mTLS Gateway)
  // =========================================================================
  const gwBeforeB = control('/status').gateway;
  const agentBeforeB = control('/guest/agent-status', {});
  const relayStatsBefore = { ...relayProxy.stats };

  const relaySeveredAtMs = Date.now();
  const relaySeveredAtIso = new Date(relaySeveredAtMs).toISOString();
  relayProxy.sever();

  // Wait for heartbeatStaleMs (45s) to transition device ONLINE/ACTIONABLE -> OFFLINE
  await until(async () => {
    const r = await it.get('/api/device-health');
    const item = r.data.items?.find(d => d.deviceId === deviceId);
    return item?.status === 'OFFLINE' && item;
  }, 75, 1000, 'device OFFLINE transition during relay cut');
  const offlineDetectedMs = Date.now() - relaySeveredAtMs;

  const gwDuringB = control('/status').gateway;
  const agentDuringB = control('/guest/agent-status', {});
  assert.equal(gwDuringB.accepted - gwBeforeB.accepted, 0, 'Zero mTLS handshakes may reach launcher gateway while relay is severed');
  assert.equal(agentDuringB.running, true);
  assert.equal(agentDuringB.pid, agentBeforeB.pid);
  assert.ok(relayProxy.stats.droppedWhenClosed > relayStatsBefore.droppedWhenClosed, 'Guest vsock relay attempts must be actively dropped while severed');

  // Verify execution while OFFLINE is strictly refused (409 DEVICE_OFFLINE) with zero host fallback
  const offlineExecProbe = await it.post('/api/terminal/executions', {
    idempotencyKey: `2d2b-int-offline-probe-${Date.now()}`,
    deviceId,
    commandId: 'diag.system.disk_storage',
    commandVersion: '1.0.0',
    parameters: {},
    executionMode: 'MODE_B_IT_CONTROLLED',
    justification: 'Verify OFFLINE endpoint refuses execution with no host fallback',
  });
  assert.equal(offlineExecProbe.status, 409);
  assert.equal(offlineExecProbe.data.error?.code, 'DEVICE_OFFLINE');

  const relayOutageDurationMs = Date.now() - relaySeveredAtMs;
  const relayRestoredAtMs = Date.now();
  const relayRestoredAtIso = new Date(relayRestoredAtMs).toISOString();
  relayProxy.restore();

  await until(async () => {
    const snap = readReconciliationSnapshot();
    if (Date.parse(snap.lastHeartbeatAt) < relayRestoredAtMs) return false;
    const r = await it.get('/api/device-health');
    const item = r.data.items?.find(d => d.deviceId === deviceId);
    return item?.status === 'ACTIONABLE' && item;
  }, 30, 300, 'post-relay-restore mTLS heartbeat & ACTIONABLE state');
  const relayReconnectMs = Date.now() - relayRestoredAtMs;

  const gwAfterB = control('/status').gateway;
  assert.ok(gwAfterB.accepted > gwDuringB.accepted, 'Fresh mTLS handshakes must succeed after relay restore');

  const postRelayManifest = await runReadOnlyManifest(it, 'post-relay-interruption');
  // Allow one full 10s low-storage telemetry window after reconnect to confirm zero duplicate incidents/notifications
  await sleep(11_000);
  const healthAfterB = (await it.get('/api/device-health')).data.items?.find(d => d.deviceId === deviceId);
  assert.equal(healthAfterB.incident.id, incidentId);
  const countsAfterB = readReconciliationSnapshot();
  assert.equal(countsAfterB.incidentOpenedAudits, 1);
  assert.equal(countsAfterB.employeeNotifications, 1);
  assert.equal(countsAfterB.itNotifications, 1);
  assert.equal(countsAfterB.notificationJobs, 0);
  assert.equal(countsAfterB.repairJobs, 0);
  assert.equal(countsAfterB.repairDispatches, 0);

  const testBResult = {
    test: 'network_relay_interruption',
    verdict: 'PASS',
    relaySeveredAt: relaySeveredAtIso,
    relayRestoredAt: relayRestoredAtIso,
    relayOutageDurationMs,
    offlineTransitionMs: offlineDetectedMs,
    reconnectRecoveryMs: relayReconnectMs,
    severedActiveStreams: relayProxy.stats.severedActivePairs,
    droppedVsockAttemptsDuringOutage: relayProxy.stats.droppedWhenClosed - relayStatsBefore.droppedWhenClosed,
    gatewayMtlsAcceptedDuringOutage: gwDuringB.accepted - gwBeforeB.accepted,
    gatewayMtlsAcceptedAfterRestore: gwAfterB.accepted - gwDuringB.accepted,
    offlineExecutionRefusal: { status: offlineExecProbe.status, code: offlineExecProbe.data.error?.code },
    guestAgentPidUnchanged: agentDuringB.pid === agentBeforeB.pid,
    incidentIdPreserved: healthAfterB.incident.id === incidentId,
    postRecoveryManifest: postRelayManifest,
    reconciliationCounts: countsAfterB,
  };
  log({ stage: 'test-b-relay-interruption', ...testBResult });

  // =========================================================================
  // TEST C: Native PostgreSQL Interruption and Recovery (pg_ctl -m immediate stop -> start)
  // =========================================================================
  const aiitPidBeforeC = info.pid;
  const agentBeforeC = control('/guest/agent-status', {});
  const gwBeforeC = control('/status').gateway;

  const pgStoppedAtMs = Date.now();
  const pgStoppedAtIso = new Date(pgStoppedAtMs).toISOString();
  execFileSync(path.join(PG_BINDIR, 'pg_ctl'), ['-D', path.join(pgClusterInfo.dir, 'pg'), '-m', 'immediate', '-w', 'stop'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  // Hold PostgreSQL stopped for 12s while AIIT API, background workers, mTLS gateway, and guest agent stay running
  const healthDuringPgOutage = await fetch(`${info.publicUrl}/api/health`);
  const healthDuringPgData = await healthDuringPgOutage.json();
  assert.equal(healthDuringPgOutage.status, 503);
  assert.ok(healthDuringPgData.status === 'DEGRADED' || healthDuringPgData.error?.code === 'PERSISTENCE_FAILURE');

  const deviceHealthDuringPgOutage = await it.get('/api/device-health');
  assert.equal(deviceHealthDuringPgOutage.status, 503);

  const execDuringPgOutage = await it.post('/api/terminal/executions', {
    idempotencyKey: `2d2b-int-pgdown-${Date.now()}`,
    deviceId,
    commandId: 'diag.system.disk_storage',
    commandVersion: '1.0.0',
    parameters: {},
    executionMode: 'MODE_B_IT_CONTROLLED',
    justification: 'Verify clean transaction refusal while PostgreSQL is down',
  });
  assert.equal(execDuringPgOutage.status, 503);
  assert.equal(execDuringPgOutage.data.error?.code, 'PERSISTENCE_FAILURE');

  await sleep(12_000);
  const pgOutageDurationMs = Date.now() - pgStoppedAtMs;

  const pgRestartedAtMs = Date.now();
  const pgRestartedAtIso = new Date(pgRestartedAtMs).toISOString();
  execFileSync(path.join(PG_BINDIR, 'pg_ctl'), [
    '-D', path.join(pgClusterInfo.dir, 'pg'),
    '-l', path.join(pgClusterInfo.dir, 'postgres.log'),
    '-o', `-h 127.0.0.1 -p ${pgClusterInfo.port} -k ${pgClusterInfo.dir} -c unix_socket_permissions=0700`,
    '-w', 'start',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });

  const recoveredSystemId = pgSql('SELECT system_identifier::text FROM pg_control_system()');
  assert.equal(recoveredSystemId, pgClusterInfo.systemId);

  // Verify live AIIT API + Prisma pool recover automatically WITHOUT restarting AIIT process
  await until(async () => {
    const r = await fetch(`${info.publicUrl}/api/health`);
    return r.status === 200;
  }, 20, 250, 'API /api/health 200 after PostgreSQL recovery');
  const apiHealthRecoveryMs = Date.now() - pgRestartedAtMs;

  await until(() => {
    const snap = readReconciliationSnapshot();
    return Date.parse(snap.lastHeartbeatAt) >= pgRestartedAtMs && snap;
  }, 30, 300, 'post-PostgreSQL-recovery agent heartbeat');
  const pgHeartbeatRecoveryMs = Date.now() - pgRestartedAtMs;

  // Wait 12s so at least one full post-recovery low-storage sample + background worker sweep commits cleanly
  await sleep(12_000);

  const postPgManifest = await runReadOnlyManifest(it, 'post-postgres-interruption');
  const cacheFinal = control('/guest/cache-observe', {});
  assert.equal(cacheFinal.control.sha256, cacheBefore.control.sha256, 'Protected control file SHA-256 must remain intact');

  const healthAfterC = (await it.get('/api/device-health')).data.items?.find(d => d.deviceId === deviceId);
  assert.equal(healthAfterC.incident.id, incidentId);
  const agentAfterC = control('/guest/agent-status', {});
  assert.equal(agentAfterC.running, true);
  assert.equal(agentAfterC.pid, agentBeforeC.pid);

  const countsAfterC = readReconciliationSnapshot();
  assert.equal(countsAfterC.incidentOpenedAudits, 1, 'Zero duplicate storage incidents after PostgreSQL recovery');
  assert.equal(countsAfterC.proactiveRoutedAudits, 1, 'Zero duplicate IT routings after PostgreSQL recovery');
  assert.equal(countsAfterC.employeeNotifications, 1, 'Zero duplicate employee notifications after PostgreSQL recovery');
  assert.equal(countsAfterC.itNotifications, 1, 'Zero duplicate IT notifications after PostgreSQL recovery');
  assert.equal(countsAfterC.notificationJobs, 0, 'Zero unintended SMTP outbox jobs');
  assert.equal(countsAfterC.tickets, baselineCounts.tickets, 'Zero unintended proactive tickets');
  assert.equal(countsAfterC.runningOrDispatchedJobs, 0, 'Zero stranded in-flight jobs');
  assert.equal(countsAfterC.repairJobs, 0, 'Zero repair jobs');
  assert.equal(countsAfterC.repairDispatches, 0, 'Zero repair dispatches');
  assert.equal(countsAfterC.terminalApprovals, 0, 'Zero terminal approvals');

  const gwAfterC = control('/status').gateway;
  const testCResult = {
    test: 'postgresql_interruption',
    verdict: 'PASS',
    pgStoppedAt: pgStoppedAtIso,
    pgRestartedAt: pgRestartedAtIso,
    pgOutageDurationMs,
    apiHealthRecoveryMs,
    heartbeatRecoveryMs: pgHeartbeatRecoveryMs,
    aiitProcessSurvivedWithoutRestart: aiitChild?.exitCode === null && info.pid === aiitPidBeforeC,
    aiitPid: info.pid,
    guestAgentPidUnchanged: agentAfterC.pid === agentBeforeC.pid,
    pgSystemIdentifierVerified: recoveredSystemId,
    duringOutageResponses: {
      healthStatus: healthDuringPgOutage.status,
      healthCode: healthDuringPgData.status || healthDuringPgData.error?.code || null,
      deviceHealthStatus: deviceHealthDuringPgOutage.status,
      executionWriteStatus: execDuringPgOutage.status,
      executionWriteCode: execDuringPgOutage.data.error?.code,
      gatewayForwardedDelta: gwAfterC.forwarded - gwBeforeC.forwarded,
    },
    incidentIdPreserved: healthAfterC.incident.id === incidentId,
    controlFileSha256Verified: cacheFinal.control.sha256,
    postRecoveryManifest: postPgManifest,
    reconciliationCounts: countsAfterC,
  };
  log({ stage: 'test-c-postgresql-interruption', ...testCResult });

  summary = {
    schema: 'aiit.9d-phase-2d2b.native-interruptions/v1',
    executedAt: new Date().toISOString(),
    sourceCommit: TARGET_COMMIT,
    disposableLab: {
      labDir: lab,
      port: DISPOSABLE_PORT,
      protectedPortsUntouched: PROTECTED_PORTS,
      bootId,
      deviceId,
      incidentId,
      imageManifest: {
        kernelSha256: imageManifest.kernelSha256,
        initramfsSha256: imageManifest.initramfsSha256,
        agentBundleTreeSha256: imageManifest.agentBundle.treeSha256,
        aiitCommit: imageManifest.agentBundle.aiitCommit,
      },
      repairPolicy: { scopedActivations: [], highSeverityRepairAllowlist: [] },
    },
    tests: {
      apiInterruption: testAResult,
      networkRelayInterruption: testBResult,
      postgresqlInterruption: testCResult,
    },
    authorizationBoundary: {
      repairJobsCreated: countsAfterC.repairJobs,
      repairDispatchesExecuted: countsAfterC.repairDispatches,
      terminalApprovalsCreated: countsAfterC.terminalApprovals,
      controlFileSha256Before: cacheBefore.control.sha256,
      controlFileSha256After: cacheFinal.control.sha256,
      controlFileIntact: cacheFinal.control.sha256 === cacheBefore.control.sha256,
    },
  };
} finally {
  const teardownErrors = [];
  try {
    if (relayProxy) await relayProxy.close();
  } catch (e) { teardownErrors.push('relayProxy: ' + String(e.message || e)); }

  try {
    if (labChild && labChild.exitCode === null) {
      try { control('/shutdown'); } catch { labChild.kill('SIGTERM'); }
      await new Promise(resolve => {
        const t = setTimeout(() => { try { labChild.kill('SIGKILL'); } catch {} resolve(); }, 5000);
        labChild.once('exit', () => { clearTimeout(t); resolve(); });
      });
    }
  } catch (e) { teardownErrors.push('labChild: ' + String(e.message || e)); }

  try {
    if (aiitChild && aiitChild.exitCode === null) {
      aiitChild.kill('SIGTERM');
      await new Promise(resolve => {
        const t = setTimeout(() => { try { aiitChild.kill('SIGKILL'); } catch {} resolve(); }, 8000);
        aiitChild.once('exit', () => { clearTimeout(t); resolve(); });
      });
    }
  } catch (e) { teardownErrors.push('aiitChild: ' + String(e.message || e)); }

  try {
    if (pgClusterInfo?.dir && fs.existsSync(pgClusterInfo.dir)) {
      try {
        execFileSync(path.join(PG_BINDIR, 'pg_ctl'), ['-D', path.join(pgClusterInfo.dir, 'pg'), '-m', 'immediate', '-w', 'stop'], { stdio: 'ignore' });
      } catch { /* already stopped */ }
      fs.rmSync(pgClusterInfo.dir, { recursive: true, force: true });
    }
  } catch (e) { teardownErrors.push('pgCluster: ' + String(e.message || e)); }

  try {
    if (fs.existsSync(sockDir)) fs.rmSync(sockDir, { recursive: true, force: true });
  } catch (e) { teardownErrors.push('sockDir: ' + String(e.message || e)); }

  try {
    if (fs.existsSync(lab)) {
      try { execFileSync('/usr/bin/chflags', ['-R', 'nouchg', lab], { stdio: 'ignore' }); } catch { /* ignore */ }
      try { execFileSync('/bin/chmod', ['-R', 'u+w', lab], { stdio: 'ignore' }); } catch { /* ignore */ }
      fs.rmSync(lab, { recursive: true, force: true });
    }
  } catch (e) { teardownErrors.push('labDir: ' + String(e.message || e)); }

  const sysvAfter = readSysvShm();
  const disposablePortStillOpen = await isTcpOpen(DISPOSABLE_PORT);
  const teardownReport = {
    teardownAt: new Date().toISOString(),
    labDirRemoved: !fs.existsSync(lab),
    pgDirRemoved: pgClusterInfo?.dir ? !fs.existsSync(pgClusterInfo.dir) : true,
    sockDirRemoved: !fs.existsSync(sockDir),
    disposablePortClosed: !disposablePortStillOpen,
    sysvShmBeforeCount: sysvBefore.count,
    sysvShmAfterCount: sysvAfter.count,
    sysvShmLeakedCount: Math.max(0, sysvAfter.count - sysvBefore.count),
    sysvBeforeSegments: sysvBefore.segments,
    sysvAfterSegments: sysvAfter.segments,
    teardownErrors,
  };
  log({ stage: 'teardown', ...teardownReport });

  const finalPayload = {
    ...(summary || { verdict: 'FAILED_BEFORE_COMPLETION' }),
    teardown: teardownReport,
    timeline,
  };
  const outPath = path.join(HERE, 'native-interruptions.json');
  fs.writeFileSync(outPath, JSON.stringify(finalPayload, null, 2) + '\n');
}
