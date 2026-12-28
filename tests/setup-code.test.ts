import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setupCodeFor } from '../apps/api/src/setup-code.ts';
import { decodeSetupCode, encodeSetupCode, SETUP_CODE_PREFIX } from '../packages/shared/src/device-onboarding.ts';
import { createLanProxy, ensureCertificates } from '../scripts/lan-https-proxy.ts';

const read = (file: string) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-setup-code-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const { caFile, key, cert } = ensureCertificates(dir, { ips: ['192.168.1.20'], dns: [] });
const caPem = fs.readFileSync(caFile, 'utf8');
// Put together here, so that no file contains something that looks like a real key.
const privateKey = ['-----BEGIN', 'PRIVATE KEY-----\nAAAA\n-----END', 'PRIVATE KEY-----\n'].join(' ');

const token = `enr_${'ab'.repeat(24)}`;
const good = { v: 1, server: 'https://aiit.office.example:8443', token, hostname: 'DESKTOP-01' };
const raw = (value: unknown) => SETUP_CODE_PREFIX + Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
const valid = raw(good);

/** Every reader (portal/API, Windows, macOS) must agree on these. */
const cases: [name: string, code: string, accepted: boolean][] = [
  ['a valid code', valid, true],
  ['a valid code with a certificate', raw({ ...good, caPem }), true],
  ['two certificates with Windows line breaks', raw({ ...good, caPem: (caPem + cert).replace(/\n/g, '\r\n') }), true],
  ['a code that a mail program wrapped', ` ${valid.slice(0, 40)}\r\n${valid.slice(40, 90)} \n${valid.slice(90)}\n`, true],
  ['http on this computer', raw({ ...good, server: 'http://127.0.0.1:4000' }), true],
  ['http on localhost', raw({ ...good, server: 'http://localhost:4000' }), true],
  ['an empty certificate value', raw({ ...good, caPem: null }), true],
  ['http to another computer', raw({ ...good, server: 'http://192.168.1.20:4000' }), false],
  ['http to a name that only starts like loopback', raw({ ...good, server: 'http://127.0.0.1.evil.example' }), false],
  ['another protocol', raw({ ...good, server: 'file:///etc/passwd' }), false],
  ['a server with credentials', raw({ ...good, server: 'https://user:pass@aiit.example' }), false],
  ['a server with a path', raw({ ...good, server: 'https://aiit.example/other' }), false],
  ['a server with a query', raw({ ...good, server: 'https://aiit.example/?x=1' }), false],
  ['a server with a line break', raw({ ...good, server: 'https://aiit.example\n' }), false],
  ['no server', raw({ ...good, server: undefined }), false],
  ['a short token', raw({ ...good, token: 'enr_abc' }), false],
  ['an uppercase token', raw({ ...good, token: token.toUpperCase().replace('ENR', 'enr') }), false],
  ['a token with a line break', raw({ ...good, token: `${token}\n` }), false],
  ['a token that is not text', raw({ ...good, token: 5 }), false],
  ['a hostname with a shell character', raw({ ...good, hostname: 'pc;calc' }), false],
  ['a hostname with a space', raw({ ...good, hostname: 'my pc' }), false],
  ['a hostname with a line break', raw({ ...good, hostname: 'pc\n' }), false],
  ['an empty hostname', raw({ ...good, hostname: '' }), false],
  ['a hostname of 129 characters', raw({ ...good, hostname: 'a'.repeat(129) }), false],
  ['a private key', raw({ ...good, caPem: privateKey }), false],
  ['a private key after a certificate', raw({ ...good, caPem: caPem + privateKey }), false],
  ['text around a certificate', raw({ ...good, caPem: `hello\n${caPem}` }), false],
  ['a certificate that is not one', raw({ ...good, caPem: '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n' }), false],
  ['an empty certificate', raw({ ...good, caPem: '' }), false],
  ['another version inside', raw({ ...good, v: 2 }), false],
  ['a version as text', raw({ ...good, v: '1' }), false],
  ['a version as true', raw({ ...good, v: true }), false],
  ['another version prefix', valid.replace(':v1:', ':v2:'), false],
  ['a lowercase prefix', valid.replace('AIIT-CONNECT', 'aiit-connect'), false],
  ['only a token', token, false],
  ['no contents', SETUP_CODE_PREFIX, false],
  ['a cut-off code', valid.slice(0, -20), false],
  ['ordinary base64 characters', `${valid}+/=`, false],
  ['something that is not JSON', raw('hello'), false],
  ['a JSON list', raw([good]), false],
  ['a huge code', raw({ ...good, extra: 'a'.repeat(40_000) }), false],
  ['bytes that are not UTF-8', SETUP_CODE_PREFIX + Buffer.concat([Buffer.from(JSON.stringify(good).slice(0, -1) + ',"x":"'), Buffer.from([0xff]), Buffer.from('"}')]).toString('base64url'), false],
];
type Reading = { ok: true; server: string; token: string; hostname: string; caPem: string | null } | { ok: false; error: string };
const readWithTs = (code: string): Reading => {
  try { const { server, token: t, hostname, caPem: ca } = decodeSetupCode(code); return { ok: true, server, token: t, hostname, caPem: ca ?? null }; }
  catch (error) { return { ok: false, error: (error as Error).message }; }
};
const compare = (readings: Reading[]) => {
  assert.equal(readings.length, cases.length);
  cases.forEach(([name, code, accepted], i) => {
    const reading = readings[i]!;
    assert.equal(reading.ok, accepted, `${name}: ${reading.ok ? 'accepted' : reading.error}`);
    if (reading.ok) assert.deepEqual(reading, readWithTs(code), name);
    else assert.ok(reading.error && !/enr_[a-f0-9]|abab/i.test(reading.error), `${name}: the message does not repeat the token`);
  });
};

describe('Setup Code', () => {
  it('round-trips with and without a certificate', () => {
    const { v: _v, ...input } = good;
    const code = encodeSetupCode(input);
    assert.match(code, /^AIIT-CONNECT:v1:[A-Za-z0-9_-]+$/);
    assert.deepEqual(decodeSetupCode(code), good);
    assert.deepEqual(decodeSetupCode(encodeSetupCode({ ...input, caPem })), { ...good, caPem });
  });

  it('is never made from values that a reader would refuse', () => {
    const { v: _v, ...input } = good;
    for (const bad of [{ server: 'http://192.168.1.20' }, { token: 'enr_x' }, { hostname: 'a b' }, { caPem: privateKey }, { caPem: caPem + privateKey }, { caPem: caPem.repeat(40) }]) {
      assert.throws(() => encodeSetupCode({ ...input, ...bad }), JSON.stringify(Object.keys(bad)));
    }
  });

  it('is checked strictly by the portal and API code', () => compare(cases.map(([, code]) => readWithTs(code))));

  const noSwift = process.platform !== 'darwin' || spawnSync('swiftc', ['--version']).status !== 0 ? 'needs swiftc on macOS' : false;
  it('is read the same way by the Mac app', { skip: noSwift, timeout: 180_000 }, () => {
    const main = path.join(dir, 'main.swift');
    fs.writeFileSync(main, `import Foundation
let codes = try JSONDecoder().decode([String].self, from: FileHandle.standardInput.readDataToEndOfFile())
let out: [[String: Any]] = codes.map {
  do { let c = try SetupCode($0); return ["ok": true, "server": c.server, "token": c.token, "hostname": c.hostname, "caPem": c.caPem ?? NSNull()] }
  catch { return ["ok": false, "error": error.localizedDescription] }
}
print(String(decoding: try JSONSerialization.data(withJSONObject: out), as: UTF8.self))
`);
    const source = new URL('../apps/desktop/macos/Sources/SetupCode.swift', import.meta.url).pathname;
    execFileSync('swiftc', ['-swift-version', '5', decodeURIComponent(source), main, '-o', path.join(dir, 'reader')], { stdio: 'pipe' });
    compare(JSON.parse(execFileSync(path.join(dir, 'reader'), { input: JSON.stringify(cases.map(([, code]) => code)), encoding: 'utf8' })) as Reading[]);
  });

  const gui = read('apps/desktop/windows/aiit-setup-gui.ps1');
  const psFunction = (name: string) => {
    const start = gui.indexOf(`function ${name}`);
    assert.ok(start > 0, name);
    return gui.slice(start, gui.indexOf('\n}\n', start) + 3);
  };
  const shell = ['powershell.exe', 'pwsh'].find(name => spawnSync(name, ['-NoProfile', '-Command', 'exit 0']).status === 0);
  it('is read the same way by the Windows setup window', { skip: shell ? false : 'needs PowerShell', timeout: 120_000 }, () => {
    const script = path.join(dir, 'reader.ps1'), input = path.join(dir, 'codes.json');
    fs.writeFileSync(input, JSON.stringify(cases.map(([, code]) => code)));
    fs.writeFileSync(script, `$ErrorActionPreference = 'Stop'
$loopback = '127.0.0.1', 'localhost', '[::1]'
${psFunction('Get-ServerOrigin')}${psFunction('ConvertFrom-SetupCode')}
$codes = [IO.File]::ReadAllText('${input.replaceAll("'", "''")}') | ConvertFrom-Json
$out = foreach ($code in $codes) {
  try { $c = ConvertFrom-SetupCode $code; @{ ok = $true; server = $c.server; token = $c.token; hostname = $c.hostname; caPem = $c.caPem } }
  catch { @{ ok = $false; error = $_.Exception.Message } }
}
[Console]::Out.Write((ConvertTo-Json @($out) -Compress))
`);
    compare(JSON.parse(execFileSync(shell!, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], { encoding: 'utf8' })) as Reading[]);
  });

  // Runs everywhere, also where no PowerShell is installed: the script's own patterns, tried on the same values.
  it('uses the same patterns in the Windows setup window', () => {
    const source = psFunction('ConvertFrom-SetupCode');
    const patterns = [...source.matchAll(/(\$[\w.]+) -cnotmatch '([^']+)'/g)].map(([, name, pattern]) => [name!, new RegExp(pattern!.replace(/\\z/g, '$(?![\\s\\S])'))] as const);
    const pattern = (name: string) => patterns.find(entry => entry[0] === name)![1];
    assert.deepEqual(patterns.map(entry => entry[0]), ['$body', '$bundle.server', '$bundle.token', '$bundle.hostname', '$pem']);
    assert.ok(pattern('$body').test(valid.slice(SETUP_CODE_PREFIX.length)) && !pattern('$body').test('ab+/'));
    for (const [value, ok] of [[good.server, true], ['https://a.example/x', false], ['https://u:p@a.example', false], ['https://a.example\n', false], ['ftp://a', false]] as const) assert.equal(pattern('$bundle.server').test(value), ok, value);
    for (const [value, ok] of [[token, true], [`${token}\n`, false], ['enr_abc', false], [token.replace('a', 'A'), false]] as const) assert.equal(pattern('$bundle.token').test(value), ok);
    for (const [value, ok] of [['DESKTOP-01', true], ['my pc', false], ['pc\n', false], ['a'.repeat(129), false]] as const) assert.equal(pattern('$bundle.hostname').test(value), ok);
    for (const [value, ok] of [[caPem, true], [`x${caPem}`, false], [privateKey, false]] as const) assert.equal(pattern('$pem').test(value), ok);
    assert.match(source, /Contains\('PRIVATE KEY'\)/);
    assert.match(source, /Get-ServerOrigin \$bundle\.server/);
  });
});

describe('Setup Code from the server', () => {
  const env = (extra: NodeJS.ProcessEnv = {}) => ({ AIIT_LAN_TLS_DIR: dir, API_PORT: '4000', ...extra }) as NodeJS.ProcessEnv;

  it('uses this computer, or the configured address, when the local network is not shared', async () => {
    const local = await setupCodeFor('PC-1', token, env());
    assert.ok(local.code);
    assert.deepEqual([local.server, local.anotherDevice, local.certificateIncluded], ['http://127.0.0.1:4000', false, false]);
    const configured = await setupCodeFor('PC-1', token, env({ AIIT_PUBLIC_API_URL: 'https://aiit.office.example', AIIT_PUBLIC_CA_FILE: caFile }));
    assert.ok(configured.code);
    assert.deepEqual(decodeSetupCode(configured.code), { v: 1, server: 'https://aiit.office.example', token, hostname: 'PC-1', caPem });
  });

  it('gives a reason without the token when no safe code can be made', async () => {
    const keyFile = path.join(dir, 'ca-key.pem');
    for (const extra of [{ AIIT_PUBLIC_API_URL: 'http://192.168.1.20:4000' }, { AIIT_PUBLIC_CA_FILE: keyFile }, { AIIT_PUBLIC_CA_FILE: path.join(dir, 'missing.pem') }]) {
      const result = await setupCodeFor('PC-1', token, env(extra));
      assert.equal(result.code, null);
      assert.ok(result.code === null && result.reason && !result.reason.includes(token) && !result.reason.includes(dir));
    }
  });

  it('includes the address and CA of a local-network share only while it is running', async () => {
    const web = http.createServer((_, res) => res.end());
    await new Promise<void>(resolve => web.listen(0, '127.0.0.1', resolve));
    const proxy = createLanProxy({ key, cert, hosts: ['192.168.1.20'], port: 1, webPort: (web.address() as AddressInfo).port });
    await new Promise<void>(resolve => proxy.listen(0, '127.0.0.1', resolve));
    const url = `https://192.168.1.20:${(proxy.address() as AddressInfo).port}`;
    fs.writeFileSync(path.join(dir, 'current.json'), JSON.stringify({ url, addresses: [url], caFile: path.join(dir, 'ca-key.pem') }));
    try {
      const shared = await setupCodeFor('PC-1', token, env());
      assert.ok(shared.code);
      assert.deepEqual(decodeSetupCode(shared.code), { v: 1, server: url, token, hostname: 'PC-1', caPem });
      assert.equal(shared.anotherDevice, true);
      const other = await setupCodeFor('PC-1', token, env({ AIIT_PUBLIC_API_URL: 'https://aiit.office.example' }));
      assert.ok(other.code && !other.certificateIncluded, 'the CA belongs to the share, not to another address');
    } finally { proxy.close(); proxy.closeAllConnections(); web.close(); }
    const stopped = await setupCodeFor('PC-1', token, env());
    assert.ok(stopped.code && stopped.server === 'http://127.0.0.1:4000');
  });
});
