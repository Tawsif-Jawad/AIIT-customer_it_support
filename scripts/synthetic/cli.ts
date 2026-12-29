import { openSyntheticHandoff } from './handoff.ts';
import { disposablePostgres } from '../../tests/support/disposable-postgres.ts';
import { createInterface } from 'node:readline';
import { PERMITTED_SCOPES, runLivePreflight } from './day14-preflight.ts';
import { startOffice } from './office.ts';
import { runCompleteSyntheticOfficeIntegration, runOfficeScenarios } from './scenarios.ts';

const command = process.argv[2];
const flags = process.argv.slice(3);
const fullOffice = flags.includes('--full-office') || command === 'full-demo';
const enableMailbox = command === 'up' && (flags.includes('--enable-synthetic-mailbox') || fullOffice);
const enablePrivilegedUnlock = command === 'up' && (flags.includes('--enable-synthetic-unlock') || enableMailbox || fullOffice);
if ((PERMITTED_SCOPES as readonly string[]).includes(command ?? '')) {
  const preflight = runLivePreflight(command);
  console.log(JSON.stringify(preflight, null, 2));
  if (!preflight.allowed) {
    process.exit(1);
  }
  throw new Error('DAY14_WORKLOAD_NOT_YET_IMPLEMENTED');
}
if (command === 'handoff-up' || command === 'handoff-attach') {
  const location = command === 'handoff-attach' ? process.argv[3] : undefined;
  if (command === 'handoff-attach' && !location) throw new Error('SYNTHETIC_HANDOFF_PATH_REQUIRED');
  const retained = await openSyntheticHandoff(location, command === 'handoff-up' && process.argv[3] === '--enable-synthetic-mailbox');
  const state = () => ({ event: 'SYNTHETIC_HANDOFF_READY', root: retained.root, ...retained.head, publicUrl: retained.office?.publicUrl, issuer: retained.office?.issuer.issuer });
  console.log(JSON.stringify(state()));
  const input = createInterface({ input: process.stdin, output: process.stdout });
  const stop = () => input.close();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  let destroy = false;
  try {
    for await (const line of input) {
      const [action, argument] = line.trim().split(/\s+/);
      try {
        if (action === 'checkpoint') console.log(JSON.stringify({ event: 'CHECKPOINTED', manifest: await retained.checkpoint() }));
        else if (action === 'restore' && argument) {
          await retained.restore(argument);
          console.log(JSON.stringify({ event: 'RESTORED', backupId: argument }));
        } else if (action === 'resume') {
          await retained.resume();
          console.log(JSON.stringify(state()));
        } else if (action === 'status') console.log(JSON.stringify(state()));
        else if (action === 'release' || action === 'down') {
          destroy = action === 'down';
          break;
        }
      } catch (error) {
        const code = error instanceof Error && /^SYNTHETIC_[A-Z_]+$/.test(error.message) ? error.message : 'SYNTHETIC_RECOVERY_FAILED';
        console.log(JSON.stringify({ event: 'SYNTHETIC_HANDOFF_DENIED', code }));
      }
    }
  } finally {
    input.close();
    process.stdin.pause();
    if (destroy) await retained.destroy();
    else await retained.release();
  }
} else if (command === 'demo' || command === 'enterprise-demo') {
  const office = await startOffice(0, false, command === 'enterprise-demo');
  try {
    console.log(JSON.stringify({ inventory: office.counts, postgres: office.version, ...await runOfficeScenarios(office) }, null, 2));
  } finally { await office.close(); }
} else if (command === 'full-demo') {
  const office = await startOffice(0, false, false, undefined, true, true, undefined, true);
  try {
    console.log(JSON.stringify({ inventory: office.counts, postgres: office.version, ...await runCompleteSyntheticOfficeIntegration(office) }, null, 2));
  } finally { await office.close(); }
} else if (command === 'inbound-demo') {
  const { InboundMailProcessor } = await import('../../apps/api/src/inbound-mail.ts');
  const { SyntheticInboundMailbox } = await import('./inbound-mailbox.ts');
  const office = await startOffice(0, false);
  try {
    const adapter = new SyntheticInboundMailbox();
    const address = 'employee1@example.test';
    adapter.submit(adapter.provision(address), 'synthetic-inbound-demo', {
      from: address, subject: 'Synthetic DNS problem on Wired Ethernet',
      text: 'The synthetic portal DNS lookup is failing on Wired Ethernet.', automatic: false,
    });
    const processor = new InboundMailProcessor(office.client);
    await processor.pollOnce(adapter);
    if (await processor.processOne() !== 'APPLIED') throw new Error('SYNTHETIC_INTAKE_NOT_APPLIED');
    await office.worker.runOnce();
    const ticket = await office.client.ticket.findFirstOrThrow({
      where: { title: 'Synthetic DNS problem on Wired Ethernet' },
      select: { ticketNumber: true, status: true },
    });
    console.log(JSON.stringify({ ...ticket, acknowledgments: office.sink.received.length }));
  } finally { await office.close(); }
} else if (command === 'up') {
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
} else {
  throw new Error('Use synthetic:up, synthetic:demo, full-demo, inbound-demo, handoff-up or handoff-attach');
}
