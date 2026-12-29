import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AddressInfo } from 'node:net';
import { createWebServer, workstationEmbedOrigin } from '../apps/web/src/server.ts';
import { workstationCookie } from '../packages/shared/src/workstation-context.ts';
import { officeDataset } from '../scripts/synthetic/dataset.ts';
import { cookieFrom, oidcLogin, startOidcApplication } from './support/oidc-application.ts';
import { disposablePostgres, postgresBinaries } from './support/disposable-postgres.ts';
import { connectPostgres } from '../apps/api/src/postgres-runtime.ts';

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


for (const postgres of [false, true]) {
  test(`lab workstation authorization (${postgres ? 'PostgreSQL' : 'JSON'})`, {
    skip: postgres && !postgresBinaries(),
  }, async (t) => {
    const cluster = postgres ? await disposablePostgres() : undefined;
    const client = await (async () => {
      try {
        return cluster && await connectPostgres({ NODE_ENV: 'test', STORAGE_MODE: 'postgres', MAIL_PROVIDER: 'mock', DATABASE_URL: cluster.url });
      } catch (error) {
        cluster?.close();
        throw error;
      }
    })();
    const dataset = (issuer: string) => officeDataset(issuer).snapshot;
    const fixture = await (client ? startOidcApplication(client, dataset) : startOidcApplication(undefined, dataset)).catch(async error => {
      await client?.$disconnect();
      cluster?.close();
      throw error;
    });
    const key = '79'.repeat(32);
    Object.assign(process.env, {
      AIIT_LAB_WORKSTATION_ENABLED: 'true', AIIT_LAB_WORKSTATION_KEY: key,
      AIIT_WORKSTATION_EMBED_ORIGIN: 'http://127.0.0.1:17651',
    });
    const request = (path: string, options?: RequestInit) => fetch(fixture.publicUrl + path, { redirect: 'manual', ...options });
    const issue = () => request('/internal/workstation-launch', { method: 'POST', headers: { authorization: 'Bearer ' + key } });
    const scoped = (context: string, session: string, path = '/auth/me', options?: RequestInit) => request('/api/workstation/api' + path, {
      ...options, headers: { ...options?.headers, cookie: [context, session].filter(Boolean).join('; ') },
    });
    try {
      assert.equal((await request('/internal/workstation-launch', { method: 'POST' })).status, 403);
      assert.equal((await request('/internal/workstation-launch', {
        method: 'POST', headers: { origin: fixture.publicUrl, authorization: 'Bearer ' + key },
      })).status, 403);
      const expiringLaunch = (await (await issue()).json()).launch;
      const later = Date.now() + 31_000;
      t.mock.method(Date, 'now', () => later);
      assert.equal((await request('/app/workstation?launch=' + expiringLaunch)).status, 403);
      t.mock.restoreAll();
      const launch = (await (await issue()).json()).launch;
      const url = '/app/workstation?launch=' + launch;
      const invalid = await request(url.slice(0, -1) + (url.endsWith('a') ? 'b' : 'a'));
      assert.equal(invalid.status, 403);
      const redeemed = await request(url);
      assert.equal(redeemed.status, 303);
      assert.equal(redeemed.headers.get('location'), '/app/workstation');
      const context = cookieFrom(redeemed, workstationCookie);
      assert.match(redeemed.headers.getSetCookie()[0], /HttpOnly; SameSite=Strict; Path=\/api\/workstation\//);
      assert.equal((await request(url)).status, 403);
      const embed = await request('/app/workstation');
      assert.match(embed.headers.get('content-security-policy')!, /frame-ancestors http:\/\/127\.0\.0\.1:17651;/);
      assert.match(embed.headers.get('content-security-policy')!, /connect-src http:\/\/127\.0\.0\.1:\d+\/api\/workstation\//);
      assert.equal(embed.headers.get('x-frame-options'), null);
      assert.equal((await scoped(context, '')).status, 401);
      const assigned = await oidcLogin(fixture);
      assert.ok(assigned.cookie);
      assert.equal((await scoped('', assigned.cookie)).status, 403);
      assert.equal((await scoped(workstationCookie + '=forged', assigned.cookie)).status, 403);
      const me = await scoped(context, assigned.cookie);
      assert.equal(me.status, 200);
      const identity = await me.json();
      assert.equal(identity.user.id, 'FIC-001');
      assert.equal((await scoped(context, assigned.cookie, '/tickets')).status, 200);
      const created = await scoped(context, assigned.cookie, '/tickets', {
        method: 'POST', headers: { origin: fixture.publicUrl, 'x-csrf-token': identity.csrfToken, 'content-type': 'application/json' },
        body: JSON.stringify({
          title: 'Workstation fixture Outlook configuration',
          description: 'Configure Outlook TLS settings on an isolated workstation.',
          serviceCategoryId: 'cat-outlook-config', customFormPayload: { osPlatform: 'macOS' },
        }),
      });
      assert.equal(created.status, 201);
      assert.equal((await created.json()).ticket.requesterId, 'FIC-001');
      assert.equal((await scoped(context, assigned.cookie, '/tickets/office-ticket-1')).status, 403);
      assert.equal((await scoped(context, assigned.cookie, '/terminal/executions', { method: 'POST' })).status, 403);

      for (const subject of ['office-FIC-007', 'office-FIC-002', 'office-FIC-121', 'office-FIC-129']) {
        fixture.issuer.setSubject(subject);
        const other = await oidcLogin(fixture);
        assert.ok(other.cookie, subject);
        assert.equal((await scoped(context, other.cookie)).status, 403, subject);
        const ordinary = await request('/api/auth/me', { headers: { cookie: other.cookie } });
        assert.equal(ordinary.status, 200, subject);
        const profile = await ordinary.json();
        assert.equal((await scoped(context, other.cookie, '/tickets', {
          method: 'POST', headers: { origin: fixture.publicUrl, 'x-csrf-token': profile.csrfToken, 'content-type': 'application/json' }, body: '{}',
        })).status, 403, subject);
      }

      fixture.issuer.setSubject('office-FIC-001');
      const fresh = await oidcLogin(fixture);
      assert.ok(fresh.cookie);
      assert.equal((await scoped(context, fresh.cookie)).status, 403);
      assert.equal((await scoped(context, assigned.cookie, '/auth/logout', {
        method: 'POST', headers: { origin: fixture.publicUrl, 'x-csrf-token': identity.csrfToken },
      })).status, 200);
      assert.equal((await scoped(context, assigned.cookie)).status, 401);

      const replacementLaunch = (await (await issue()).json()).launch;
      const replacement = cookieFrom(await request('/app/workstation?launch=' + replacementLaunch), workstationCookie);
      assert.equal((await scoped(replacement, fresh.cookie)).status, 200);
      await fixture.expireSessions();
      assert.equal((await scoped(replacement, fresh.cookie)).status, 401);
      process.env.AIIT_LAB_WORKSTATION_ENABLED = 'false';
      assert.equal((await scoped(replacement, fresh.cookie)).status, 403);
      assert.equal((await request('/app/workstation')).status, 404);
    } finally {
      delete process.env.AIIT_LAB_WORKSTATION_ENABLED;
      delete process.env.AIIT_LAB_WORKSTATION_KEY;
      delete process.env.AIIT_WORKSTATION_EMBED_ORIGIN;
      await fixture.close();
      await client?.$disconnect();
      cluster?.close();
    }
  });
}
