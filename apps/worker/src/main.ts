import { setTimeout as delay } from 'node:timers/promises';
import { DevelopmentEmailTransport } from '../../../packages/connectors/src/index.ts';
import { createRehearsalSmtp } from './rehearsal-smtp.ts';
import { OfficeDiagnosticWorker } from './office-diagnostic-worker.ts';
import { acquireProductionProcess } from '../../api/src/production-profile.ts';
import { connectPostgres, storageMode } from '../../api/src/postgres-runtime.ts';

async function run() {
  storageMode();
  const release = acquireProductionProcess('worker');
  let client: Awaited<ReturnType<typeof connectPostgres>> | undefined;
  try {
    const rehearsalSmtp = createRehearsalSmtp();
    client = await connectPostgres();
    const { NotificationWorker } = await import('./notification-worker.ts');
    const transport = process.env.NODE_ENV === 'production' ? null : rehearsalSmtp ?? new DevelopmentEmailTransport({
      mode: 'mock', smtpHost: 'localhost', smtpPort: 1025,
      fromAddress: 'noreply@local.dev.invalid', retainMockMessages: false,
    });
    const worker = new NotificationWorker(client, transport);
    const officeDiagnostics = new OfficeDiagnosticWorker(client);
    let stopping = false;
    const stop = () => { stopping = true; };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    let ready: boolean | undefined;
    while (!stopping) {
      try {
        const diagnosed = await officeDiagnostics.runOnce();
        const worked = await worker.runOnce();
        if (!ready) {
          const states = await client.notificationJob.groupBy({ by: ['state'], _count: { _all: true } });
          const counts = Object.fromEntries(states.map(row => [row.state, row._count._all]));
          console.log(JSON.stringify({
            event: 'WORKER_READY', storageMode: 'postgres', transport: transport?.providerName ?? 'external-mail-disabled', environment: process.env.NODE_ENV,
            queued: counts.QUEUED ?? 0, processing: counts.PROCESSING ?? 0, failed: counts.FAILED ?? 0,
          }));
          ready = true;
        }
        if (!worked && !diagnosed) await delay(500);
      } catch {
        if (ready !== false) console.error(JSON.stringify({ event: 'WORKER_UNAVAILABLE', code: 'OUTBOX_OPERATION_FAILED' }));
        ready = false;
        await client.$disconnect().catch(() => {});
        await delay(1000);
      }
    }
  } finally {
    try { await client?.$disconnect(); }
    finally { release(); }
  }
}

try {
  await run();
} catch (error) {
  console.error(JSON.stringify({
    event: 'WORKER_STARTUP_FAILED',
    code: error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : 'STARTUP_FAILED',
  }));
  process.exitCode = 1;
}
