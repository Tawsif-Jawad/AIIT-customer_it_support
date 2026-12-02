/** Milestone 9C: card-number redaction must not swallow aligned numeric diagnostics. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { redactSensitiveData, sanitizeTerminalOutput } from '../packages/shared/src/index.ts';

const freeM = [
  '              total        used        free      shared  buff/cache   available',
  'Mem:           1985         295        1440           0         250        1690',
  'Swap:             0           0           0',
].join('\n') + '\n';

test('Sanitizer keeps `free -m` and other aligned numeric columns intact', () => {
  assert.equal(sanitizeTerminalOutput(freeM).text, freeM);
  assert.equal(redactSensitiveData(freeM), freeM);
  const df = 'Filesystem     1K-blocks    Used Available Use% Mounted on\n/dev/vda        20509264 5123456  14320000  27% /\n';
  assert.equal(sanitizeTerminalOutput(df).text, df);
  const ps = '  PID USER     STAT COMMAND\n    1 root     S    init\n 1500 aiitagen S    node\n';
  assert.equal(sanitizeTerminalOutput(ps).text, ps);
});

test('Sanitizer still redacts card numbers in every common format', () => {
  for (const card of ['4111111111111111', '4111 1111 1111 1111', '4111-1111-1111-1111', '378282246310005', '3782 822463 10005', '4222222222222']) {
    const line = `paid with ${card} today`;
    assert.equal(sanitizeTerminalOutput(line).text, 'paid with [REDACTED_CARD] today', card);
    assert.equal(redactSensitiveData(line), 'paid with [REDACTED_CARD] today', card);
  }
  // A longer digit run still has its leading card-sized group redacted, as before.
  assert.match(sanitizeTerminalOutput('ref 4111 1111 1111 1111 2222').text, /\[REDACTED_CARD\]/);
  assert.doesNotMatch(sanitizeTerminalOutput('ref 4111 1111 1111 1111 2222').text, /4111 1111 1111 1111/);
});
