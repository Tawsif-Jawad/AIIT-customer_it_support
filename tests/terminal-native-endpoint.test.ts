/**
 * Milestone 9B: managed-device agent transport under enterprise OIDC.
 * Machine agents (enrollment token or device credentials, no cookie, no Origin) reach the terminal
 * service; browser-shaped requests to the same paths keep the same-origin and CSRF checks.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startOidcApplication, oidcLogin } from './support/oidc-application.ts';

test('OIDC mode admits cookie-less machine agent calls but keeps browser origin checks', async () => {
  const f = await startOidcApplication();
  try {
    const post = (path: string, headers: Record<string, string> = {}) =>
      fetch(f.publicUrl + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: '{}' });

    const enroll = await post('/api/terminal/devices/enroll');
    assert.equal(enroll.status, 400, 'reaches enrollment validation instead of the browser origin gate');
    assert.notEqual((await enroll.json()).error?.code, 'ORIGIN_DENIED');

    const heartbeat = await post('/api/terminal/agent/heartbeat');
    assert.equal(heartbeat.status, 401, 'unauthenticated agent is refused by device authentication');
    assert.equal((await heartbeat.json()).error?.code, 'AGENT_UNAUTHORIZED');

    const auth = await oidcLogin(f);
    const withCookie = await post('/api/terminal/devices/enroll', { cookie: auth.cookie });
    assert.equal(withCookie.status, 403, 'cookie-bearing write without Origin is still denied');
    const foreign = await post('/api/terminal/agent/heartbeat', { origin: 'https://attacker.example' });
    assert.equal(foreign.status, 403, 'foreign Origin is still denied');
    const other = await post('/api/terminal/devices/enrollment-tokens');
    assert.equal(other.status, 403, 'non-agent terminal writes keep the origin requirement');
  } finally {
    await f.close();
  }
});
