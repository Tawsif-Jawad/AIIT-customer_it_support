import { disposablePostgres } from '../../tests/support/disposable-postgres.ts';
import { createInterface } from 'node:readline';
import { PERMITTED_SCOPES, runLivePreflight } from './day14-preflight.ts';
import { startOffice } from './office.ts';
import { runOfficeScenarios } from './scenarios.ts';

const command = process.argv[2];
const enableMailbox = command === 'up' && process.argv.slice(3).includes('--enable-synthetic-mailbox');
const enablePrivilegedUnlock = command === 'up' && process.argv.slice(3).includes('--enable-synthetic-unlock');
if ((PERMITTED_SCOPES as readonly string[]).includes(command ?? '')) {
  const preflight = runLivePreflight(command);
  console.log(JSON.stringify(preflight, null, 2));
  if (!preflight.allowed) {
    process.exit(1);
  }
  throw new Error('DAY14_WORKLOAD_NOT_YET_IMPLEMENTED');
}
if (command !== 'up' && command !== 'demo' && command !== 'enterprise-demo') throw new Error('Use synthetic:up or synthetic:demo');
if (command !== 'up') {
  const office = await startOffice(0, false, command === 'enterprise-demo');
  try {
    console.log(JSON.stringify({ inventory: office.counts, postgres: office.version, ...await runOfficeScenarios(office) }, null, 2));
  } finally { await office.close(); }
} else {
  const port = 3120;
  let cluster = enablePrivilegedUnlock ? await disposablePostgres() : undefined;
  const openOffice = (resume = false) => startOffice(port, true, false, undefined, true, enablePrivilegedUnlock,
    cluster ? { cluster, resume } : undefined, enableMailbox);
  let office: Awaited<ReturnType<typeof startOffice>>;
  try { office = await openOffice(); }
  catch (error) { cluster?.close(); throw error; }
  console.log('SYNTHETIC ENVIRONMENT — FICTIONAL DATA');
  console.log(office.publicUrl + '/app');
  console.log('Commands: status, inbox, fail-mail, restart, reset, down');
  const input = createInterface({ input: process.stdin, output: process.stdout });
  const stop = () => input.close();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    for await (const line of input) {
      switch (line.trim()) {
        case 'status': console.log(JSON.stringify({ portal: office.publicUrl + '/app', seeded: office.counts, mail: office.sink.received.length })); break;
        case 'inbox': console.log(JSON.stringify(office.sink.received.slice(-20), null, 2)); break;
        case 'fail-mail': office.sink.rejectNextMessage(); console.log('Next SMTP DATA will be rejected with a temporary failure.'); break;
        case 'restart':
          if (!cluster) { console.log('Retained restart requires the isolated unlock fixture.'); break; }
          await office.close();
          cluster.stop();
          cluster.start();
          office = await openOffice(true);
          console.log('Restarted the retained synthetic office. Sign in again.');
          break;
        case 'reset':
          await office.close();
          if (cluster) { cluster.close(); cluster = await disposablePostgres(); }
          office = await openOffice();
          console.log('Created a fresh disposable office. Sign in again.');
          break;
        case 'down': input.close(); break;
        default: console.log('Commands: status, inbox, fail-mail, restart, reset, down');
      }
    }
  } finally { try { await office.close(); } finally { cluster?.close(); } }
}
