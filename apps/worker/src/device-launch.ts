/**
 * `agent-cli.ts --launch-url [--hash dashboard]`: prints one portal address for the desktop app to open. With the saved device
 * credential it asks the API for a one-time sign-in link of this computer. Without an enrollment, or when the server does
 * not answer in time, it prints the plain portal address, where the person signs in. Reads the credential file only: it
 * never writes it and never starts the agent.
 */
import fs from 'node:fs';
import { HttpLoopbackAgentTransport, loadAgentCredentialsFile, type AgentTransport, type TlsTransportOptions } from './device-agent.ts';
import { PORTAL_LAUNCH_PATH, portalOriginOf, signPortalLaunchRequest } from '../../../packages/shared/src/portal-launch.ts';

const LAUNCH_TIMEOUT_MS = 5000;

export interface LaunchUrlOptions {
  statePath: string;
  /** AIIT_API_URL, else the address the device was enrolled with. */
  apiBaseUrl?: string;
  portalUrl?: string;
  webPort?: string;
  hash?: string;
  tlsOptions?: () => TlsTransportOptions;
  transport?: AgentTransport;
  timeoutMs?: number;
  nowMs?: number;
}

/** The portal and the API share one address, except on the server itself, where the web app has its own port. */
export function defaultPortal(apiBaseUrl: string | undefined, webPort = '3000'): string {
  const origin = portalOriginOf(apiBaseUrl);
  return !origin || /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):4000$/.test(origin) ? `http://127.0.0.1:${webPort}/app` : `${origin}/app`;
}

/** `signedIn` is false for the plain address, and `reason` says why (no secrets, for stderr). */
export async function deviceLaunchUrl(options: LaunchUrlOptions): Promise<{ url: string; signedIn: boolean; reason?: string }> {
  const fragment = /^[a-z][a-z-]{0,31}$/.test(options.hash ?? '') ? `#${options.hash}` : '';
  let apiBaseUrl = options.apiBaseUrl;
  const portal = () => portalOriginOf(options.portalUrl) ? options.portalUrl!.split('#')[0]! : defaultPortal(apiBaseUrl, options.webPort);
  let timer: NodeJS.Timeout | undefined;
  try {
    const credentials = loadAgentCredentialsFile(options.statePath);
    apiBaseUrl ||= credentials.apiBaseUrl;
    const timeoutMs = options.timeoutMs ?? LAUNCH_TIMEOUT_MS;
    const transport = options.transport ?? new HttpLoopbackAgentTransport(apiBaseUrl, { ...options.tlsOptions?.(), timeoutMs });
    const body = signPortalLaunchRequest({ deviceId: credentials.deviceId, portalOrigin: portalOriginOf(portal()), issuedAtMs: options.nowMs },
      Buffer.from(credentials.jobVerificationKeyHex, 'hex'));
    const result = await Promise.race([
      transport.request('POST', PORTAL_LAUNCH_PATH, body, {
        'x-agent-device-id': credentials.deviceId, 'x-agent-credential-id': credentials.credentialId, 'x-agent-secret': credentials.credentialSecret,
      }),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('The AIIT server did not answer in time.')), timeoutMs); }),
    ]);
    if (result.status !== 200) throw new Error(`The AIIT server answered ${result.status} ${String(result.data?.error?.code ?? '')}`.trim());
    const url = String(result.data?.launchUrl ?? '');
    if (!portalOriginOf(url) || !/^https?:\/\/[^/\s]+\/app\?deviceLaunch=[\w-]{43}$/.test(url)) throw new Error('The AIIT server returned no usable link.');
    return { url: url + fragment, signedIn: true };
  } catch (error) {
    return { url: portal() + fragment, signedIn: false, reason: error instanceof Error ? error.message : 'unknown' };
  } finally { clearTimeout(timer); }
}

export async function printLaunchUrl(statePath: string, args: string[], env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const hash = args.includes('--hash') ? args[args.indexOf('--hash') + 1] : undefined;
  const file = (name: string) => env[name] ? fs.readFileSync(env[name]) : undefined;
  const result = await deviceLaunchUrl({ statePath, hash, apiBaseUrl: env.AIIT_API_URL, portalUrl: env.AIIT_PORTAL_URL, webPort: env.WEB_PORT,
    tlsOptions: () => ({ caCertPem: file('AIIT_AGENT_CA_FILE'), clientCertPem: file('AIIT_AGENT_CERT_FILE'), clientKeyPem: file('AIIT_AGENT_KEY_FILE'), servername: env.AIIT_AGENT_SERVERNAME }) });
  if (!result.signedIn) console.error(JSON.stringify({ event: 'DEVICE_PORTAL_LAUNCH_FALLBACK', reason: result.reason }));
  // A request that timed out may still hold a socket, so the process ends as soon as the address is written.
  await new Promise<void>(resolve => process.stdout.write(result.url + '\n', () => resolve()));
  process.exit(0);
}
