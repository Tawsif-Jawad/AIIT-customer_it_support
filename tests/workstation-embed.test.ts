import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AddressInfo } from 'node:net';
import { createWebServer, workstationEmbedOrigin } from '../apps/web/src/server.ts';

async function get(path: string, env?: string) {
  const previous = process.env.AIIT_WORKSTATION_EMBED_ORIGIN;
  if (env === undefined) delete process.env.AIIT_WORKSTATION_EMBED_ORIGIN; else process.env.AIIT_WORKSTATION_EMBED_ORIGIN = env;
  const server = createWebServer('http://127.0.0.1:9/');
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`);
    return { status: res.status, csp: res.headers.get('content-security-policy') || '', xfo: res.headers.get('x-frame-options'), body: await res.text() };
  } finally {
    await new Promise(resolve => server.close(resolve));
    if (previous === undefined) delete process.env.AIIT_WORKSTATION_EMBED_ORIGIN; else process.env.AIIT_WORKSTATION_EMBED_ORIGIN = previous;
  }
}

test('workstation embed origin accepts only an exact loopback http(s) origin', () => {
  assert.equal(workstationEmbedOrigin('http://127.0.0.1:17651'), 'http://127.0.0.1:17651');
  for (const bad of ['', 'http://127.0.0.1:17651/', 'http://evil.test', 'https://example.com', 'http://127.0.0.1:17651/x', 'javascript:alert(1)', 'http://u:p@127.0.0.1:1', '*', "'self'"]) {
    assert.equal(workstationEmbedOrigin(bad), undefined, bad);
  }
});

test('embed route is disabled unless configured, and the normal portal can never be framed', async () => {
  assert.equal((await get('/app/workstation')).status, 404);
  assert.equal((await get('/app/workstation', 'https://attacker.example')).status, 404);
  const portal = await get('/app', 'http://127.0.0.1:17651');
  assert.match(portal.csp, /frame-ancestors 'none'/);
  assert.equal(portal.xfo, 'DENY');
  assert.ok(!portal.body.includes('workstation-embed.js'));
});

test('configured embed route allows exactly the workstation origin and loads the adapter', async () => {
  const embed = await get('/app/workstation', 'http://127.0.0.1:17651');
  assert.equal(embed.status, 200);
  assert.match(embed.csp, /frame-ancestors http:\/\/127\.0\.0\.1:17651(;|$)/);
  assert.ok(!/frame-ancestors[^;]*\*/.test(embed.csp));
  assert.equal(embed.xfo, null);
  assert.ok(embed.body.includes('data-embed="workstation" data-embed-parent="http://127.0.0.1:17651"'));
  assert.ok(embed.body.includes('/assets/workstation-embed.js') && embed.body.includes('/assets/workstation-embed.css'));
  const other = await get('/', 'http://127.0.0.1:17651');
  assert.match(other.csp, /frame-ancestors 'none'/);
});
