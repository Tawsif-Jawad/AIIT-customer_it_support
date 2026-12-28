/**
 * Plug-and-play auto-join and the CTO's review of joined computers.
 *
 * - Off unless AIIT_AUTO_JOIN_ENABLED=true (or 1). With AIIT_AUTO_JOIN_SECRET set, a request must carry the same secret; without
 *   it, only loopback and private (RFC 1918) client addresses may join.
 * - At most 5 requests a minute from one address, and at most AIIT_AUTO_JOIN_MAX_PENDING (default 50) computers waiting.
 * - Each computer gets a new EMPLOYEE owner, named after it, in AIIT_AUTO_JOIN_SBU (default: the first business unit by code).
 *   The owner has no password and no identity-provider binding: it opens AIIT only through its computer's sign-in link.
 * - Until the CTO assigns it, the owner is PENDING (see `pendingAllows`).
 */
import crypto from 'node:crypto';
import { z } from 'zod';
import { AUTO_JOIN_EMAIL_DOMAIN } from '../../../packages/shared/src/auto-join.ts';
import type { ManagedDevice, User } from '../../../packages/shared/src/index.ts';
import type { DatabaseState } from './store.ts';
import { secureEqual } from './enterprise-auth.ts';
import { ASSIGNABLE_ROLES, changeUserRole, UserAdminError } from './user-admin.ts';

export interface AutoJoinPolicy { enabled: boolean; secret: string | null; maxPending: number; sbuCode: string | null }

export function autoJoinPolicy(env: NodeJS.ProcessEnv = process.env): AutoJoinPolicy {
  const max = Number(env.AIIT_AUTO_JOIN_MAX_PENDING);
  return {
    // `1` is accepted too, like AIIT_LAN_HTTPS=1 in the launch scripts.
    enabled: ['true', '1'].includes(env.AIIT_AUTO_JOIN_ENABLED?.trim().toLowerCase() ?? ''),
    secret: env.AIIT_AUTO_JOIN_SECRET?.trim() || null,
    maxPending: Number.isInteger(max) && max >= 1 && max <= 1000 ? max : 50,
    sbuCode: env.AIIT_AUTO_JOIN_SBU?.trim() || null,
  };
}

/** Loopback, or a private IPv4 network (RFC 1918), also as an IPv4-mapped IPv6 address. */
export function isPrivateOrLoopback(address: string | undefined): boolean {
  if (!address) return false;
  const ip = address.replace(/^::ffff:/i, '');
  if (ip === '::1') return true;
  const parts = ip.split('.');
  if (parts.length !== 4 || !parts.every(part => /^\d{1,3}$/.test(part) && Number(part) <= 255)) return false;
  const [a, b] = parts.map(Number) as [number, number];
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** The secret, compared in constant time; a missing or wrong one is the same answer. */
export function joinSecretMatches(expected: string, supplied: unknown): boolean {
  if (typeof supplied !== 'string') return false;
  const digest = (value: string) => crypto.createHash('sha256').update(value).digest('hex');
  return secureEqual(digest(expected), digest(supplied.trim()));
}

/** Requests per client address in a sliding minute. In memory: one API process. */
export class JoinRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly maxKeys: number;
  constructor(limit = 5, windowMs = 60_000, maxKeys = 10_000) { this.limit = limit; this.windowMs = windowMs; this.maxKeys = maxKeys; }
  /** True when this request is allowed, and counts it. */
  take(key: string, now = Date.now()): boolean {
    const recent = (this.hits.get(key) ?? []).filter(at => at > now - this.windowMs);
    if (recent.length >= this.limit) { this.hits.set(key, recent); return false; }
    if (!this.hits.has(key) && this.hits.size >= this.maxKeys) {
      for (const [other, times] of this.hits) if (!times.some(at => at > now - this.windowMs)) this.hits.delete(other);
      if (this.hits.size >= this.maxKeys) return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }
}

export const pendingDeviceCount = (state: DatabaseState) =>
  (state.managedDevices ?? []).filter(device => device.approvalStatus === 'PENDING' && device.status !== 'REVOKED').length;

/** The account a joined computer opens AIIT as. Pushed to state.users by the caller's transaction. */
export function newDeviceOwner(state: DatabaseState, hostname: string, policy: AutoJoinPolicy): User {
  const sbu = policy.sbuCode ? state.sbus.find(item => item.code === policy.sbuCode) : [...state.sbus].sort((a, b) => a.code.localeCompare(b.code))[0];
  if (!sbu) throw new UserAdminError(503, 'AUTO_JOIN_NOT_CONFIGURED', 'The business unit for new computers is not configured.');
  const role = state.roles.find(item => item.name === 'EMPLOYEE');
  if (!role) throw new UserAdminError(503, 'AUTO_JOIN_NOT_CONFIGURED', 'The EMPLOYEE role is not configured.');
  const id = `user-${crypto.randomUUID()}`, now = new Date().toISOString();
  return {
    id, email: `${id}@${AUTO_JOIN_EMAIL_DOMAIN}`, displayName: hostname.slice(0, 120),
    // Like an added user: without an oidcIssuer this can never match an enterprise sign-in.
    oidcSubject: `unbound-${id}`,
    sbuId: sbu.id, sbuCode: sbu.code, roleId: role.id, roleName: 'EMPLOYEE', isActive: true, autoJoinPending: true,
    createdAt: now, updatedAt: now,
  };
}

/**
 * What a PENDING owner may do: read its own profile and computer, ask AIIT (which runs read-only checks on that computer
 * only), and open and follow its own help requests. Everything else answers 403, whatever the role says.
 */
export function pendingAllows(method: string, pathname: string): boolean {
  if (['/api/auth/me', '/api/auth/logout', '/api/auth/language'].includes(pathname)) return true;
  if (pathname === '/api/ai/ask') return method === 'POST';
  if (method === 'GET' && ['/api/device-health', '/api/device-health/summary', '/api/device-health/incidents', '/api/catalog', '/api/kb',
    '/api/notifications', '/api/analytics/summary', '/api/assets', '/api/sla/status'].includes(pathname)) return true;
  if (pathname === '/api/tickets') return method === 'GET' || method === 'POST';
  // A request's own page, comments, attachments and confirmation; the ticket routes keep their usual requester checks.
  if (/^\/api\/tickets\/[^/]+$/.test(pathname)) return method === 'GET';
  if (/^\/api\/tickets\/[^/]+\/(?:comments|attachments|transition)$/.test(pathname)) return method === 'GET' || method === 'POST';
  return false;
}

export const assignDeviceSchema = z.strictObject({
  displayName: z.string().trim().min(1).max(120),
  sbuCode: z.string().trim().min(1).max(64),
  roleName: z.enum(ASSIGNABLE_ROLES),
});

export function deviceAdminView(device: ManagedDevice, users: readonly User[]) {
  const owner = users.find(user => user.id === device.assignedUserId);
  const capabilities = device.capabilities as unknown as Record<string, unknown>;
  return {
    deviceId: device.id, hostname: device.hostname, platform: device.platform,
    hardwareModel: typeof capabilities.hardwareModel === 'string' ? capabilities.hardwareModel : null,
    osName: typeof capabilities.osName === 'string' ? capabilities.osName : device.osVersion,
    approvalStatus: device.approvalStatus ?? 'APPROVED',
    lastSeenAt: device.lastHeartbeatAt,
    ownerUserId: owner?.id ?? null, ownerDisplayName: owner?.displayName ?? null, ownerRole: owner?.roleName ?? null,
    sbuCode: owner?.sbuCode ?? null, enrolledAt: device.enrolledAt,
  };
}

/**
 * The CTO names a computer's owner, places it in a business unit and gives it a role; the computer is APPROVED. An owner
 * with help requests or equipment keeps the business unit they belong to. A change
 * of role or business unit ends the owner's open sessions (PostgreSQL: the identity trigger), so the next AIIT open
 * starts a session with the new rights. The last active CTO keeps the CTO role.
 */
export function assignDevice(state: DatabaseState, deviceId: string, input: z.infer<typeof assignDeviceSchema>) {
  const device = (state.managedDevices ?? []).find(item => item.id === deviceId);
  if (!device || device.status === 'REVOKED') throw new UserAdminError(404, 'DEVICE_NOT_FOUND', 'No connected computer has that id.');
  const owner = state.users.find(user => user.id === device.assignedUserId && user.isActive);
  if (!owner) throw new UserAdminError(409, 'DEVICE_OWNER_UNAVAILABLE', 'This computer has no active owner. Revoke it and connect it again.');
  if (owner.roleName === 'SYSTEM_SERVICE') throw new UserAdminError(403, 'FORBIDDEN', 'System service accounts cannot be changed.');
  const sbu = state.sbus.find(item => item.code === input.sbuCode);
  if (!sbu) throw new UserAdminError(400, 'UNKNOWN_BUSINESS_UNIT', 'Choose a business unit from the list.');
  const before = { displayName: owner.displayName, roleName: owner.roleName, sbuCode: owner.sbuCode, approvalStatus: device.approvalStatus ?? 'APPROVED' };
  // Help requests and equipment stay in the business unit they were filed in (the database ties them to it).
  if (owner.sbuId !== sbu.id && (state.tickets.some(ticket => ticket.requesterId === owner.id) || state.assets.some(asset => asset.assignedUserId === owner.id))) {
    throw new UserAdminError(409, 'OWNER_HAS_RECORDS', `${owner.displayName} already has help requests or equipment in ${owner.sbuCode}, so the business unit stays ${owner.sbuCode}. Choose ${owner.sbuCode} to approve this computer.`);
  }
  // Checked first: the last CTO cannot be moved out by this either.
  const { fromRole } = changeUserRole(state, owner.id, { roleName: input.roleName });
  const now = new Date().toISOString();
  if (owner.sbuId !== sbu.id) {
    owner.sbuId = sbu.id; owner.sbuCode = sbu.code;
    state.authSessions = (state.authSessions || []).filter(session => session.userId !== owner.id);
    // The owner's computers move with the owner, so each still opens AIIT as its owner.
    for (const item of state.managedDevices ?? []) if (item.assignedUserId === owner.id && item.status !== 'REVOKED') { item.sbuId = sbu.id; item.updatedAt = now; }
  }
  owner.displayName = input.displayName;
  delete owner.autoJoinPending;
  owner.updatedAt = now;
  device.approvalStatus = 'APPROVED';
  device.updatedAt = now;
  return { device, owner, before, fromRole };
}
