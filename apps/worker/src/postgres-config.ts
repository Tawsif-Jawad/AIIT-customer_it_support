import { connectPostgres, connectPostgresWithRuntimeChecks } from '../../api/src/postgres-runtime.ts';
import { productionPostgresUrl } from '../../api/src/production-postgres.ts';

function workerPostgresUrl(env: NodeJS.ProcessEnv): URL {
  if (env.STORAGE_MODE !== 'postgres') throw new Error('POSTGRES_OPT_IN_REQUIRED');
  if (env.MAIL_PROVIDER !== undefined && env.MAIL_PROVIDER !== 'disabled') {
    throw new Error('WORKER_PRODUCTION_REQUIRES_DISABLED_MAIL');
  }
  return productionPostgresUrl(env.DATABASE_URL, env.AIIT_WORKER_POSTGRES_ALLOWED_HOST);
}

export function connectWorkerPostgres(env = process.env, connect = connectPostgresWithRuntimeChecks) {
  return env.NODE_ENV === 'production' ? connect(workerPostgresUrl(env)) : connectPostgres(env);
}
