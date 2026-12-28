/**
 * One-time portal sign-in links for enrolled devices. Only SHA-256 hashes of the tokens are kept, in memory of this API
 * process: after a restart, or on another API replica, a link is simply refused and the person signs in as usual.
 */
import crypto from 'node:crypto';
import type { ManagedDevice, User } from '../../../packages/shared/src/index.ts';

export const DEVICE_LAUNCH_TTL_MS = 30_000;
const MAX_TOKENS = 1024;
const MAX_TOKENS_PER_DEVICE = 4;
const MAX_NONCES = 4096;

/** `ownerUserId` is the device's active owner when the link was made, or null: the link then pins the browser and shows the sign-in. */
export interface DeviceLaunch { deviceId: string; ownerUserId: string | null; hostname: string }

const hash = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

export class DeviceLaunchTokens {
  private readonly tokens = new Map<string, DeviceLaunch & { expiresAt: number }>();
  private readonly nonces = new Map<string, number>();

  /** Remembers a signed request until it expires. False for a replay, or when too many are remembered to be sure. */
  acceptNonce(deviceId: string, nonce: string, expiresAt: number, now = Date.now()): boolean {
    for (const [key, until] of this.nonces) if (until <= now) this.nonces.delete(key);
    const key = `${deviceId}:${nonce}`;
    if (this.nonces.has(key) || this.nonces.size >= MAX_NONCES) return false;
    this.nonces.set(key, expiresAt);
    return true;
  }

  /** Null when the bounded store is full. A device keeps only its latest few links. */
  issue(launch: DeviceLaunch, now = Date.now()): string | null {
    for (const [key, entry] of this.tokens) if (entry.expiresAt <= now) this.tokens.delete(key);
    const own = [...this.tokens].filter(([, entry]) => entry.deviceId === launch.deviceId).map(([key]) => key);
    for (const key of own.slice(0, Math.max(0, own.length - MAX_TOKENS_PER_DEVICE + 1))) this.tokens.delete(key);
    if (this.tokens.size >= MAX_TOKENS) return null;
    const token = crypto.randomBytes(32).toString('base64url');
    this.tokens.set(hash(token), { deviceId: launch.deviceId, ownerUserId: launch.ownerUserId, hostname: launch.hostname, expiresAt: now + DEVICE_LAUNCH_TTL_MS });
    return token;
  }

  /** The token is gone after the first call, whatever happens next. */
  consume(token: unknown, now = Date.now()): DeviceLaunch | null {
    if (typeof token !== 'string' || !/^[\w-]{43}$/.test(token)) return null;
    const key = hash(token), entry = this.tokens.get(key);
    this.tokens.delete(key);
    return entry && entry.expiresAt > now ? { deviceId: entry.deviceId, ownerUserId: entry.ownerUserId, hostname: entry.hostname } : null;
  }
}

/** The person a device may sign in: its current, active owner in the same business unit. The role is the owner's own. */
export function launchOwner(device: ManagedDevice | undefined, users: User[]): User | null {
  if (!device || device.status === 'REVOKED' || !device.assignedUserId) return null;
  return users.find(user => user.id === device.assignedUserId && user.sbuId === device.sbuId && user.isActive && user.roleName !== 'SYSTEM_SERVICE') ?? null;
}
