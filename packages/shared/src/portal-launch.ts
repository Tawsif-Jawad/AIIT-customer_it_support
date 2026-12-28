/**
 * Signed request of an enrolled device for a one-time portal sign-in link. Same device key (HMAC-SHA256) and time limits
 * as signed telemetry, with its own signature domain, so one can never be used as the other.
 */
import crypto from 'node:crypto';
import { DEFAULT_TELEMETRY_ENVELOPE_TTL_MS, MAX_TELEMETRY_ENVELOPE_TTL_MS, MAX_TELEMETRY_FUTURE_SKEW_MS } from './agent-envelope.ts';

export const PORTAL_LAUNCH_SIGNATURE_DOMAIN = 'aiit-portal-launch-v1';
export const PORTAL_LAUNCH_PATH = '/api/agent/portal-launch';

export interface SignedPortalLaunchRequest {
  deviceId: string;
  nonce: string;
  issuedAt: string;
  expiresAt: string;
  /** The portal address this device uses; the API cannot see it behind a proxy. */
  portalOrigin: string | null;
  signature: string;
}

/** The origin of a portal address: https anywhere, http only on this computer. Anything else is null. */
export function portalOriginOf(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 300) return null;
  try {
    const url = new URL(value);
    const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    return !url.username && !url.password && (url.protocol === 'https:' || (url.protocol === 'http:' && loopback)) ? url.origin : null;
  } catch { return null; }
}

function signatureOf(request: Omit<SignedPortalLaunchRequest, 'signature'>, key: Buffer): string {
  return crypto.createHmac('sha256', key).update(JSON.stringify({
    domain: PORTAL_LAUNCH_SIGNATURE_DOMAIN, deviceId: request.deviceId, nonce: request.nonce,
    issuedAt: request.issuedAt, expiresAt: request.expiresAt, portalOrigin: request.portalOrigin,
  })).digest('hex');
}

export function signPortalLaunchRequest(input: { deviceId: string; portalOrigin?: string | null; issuedAtMs?: number; nonce?: string }, key: Buffer): SignedPortalLaunchRequest {
  const issuedMs = input.issuedAtMs ?? Date.now();
  const unsigned = {
    deviceId: input.deviceId, nonce: input.nonce ?? crypto.randomUUID(),
    issuedAt: new Date(issuedMs).toISOString(), expiresAt: new Date(issuedMs + DEFAULT_TELEMETRY_ENVELOPE_TTL_MS).toISOString(),
    portalOrigin: input.portalOrigin ?? null,
  };
  return { ...unsigned, signature: signatureOf(unsigned, key) };
}

export function verifyPortalLaunchRequest(value: unknown, expectedDeviceId: string, key: Buffer, nowMs = Date.now()):
  { valid: true; request: SignedPortalLaunchRequest } | { valid: false; reason: string } {
  const request = (value && typeof value === 'object' ? value : {}) as SignedPortalLaunchRequest;
  if (request.deviceId !== expectedDeviceId) return { valid: false, reason: 'The launch request belongs to another device.' };
  if (typeof request.nonce !== 'string' || request.nonce.length < 8 || request.nonce.length > 128) return { valid: false, reason: 'The launch request nonce is missing or malformed.' };
  if (request.portalOrigin !== null && typeof request.portalOrigin !== 'string') return { valid: false, reason: 'The launch request portal address is malformed.' };
  const issuedMs = Date.parse(request.issuedAt), expiresMs = Date.parse(request.expiresAt);
  if (!Number.isFinite(issuedMs) || !Number.isFinite(expiresMs)) return { valid: false, reason: 'The launch request timestamps are invalid.' };
  if (issuedMs > nowMs + MAX_TELEMETRY_FUTURE_SKEW_MS) return { valid: false, reason: 'The launch request is dated in the future.' };
  if (expiresMs <= nowMs) return { valid: false, reason: 'The launch request has expired.' };
  if (expiresMs - issuedMs > MAX_TELEMETRY_ENVELOPE_TTL_MS) return { valid: false, reason: 'The launch request is valid for too long.' };
  const supplied = Buffer.from(typeof request.signature === 'string' ? request.signature : ''), expected = Buffer.from(signatureOf(request, key));
  if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) return { valid: false, reason: 'The launch request signature is invalid.' };
  return { valid: true, request };
}
