/**
 * The browser-to-computer pin. Opening AIIT on an enrolled computer leaves a signed HttpOnly cookie in that browser naming the
 * computer. Accounts decide roles and permissions only: the pin survives sign-in, sign-out and switching accounts, so Ask AIIT
 * and Device Health keep diagnosing the computer the browser runs on, whoever is signed in.
 *
 * The cookie is `v1.<deviceId>.<issuedAtSeconds>.<HMAC-SHA256>`, keyed by AIIT_DEVICE_PIN_SECRET, else JWT_SIGNING_SECRET. It
 * carries no person and grants no sign-in: it only says which computer this browser belongs to, and is only ever set from a
 * one-time launch link that the computer's own agent requested with its device credential.
 */
import crypto from 'node:crypto';

export const DEVICE_PIN_COOKIE = 'aiit_device_pin';
export const DEVICE_PIN_MAX_AGE_SECONDS = 90 * 24 * 3600;
const DOMAIN = 'aiit-device-pin-v1';
const deviceIdPattern = /^[A-Za-z0-9_-]{1,128}$/;

function pinKey(): string {
  const secret = process.env.AIIT_DEVICE_PIN_SECRET || process.env.JWT_SIGNING_SECRET;
  if (secret) return secret;
  if (process.env.NODE_ENV === 'production') throw new Error('AIIT_DEVICE_PIN_SECRET or JWT_SIGNING_SECRET is required in production');
  return 'dev-only-device-pin-secret';
}

const mac = (deviceId: string, issuedAt: number) =>
  crypto.createHmac('sha256', pinKey()).update(`${DOMAIN}|${deviceId}|${issuedAt}`).digest('base64url');

export function signDevicePin(deviceId: string, now = Date.now()): string {
  if (!deviceIdPattern.test(deviceId)) throw new Error('Invalid device id for a device pin');
  const issuedAt = Math.floor(now / 1000);
  return `v1.${deviceId}.${issuedAt}.${mac(deviceId, issuedAt)}`;
}

/** The pinned device id, or null for a missing, altered or expired pin. */
export function verifyDevicePin(value: string | null | undefined, now = Date.now()): string | null {
  if (!value || value.length > 300) return null;
  const parts = value.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return null;
  const [, deviceId, issued, signature] = parts as [string, string, string, string];
  if (!deviceIdPattern.test(deviceId) || !/^\d{1,12}$/.test(issued)) return null;
  const issuedAt = Number(issued);
  const ageSeconds = now / 1000 - issuedAt;
  if (ageSeconds < -300 || ageSeconds > DEVICE_PIN_MAX_AGE_SECONDS) return null;
  const expected = Buffer.from(mac(deviceId, issuedAt)), given = Buffer.from(signature);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given) ? deviceId : null;
}

export function devicePinCookie(deviceId: string, secure: boolean, now = Date.now()): string {
  return `${DEVICE_PIN_COOKIE}=${signDevicePin(deviceId, now)}; HttpOnly; Path=/; SameSite=Strict; Max-Age=${DEVICE_PIN_MAX_AGE_SECONDS}${secure ? '; Secure' : ''}`;
}
