import { createHash } from 'node:crypto';
import { Resolver } from 'node:dns/promises';
import { isIP } from 'node:net';
import { corporateRepairVersion, corporateRunbooks, type CorporateAction } from '../../../packages/shared/src/corporate-runbooks.ts';
import type { SupportedPlatform } from '../../../packages/shared/src/terminal-contracts.ts';
import { manageCorporateCache } from './corporate-cache.ts';
import { defaultExecCommand } from './telemetry/index.ts';
import type { ExecCommandFn } from './telemetry/types.ts';
import { queryWindows, windowsRecords, windowsPowerShell, windowsSystem32 } from './telemetry/windows.ts';

type Stage = 'manifest' | 'execute' | 'verify';
type Params = Record<string, string | number>;
type Command = readonly [executable: string, ...args: string[]];

interface CorporateResult {
  exitCode: number;
  report: { outcome: string; manifestDigest?: string; files?: number; bytes?: number };
}

interface Options {
  cacheRoot?: string;
  probeHost?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  execCommand?: ExecCommandFn;
  resolveDns?: (hostname: string) => Promise<boolean>;
}

const powershell = (script: string): Command => [windowsPowerShell, '-NoProfile', '-NonInteractive', '-Command',
  "$ErrorActionPreference='Stop'; " + script];

const dnsProbe = async (hostname: string) => {
  const resolver = new Resolver({ timeout: 2000, tries: 1 });
  try { return (await resolver.resolve4(hostname)).length > 0; } catch { return false; }
};

function managedProbeHost(value: string) {
  return value.length <= 253 && isIP(value) === 0 &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}\.?$/i.test(value);
}

interface RepairPlan {
  ready: boolean;
  identity: string;
  execute?: readonly Command[];
  restore?: Command;
  verify?: () => Promise<boolean>;
}

export async function runCorporateRunbook(action: CorporateAction, stage: Stage, platform: SupportedPlatform, params: Params, options: Options = {}): Promise<CorporateResult> {
  const runner = options.execCommand ?? defaultExecCommand;
  const deadline = Date.now() + (options.timeoutMs ?? (stage === 'execute' ? 25_000 : 12_000));
  const exec: ExecCommandFn = (binary, args, timeout = 2500) => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return Promise.resolve({ exitCode: 124, stdout: '', stderr: '' });
    return runner(binary, args, Math.min(timeout, remaining));
  };
  const run = ([executable, ...args]: Command, timeout = 2500) => exec(executable, args, timeout);
  const check = async (cmd: Command, timeout?: number) => (await run(cmd, timeout)).exitCode === 0;
  const digest = (identity: unknown) => createHash('sha256').update(JSON.stringify([
    'aiit-corporate-manifest-v1', corporateRunbooks[action].id, corporateRepairVersion, platform,
    params.wifiAdapter ?? null, params.cacheScope ?? null, identity,
  ])).digest('hex');

  const fail = (outcome: string) => ({ exitCode: 1, report: { outcome } });
  const success = (outcome: string, extra: Omit<CorporateResult['report'], 'outcome'> = {}) => ({ exitCode: 0, report: { outcome, ...extra } });
  try {
    if (options.signal?.aborted) return fail('CANCELLED');
    if (action === 'cache') {
      const manifest = await manageCorporateCache({
        root: options.cacheRoot, scope: String(params.cacheScope), stage, platform, execCommand: exec,
        matches: value => digest(value) === params.manifestDigest, signal: options.signal,
      });
      if (!manifest) return fail('CACHE_UNSAFE_CHANGED_OR_UNAVAILABLE');
      return stage === 'manifest'
        ? success('MANIFEST_READY', { manifestDigest: digest(manifest), files: manifest.files, bytes: manifest.bytes })
        : success(stage === 'verify' ? 'VERIFIED' : 'QUARANTINED', { files: manifest.files, bytes: manifest.bytes });
    }

    if (stage === 'verify' && action === 'wifi') {
      for (let attempt = 0; attempt < 3 && !options.signal?.aborted; attempt++) {
        const readback = await buildPlan(action, stage, platform, params, run, exec, options);
        if (readback.ready && digest(readback.identity) === params.manifestDigest && await readback.verify?.()) return success('VERIFIED');
        if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 750));
      }
      return fail('READBACK_FAILED');
    }

    const plan = await buildPlan(action, stage, platform, params, run, exec, options);
    if (!plan.ready) return fail('TARGET_UNAVAILABLE');
    const manifestDigest = digest(plan.identity);
    if (stage === 'manifest') return success('MANIFEST_READY', { manifestDigest });
    if (manifestDigest !== params.manifestDigest) return fail('MANIFEST_CHANGED');
    if (stage === 'verify') return await plan.verify?.() ? success('VERIFIED') : fail('READBACK_FAILED');

    try {
      for (const command of plan.execute ?? []) {
        if (options.signal?.aborted || Date.now() >= deadline - 4000) throw new Error('CANCELLED_OR_NO_RESTORE_WINDOW');
        if (!await check(command, 4000)) throw new Error('NATIVE_COMMAND_FAILED');
      }
    } catch {
      const restored = plan.restore ? await check(plan.restore, 4000) : null;
      return fail(restored === true ? 'EXECUTION_FAILED_RESTORE_ACCEPTED' : 'EXECUTION_FAILED');
    }
    return options.signal?.aborted ? fail('CANCELLED') : success('EXECUTED');
  } catch {
    return fail(Date.now() >= deadline ? 'TIMEOUT' : 'ADAPTER_UNAVAILABLE');
  }
}

type Run = (command: Command, timeout?: number) => ReturnType<ExecCommandFn>;
const unavailable: RepairPlan = { ready: false, identity: '' };

async function buildPlan(
  action: Exclude<CorporateAction, 'cache'>, stage: Stage, platform: SupportedPlatform, params: Params,
  run: Run, execCommand: ExecCommandFn, options: Options,
): Promise<RepairPlan> {
  const check = async (cmd: Command) => (await run(cmd)).exitCode === 0;
  if (action === 'dns') {
    const host = options.probeHost || '';
    if (!managedProbeHost(host)) return unavailable;
    const resolverAvailable: Command = platform === 'windows'
      ? powershell("if ((Get-Service -Name Dnscache).Status -ne 'Running') { exit 1 }")
      : platform === 'macos' ? ['/usr/bin/pgrep', '-x', 'mDNSResponder'] : ['/usr/bin/resolvectl', 'status'];
    const commands: Command[] = platform === 'windows' ? [[windowsSystem32 + '\\ipconfig.exe', '/flushdns']]
      : platform === 'macos' ? [['/usr/bin/dscacheutil', '-flushcache'], ['/usr/bin/killall', '-HUP', 'mDNSResponder']]
        : [['/usr/bin/resolvectl', 'flush-caches']];
    return { ready: await check(resolverAvailable), identity: host.toLowerCase(), execute: commands,
      verify: () => (options.resolveDns ?? dnsProbe)(host) };
  }

  if (action === 'printer') {
    const service: Command = platform === 'windows'
      ? powershell("if ((Get-Service -Name Spooler).Status -ne 'Running') { exit 1 }")
      : platform === 'macos' ? ['/usr/bin/lpstat', '-r'] : ['/usr/bin/systemctl', 'is-active', 'cups.service'];
    const queue: Command = platform === 'windows'
      ? powershell('if (@(Get-CimInstance Win32_PrintJob).Count -ne 0) { exit 1 }')
      : ['/usr/bin/lpstat', '-o'];
    const idle = async () => { const result = await run(queue); return result.exitCode === 0 && !result.stdout.trim(); };
    const restart: Command = platform === 'windows' ? powershell('Restart-Service -Name Spooler')
      : platform === 'macos' ? ['/bin/launchctl', 'kickstart', '-k', 'system/org.cups.cupsd']
        : ['/usr/bin/systemctl', '--no-ask-password', 'restart', 'cups.service'];
    const start: Command = platform === 'windows' ? powershell('Start-Service -Name Spooler')
      : platform === 'macos' ? ['/bin/launchctl', 'kickstart', 'system/org.cups.cupsd']
        : ['/usr/bin/systemctl', '--no-ask-password', 'start', 'cups.service'];
    return { ready: await check(service) && (stage === 'verify' || await idle()), identity: 'host-print-spooler', execute: [restart], restore: start,
      verify: async () => await check(service) && (await run(platform === 'windows'
        ? powershell('Get-CimInstance Win32_PrintJob | Out-Null') : queue)).exitCode === 0 };
  }

  const adapter = String(params.wifiAdapter);
  if (platform === 'macos') {
    if (!/^en[0-9]{1,3}$/.test(adapter)) return unavailable;
    const ports = await run(['/usr/sbin/networksetup', '-listallhardwareports']);
    if (ports.exitCode !== 0 || !ports.stdout.split(/\r?\n\r?\n/).some(block =>
      new RegExp(`^Hardware Port: (?:Wi-Fi|AirPort)\\r?$[\\s\\S]*^Device: ${adapter}\\r?$`, 'm').test(block))) return unavailable;
    const power = await run(['/usr/sbin/networksetup', '-getairportpower', adapter]);
    const on: Command = ['/usr/sbin/networksetup', '-setairportpower', adapter, 'on'];
    return { ready: power.exitCode === 0 && /: On\s*$/.test(power.stdout), identity: adapter,
      execute: [['/usr/sbin/networksetup', '-setairportpower', adapter, 'off'], on], restore: on,
      verify: async () => {
        const addr = await run(['/usr/sbin/ipconfig', 'getifaddr', adapter]);
        return addr.exitCode === 0 && isIP(addr.stdout.trim()) === 4;
      } };
  }
  if (platform === 'windows') {
    if (!/^[1-9][0-9]{0,8}$/.test(adapter)) return unavailable;
    const select = `Get-NetAdapter -Physical | Where-Object { $_.ifIndex -eq ${adapter} -and $_.NdisPhysicalMedium -in 1,9 }`;
    const interfaceInfo = windowsRecords(await queryWindows({ execCommand },
      select + ' | Select-Object InterfaceGuid,Status | ConvertTo-Json -Compress'))[0];
    if (typeof interfaceInfo?.InterfaceGuid !== 'string' || !/^[a-f0-9{}-]{36,38}$/i.test(interfaceInfo.InterfaceGuid)) return unavailable;
    const reselect = '(' + select + ` | Where-Object { $_.InterfaceGuid -eq '${interfaceInfo.InterfaceGuid}' })`;
    const control = (command: string) => powershell(`$nic=${reselect}; if (@($nic).Count -ne 1) { exit 1 }; $nic | ${command} -Confirm:$false`);
    const on = control('Enable-NetAdapter');
    return { ready: interfaceInfo.Status === 'Up', identity: interfaceInfo.InterfaceGuid,
      execute: [control('Disable-NetAdapter'), on], restore: on,
      verify: () => check(powershell(`if (-not (Get-NetIPConfiguration -InterfaceIndex ${adapter}).IPv4DefaultGateway) { exit 1 }`)) };
  }

  if (!/^[a-zA-Z][a-zA-Z0-9_.-]{0,14}$/.test(adapter)) return unavailable;
  const active = await run(['/usr/bin/nmcli', '-t', '-f', 'UUID,TYPE,DEVICE', 'connection', 'show', '--active']);
  const profile = active.stdout.split(/\r?\n/).map(line => line.split(':')).find(([, type, device]) =>
    (type === '802-11-wireless' || type === 'wifi') && device === adapter)?.[0];
  if (active.exitCode !== 0 || !profile || !/^[a-f0-9-]{36}$/i.test(profile)) return unavailable;
  const on: Command = ['/usr/bin/nmcli', '--wait', '3', 'connection', 'up', 'uuid', profile, 'ifname', adapter];
  return { ready: true, identity: profile, execute: [['/usr/bin/nmcli', '--wait', '3', 'device', 'disconnect', adapter], on],
    restore: on, verify: async () => {
      const ip = await run(['/usr/bin/nmcli', '-g', 'IP4.ADDRESS', 'device', 'show', adapter]);
      return ip.exitCode === 0 && ip.stdout.split(/\r?\n/).some(line => isIP(line.split('/')[0]) === 4);
    } };
}
