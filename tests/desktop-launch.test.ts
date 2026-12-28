/**
 * One click on AIIT starts the device agent and opens /app pinned to that computer, on Windows (tray, shortcut) and macOS
 * (AIIT.app), and other computers reach this server by its .local name, which survives a new DHCP address.
 * The Swift decisions are compiled and run here; the PowerShell ones run where PowerShell exists (build-desktop.yml).
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createLanProxy, ensureCertificates, lanNames, mdnsHostname, primaryLanName } from '../scripts/lan-https-proxy.ts';
import { setupCodeFor } from '../apps/api/src/setup-code.ts';
import { decodeSetupCode } from '../packages/shared/src/device-onboarding.ts';

const read = (file: string) => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-desktop-launch-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('Windows: a click on AIIT starts the agent and opens AIIT for this PC', () => {
  const tray = read('apps/desktop/windows/aiit-tray.ps1');
  const fn = (name: string) => {
    const start = tray.indexOf(`function ${name}`);
    assert.ok(start >= 0, name);
    return tray.slice(start, tray.indexOf('\n}\n', start) + 3);
  };

  it('a left click or a double-click on the tray icon opens AIIT, debounced to one tab', () => {
    assert.match(tray, /\$tray\.add_MouseClick\(\{ param\(\$source, \$e\) if \(\$e\.Button -eq 'Left'\) \{ Open-Portal \} \}\)/);
    assert.match(tray, /\$tray\.add_DoubleClick\(\{ Open-Portal \}\)/);
    assert.match(tray, /\$tray\.ContextMenuStrip = \$menu/, 'the right click still shows the menu');
    assert.match(fn('Open-Portal'), /TotalSeconds -lt 3\) \{ return \}/);
  });

  it('Open-Portal wakes a stopped agent before it asks for the device-signed link', () => {
    const open = fn('Open-Portal');
    assert.ok(open.indexOf('Start-AgentIfStopped') > 0 && open.indexOf('Start-AgentIfStopped') < open.indexOf('Get-LaunchUrl'));
    assert.match(fn('Start-AgentIfStopped'), /'Start' \{ Start-ScheduledTask 'AIIT Agent'/);
    // Every function Open-Portal needs is defined before the second-instance check runs it.
    const check = tray.indexOf("New-Object System.Threading.Mutex($false, 'Local\\AIIT-Tray')");
    assert.ok(check > 0);
    for (const name of ['Get-Portal', 'Get-AgentTask', 'Get-AgentDir', 'Get-LaunchUrl', 'Restart-Agent', 'Get-AgentWakeAction', 'Test-AgentReporting', 'Start-AgentIfStopped', 'Open-Portal']) {
      assert.ok(tray.indexOf(`function ${name}`) < check, name);
    }
  });

  it('runs once per user: another start opens AIIT (with -OpenPortal) and exits without a second icon', () => {
    const check = tray.indexOf('$script:instance = New-Object System.Threading.Mutex');
    const icon = tray.indexOf('$tray = New-Object System.Windows.Forms.NotifyIcon');
    assert.ok(check > 0 && check < icon);
    assert.match(tray.slice(check, icon), /if \(-not \$owned\) \{\n  if \(\$OpenPortal\) \{ Open-Portal \}\n  exit 0\n\}/);
    assert.match(tray, /\$timer\.Start\(\)\nif \(\$OpenPortal\) \{ Open-Portal \}\n\[System\.Windows\.Forms\.Application\]::Run\(\)/);
    assert.match(read('apps/desktop/windows/aiit-tray.cmd'), /aiit-tray\.ps1" -OpenPortal\r\n$/);
    // The logon task starts the tray without opening a browser at every sign-in.
    const install = read('apps/desktop/windows/install-aiit.ps1');
    assert.match(install, /\$tray = New-ScheduledTaskAction[^\n]*aiit-tray\.ps1/);
    assert.doesNotMatch(install, /-OpenPortal/);
    // The AIIT shortcut of an installed PC starts the tasks, then opens the signed link.
    const gui = read('apps/desktop/windows/aiit-setup-gui.ps1');
    assert.match(gui, /Start-Tasks \} else \{ Register-Agent \$saved \}\n    Start-Process \(Get-LaunchUrl \$saved\.portalUrl \$aiitDir\)/);
  });

  const shell = ['powershell.exe', 'pwsh'].find(name => spawnSync(name, ['-NoProfile', '-Command', 'exit 0']).status === 0);
  it('decides when to start or restart the agent', { skip: shell ? false : 'needs PowerShell', timeout: 60_000 }, () => {
    const script = path.join(dir, 'wake.ps1');
    fs.writeFileSync(script, `$ErrorActionPreference = 'Stop'
${fn('Get-AgentWakeAction')}
@(
  (Get-AgentWakeAction '' $false 0),
  (Get-AgentWakeAction 'Ready' $false 0),
  (Get-AgentWakeAction 'Disabled' $true 0),
  (Get-AgentWakeAction 'Running' $true 999),
  (Get-AgentWakeAction 'Running' $false 30),
  (Get-AgentWakeAction 'Running' $false 600)
) -join ','
`);
    assert.equal(execFileSync(shell!, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], { encoding: 'utf8' }).trim(),
      'None,Start,Start,None,None,Restart');
  });
});

describe('macOS: a click on AIIT.app starts the agent and opens AIIT for this Mac', () => {
  const main = read('apps/desktop/macos/Sources/main.swift');

  it('a reopen from the Dock, Finder or Spotlight does what the first click does, also after a background start', () => {
    const reopen = main.slice(main.indexOf('func applicationShouldHandleReopen'), main.indexOf('func applicationShouldTerminate'));
    assert.match(reopen, /openedByUser\(\)/);
    assert.doesNotMatch(reopen, /interactive/);
    const opened = main.slice(main.indexOf('func openedByUser()'), main.indexOf('func autoJoin()'));
    assert.match(opened, /case \.startAgentAndOpen: openPortal\(nil\)/);
    assert.match(opened, /case \.startServerAndOpen: startServer\(opening: ServerLauncher\.portal, signedIn: true\)/);
  });

  it('the agent is started before the device-signed link is made', () => {
    const open = main.slice(main.indexOf('func openSignedIn('), main.indexOf('@objc func enableWifiNames'));
    assert.ok(open.indexOf('ensureAgentRunning') > 0 && open.indexOf('ensureAgentRunning') < open.indexOf('launchLink('));
    const server = read('apps/desktop/macos/Sources/ServerLauncher.swift');
    assert.match(server, /if live && !signedIn \{ return \}/, 'a live server still gets its local agent back on a click');
    assert.match(read('apps/desktop/macos/Sources/Enrollment.swift'), /case \.kickstart: run\(launchctl, \["kickstart"/);
  });

  const noSwift = process.platform !== 'darwin' || spawnSync('swiftc', ['--version']).status !== 0 ? 'needs swiftc on macOS' : false;
  it('decides what to open and how to bring the agent up', { skip: noSwift, timeout: 180_000 }, () => {
    const program = path.join(dir, 'main.swift');
    fs.writeFileSync(program, `import Foundation
var out: [String] = []
for (e, p, d) in [(true, true, true), (true, false, false), (false, true, true), (false, false, true), (false, false, false)] {
  out.append(LaunchPolicy.onOpen(enrolled: e, projectFolder: p, serverDefaults: d).rawValue)
}
let running = "gui/501/com.upstra.aiit.agent = {\\n\\tactive count = 1\\n\\tstate = running\\n\\tendpoints = {\\n\\t\\tstate = active\\n\\t}\\n}"
let waiting = "gui/501/com.upstra.aiit.agent = {\\n\\tactive count = 0\\n\\tstate = not running\\n\\tlast exit code = 1\\n}"
out.append(LaunchPolicy.agentAction(newerFiles: false, loaded: true, launchctlPrint: running).rawValue)
out.append(LaunchPolicy.agentAction(newerFiles: false, loaded: true, launchctlPrint: waiting).rawValue)
out.append(LaunchPolicy.agentAction(newerFiles: false, loaded: false, launchctlPrint: "").rawValue)
out.append(LaunchPolicy.agentAction(newerFiles: true, loaded: true, launchctlPrint: running).rawValue)
// The server of an interrupted setup: portal and certificate only from defaults that belong to the same server.
let credential = Data(#"{"apiBaseUrl":"https://AIIT.example.test:8443/","deviceId":"d"}"#.utf8)
let same = Data(#"{"apiUrl":"https://aiit.example.test:8443","portalUrl":"https://portal.example.test/app","caPem":"PEM"}"#.utf8)
let other = Data(#"{"apiUrl":"https://other.example.test","portalUrl":"https://other.example.test/app","caPem":"PEM"}"#.utf8)
for (saved, defaults) in [(credential, same), (credential, other), (credential, nil), (Data("{".utf8), same), (nil, same)] as [(Data?, Data?)] {
  let server = LaunchPolicy.savedServer(credential: saved, defaults: defaults)
  out.append(server.map { "\\($0.origin)|\\($0.portal ?? "-")|\\($0.caPem ?? "-")" } ?? "nil")
}
print(out.joined(separator: ","))
`);
    const source = decodeURIComponent(new URL('../apps/desktop/macos/Sources/LaunchPolicy.swift', import.meta.url).pathname);
    execFileSync('swiftc', ['-swift-version', '5', source, program, '-o', path.join(dir, 'policy')], { stdio: 'pipe' });
    assert.equal(execFileSync(path.join(dir, 'policy'), { encoding: 'utf8' }).trim(),
      'startAgentAndOpen,startAgentAndOpen,startServerAndOpen,autoJoin,connect,none,kickstart,bootstrap,bootstrap,'
      + 'https://aiit.example.test:8443|https://portal.example.test/app|PEM,https://aiit.example.test:8443|-|-,https://aiit.example.test:8443|-|-,nil,nil');
  });

  // The real app code against a stand-in for launchctl, in its own folder: this Mac's launchd and AIIT are never touched.
  it('a connected Mac gets its agent back after an interrupted setup, a removed Node.js or a failed update', { skip: noSwift, timeout: 180_000 }, () => {
    const app = path.join(dir, 'app'), support = path.join(dir, 'support'), launchd = path.join(dir, 'launchd');
    for (const folder of [path.join(app, 'agent/apps/worker/src'), support, launchd]) fs.mkdirSync(folder, { recursive: true });
    const sources = decodeURIComponent(new URL('../apps/desktop/macos/Sources/', import.meta.url).pathname);
    const tool = path.join(app, 'AIIT-launch-test'), shippedAgent = path.join(app, 'agent/apps/worker/src/agent-cli.ts');
    execFileSync('swiftc', ['-swift-version', '5', ...fs.readdirSync(sources).filter(name => name.endsWith('.swift')).map(name => sources + name), '-o', tool], { stdio: 'pipe' });
    fs.writeFileSync(shippedAgent, '');
    fs.writeFileSync(path.join(app, 'agent/build-id'), 'one');
    fs.writeFileSync(path.join(app, 'agent/server-defaults.json'), JSON.stringify({ apiUrl: 'https://aiit.example.test:8443', portalUrl: 'https://portal.example.test/app', caPem: 'PUBLIC CA' }));
    const launchctl = path.join(launchd, 'launchctl');
    // Like launchd: after bootout the job is still listed for a moment, and bootstrap fails while it is.
    fs.writeFileSync(launchctl, `#!/bin/bash
cd "$(dirname "$0")"; echo "$1" >>calls
case "$1" in
  bootout) [[ -f state ]] || exit 3; echo 2 >ending ;;
  bootstrap) [[ -f state ]] && exit 5; echo running >state ;;
  kickstart) echo running >state ;;
  print)
    if [[ -f ending ]]; then left=$(<ending); if ((left == 0)); then rm -f ending state; else echo $((left - 1)) >ending; fi; fi
    [[ -f state ]] || exit 113
    printf 'job = {\\n\\tstate = %s\\n}\\n' "$(<state)" ;;
esac
`, { mode: 0o755 });
    const plist = path.join(support, 'agent.plist');
    const ensure = () => {
      fs.rmSync(path.join(launchd, 'calls'), { force: true });
      const run = spawnSync(tool, ['--ensure-agent', '--node-bin', process.execPath], { encoding: 'utf8', timeout: 60_000,
        env: { ...process.env, AIIT_SUPPORT_DIR: support, AIIT_AGENT_LABEL: 'test.aiit.launch', AIIT_LAUNCHCTL: launchctl } });
      const calls = fs.existsSync(path.join(launchd, 'calls')) ? fs.readFileSync(path.join(launchd, 'calls'), 'utf8').trim().split('\n') : [];
      return { status: run.status, calls };
    };
    const saved = () => JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', plist], { encoding: 'utf8' })) as { ProgramArguments: string[]; EnvironmentVariables: Record<string, string> };

    assert.deepEqual(ensure(), { status: 1, calls: [] }, 'a Mac that is not connected is left alone');

    // The credential was saved, then the setup was cut off before the background agent existed.
    fs.writeFileSync(path.join(support, 'local-device-agent.json'), JSON.stringify({ apiBaseUrl: 'https://aiit.example.test:8443', deviceId: 'device-1', credentialSecret: 'never-in-the-plist' }), { mode: 0o600 });
    const restored = ensure();
    assert.equal(restored.status, 0);
    assert.equal(restored.calls.at(-1), 'bootstrap');
    assert.equal(saved().ProgramArguments[0], process.execPath);
    const env = saved().EnvironmentVariables;
    assert.deepEqual([env.AIIT_API_URL, env.AIIT_PORTAL_URL, env.AIIT_ALLOW_NON_LOOPBACK_AGENT, fs.readFileSync(env.AIIT_AGENT_CA_FILE!, 'utf8')],
      ['https://aiit.example.test:8443', 'https://portal.example.test/app', 'true', 'PUBLIC CA']);
    assert.doesNotMatch(fs.readFileSync(plist, 'utf8'), /never-in-the-plist/);

    assert.deepEqual(ensure().calls, ['print'], 'a running agent is left alone');

    // Node.js was removed: a new one is used, and the old agent has ended before the new one starts.
    execFileSync('plutil', ['-replace', 'ProgramArguments.0', '-string', path.join(dir, 'removed-node'), plist]);
    assert.deepEqual(ensure().calls, ['print', 'bootout', 'print', 'print', 'print', 'bootstrap']);
    assert.equal(saved().ProgramArguments[0], process.execPath);

    // An update whose files cannot be installed must not leave the installed agent stopped.
    fs.writeFileSync(path.join(app, 'agent/build-id'), 'two');
    fs.rmSync(shippedAgent);
    fs.writeFileSync(path.join(launchd, 'state'), 'waiting');
    assert.deepEqual(ensure().calls, ['print', 'kickstart']);
    assert.ok(fs.existsSync(path.join(support, 'agent/apps/worker/src/agent-cli.ts')), 'the installed agent is still there');
  });

  it('disconnecting waits for the agent to end before its credential is deleted', () => {
    const source = read('apps/desktop/macos/Sources/Enrollment.swift');
    const disconnect = source.slice(source.indexOf('static func disconnect()'));
    assert.ok(disconnect.indexOf('stopAgent()') > 0 && disconnect.indexOf('stopAgent()') < disconnect.indexOf('removeItem'));
  });

  it('messages name npm, the package manager this project is run with', () => {
    for (const file of ['apps/desktop/macos/Sources/ServerLauncher.swift', 'apps/desktop/windows/start-aiit-server.ps1', 'scripts/ensure-aiit-live.ps1']) {
      assert.doesNotMatch(read(file), /pnpm install/, file);
    }
  });
});

describe('the .local name keeps devices connected when DHCP changes the address', () => {
  it('uses the Bonjour name of a Mac, or the host name with .local', () => {
    assert.equal(mdnsHostname('192-168-69-180.home', 'Tawsifs-MacBook-Pro'), 'tawsifs-macbook-pro.local');
    assert.equal(mdnsHostname('Office-Mac.local', null), 'office-mac.local');
    assert.equal(mdnsHostname('DESKTOP-AB12', null), 'desktop-ab12.local');
    assert.equal(mdnsHostname('evil.example', null), null);
    assert.equal(mdnsHostname('', 'bad name'), null);
    const entry = (address: string) => ({ address, internal: false, family: 'IPv4' as const, netmask: '', mac: '', cidr: null });
    const names = lanNames({ en0: [entry('192.168.69.180')] }, 'tawsifs-macbook-pro.local');
    assert.deepEqual(names, { ips: ['192.168.69.180'], dns: ['tawsifs-macbook-pro.local'] });
    assert.equal(primaryLanName(names), 'tawsifs-macbook-pro.local', 'the name, not the address that DHCP can move');
    assert.equal(primaryLanName({ ips: ['10.0.0.5'], dns: [] }), '10.0.0.5');
  });

  it('a new address gets a new certificate and host list without a restart, and the Setup Code carries the .local name', { timeout: 60_000 }, async () => {
    const tls = path.join(dir, 'lan-tls');
    const first = ensureCertificates(tls, { ips: ['192.168.1.20'], dns: ['office-mac.local'] });
    const web = http.createServer((req, res) => res.end(req.headers.host));
    await new Promise<void>(resolve => web.listen(0, '127.0.0.1', resolve));
    const free = http.createServer(); await new Promise<void>(resolve => free.listen(0, '127.0.0.1', resolve));
    const port = (free.address() as AddressInfo).port; await new Promise(resolve => free.close(resolve));
    const proxy = createLanProxy({ key: first.key, cert: first.cert, hosts: ['127.0.0.1', '192.168.1.20'], port, webPort: (web.address() as AddressInfo).port });
    await new Promise<void>(resolve => proxy.listen(port, '127.0.0.1', resolve));
    const ca = fs.readFileSync(first.caFile);
    const status = (host: string) => new Promise<number | undefined>((resolve, reject) => {
      https.get({ host: '127.0.0.1', port, path: '/app', agent: false, ca, headers: { host: `${host}:${port}` } }, res => { res.resume(); resolve(res.statusCode); }).on('error', reject);
    });
    try {
      assert.equal(await status('office-mac.local'), 421);
      const renewed = ensureCertificates(tls, { ips: ['192.168.1.77'], dns: ['office-mac.local'] });
      proxy.setSecureContext({ key: renewed.key, cert: renewed.cert });
      proxy.setHosts(['127.0.0.1', '192.168.1.77', 'office-mac.local']);
      assert.equal(await status('office-mac.local'), 200);
      assert.equal(await status('192.168.1.20'), 421, 'the old address is no longer answered');
      assert.deepEqual(fs.readFileSync(renewed.caFile), ca, 'devices keep the CA they already trust');

      fs.writeFileSync(path.join(tls, 'current.json'), JSON.stringify({ url: `https://office-mac.local:${port}`,
        addresses: [`https://office-mac.local:${port}`, `https://192.168.1.77:${port}`], caFile: renewed.caFile }));
      const result = await setupCodeFor('Office-PC', 'enr_' + 'a'.repeat(32), { AIIT_LAN_TLS_DIR: tls } as NodeJS.ProcessEnv);
      assert.ok(result.code, JSON.stringify(result));
      assert.deepEqual([result.server, result.certificateIncluded, result.anotherDevice], [`https://office-mac.local:${port}`, true, true]);
      assert.equal(decodeSetupCode(result.code).server, `https://office-mac.local:${port}`);
    } finally { proxy.close(); proxy.closeAllConnections(); web.close(); }
  });
});
