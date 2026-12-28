/**
 * Plug-and-play auto-join: an AIIT app with bundled server defaults connects a new computer without a Setup Code. The server
 * accepts it only when AIIT_AUTO_JOIN_ENABLED=true, and holds the computer as PENDING until the CTO gives its owner a name,
 * a business unit and a role. Shared by the API, which checks the request, and the device agent, which sends it.
 */
import { z } from 'zod';
import { cleanDeviceText } from './device-identity.ts';

export const AUTO_ENROLL_PATH = '/api/agent/auto-enroll';
/** Owners made by auto-join have an address here: `.invalid` is reserved, so it can never reach or belong to a real mailbox. */
export const AUTO_JOIN_EMAIL_DOMAIN = 'devices.aiit.invalid';
export const SERVER_DEFAULTS_FILE = 'server-defaults.json';

export type DeviceApprovalStatus = 'PENDING' | 'APPROVED';

/** A device name the rest of AIIT accepts: letters, digits, dots, hyphens and underscores, at most 128. */
export function joinHostname(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.trim().replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 128);
  return name || null;
}

const shortText = (max: number) => z.string().max(1024).transform(value => cleanDeviceText(value, max)).optional();

export const autoEnrollRequestSchema = z.strictObject({
  hostname: z.string().min(1).max(253).transform((value, ctx) => joinHostname(value) ?? (ctx.addIssue({ code: 'custom', message: 'hostname' }), z.NEVER)),
  platform: z.enum(['windows', 'macos', 'linux']),
  hardwareModel: shortText(96),
  osName: shortText(64),
  joinSecret: z.string().max(512).optional(),
  /** The portal address this computer uses, for its first sign-in link. */
  portalUrl: z.string().max(300).optional(),
  osVersion: z.string().max(128).optional(),
  arch: z.string().max(32).optional(),
  agentVersion: z.string().max(32).optional(),
  capabilities: z.record(z.string(), z.unknown()).optional(),
});
export type AutoEnrollRequest = z.input<typeof autoEnrollRequestSchema>;

export interface AutoEnrollResponse {
  deviceId: string;
  /** Same as credentialSecret: the device's own secret, shown once. */
  deviceSecret: string;
  credentialId: string;
  credentialSecret: string;
  jobVerificationKeyHex: string;
  credentialExpiresAt: string | null;
  hostname: string;
  platform: 'windows' | 'macos' | 'linux';
  ownerDisplayName: string;
  approvalStatus: 'PENDING';
  /** A one-time portal sign-in link for 30 seconds, or null where the server cannot open one (enterprise sign-in). */
  launchUrl: string | null;
  expiresInSec: number;
}

/** `server-defaults.json`, bundled with the desktop app at build time. */
export const serverDefaultsSchema = z.strictObject({
  apiUrl: z.string().max(300),
  portalUrl: z.string().max(300).optional(),
  joinSecret: z.string().min(1).max(512).optional(),
  caPem: z.string().max(64_000).refine(pem => !pem.includes('PRIVATE KEY') && /-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\s]+-----END CERTIFICATE-----/.test(pem),
    'caPem must hold public certificates only').optional(),
});
export type ServerDefaults = z.infer<typeof serverDefaultsSchema>;
