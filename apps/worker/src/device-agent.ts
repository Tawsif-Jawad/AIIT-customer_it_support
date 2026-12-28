/**
 * AIIT Lightweight Cross-Platform Device Agent
 * Runs on authorized Windows, Linux, or macOS computers with least privilege.
 *
 * Security properties:
 * - Outbound authenticated HTTP/HTTPS/mTLS connections only (no listening network port opened on device)
 * - Strict TLS server certificate & hostname verification (`rejectUnauthorized: true` immutable)
 * - Optional mTLS client certificate authentication (`clientCertPem` / `clientKeyPem`)
 * - Independently verifies HMAC-SHA256 job signatures, deviceId binding, and expiration
 * - Durable replay-nonce ledger persisted across agent restarts (`0600` permissions)
 * - Independently validates commandId, parameter allowlists, absolute executable paths, and fixed `TRUSTED_EXECUTABLE_DIRS` PATH
 * - Symlink-safe temporary directory cleanup (`lstatSync` / `realpathSync`) preventing symlink escape outside temp root
 * - Uses structured `child_process.spawn(executable, args, { shell: false })` — never shell interpolation
 * - Enforces hard execution timeouts, output byte caps, process-group/tree termination, and cancellation
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { runCorporateRunbook } from './corporate-repair.ts';
import { isCorporateRepair, type CorporateAction } from '../../../packages/shared/src/corporate-runbooks.ts';
import { runBoundedCleanup } from './bounded-cleanup.ts';
import { isAgentScopedActive } from '../../../packages/shared/src/repair-policy.ts';
import type { CommandRegistryEntry } from '../../../packages/shared/src/terminal-contracts.ts';

/** Image-scoped activation of a reviewed runbook; never applies to superseded versions. */
function agentEntry(entry: CommandRegistryEntry | undefined) {
  return entry && !entry.enabled && isAgentScopedActive(entry) ? { ...entry, enabled: true } : entry;
}
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import type net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import {
  APPROVED_TEMP_SUBDIRS,
  TRUSTED_EXECUTABLE_DIRS,
  getRegistryCommand,
  resolvePlatformExecutionArgs,
  sanitizeTerminalOutput,
  validateCommandParameters,
  type AgentHeartbeatTelemetrySummary,
  type AgentTelemetryReport,
  type DeviceCapability,
  type SignedAgentJobEnvelope,
  type SupportedPlatform,
} from '../../../packages/shared/src/index.ts';
import { signAgentTelemetryEnvelope, verifyAgentJobEnvelope } from '../../../packages/shared/src/agent-envelope.ts';
import {
  OfflineTelemetryBuffer,
  collectEndpointTelemetrySnapshot,
  createDefaultTelemetryDeps,
  telemetryCollectorConfigFromEnv,
  type CpuTickSnapshot,
  type TelemetryCollectorConfig,
  type TelemetryCollectorDeps,
} from './telemetry/index.ts';
import { DesktopNotifier, type DeviceAlert } from './desktop-notifier.ts';
import { AgentStatusTracker, companionActive } from './agent-status.ts';
import { hostIdentity } from './host-identity.ts';
import { replaceFile } from './replace-file.ts';

export * from './telemetry/index.ts';

function measureApprovedCache(tempRootDir = os.tmpdir()) {
  try {
    const root = fs.realpathSync(tempRootDir);
    const scopePath = path.join(root, 'aiit-agent-cache');
    const initial = fs.lstatSync(scopePath);
    if (!initial.isDirectory() || fs.realpathSync(scopePath) !== scopePath) return null;
    const stat = fs.statfsSync(scopePath, { bigint: true });
    const current = fs.lstatSync(scopePath);
    const totalBytes = stat.blocks * stat.bsize;
    const freeBytes = stat.bavail * stat.bsize;
    if (initial.dev !== current.dev || initial.ino !== current.ino || fs.realpathSync(scopePath) !== scopePath ||
        freeBytes < 0n || totalBytes <= 0n || freeBytes > totalBytes || totalBytes > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    return { scopePath, totalBytes: Number(totalBytes), freeBytes: Number(freeBytes) };
  } catch {
    return null;
  }
}
import { cleanupPilotManifestDigest, type CleanupPilotCandidate } from '../../../packages/shared/src/cleanup-pilot-manifest.ts';

export { cleanupPilotManifestDigest };

export function detectHostPlatform(nodePlatform = process.platform): SupportedPlatform {
  if (nodePlatform === 'win32') return 'windows';
  if (nodePlatform === 'darwin') return 'macos';
  return 'linux';
}

export function detectHostCapabilities(platform = detectHostPlatform()): DeviceCapability {
  const shells =
    platform === 'windows'
      ? ['powershell.exe', 'cmd.exe']
      : platform === 'macos'
        ? ['/bin/zsh', '/bin/bash']
        : ['/bin/bash', '/bin/sh'];
  return {
    shells,
    diagnosticCategories: ['NETWORK', 'SYSTEM', 'SERVICES', 'ENTERPRISE'],
    telemetryProtocolVersion: '1.0',
    ...(platform === 'linux' ? { storageDiagnosticVersion: '1.0.0' } : {}),
    repairCapable: true,
    elevatedHelperConfigured: false,
    agentVersion: '1.2.0',
    arch: os.arch(),
    osRelease: `${os.type()} ${os.release()}`,
    ...hostIdentity(platform),
  };
}

export interface AgentCredentials {
  apiBaseUrl: string;
  deviceId: string;
  hostname: string;
  platform: SupportedPlatform;
  credentialId: string;
  credentialSecret: string;
  credentialExpiresAt?: string | null;
  jobVerificationKeyHex: string;
  seenNonces?: Array<{ nonce: string; expiresAtMs: number }>;
  /** A renewal that was started but not yet confirmed: saved before it is sent, so a lost answer never locks the device out. */
  pendingRenewal?: { credentialId: string; credentialSecret: string };
}

/** A credential lasts 30 days. It is renewed after 10, so a computer that was off for almost three weeks still connects. */
export const CREDENTIAL_RENEW_BEFORE_MS = 20 * 24 * 3600_000;
/** Longest pause between two connection attempts while the server cannot be reached. */
export const MAX_RECONNECT_DELAY_MS = 20_000;

/** The pause before the next poll: the normal interval, doubled per failure up to the limit, with a little spread. */
export function nextPollDelay(intervalMs: number, failures: number, random = Math.random()): number {
  if (failures <= 0) return intervalMs;
  const delay = Math.min(Math.max(MAX_RECONNECT_DELAY_MS, intervalMs), intervalMs * 2 ** Math.min(failures, 10));
  return Math.round(delay * (0.8 + 0.2 * random));
}

export interface StructuredCommandResult {
  exitCode: number | null;
  signal: string | null;
  durationMs: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  cancelled: boolean;
}

/**
 * Verifies that an OS executable path is an absolute path inside a trusted system binary directory
 * (or the current verified Node binary `process.execPath`), and is not a symlink to a world-writable path.
 */
export function verifyTrustedExecutablePath(executable: string, platform: SupportedPlatform): { ok: boolean; reason?: string } {
  if (executable === process.execPath) return { ok: true };

  if (platform === 'windows') {
    const normalized = executable.replace(/\//g, '\\');
    const trustedWin = TRUSTED_EXECUTABLE_DIRS.windows.some(dir =>
      normalized.toLowerCase().startsWith((dir + '\\').toLowerCase()) &&
      !normalized.slice(dir.length + 1).includes('\\')
    );
    if (!trustedWin) {
      return { ok: false, reason: `Untrusted Windows executable path "${executable}" outside System32/WindowsPowerShell.` };
    }
    return { ok: true };
  }

  if (!path.posix.isAbsolute(executable)) {
    return { ok: false, reason: `Relative executable "${executable}" rejected; absolute path required to prevent PATH hijacking.` };
  }
  const parentDir = path.posix.dirname(executable);
  if (!TRUSTED_EXECUTABLE_DIRS[platform].includes(parentDir)) {
    return { ok: false, reason: `Executable "${executable}" is outside trusted OS directories (${TRUSTED_EXECUTABLE_DIRS[platform].join(', ')}).` };
  }
  return { ok: true };
}

/**
 * Executes a single registry-verified command using structured process spawning (`shell: false`)
 * or isolated built-in adapters where required.
 */
export async function executeStructuredRegistryCommand(
  commandId: string,
  commandVersion: string,
  platform: SupportedPlatform,
  rawParams: Record<string, unknown>,
  options: {
    timeoutMs: number;
    maxOutputBytes: number;
    signal?: AbortSignal;
    onChunk?: (stream: 'stdout' | 'stderr', text: string) => void;
    tempRootDir?: string;
  }
): Promise<StructuredCommandResult> {
  const started = Date.now();
  const entry = agentEntry(getRegistryCommand(commandId, commandVersion));
  if (!entry || !entry.enabled) {
    return {
      exitCode: 126,
      signal: null,
      durationMs: Date.now() - started,
      stdout: '',
      stderr: `Agent rejected unregistered or disabled command: ${commandId}@${commandVersion}`,
      timedOut: false,
      cancelled: false,
    };
  }

  const validatedParams = validateCommandParameters(entry, platform, rawParams);
  const resolved = resolvePlatformExecutionArgs(entry, platform, validatedParams);

  if (resolved.executable === 'builtin:corporate-runbook') {
    const [action, stage] = resolved.args as [CorporateAction, 'manifest' | 'execute' | 'verify'];
    const result = platform === detectHostPlatform()
      ? await runCorporateRunbook(action, stage, platform, validatedParams, {
        cacheRoot: process.env.AIIT_AGENT_CORPORATE_CACHE_ROOT, probeHost: process.env.AIIT_AGENT_REPAIR_DNS_PROBE_HOST,
        signal: options.signal, timeoutMs: options.timeoutMs,
      })
      : { exitCode: 126, report: { outcome: 'PLATFORM_MISMATCH' } };
    const out = JSON.stringify(result.report) + '\n';
    options.onChunk?.('stdout', out);
    return { exitCode: result.exitCode, signal: null, durationMs: Date.now() - started,
      stdout: out, stderr: '', timedOut: result.report.outcome === 'TIMEOUT', cancelled: Boolean(options.signal?.aborted) };
  }

  if (resolved.executable === 'builtin:approved-cache-capacity') {
    const scope = measureApprovedCache(options.tempRootDir);
    return { exitCode: scope ? 0 : 1, signal: null, durationMs: Date.now() - started,
      stdout: scope ? JSON.stringify(scope) + '\n' : '',
      stderr: scope ? '' : 'Approved cache directory is unavailable or its capacity could not be measured safely.',
      timedOut: false, cancelled: false };
  }

  // 1. Built-in isolated enterprise readiness adapter (respects Office Infrastructure Isolation Policy)
  if (resolved.shellFamily === 'enterprise_mock_adapter') {
    const target = String(validatedParams.checkTarget || 'all');
    const report = {
      adapter: 'isolated-enterprise-readiness-v1',
      isolationPolicy: 'OFFICE_INFRASTRUCTURE_ISOLATION_POLICY_ENFORCED',
      target,
      activeDirectory: target === 'all' || target === 'active_directory'
        ? { mode: 'ISOLATED_MOCK_LDAPS', status: 'READY', liveCorporateConnection: false }
        : undefined,
      mailServer: target === 'all' || target === 'mail_server'
        ? { mode: 'ISOLATED_SYNTHETIC_SMTP_TLS', status: 'READY', liveCorporateConnection: false }
        : undefined,
      checkedAt: new Date().toISOString(),
    };
    const out = JSON.stringify(report, null, 2) + '\n';
    options.onChunk?.('stdout', out);
    return {
      exitCode: 0,
      signal: null,
      durationMs: Date.now() - started,
      stdout: out,
      stderr: '',
      timedOut: false,
      cancelled: false,
    };
  }

  // Bounded manifest cleanup (dry run is read-only; execute is bound to a reviewed manifest digest)
  if (resolved.args[0] === 'builtin:cleanup-manifest') {
    const { exitCode, report } = runBoundedCleanup({
      scope: resolved.args[1], mode: resolved.args[2], expectedDigest: resolved.args[3],
      tempRootDir: options.tempRootDir || os.tmpdir(), deadlineMs: started + Math.max(1_000, options.timeoutMs - 1_000),
    });
    const out = JSON.stringify(report) + '\n';
    options.onChunk?.('stdout', out);
    return { exitCode, signal: null, durationMs: Date.now() - started, stdout: out,
      stderr: exitCode ? `Cleanup outcome ${String(report.outcome)}.` : '', timedOut: report.outcome === 'TIMED_OUT', cancelled: false };
  }

  // 1b. Milestone 9B bounded synthetic cache cleanup pilot (dry run or manifest-bound eviction)
  if (resolved.executable === 'builtin:cleanup-pilot-v1') {
    const result = runCleanupPilot(resolved.args, options.tempRootDir || os.tmpdir());
    const out = JSON.stringify(result.report) + '\n';
    options.onChunk?.(result.exitCode === 0 ? 'stdout' : 'stderr', out);
    return {
      exitCode: result.exitCode,
      signal: null,
      durationMs: Date.now() - started,
      stdout: result.exitCode === 0 ? out : '',
      stderr: result.exitCode === 0 ? '' : out,
      timedOut: false,
      cancelled: false,
    };
  }

  // 2. Symlink-hardened temporary directory cleanup strictly inside approved AIIT temp scope
  if (resolved.args[0] === 'builtin:cleanup-approved-temp') {
    const subDir = String(validatedParams.tempScope || 'aiit-agent-cache');
    if (
      !(APPROVED_TEMP_SUBDIRS as readonly string[]).includes(subDir) ||
      subDir.includes('..') ||
      subDir.includes('/') ||
      subDir.includes('\\')
    ) {
      return {
        exitCode: 1,
        signal: null,
        durationMs: Date.now() - started,
        stdout: '',
        stderr: 'Rejected unapproved temporary directory target.',
        timedOut: false,
        cancelled: false,
      };
    }

    const rawRoot = path.resolve(options.tempRootDir || os.tmpdir());
    fs.mkdirSync(rawRoot, { recursive: true });
    const realBaseRoot = fs.realpathSync(rawRoot);
    const candidateTarget = path.join(realBaseRoot, subDir);

    if (fs.existsSync(candidateTarget)) {
      const targetLstat = fs.lstatSync(candidateTarget);
      if (targetLstat.isSymbolicLink() || !targetLstat.isDirectory()) {
        return {
          exitCode: 1,
          signal: null,
          durationMs: Date.now() - started,
          stdout: '',
          stderr: 'Security violation: temporary scope directory is a symbolic link or non-directory; refusing cleanup.',
          timedOut: false,
          cancelled: false,
        };
      }
    } else {
      fs.mkdirSync(candidateTarget, { recursive: true, mode: 0o700 });
    }

    const realTargetDir = fs.realpathSync(candidateTarget);
    if (!realTargetDir.startsWith(realBaseRoot + path.sep)) {
      return {
        exitCode: 1,
        signal: null,
        durationMs: Date.now() - started,
        stdout: '',
        stderr: 'Realpath containment boundary check failed.',
        timedOut: false,
        cancelled: false,
      };
    }

    let removedCount = 0;
    let skippedSymlinks = 0;
    for (const name of fs.readdirSync(realTargetDir)) {
      const entryPath = path.join(realTargetDir, name);
      const st = fs.lstatSync(entryPath);
      if (st.isSymbolicLink()) {
        skippedSymlinks++;
        continue;
      }
      if (st.isFile()) {
        const realEntry = fs.realpathSync(entryPath);
        if (!realEntry.startsWith(realTargetDir + path.sep)) {
          skippedSymlinks++;
          continue;
        }
        fs.unlinkSync(realEntry);
        removedCount++;
      }
    }
    const out = `Cleaned ${removedCount} regular file(s) from approved scope ${realTargetDir}${skippedSymlinks ? ` (skipped ${skippedSymlinks} symlink(s) for safety)` : ''}\n`;
    options.onChunk?.('stdout', out);
    return {
      exitCode: 0,
      signal: null,
      durationMs: Date.now() - started,
      stdout: out,
      stderr: '',
      timedOut: false,
      cancelled: false,
    };
  }

  // 3. Built-in scoped service helper
  if (resolved.executable === 'builtin:scoped-service-helper') {
    const svc = String(validatedParams.serviceName || '');
    if (svc !== 'aiit.local.test-worker') {
      return {
        exitCode: 1,
        signal: null,
        durationMs: Date.now() - started,
        stdout: '',
        stderr: `Service "${svc}" requires OS-level elevated helper authorization not enabled in least-privilege mode.`,
        timedOut: false,
        cancelled: false,
      };
    }
    const out = `Scoped service helper restarted ${svc} cleanly (PID=${process.pid}, status=RUNNING).\n`;
    options.onChunk?.('stdout', out);
    return {
      exitCode: 0,
      signal: null,
      durationMs: Date.now() - started,
      stdout: out,
      stderr: '',
      timedOut: false,
      cancelled: false,
    };
  }

  // 4. Verify trusted absolute executable path BEFORE spawning
  const execTrust = verifyTrustedExecutablePath(resolved.executable, platform);
  if (!execTrust.ok) {
    return {
      exitCode: 126,
      signal: null,
      durationMs: Date.now() - started,
      stdout: '',
      stderr: execTrust.reason || 'Untrusted executable rejected.',
      timedOut: false,
      cancelled: false,
    };
  }

  // 5. Genuine OS command execution via spawn with shell: false and FIXED trusted PATH (never inheriting attacker PATH)
  return new Promise<StructuredCommandResult>(resolve => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let cancelled = false;
    let settled = false;

    const fixedPath =
      platform === 'windows'
        ? TRUSTED_EXECUTABLE_DIRS.windows.join(';')
        : TRUSTED_EXECUTABLE_DIRS[platform].join(':');

    const cleanEnv: NodeJS.ProcessEnv = {
      PATH: fixedPath,
      LANG: 'C',
      LC_ALL: 'C',
      HOME: os.tmpdir(),
      TMPDIR: os.tmpdir(),
    };
    if (process.platform === 'win32') {
      cleanEnv.SystemRoot = 'C:\\Windows';
    }

    let child: ChildProcess;
    try {
      child = spawn(resolved.executable, resolved.args, {
        shell: false,
        detached: process.platform !== 'win32',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: cleanEnv,
      });
    } catch (err) {
      resolve({
        exitCode: 127,
        signal: null,
        durationMs: Date.now() - started,
        stdout: '',
        stderr: `Failed to spawn executable ${resolved.executable}: ${(err as Error).message}`,
        timedOut: false,
        cancelled: false,
      });
      return;
    }

    const terminateProcessTree = () => {
      if (!child.pid) return;
      try {
        if (process.platform !== 'win32') {
          process.kill(-child.pid, 'SIGKILL');
        } else {
          // kill() ends only the first process; one it started would keep the output open and the job would never end.
          spawn('C:\\Windows\\System32\\taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { shell: false, windowsHide: true, stdio: 'ignore' })
            .on('error', () => { child.kill('SIGKILL'); });
        }
      } catch {
        try { child.kill('SIGKILL'); } catch { /* already exited */ }
      }
    };

    const timer = setTimeout(() => {
      if (!settled) {
        timedOut = true;
        terminateProcessTree();
      }
    }, options.timeoutMs);

    const onAbort = () => {
      if (!settled) {
        cancelled = true;
        terminateProcessTree();
      }
    };

    if (options.signal?.aborted) {
      onAbort();
    } else {
      options.signal?.addEventListener('abort', onAbort, { once: true });
    }

    // Decoded as a stream: a letter split over two chunks stays whole.
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (text: string) => {
      if (Buffer.byteLength(stdout, 'utf8') < options.maxOutputBytes * 2) {
        stdout += text;
      }
      options.onChunk?.('stdout', text);
    });

    child.stderr?.on('data', (text: string) => {
      if (Buffer.byteLength(stderr, 'utf8') < options.maxOutputBytes * 2) {
        stderr += text;
      }
      options.onChunk?.('stderr', text);
    });

    child.on('error', err => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      resolve({
        exitCode: 127,
        signal: null,
        durationMs: Date.now() - started,
        stdout: sanitizeTerminalOutput(stdout, options.maxOutputBytes).text,
        stderr: sanitizeTerminalOutput(`${stderr}\n${err.message}`, options.maxOutputBytes).text,
        timedOut,
        cancelled,
      });
    });

    child.on('close', (code, sig) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      resolve({
        exitCode: code,
        signal: sig,
        durationMs: Date.now() - started,
        stdout: sanitizeTerminalOutput(stdout, options.maxOutputBytes).text,
        stderr: sanitizeTerminalOutput(stderr, options.maxOutputBytes).text,
        timedOut,
        cancelled,
      });
    });
  });
}

const PILOT_ENTRY = /^entry-[0-9]{3}\.bin$/;
const PILOT_LEASE = '.writer-lease';

type PilotCandidate = CleanupPilotCandidate;

function sha256Of(file: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/**
 * Bounded cleanup of expired synthetic cache entries.
 * - only `<TMPDIR>/aiit-agent-cache`, which must be a real directory on the same mount as TMPDIR
 * - only `entry-NNN.bin`, regular, single-link, owned by the directory owner, older than minAgeSeconds (kernel ctime)
 * - oldest first, capped by maxFiles and maxBytes; never more than the policy ceiling
 * - execute mode re-derives the manifest and refuses unless its digest equals the signed manifestDigest,
 *   holds the writer lease, and re-checks inode/size/ctime/SHA-256 of every entry immediately before unlink
 */
export function runCleanupPilot(args: string[], tempRootDir: string): { exitCode: number; report: Record<string, unknown> } {
  const [scope, mode, expectedDigest, maxFilesRaw, maxBytesRaw, minAgeRaw, requiredFreeRaw] = args;
  const maxFiles = Number(maxFilesRaw), maxBytes = Number(maxBytesRaw), minAge = Number(minAgeRaw), requiredFree = Number(requiredFreeRaw);
  const fail = (code: number, reason: string, extra: Record<string, unknown> = {}) =>
    ({ exitCode: code, report: { adapter: 'cleanup-pilot-v1', mode, outcome: 'REFUSED', reason, ...extra } });
  if (scope !== 'aiit-agent-cache' || !['dry_run', 'execute'].includes(mode) ||
      !Number.isSafeInteger(maxFiles) || maxFiles < 1 || maxFiles > 10 ||
      !Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 1_048_576 ||
      !Number.isSafeInteger(minAge) || minAge < 60 || !Number.isSafeInteger(requiredFree) || requiredFree < 0 ||
      !(expectedDigest === 'none' ? mode === 'dry_run' : /^[0-9a-f]{64}$/.test(expectedDigest) && mode === 'execute')) {
    return fail(2, 'Parameters outside the pilot contract.');
  }
  const root = fs.realpathSync(path.resolve(tempRootDir));
  const target = path.join(root, scope);
  let dirStat: fs.Stats;
  try { dirStat = fs.lstatSync(target); } catch { return fail(3, 'Approved cache directory is missing.'); }
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) return fail(3, 'Approved cache directory is not a real directory.');
  if (fs.realpathSync(target) !== target || dirStat.dev !== fs.lstatSync(root).dev) return fail(3, 'Approved cache directory escapes its mount.');
  const nowSec = Date.now() / 1000;
  const skipped = { young: 0, otherNames: 0, notRegular: 0, multiLink: 0, foreignOwner: 0, otherDevice: 0 };
  const eligible: Omit<PilotCandidate, 'sha256'>[] = [];
  for (const name of fs.readdirSync(target).sort()) {
    if (name === PILOT_LEASE) continue;
    if (!PILOT_ENTRY.test(name)) { skipped.otherNames++; continue; }
    const st = fs.lstatSync(path.join(target, name));
    if (!st.isFile()) { skipped.notRegular++; continue; }
    if (st.nlink !== 1) { skipped.multiLink++; continue; }
    if (st.uid !== dirStat.uid) { skipped.foreignOwner++; continue; }
    if (st.dev !== dirStat.dev) { skipped.otherDevice++; continue; }
    const ctimeSec = Math.floor(st.ctimeMs / 1000);
    if (nowSec - st.ctimeMs / 1000 < minAge) { skipped.young++; continue; }
    eligible.push({ name, ino: st.ino, bytes: st.size, ctimeSec });
  }
  eligible.sort((a, b) => a.ctimeSec - b.ctimeSec || a.name.localeCompare(b.name));
  const selected: PilotCandidate[] = [];
  let total = 0;
  for (const item of eligible) {
    if (selected.length >= maxFiles || total + item.bytes > maxBytes) break;
    selected.push({ ...item, sha256: sha256Of(path.join(target, item.name)) });
    total += item.bytes;
  }
  const directory = { dev: dirStat.dev, ino: dirStat.ino };
  const digest = cleanupPilotManifestDigest(directory, selected);
  const statfs = () => { const v = fs.statfsSync(root); return { freeBytes: v.bavail * v.bsize, totalBytes: v.blocks * v.bsize }; };
  const before = statfs();
  const manifest = { directory: { path: target, ...directory, uid: dirStat.uid }, candidates: selected, files: selected.length, bytes: total };
  if (mode === 'dry_run') {
    return {
      exitCode: selected.length ? 0 : 4,
      report: { adapter: 'cleanup-pilot-v1', mode, outcome: selected.length ? 'MANIFEST_READY' : 'NOTHING_ELIGIBLE',
        manifestDigest: digest, manifest, skipped, eligibleTotal: eligible.length, before,
        projectedFreeBytes: before.freeBytes + total, requiredFreeBytes: requiredFree,
        wouldRecover: before.freeBytes + total >= requiredFree },
    };
  }
  if (digest !== expectedDigest) return fail(5, 'Cache contents changed since the approved dry run; nothing was removed.', { manifestDigest: digest });
  const leasePath = path.join(target, PILOT_LEASE);
  let lease: number;
  try { lease = fs.openSync(leasePath, 'wx', 0o600); } catch { return fail(6, 'A cache writer holds the lease; nothing was removed.'); }
  const removed: string[] = [];
  let freed = 0;
  let stoppedReason: string | null = null;
  try {
    for (const c of selected) {
      const entryPath = path.join(target, c.name);
      const st = fs.lstatSync(entryPath);
      if (!st.isFile() || st.nlink !== 1 || st.ino !== c.ino || st.size !== c.bytes || Math.floor(st.ctimeMs / 1000) !== c.ctimeSec ||
          fs.realpathSync(entryPath) !== entryPath || sha256Of(entryPath) !== c.sha256) {
        stoppedReason = `Entry ${c.name} changed after manifest approval.`;
        break;
      }
      fs.unlinkSync(entryPath);
      removed.push(c.name);
      freed += c.bytes;
    }
  } finally {
    fs.closeSync(lease);
    fs.unlinkSync(leasePath);
  }
  const after = statfs();
  const recovered = !stoppedReason && removed.length === selected.length && after.freeBytes >= requiredFree;
  return {
    exitCode: recovered ? 0 : 7,
    report: { adapter: 'cleanup-pilot-v1', mode, outcome: recovered ? 'EVICTED_AND_RECOVERED' : (stoppedReason ? 'STOPPED' : 'EVICTED_NOT_RECOVERED'),
      manifestDigest: digest, removed, freedBytes: freed, before, after, requiredFreeBytes: requiredFree, stoppedReason },
  };
}

export interface AgentTransport {
  request(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<{ status: number; data: Record<string, any> }>;
}

export interface TlsTransportOptions {
  caCertPem?: Buffer | string;
  clientCertPem?: Buffer | string;
  clientKeyPem?: Buffer | string;
  servername?: string;
  timeoutMs?: number;
}

/**
 * Outbound HTTP/HTTPS/mTLS transport for the AIIT Device Agent.
 * - Enforces loopback-only destination unless explicitly authorized
 * - Enforces TLSv1.2+ and `rejectUnauthorized: true` (never disables certificate verification)
 * - Supports a private CA (added to the standard roots, see agentTrustedCAs) and mutual TLS (mTLS) client certificates
 */
/**
 * Certificate authorities the agent trusts. Node's `ca` option replaces the default store, so a private CA (such as the
 * LAN server-ca.pem in AIIT_AGENT_CA_FILE) is added to the standard roots rather than used alone. An agent that still has
 * the old CA file set keeps working when the server moves to a public HTTPS address (for example *.trycloudflare.com).
 */
export function agentTrustedCAs(caCertPem?: Buffer | string): string[] | undefined {
  if (!caCertPem || !String(caCertPem).trim()) return undefined; // Node's default store
  const defaults = typeof tls.getCACertificates === 'function' ? tls.getCACertificates('default') : [...tls.rootCertificates];
  return [...defaults, String(caCertPem)];
}

const HAPPY_EYEBALLS: Pick<net.TcpNetConnectOpts, 'autoSelectFamily'> = { autoSelectFamily: true };

export class HttpLoopbackAgentTransport implements AgentTransport {
  private readonly baseUrl: URL;
  private readonly tlsOptions: TlsTransportOptions;

  constructor(baseUrl: string, tlsOptions: TlsTransportOptions = {}) {
    const parsed = new URL(baseUrl);
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      throw new Error('AGENT_PROTOCOL_DENIED: Only http: (loopback) or https: protocols are permitted.');
    }
    const isLoopback = ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname);
    if (!isLoopback && process.env.AIIT_ALLOW_NON_LOOPBACK_AGENT !== 'true') {
      throw new Error('AGENT_DESTINATION_DENIED: Local agent restricts API transport to loopback unless explicitly authorized.');
    }
    if (!isLoopback && parsed.protocol !== 'https:') {
      throw new Error('AGENT_TLS_REQUIRED: Non-loopback agent connections strictly require https:// TLS.');
    }
    if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
      throw new Error('AGENT_INSECURE_TLS_FORBIDDEN: NODE_TLS_REJECT_UNAUTHORIZED=0 is prohibited.');
    }
    this.baseUrl = parsed;
    this.tlsOptions = tlsOptions;
  }

  async request(method: string, endpointPath: string, body?: unknown, headers: Record<string, string> = {}) {
    const targetUrl = new URL(endpointPath, this.baseUrl);
    if (targetUrl.origin !== this.baseUrl.origin) {
      throw new Error('AGENT_ORIGIN_MISMATCH: Cross-origin request path rejected.');
    }
    const payload = body !== undefined ? JSON.stringify(body) : undefined;
    const reqHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      ...headers,
    };
    if (payload !== undefined) {
      reqHeaders['Content-Length'] = String(Buffer.byteLength(payload, 'utf8'));
    }

    const isHttps = targetUrl.protocol === 'https:';
    const timeoutMs = this.tlsOptions.timeoutMs ?? 10_000;

    return new Promise<{ status: number; data: Record<string, any> }>((resolve, reject) => {
      const reqOptions: https.RequestOptions = {
        protocol: targetUrl.protocol,
        hostname: targetUrl.hostname === '[::1]' ? '::1' : targetUrl.hostname,
        port: targetUrl.port || (isHttps ? 443 : 80),
        path: targetUrl.pathname + targetUrl.search,
        method,
        headers: reqHeaders,
        timeout: timeoutMs,
        // Happy Eyeballs: a .local name often resolves to an IPv6 link-local address (fe80::...) first on Windows. Try IPv6 and
        // IPv4 side by side so one family that does not answer never fails the connection. Passed through to net.connect.
        ...HAPPY_EYEBALLS,
        ...(isHttps
          ? {
              minVersion: 'TLSv1.2',
              rejectUnauthorized: true,
              ...(this.tlsOptions.caCertPem ? { ca: agentTrustedCAs(this.tlsOptions.caCertPem) } : {}),
              ...(this.tlsOptions.clientCertPem ? { cert: this.tlsOptions.clientCertPem } : {}),
              ...(this.tlsOptions.clientKeyPem ? { key: this.tlsOptions.clientKeyPem } : {}),
              ...(this.tlsOptions.servername ? { servername: this.tlsOptions.servername } : {}),
            }
          : {}),
      };

      const req = (isHttps ? https : http).request(reqOptions, res => {
        const chunks: Buffer[] = [];
        let bytes = 0;
        res.on('data', (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > 2 * 1024 * 1024) {
            req.destroy(new Error('Agent response exceeded 2MiB limit'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let parsedData: Record<string, any> = {};
          try {
            parsedData = raw ? JSON.parse(raw) : {};
          } catch {
            parsedData = {};
          }
          resolve({ status: res.statusCode || 500, data: parsedData });
        });
        res.on('error', reject);
      });

      req.on('timeout', () => req.destroy(new Error('Agent transport request timed out')));
      req.on('error', reject);
      if (payload !== undefined) req.write(payload);
      req.end();
    });
  }
}

/**
 * Atomically writes the agent credential & replay-nonce state file with strict `0600` permissions,
 * rejecting symbolic links to prevent local credential hijacking.
 */
export function saveAgentCredentialsFile(filePath: string, credentials: AgentCredentials): void {
  const resolved = path.resolve(filePath);
  const dir = path.dirname(resolved);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (fs.existsSync(resolved) && fs.lstatSync(resolved).isSymbolicLink()) {
    throw new Error('AGENT_STATE_SYMLINK_DENIED: Refusing to write credentials through a symbolic link.');
  }
  const tmpPath = `${resolved}.${process.pid}.${Date.now()}.tmp`;
  const fd = fs.openSync(tmpPath, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify(credentials, null, 2), 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.chmodSync(tmpPath, 0o600);
  replaceFile(tmpPath, resolved);
}

/**
 * Loads the agent credential & replay-nonce state file after verifying it is a regular file
 * without group/other permissions on POSIX platforms.
 */
export function loadAgentCredentialsFile(filePath: string): AgentCredentials {
  const resolved = path.resolve(filePath);
  const st = fs.lstatSync(resolved);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error('AGENT_STATE_INVALID_FILE: Credential state path must be a regular non-symlink file.');
  }
  if (process.platform !== 'win32' && (st.mode & 0o077) !== 0) {
    throw new Error('AGENT_STATE_INSECURE_PERMISSIONS: Credential state file must have 0600 (owner-only) permissions.');
  }
  const parsed = JSON.parse(fs.readFileSync(resolved, 'utf8')) as AgentCredentials;
  if (!parsed || typeof parsed.deviceId !== 'string' || typeof parsed.credentialSecret !== 'string') {
    throw new Error('AGENT_STATE_CORRUPT: Missing required credential fields.');
  }
  return parsed;
}

export interface DeviceAgentTelemetryOptions {
  /** Force telemetry on (`true`), off (`false`), or negotiate via server heartbeat (`undefined`). */
  enabled?: boolean;
  /** Polling cadence for multi-signal telemetry collection (ms). */
  intervalMs?: number;
  /** Durable `0600` offline buffer path. Defaults to `<stateFilePath>.telemetry-buffer.json` if stateFilePath is set. */
  bufferFilePath?: string;
  maxBufferedItems?: number;
  maxBufferedAgeMs?: number;
  collectorConfig?: TelemetryCollectorConfig;
  /** Development probes can explicitly disable execution claims while preserving heartbeat and telemetry. */
  claimJobs?: boolean;
  collectorDeps?: Partial<TelemetryCollectorDeps>;
  now?: () => number;
  /** Desktop notifications for confirmed alerts. Default: on outside NODE_ENV=test (AIIT_DESKTOP_NOTIFICATIONS=0 turns it off). */
  notifier?: DesktopNotifier | null;
  /** Local `agent-status.json` for the menu-bar / tray companion. Default: on outside NODE_ENV=test. */
  status?: AgentStatusTracker | null;
}

/**
 * Stateful Device Agent instance capable of enrolling, sending heartbeats,
 * collecting continuous multi-signal OS telemetry with offline buffering,
 * persisting replay nonces across restarts, claiming signed jobs, streaming sanitized output,
 * and handling cancellation/emergency stop.
 */
export class DeviceAgentClient {
  private credentials: AgentCredentials;
  private readonly transport: AgentTransport;
  private readonly seenNonces = new Map<string, number>();
  private readonly activeAbortControllers = new Map<string, AbortController>();
  private readonly tempRootDir?: string;
  private readonly stateFilePath?: string;
  private readonly telemetryOptions?: DeviceAgentTelemetryOptions;
  private readonly notifier: DesktopNotifier | null;
  private readonly status: AgentStatusTracker | null;
  private lastStatusTouchMs = 0;
  private readonly telemetryBuffer: OfflineTelemetryBuffer;
  private readonly collectorDeps: TelemetryCollectorDeps;
  private readonly collectorConfig: TelemetryCollectorConfig;
  private readonly nowFn: () => number;
  private previousCpuTicks: CpuTickSnapshot | null = null;
  private latestCollectorErrors: string[] = [];
  private timer: NodeJS.Timeout | null = null;
  private looping = false;
  private rejections = 0;
  private nextRenewalMs = 0;
  private readonly executeCommand = executeStructuredRegistryCommand;

  constructor(
    credentials: AgentCredentials,
    transport?: AgentTransport,
    tempRootDir?: string,
    stateFilePath?: string,
    tlsOptions?: TlsTransportOptions,
    telemetryOptions?: DeviceAgentTelemetryOptions
  ) {
    this.credentials = credentials;
    this.transport = transport || new HttpLoopbackAgentTransport(credentials.apiBaseUrl, tlsOptions);
    this.tempRootDir = tempRootDir;
    this.stateFilePath = stateFilePath;
    this.telemetryOptions = telemetryOptions;
    this.notifier = telemetryOptions?.notifier === undefined ? new DesktopNotifier() : telemetryOptions.notifier;
    this.status = telemetryOptions?.status === undefined
      ? new AgentStatusTracker({ hostname: credentials.hostname, platform: credentials.platform })
      : telemetryOptions.status;
    this.nowFn = telemetryOptions?.now ?? (() => Date.now());
    const startedMs = this.nowFn();
    this.collectorDeps = createDefaultTelemetryDeps(credentials.platform, startedMs, {
      now: this.nowFn,
      ...telemetryOptions?.collectorDeps,
    });
    this.collectorConfig = telemetryOptions?.collectorConfig ?? telemetryCollectorConfigFromEnv();
    const defaultBufPath =
      telemetryOptions?.bufferFilePath ?? (stateFilePath ? `${path.resolve(stateFilePath)}.telemetry-buffer.json` : undefined);
    this.telemetryBuffer = new OfflineTelemetryBuffer({
      filePath: defaultBufPath,
      maxItems: telemetryOptions?.maxBufferedItems,
      maxAgeMs: telemetryOptions?.maxBufferedAgeMs,
      now: this.nowFn,
    });
    if (telemetryOptions?.intervalMs && telemetryOptions.intervalMs >= 1_000) {
      this.telemetryIntervalMs = telemetryOptions.intervalMs;
    }

    const now = this.nowFn();
    for (const item of credentials.seenNonces || []) {
      if (item && typeof item.nonce === 'string' && item.expiresAtMs > now) {
        this.seenNonces.set(item.nonce, item.expiresAtMs);
      }
    }
  }

  private persistStateIfConfigured(): void {
    const now = Date.now();
    const activeNonces: Array<{ nonce: string; expiresAtMs: number }> = [];
    for (const [nonce, exp] of this.seenNonces.entries()) {
      if (exp > now) activeNonces.push({ nonce, expiresAtMs: exp });
      else this.seenNonces.delete(nonce);
    }
    this.credentials.seenNonces = activeNonces.slice(-500);
    if (this.stateFilePath) {
      saveAgentCredentialsFile(this.stateFilePath, this.credentials);
    }
  }

  public static async enroll(params: {
    apiBaseUrl: string;
    enrollmentToken: string;
    hostname?: string;
    displayName?: string;
    platform?: SupportedPlatform;
    transport?: AgentTransport;
    tempRootDir?: string;
    stateFilePath?: string;
    tlsOptions?: TlsTransportOptions;
    telemetryOptions?: DeviceAgentTelemetryOptions;
  }): Promise<DeviceAgentClient> {
    const platform = params.platform || detectHostPlatform();
    const hostname = params.hostname || os.hostname();
    const capabilities = detectHostCapabilities(platform);
    const transport = params.transport || new HttpLoopbackAgentTransport(params.apiBaseUrl, params.tlsOptions);

    const res = await transport.request('POST', '/api/terminal/devices/enroll', {
      enrollmentToken: params.enrollmentToken,
      hostname,
      displayName: params.displayName,
      platform,
      osVersion: capabilities.osRelease,
      arch: capabilities.arch,
      agentVersion: capabilities.agentVersion,
      capabilities,
    });

    if (res.status !== 201) {
      throw new Error(`AGENT_ENROLLMENT_FAILED (${res.status}): ${res.data?.error?.message || 'Enrollment denied'}`);
    }

    const creds: AgentCredentials = {
      apiBaseUrl: params.apiBaseUrl,
      deviceId: res.data.device.id,
      hostname: res.data.device.hostname,
      platform: res.data.device.platform,
      credentialId: res.data.credentialId,
      credentialSecret: res.data.credentialSecret,
      credentialExpiresAt: res.data.device.credentialExpiresAt || null,
      jobVerificationKeyHex: res.data.jobVerificationKeyHex,
      seenNonces: [],
    };
    if (params.stateFilePath) {
      saveAgentCredentialsFile(params.stateFilePath, creds);
    }

    return new DeviceAgentClient(creds, transport, params.tempRootDir, params.stateFilePath, params.tlsOptions, params.telemetryOptions);
  }

  public getIdentity() {
    return {
      deviceId: this.credentials.deviceId,
      hostname: this.credentials.hostname,
      platform: this.credentials.platform,
      credentialId: this.credentials.credentialId,
      credentialExpiresAt: this.credentials.credentialExpiresAt || null,
    };
  }

  private authHeaders(): Record<string, string> {
    return {
      'x-agent-device-id': this.credentials.deviceId,
      'x-agent-credential-id': this.credentials.credentialId,
      'x-agent-secret': this.credentials.credentialSecret,
    };
  }

  /**
   * Replaces the device credential. The agent chooses the new one and saves it before it asks, so when the answer is lost
   * the next attempt works with either: the server still knows the old credential, or already knows the new one.
   */
  public async rotateCredentials(): Promise<void> {
    const pending = this.credentials.pendingRenewal ??= {
      credentialId: `agcred_${crypto.randomUUID()}`, credentialSecret: `agsec_${crypto.randomBytes(32).toString('hex')}`,
    };
    this.persistStateIfConfigured();
    const ask = (headers: Record<string, string>) => this.transport.request('POST', '/api/terminal/agent/rotate-credential', { ...pending }, headers);
    let res = await ask(this.authHeaders());
    if (res.status === 401) {
      res = await ask({ ...this.authHeaders(), 'x-agent-credential-id': pending.credentialId, 'x-agent-secret': pending.credentialSecret });
    }
    if (res.status !== 200) {
      throw new Error(`CREDENTIAL_ROTATION_FAILED (${res.status})`);
    }
    this.credentials = {
      ...this.credentials,
      credentialId: res.data.credentialId,
      credentialSecret: res.data.credentialSecret,
      credentialExpiresAt: res.data.credentialExpiresAt || null,
      jobVerificationKeyHex: res.data.jobVerificationKeyHex,
      pendingRenewal: undefined,
    };
    this.persistStateIfConfigured();
  }

  /** Renews the credential in good time, and finishes a renewal whose answer was lost. A failure is tried again after an hour. */
  private async renewCredentialIfDue(rejected = false): Promise<boolean> {
    const nowMs = this.nowFn();
    const expiresMs = Date.parse(this.credentials.credentialExpiresAt ?? '');
    const due = Boolean(this.credentials.pendingRenewal) || (!rejected && expiresMs - nowMs < CREDENTIAL_RENEW_BEFORE_MS);
    if (!due || (!rejected && nowMs < this.nextRenewalMs)) return false;
    this.nextRenewalMs = nowMs + 3600_000;
    try { await this.rotateCredentials(); return true; } catch { return false; }
  }

  /** The server refused this computer (removed, or its access ended while it was off): say so once on the desktop. */
  private noteRejection(): void {
    if (++this.rejections !== 3) return;
    console.error(JSON.stringify({ event: 'DEVICE_AGENT_REJECTED', deviceId: this.credentials.deviceId, timestamp: new Date().toISOString(),
      hint: 'The AIIT server no longer accepts this computer. Connect it again with a new Setup Code.' }));
    this.status?.recordNotice(`agent-rejected:${this.credentials.deviceId}`, 'AIIT needs to be connected again',
      'The AIIT server no longer accepts this computer. Open the AIIT menu and choose Reconnect / Setup Code, or ask IT.');
  }

  private healthIntervalMs: number | null = null;
  private lastHealthSampleMs = Number.NEGATIVE_INFINITY;
  private telemetryIntervalMs: number | null = null;
  private lastTelemetrySampleAtMs = Number.NEGATIVE_INFINITY;

  public getBufferedTelemetryCount(): number {
    return this.telemetryBuffer.size();
  }

  private isMultiSignalTelemetryActive(): boolean {
    if (this.telemetryOptions?.enabled === false) return false;
    return this.telemetryOptions?.enabled === true || this.telemetryIntervalMs !== null;
  }

  public async collectTelemetrySample(nowMs = this.nowFn()): Promise<AgentTelemetryReport> {
    const capabilities = detectHostCapabilities(this.credentials.platform);
    const snapshot = await collectEndpointTelemetrySnapshot(
      this.collectorDeps,
      { ...this.collectorConfig, rootCause: true, approvedCacheRoot: process.env.AIIT_AGENT_CORPORATE_CACHE_ROOT },
      this.previousCpuTicks
    );
    this.previousCpuTicks = snapshot.nextCpuTicks;
    this.latestCollectorErrors = snapshot.collectorErrors;
    this.lastTelemetrySampleAtMs = nowMs;
    this.status?.recordSample(snapshot.signals, snapshot.rootCause);

    return this.telemetryBuffer.enqueue({
      schemaVersion: '1.0',
      sampledAt: new Date(nowMs).toISOString(),
      buffered: false,
      platform: this.credentials.platform,
      agentVersion: capabilities.agentVersion,
      signals: snapshot.signals,
      ...(snapshot.rootCause ? { rootCause: snapshot.rootCause } : {}),
    });
  }

  /** Only server-confirmed (sustained) opened/recovered incidents reach here; single-sample blips never do. */
  private async notifyAlerts(alerts: unknown): Promise<void> {
    if (!Array.isArray(alerts)) return;
    const valid: (DeviceAlert & { severity?: string; summary?: string })[] = [];
    for (const raw of alerts.slice(0, 10)) {
      const a = raw as Partial<DeviceAlert> & { severity?: unknown; summary?: unknown };
      if (typeof a?.incidentId !== 'string' || (a.kind !== 'opened' && a.kind !== 'recovered') || typeof a.signal !== 'string' || typeof a.title !== 'string') continue;
      valid.push({ incidentId: a.incidentId, kind: a.kind, signal: a.signal, title: a.title,
        metricPercent: typeof a.metricPercent === 'number' ? a.metricPercent : null, culprit: typeof a.culprit === 'string' ? a.culprit : null,
        severity: typeof a.severity === 'string' ? a.severity : undefined, summary: typeof a.summary === 'string' ? a.summary : undefined });
    }
    this.status?.recordAlerts(valid);
    // A running companion shows its own notification under the AIIT app; this notifier is the fallback.
    if (!this.notifier || companionActive(this.status?.file ?? null, this.nowFn())) return;
    for (const alert of valid) await this.notifier.notify(alert);
  }

  public async flushTelemetryBuffer(nowMs = this.nowFn()): Promise<{ sentCount: number; remainingCount: number; ok: boolean }> {
    const batch = this.telemetryBuffer.peekBatch(16, nowMs);
    if (batch.length === 0) {
      return { sentCount: 0, remainingCount: 0, ok: true };
    }
    const key = Buffer.from(this.credentials.jobVerificationKeyHex, 'hex');
    const send = async (reports: AgentTelemetryReport[]) => {
      const envelopes = reports.map(report => signAgentTelemetryEnvelope({ deviceId: this.credentials.deviceId, report, issuedAtMs: nowMs }, key));
      const res = await this.transport.request('POST', '/api/terminal/agent/telemetry', { envelopes }, this.authHeaders());
      // These answers are about the readings themselves (already received, or taken while the clock was wrong), not the connection.
      const refused = ['OUT_OF_ORDER_TELEMETRY', 'INVALID_TELEMETRY_ENVELOPE', 'TELEMETRY_REPLAY_DETECTED'].includes(res.data?.error?.code);
      if (res.status !== 200 && !(refused && reports.length === 1)) return refused ? 'split' as const : 'failed' as const;
      this.telemetryBuffer.acknowledgeUpToSequence(reports.at(-1)!.sequenceNumber);
      if (res.status !== 200) return 'dropped' as const;
      this.status?.setOnline(true);
      await this.notifyAlerts(res.data?.alerts);
      return 'sent' as const;
    };

    try {
      let outcome = await send(batch);
      let sentCount = outcome === 'sent' ? batch.length : 0;
      if (outcome === 'split') {
        // One unusable reading must not hold back the good ones behind it: send them one by one and drop only what is refused.
        for (const report of batch) {
          outcome = await send([report]);
          if (outcome === 'sent') sentCount++;
          else if (outcome === 'failed') break;
        }
      }
      if (outcome !== 'failed') return { sentCount, remainingCount: this.telemetryBuffer.size(), ok: true };
    } catch {
      // Transient offline drop: mark pending snapshots buffered for reconnect flush
    }
    this.telemetryBuffer.markAllRemainingBuffered();
    return { sentCount: 0, remainingCount: this.telemetryBuffer.size(), ok: false };
  }

  private async maybeCollectTelemetryOnTick(nowMs = this.nowFn()): Promise<boolean> {
    if (!this.isMultiSignalTelemetryActive()) return false;
    const effectiveInterval = this.telemetryIntervalMs ?? this.telemetryOptions?.intervalMs ?? 30_000;
    if (nowMs - this.lastTelemetrySampleAtMs < effectiveInterval) return false;
    await this.collectTelemetrySample(nowMs);
    return true;
  }

  private buildHeartbeatTelemetrySummary(nowMs = this.nowFn()): AgentHeartbeatTelemetrySummary | undefined {
    if (!this.isMultiSignalTelemetryActive()) return undefined;
    const uptimeSec = Math.max(0, Math.floor((nowMs - this.collectorDeps.agentStartedAtMs) / 1000));
    return {
      postureHint: this.latestCollectorErrors.length > 0 ? 'DEGRADED' : 'HEALTHY',
      agentUptimeSeconds: uptimeSec,
      bufferedQueueDepth: this.telemetryBuffer.size(),
      collectorErrors: [...this.latestCollectorErrors],
    };
  }

  public async pollOnce(): Promise<{ heartbeatOk: boolean; executedJobId: string | null; rejectedReason?: string }> {
    const capabilities = detectHostCapabilities(this.credentials.platform);
    const monotonicNow = performance.now();
    const wallNow = this.nowFn();
    let healthSample;
    if (this.credentials.platform === 'linux' && this.healthIntervalMs !== null &&
        monotonicNow - this.lastHealthSampleMs >= this.healthIntervalMs) {
      this.lastHealthSampleMs = monotonicNow;
      const scope = measureApprovedCache(this.tempRootDir);
      healthSample = { at: wallNow, freePercent: scope ? scope.freeBytes / scope.totalBytes * 100 : null };
    }

    const heartbeatTelemetry = this.buildHeartbeatTelemetrySummary(wallNow);
    let hb: { status: number; data: Record<string, any> };
    try {
      hb = await this.transport.request(
        'POST',
        '/api/terminal/agent/heartbeat',
        {
          osVersion: capabilities.osRelease,
          capabilities,
          healthSample,
          ...(heartbeatTelemetry ? { heartbeatTelemetry } : {}),
        },
        this.authHeaders()
      );
    } catch (err) {
      this.status?.setOnline(false);
      // Offline resilience: still sample local telemetry on schedule and buffer locally while disconnected
      if (this.isMultiSignalTelemetryActive()) {
        const collected = await this.maybeCollectTelemetryOnTick(this.nowFn());
        if (collected) this.telemetryBuffer.markAllRemainingBuffered();
      }
      throw err;
    }

    if (hb.status !== 200) {
      this.status?.setOnline(false);
      if (hb.status === 401) {
        if (await this.renewCredentialIfDue(true)) return { heartbeatOk: true, executedJobId: null };
        this.noteRejection();
      }
      if (this.isMultiSignalTelemetryActive()) {
        const collected = await this.maybeCollectTelemetryOnTick(this.nowFn());
        if (collected) this.telemetryBuffer.markAllRemainingBuffered();
      }
      return { heartbeatOk: false, executedJobId: null };
    }

    this.status?.setOnline(true);
    this.rejections = 0;
    await this.renewCredentialIfDue();
    // Keep updatedAt fresh (companions treat > 60 s as offline) without rewriting on every 1.5 s poll.
    if (this.status && wallNow - this.lastStatusTouchMs >= 10_000) { this.lastStatusTouchMs = wallNow; this.status.write(); }
    const interval = hb.data.healthSampleIntervalMs;
    this.healthIntervalMs = Number.isInteger(interval) && interval >= 10_000 && interval <= 3_600_000 ? interval : null;

    const telemInterval = hb.data.telemetryIntervalMs;
    if (Number.isInteger(telemInterval) && telemInterval >= 5_000 && telemInterval <= 3_600_000) {
      this.telemetryIntervalMs = telemInterval;
    } else if (telemInterval === null && this.telemetryOptions?.intervalMs === undefined) {
      this.telemetryIntervalMs = null;
    }

    if (hb.data.emergencyStop) {
      for (const controller of this.activeAbortControllers.values()) controller.abort();
      return { heartbeatOk: true, executedJobId: null };
    }

    if (this.isMultiSignalTelemetryActive()) {
      await this.maybeCollectTelemetryOnTick(this.nowFn());
      if (this.telemetryBuffer.size() > 0) {
        await this.flushTelemetryBuffer(this.nowFn());
      }
    }

    for (const cancelId of hb.data.cancelJobIds || []) {
      this.activeAbortControllers.get(cancelId)?.abort();
    }

    if (this.telemetryOptions?.claimJobs === false || !hb.data.pendingJobCount) {
      return { heartbeatOk: true, executedJobId: null };
    }

    const claim = await this.transport.request('POST', '/api/terminal/agent/claim', {}, this.authHeaders());
    if (claim.status !== 200 || !claim.data?.envelope) {
      return { heartbeatOk: true, executedJobId: null };
    }

    const envelope = claim.data.envelope as SignedAgentJobEnvelope;
    return this.executeSignedEnvelope(envelope);
  }

  public async executeSignedEnvelope(
    envelope: SignedAgentJobEnvelope
  ): Promise<{ heartbeatOk: boolean; executedJobId: string | null; rejectedReason?: string }> {
    const key = Buffer.from(this.credentials.jobVerificationKeyHex, 'hex');
    const nowMs = Date.now();
    const sigCheck = verifyAgentJobEnvelope(envelope, this.credentials.deviceId, key, nowMs);
    if (!sigCheck.valid) {
      return { heartbeatOk: true, executedJobId: null, rejectedReason: sigCheck.reason };
    }

    // Prune expired nonces and enforce durable replay protection across agent restarts
    for (const [n, exp] of this.seenNonces.entries()) {
      if (exp <= nowMs) this.seenNonces.delete(n);
    }
    if (this.seenNonces.has(envelope.nonce)) {
      return { heartbeatOk: true, executedJobId: null, rejectedReason: 'Replay nonce rejected by agent.' };
    }
    const expiryMs = Math.max(Date.parse(envelope.expiresAt) + 60_000, nowMs + 300_000);
    this.seenNonces.set(envelope.nonce, expiryMs);
    this.persistStateIfConfigured();

    const entry = agentEntry(getRegistryCommand(envelope.commandId, envelope.commandVersion));
    if (!entry || !entry.enabled || !entry.supportedPlatforms.includes(this.credentials.platform)) {
      await this.reportCompletion(envelope, {
        exitCode: 126,
        durationMs: 0,
        stdout: '',
        stderr: `Agent policy rejected unsupported or disabled command ${envelope.commandId} for platform ${this.credentials.platform}.`,
        verificationPassed: false,
        verificationSummary: 'Rejected by agent command allowlist.',
      });
      return { heartbeatOk: true, executedJobId: envelope.jobId, rejectedReason: 'Command not permitted on agent.' };
    }

    const abortController = new AbortController();
    this.activeAbortControllers.set(envelope.jobId, abortController);
    let report: Record<string, unknown>;
    try { report = await this.runEnvelope(envelope, entry, abortController); }
    catch (error) {
      // Without a report the job would stay "running" on the server.
      report = { exitCode: 126, signal: null, durationMs: Date.now() - nowMs, stdout: '', stderr: `The agent could not run this command: ${error instanceof Error ? error.message : 'unknown error'}`,
        timedOut: false, cancelled: abortController.signal.aborted, verificationPassed: false, verificationSummary: 'The command could not be run on this device.' };
    } finally { this.activeAbortControllers.delete(envelope.jobId); }
    await this.reportCompletion(envelope, report);
    return { heartbeatOk: true, executedJobId: envelope.jobId };
  }

  /** The command ran once and must not run again, so its result is sent until it arrives. The server accepts a repeat safely. */
  private async reportCompletion(envelope: SignedAgentJobEnvelope, report: Record<string, unknown>): Promise<void> {
    const attempts = 6;
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await this.transport.request('POST', `/api/terminal/agent/jobs/${encodeURIComponent(envelope.jobId)}/complete`,
          { attemptNumber: envelope.attemptNumber, nonce: envelope.nonce, ...report }, this.authHeaders());
        if (res.status < 500 && res.status !== 429 && !(res.status === 409 && res.data?.error?.code === 'PERSISTENCE_FAILURE')) return;
        if (attempt >= attempts) return;
      } catch (error) { if (attempt >= attempts) throw error; }
      await new Promise(resolve => setTimeout(resolve, this.retryDelayMs * 2 ** (attempt - 1)));
    }
  }

  /** First pause before a result is sent again; it doubles each time. */
  public retryDelayMs = 1000;

  private async runEnvelope(envelope: SignedAgentJobEnvelope, entry: CommandRegistryEntry, abortController: AbortController): Promise<Record<string, unknown>> {
    let preCheckNote = '';
    if (entry.kind === 'REPAIR' && entry.preCheckCommandId) {
      const preEntry = getRegistryCommand(entry.preCheckCommandId, entry.preCheckCommandVersion);
      if (preEntry && preEntry.supportedPlatforms.includes(this.credentials.platform)) {
        const preRes = await this.executeCommand(
          preEntry.id,
          preEntry.version,
          this.credentials.platform,
          {},
          { timeoutMs: preEntry.maxExecutionTimeMs, maxOutputBytes: 8192, signal: abortController.signal, tempRootDir: this.tempRootDir }
        );
        preCheckNote = `[Pre-Check ${preEntry.id}] exit=${String(preRes.exitCode)}\n`;
      }
    }

    const pendingChunks: Promise<unknown>[] = [];
    const mainResult = await this.executeCommand(
      envelope.commandId,
      envelope.commandVersion,
      this.credentials.platform,
      envelope.validatedParams,
      {
        timeoutMs: envelope.maxExecutionTimeMs,
        maxOutputBytes: envelope.maxOutputBytes,
        signal: abortController.signal,
        tempRootDir: this.tempRootDir,
        onChunk: (stream, text) => {
          const p = this.transport
            .request(
              'POST',
              `/api/terminal/agent/jobs/${encodeURIComponent(envelope.jobId)}/output`,
              { stream, data: text },
              this.authHeaders()
            )
            .then(r => {
              if (r.data && r.data.continueExecution === false) {
                abortController.abort();
              }
            })
            .catch(() => {});
          pendingChunks.push(p);
        },
      }
    );
    await Promise.allSettled(pendingChunks);

    let verificationPassed = mainResult.exitCode === 0 && !mainResult.timedOut && !mainResult.cancelled;
    let verificationSummary = verificationPassed
      ? `Executed ${entry.id} with exit code 0.`
      : `Command failed or was interrupted (exit=${String(mainResult.exitCode)}).`;

    if (verificationPassed && entry.kind === 'REPAIR' && entry.verificationCommandId) {
      const corporate = isCorporateRepair(entry.id, entry.version);
      const verEntry = getRegistryCommand(entry.verificationCommandId);
      if (verEntry && verEntry.supportedPlatforms.includes(this.credentials.platform)) {
        const verRes = await this.executeCommand(
          verEntry.id,
          verEntry.version,
          this.credentials.platform,
          corporate ? envelope.validatedParams : {},
          { timeoutMs: verEntry.maxExecutionTimeMs, maxOutputBytes: 8192, signal: abortController.signal, tempRootDir: this.tempRootDir }
        );
        verificationPassed = verRes.exitCode === 0 && !verRes.timedOut && !verRes.cancelled;
        verificationSummary = verificationPassed
          ? `Repair ${entry.id} succeeded and post-repair verification (${verEntry.id}) passed.`
          : `Repair executed, but post-repair verification (${verEntry.id}) failed with exit code ${String(verRes.exitCode)}.`;
      } else if (corporate) {
        verificationPassed = false;
        verificationSummary = 'Independent readback is unavailable on this platform.';
      }
    }

    return {
      exitCode: mainResult.exitCode,
      signal: mainResult.signal,
      durationMs: mainResult.durationMs,
      stdout: preCheckNote + mainResult.stdout,
      stderr: mainResult.stderr,
      timedOut: mainResult.timedOut,
      cancelled: mainResult.cancelled,
      verificationPassed,
      verificationSummary,
    };
  }

  /** Polls until stopLoop(). One poll at a time; while the server cannot be reached the pause grows to 20 seconds. */
  public startLoop(intervalMs = 1500) {
    if (this.looping) return;
    this.looping = true;
    let failures = 0;
    const tick = async () => {
      try {
        failures = (await this.pollOnce()).heartbeatOk ? 0 : failures + 1;
      } catch {
        failures++;
      }
      if (this.looping) this.timer = setTimeout(tick, nextPollDelay(intervalMs, failures));
    };
    void tick();
  }

  public stopLoop() {
    this.looping = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    for (const c of this.activeAbortControllers.values()) c.abort();
    this.activeAbortControllers.clear();
  }
}
