/** Development-only convenience for the seeded employee and loopback API. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { spawn } from 'node:child_process';
import { detectHostPlatform, loadAgentCredentialsFile } from '../apps/worker/src/device-agent.ts';

const loopback = 'http://127.0.0.1:4000';
const employeeEmail = 'employee@example.test';
const operatorEmail = 'cto@example.test';

function checkDevelopmentMode(shell: NodeJS.ProcessEnv, file: NodeJS.ProcessEnv) {
  if ([shell.NODE_ENV, file.NODE_ENV].includes('production')) throw new Error('agent:dev is disabled in production.');
  if ([shell.AUTH_MODE, file.AUTH_MODE].includes('oidc')) {
    throw new Error('Use agent-cli.ts with an explicit IT-issued AIIT_ENROLLMENT_TOKEN in enterprise mode.');
  }
  if ((shell.NODE_ENV ?? file.NODE_ENV ?? 'development') !== 'development' ||
      (shell.AUTH_MODE ?? file.AUTH_MODE ?? 'dev_oidc') !== 'dev_oidc') {
    throw new Error('agent:dev requires development mode with dev_oidc.');
  }
}

async function request(route: string, body?: object, token?: string): Promise<Record<string, unknown>> {
  const response = await fetch(loopback + route, {
    method: body ? 'POST' : 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
    headers: {
      origin: loopback,
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: 'Bearer ' + token } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) throw new Error(`Local API ${route} failed with HTTP ${response.status}.`);
  return await response.json() as Record<string, unknown>;
}

async function signIn(email: string, roleName: string) {
  const result = await request('/api/auth/login', { email });
  const user = result.user as { id?: string; sbuId?: string; email?: string; roleName?: string } | undefined;
  if (typeof result.token !== 'string' || user?.email !== email || user.roleName !== roleName ||
      typeof user.id !== 'string' || typeof user.sbuId !== 'string') {
    throw new Error('The local API did not return the expected seed identity.');
  }
  return { token: result.token, user: { id: user.id, sbuId: user.sbuId } };
}

/** True when the server no longer accepts the saved agent: revoked, expired while the computer was off, or a fresh database. */
export async function savedAgentRefused(saved: { deviceId: string; credentialId: string; credentialSecret: string; pendingRenewal?: { credentialId: string; credentialSecret: string } }, base = loopback) {
  for (const credential of [saved, saved.pendingRenewal]) {
    if (!credential) continue;
    const response = await fetch(base + '/api/terminal/agent/heartbeat', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000), body: '{}', headers: {
      'content-type': 'application/json', 'x-agent-device-id': saved.deviceId, 'x-agent-credential-id': credential.credentialId, 'x-agent-secret': credential.credentialSecret,
    } });
    if (response.status !== 401) return false;
  }
  return true;
}

async function issueToken(hostname: string, replaceExisting: boolean) {
  const employee = await signIn(employeeEmail, 'EMPLOYEE');
  try {
    const operator = await signIn(operatorEmail, 'CTO');
    try {
      const issued = await request('/api/terminal/devices/enrollment-tokens', {
        expectedHostname: hostname, platform: detectHostPlatform(),
        assignedUserId: employee.user.id, sbuId: employee.user.sbuId, ttlMinutes: 5,
        ...(replaceExisting ? { replaceExisting: true } : {}),
      }, operator.token);
      if (typeof issued.enrollmentToken !== 'string') throw new Error('The local API did not issue an enrollment token.');
      return issued.enrollmentToken;
    } finally {
      await request('/api/auth/logout', {}, operator.token);
    }
  } finally {
    await request('/api/auth/logout', {}, employee.token);
  }
}

/**
 * Environment for the spawned agent. Telemetry-only by default; `AIIT_DEV_USER_CONSENT_FIXES=1` (development
 * with dev_oidc only, enforced by checkDevelopmentMode and again here) lets it claim signed dry-run, user-consented
 * safe-fix and readback jobs. Only named variables are passed; nothing else from the shell or .env leaks through.
 */
export function agentChildEnv(shell: NodeJS.ProcessEnv, input: { statePath: string; hostname: string; enrollmentToken?: string }) {
  const devFixes = shell.AIIT_DEV_USER_CONSENT_FIXES === '1' && (shell.NODE_ENV ?? 'development') === 'development' &&
    (shell.AUTH_MODE ?? 'dev_oidc') === 'dev_oidc';
  const optional = (name: string) => (shell[name] ? { [name]: shell[name] } : {});
  return {
    PATH: shell.PATH, SystemRoot: shell.SystemRoot,
    HOME: shell.HOME, USERPROFILE: shell.USERPROFILE,
    TMPDIR: shell.TMPDIR, TEMP: shell.TEMP, TMP: shell.TMP,
    NODE_ENV: 'development', AIIT_API_URL: loopback, AIIT_AGENT_STATE: input.statePath,
    AIIT_AGENT_HOSTNAME: input.hostname, AIIT_AGENT_TELEMETRY: '1', AIIT_AGENT_TELEMETRY_INTERVAL_SECONDS: '15',
    ...(devFixes ? { AIIT_DEV_USER_CONSENT_FIXES: '1', ...optional('AIIT_AGENT_REPAIR_DNS_PROBE_HOST') } : { AIIT_AGENT_TELEMETRY_ONLY: '1' }),
    AIIT_AGENT_CORPORATE_CACHE_ROOT: shell.AIIT_AGENT_CORPORATE_CACHE_ROOT,
    ...optional('AIIT_AGENT_STATUS_FILE'), ...optional('AIIT_PORTAL_URL'),
    ...(input.enrollmentToken ? { AIIT_ENROLLMENT_TOKEN: input.enrollmentToken } : {}),
  } as NodeJS.ProcessEnv;
}

async function main() {
  const file = fs.existsSync('.env') ? parseEnv(fs.readFileSync('.env', 'utf8')) : {};
  checkDevelopmentMode(process.env, file);
  const config = await request('/api/auth/config');
  if (config.mode !== 'development' || config.ready !== true) throw new Error('The loopback API must have development sign-in ready.');
  const statePath = path.resolve('.data/local-device-agent.json');
  const hostname = os.hostname();
  let enrollmentToken: string | undefined;
  try {
    fs.lstatSync(statePath);
    const existing = loadAgentCredentialsFile(statePath);
    if (existing.apiBaseUrl !== loopback || existing.platform !== detectHostPlatform() ||
        existing.hostname.toLowerCase() !== hostname.toLowerCase()) {
      throw new Error('The existing agent state belongs to a different API or host.');
    }
    if (await savedAgentRefused(existing)) {
      // Kept under another name, never deleted. Without this the agent would be refused forever.
      fs.renameSync(statePath, statePath + '.refused');
      console.log('The saved agent of this computer is no longer accepted; connecting it again.');
      enrollmentToken = await issueToken(hostname, true);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    fs.mkdirSync(path.dirname(statePath), { recursive: true, mode: 0o700 });
    enrollmentToken = await issueToken(hostname, false);
  }
  const child = spawn(process.execPath, ['apps/worker/src/agent-cli.ts'], {
    stdio: 'inherit',
    env: agentChildEnv(process.env, { statePath, hostname, enrollmentToken }),
  });
  const stop = () => child.kill('SIGTERM');
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  child.once('error', () => { process.exitCode = 1; console.error('Could not start the local device agent.'); });
  child.once('exit', code => {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
    process.exitCode = code ?? 1;
  });
}

if (import.meta.main) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : 'Local agent setup failed.');
    process.exitCode = 1;
  });
}
