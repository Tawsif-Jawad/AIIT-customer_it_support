/** PostgreSQL parity with the JSON store: every stored field has a column, and production connects only to a verified destination. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Prisma, type PrismaClient } from '@prisma/client';
import { connectPostgres, connectPostgresWithRuntimeChecks, storageMode } from '../apps/api/src/postgres-runtime.ts';
import { recordFields } from '../apps/api/src/persistence-schema.ts';
import { disposablePostgres, postgresBinaries } from './support/disposable-postgres.ts';

const models: Record<string, string> = {
  sbus: 'SBU', roles: 'Role', users: 'User', serviceCategories: 'ServiceCategory', tickets: 'Ticket', ticketEvents: 'TicketEvent',
  ticketComments: 'TicketComment', ticketAttachments: 'TicketAttachment', assets: 'Asset', approvals: 'Approval', notifications: 'Notification',
  aiActionLogs: 'AIActionLog', auditLogs: 'AuditLog', knowledgeArticles: 'KnowledgeArticle', authSessions: 'AuthSession', managedDevices: 'ManagedDevice',
  deviceEnrollmentTokens: 'DeviceEnrollmentToken', terminalExecutionJobs: 'TerminalExecutionJob', terminalAutonomousAuthorizations: 'TerminalAutonomousAuthorization',
  terminalPolicy: 'TerminalSystemPolicyState',
};
/** Read through the foreign keys instead of being stored twice. */
const derived: Record<string, string[]> = { users: ['roleName', 'sbuCode'] };

test('every field the JSON store validates has a PostgreSQL column', () => {
  const fields = recordFields();
  assert.deepEqual(Object.keys(fields).sort(), Object.keys(models).sort(), 'a new JSON collection needs a table and a line here');
  for (const [collection, names] of Object.entries(fields)) {
    const model = Prisma.dmmf.datamodel.models.find(item => item.name === models[collection]);
    assert.ok(model, `${collection} has a table`);
    assert.ok(names.length > 3, `${collection} fields were read`);
    const columns = new Set(model.fields.filter(field => field.kind !== 'object').map(field => field.name));
    assert.deepEqual(names.filter(name => !columns.has(name) && !derived[collection]?.includes(name)), [], `${collection} → ${model.name}`);
  }
});

test('the API uses PostgreSQL in production only over verified TLS to an allowed private destination', async () => {
  const tls = '?sslmode=require&sslaccept=strict', db = 'postgresql://aiit_app:synthetic-fixture@10.20.30.40:5432/aiit_prod';
  const production = { NODE_ENV: 'production', STORAGE_MODE: 'postgres', DATABASE_URL: db + tls };
  const connected: string[] = [], client = {} as PrismaClient;
  const connect = async (url: URL) => { connected.push(url.href); return client; };
  assert.equal(storageMode(production), 'postgres');
  assert.equal(storageMode({ NODE_ENV: 'production' }), 'json', 'PostgreSQL stays an explicit choice');
  for (const NODE_ENV of [undefined, '', 'staging']) assert.throws(() => storageMode({ ...production, NODE_ENV }), /POSTGRES_REQUIRES_NODE_ENV/);
  assert.equal(await connectPostgres(production, connect), client);
  const named = 'postgresql://aiit_app:synthetic-fixture@postgres:5432/aiit_prod' + tls;
  assert.equal(await connectPostgres({ ...production, DATABASE_URL: named, API_POSTGRES_ALLOWED_HOST: 'postgres' }, connect), client);
  assert.deepEqual(connected, [production.DATABASE_URL, named]);
  for (const [overrides, code] of [
    [{ DATABASE_URL: undefined }, /INVALID_PRODUCTION_POSTGRES_URL/],
    [{ DATABASE_URL: db }, /PRODUCTION_POSTGRES_TLS_REQUIRED/],
    [{ DATABASE_URL: db + '?sslmode=require&sslaccept=accept_invalid_certs' }, /PRODUCTION_POSTGRES_OPTIONS_DENIED/],
    [{ DATABASE_URL: named }, /PRODUCTION_POSTGRES_DESTINATION_DENIED/],
    [{ DATABASE_URL: db.replace('10.20.30.40', '203.0.113.5') + tls }, /PRODUCTION_POSTGRES_DESTINATION_DENIED/],
    [{ DATABASE_URL: db.replace('aiit_app', 'postgres') + tls }, /PRODUCTION_POSTGRES_FIXTURE_DENIED/],
    [{ DATABASE_URL: 'postgresql://aiit_test@127.0.0.1:5432/aiit_test' }, /INVALID_PRODUCTION_POSTGRES_URL/],
    // And outside production a real database is still refused.
    [{ NODE_ENV: 'development' }, /POSTGRES_DESTINATION_DENIED/],
  ] as [NodeJS.ProcessEnv, RegExp][]) {
    await assert.rejects(connectPostgres({ ...production, ...overrides }, connect), code);
  }
  assert.equal(connected.length, 2);
});

const skip = process.env.DB_REQUIRED !== 'true' && !postgresBinaries() ? 'PostgreSQL initdb unavailable' : false;
test('startup refuses a database that lacks the newest migrations', { skip, timeout: 60000 }, async t => {
  const cluster = await disposablePostgres();
  t.after(() => cluster.close());
  const start = async () => { const client = await connectPostgresWithRuntimeChecks(new URL(cluster.url)); await client.$disconnect(); };
  await start();
  for (const [remove, restore] of [
    ['ALTER TABLE "ManagedDevice" DISABLE TRIGGER revoke_device_launch_sessions', 'ALTER TABLE "ManagedDevice" ENABLE TRIGGER revoke_device_launch_sessions'],
    ['ALTER TABLE "User" RENAME COLUMN "autoJoinPending" TO removed', 'ALTER TABLE "User" RENAME COLUMN removed TO "autoJoinPending"'],
    ['ALTER TABLE "InfraOperation" RENAME TO removed', 'ALTER TABLE removed RENAME TO "InfraOperation"'],
  ]) {
    cluster.sql(remove);
    await assert.rejects(start(), /POSTGRES_UNAVAILABLE_OR_SCHEMA_NOT_READY/, remove);
    cluster.sql(restore);
  }
  await start();
});
