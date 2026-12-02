import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeInboundMime } from '../apps/api/src/inbound-mime.ts';

const sender = 'fixture@example.test';
const mime = (headers: string[], body = 'Synthetic employee needs help') => Buffer.from([
  ...headers, '', body,
].join('\r\n'));

test('MIME parsing preserves transport identity and refuses ambiguous, malformed and oversized input', async () => {
  const headers = ['From: fixture@example.test', 'Subject: Synthetic report', 'Message-ID: <fixture@example.test>'];
  const parsed = await normalizeInboundMime(mime(headers), sender, 'provider-message-1');
  assert.equal(parsed.deliveryId, 'provider-message-1');
  assert.equal(parsed.verifiedSender, sender);
  assert.equal((await normalizeInboundMime(mime([...headers, 'From: spoof@example.test']), sender)).message, null);
  assert.equal((await normalizeInboundMime(mime([...headers, 'References: not-an-id']), sender)).message, null);
  await assert.rejects(normalizeInboundMime(Buffer.alloc(320 * 1024 + 1), sender), /INVALID_MIME_ENVELOPE/);
  await assert.rejects(normalizeInboundMime(Buffer.from('Malformed only'), sender), /INVALID_MIME_ENVELOPE/);
});

test('MIME decoding retains quoted-printable legacy text and prefers multipart plain text', async () => {
  const headers = ['From: fixture@example.test', 'Subject: Synthetic report', 'Message-ID: <fixture@example.test>'];
  const quoted = await normalizeInboundMime(mime([...headers,
    'Content-Type: text/plain; charset=ISO-8859-1', 'Content-Transfer-Encoding: quoted-printable',
  ], 'Fixture caf=E9 network issue.'), sender);
  assert.match((quoted.message as { text: string }).text, /café network issue/);

  const alternative = await normalizeInboundMime(mime([...headers, 'Content-Type: multipart/alternative; boundary="fixture"'], [
    '--fixture', 'Content-Type: text/plain', '', 'Use the verified plain description.',
    '--fixture', 'Content-Type: text/html', '', '<p>Unneeded HTML version</p>', '--fixture--',
  ].join('\r\n')), sender);
  assert.equal((alternative.message as { text: string }).text, 'Use the verified plain description.');
});
