import { createInterface } from 'node:readline';
import { PERMITTED_SCOPES, runLivePreflight } from './day14-preflight.ts';
import { startOffice } from './office.ts';
import { runOfficeScenarios } from './scenarios.ts';

const command = process.argv[2];
const enablePrivilegedUnlock = command === 'up' && process.argv[3] === '--enable-synthetic-unlock';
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
  let office = await startOffice(port, true, false, undefined, true, enablePrivilegedUnlock);
  console.log('SYNTHETIC ENVIRONMENT — FICTIONAL DATA');
  console.log(office.publicUrl + '/app');
  console.log('Commands: status, inbox, fail-mail, reset, down');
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
        case 'reset':
          await office.close();
          office = await startOffice(port, true, false, undefined, true, enablePrivilegedUnlock);
          console.log('Created a fresh disposable office. Sign in again.');
          break;
        case 'down': input.close(); break;
        default: console.log('Commands: status, inbox, fail-mail, reset, down');
      }
    }
  } finally { await office.close(); }
}
