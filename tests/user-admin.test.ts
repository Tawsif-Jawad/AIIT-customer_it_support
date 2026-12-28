/**
 * CTO-only user and role management, and the sign-in picker filter. The management scenario runs on the
 * JSON store and on a disposable PostgreSQL cluster.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApiServer } from '../apps/api/src/app.ts';
import { connectPostgres, createPostgresApiServer } from '../apps/api/src/postgres-runtime.ts';
import { importJsonSnapshot } from '../scripts/json-import.ts';
import { disposablePostgres, postgresBinaries, runtimeFixture } from './support/disposable-postgres.ts';

type App = { inject(o: { method: string; url: string; token?: string; body?: unknown }): Promise<{ status: number; data: any }> };

function temporaryApp(t: { after(fn: () => void): void }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-users-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'db.json');
  return { app: createApiServer(file), file };
}

const login = async (app: App, email: string) => {
  const result = await app.inject({ method: 'POST', url: '/api/auth/login', body: { email } });
  assert.equal(result.status, 200, email);
  return result.data.token as string;
};

async function scenario(app: App) {
  const cto = await login(app, 'cto@example.test');
  const list = async () => (await app.inject({ method: 'GET', url: '/api/admin/users', token: cto })).data;
  const changeRole = (id: string, body: unknown, token = cto) => app.inject({ method: 'PATCH', url: `/api/admin/users/${id}/role`, token, body });
  const add = (body: unknown, token = cto) => app.inject({ method: 'POST', url: '/api/admin/users', token, body });
  const person = { email: 'New.Person@Office.Example', displayName: 'New Person', sbuCode: 'SBU-FIN', roleName: 'EMPLOYEE' };

  const initial = await list();
  const byEmail = (email: string) => initial.items.find((user: { email: string }) => user.email === email);
  const ctoId = byEmail('cto@example.test').id as string;
  assert.deepEqual(Object.keys(byEmail('it@example.test')).sort(), ['displayName', 'email', 'id', 'isActive', 'roleName', 'sbuCode', 'sbuId']);

  // Every other role is refused on every route, including raising its own role.
  assert.equal((await app.inject({ method: 'GET', url: '/api/admin/users' })).status, 401);
  for (const email of ['employee@example.test', 'customer@example.test', 'it@example.test']) {
    const token = await login(app, email);
    for (const result of [
      await app.inject({ method: 'GET', url: '/api/admin/users', token }),
      await changeRole(byEmail(email).id, { roleName: 'CTO' }, token),
      await add(person, token),
    ]) assert.deepEqual([result.status, result.data.error.code], [403, 'FORBIDDEN'], email);
  }
  assert.deepEqual(await list(), initial, 'refused requests change nothing');

  // Validation and the last-CTO guard.
  for (const body of [{}, { roleName: 'SYSTEM_SERVICE' }, { roleName: 'CUSTOMER' }, { roleName: 'CTO', isActive: false }, { roleName: 'CTO', reason: 'x'.repeat(501) }]) {
    assert.equal((await changeRole(ctoId, body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await changeRole('no-such-user', { roleName: 'CTO' })).status, 404);
  const last = await changeRole(ctoId, { roleName: 'EMPLOYEE' });
  assert.deepEqual([last.status, last.data.error.code], [409, 'LAST_CTO_PROTECTED']);

  // Add a user; the email is normalised and unique whatever its case.
  const created = await add(person);
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const id = created.data.user.id as string;
  assert.deepEqual([created.data.user.email, created.data.user.sbuCode, created.data.user.roleName], ['new.person@office.example', 'SBU-FIN', 'EMPLOYEE']);
  assert.deepEqual([(await add({ ...person, email: 'NEW.PERSON@office.example' })).status], [409]);
  assert.equal((await add({ ...person, email: 'not-an-email' })).status, 400);
  assert.equal((await add({ ...person, email: 'b@office.example', sbuCode: 'NOPE' })).status, 400);
  assert.equal((await add({ ...person, email: 'b@office.example', roleName: 'SYSTEM_SERVICE' })).status, 400);
  assert.ok((await app.inject({ method: 'GET', url: '/api/auth/identities' })).data.identities.some((user: { id: string }) => user.id === id), 'offered as a device assignee');

  // A role change applies at once, and the old session ends.
  const oldSession = await login(app, 'new.person@office.example');
  const promoted = await changeRole(id, { roleName: 'IT_ADMIN', reason: 'Joined the IT team' });
  assert.deepEqual([promoted.status, promoted.data.changed, promoted.data.user.roleName], [200, true, 'IT_ADMIN']);
  assert.equal((await app.inject({ method: 'GET', url: '/api/auth/me', token: oldSession })).status, 401);
  const me = await app.inject({ method: 'GET', url: '/api/auth/me', token: await login(app, 'new.person@office.example') });
  assert.equal(me.data.user.roleName, 'IT_ADMIN');
  assert.ok(me.data.permissions.includes('ticket:assign'), 'roleId follows roleName');
  assert.equal((await changeRole(id, { roleName: 'IT_ADMIN' })).data.changed, false);

  // With a second CTO the first can be demoted; the remaining one is then protected.
  assert.equal((await changeRole(id, { roleName: 'CTO' })).data.activeCtoCount, 2);
  const second = await login(app, 'new.person@office.example');
  assert.equal((await changeRole(ctoId, { roleName: 'EMPLOYEE' }, second)).status, 200);
  assert.equal((await app.inject({ method: 'GET', url: '/api/admin/users', token: cto })).status, 401);
  assert.equal((await app.inject({ method: 'GET', url: '/api/admin/users', token: await login(app, 'cto@example.test') })).status, 403);
  assert.equal((await changeRole(id, { roleName: 'EMPLOYEE' }, second)).data.error.code, 'LAST_CTO_PROTECTED');

  // Audit: one entry for each change that happened, none for refused or unchanged requests.
  const audits = (await app.inject({ method: 'GET', url: '/api/audit-logs', token: second })).data.items.filter((row: { resource: string }) => row.resource === 'User');
  assert.deepEqual(audits.map((row: { action: string }) => row.action).sort(), ['USER_CREATED', 'USER_ROLE_CHANGED', 'USER_ROLE_CHANGED', 'USER_ROLE_CHANGED']);
  const entry = audits.find((row: { details: { toRole?: string } }) => row.details.toRole === 'IT_ADMIN');
  assert.deepEqual(entry.details, { targetEmail: 'new.person@office.example', fromRole: 'EMPLOYEE', toRole: 'IT_ADMIN', reason: 'Joined the IT team' });
  assert.deepEqual([entry.resourceId, entry.actorId, entry.actorRole], [id, ctoId, 'CTO']);
  return { id, ctoId };
}

test('only the CTO manages users and roles (JSON store)', async t => {
  const { app, file } = temporaryApp(t);
  const { id, ctoId } = await scenario(app);
  const saved = createApiServer(file).store.getState();
  const row = (userId: string) => saved.users.find(user => user.id === userId)!;
  assert.deepEqual([row(id).roleName, row(id).roleId, row(ctoId).roleName, row(ctoId).roleId], ['CTO', 'role-cto', 'EMPLOYEE', 'role-employee']);
});

test('SYSTEM_SERVICE accounts cannot be modified, and an inactive CTO does not count as a CTO', async t => {
  const { app } = temporaryApp(t);
  const state = app.store.getState();
  const cto = state.users.find(user => user.roleName === 'CTO')!;
  state.users.push(
    { ...cto, id: 'user-service', email: 'service@example.test', oidcSubject: 'service', roleId: 'role-system', roleName: 'SYSTEM_SERVICE' },
    { ...cto, id: 'user-former-cto', email: 'former@example.test', oidcSubject: 'former', isActive: false },
  );
  app.store.persist();
  const token = await login(app, cto.email);
  const change = (id: string) => app.inject({ method: 'PATCH', url: `/api/admin/users/${id}/role`, token, body: { roleName: 'EMPLOYEE' } });
  assert.equal((await change('user-service')).status, 403);
  assert.equal((await change(cto.id)).data.error.code, 'LAST_CTO_PROTECTED');
  assert.ok(!(await app.inject({ method: 'GET', url: '/api/admin/users', token })).data.items.some((user: { id: string }) => user.id === 'user-former-cto'));
});

test('the sign-in picker hides synthetic employees and customers outside NODE_ENV=test only', async t => {
  const { app } = temporaryApp(t);
  const state = app.store.getState();
  state.users.push({ ...state.users[0], id: 'user-real', email: 'real.person@office.example', displayName: 'Real Person', oidcSubject: 'real' });
  app.store.persist();
  const before = { NODE_ENV: process.env.NODE_ENV, AUTH_MODE: process.env.AUTH_MODE, flag: process.env.AIIT_INCLUDE_SYNTHETIC_IDENTITIES };
  const restore = (name: string, value?: string) => { if (value === undefined) delete process.env[name]; else process.env[name] = value; };
  t.after(() => { restore('NODE_ENV', before.NODE_ENV); restore('AUTH_MODE', before.AUTH_MODE); restore('AIIT_INCLUDE_SYNTHETIC_IDENTITIES', before.flag); });
  const emails = async () => (await app.inject({ method: 'GET', url: '/api/auth/identities' })).data.identities.map((user: { email: string }) => user.email);
  const everyone = state.users.map(user => user.email);

  process.env.AUTH_MODE = 'dev_oidc';
  delete process.env.AIIT_INCLUDE_SYNTHETIC_IDENTITIES;
  process.env.NODE_ENV = 'test';
  assert.deepEqual(await emails(), everyone);
  process.env.NODE_ENV = 'development';
  assert.deepEqual(await emails(), ['it@example.test', 'cto@example.test', 'real.person@office.example']);
  process.env.AIIT_INCLUDE_SYNTHETIC_IDENTITIES = '1';
  assert.deepEqual(await emails(), everyone);
});

const skip = process.env.DB_REQUIRED !== 'true' && !postgresBinaries() ? 'PostgreSQL initdb unavailable' : false;
test('only the CTO manages users and roles (PostgreSQL parity)', { skip, timeout: 180000 }, async t => {
  const cluster = await disposablePostgres();
  const client = await connectPostgres({ NODE_ENV: 'test', AUTH_MODE: 'dev_oidc', MAIL_PROVIDER: 'mock', STORAGE_MODE: 'postgres', DATABASE_URL: cluster.url });
  t.after(async () => { await client.$disconnect(); cluster.close(); });
  await importJsonSnapshot(client, runtimeFixture());
  const { id, ctoId } = await scenario(await createPostgresApiServer(client));
  const role = async (userId: string) => (await client.user.findUniqueOrThrow({ where: { id: userId }, include: { role: true } })).role.name;
  assert.deepEqual([await role(id), await role(ctoId)], ['CTO', 'EMPLOYEE']);
});
