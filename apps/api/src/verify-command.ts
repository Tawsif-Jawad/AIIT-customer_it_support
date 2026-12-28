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
import { cleanMailPort } from '../../../packages/shared/src/outlook-mail.ts';
import { isPrivateAddress, validatePublicHostname } from './tier1-diagnostics.ts';

export type VerifyPlatform = 'macos' | 'linux' | 'windows';
export type VerifyCommand = { label: string; platform: VerifyPlatform; command: string };

/**
 * Windows commands run unchanged on Windows PowerShell 5.1 and PowerShell 7+: CIM cmdlets only (no Get-WmiObject), no `&&` or ternary.
 * Each part ends in Format-Table or a string: on one pasted line, plain objects after the first table would print as blank rows.
 */
const windowsCpuLoad = 'Get-CimInstance Win32_Processor | Format-Table Name,LoadPercentage -AutoSize';
// Win32_OperatingSystem reports KB, so KB / 1MB is GB.
const windowsMemory = "Get-CimInstance Win32_OperatingSystem | Format-Table @{N='RAM Used GB';E={[math]::Round(($_.TotalVisibleMemorySize-$_.FreePhysicalMemory)/1MB,1)}}," +
  "@{N='RAM Total GB';E={[math]::Round($_.TotalVisibleMemorySize/1MB,1)}}," +
  "@{N='% Used';E={[math]::Round(100*($_.TotalVisibleMemorySize-$_.FreePhysicalMemory)/$_.TotalVisibleMemorySize,1)}} -AutoSize";
/** Fixed local disks. A locked BitLocker volume reports no size, so its "% Used" stays empty instead of dividing by zero. */
const windowsDisk = (total: boolean) => "Get-CimInstance Win32_LogicalDisk -Filter \"DriveType=3\" | Format-Table @{N='Drive';E={$_.DeviceID}}," +
  "@{N='Used GB';E={[math]::Round(($_.Size-$_.FreeSpace)/1GB,1)}},@{N='Free GB';E={[math]::Round($_.FreeSpace/1GB,1)}}," +
  (total ? "@{N='Total GB';E={[math]::Round($_.Size/1GB,1)}}," : '') +
  "@{N='% Used';E={if($_.Size){[math]::Round(100*($_.Size-$_.FreeSpace)/$_.Size,1)}}} -AutoSize";

/** Connected interfaces and their DNS servers; interfaces without any are left out. */
const windowsDnsServers = 'Get-DnsClientServerAddress -AddressFamily IPv4 | Where-Object { $_.ServerAddresses } | Format-Table InterfaceAlias,ServerAddresses -AutoSize';
const windowsDnsLookup = '"DNS lookup: $([math]::Round((Measure-Command { Resolve-DnsName google.com }).TotalMilliseconds,1)) ms"';

const networkCommands: Record<VerifyPlatform, string> = {
  macos: 'GW=$(route -n get default | awk \'/gateway:/{print $2}\'); ping -c 5 -i 0.2 "$GW"; ping -c 5 -i 0.2 1.1.1.1; dig google.com | grep -E "status:|SERVER:|Query time:"',
  linux: 'GW=$(ip route show default | awk \'{print $3; exit}\'); ping -c 5 -i 0.2 "$GW"; ping -c 5 -i 0.2 1.1.1.1; dig google.com | grep -E "status:|SERVER:|Query time:"',
  windows: "$gw = (Get-NetRoute -DestinationPrefix '0.0.0.0/0' | Sort-Object RouteMetric | Select-Object -First 1).NextHop; " +
    "if ($gw) { Test-Connection $gw -Count 3 } else { 'No default gateway found' }; Test-Connection 1.1.1.1 -Count 5; " +
    windowsDnsLookup,
};

/** DNS-focused network reading ("what is my DNS?"): which resolvers are in use and how long a lookup takes. */
const dnsCommands: Record<VerifyPlatform, string> = {
  // status: first, so REFUSED / SERVFAIL is never hidden behind a fast query time.
  macos: 'scutil --dns | grep nameserver | head -n 4 && dig google.com | grep -E "status:|SERVER:|Query time:"',
  linux: 'grep nameserver /etc/resolv.conf | head -n 4 && dig google.com | grep -E "status:|SERVER:|Query time:"',
  windows: `${windowsDnsServers}; ${windowsDnsLookup}`,
};

/** On-demand speed test. Downloads 10 MB from a public test endpoint and discards it; nothing on the device changes. */
const speedCommands: Record<VerifyPlatform, string> = {
  macos: 'networkQuality',
  linux: "curl -o /dev/null -s -w 'Download: %{speed_download} B/s\\n' https://speed.cloudflare.com/__down?bytes=10000000",
  // 10 MB = 80 megabits, kept in memory only; `$null =` because `| Out-Null` can stream every byte through the timed pipeline. Without the catch, a failed download would still print a (very high) speed.
  windows: "try { $t = (Measure-Command { $null = (New-Object Net.WebClient).DownloadData('https://speed.cloudflare.com/__down?bytes=10000000') }).TotalSeconds; " +
    '"Download: $([math]::Round(80 / $t, 1)) Mbps ($([math]::Round($t, 2)) s)" } catch { "Download test failed: $($_.Exception.Message)" }',
};
const dnsAsk = /\bdns\b|ডিএনএস/i;

const metricCommands: Record<DeviceMetricFocus, { label: string; commands: Record<VerifyPlatform, string> }> = {
  cpu: { label: 'Check CPU usage and the busiest processes', commands: {
    macos: 'top -l 2 -n 5 -o cpu -stats pid,command,cpu | tail -n 15',
    linux: 'top -bn1 -o %CPU | head -n 15',
    windows: `${windowsCpuLoad}; Get-Process | Sort-Object CPU -Descending | Select-Object -First 5 Name,Id,@{N='CPU_s';E={[math]::Round($_.CPU,1)}} | Format-Table -AutoSize`,
  } },
  memory: { label: 'Check memory usage and the heaviest processes', commands: {
    macos: 'vm_stat && sysctl vm.swapusage && top -l 1 -n 5 -o mem -stats pid,command,mem | tail -n 10',
    linux: 'free -h && ps -eo pid,comm,%mem --sort=-%mem | head -n 6',
    windows: `${windowsMemory}; Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 5 Name,Id,@{N='RAM_MB';E={[math]::Round($_.WorkingSet64/1MB,0)}} | Format-Table -AutoSize`,
  } },
  disk: { label: 'Check free disk space', commands: {
    // The APFS Data volume in decimal GB: the same figure AIIT and macOS Storage settings report ("/" is the sealed system snapshot).
    macos: 'df -H /System/Volumes/Data',
    linux: 'df -h /',
    windows: windowsDisk(true),
  } },
  network: { label: 'Check gateway and internet ping and DNS time', commands: networkCommands },
  wifi: { label: 'List nearby Wi-Fi networks and their signal', commands: {
    // From the current network to the end of the report; only the lines with a reading.
    macos: "system_profiler SPAirPortDataType | awk '/Current Network Information:/,0' | grep -E 'Current Network|Other Local|Channel:|Signal / Noise:|Security:|Transmit Rate:'",
    linux: 'nmcli dev wifi list',
    windows: 'netsh wlan show interfaces | findstr /R "SSID Signal Channel"; netsh wlan show networks mode=bssid',
  } },
  all: { label: 'Check CPU, memory and disk', commands: {
    macos: 'top -l 1 -n 3 -o cpu -stats pid,command,cpu,mem | head -n 15 && vm_stat | head -n 6 && df -H /System/Volumes/Data',
    linux: 'uptime && free -h && df -h /',
    windows: `${windowsCpuLoad}; ${windowsMemory}; ${windowsDisk(false)}`,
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
  if (focus === 'wifi' && os === 'macos') return { label: 'Check Wi-Fi signal and channels (macOS hides SSID names in Terminal)', platform: os, command: entry.commands[os] };
  return { label: entry.label, platform: os, command: entry.commands[os] };
}

/** A public DNS name, or a public IP literal for mail hosts; null for anything else (internal, private, or with metacharacters). */
function safeHost(target: string | null | undefined, allowIp: boolean): string | null {
  if (typeof target !== 'string') return null;
  const raw = target.trim();
  if (allowIp && isIP(raw) !== 0) return isPrivateAddress(raw) ? null : raw;
  return validatePublicHostname(raw);
}

/** Outlook's incoming and outgoing server, for diag.mail.outlook_check. */
export interface OutlookVerifyTargets { incoming: { host: string; port: number } | null; outgoing: { host: string; port: number } | null }

const ALLOWED_MAIL_PORTS = [25, 465, 587, 993] as const;

/** `ports` lists the mail ports the probe actually tested; only allowlisted ports are kept, defaulting to all four. */
export function verifyCommandForTier1(probe: string, platform: VerifyPlatform = 'macos', target?: string | null, ports?: readonly number[],
  outlook?: OutlookVerifyTargets): VerifyCommand | null {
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
      const servers = os === 'macos' ? 'scutil --dns | grep nameserver | head -n 5; ' : os === 'linux' ? "grep '^nameserver' /etc/resolv.conf | head -n 5; " : `${windowsDnsServers}; `;
      return { label: `Compare your DNS servers with public DNS for ${host}`, platform: os, command: `${servers}${compare}` };
    }
    case 'diag.network.traceroute': {
      const host = safeHost(target, true);
      if (!host) return null;
      return { label: `Trace the network route to ${host}`, platform: os, command: unix
        ? `traceroute -n -m 15 -q 3 -w 1 ${host}` : `tracert -d -h 15 -w 1000 ${host}` };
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
    case 'diag.mail.outlook_check': {
      // A server with an unsafe host or port is left out. The route goes to the outgoing server, or the incoming one without it.
      const servers = [outlook?.incoming, outlook?.outgoing].flatMap(item => {
        const host = safeHost(item?.host, true);
        const port = typeof item?.port === 'number' ? cleanMailPort(item.port) : null;
        return host && port ? [{ host, port }] : [];
      });
      const last = servers.at(-1);
      if (!last) return null;
      return { label: 'Test your Outlook mail servers and the route to them', platform: os, command: [
        ...servers.map(({ host, port }) => unix ? `nc -vz -w 3 ${host} ${port}` : `Test-NetConnection -ComputerName ${host} -Port ${port}`),
        unix ? `traceroute -n -m 15 -q 3 -w 1 ${last.host}` : `tracert -d -h 15 -w 1000 ${last.host}`].join('; ') };
    }
    case 'diag.printer.spooler':
      return { label: 'Check the print service and queue', platform: os, command: unix
        ? 'lpstat -r; lpstat -p -d; lpstat -o' : 'Get-Service Spooler | Format-Table Name,Status,StartType -AutoSize; "Queued print jobs: $((Get-Printer -ErrorAction SilentlyContinue | ForEach-Object { Get-PrintJob -PrinterName $_.Name -ErrorAction SilentlyContinue } | Measure-Object).Count)"' };
    case 'diag.audio.service':
      return { label: 'Check the audio service', platform: os, command: os === 'macos'
        ? 'pgrep -x coreaudiod && echo "coreaudiod running"'
        : os === 'linux' ? 'systemctl --user status pipewire pulseaudio --no-pager' : 'Get-Service Audiosrv | Format-Table Name,Status,StartType -AutoSize' };
    default:
      return null;
  }
}
