import { isIPv4 } from 'node:net';
import { connectPostgres, connectPostgresWithRuntimeChecks } from '../../api/src/postgres-runtime.ts';

function workerPostgresUrl(env: NodeJS.ProcessEnv): URL {
  if (env.STORAGE_MODE !== 'postgres') throw new Error('POSTGRES_OPT_IN_REQUIRED');
  if (env.MAIL_PROVIDER !== undefined && env.MAIL_PROVIDER !== 'disabled') {
    throw new Error('WORKER_PRODUCTION_REQUIRES_DISABLED_MAIL');
  }

  const raw = env.DATABASE_URL ?? '';
  const url = URL.parse(raw);
  if (!url || !['postgres:', 'postgresql:'].includes(url.protocol) || /[\u0000-\u0020\u007f]/.test(raw) || raw.includes('#') ||
      !url.username || !url.password || !/^\/[a-zA-Z][a-zA-Z0-9_]{0,62}$/.test(url.pathname)) {
    throw new Error('INVALID_PRODUCTION_POSTGRES_URL');
  }

  const host = url.hostname.toLowerCase();
  const [first, second] = host.split('.').map(Number);
  const privateIp = isIPv4(host) && (first === 10 || (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168));
  const allowedHost = env.AIIT_WORKER_POSTGRES_ALLOWED_HOST?.trim().toLowerCase();
  const internalName = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(host) && /[a-z]/.test(host) && host === allowedHost;
  if (!['127.0.0.1', '[::1]'].includes(host) && !privateIp && !internalName) {
    throw new Error('PRODUCTION_POSTGRES_DESTINATION_DENIED');
  }

  // Prisma 6 requires both flags. Its certificate check defaults to permissive.
  const options = new Map<string, RegExp>([
    ['sslmode', /^require$/], ['sslaccept', /^strict$/],
    ['sslcert', /^\/(?!\/)[^\0\r\n]+$/],
    ['schema', /^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/],
    ['connection_limit', /^[1-9][0-9]{0,2}$/], ['connect_timeout', /^[1-9][0-9]{0,2}$/],
  ]);
  for (const [key, value] of url.searchParams) {
    if (!options.get(key)?.test(value)) throw new Error('PRODUCTION_POSTGRES_OPTIONS_DENIED');
    options.delete(key);
  }
  if (options.has('sslmode') || options.has('sslaccept')) throw new Error('PRODUCTION_POSTGRES_TLS_REQUIRED');

  let username: string;
  try { username = decodeURIComponent(url.username).toLowerCase(); }
  catch { throw new Error('INVALID_PRODUCTION_POSTGRES_URL'); }
  if (username === 'postgres' || username === 'aiit_test' || /^\/aiit_test(?:_|$)/i.test(url.pathname)) {
    throw new Error('PRODUCTION_POSTGRES_FIXTURE_DENIED');
  }
  return url;
}

export function connectWorkerPostgres(env = process.env, connect = connectPostgresWithRuntimeChecks) {
  return env.NODE_ENV === 'production' ? connect(workerPostgresUrl(env)) : connectPostgres(env);
}
