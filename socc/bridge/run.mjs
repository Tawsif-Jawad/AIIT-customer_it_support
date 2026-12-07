import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import net from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { createSoccClient } from '../scripts/integration-client.mjs';
import { createAiitSession } from './aiit-session.mjs';
import { createBridge } from './bridge.mjs';
import { startCleanManualOffice } from './clean-aiit.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const aiitRoot = process.cwd();

// Commits whose synthetic-office contract this bridge has been exercised against. Add a SHA only after a real run passes.
const reviewed = new Set([
  'ebc0ca1de7405cc3cc6ee8374ba804105750711e',
  '7da3321e13567f564f14b8e823baed3863cae58f',
  '5f8e16aac733f69ac15d493580841a35ab5adc5f',
  '187ee3d02b1d6294241f12caad0503f772fd87b3',
  // 2026-11-30: AIIT feature/secure-terminal-integration HEAD; compatibility checked with
  // scripts/verify-launcher-remediation.mjs and the live SOCC 3.0 email journey before adding.
  'e5db81481c26754ee165bc0dbb32397258ebf4c7',
]);
if (process.env.SOCC_BRIDGE_CLEAN_ENV !== '1') {
  throw Error('Use bridge/start-connected.sh to isolate environment');
}
const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
// SOCC changes in this monorepo do not change the AIIT contract.
const atReviewedAiitTree = (commit) => spawnSync('git', [
  'diff', '--quiet', commit, head, '--', '.', ':(top,exclude)socc',
], { cwd: aiitRoot }).status === 0;
if (!reviewed.has(head) && !Array.from(reviewed).some(atReviewedAiitTree)) {
  throw Error(`AIIT commit ${head} is not in the reviewed list (bridge/run.mjs). Verify compatibility, then add it. See docs/AIIT-CONNECTION.md.`);
}
if (execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8' }).trim()) {
  throw Error('AIIT tracked files have local changes; use a clean separate checkout at the reviewed baseline.');
}

const soccPort = Number(process.env.SOCC_PORT || 7070);
if (!Number.isInteger(soccPort) || soccPort < 1024 || soccPort > 65535) {
  throw Error('Invalid SOCC_PORT');
}
const aiitPort = Number(process.env.AIIT_PORT || 3120);
if (!Number.isInteger(aiitPort) || aiitPort < 1024 || aiitPort > 65535 || aiitPort === soccPort) {
  throw Error('Invalid AIIT_PORT');
}
const connectTimeoutMs = Math.min(Math.max(Number(process.env.SOCC_CONNECT_TIMEOUT_MS ?? 15000) || 15000, 0), 60000);
const soccBase = 'http://127.0.0.1:' + soccPort;
const data = process.env.SOCC_DATA_DIR ? resolve(process.env.SOCC_DATA_DIR) : resolve(root, 'data');
mkdirSync(data, { recursive: true, mode: 0o700 });

function formatErr(e) {
  if (!e) return 'Unknown error';
  const cause = e.cause;
  if (cause && typeof cause === 'object') {
    const code = cause.code ? ` (${cause.code}${cause.errno !== undefined ? `, errno: ${cause.errno}` : ''})` : '';
    if (cause.message && !String(e.message).includes(cause.message)) {
      return `${e.message}: ${cause.message}${code}`;
    }
    return `${e.message}${code}`;
  }
  return e.message || String(e);
}

function isTransientConnectError(e) {
  if (!e || typeof e !== 'object') return false;
  if (typeof e.status === 'number') return false; // HTTP 4xx/5xx (e.g. 401 Invalid integration token) are permanent errors
  if (e.code === 'ENOENT') return true; // integration-token still being created during SOCC initial boot
  const causeCode = e.cause?.code || e.code;
  if (['ECONNREFUSED', 'ECONNRESET', 'EPIPE', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET'].includes(causeCode)) {
    return true;
  }
  return e.name === 'TimeoutError' || e.name === 'AbortError' || (e.name === 'TypeError' && /fetch failed/i.test(e.message || ''));
}

async function assertPortAvailable(port) {
  await new Promise((resolvePort, rejectPort) => {
    const probe = net.createServer();
    probe.once('error', err => {
      rejectPort(Object.assign(Error(`AIIT port 127.0.0.1:${port} is already in use (${err.code || err.message})`), { code: err.code }));
    });
    probe.listen(port, '127.0.0.1', () => {
      probe.close(err => (err ? rejectPort(err) : resolvePort()));
    });
  });
}

// Fail fast before modifying aiit-bridge-report.json if AIIT port is already bound
await assertPortAvailable(aiitPort);

const enableAutonomousRepair = process.env.SOCC_AUTONOMOUS_REPAIR === '1';
const cleanManualMode = process.env.SOCC_CLEAN_MANUAL_MODE === '1';
const startupMode = cleanManualMode ? 'clean-manual' : 'seeded';

const runId = randomUUID();
const reportPath = resolve(data, 'aiit-bridge-report.json');
const writeReport = o => {
  const payload = {
    pid: process.pid,
    soccPort,
    aiitPort,
    startupMode,
    autonomousRepair: enableAutonomousRepair,
    ...o,
  };
  const tmp = reportPath + '.tmp';
  writeFileSync(tmp, JSON.stringify(payload, null, 2), { mode: 0o600 });
  renameSync(tmp, reportPath);
};

let stop = false;
const stopController = new AbortController();
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, () => {
    stop = true;
    stopController.abort();
  });
}

async function connectSoccWithBackoff() {
  const deadline = Date.now() + connectTimeoutMs;
  let attempt = 0;
  let waitMs = 250;
  while (true) {
    attempt += 1;
    try {
      const token = readFileSync(resolve(data, 'integration-token'), 'utf8').trim();
      const client = createSoccClient({ base: soccBase, token });
      const healthRes = await fetch(new URL('/health', soccBase), {
        redirect: 'error',
        signal: AbortSignal.timeout(3000),
      });
      if (!healthRes.ok) {
        throw Object.assign(Error(`SOCC health check returned HTTP ${healthRes.status}`), { status: healthRes.status });
      }
      const healthJson = await healthRes.json();
      if (!healthJson?.ok || healthJson.simulationOnly !== true) {
        throw Object.assign(Error('SOCC health payload invalid'), { status: 503 });
      }
      await client.observations();
      return client;
    } catch (e) {
      const remaining = deadline - Date.now();
      if (stop || !isTransientConnectError(e) || remaining <= 0) {
        throw e;
      }
      const sleepMs = Math.min(waitMs, remaining);
      console.error(`[bridge] Waiting for SOCC at ${soccBase} (attempt ${attempt}: ${formatErr(e)}); retrying in ${sleepMs}ms...`);
      await delay(sleepMs, undefined, { signal: stopController.signal }).catch(() => {});
      if (stop) throw Error('Interrupted while waiting for SOCC readiness');
      waitMs = Math.min(waitMs * 2, 2000);
    }
  }
}

writeReport({ runId, state: 'starting', detail: 'Connecting to SOCC integration API', updatedAt: new Date().toISOString(), records: [] });

let office;
let bridge;

try {
  const socc = await connectSoccWithBackoff();
  writeReport({
    runId,
    state: 'starting',
    detail: cleanManualMode
      ? 'Starting connected AIIT synthetic office (clean manual-testing mode, 0 seeded tickets)'
      : 'Starting connected AIIT synthetic office (seeded mode)',
    updatedAt: new Date().toISOString(),
    records: [],
  });

  const { officeLogin } = await import(pathToFileURL(resolve(aiitRoot, 'scripts/synthetic/scenarios.ts')).href);

  const recoveryToken = enableAutonomousRepair ? readFileSync(resolve(data, 'integration-token'), 'utf8').trim() : undefined;
  if (recoveryToken) {
    process.env.AIIT_SOCC_RECOVERY_PORT = String(soccPort);
    process.env.AIIT_SOCC_RECOVERY_TOKEN = recoveryToken;
  }

  if (cleanManualMode) {
    office = await startCleanManualOffice({ aiitRoot, aiitPort });
  } else {
    const { startOffice } = await import(pathToFileURL(resolve(aiitRoot, 'scripts/synthetic/office.ts')).href);
    office = await startOffice(aiitPort, true, false, undefined, true, true, undefined, true);
  }

  // Confirm AIIT live & database readiness before establishing OIDC session
  const liveRes = await fetch(new URL('/api/live', office.publicUrl), { redirect: 'error', signal: AbortSignal.timeout(5000) });
  const liveBody = await liveRes.json().catch(() => ({}));
  if (!liveRes.ok || liveBody.status !== 'ALIVE') {
    throw Error(`AIIT liveness check failed (HTTP ${liveRes.status})`);
  }
  const apiHealthRes = await fetch(new URL('/api/health', office.publicUrl), { redirect: 'error', signal: AbortSignal.timeout(5000) });
  const apiHealthBody = await apiHealthRes.json().catch(() => ({}));
  if (!apiHealthRes.ok || apiHealthBody?.components?.database?.status !== 'CONNECTED') {
    throw Error(`AIIT database readiness check failed (HTTP ${apiHealthRes.status})`);
  }

  const aiit = await createAiitSession(office, officeLogin, recoveryToken);
  bridge = createBridge({ socc, aiit, report: writeReport, runId, enableAutonomousRepair });

  // Perform initial authenticated sync before declaring readiness
  await bridge.tick();
  console.log(
    'SOCC: ' + soccBase +
    '\nAIIT isolated portal: ' + office.publicUrl + '/app' +
    '\nBridge: connected (runId=' + runId + ', pid=' + process.pid + ')' +
    '\nCreate problems in SOCC. Press Ctrl+C to stop.'
  );

  while (!stop) {
    if (bridge.stopped) break;
    await delay(3000, undefined, { signal: stopController.signal }).catch(() => {});
    if (stop || bridge.stopped) break;
    await bridge.tick();
  }
  if (!bridge.stopped) bridge.stop();
} catch (e) {
  const detail = formatErr(e);
  if (!bridge?.stopped) {
    writeReport({
      runId,
      state: 'halted',
      detail: 'Bridge startup or runtime failed: ' + detail.slice(0, 240),
      updatedAt: new Date().toISOString(),
      records: [],
    });
  }
  console.error(detail);
  process.exitCode = 1;
} finally {
  if (office) {
    await office.close();
  }
}
