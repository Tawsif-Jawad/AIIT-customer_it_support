import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createLanProxy, ensureCertificates, isPrivateClient, lanNames, listenDualStack, rewriteHeaders } from '../scripts/lan-https-proxy.ts';

const read = (file: string) => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');

describe('local-network HTTPS proxy', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-lan-'));
  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('accepts private-network clients only', () => {
    for (const ip of ['127.0.0.1', '::1', '10.1.2.3', '172.16.0.1', '172.31.9.9', '192.168.1.20', '::ffff:192.168.1.20']) assert.equal(isPrivateClient(ip), true, ip);
    for (const ip of ['', '8.8.8.8', '172.32.0.1', '192.169.1.1', '::ffff:8.8.8.8', '2001:db8::1']) assert.equal(isPrivateClient(ip), false, ip);
    // Windows resolves a .local name to an IPv6 link-local address first; unique-local IPv6 is private too.
    for (const ip of ['fe80::1c2b:3a4d:5e6f:7081', 'fe80::1%en0', 'FE80::ABCD', 'febf::1', 'fd12:3456:789a::1', 'fc00::1']) assert.equal(isPrivateClient(ip), true, ip);
    for (const ip of ['fec0::1', 'ff02::1', '2606:4700::1111', 'fe80', 'fd']) assert.equal(isPrivateClient(ip), false, ip);
  });

  it('listens on IPv6 and IPv4 together, so a .local name that resolves to IPv6 connects', async () => {
    const server = http.createServer((req, res) => res.end(req.socket.remoteAddress ?? ''));
    await new Promise<void>(resolve => listenDualStack(server, 0, resolve));
    const port = (server.address() as AddressInfo).port;
    const fetchFrom = (host: string) => new Promise<string>((resolve, reject) => {
      http.get({ host, port, agent: false }, res => { let body = ''; res.on('data', chunk => { body += chunk; }); res.on('end', () => resolve(body)); }).on('error', reject);
    });
    try {
      assert.match(await fetchFrom('127.0.0.1'), /127\.0\.0\.1/);
      const ipv6 = Object.values(os.networkInterfaces()).flat().some(entry => entry?.family === 'IPv6' && entry.address === '::1');
      if (ipv6) assert.equal(await fetchFrom('::1'), '::1');
    } finally { server.close(); }
  });

  it('covers private addresses and the .local name of this computer', () => {
    const entry = (address: string, internal = false) => ({ address, internal, family: 'IPv4' as const, netmask: '', mac: '', cidr: null });
    assert.deepEqual(lanNames({ en0: [entry('192.168.1.20')], lo0: [entry('127.0.0.1', true)], utun: [entry('203.0.113.5')] }, 'Office-Mac.local'),
      { ips: ['192.168.1.20'], dns: ['office-mac.local'] });
    assert.deepEqual(lanNames({}, 'evil.example').dns, []);
  });

  it('maps only its own origin to loopback, so a foreign origin still reaches the API unchanged', () => {
    const hosts = new Set(['192.168.1.20:8443']);
    assert.equal(rewriteHeaders({ host: 'evil.example:8443' }, hosts, 3000), undefined);
    assert.deepEqual(rewriteHeaders({ host: '192.168.1.20:8443', origin: 'https://192.168.1.20:8443' }, hosts, 3000),
      { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000' });
    assert.equal(rewriteHeaders({ host: '192.168.1.20:8443', origin: 'https://evil.example' }, hosts, 3000)?.origin, 'https://evil.example');
  });

  it('serves the web app with a certificate that verifies against its CA and fails without it', async () => {
    const { caFile, key, cert } = ensureCertificates(dir, { ips: ['192.168.1.20'], dns: [] });
    if (process.platform !== 'win32') {
      for (const name of ['ca-key.pem', 'server-key.pem']) assert.equal(fs.statSync(path.join(dir, name)).mode & 0o077, 0, name);
    }
    const ca = fs.readFileSync(caFile);
    ensureCertificates(dir, { ips: ['10.0.0.5'], dns: [] });
    assert.deepEqual(fs.readFileSync(caFile), ca, 'a new address keeps the CA that employees already have');

    const web = http.createServer((req, res) => { res.setHeader('Set-Cookie', 'a=1; HttpOnly'); res.end(req.headers.host); });
    await new Promise<void>(resolve => web.listen(0, '127.0.0.1', resolve));
    const webPort = (web.address() as AddressInfo).port;
    const free = http.createServer(); await new Promise<void>(resolve => free.listen(0, '127.0.0.1', resolve));
    const port = (free.address() as AddressInfo).port; await new Promise(resolve => free.close(resolve));
    const proxy = createLanProxy({ key, cert, hosts: ['127.0.0.1'], port, webPort });
    await new Promise<void>(resolve => proxy.listen(port, '127.0.0.1', resolve));
    const get = (options: https.RequestOptions) => new Promise<{ status?: number; body: string; cookie?: string[] }>((resolve, reject) => {
      https.get({ host: '127.0.0.1', port, path: '/app', agent: false, ...options }, res => {
        let body = ''; res.on('data', chunk => { body += chunk; }); res.on('end', () => resolve({ status: res.statusCode, body, cookie: res.headers['set-cookie'] }));
      }).on('error', reject);
    });
    try {
      assert.deepEqual(await get({ ca }), { status: 200, body: `127.0.0.1:${webPort}`, cookie: ['a=1; HttpOnly; Secure'] });
      assert.equal((await get({ ca, headers: { host: 'localhost:1' } })).status, 421);
      await assert.rejects(get({}), /certificate/);
    } finally { proxy.close(); proxy.closeAllConnections(); web.close(); }
  });
});

describe('desktop installers', () => {
  const sources = ['apps/desktop/macos/Sources/main.swift', 'apps/desktop/macos/Sources/Enrollment.swift', 'apps/desktop/macos/Sources/SetupCode.swift', 'apps/desktop/macos/Sources/ServerLauncher.swift', 'apps/desktop/macos/Sources/WifiScanner.swift',
    'apps/desktop/macos/build.sh', 'apps/desktop/windows/aiit-setup-gui.ps1', 'apps/desktop/windows/start-aiit-server.ps1', 'apps/desktop/windows/installer.iss',
    'apps/desktop/windows/install-aiit.ps1', 'apps/desktop/windows/stop-aiit.ps1', 'apps/desktop/windows/aiit-tray.ps1', 'scripts/ensure-aiit-live.ps1', 'scripts/build-windows-exe.ps1', 'scripts/lan-https-proxy.ts',
    'scripts/ensure-aiit-live.sh', '.github/workflows/build-desktop.yml'];

  it('never turn off certificate checks or contain an enrollment token', () => {
    for (const file of sources) {
      assert.doesNotMatch(read(file), /NODE_TLS_REJECT_UNAUTHORIZED|rejectUnauthorized|SkipCertificateCheck|ServerCertificateValidationCallback|--insecure|curl\s+-\w*k|enr_[a-f0-9]{32}/, file);
    }
  });

  it('keep the token out of saved settings and command lines', () => {
    const gui = read('apps/desktop/windows/aiit-setup-gui.ps1');
    const saved = gui.slice(gui.indexOf('$settings = [pscustomobject]'), gui.indexOf('Invoke-Enrollment $settings $token'));
    assert.ok(saved.length > 0);
    assert.doesNotMatch(saved, /\$token/);
    assert.equal(gui.match(/AIIT_ENROLLMENT_TOKEN/g)?.length, 1);
    const swift = read('apps/desktop/macos/Sources/Enrollment.swift');
    assert.equal(swift.match(/AIIT_ENROLLMENT_TOKEN/g)?.length, 1);
    assert.doesNotMatch(swift.slice(swift.indexOf('func writeLaunchAgent'), swift.indexOf('static func stopAgent')), /token/i);
  });

  it('read the Setup Code in memory and never write it to a file', () => {
    const gui = read('apps/desktop/windows/aiit-setup-gui.ps1');
    // The only things the setup window writes: its settings (checked above) and the public certificate.
    const writes = gui.split('\n').filter(line => /Set-Content|Out-File|Add-Content|WriteAll|Tee-Object|Start-Transcript/.test(line)).map(line => line.trim());
    assert.equal(writes.length, 3, writes.join('\n'));
    assert.match(writes[0]!, /^\[IO\.File\]::WriteAllText\(\$caTarget, \$text/);
    assert.match(writes[1]!, /^\$settings \| ConvertTo-Json/);
    assert.match(writes[2]!, /WriteAllBytes\(\$caTarget, \$oldCa\)/);
    assert.match(gui.slice(gui.indexOf('function Save-CaText')), /^[^\n]*\n\s*if \(\$text\.Contains\('PRIVATE KEY'\)\) \{ throw/);
    const swift = read('apps/desktop/macos/Sources/SetupCode.swift');
    assert.doesNotMatch(swift, /\.write\(|UserDefaults|FileManager|print\(|NSLog/);
    for (const script of [gui, read('apps/desktop/windows/aiit-tray.ps1')]) assert.doesNotMatch(script, /Write-(?:Host|Output|Verbose|Warning)/);
  });

  it('let the tray and the menu bar move or restart the agent without a new enrollment', () => {
    const tray = read('apps/desktop/windows/aiit-tray.ps1');
    for (const label of ["'Change Server Address' + [char]0x2026", "'Restart AIIT Agent'", "'Reconnect / Setup Code' + [char]0x2026"]) assert.ok(tray.includes(`$menu.Items.Add(${label})`), label);
    const change = tray.slice(tray.indexOf('function Set-ServerAddress'), tray.indexOf("$addressItem = "));
    for (const name of ['setup.json', 'AIIT_API_URL', 'AIIT_PORTAL_URL', 'AIIT_ALLOW_NON_LOOPBACK_AGENT']) assert.ok(change.includes(name), name);
    assert.doesNotMatch(tray, /Remove-Item[^\n]*(?:local-device-agent|\.data)/);
    // The agent's task reads the saved settings at each start, so a restart is enough.
    const install = read('apps/desktop/windows/install-aiit.ps1');
    assert.ok(install.indexOf('$load = ') > 0 && install.indexOf('$run = "$load; &') > install.indexOf('$load = '));
    const menu = read('apps/desktop/macos/Sources/main.swift');
    const enrolled = menu.slice(menu.indexOf('    if ClientInstall.enrolled {\n      _ = add('));
    assert.match(enrolled, /^[^}]*"Change Server Address…"[^}]*"Restart AIIT Agent"[^}]*\}/);
  });

  it('open AIIT through the signed device link, with the plain portal address as the fallback', () => {
    const gui = read('apps/desktop/windows/aiit-setup-gui.ps1'), tray = read('apps/desktop/windows/aiit-tray.ps1');
    for (const script of [gui, tray]) {
      assert.match(script, /function Get-LaunchUrl\(/);
      assert.match(script, /--launch-url/);
    }
    assert.equal(gui.match(/Start-Process \(Get-LaunchUrl /g)?.length, 2, 'after connecting, and from the shortcut');
    assert.doesNotMatch(gui, /Start-Process \$\w+\.portalUrl/);
    assert.match(tray, /'Open Ask AIIT'\); \$open\.add_Click\(\{ Open-Portal \}\)/);
    assert.match(tray, /add_BalloonTipClicked\(\{ Open-Portal \}\)/);
    const swift = read('apps/desktop/macos/Sources/Enrollment.swift'), menu = read('apps/desktop/macos/Sources/main.swift');
    assert.match(swift, /static func launchLink[\s\S]*"--launch-url"/);
    assert.match(swift, /self\.openSignedIn\(request\.address\.portal\)/);
    assert.match(menu, /launchLink\(portal: url[^\n]*\?\? url/);
  });

  it('keep the Windows scripts readable by Windows PowerShell 5.1, which reads files without a BOM as ANSI', () => {
    for (const file of fs.readdirSync(new URL('../apps/desktop/windows/', import.meta.url)).filter(name => /\.(ps1|iss|cmd)$/.test(name))) {
      assert.match(read('apps/desktop/windows/' + file), /^[\x00-\x7f]*$/, file);
    }
  });

  it('bundle every file the agent imports', () => {
    const bundled = ['apps/worker/src/', 'packages/shared/src/'];
    const root = new URL('../', import.meta.url).href;
    const seen = new Set<string>();
    const visit = (url: string) => {
      const file = url.slice(root.length);
      if (seen.has(file)) return;
      seen.add(file);
      assert.ok(bundled.some(folder => file.startsWith(folder)), `${file} is not in the bundle`);
      for (const [, name] of fs.readFileSync(new URL(url), 'utf8').matchAll(/(?:\bfrom|\bimport|\bimport\()\s*['"]([^'"\n]+)['"]/g)) {
        if (name!.startsWith('.')) visit(new URL(name!, url).href);
        else assert.ok(name === 'zod' || name!.startsWith('node:'), `${file} imports ${name}, which the bundle does not have`);
      }
    };
    visit(root + 'apps/worker/src/agent-cli.ts');
    for (const file of ['apps/worker/src/device-agent.ts', 'apps/worker/src/device-launch.ts', 'packages/shared/src/portal-launch.ts', 'apps/worker/src/telemetry/outlook-collector.ts', 'apps/worker/src/telemetry/network-collector.ts', 'packages/shared/src/outlook-mail.ts']) assert.ok(seen.has(file), file);
    for (const script of ['scripts/build-windows-agent-zip.sh', 'scripts/build-windows-exe.ps1']) {
      const text = read(script).replaceAll('\\', '/');
      for (const folder of ['apps/worker/src', 'packages/shared/src', 'apps/desktop/windows']) assert.ok(text.includes(folder), `${script}: ${folder}`);
    }
    assert.ok(read('scripts/build-windows-agent-zip.sh').includes(`"zod":"${JSON.parse(read('package.json')).dependencies.zod}"`), 'the zip installs the project\'s zod version');
  });

  it('install for the current user only', () => {
    assert.match(read('apps/desktop/windows/installer.iss'), /^PrivilegesRequired=lowest$/m);
    assert.match(read('apps/desktop/windows/installer.iss'), /^DefaultDirName=\{localappdata\}\\AIIT$/m);
    assert.match(read('apps/desktop/macos/Sources/Enrollment.swift'), /Library\/LaunchAgents/);
  });
});

const liveScript = new URL('../scripts/ensure-aiit-live.sh', import.meta.url);
const noLsof = process.platform === 'win32' || spawnSync('lsof', ['-v']).error ? 'lsof is not available' : false;

describe('ensure-aiit-live.sh --restart', { skip: noLsof }, () => {
  // A throwaway project whose "server" answers 200 on both ports, so the real project and its .data are never used.
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-live-')));
  const write = (file: string, text: string, mode = 0o644) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text, { mode });
  };
  write('scripts/ensure-aiit-live.sh', fs.readFileSync(liveScript, 'utf8'));
  const server = "const http = require('node:http'); for (const port of [process.env.API_PORT, process.env.WEB_PORT]) http.createServer((q, s) => s.end(String(process.pid))).listen(Number(port), '127.0.0.1');";
  write('package.json', '{}');
  write('scripts/dev-live-server.ts', server);
  write('other-program.cjs', server);
  // AIIT_NODE_BIN's folder comes first on the script's PATH, so these stand in for npm and Ollama.
  write('bin/npm', `#!/bin/sh\nexec "${process.execPath}" scripts/dev-live-server.ts "$2"\n`, 0o755);
  write('bin/ollama', '#!/bin/sh\nexit 0\n', 0o755);
  const children: ChildProcess[] = [];
  const env = { ...process.env, AIIT_NODE_BIN: path.join(root, 'bin/node'), AIIT_SKIP_LOCAL_AGENT: '1', AIIT_LAN_HTTPS: '0', AIIT_START_TIMEOUT: '20' } as NodeJS.ProcessEnv;
  const run = (...args: string[]) => new Promise<{ code: number | null; log: string }>(resolve => {
    const child = spawn('bash', [path.join(root, 'scripts/ensure-aiit-live.sh'), ...args], { env, stdio: ['ignore', 'ignore', 'pipe'] });
    let log = ''; child.stderr.on('data', chunk => { log += chunk; });
    child.on('exit', code => { child.stderr.destroy(); resolve({ code, log }); });
  });
  const serving = async () => {
    try { return Number(await (await fetch(`http://127.0.0.1:${env.API_PORT}/api/health`)).text()); } catch { return undefined; }
  };
  const launch = async (file: string) => {
    const child = spawn(process.execPath, [file], { cwd: root, env, stdio: 'ignore' }); children.push(child);
    for (let i = 0; i < 100 && await serving() !== child.pid; i++) await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(await serving(), child.pid);
    return child;
  };
  before(async () => {
    const probes = [http.createServer(), http.createServer()];
    for (const probe of probes) await new Promise<void>(resolve => probe.listen(0, '127.0.0.1', resolve));
    [env.API_PORT, env.WEB_PORT] = probes.map(probe => String((probe.address() as AddressInfo).port));
    for (const probe of probes) await new Promise(resolve => probe.close(resolve));
  });
  after(async () => {
    await run('--stop');
    for (const child of children) child.kill('SIGKILL');
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('replaces a server started elsewhere, then its own, and stops it', { timeout: 60_000 }, async () => {
    const outside = await launch('scripts/dev-live-server.ts');
    const first = await run('--restart');
    assert.equal(first.code, 0, first.log);
    const firstPid = await serving();
    assert.ok(firstPid && firstPid !== outside.pid, first.log);
    assert.ok(outside.exitCode !== null || outside.signalCode !== null, 'the outside server ended');
    const second = await run('--restart');
    assert.equal(second.code, 0, second.log);
    const secondPid = await serving();
    assert.ok(secondPid && secondPid !== firstPid, second.log);
    assert.equal((await run('--stop')).code, 0);
    assert.equal(await serving(), undefined);
  });

  it('leaves another program on an AIIT port alone', { timeout: 60_000 }, async () => {
    const other = await launch('other-program.cjs');
    const result = await run('--restart');
    assert.equal(result.code, 4, result.log);
    assert.match(result.log, /left alone/);
    assert.equal(await serving(), other.pid);
  });
});

describe('plug-and-play server defaults', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-defaults-'));
  after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const write = (env: Record<string, string>) => spawnSync(process.execPath, ['apps/desktop/write-server-defaults.ts', dir],
    { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
  const file = path.join(dir, 'server-defaults.json');
  const cert = '-----BEGIN CERTIFICATE-----\nMIIBszCCAVmgAwIBAgIUQ2E=\n-----END CERTIFICATE-----\n';

  it('are written only from AIIT_DEFAULT_ settings, checked like the agent checks them', () => {
    assert.equal(write({}).status, 0);
    assert.equal(fs.existsSync(file), false, 'no server address, no plug-and-play');
    fs.writeFileSync(path.join(dir, 'ca.pem'), cert);
    const made = write({ AIIT_DEFAULT_SERVER_URL: 'https://aiit.office.example/app', AIIT_DEFAULT_JOIN_SECRET: 'office-secret', AIIT_DEFAULT_CA_FILE: path.join(dir, 'ca.pem') });
    assert.equal(made.status, 0, made.stderr);
    assert.doesNotMatch(made.stdout, /office-secret/);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { apiUrl: 'https://aiit.office.example', joinSecret: 'office-secret', caPem: cert });
    for (const env of [{ AIIT_DEFAULT_SERVER_URL: 'http://aiit.office.example' }, { AIIT_DEFAULT_JOIN_SECRET: 'x' },
      { AIIT_DEFAULT_SERVER_URL: 'https://aiit.office.example', AIIT_DEFAULT_PORTAL_URL: 'ftp://x' }] as Record<string, string>[]) {
      assert.equal(write(env).status, 1, JSON.stringify(env));
    }
    fs.writeFileSync(path.join(dir, 'key.pem'), cert + '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n');
    assert.equal(write({ AIIT_DEFAULT_SERVER_URL: 'https://aiit.office.example', AIIT_DEFAULT_CA_FILE: path.join(dir, 'key.pem') }).status, 1, 'never a private key');
    assert.equal(write({}).status, 0);
    assert.equal(fs.existsSync(file), false, 'a build without defaults removes an old file');
  });

  it('go into the Mac app and the Windows zip and installer', { skip: spawnSync('zip', ['-v']).status !== 0 && 'zip unavailable' }, () => {
    assert.match(read('apps/desktop/stage-agent.sh'), /write-server-defaults\.ts" "\$TARGET"\n[\s\S]*build-id/);
    assert.match(read('scripts/build-windows-exe.ps1'), /write-server-defaults\.ts'\) \$stage/);
    const zip = path.join(dir, 'agent.zip');
    const built = spawnSync('bash', ['scripts/build-windows-agent-zip.sh', zip], { encoding: 'utf8', env: { ...process.env, AIIT_DEFAULT_SERVER_URL: 'https://aiit.office.example' } });
    assert.equal(built.status, 0, built.stderr);
    const listing = spawnSync('unzip', ['-l', zip], { encoding: 'utf8' }).stdout;
    assert.match(listing, / server-defaults\.json\n/);
    assert.match(listing, /apps\/worker\/src\/auto-enroll\.ts/);
  });

  it('let the Mac app and the Windows setup join by themselves, and fall back to the Setup Code', () => {
    const gui = read('apps/desktop/windows/aiit-setup-gui.ps1');
    const join = gui.slice(gui.indexOf('function Invoke-AutoJoin'), gui.indexOf('$form = New-Object System.Windows.Forms.Form'));
    assert.match(join, /'apps\\worker\\src\\agent-cli\.ts --auto-enroll'/);
    assert.match(join, /'Connecting this computer to AIIT\.\.\.'/);
    assert.match(join, /Register-Agent \$joined[^\n]*\n\s*Start-Process \(\[string\]\$result\.launchUrl\)/);
    assert.match(join, /Test-Path -LiteralPath \$stateFile\) -and \(Test-Path -LiteralPath "\$aiitDir\\server-defaults\.json"\)/);
    assert.doesNotMatch(join, /joinSecret|\$token/);
    assert.ok(gui.indexOf('Invoke-AutoJoin | Out-Null') < gui.indexOf('[System.Windows.Forms.Application]::Run($form)'), 'the setup window is the fallback');
    const swift = read('apps/desktop/macos/Sources/Enrollment.swift'), menu = read('apps/desktop/macos/Sources/main.swift');
    const mac = swift.slice(swift.indexOf('static func autoJoin'), swift.indexOf('static func explainJoin'));
    assert.match(mac, /"--auto-enroll"/);
    assert.match(mac, /writeLaunchAgent[\s\S]*startAgent\(\)[\s\S]*return link/);
    assert.doesNotMatch(mac, /joinSecret/);
    assert.match(menu, /serverDefaults: ClientInstall\.hasServerDefaults\)[\s\S]*case \.autoJoin: autoJoin\(\)\n\s*case \.connect: connectDevice\(nil\)/);
    assert.match(read('apps/desktop/macos/Sources/LaunchPolicy.swift'), /return serverDefaults \? \.autoJoin : \.connect/);
    assert.match(menu, /NSWorkspace\.shared\.open\(link\)[\s\S]*self\.connectDevice\(nil\)/);
  });
});
