/**
 * Local preview with real Gemini: loads .env, then starts the API and the web app.
 *
 *   npm run dev:live      (API on API_PORT or 4000, web on WEB_PORT or 3000)
 *
 * Defaults (shell or .env values win): NODE_ENV=development, AUTH_MODE=dev_oidc, MAIL_PROVIDER=mock,
 * AIIT_AI_PROVIDER=gemini-with-fallback. Refuses NODE_ENV=test; scripts/e2e-server.ts stays the
 * isolated Playwright harness. The API key is never printed.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';

if (process.env.NODE_ENV === 'test') { console.error('dev:live is for local preview; use scripts/e2e-server.ts for tests.'); process.exit(1); }
if (fs.existsSync('.env')) process.loadEnvFile('.env');
const env: NodeJS.ProcessEnv = {
  ...process.env,
  NODE_ENV: process.env.NODE_ENV || 'development',
  AUTH_MODE: process.env.AUTH_MODE || 'dev_oidc',
  MAIL_PROVIDER: process.env.MAIL_PROVIDER || 'mock',
  AIIT_AI_PROVIDER: process.env.AIIT_AI_PROVIDER || 'gemini-with-fallback',
  API_PORT: process.env.API_PORT || '4000',
  WEB_PORT: process.env.WEB_PORT || '3000',
};
const localApi = `http://127.0.0.1:${env.API_PORT}`;
env.NEXT_PUBLIC_API_URL ||= localApi;
// The API process binds IPv4 loopback. Normalize only unadorned aliases for that exact local port.
try {
  const configured = new URL(env.NEXT_PUBLIC_API_URL);
  if (['localhost', '[::1]'].includes(configured.hostname) &&
      configured.protocol === 'http:' && configured.port === env.API_PORT && configured.pathname === '/' &&
      !configured.username && !configured.password && !configured.search && !configured.hash) {
    env.NEXT_PUBLIC_API_URL = localApi;
  }
} catch { /* the web server applies its existing destination validation */ }
console.log(JSON.stringify({ event: 'DEV_LIVE_STARTING', aiProvider: env.AIIT_AI_PROVIDER, geminiKey: env.GEMINI_API_KEY ? 'present' : 'MISSING',
  model: env.AIIT_GEMINI_MODEL ?? 'default', pinnedVersion: env.AIIT_GEMINI_MODEL_VERSION ? 'set' : 'MISSING',
  web: `http://127.0.0.1:${env.WEB_PORT}/app`, apiPort: Number(env.API_PORT) }));

const children: ChildProcess[] = [
  spawn(process.execPath, ['apps/api/src/main.ts'], { env, stdio: 'inherit' }),
  spawn(process.execPath, ['apps/web/src/server.ts'], { env, stdio: 'inherit' }),
];
const stop = () => { for (const child of children) if (child.exitCode === null) child.kill('SIGTERM'); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const child of children) child.on('exit', code => { if (code) { process.exitCode = code; stop(); } });
