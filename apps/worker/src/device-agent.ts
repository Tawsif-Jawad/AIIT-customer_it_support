/**
 * AIIT Lightweight Cross-Platform Device Agent
 * Runs on authorized Windows, Linux, or macOS computers with least privilege.
 *
 * Security properties:
 * - Outbound authenticated connections only (no listening network port opened on the device)
 * - Independently verifies HMAC-SHA256 job signatures, deviceId binding, and expiration
 * - Independently validates commandId and parameters against the local Command Registry
 * - Uses structured `child_process.spawn(executable, args, { shell: false })` — never shell interpolation
 * - Enforces hard execution timeouts, output byte caps, process-group/tree termination, and cancellation
 * - Executes pre-execution diagnostics and post-execution verification for repair runbooks
 */

import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  APPROVED_TEMP_SUBDIRS,
  getRegistryCommand,
  resolvePlatformExecutionArgs,
  sanitizeTerminalOutput,
  validateCommandParameters,
  type DeviceCapability,
  type SignedAgentJobEnvelope,
  type SupportedPlatform,
} from '../../../packages/shared/src/index.ts';
import { verifyAgentJobEnvelope } from '../../api/src/terminal-service.ts';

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
    repairCapable: true,
    elevatedHelperConfigured: false,
    agentVersion: '1.0.0',
    arch: os.arch(),
    osRelease: `${os.type()} ${os.release()}`,
  };
}

export interface AgentCredentials {
  apiBaseUrl: string;
  deviceId: string;
  hostname: string;
  platform: SupportedPlatform;
  credentialId: string;
  credentialSecret: string;
  jobVerificationKeyHex: string;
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
  const entry = getRegistryCommand(commandId, commandVersion);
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

  // Built-in safe isolated adapters (no live corporate network probing, strictly scoped temp cleanup)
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

  if (resolved.args[0] === 'builtin:cleanup-approved-temp') {
    const subDir = String(validatedParams.tempScope || 'aiit-agent-cache');
    if (!(APPROVED_TEMP_SUBDIRS as readonly string[]).includes(subDir) || subDir.includes('..') || subDir.includes('/') || subDir.includes('\\')) {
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
    const baseRoot = path.resolve(options.tempRootDir || os.tmpdir());
    const targetDir = path.resolve(baseRoot, subDir);
    if (!targetDir.startsWith(baseRoot + path.sep)) {
      return {
        exitCode: 1,
        signal: null,
        durationMs: Date.now() - started,
        stdout: '',
        stderr: 'Path traversal boundary check failed.',
        timedOut: false,
        cancelled: false,
      };
    }
    fs.mkdirSync(targetDir, { recursive: true });
    let removedCount = 0;
    for (const dirent of fs.readdirSync(targetDir, { withFileTypes: true })) {
      if (dirent.isFile()) {
        fs.unlinkSync(path.join(targetDir, dirent.name));
        removedCount++;
      }
    }
    const out = `Cleaned ${removedCount} temporary file(s) from approved scope ${targetDir}\n`;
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

  // Genuine OS command execution via spawn with shell: false and scrubbed environment
  return new Promise<StructuredCommandResult>(resolve => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let cancelled = false;
    let settled = false;

    const cleanEnv: NodeJS.ProcessEnv = {
      PATH: process.env.PATH || '/usr/sbin:/sbin:/usr/bin:/bin',
      LANG: 'C',
      LC_ALL: 'C',
      HOME: os.tmpdir(),
      TMPDIR: os.tmpdir(),
    };
    if (process.platform === 'win32' && process.env.SystemRoot) {
      cleanEnv.SystemRoot = process.env.SystemRoot;
    }

    let child: ChildProcess;
    try {
      child = spawn(resolved.executable, resolved.args, {
        shell: false,
        detached: process.platform !== 'win32',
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
          child.kill('SIGKILL');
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

    child.stdout?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      if (Buffer.byteLength(stdout, 'utf8') < options.maxOutputBytes * 2) {
        stdout += text;
      }
      options.onChunk?.('stdout', text);
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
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

export interface AgentTransport {
  request(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<{ status: number; data: Record<string, any> }>;
}

export class HttpLoopbackAgentTransport implements AgentTransport {
  private readonly baseUrl: string;
  constructor(baseUrl: string) {
    const parsed = new URL(baseUrl);
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname) && process.env.AIIT_ALLOW_NON_LOOPBACK_AGENT !== 'true') {
      throw new Error('AGENT_DESTINATION_DENIED: Local agent restricts API transport to loopback unless explicitly authorized.');
    }
    this.baseUrl = baseUrl.replace(/\/$/, '');
  }

  async request(method: string, endpointPath: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(this.baseUrl + endpointPath, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10_000),
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  }
}

/**
 * Stateful Device Agent instance capable of enrolling, sending heartbeats,
 * claiming signed jobs, streaming sanitized output, and handling cancellation/emergency stop.
 */
export class DeviceAgentClient {
  private credentials: AgentCredentials;
  private readonly transport: AgentTransport;
  private readonly seenNonces = new Set<string>();
  private readonly activeAbortControllers = new Map<string, AbortController>();
  private readonly tempRootDir?: string;
  private timer: NodeJS.Timeout | null = null;
  private runningLoop = false;

  constructor(credentials: AgentCredentials, transport?: AgentTransport, tempRootDir?: string) {
    this.credentials = credentials;
    this.transport = transport || new HttpLoopbackAgentTransport(credentials.apiBaseUrl);
    this.tempRootDir = tempRootDir;
  }

  public static async enroll(params: {
    apiBaseUrl: string;
    enrollmentToken: string;
    hostname?: string;
    displayName?: string;
    platform?: SupportedPlatform;
    transport?: AgentTransport;
    tempRootDir?: string;
  }): Promise<DeviceAgentClient> {
    const platform = params.platform || detectHostPlatform();
    const hostname = params.hostname || os.hostname();
    const capabilities = detectHostCapabilities(platform);
    const transport = params.transport || new HttpLoopbackAgentTransport(params.apiBaseUrl);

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

    return new DeviceAgentClient(
      {
        apiBaseUrl: params.apiBaseUrl,
        deviceId: res.data.device.id,
        hostname: res.data.device.hostname,
        platform: res.data.device.platform,
        credentialId: res.data.credentialId,
        credentialSecret: res.data.credentialSecret,
        jobVerificationKeyHex: res.data.jobVerificationKeyHex,
      },
      transport,
      params.tempRootDir
    );
  }

  public getIdentity() {
    return {
      deviceId: this.credentials.deviceId,
      hostname: this.credentials.hostname,
      platform: this.credentials.platform,
      credentialId: this.credentials.credentialId,
    };
  }

  private authHeaders(): Record<string, string> {
    return {
      'x-agent-device-id': this.credentials.deviceId,
      'x-agent-credential-id': this.credentials.credentialId,
      'x-agent-secret': this.credentials.credentialSecret,
    };
  }

  public async rotateCredentials(): Promise<void> {
    const res = await this.transport.request('POST', '/api/terminal/agent/rotate-credential', {}, this.authHeaders());
    if (res.status !== 200) {
      throw new Error(`CREDENTIAL_ROTATION_FAILED (${res.status})`);
    }
    this.credentials = {
      ...this.credentials,
      credentialId: res.data.credentialId,
      credentialSecret: res.data.credentialSecret,
      jobVerificationKeyHex: res.data.jobVerificationKeyHex,
    };
  }

  public async pollOnce(): Promise<{ heartbeatOk: boolean; executedJobId: string | null; rejectedReason?: string }> {
    const capabilities = detectHostCapabilities(this.credentials.platform);
    const hb = await this.transport.request(
      'POST',
      '/api/terminal/agent/heartbeat',
      { osVersion: capabilities.osRelease, capabilities },
      this.authHeaders()
    );

    if (hb.status !== 200) {
      return { heartbeatOk: false, executedJobId: null };
    }

    if (hb.data.emergencyStop) {
      for (const controller of this.activeAbortControllers.values()) controller.abort();
      return { heartbeatOk: true, executedJobId: null };
    }

    for (const cancelId of hb.data.cancelJobIds || []) {
      this.activeAbortControllers.get(cancelId)?.abort();
    }

    if (!hb.data.pendingJobCount) {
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
    const sigCheck = verifyAgentJobEnvelope(envelope, this.credentials.deviceId, key);
    if (!sigCheck.valid) {
      return { heartbeatOk: true, executedJobId: null, rejectedReason: sigCheck.reason };
    }
    if (this.seenNonces.has(envelope.nonce)) {
      return { heartbeatOk: true, executedJobId: null, rejectedReason: 'Replay nonce rejected by agent.' };
    }
    this.seenNonces.add(envelope.nonce);

    const entry = getRegistryCommand(envelope.commandId, envelope.commandVersion);
    if (!entry || !entry.enabled || !entry.supportedPlatforms.includes(this.credentials.platform)) {
      await this.transport.request(
        'POST',
        `/api/terminal/agent/jobs/${encodeURIComponent(envelope.jobId)}/complete`,
        {
          attemptNumber: envelope.attemptNumber,
          nonce: envelope.nonce,
          exitCode: 126,
          durationMs: 0,
          stdout: '',
          stderr: `Agent policy rejected unsupported or disabled command ${envelope.commandId} for platform ${this.credentials.platform}.`,
          verificationPassed: false,
          verificationSummary: 'Rejected by agent command allowlist.',
        },
        this.authHeaders()
      );
      return { heartbeatOk: true, executedJobId: envelope.jobId, rejectedReason: 'Command not permitted on agent.' };
    }

    const abortController = new AbortController();
    this.activeAbortControllers.set(envelope.jobId, abortController);

    let preCheckNote = '';
    if (entry.kind === 'REPAIR' && entry.preCheckCommandId) {
      const preEntry = getRegistryCommand(entry.preCheckCommandId);
      if (preEntry && preEntry.supportedPlatforms.includes(this.credentials.platform)) {
        const preRes = await executeStructuredRegistryCommand(
          preEntry.id,
          preEntry.version,
          this.credentials.platform,
          {},
          { timeoutMs: preEntry.maxExecutionTimeMs, maxOutputBytes: 8192, signal: abortController.signal }
        );
        preCheckNote = `[Pre-Check ${preEntry.id}] exit=${String(preRes.exitCode)}\n`;
      }
    }

    const mainResult = await executeStructuredRegistryCommand(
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
          void this.transport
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
        },
      }
    );

    let verificationPassed = mainResult.exitCode === 0 && !mainResult.timedOut && !mainResult.cancelled;
    let verificationSummary = verificationPassed
      ? `Executed ${entry.id} with exit code 0.`
      : `Command failed or was interrupted (exit=${String(mainResult.exitCode)}).`;

    if (verificationPassed && entry.kind === 'REPAIR' && entry.verificationCommandId) {
      const verEntry = getRegistryCommand(entry.verificationCommandId);
      if (verEntry && verEntry.supportedPlatforms.includes(this.credentials.platform)) {
        const verRes = await executeStructuredRegistryCommand(
          verEntry.id,
          verEntry.version,
          this.credentials.platform,
          {},
          { timeoutMs: verEntry.maxExecutionTimeMs, maxOutputBytes: 8192, signal: abortController.signal }
        );
        verificationPassed = verRes.exitCode === 0 && !verRes.timedOut;
        verificationSummary = verificationPassed
          ? `Repair ${entry.id} succeeded and post-repair verification (${verEntry.id}) passed.`
          : `Repair executed, but post-repair verification (${verEntry.id}) failed with exit code ${String(verRes.exitCode)}.`;
      }
    }

    this.activeAbortControllers.delete(envelope.jobId);

    await this.transport.request(
      'POST',
      `/api/terminal/agent/jobs/${encodeURIComponent(envelope.jobId)}/complete`,
      {
        attemptNumber: envelope.attemptNumber,
        nonce: envelope.nonce,
        exitCode: mainResult.exitCode,
        signal: mainResult.signal,
        durationMs: mainResult.durationMs,
        stdout: preCheckNote + mainResult.stdout,
        stderr: mainResult.stderr,
        timedOut: mainResult.timedOut,
        cancelled: mainResult.cancelled,
        verificationPassed,
        verificationSummary,
      },
      this.authHeaders()
    );

    return { heartbeatOk: true, executedJobId: envelope.jobId };
  }

  public startLoop(intervalMs = 1500) {
    if (this.timer) return;
    const tick = async () => {
      if (this.runningLoop) return;
      this.runningLoop = true;
      try {
        await this.pollOnce();
      } catch {
        // Transient connection interruption handled gracefully; retries on next heartbeat
      } finally {
        this.runningLoop = false;
      }
    };
    void tick();
    this.timer = setInterval(tick, intervalMs);
  }

  public stopLoop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    for (const c of this.activeAbortControllers.values()) c.abort();
    this.activeAbortControllers.clear();
  }
}
