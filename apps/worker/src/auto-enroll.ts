/**
 * `agent-cli.ts --auto-enroll`: connects this computer by itself (plug-and-play), for desktop apps built with server
 * defaults. Reads `server-defaults.json` (next to apps/ in the agent folder, or AIIT_SERVER_DEFAULTS) and the environment,
 * which wins: AIIT_API_URL, AIIT_PORTAL_URL, AIIT_AUTO_JOIN_SECRET, AIIT_AGENT_CA_FILE, AIIT_AGENT_HOSTNAME.
 *
 * On success it saves the device credential (never the join secret) and prints one JSON line on stdout:
 * `{ launchUrl, signedIn, hostname, deviceId, approvalStatus, apiUrl, portalUrl }`. On failure it prints
 * `{ event: 'DEVICE_AUTO_ENROLL_FAILED', code, error }` on stderr and exits 1; the desktop app then shows its setup window.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AUTO_ENROLL_PATH, joinHostname, SERVER_DEFAULTS_FILE, serverDefaultsSchema, type AutoEnrollResponse, type ServerDefaults } from '../../../packages/shared/src/auto-join.ts';
import { portalOriginOf } from '../../../packages/shared/src/portal-launch.ts';
import { detectHostCapabilities, detectHostPlatform, HttpLoopbackAgentTransport, saveAgentCredentialsFile, type AgentTransport } from './device-agent.ts';
import { defaultPortal } from './device-launch.ts';

const JOIN_TIMEOUT_MS = 20_000;
export const bundledDefaultsPath = () => path.join(fileURLToPath(new URL('../../../', import.meta.url)), SERVER_DEFAULTS_FILE);

export class AutoEnrollError extends Error {
  readonly code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}

export interface AutoEnrollOptions {
  statePath: string;
  env?: NodeJS.ProcessEnv;
  defaultsPath?: string;
  transport?: AgentTransport;
}

export interface AutoEnrollResult {
  launchUrl: string; signedIn: boolean; hostname: string; deviceId: string; approvalStatus: 'PENDING'; apiUrl: string; portalUrl: string;
}

export function readServerDefaults(file: string): ServerDefaults | null {
  if (!fs.existsSync(file)) return null;
  let raw: unknown;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { throw new AutoEnrollError('SERVER_DEFAULTS_INVALID', `${SERVER_DEFAULTS_FILE} is not valid JSON.`); }
  const parsed = serverDefaultsSchema.safeParse(raw);
  if (!parsed.success) throw new AutoEnrollError('SERVER_DEFAULTS_INVALID', `${SERVER_DEFAULTS_FILE} has unknown or invalid fields.`);
  return parsed.data;
}

export async function autoEnroll(options: AutoEnrollOptions): Promise<AutoEnrollResult> {
  const env = options.env ?? process.env;
  if (fs.existsSync(options.statePath)) throw new AutoEnrollError('ALREADY_ENROLLED', 'This computer is already connected to AIIT.');
  const defaults = readServerDefaults(options.defaultsPath ?? env.AIIT_SERVER_DEFAULTS ?? bundledDefaultsPath());
  const apiUrl = env.AIIT_API_URL || defaults?.apiUrl;
  if (!apiUrl) throw new AutoEnrollError('NO_SERVER_DEFAULTS', 'No AIIT server address was built into this app.');
  const apiOrigin = portalOriginOf(apiUrl);
  if (!apiOrigin) throw new AutoEnrollError('SERVER_ADDRESS_INVALID', 'The AIIT server address must start with https:// (http only on this computer).');
  const portalUrl = [env.AIIT_PORTAL_URL, defaults?.portalUrl].find(value => portalOriginOf(value)) ?? defaultPortal(apiOrigin, env.WEB_PORT);
  const caPem = env.AIIT_AGENT_CA_FILE ? fs.readFileSync(env.AIIT_AGENT_CA_FILE) : defaults?.caPem ? Buffer.from(defaults.caPem) : undefined;
  const hostname = joinHostname(env.AIIT_AGENT_HOSTNAME || os.hostname());
  if (!hostname) throw new AutoEnrollError('HOSTNAME_INVALID', 'This computer has no usable name.');
  const platform = detectHostPlatform();
  const capabilities = detectHostCapabilities(platform);

  // A server address built into the app is the authorization to leave this computer; https is still required.
  if (!options.transport && new URL(apiOrigin).protocol === 'https:') process.env.AIIT_ALLOW_NON_LOOPBACK_AGENT = 'true';
  const transport = options.transport ?? new HttpLoopbackAgentTransport(apiOrigin, { ...(caPem ? { caCertPem: caPem } : {}), timeoutMs: JOIN_TIMEOUT_MS });
  const response = await transport.request('POST', AUTO_ENROLL_PATH, {
    hostname, platform, hardwareModel: capabilities.hardwareModel, osName: capabilities.osName,
    joinSecret: env.AIIT_AUTO_JOIN_SECRET || defaults?.joinSecret, portalUrl,
    osVersion: capabilities.osRelease, arch: capabilities.arch, agentVersion: capabilities.agentVersion, capabilities,
  });
  if (response.status !== 201) {
    throw new AutoEnrollError(String(response.data?.error?.code ?? `HTTP_${response.status}`), String(response.data?.error?.message ?? 'The AIIT server refused to add this computer.'));
  }
  const joined = response.data as AutoEnrollResponse;
  saveAgentCredentialsFile(options.statePath, {
    apiBaseUrl: apiOrigin, deviceId: joined.deviceId, hostname: joined.hostname, platform: joined.platform,
    credentialId: joined.credentialId, credentialSecret: joined.credentialSecret, credentialExpiresAt: joined.credentialExpiresAt,
    jobVerificationKeyHex: joined.jobVerificationKeyHex, seenNonces: [],
  });
  const link = typeof joined.launchUrl === 'string' && /^https?:\/\/[^/\s]+\/app\?deviceLaunch=[\w-]{43}$/.test(joined.launchUrl) && portalOriginOf(joined.launchUrl)
    ? joined.launchUrl : null;
  return { launchUrl: link ?? portalUrl, signedIn: !!link, hostname: joined.hostname, deviceId: joined.deviceId, approvalStatus: 'PENDING', apiUrl: apiOrigin, portalUrl };
}

export async function printAutoEnroll(statePath: string): Promise<void> {
  try {
    const result = await autoEnroll({ statePath });
    await new Promise<void>(resolve => process.stdout.write(JSON.stringify(result) + '\n', () => resolve()));
    process.exit(0);
  } catch (error) {
    const code = error instanceof AutoEnrollError ? error.code : 'AUTO_ENROLL_FAILED';
    console.error(JSON.stringify({ event: 'DEVICE_AUTO_ENROLL_FAILED', code, error: error instanceof Error ? error.message : String(error) }));
    process.exit(1);
  }
}
