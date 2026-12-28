/**
 * One-time device enrollment commands for Windows, macOS, and Linux.
 * Values are constrained before they are placed in a shell command.
 */

import { X509Certificate } from 'node:crypto';

export type DeviceOs = 'windows' | 'linux' | 'macos';

const HOSTNAME = /^[a-zA-Z0-9._-]{1,128}$/;
const ENROLLMENT_TOKEN = /^enr_[a-f0-9]{32,128}$/;

export function agentApiBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.AIIT_PUBLIC_API_URL?.trim();
  if (configured) return assertAgentApiUrl(configured);
  const port = Number(env.API_PORT || 4000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('API_PORT is not a TCP port.');
  }
  return `http://127.0.0.1:${port}`;
}

export function assertAgentApiUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('The agent API address must be an http or https URL.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('The agent API address must be an origin, with no path, query, or credentials.');
  }
  return url.origin;
}

function quoted(value: string): string {
  if (value.includes("'") || value.includes('\n') || value.includes('\r')) {
    throw new Error('Enrollment command values cannot contain quotes or line breaks.');
  }
  return `'${value}'`;
}

export function enrollmentLaunchCommand(input: {
  platform: DeviceOs;
  apiBaseUrl: string;
  hostname: string;
  enrollmentToken: string;
}): { command: string; shell: 'powershell' | 'posix'; anotherDevice: boolean; note: string } {
  if (!['windows', 'linux', 'macos'].includes(input.platform)) {
    throw new Error('platform must be windows, linux, or macos.');
  }
  if (!HOSTNAME.test(input.hostname)) throw new Error('expectedHostname is not a valid device name.');
  if (!ENROLLMENT_TOKEN.test(input.enrollmentToken)) throw new Error('enrollmentToken is not a device enrollment token.');
  const apiBaseUrl = assertAgentApiUrl(input.apiBaseUrl);
  const host = new URL(apiBaseUrl).hostname;
  const anotherDevice = !['127.0.0.1', 'localhost', '[::1]'].includes(host);
  const api = quoted(apiBaseUrl);
  const hostname = quoted(input.hostname);
  const token = quoted(input.enrollmentToken);
  // PowerShell runs node directly: npm.ps1 is blocked by the default execution policy on a new Windows computer.
  const command = input.platform === 'windows'
    ? [
        `$env:AIIT_API_URL = ${api}`,
        `$env:AIIT_AGENT_HOSTNAME = ${hostname}`,
        `$env:AIIT_ENROLLMENT_TOKEN = ${token}`,
        ...(anotherDevice ? [`$env:AIIT_ALLOW_NON_LOOPBACK_AGENT = 'true'`] : []),
        'node apps\\worker\\src\\agent-cli.ts',
      ].join('\n')
    : [
        `AIIT_API_URL=${api} \\`,
        `AIIT_AGENT_HOSTNAME=${hostname} \\`,
        `AIIT_ENROLLMENT_TOKEN=${token} \\`,
        ...(anotherDevice ? ['AIIT_ALLOW_NON_LOOPBACK_AGENT=true \\'] : []),
        'npm run start:agent',
      ].join('\n');
  const startup = input.platform === 'windows'
    ? 'After it enrolls, stop it with Ctrl+C and register logon startup: powershell -ExecutionPolicy Bypass -File ' +
      `apps\\desktop\\windows\\install-aiit.ps1 -AiitDir "$PWD" -ApiUrl ${api} -Hostname ${hostname}${anotherDevice ? ' -AllowRemote' : ''}`
    : input.platform === 'linux'
      ? 'After it enrolls, register login startup with apps/desktop/linux/install-aiit.sh.'
      : 'After it enrolls, register login startup from apps/desktop/macos/launchd.';
  const reach = anotherDevice
    ? `The new ${input.platform} device must be able to reach ${apiBaseUrl}.`
    : 'This address is only this computer. For a different device, set AIIT_PUBLIC_API_URL to an address that device can reach, then issue a new token.';
  const secure = apiBaseUrl.startsWith('https:');
  const certificate = secure
    ? ' If the server uses a private or self-signed TLS certificate, first set AIIT_AGENT_CA_FILE to the path of its CA certificate (PEM) on that device' +
      (input.platform === 'windows' ? ', and add -CaFile with the same path to install-aiit.ps1.' : '.')
    : anotherDevice ? ' The agent connects to another computer only over https, so set AIIT_PUBLIC_API_URL to an https address.' : '';
  return {
    command,
    shell: input.platform === 'windows' ? 'powershell' : 'posix',
    anotherDevice,
    note: `Run this in the AIIT project folder on that ${input.platform} device with Node.js 26.8.1. ${reach}${certificate} ${startup}`,
  };
}

/**
 * Setup Code: everything a computer needs to connect, in one line that a person pastes into the AIIT app.
 *
 *   AIIT-CONNECT:v1:<base64url of UTF-8 JSON {v, server, token, hostname, caPem?}>
 *
 * It contains the one-time enrollment token, so treat it like one: never log it and never write it to disk.
 * The same rules are implemented in apps/desktop/windows/aiit-setup-gui.ps1 and apps/desktop/macos/Sources/SetupCode.swift.
 */
export const SETUP_CODE_PREFIX = 'AIIT-CONNECT:v1:';
const SETUP_CODE_MAX = 32_000;
const SETUP_SERVER = /^https?:\/\/[^/?#@\s]+\/?$/;
const CERTIFICATE = /-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\s]+-----END CERTIFICATE-----/g;
const CERTIFICATES_ONLY = /^(?:-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\s]+-----END CERTIFICATE-----\s*)+$/;

export interface SetupCode {
  v: 1;
  server: string;
  token: string;
  hostname: string;
  caPem?: string;
}

// The messages never repeat a value, because a value can be the token.
function checkedSetupCode(input: Record<string, unknown>): SetupCode {
  const { v, server, token, hostname, caPem } = input;
  if (v !== 1) throw new Error('This Setup Code was made for another version of AIIT.');
  if (typeof server !== 'string' || !SETUP_SERVER.test(server)) throw new Error('The Setup Code has no valid server address.');
  const origin = assertAgentApiUrl(server);
  if (!origin.startsWith('https:') && !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname)) {
    throw new Error('The server address in a Setup Code must start with https://.');
  }
  if (typeof token !== 'string' || !ENROLLMENT_TOKEN.test(token)) throw new Error('The Setup Code has no valid enrollment token.');
  if (typeof hostname !== 'string' || !HOSTNAME.test(hostname)) throw new Error('The Setup Code has no valid device name.');
  const code: SetupCode = { v: 1, server: origin, token, hostname };
  if (caPem === undefined || caPem === null) return code;
  if (typeof caPem !== 'string') throw new Error('The certificate in the Setup Code is not valid.');
  if (caPem.includes('PRIVATE KEY')) throw new Error('The Setup Code contains a private key. Only a public certificate is allowed.');
  const pem = caPem.trim().replace(/\r\n/g, '\n');
  if (!CERTIFICATES_ONLY.test(pem)) throw new Error('The certificate in the Setup Code is not valid.');
  for (const [certificate] of pem.matchAll(CERTIFICATE)) {
    try { new X509Certificate(certificate); } catch { throw new Error('The certificate in the Setup Code is not valid.'); }
  }
  return { ...code, caPem: `${pem}\n` };
}

export function encodeSetupCode(input: Omit<SetupCode, 'v'>): string {
  const code = SETUP_CODE_PREFIX + Buffer.from(JSON.stringify(checkedSetupCode({ ...input, v: 1 })), 'utf8').toString('base64url');
  if (code.length > SETUP_CODE_MAX) throw new Error('The certificate is too large for a Setup Code.');
  return code;
}

/** Spaces and line breaks are ignored, because chat and mail programs wrap long lines. */
export function decodeSetupCode(text: string): SetupCode {
  const compact = text.replace(/\s+/g, '');
  if (!compact.startsWith(SETUP_CODE_PREFIX)) throw new Error('This is not an AIIT Setup Code. It starts with AIIT-CONNECT:v1:');
  const body = compact.slice(SETUP_CODE_PREFIX.length);
  const incomplete = 'The Setup Code is incomplete. Copy it again from AIIT.';
  if (compact.length > SETUP_CODE_MAX || !/^[A-Za-z0-9_-]+$/.test(body) || body.length % 4 === 1) throw new Error(incomplete);
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(body, 'base64url')));
  } catch {
    throw new Error(incomplete);
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(incomplete);
  return checkedSetupCode(value as Record<string, unknown>);
}
