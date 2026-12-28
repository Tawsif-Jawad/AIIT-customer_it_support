import type { SyntheticMailboxFixture } from '../../../packages/shared/src/synthetic-mailbox.ts';
import type { SyntheticUnlockFixture } from '../../../packages/shared/src/synthetic-unlock.ts';
import type { SyntheticNetworkFixture } from '../../../packages/shared/src/synthetic-network.ts';
import { AutomationRepository } from './automation-repository.ts';
import type { PrismaClient } from '@prisma/client';
import { productionPostgresUrl } from './production-postgres.ts';
import { disposablePostgresUrl } from '../../../packages/shared/src/isolation.ts';
import { createServer } from './app.ts';

export async function createPostgresApiServer(client: PrismaClient, fixture?: SyntheticNetworkFixture, unlockFixture?: SyntheticUnlockFixture, mailboxFixture?: SyntheticMailboxFixture, recoveryOnly = false,
  aiOptions?: Parameters<typeof createServer>[5]) {
  const { PostgresRequestStore } = await import('./postgres-store.ts');
  const { PostgresAuthenticationRepository } = await import('./postgres-auth.ts');
  const { postgresAbuseCounter, postgresLoginFlows } = await import('./postgres-abuse.ts');
  const { PostgresAIStateStore } = await import('./postgres-ai-state.ts');
  // Every replica shares AI cache, circuit breaker and daily budget through this database.
  const aiState = aiOptions?.aiState ?? new PostgresAIStateStore(client);
  const { PostgresInfraOperationRepository } = await import('./infra-ops.ts');
  // Tier 2 operation records are shared by every replica, so an approval on one replica sees a dry-run from another.
  const infra = aiOptions?.infra ?? { repository: new PostgresInfraOperationRepository(client) };
  try { await client.$queryRaw`SELECT epoch FROM "AIStateEpoch" WHERE id = 'knowledge'`; }
  catch { throw new Error('POSTGRES_UNAVAILABLE_OR_SCHEMA_NOT_READY'); }
  if (fixture && process.env.NODE_ENV !== 'test') throw new Error('AUTOMATION_REQUIRES_SYNTHETIC_HARNESS');
  const repository = fixture ? new AutomationRepository(client, fixture, unlockFixture, mailboxFixture, recoveryOnly) : undefined;
  const store = new PostgresRequestStore(client, repository);
  const app = createServer(() => store, new PostgresAuthenticationRepository(() => store.transactionClient), await postgresAbuseCounter(client), postgresLoginFlows(client), repository && {
    repository, transaction: () => store.transactionClient, admit: input => store.queueAutomationAdmission(input),
  }, { ...aiOptions, aiState, infra });
  // Reconcile any stranded RUNNING/DISPATCHED/VERIFYING terminal jobs in PostgreSQL across server restarts without auto-replaying repairs
  await client.terminalExecutionJob.updateMany({
    where: { status: { in: ['DISPATCHED', 'RUNNING', 'VERIFYING'] } },
    data: {
      status: 'INTERRUPTED_NEEDS_REVIEW',
      finishedAt: new Date(),
      rollbackStatus: 'NOT_REVERSIBLE',
      rollbackNotes: 'PostgreSQL API restarted while job was in-flight; automatic replay suppressed for safety.',
    },
  }).catch(() => {});
  return app;
}

export function storageMode(env = process.env): 'json' | 'postgres' {
  const mode = env.STORAGE_MODE;
  if (!mode || mode === 'auto' || mode === 'json') return 'json';
  if (mode !== 'postgres') throw new Error('INVALID_STORAGE_MODE');
  if (!['test', 'development', 'production'].includes(env.NODE_ENV ?? '')) {
    throw new Error('POSTGRES_REQUIRES_NODE_ENV');
  }
  return 'postgres';
}

export async function connectPostgres(env = process.env, connect = connectPostgresWithRuntimeChecks): Promise<PrismaClient> {
  if (storageMode(env) !== 'postgres') throw new Error('POSTGRES_OPT_IN_REQUIRED');
  // Production: verified TLS to a private destination only. Development and test: disposable local databases only.
  if (env.NODE_ENV === 'production') return connect(productionPostgresUrl(env.DATABASE_URL, env.API_POSTGRES_ALLOWED_HOST));
  if (env.MAIL_PROVIDER && env.MAIL_PROVIDER !== 'mock') throw new Error('MOCK_MAIL_REQUIRED');
  let url: URL;
  try { url = new URL(env.DATABASE_URL || ''); }
  catch { throw new Error('POSTGRES_DATABASE_URL_REQUIRED'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.pathname.length < 2) {
    throw new Error('INVALID_POSTGRES_DATABASE_URL');
  }
  if (!disposablePostgresUrl(url)) throw new Error('POSTGRES_DESTINATION_DENIED');
  return connect(url);
}

/** Connect after the caller validates its deployment-specific destination and credentials. */
export async function connectPostgresWithRuntimeChecks(url: URL): Promise<PrismaClient> {
  const { PrismaClient } = await import('@prisma/client');
  const client = new PrismaClient({ datasourceUrl: url.href });
  try {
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
      ) AND EXISTS (
        SELECT 1 FROM pg_trigger
        WHERE tgrelid = '"ManagedDevice"'::regclass
          AND tgname = 'revoke_device_launch_sessions'
          AND tgenabled IN ('O', 'A')
      ) AS enabled`;
    if (!guard?.enabled) throw new Error('POSTGRES_RUNTIME_GUARDS_REQUIRED');
    await client.ticketCounter.findUniqueOrThrow({ where: { id: 'tickets' } });
    await client.$queryRaw`SELECT 1 FROM "AbuseBucket" LIMIT 1`;
    await client.$queryRaw`SELECT 1 FROM "OidcLoginFlow" LIMIT 1`;
    // The newest migrations: without them sign-in from a device, auto-join and Server Ops fail later, one request at a time.
    await client.$queryRaw`SELECT s."activeDeviceId", u."autoJoinPending", d."approvalStatus" FROM "AuthSession" s, "User" u, "ManagedDevice" d LIMIT 0`;
    await client.$queryRaw`SELECT 1 FROM "InfraOperation" LIMIT 1`;
    return client;
  } catch {
    await client.$disconnect();
    throw new Error('POSTGRES_UNAVAILABLE_OR_SCHEMA_NOT_READY');
  }
}
