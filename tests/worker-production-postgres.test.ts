import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PrismaClient } from '@prisma/client';
import { storageMode } from '../apps/api/src/postgres-runtime.ts';
import { NotificationWorker } from '../apps/worker/src/notification-worker.ts';
import { connectWorkerPostgres } from '../apps/worker/src/postgres-config.ts';

const db = 'postgresql://worker:synthetic-fixture@10.20.30.40:5432/aiit';
const tls = 'sslmode=require&sslaccept=strict';
const production = { NODE_ENV: 'production', STORAGE_MODE: 'postgres', MAIL_PROVIDER: 'disabled', DATABASE_URL: `${db}?${tls}` };

test('production worker connects only with validated TLS PostgreSQL configuration and preserves the API guard', async () => {
  const connected: string[] = [];
  const client = {} as PrismaClient;
  const connect = async (url: URL) => { connected.push(url.href); return client; };
  assert.equal(await connectWorkerPostgres(production, connect), client);
  const named = 'postgresql://worker:synthetic-fixture@postgres.internal/aiit?sslmode=require&sslaccept=strict&sslcert=/run/certs/db-ca.pem';
  assert.equal(await connectWorkerPostgres({ ...production, DATABASE_URL: named, AIIT_WORKER_POSTGRES_ALLOWED_HOST: 'postgres.internal' }, connect), client);
  assert.deepEqual(connected, [production.DATABASE_URL, named]);

  const failures: Array<[NodeJS.ProcessEnv, RegExp]> = [
    [{ STORAGE_MODE: 'json' }, /POSTGRES_OPT_IN_REQUIRED/],
    [{ STORAGE_MODE: 'mock' }, /POSTGRES_OPT_IN_REQUIRED/],
    [{ MAIL_PROVIDER: 'mock' }, /WORKER_PRODUCTION_REQUIRES_DISABLED_MAIL/],
    [{ MAIL_PROVIDER: 'smtp' }, /WORKER_PRODUCTION_REQUIRES_DISABLED_MAIL/],
    [{ DATABASE_URL: '' }, /INVALID_PRODUCTION_POSTGRES_URL/],
    [{ DATABASE_URL: db.replace('worker:synthetic-fixture', 'worker') + '?' + tls }, /INVALID_PRODUCTION_POSTGRES_URL/],
    [{ DATABASE_URL: db }, /PRODUCTION_POSTGRES_TLS_REQUIRED/],
    [{ DATABASE_URL: db + '?sslmode=require' }, /PRODUCTION_POSTGRES_TLS_REQUIRED/],
    [{ DATABASE_URL: db + '?sslmode=prefer&sslaccept=strict' }, /PRODUCTION_POSTGRES_OPTIONS_DENIED/],
    [{ DATABASE_URL: db + '?sslmode=require&sslaccept=accept_invalid_certs' }, /PRODUCTION_POSTGRES_OPTIONS_DENIED/],
    [{ DATABASE_URL: db + '?' + tls + '&sslmode=disable' }, /PRODUCTION_POSTGRES_OPTIONS_DENIED/],
    [{ DATABASE_URL: db + '?' + tls + '&host=/tmp' }, /PRODUCTION_POSTGRES_OPTIONS_DENIED/],
    [{ DATABASE_URL: db.replace('10.20.30.40', '203.0.113.5') + '?' + tls }, /PRODUCTION_POSTGRES_DESTINATION_DENIED/],
    [{ DATABASE_URL: named }, /PRODUCTION_POSTGRES_DESTINATION_DENIED/],
    [{ DATABASE_URL: db.replace('/aiit', '/aiit_test') + '?' + tls }, /PRODUCTION_POSTGRES_FIXTURE_DENIED/],
  ];
  for (const [overrides, code] of failures) {
    assert.throws(() => connectWorkerPostgres({ ...production, ...overrides }, connect), code);
  }
  assert.equal(connected.length, 2, 'rejected configurations must never reach the connector');
  assert.throws(() => storageMode(production), /POSTGRES_REQUIRES_DEVELOPMENT_OR_TEST/);
});

test('worker with mail disabled checks SLA and leaves notification delivery jobs unclaimed', async () => {
  let checked = 0;
  const client = {
    ticket: { findFirst: async () => { checked++; return null; } },
  } as unknown as PrismaClient;
  assert.equal(await new NotificationWorker(client).runOnce(), false);
  assert.equal(checked, 1);
});
