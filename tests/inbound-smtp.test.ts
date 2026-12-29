import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import tls from 'node:tls';
import { test } from 'node:test';
import { normalizeInboundMime } from '../apps/api/src/inbound-mime.ts';
import { InboundMailProcessor } from '../apps/api/src/inbound-mail.ts';
import { startSyntheticInboundSmtp } from '../scripts/synthetic/inbound-smtp.ts';
import { startOffice } from '../scripts/synthetic/office.ts';

test('authenticated external SMTP submission reaches the durable mailbox before acknowledgment', { timeout: 30000 }, async t => {
  const office = await startOffice(0, false, true);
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
  const submit = async (id: string, from: string, subject: string, body: string, headers = ['Content-Type: text/plain; charset=utf-8']) => {
    assert.equal(await exchange(envelope), '250');
    assert.equal(await exchange('RCPT TO:<outside@example.test>'), '550');
    assert.equal(await exchange('RCPT TO:<' + server.recipient + '>'), '250');
    assert.equal(await exchange('DATA'), '354');
    return exchange([
      'Message-ID: <' + id + '@example.test>', 'From: ' + from,
      'Subject: ' + subject, ...headers, '', body, '.',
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
  const outbound = office.sink.received.find(message => message.data.includes(ticket.ticketNumber));
  const acknowledgmentId = /^Message-ID:[ \t]*(?:\r?\n[ \t]+)?(<[^>]+>)/im.exec(outbound?.data ?? '')?.[1];
  assert.ok(acknowledgmentId);
  assert.equal(await submit('threaded-reply', sender, 'Follow-up to your message', 'The synthetic portal is still unavailable.',
    ['Content-Type: text/plain; charset=utf-8', 'In-Reply-To: ' + acknowledgmentId, 'References: <external-one@example.test>']), '250');
  assert.equal(await resumed.processOne(), 'APPLIED');
  assert.equal(await office.client.ticketComment.count({ where: { ticketId: ticket.id } }), 2);

  const unicodeTitle = 'বাংলা সহায়তা দরকার';
  const encoded = '=?UTF-8?B?' + Buffer.from(unicodeTitle).toString('base64') + '?=';
  const html = '<p>ডিএনএস কাজ করছে না।</p><script>throw new Error("active")</script><img src="https://example.test/tracking">';
  const multipart = [
    '--fixture-mime', 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: base64', '',
    Buffer.from(html).toString('base64'),
    '--fixture-mime', 'Content-Type: text/plain; name="witness.txt"',
    'Content-Disposition: attachment; filename="witness.txt"', 'Content-Transfer-Encoding: base64', '',
    Buffer.from('Synthetic DNS evidence').toString('base64'), '--fixture-mime--',
  ].join('\r\n');
  assert.equal(await submit('external-mime', sender, encoded, multipart,
    ['MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="fixture-mime"']), '250');
  assert.equal(await resumed.processOne(), 'APPLIED');
  const unicodeTicket = await office.client.ticket.findFirstOrThrow({ where: { title: unicodeTitle } });
  assert.match(unicodeTicket.description, /ডিএনএস কাজ করছে না/);
  assert.doesNotMatch(unicodeTicket.description, /script|tracking|active/);
  const attachment = await office.client.ticketAttachment.findFirstOrThrow({ where: { ticketId: unicodeTicket.id } });
  assert.equal(attachment.fileName, 'witness.txt');
  assert.equal(Buffer.from(attachment.contentBase64, 'base64').toString(), 'Synthetic DNS evidence');
  const providerSource = 'synthetic-provider';
  const providerMail = (id: string, from: string, subject: string, reference?: string) => Buffer.from([
    'Message-ID: <' + id + '@example.test>', 'From: ' + from, 'Subject: ' + subject,
    ...(reference ? ['In-Reply-To: <' + reference + '@example.test>'] : []), '',
    'Synthetic help request with an observable DNS failure.',
  ].join('\r\n'));
  assert.equal(await resumed.enqueue(providerSource,
    await normalizeInboundMime(providerMail('wire-first', sender, 'Provider-delivered help request'), sender, 'opaque-first')), 'PENDING');
  assert.equal(await resumed.processOne(), 'APPLIED');
  const other = 'employee2@example.test';
  assert.equal(await resumed.enqueue(providerSource,
    await normalizeInboundMime(providerMail('wire-foreign', other, 'A foreign thread reply', 'wire-first'), other, 'opaque-foreign')), 'PENDING');
  assert.equal(await resumed.processOne(), 'QUARANTINED');
  assert.equal(await resumed.enqueue(providerSource,
    await normalizeInboundMime(providerMail('wire-reply', sender, 'A follow-up without ticket number', 'wire-first'), sender, 'opaque-reply')), 'PENDING');
  assert.equal(await resumed.processOne(), 'APPLIED');
  const providerTicket = await office.client.ticket.findFirstOrThrow({ where: { title: 'Provider-delivered help request' } });
  assert.equal(await office.client.ticketComment.count({ where: { ticketId: providerTicket.id } }), 1);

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
