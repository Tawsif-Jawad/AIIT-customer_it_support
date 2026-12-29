import type { SyntheticMailboxFixture } from '../../../packages/shared/src/synthetic-mailbox.ts';
import type { SyntheticUnlockFixture } from '../../../packages/shared/src/synthetic-unlock.ts';
import type { SyntheticNetworkFixture } from '../../../packages/shared/src/synthetic-network.ts';
import { readdirSync } from 'node:fs';
import { AutomationRepository } from './automation-repository.ts';
import type { PrismaClient } from '@prisma/client';
import { disposablePostgresUrl } from '../../../packages/shared/src/isolation.ts';
import { validateProductionProfile } from './production-profile.ts';
import { createServer } from './app.ts';

export async function createPostgresApiServer(client: PrismaClient, fixture?: SyntheticNetworkFixture, unlockFixture?: SyntheticUnlockFixture, mailboxFixture?: SyntheticMailboxFixture, recoveryOnly = false) {
  const { PostgresRequestStore } = await import('./postgres-store.ts');
  const { PostgresAuthenticationRepository } = await import('./postgres-auth.ts');
  const { postgresAbuseCounter, postgresLoginFlows } = await import('./postgres-abuse.ts');
  if (fixture && process.env.NODE_ENV !== 'test') throw new Error('AUTOMATION_REQUIRES_SYNTHETIC_HARNESS');
  const repository = fixture ? new AutomationRepository(client, fixture, unlockFixture, mailboxFixture, recoveryOnly) : undefined;
  const store = new PostgresRequestStore(client, repository);
  const app = createServer(() => store, new PostgresAuthenticationRepository(() => store.transactionClient), await postgresAbuseCounter(client), postgresLoginFlows(client), repository && {
    repository, transaction: () => store.transactionClient, admit: input => store.queueAutomationAdmission(input),
  });
  await app.prepareAuthentication();
  // Reconcile any stranded RUNNING/DISPATCHED/VERIFYING terminal jobs in PostgreSQL across server restarts without auto-replaying repairs
  await client.terminalExecutionJob.updateMany({
    where: { status: { in: ['DISPATCHED', 'RUNNING', 'VERIFYING'] } },
    data: {
      status: 'INTERRUPTED_NEEDS_REVIEW',
      finishedAt: new Date(),
      rollbackStatus: 'NOT_REVERSIBLE',
      rollbackNotes: 'PostgreSQL API restarted while job was in-flight; automatic replay suppressed for safety.',
    },
  });
  return app;
}

export function storageMode(env = process.env): 'json' | 'postgres' {
  const mode = env.STORAGE_MODE;
  if (!mode || mode === 'auto' || mode === 'json') {
    if (env.NODE_ENV === 'production') throw new Error('PRODUCTION_REQUIRES_SUPPORTED_DURABLE_STORAGE');
    return 'json';
  }
  if (mode !== 'postgres') throw new Error('INVALID_STORAGE_MODE');
  if (env.NODE_ENV === 'production') {
    validateProductionProfile(env);
    return 'postgres';
  }
  if (env.NODE_ENV !== 'test' && env.NODE_ENV !== 'development') {
    throw new Error('POSTGRES_REQUIRES_DEVELOPMENT_OR_TEST');
  }
  return 'postgres';
}

export async function connectPostgres(env = process.env): Promise<PrismaClient> {
  if (storageMode(env) !== 'postgres') throw new Error('POSTGRES_OPT_IN_REQUIRED');
  const production = env.NODE_ENV === 'production';
  if (!production && env.MAIL_PROVIDER && env.MAIL_PROVIDER !== 'mock') throw new Error('MOCK_MAIL_REQUIRED');
  const url = URL.parse(env.DATABASE_URL || '');
  if (!url) throw new Error('POSTGRES_DATABASE_URL_REQUIRED');
  if (!production) {
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.pathname.length < 2) {
      throw new Error('INVALID_POSTGRES_DATABASE_URL');
    }
    if (!disposablePostgresUrl(url)) throw new Error('POSTGRES_DESTINATION_DENIED');
  }
  const { PrismaClient } = await import('@prisma/client');
  const client = new PrismaClient({ datasourceUrl: url.href });
  try {
    if (production) {
      const [security] = await client.$queryRaw<{ secure: boolean }[]>`
        SELECT COALESCE((SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()), false)
          AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
          AND NOT has_schema_privilege(current_user, 'public', 'CREATE')
          AND NOT has_table_privilege(current_user, '"AuditLog"', 'UPDATE, DELETE, TRUNCATE')
          AND NOT has_table_privilege(current_user, '_prisma_migrations', 'INSERT, UPDATE, DELETE, TRUNCATE')
          AND NOT pg_has_role(current_user, (SELECT relowner FROM pg_class WHERE oid = '"Ticket"'::regclass), 'MEMBER')
          AS secure FROM pg_roles WHERE rolname = current_user`;
      if (!security?.secure) throw new Error('PRODUCTION_DATABASE_ROLE_OR_TLS_DENIED');
      const expected = readdirSync(new URL('../prisma/migrations/', import.meta.url), { withFileTypes: true })
        .filter(item => item.isDirectory()).map(item => item.name).sort();
      const migrations = await client.$queryRaw<{ migration_name: string; complete: boolean }[]>`
        SELECT migration_name, finished_at IS NOT NULL AS complete FROM "_prisma_migrations"
        WHERE rolled_back_at IS NULL ORDER BY migration_name`;
      if (migrations.length !== expected.length ||
          migrations.some((row, index) => !row.complete || row.migration_name !== expected[index])) {
        throw new Error('PRODUCTION_DATABASE_MIGRATIONS_REQUIRED');
      }
    }
    await client.$queryRaw`SELECT 1 FROM "AuthSession" WHERE kind IS NOT NULL LIMIT 1`;
    await client.$queryRaw`SELECT 1 FROM "NotificationJob" LIMIT 1`;
    const [guard] = await client.$queryRaw<{ enabled: boolean }[]>`
      SELECT EXISTS (
        SELECT 1 FROM pg_trigger
        WHERE tgrelid = '"User"'::regclass
          AND tgname = 'revoke_changed_identity_sessions'
          AND tgenabled IN ('O', 'A')
      ) AND EXISTS (
        SELECT 1 FROM pg_trigger
        WHERE tgrelid = '"Ticket"'::regclass
          AND tgname = 'advance_ticket_floor'
          AND tgenabled IN ('O', 'A')
      ) AS enabled`;
    if (!guard?.enabled) throw new Error('POSTGRES_RUNTIME_GUARDS_REQUIRED');
    await client.ticketCounter.findUniqueOrThrow({ where: { id: 'tickets' } });
    await client.$queryRaw`SELECT 1 FROM "AbuseBucket" LIMIT 1`;
    await client.$queryRaw`SELECT 1 FROM "OidcLoginFlow" LIMIT 1`;
    return client;
  } catch (error) {
    await client.$disconnect();
    if (error instanceof Error && ['PRODUCTION_DATABASE_ROLE_OR_TLS_DENIED', 'PRODUCTION_DATABASE_MIGRATIONS_REQUIRED'].includes(error.message)) throw error;
    throw new Error('POSTGRES_UNAVAILABLE_OR_SCHEMA_NOT_READY');
  }
}
