import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import tls from 'node:tls';
import { test } from 'node:test';
import { InboundMailProcessor } from '../apps/api/src/inbound-mail.ts';
import { startSyntheticInboundSmtp } from '../scripts/synthetic/inbound-smtp.ts';
import { startOffice } from '../scripts/synthetic/office.ts';

test('authenticated external SMTP submission reaches the durable mailbox before acknowledgment', { timeout: 30000 }, async t => {
  const office = await startOffice(0, false);
  t.after(() => office.close());
  const dir = mkdtempSync(join(tmpdir(), 'synthetic-inbound-smtp-'));
  const processor = new InboundMailProcessor(office.client);
  const sender = 'employee1@example.test';
  const server = await startSyntheticInboundSmtp(dir, processor, sender);
  t.after(async () => { await server.close(); rmSync(dir, { recursive: true, force: true }); });
  const socket = tls.connect({ host: '127.0.0.1', port: server.port, ca: server.ca, rejectUnauthorized: true });
  const lines = createInterface({ input: socket })[Symbol.asyncIterator]();
  t.after(() => socket.destroy());
  const response = async () => {
    const first = (await lines.next()).value;
    assert.ok(first, 'SMTP socket ended early');
    if (first[3] === '-') {
      let line: string | undefined;
      do { line = (await lines.next()).value; } while (line && line[3] === '-');
    }
    return first.slice(0, 3);
  };
  const exchange = (command: string) => { socket.write(command + '\r\n'); return response(); };
  assert.equal(await response(), '220');
  assert.equal(await exchange('EHLO external-fixture'), '250');
  const envelope = 'MAIL FROM:<' + sender + '>';
  assert.equal(await exchange(envelope), '530');
  const auth = (password: string) => exchange('AUTH PLAIN ' + Buffer.from('\0' + sender + '\0' + password).toString('base64'));
  assert.equal(await auth('invalid fixture password'), '535');
  assert.equal(await auth(server.auth.pass), '235');
  assert.equal(await exchange('MAIL FROM:<employee2@example.test>'), '550');
  const submit = async (id: string, from: string, subject: string, body: string) => {
    assert.equal(await exchange(envelope), '250');
    assert.equal(await exchange('RCPT TO:<outside@example.test>'), '550');
    assert.equal(await exchange('RCPT TO:<' + server.recipient + '>'), '250');
    assert.equal(await exchange('DATA'), '354');
    return exchange([
      'Message-ID: <' + id + '@example.test>', 'From: ' + from,
      'Subject: ' + subject, 'Content-Type: text/plain; charset=utf-8', '', body, '.',
    ].join('\r\n'));
  };
  const title = 'DNS is failing on Wired Ethernet';
  const body = 'I cannot open the synthetic portal because DNS lookup fails.';
  assert.equal(await submit('external-one', sender, title, body), '250');
  const [staged] = await office.client.$queryRaw<{ state: string }[]>`SELECT state FROM "InboundMail"`;
  assert.equal(staged.state, 'PENDING');
  const resumed = new InboundMailProcessor(office.client);
  assert.equal(await resumed.processOne(), 'APPLIED');
  assert.equal(await submit('external-one', sender, title, body), '250');
  assert.equal(await resumed.processOne(), null);
  const ticket = await office.client.ticket.findFirstOrThrow({ where: { title } });
  assert.equal(ticket.status, 'ASSIGNED_TO_IT');
  assert.equal(await submit('external-reply', sender, 'Re: ' + ticket.ticketNumber, 'DNS still fails after the synthetic retest.'), '250');
  assert.equal(await resumed.processOne(), 'APPLIED');
  assert.equal(await office.client.ticketComment.count({ where: { ticketId: ticket.id } }), 1);
  assert.equal(await submit('external-spoof', 'employee2@example.test', title, body), '250');
  assert.equal(await resumed.processOne(), null);
  const [quarantined] = await office.client.$queryRaw<{ reason: string }[]>`SELECT reason FROM "InboundMail" WHERE state='QUARANTINED'`;
  assert.equal(quarantined.reason, 'UNVERIFIED_SENDER');
  assert.equal(await office.client.ticket.count({ where: { title } }), 1);
  assert.equal(await office.worker.runOnce(), true);
  assert.equal(office.sink.received.filter(message => message.data.includes(ticket.ticketNumber)).length, 1);
  const retryTitle = 'Synthetic mailbox staging interrupted';
  await office.client.$executeRaw`ALTER TABLE "InboundMail" ADD CONSTRAINT transport_staging_failure CHECK (state <> 'PENDING') NOT VALID`;
  try {
    assert.equal(await submit('external-retry', sender, retryTitle, body), '451');
    assert.equal(await resumed.processOne(), null);
  } finally {
    await office.client.$executeRaw`ALTER TABLE "InboundMail" DROP CONSTRAINT transport_staging_failure`;
  }
  assert.equal(await submit('external-retry', sender, retryTitle, body), '250');
  assert.equal(await resumed.processOne(), 'APPLIED');
  assert.equal(await office.client.ticket.count({ where: { title: retryTitle } }), 1);
  assert.equal(await exchange('QUIT'), '221');
});
