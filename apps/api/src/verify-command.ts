/**
 * "Verify in Terminal": one fixed, read-only command per metric or Tier 1 probe that lets the employee (or IT)
 * check AIIT's measured answer on their own machine.
 *
 * - Commands come only from the tables below, never from the model. Nothing here changes the device: they read
 *   CPU, memory, disk, ping, DNS, port reachability, print queue and audio service state, or time a download.
 * - The only user-influenced value is a DNS name or mail host, and it is accepted only after
 *   validatePublicHostname() (RFC 1123 labels, no IP literal, no internal names) or as a public IP literal.
 *   Neither can carry a space, quote, `;`, `|`, `$` or backtick, so it cannot break out of the command.
 * - This is display text for a Copy button. The API never runs it.
 */
import { isIP } from 'node:net';
import type { DeviceMetricFocus } from './device-status-intent.ts';
import { isPrivateAddress, validatePublicHostname } from './tier1-diagnostics.ts';

export type VerifyPlatform = 'macos' | 'linux' | 'windows';
export type VerifyCommand = { label: string; platform: VerifyPlatform; command: string };

const networkCommands: Record<VerifyPlatform, string> = {
  macos: 'GW=$(route -n get default | awk \'/gateway:/{print $2}\'); ping -c 5 -i 0.2 "$GW"; ping -c 5 -i 0.2 1.1.1.1; dig google.com | grep -E "status:|SERVER:|Query time:"',
  linux: 'GW=$(ip route show default | awk \'{print $3; exit}\'); ping -c 5 -i 0.2 "$GW"; ping -c 5 -i 0.2 1.1.1.1; dig google.com | grep -E "status:|SERVER:|Query time:"',
  windows: 'Test-Connection 1.1.1.1 -Count 5; Measure-Command { Resolve-DnsName google.com }',
};

/** DNS-focused network reading ("what is my DNS?"): which resolvers are in use and how long a lookup takes. */
const dnsCommands: Record<VerifyPlatform, string> = {
  // status: first, so REFUSED / SERVFAIL is never hidden behind a fast query time.
  macos: 'scutil --dns | grep nameserver | head -n 4 && dig google.com | grep -E "status:|SERVER:|Query time:"',
  linux: 'grep nameserver /etc/resolv.conf | head -n 4 && dig google.com | grep -E "status:|SERVER:|Query time:"',
  windows: 'Get-DnsClientServerAddress -AddressFamily IPv4; Measure-Command { Resolve-DnsName google.com }',
};

/** On-demand speed test. Downloads 10 MB from a public test endpoint and discards it; nothing on the device changes. */
const speedCommands: Record<VerifyPlatform, string> = {
  macos: 'networkQuality',
  linux: "curl -o /dev/null -s -w 'Download: %{speed_download} B/s\\n' https://speed.cloudflare.com/__down?bytes=10000000",
  windows: "Measure-Command { Invoke-WebRequest 'https://speed.cloudflare.com/__down?bytes=10000000' -UseBasicParsing | Out-Null }",
};
const dnsAsk = /\bdns\b|ডিএনএস/i;

const metricCommands: Record<DeviceMetricFocus, { label: string; commands: Record<VerifyPlatform, string> }> = {
  cpu: { label: 'Check CPU usage and the busiest processes', commands: {
    macos: 'top -l 2 -n 5 -o cpu -stats pid,command,cpu | tail -n 15',
    linux: 'top -bn1 -o %CPU | head -n 15',
    windows: 'Get-CimInstance Win32_Processor | Select-Object LoadPercentage',
  } },
  memory: { label: 'Check memory, swap and the largest processes', commands: {
    macos: 'vm_stat && sysctl vm.swapusage && top -l 1 -n 5 -o mem -stats pid,command,mem | tail -n 10',
    linux: 'free -h && ps -eo pid,comm,%mem --sort=-%mem | head -n 6',
    windows: 'Get-CimInstance Win32_OperatingSystem | Select-Object FreePhysicalMemory,TotalVisibleMemorySize',
  } },
  disk: { label: 'Check free disk space', commands: {
    // The APFS Data volume in decimal GB: the same figure AIIT and macOS Storage settings report ("/" is the sealed system snapshot).
    macos: 'df -H /System/Volumes/Data',
    linux: 'df -h /',
    windows: 'Get-PSDrive -PSProvider FileSystem',
  } },
  network: { label: 'Check gateway and internet ping and DNS time', commands: networkCommands },
  all: { label: 'Check CPU, memory and disk', commands: {
    macos: 'top -l 1 -n 3 -o cpu -stats pid,command,cpu,mem | head -n 15 && vm_stat | head -n 6 && df -H /System/Volumes/Data',
    linux: 'uptime && free -h && df -h /',
    windows: 'Get-CimInstance Win32_Processor | Select-Object LoadPercentage; Get-PSDrive -PSProvider FileSystem',
  } },
};

/** Normalises any platform string to one of the three; unknown platforms get the macOS command. */
export function verifyPlatform(raw: string | null | undefined): VerifyPlatform {
  return raw === 'linux' || raw === 'windows' ? raw : 'macos';
}

/** The message picks the network command: DNS asks get the resolver check, ping and other network asks the ping check. */
export function verifyCommandForMetric(focus: DeviceMetricFocus, platform: VerifyPlatform = 'macos', message = ''): VerifyCommand {
  const entry = metricCommands[focus] ?? metricCommands.all;
  const os = verifyPlatform(platform);
  if (focus === 'network' && dnsAsk.test(message.normalize('NFC'))) return { label: 'Check which DNS servers you use and the lookup time', platform: os, command: dnsCommands[os] };
  return { label: entry.label, platform: os, command: entry.commands[os] };
}

/** A public DNS name, or a public IP literal for mail hosts; null for anything else (internal, private, or with metacharacters). */
function safeHost(target: string | null | undefined, allowIp: boolean): string | null {
  if (typeof target !== 'string') return null;
  const raw = target.trim();
  if (allowIp && isIP(raw) !== 0) return isPrivateAddress(raw) ? null : raw;
  return validatePublicHostname(raw);
}

const ALLOWED_MAIL_PORTS = [25, 465, 587, 993] as const;

/** `ports` lists the mail ports the probe actually tested; only allowlisted ports are kept, defaulting to all four. */
export function verifyCommandForTier1(probe: string, platform: VerifyPlatform = 'macos', target?: string | null, ports?: readonly number[]): VerifyCommand | null {
  const os = verifyPlatform(platform);
  const unix = os !== 'windows';
  switch (probe) {
    case 'diag.network.speed_test':
      return { label: 'Run an internet speed test', platform: os, command: speedCommands[os] };
    case 'diag.network.slow_internet':
      return { label: metricCommands.network.label, platform: os, command: networkCommands[os] };
    case 'diag.network.dns_troubleshoot': {
      const host = safeHost(target, false);
      if (!host) return null;
      // Configured servers first, then the same name through the system DNS and through 8.8.8.8 / 1.1.1.1 side by side.
      const compare = `nslookup ${host}; nslookup ${host} 8.8.8.8; nslookup ${host} 1.1.1.1; nslookup -type=MX ${host} 8.8.8.8`;
      const servers = os === 'macos' ? 'scutil --dns | grep nameserver | head -n 5; ' : os === 'linux' ? "grep '^nameserver' /etc/resolv.conf | head -n 5; " : '';
      return { label: `Compare your DNS servers with public DNS for ${host}`, platform: os, command: `${servers}${compare}` };
    }
    case 'diag.mail.port_bottleneck': {
      const host = safeHost(target, true);
      if (!host) return null;
      const tested = ALLOWED_MAIL_PORTS.filter(port => !ports?.length || ports.includes(port));
      return { label: tested.length === 1 ? `Test mail port ${tested[0]} on ${host}` : `Test the mail ports on ${host}`, platform: os, command: unix
        ? `nc -vz -w 3 ${host} ${tested.join(' ')}`
        : tested.length === 1 ? `Test-NetConnection -ComputerName ${host} -Port ${tested[0]}`
          : `${tested.join(',')} | ForEach-Object { Test-NetConnection -ComputerName ${host} -Port $_ }` };
    }
    case 'diag.printer.spooler':
      return { label: 'Check the print service and queue', platform: os, command: unix
        ? 'lpstat -r && lpstat -p -d && lpstat -o' : 'Get-Service Spooler; (Get-PrintJob -PrinterName *).Count' };
    case 'diag.audio.service':
      return { label: 'Check the audio service', platform: os, command: os === 'macos'
        ? 'pgrep -x coreaudiod && echo "coreaudiod running"'
        : os === 'linux' ? 'systemctl --user status pipewire pulseaudio --no-pager' : 'Get-Service Audiosrv' };
    default:
      return null;
  }
}
