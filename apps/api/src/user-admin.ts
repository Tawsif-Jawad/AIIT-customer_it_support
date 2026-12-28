/**
 * CTO-only user access management and the development sign-in picker filter.
 *
 * Only the CTO may list users, add a user or change a role. Assignable roles are EMPLOYEE, IT_ADMIN
 * and CTO. SYSTEM_SERVICE accounts are never editable, and the last active CTO cannot be demoted.
 * A role change also ends the person's open sessions (PostgreSQL does this with the
 * revoke_changed_identity_sessions trigger; the JSON store does it here).
 */
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { User } from '../../../packages/shared/src/index.ts';
import type { DatabaseState } from './store.ts';

export const ASSIGNABLE_ROLES = ['EMPLOYEE', 'IT_ADMIN', 'CTO'] as const;
const roleName = z.enum(ASSIGNABLE_ROLES);

export const changeRoleSchema = z.strictObject({ roleName, reason: z.string().trim().max(500).optional() });
export const createUserSchema = z.strictObject({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  displayName: z.string().trim().min(1).max(120),
  sbuCode: z.string().trim().min(1).max(64),
  roleName,
});

export class UserAdminError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}

export const adminUserView = ({ id, email, displayName, roleName, sbuId, sbuCode, isActive }: User) =>
  ({ id, email, displayName, roleName, sbuId, sbuCode, isActive });

export const activeCtoCount = (users: readonly User[]) => users.filter(user => user.isActive && user.roleName === 'CTO').length;

function roleIdFor(state: DatabaseState, name: typeof ASSIGNABLE_ROLES[number]): string {
  const role = state.roles.find(item => item.name === name);
  if (!role) throw new UserAdminError(409, 'ROLE_NOT_CONFIGURED', `The ${name} role is not configured.`);
  return role.id;
}

export function changeUserRole(state: DatabaseState, userId: string, input: z.infer<typeof changeRoleSchema>) {
  const user = state.users.find(item => item.id === userId && item.isActive);
  if (!user) throw new UserAdminError(404, 'USER_NOT_FOUND', 'No active user has that id.');
  if (user.roleName === 'SYSTEM_SERVICE') throw new UserAdminError(403, 'FORBIDDEN', 'System service accounts cannot be changed.');
  const fromRole = user.roleName;
  if (fromRole === input.roleName) return { user, fromRole, changed: false };
  if (fromRole === 'CTO' && activeCtoCount(state.users) <= 1) {
    throw new UserAdminError(409, 'LAST_CTO_PROTECTED', 'This is the only active CTO. Give another user the CTO role first.');
  }
  user.roleId = roleIdFor(state, input.roleName);
  user.roleName = input.roleName;
  user.updatedAt = new Date().toISOString();
  state.authSessions = (state.authSessions || []).filter(session => session.userId !== user.id);
  return { user, fromRole, changed: true };
}

export function createUser(state: DatabaseState, input: z.infer<typeof createUserSchema>): User {
  if (state.users.some(user => user.email.toLowerCase() === input.email)) {
    throw new UserAdminError(409, 'EMAIL_ALREADY_EXISTS', 'A user with this email address already exists.');
  }
  const sbu = state.sbus.find(item => item.code === input.sbuCode);
  if (!sbu) throw new UserAdminError(400, 'UNKNOWN_BUSINESS_UNIT', 'Choose a business unit from the list.');
  const id = `user-${randomUUID()}`;
  const now = new Date().toISOString();
  const user: User = {
    id, email: input.email, displayName: input.displayName,
    // Placeholder: without an oidcIssuer this can never match an enterprise sign-in.
    oidcSubject: `unbound-${id}`,
    sbuId: sbu.id, sbuCode: sbu.code, roleId: roleIdFor(state, input.roleName), roleName: input.roleName,
    isActive: true, createdAt: now, updatedAt: now,
  };
  state.users.push(user);
  return user;
}

/**
 * Accounts offered by the development sign-in picker. Outside NODE_ENV=test the seeded demo employees and
 * customers are left out (example.test is a reserved domain, so no real person can have such an address).
 * Demo IT and CTO accounts stay, so an installation without a real CTO can still be administered.
 */
export function listedIdentities(users: readonly User[], env: NodeJS.ProcessEnv = process.env): User[] {
  if (env.NODE_ENV === 'test' || env.AIIT_INCLUDE_SYNTHETIC_IDENTITIES === '1') return [...users];
  return users.filter(user => !(['EMPLOYEE', 'CUSTOMER'].includes(user.roleName) && user.email.toLowerCase().endsWith('@example.test')));
}
