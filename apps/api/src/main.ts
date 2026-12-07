import './load-env.ts';
import { createApiServer } from './app.ts';
import { aiProviderStatus, readAIRuntimeConfig } from '../../../packages/connectors/src/ai-runtime.ts';
import { connectPostgres, createPostgresApiServer, storageMode } from './postgres-runtime.ts';
import { integrationDiagnostics } from './integration-diagnostics.ts';

let client: Awaited<ReturnType<typeof connectPostgres>> | undefined;
try {
  const port = Number(process.env.API_PORT || 4000);
  const mode = storageMode();
  client = mode === 'postgres' ? await connectPostgres() : undefined;
  const app = client ? await createPostgresApiServer(client) : createApiServer();

  app.server.once('error', () => {
    console.error(JSON.stringify({ event: 'API_LISTEN_FAILED', storageMode: mode }));
    process.exitCode = 1;
    void client?.$disconnect();
  });
  const localAvailable = await app.aiRuntime.checkLocalModel?.();
  const aiMode = aiProviderStatus(readAIRuntimeConfig(), process.env, localAvailable);
  console.log(JSON.stringify({ event: 'AI_PROVIDER_STATUS', aiProviderMode: aiMode }));
  if (aiMode === 'fallback-missing-key' || aiMode === 'fallback-misconfigured') {
    console.warn(JSON.stringify({ event: 'AI_PROVIDER_NOT_LIVE', aiProviderMode: aiMode,
      hint: aiMode === 'fallback-missing-key'
        ? 'GEMINI_API_KEY is missing: Ask AIIT is answering with the offline deterministic fallback, NOT live Gemini.'
        : 'Gemini settings are invalid (check AIIT_GEMINI_MODEL and AIIT_GEMINI_MODEL_VERSION): answers use the offline fallback, NOT live Gemini.' }));
    console.warn('\n*** WARNING: AIIT is NOT using live Gemini (' + aiMode + '). See /api/health aiProviderMode. ***\n');
  }
  // Non-blocking: explain why sign-in, directory or mail is unavailable instead of failing silently.
  for (const finding of integrationDiagnostics(process.env, localAvailable)) {
    if (finding.level === 'warn' || finding.level === 'error') console.warn(JSON.stringify({ event: 'INTEGRATION_DIAGNOSTIC', ...finding }));
  }
  app.server.listen(port, '127.0.0.1', () => {
    console.log(JSON.stringify({
      service: 'it-support-api', event: 'SERVER_LISTENING', storageMode: mode,
      environment: process.env.NODE_ENV || 'unset', port: (app.server.address() as { port: number }).port,
    }));
  });
  const close = () => app.server.close(() => void client?.$disconnect());
  process.once('SIGTERM', close);
  process.once('SIGINT', close);
} catch (error) {
  await client?.$disconnect().catch(() => {});
  console.error(JSON.stringify({ event: 'API_STARTUP_FAILED', code: error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : 'STARTUP_FAILED' }));
  process.exitCode = 1;
}
