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

async function issueToken(hostname: string) {
  const employee = await signIn(employeeEmail, 'EMPLOYEE');
  try {
    const operator = await signIn(operatorEmail, 'CTO');
    try {
      const issued = await request('/api/terminal/devices/enrollment-tokens', {
        expectedHostname: hostname, platform: detectHostPlatform(),
        assignedUserId: employee.user.id, sbuId: employee.user.sbuId, ttlMinutes: 5,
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
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    fs.mkdirSync(path.dirname(statePath), { recursive: true, mode: 0o700 });
    enrollmentToken = await issueToken(hostname);
  }
  const child = spawn(process.execPath, ['apps/worker/src/agent-cli.ts'], {
    stdio: 'inherit',
    env: {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
      HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE,
      TMPDIR: process.env.TMPDIR, TEMP: process.env.TEMP, TMP: process.env.TMP,
      NODE_ENV: 'development', AIIT_API_URL: loopback, AIIT_AGENT_STATE: statePath,
      AIIT_AGENT_HOSTNAME: hostname, AIIT_AGENT_TELEMETRY: '1', AIIT_AGENT_TELEMETRY_INTERVAL_SECONDS: '15',
      AIIT_AGENT_TELEMETRY_ONLY: '1',
      AIIT_AGENT_CORPORATE_CACHE_ROOT: process.env.AIIT_AGENT_CORPORATE_CACHE_ROOT,
      ...(enrollmentToken ? { AIIT_ENROLLMENT_TOKEN: enrollmentToken } : {}),
    },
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
