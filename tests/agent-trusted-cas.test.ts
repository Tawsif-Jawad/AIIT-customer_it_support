import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { agentTrustedCAs } from '../apps/worker/src/device-agent.ts';
import { rehearsalCertificate } from './support/staging-transport.ts';

const run = promisify(execFile);
const deviceAgent = fileURLToPath(new URL('../apps/worker/src/device-agent.ts', import.meta.url));

test('agentTrustedCAs keeps the standard roots next to a private CA', () => {
  assert.equal(agentTrustedCAs(undefined), undefined);
  assert.equal(agentTrustedCAs(''), undefined);
  assert.equal(agentTrustedCAs('  \n'), undefined);
  const privateCa = '-----BEGIN CERTIFICATE-----\nprivate\n-----END CERTIFICATE-----\n';
  const trusted = agentTrustedCAs(Buffer.from(privateCa));
  assert.ok(trusted);
  assert.equal(trusted.at(-1), privateCa);
  const included = new Set(trusted);
  for (const root of tls.rootCertificates) assert.ok(included.has(root), 'every bundled root CA stays trusted');
});

test('an agent with an old private CA file still connects to a server with a publicly trusted certificate', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-agent-ca-'));
  // "public" stands in for a public CA: the child process trusts it as a default root via NODE_EXTRA_CA_CERTS.
  const publicCert = rehearsalCertificate(fs.mkdtempSync(path.join(dir, 'public-')), 'localhost');
  const lanCa = rehearsalCertificate(fs.mkdtempSync(path.join(dir, 'lan-')), 'localhost');
  const server = https.createServer({ cert: publicCert.cert, key: publicCert.key, minVersion: 'TLSv1.2' }, (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":true}');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  const child = `
    import https from 'node:https';
    import { HttpLoopbackAgentTransport } from ${JSON.stringify(deviceAgent)};
    const url = 'https://localhost:${port}';
    const caCertPem = (await import('node:fs')).readFileSync(${JSON.stringify(lanCa.caFile)});
    // Node's ca option alone replaces the default store, which is what used to break agents moved off the LAN CA.
    const caOnly = await new Promise(resolve => https.get(url + '/', { ca: caCertPem }, () => resolve('connected')).on('error', e => resolve(e.code)));
    const agent = await new HttpLoopbackAgentTransport(url, { caCertPem }).request('GET', '/');
    console.log(JSON.stringify({ caOnly, status: agent.status, data: agent.data }));
  `;
  try {
    const env = { ...process.env, NODE_EXTRA_CA_CERTS: publicCert.caFile, AIIT_ALLOW_NON_LOOPBACK_AGENT: undefined };
    const { stdout } = await run(process.execPath, ['--input-type=module', '-e', child], { env, timeout: 20_000 });
    const result = JSON.parse(stdout.trim().split('\n').at(-1) ?? '{}');
    assert.notEqual(result.caOnly, 'connected', 'control: a CA-only trust store rejects the public certificate');
    assert.equal(result.status, 200);
    assert.deepEqual(result.data, { ok: true });
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
