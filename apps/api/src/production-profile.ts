import { lstatSync, mkdirSync, rmdirSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { authenticatedForwarders, configuredOrigin } from '../../../packages/shared/src/ingress.ts';
import { readEnterpriseSettings } from './enterprise-auth.ts';

export function productionDatabaseUrl(env: NodeJS.ProcessEnv) {
  const url = URL.parse(env.DATABASE_URL ?? '');
  if (!url || url.protocol !== 'postgresql:' || !url.username || !url.password ||
      !/^\/[a-zA-Z0-9_]+$/.test(url.pathname) || url.hash ||
      !/^[a-z0-9][a-z0-9.-]*$/i.test(url.hostname)) throw new Error('PRODUCTION_DATABASE_CONFIG_INVALID');
  const allowed = new Set(['sslmode', 'sslaccept', 'sslcert', 'connect_timeout', 'connection_limit', 'pool_timeout']);
  for (const [key] of url.searchParams) {
    if (!allowed.delete(key)) throw new Error('PRODUCTION_DATABASE_CONFIG_INVALID');
  }
  const params = url.searchParams;
  if (params.get('sslmode') !== 'require' || params.get('sslaccept') !== 'strict' ||
      !isAbsolute(params.get('sslcert') ?? '')) throw new Error('PRODUCTION_DATABASE_TLS_REQUIRED');
  for (const [key, maximum] of [['connect_timeout', 10], ['pool_timeout', 30], ['connection_limit', 16]] as const) {
    if (!/^[1-9][0-9]?$/.test(params.get(key) ?? '') || Number(params.get(key)) > maximum) {
      throw new Error('PRODUCTION_DATABASE_BOUNDS_REQUIRED');
    }
  }
  return url;
}

export function validateProductionProfile(env: NodeJS.ProcessEnv) {
  if (env.AIIT_PRODUCTION_PROFILE !== 'single-host-v1') throw new Error('POSTGRES_REQUIRES_DEVELOPMENT_OR_TEST');
  readEnterpriseSettings(env);
  const origin = configuredOrigin(env.APP_PUBLIC_URL);
  if (!origin?.startsWith('https://') || origin !== configuredOrigin(env.API_PUBLIC_ORIGIN) ||
      env.API_TRUSTED_PROXY_IPS !== '127.0.0.1' || env.WEB_TRUSTED_PROXY_IPS !== '127.0.0.1' ||
      !authenticatedForwarders(env.API_TRUSTED_PROXY_IPS, env.API_PROXY_TOKEN).enabled ||
      !authenticatedForwarders(env.WEB_TRUSTED_PROXY_IPS, env.WEB_PROXY_TOKEN).enabled ||
      env.WEB_API_PROXY_TOKEN !== env.API_PROXY_TOKEN || env.WEB_PROXY_TOKEN === env.API_PROXY_TOKEN) {
    throw new Error('PRODUCTION_INGRESS_CONFIG_INVALID');
  }
  if (env.MAIL_PROVIDER !== 'disabled' || (env.MAIL_ENABLED && env.MAIL_ENABLED !== 'false') ||
      Object.keys(env).some(key => key.startsWith('AIIT_REHEARSAL_SMTP_') && env[key])) {
    throw new Error('PRODUCTION_EXTERNAL_MAIL_MUST_BE_DISABLED');
  }
  if (env.NODE_TLS_REJECT_UNAUTHORIZED === '0' || env.OIDC_ALLOW_INSECURE_LOOPBACK === 'true' ||
      env.AIIT_GEMINI_ENABLED === '1' || env.AIIT_REPAIR_POLICY_FILE || env.AIIT_HIGH_SEVERITY_REPAIR_ALLOWLIST ||
      env.AIIT_CROSS_UNIT_REPAIR_APPROVERS ||
      (env.AI_PROVIDER && env.AI_PROVIDER !== 'deterministic') ||
      Object.keys(env).some(key => key.startsWith('AIIT_SOCC_') && !['', '0'].includes(env[key] ?? '')) ||
      !/^[a-zA-Z0-9_-]{43,128}$/.test(env.TERMINAL_SIGNING_SECRET ?? '')) {
    throw new Error('PRODUCTION_UNSUPPORTED_SECURITY_CONFIG');
  }
  const dir = env.AIIT_RUNTIME_DIR ?? '';
  const stat = isAbsolute(dir) ? lstatSync(dir, { throwIfNoEntry: false }) : undefined;
  if (!stat?.isDirectory() || (stat.mode & 0o077) !== 0 || stat.uid !== process.getuid?.()) {
    throw new Error('PRODUCTION_PRIVATE_RUNTIME_DIRECTORY_REQUIRED');
  }
  return productionDatabaseUrl(env);
}

export function acquireProductionProcess(role: 'api' | 'worker') {
  if (process.env.NODE_ENV !== 'production') return () => {};
  const lock = join(process.env.AIIT_RUNTIME_DIR!, role + '.lock');
  try { mkdirSync(lock, { mode: 0o700 }); }
  catch { throw new Error('PRODUCTION_PROCESS_LOCK_UNAVAILABLE'); }
  return () => rmdirSync(lock);
}
