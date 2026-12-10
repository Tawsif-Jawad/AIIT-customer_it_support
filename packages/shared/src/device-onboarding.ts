/**
 * One-time device enrollment commands for Windows, macOS, and Linux.
 * Values are constrained before they are placed in a shell command.
 */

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
  const command = input.platform === 'windows'
    ? [
        `$env:AIIT_API_URL = ${api}`,
        `$env:AIIT_AGENT_HOSTNAME = ${hostname}`,
        `$env:AIIT_ENROLLMENT_TOKEN = ${token}`,
        'npm run start:agent',
      ].join('\n')
    : [
        `AIIT_API_URL=${api} \\`,
        `AIIT_AGENT_HOSTNAME=${hostname} \\`,
        `AIIT_ENROLLMENT_TOKEN=${token} \\`,
        'npm run start:agent',
      ].join('\n');
  const startup = input.platform === 'windows'
    ? 'After it enrolls, register logon startup with apps/desktop/windows/install-aiit.ps1.'
    : input.platform === 'linux'
      ? 'After it enrolls, register login startup with apps/desktop/linux/install-aiit.sh.'
      : 'After it enrolls, register login startup from apps/desktop/macos/launchd.';
  const reach = anotherDevice
    ? `The new ${input.platform} device must be able to reach ${apiBaseUrl}.`
    : 'This address is only this computer. For a different device, set AIIT_PUBLIC_API_URL to an address that device can reach, then issue a new token.';
  return {
    command,
    shell: input.platform === 'windows' ? 'powershell' : 'posix',
    anotherDevice,
    note: `Run this in the AIIT project folder on that ${input.platform} device with Node.js 26.8.1. ${startup} ${reach}`,
  };
}
