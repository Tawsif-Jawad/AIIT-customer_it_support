/**
 * Loads `.env` from the working directory at startup, outside automated tests only.
 * Shell variables always win (process.loadEnvFile never overrides them). Skipped when NODE_ENV=test
 * or AIIT_SKIP_DOTENV=1, so test and e2e processes never pick up a real GEMINI_API_KEY.
 */
import fs from 'node:fs';
import path from 'node:path';

export function loadDotEnv(env: NodeJS.ProcessEnv = process.env, file = path.resolve('.env')): boolean {
  if (env.NODE_ENV === 'test' || env.AIIT_SKIP_DOTENV === '1' || !fs.existsSync(file)) return false;
  process.loadEnvFile(file);
  return true;
}

if (loadDotEnv()) console.log(JSON.stringify({ event: 'DOTENV_LOADED', file: '.env' }));
