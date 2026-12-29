/**
 * @it-support/shared — Centrally Managed Approved Command & Runbook Registry
 * Defines all permitted diagnostic commands and automated repair runbooks,
 * parameter validation rules, risk classifications, approval bindings, and disabled high-risk stubs.
 *
 * Security Invariant: No arbitrary command string can bypass this registry.
 * Execution adapters strictly use fixed executables and validated argument arrays (execFile/spawn with shell: false).
 */

import {
  APPROVED_DIAGNOSTIC_DESTINATIONS,
  APPROVED_SERVICE_NAMES,
  APPROVED_TEMP_SUBDIRS,
  type CommandRegistryEntry,
  type SupportedPlatform,
} from './terminal-contracts.ts';
import { ValidationError } from './index.ts';
import {
  WINDOWS_AGENT_HEALTH,
  WINDOWS_APPLICATION_ERRORS,
  WINDOWS_CONNECTIVITY_CHECK,
  WINDOWS_CPU_MEMORY,
  WINDOWS_DNS_RESOLUTION,
  WINDOWS_NETWORK_ADAPTERS,
  WINDOWS_SERVICE_STATUS,
  WINDOWS_UPTIME,
} from './windows-diagnostics.ts';

export const WINDOWS_STORAGE = 'diag.windows.fixed_storage';

export const TERMINAL_COMMAND_REGISTRY: readonly CommandRegistryEntry[] = [
  // ==========================================================================
  // 1. NETWORK DIAGNOSTICS (LOW RISK)
  // ==========================================================================
  {
    id: 'diag.network.ip_config',
    version: '1.0.0',
    name: 'IP & Network Interface Configuration',
    description: 'Inspects active IP addresses, subnet masks, and interface configuration on the managed device.',
    category: 'NETWORK',
    kind: 'DIAGNOSTIC',
    supportedPlatforms: ['windows', 'linux', 'macos'],
    adapters: {
      windows: {
        executable: 'powershell.exe',
        argsTemplate: ['-NoProfile', '-NonInteractive', '-Command', 'Get-NetIPConfiguration | Select-Object InterfaceAlias,IPv4Address,IPv4DefaultGateway,DNSServer | Format-List'],
        shellFamily: 'powershell',
        requiresElevation: false,
        supported: true,
        verificationNote: 'Adapter implemented with fixed argument array; requires Windows host for live OS execution.',
      },
      linux: {
        executable: 'ip',
        argsTemplate: ['-brief', 'addr', 'show'],
        shellFamily: 'bash',
        requiresElevation: false,
        supported: true,
        verificationNote: 'Adapter implemented using iproute2; requires Linux host for live OS execution.',
      },
      macos: {
        executable: '/sbin/ifconfig',
        argsTemplate: ['-a'],
        shellFamily: 'zsh',
        requiresElevation: false,
        supported: true,
      },
    },
    allowedParameters: [],
    requiredPrivilege: 'STANDARD_AGENT',
    riskLevel: 'LOW',
    requiresHumanApproval: false,
    requiredApprovalRole: null,
    allowAiAutoSelection: true,
    networkDisruptionRisk: false,
    idempotent: true,
    maxExecutionTimeMs: 10_000,
    expectedOutputSummary: 'Interface names, operational flags, and assigned IPv4/IPv6 addresses.',
    enabled: true,
  },
  {
    id: 'diag.network.adapter_status',
    version: '1.0.0',
    name: 'Network Adapter Hardware & Link Status',
    description: 'Lists physical and virtual network adapters and their link status.',
    category: 'NETWORK',
    kind: 'DIAGNOSTIC',
    supportedPlatforms: ['windows', 'linux', 'macos'],
    adapters: {
      windows: {
        executable: 'powershell.exe',
        argsTemplate: ['-NoProfile', '-NonInteractive', '-Command', 'Get-NetAdapter | Select-Object Name,InterfaceDescription,Status,LinkSpeed | Format-Table -AutoSize'],
        shellFamily: 'powershell',
        requiresElevation: false,
        supported: true,
      },
      linux: {
        executable: 'ip',
        argsTemplate: ['-stats', 'link', 'show'],
        shellFamily: 'bash',
        requiresElevation: false,
        supported: true,
      },
      macos: {
        executable: '/usr/sbin/networksetup',
        argsTemplate: ['-listallhardwareports'],
        shellFamily: 'zsh',
        requiresElevation: false,
        supported: true,
      },
    },
    allowedParameters: [],
    requiredPrivilege: 'STANDARD_AGENT',
    riskLevel: 'LOW',
    requiresHumanApproval: false,
    requiredApprovalRole: null,
    allowAiAutoSelection: true,
    networkDisruptionRisk: false,
    idempotent: true,
    maxExecutionTimeMs: 10_000,
    expectedOutputSummary: 'Hardware ports, device identifiers, and link state.',
    enabled: true,
  },
  {
    id: 'diag.network.gateway_connectivity',
    version: '1.0.0',
    name: 'Loopback / Approved Gateway Connectivity Check',
    description: 'Verifies ICMP reachability to an explicitly allowlisted loopback or synthetic gateway target.',
    category: 'NETWORK',
    kind: 'DIAGNOSTIC',
    supportedPlatforms: ['windows', 'linux', 'macos'],
    adapters: {
      windows: {
        executable: 'ping.exe',
        argsTemplate: ['-n', '2', '-w', '2000', '{{destination}}'],
        shellFamily: 'cmd',
        requiresElevation: false,
        supported: true,
      },
      linux: {
        executable: 'ping',
        argsTemplate: ['-c', '2', '-W', '2', '{{destination}}'],
        shellFamily: 'bash',
        requiresElevation: false,
        supported: true,
      },
      macos: {
        executable: '/sbin/ping',
        argsTemplate: ['-c', '2', '-t', '3', '{{destination}}'],
        shellFamily: 'zsh',
        requiresElevation: false,
        supported: true,
      },
    },
    allowedParameters: [
      {
        name: 'destination',
        label: 'Approved Target Host',
        description: 'Destination restricted by policy allowlist to prevent arbitrary network scanning.',
        type: 'hostname_allowlisted',
        required: false,
        defaultValue: '127.0.0.1',
        allowedValues: [...APPROVED_DIAGNOSTIC_DESTINATIONS],
      },
    ],
    requiredPrivilege: 'STANDARD_AGENT',
    riskLevel: 'LOW',
    requiresHumanApproval: false,
    requiredApprovalRole: null,
    allowAiAutoSelection: true,
    networkDisruptionRisk: false,
    idempotent: true,
    maxExecutionTimeMs: 12_000,
    expectedOutputSummary: 'ICMP echo reply statistics and round-trip latency.',
    enabled: true,
  },
  {
    id: 'diag.network.dns_resolution',
    version: '1.0.0',
    name: 'DNS Resolver Configuration & Lookup Check',
    description: 'Inspects configured DNS resolvers and tests resolution for an allowlisted hostname.',
    category: 'NETWORK',
    kind: 'DIAGNOSTIC',
    supportedPlatforms: ['windows', 'linux', 'macos'],
    adapters: {
      windows: {
        executable: 'powershell.exe',
        argsTemplate: ['-NoProfile', '-NonInteractive', '-Command', 'Get-DnsClientServerAddress -AddressFamily IPv4 | Select-Object InterfaceAlias,ServerAddresses | Format-Table -AutoSize'],
        shellFamily: 'powershell',
        requiresElevation: false,
        supported: true,
      },
      linux: {
        executable: 'getent',
        argsTemplate: ['hosts', '{{queryHost}}'],
        shellFamily: 'bash',
        requiresElevation: false,
        supported: true,
      },
      macos: {
        executable: '/usr/sbin/scutil',
        argsTemplate: ['--dns'],
        shellFamily: 'zsh',
        requiresElevation: false,
        supported: true,
      },
    },
    allowedParameters: [
      {
        name: 'queryHost',
        label: 'Allowlisted Hostname',
        description: 'Hostname to resolve (restricted to policy allowlist).',
        type: 'hostname_allowlisted',
        required: false,
        defaultValue: 'localhost',
        allowedValues: [...APPROVED_DIAGNOSTIC_DESTINATIONS],
      },
    ],
    requiredPrivilege: 'STANDARD_AGENT',
    riskLevel: 'LOW',
    requiresHumanApproval: false,
    requiredApprovalRole: null,
    allowAiAutoSelection: true,
    networkDisruptionRisk: false,
    idempotent: true,
    maxExecutionTimeMs: 10_000,
    expectedOutputSummary: 'Configured DNS resolver list and lookup verification.',
    enabled: true,
  },
  {
    id: 'diag.network.routing_table',
    version: '1.0.0',
    name: 'Network Routing Table Inspection',
    description: 'Displays the IPv4/IPv6 routing table to diagnose default gateway or VPN split-tunnel issues.',
    category: 'NETWORK',
    kind: 'DIAGNOSTIC',
    supportedPlatforms: ['windows', 'linux', 'macos'],
    adapters: {
      windows: {
        executable: 'powershell.exe',
        argsTemplate: ['-NoProfile', '-NonInteractive', '-Command', 'Get-NetRoute -AddressFamily IPv4 | Select-Object DestinationPrefix,NextHop,RouteMetric,InterfaceAlias | Format-Table -AutoSize'],
        shellFamily: 'powershell',
        requiresElevation: false,
        supported: true,
      },
      linux: {
        executable: 'ip',
        argsTemplate: ['route', 'show'],
        shellFamily: 'bash',
        requiresElevation: false,
        supported: true,
      },
      macos: {
        executable: '/usr/sbin/netstat',
        argsTemplate: ['-rn', '-f', 'inet'],
        shellFamily: 'zsh',
        requiresElevation: false,
        supported: true,
      },
    },
    allowedParameters: [],
    requiredPrivilege: 'STANDARD_AGENT',
    riskLevel: 'LOW',
    requiresHumanApproval: false,
    requiredApprovalRole: null,
    allowAiAutoSelection: true,
    networkDisruptionRisk: false,
    idempotent: true,
    maxExecutionTimeMs: 10_000,
    expectedOutputSummary: 'Active IPv4 routing entries and default gateway.',
    enabled: true,
  },
  {
    id: 'diag.network.approved_destination_check',
    version: '1.0.0',
    name: 'Approved Destination Port Connectivity',
    description: 'Tests TCP/local reachability to an allowlisted destination and approved service port.',
    category: 'NETWORK',
    kind: 'DIAGNOSTIC',
    supportedPlatforms: ['windows', 'linux', 'macos'],
    adapters: {
      windows: {
        executable: 'powershell.exe',
        argsTemplate: ['-NoProfile', '-NonInteractive', '-Command', 'Test-NetConnection -ComputerName {{destination}} -Port {{port}} -InformationLevel Detailed'],
        shellFamily: 'powershell',
        requiresElevation: false,
        supported: true,
      },
      linux: {
        executable: 'node',
        argsTemplate: ['-e', 'const net=require("node:net");const s=net.connect({host:process.argv[1],port:Number(process.argv[2]),timeout:2500},()=>{console.log("TCP_CONNECTED "+process.argv[1]+":"+process.argv[2]);s.end();});s.on("timeout",()=>{console.error("TCP_TIMEOUT");s.destroy();process.exit(1);});s.on("error",(e)=>{console.error("TCP_UNREACHABLE "+e.code);process.exit(1);});', '{{destination}}', '{{port}}'],
        shellFamily: 'direct',
        requiresElevation: false,
        supported: true,
      },
      macos: {
        executable: '/usr/bin/env',
        argsTemplate: [process.execPath, '-e', 'const net=require("node:net");const s=net.connect({host:process.argv[1],port:Number(process.argv[2]),timeout:2500},()=>{console.log("TCP_CONNECTED "+process.argv[1]+":"+process.argv[2]);s.end();});s.on("timeout",()=>{console.error("TCP_TIMEOUT");s.destroy();process.exit(1);});s.on("error",(e)=>{console.error("TCP_UNREACHABLE "+(e.code||e.message));process.exit(1);});', '{{destination}}', '{{port}}'],
        shellFamily: 'direct',
        requiresElevation: false,
        supported: true,
      },
    },
    allowedParameters: [
      {
        name: 'destination',
        label: 'Allowlisted Destination',
        description: 'Must be an approved loopback or synthetic endpoint.',
        type: 'hostname_allowlisted',
        required: false,
        defaultValue: '127.0.0.1',
        allowedValues: ['127.0.0.1', 'localhost'],
      },
      {
        name: 'port',
        label: 'Approved Service Port',
        description: 'Port number between 80 and 65535.',
        type: 'integer',
        required: false,
        defaultValue: 4000,
        min: 80,
        max: 65535,
      },
    ],
    requiredPrivilege: 'STANDARD_AGENT',
    riskLevel: 'LOW',
    requiresHumanApproval: false,
    requiredApprovalRole: null,
    allowAiAutoSelection: true,
    networkDisruptionRisk: false,
    idempotent: true,
    maxExecutionTimeMs: 8_000,
    expectedOutputSummary: 'TCP handshake status against allowlisted endpoint.',
    enabled: true,
  },

  // ==========================================================================
  // 2. SYSTEM DIAGNOSTICS (LOW RISK)
  // ==========================================================================
  {
    id: 'diag.system.os_info',
    version: '1.0.0',
    name: 'Operating System & Kernel Information',
    description: 'Retrieves operating system name, kernel version, and architecture.',
    category: 'SYSTEM',
    kind: 'DIAGNOSTIC',
    supportedPlatforms: ['windows', 'linux', 'macos'],
    adapters: {
      windows: {
        executable: 'powershell.exe',
        argsTemplate: ['-NoProfile', '-NonInteractive', '-Command', 'Get-ComputerInfo -Property OsName,OsVersion,OsArchitecture,CsName | Format-List'],
        shellFamily: 'powershell',
        requiresElevation: false,
        supported: true,
      },
      linux: {
        executable: 'uname',
        argsTemplate: ['-srmo'],
        shellFamily: 'bash',
        requiresElevation: false,
        supported: true,
      },
      macos: {
        executable: '/usr/bin/sw_vers',
        argsTemplate: [],
        shellFamily: 'zsh',
        requiresElevation: false,
        supported: true,
      },
    },
    allowedParameters: [],
    requiredPrivilege: 'STANDARD_AGENT',
    riskLevel: 'LOW',
    requiresHumanApproval: false,
    requiredApprovalRole: null,
    allowAiAutoSelection: true,
    networkDisruptionRisk: false,
    idempotent: true,
    maxExecutionTimeMs: 8_000,
    expectedOutputSummary: 'OS product name, build/kernel version, and architecture.',
    enabled: true,
  },
  {
    id: 'diag.system.hostname_uptime',
    version: '1.0.0',
    name: 'Computer Hostname & System Uptime',
    description: 'Reports workstation hostname, boot uptime, and 1/5/15-minute load averages.',
    category: 'SYSTEM',
    kind: 'DIAGNOSTIC',
    supportedPlatforms: ['windows', 'linux', 'macos'],
    adapters: {
      windows: {
        executable: 'powershell.exe',
        argsTemplate: ['-NoProfile', '-NonInteractive', '-Command', '[PSCustomObject]@{Hostname=$env:COMPUTERNAME; Uptime=((Get-Date)-(Get-CimInstance Win32_OperatingSystem).LastBootUpTime).ToString()} | Format-List'],
        shellFamily: 'powershell',
        requiresElevation: false,
        supported: true,
      },
      linux: {
        executable: 'uptime',
        argsTemplate: [],
        shellFamily: 'bash',
        requiresElevation: false,
        supported: true,
      },
      macos: {
        executable: '/usr/bin/uptime',
        argsTemplate: [],
        shellFamily: 'zsh',
        requiresElevation: false,
        supported: true,
      },
    },
    allowedParameters: [],
    requiredPrivilege: 'STANDARD_AGENT',
    riskLevel: 'LOW',
    requiresHumanApproval: false,
    requiredApprovalRole: null,
    allowAiAutoSelection: true,
    networkDisruptionRisk: false,
    idempotent: true,
    maxExecutionTimeMs: 8_000,
    expectedOutputSummary: 'Current time, system uptime duration, user count, and load average.',
    enabled: true,
  },
  {
    id: 'diag.system.cpu_memory',
    version: '1.0.0',
    name: 'CPU & Memory Resource Inspection',
    description: 'Inspects CPU core utilization and physical/virtual memory pressure.',
    category: 'SYSTEM',
    kind: 'DIAGNOSTIC',
    supportedPlatforms: ['windows', 'linux', 'macos'],
    adapters: {
      windows: {
        executable: 'powershell.exe',
        argsTemplate: ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_OperatingSystem | Select-Object TotalVisibleMemorySize,FreePhysicalMemory | Format-List'],
        shellFamily: 'powershell',
        requiresElevation: false,
        supported: true,
      },
      linux: {
        executable: 'free',
        argsTemplate: ['-m'],
        shellFamily: 'bash',
        requiresElevation: false,
        supported: true,
      },
      macos: {
        executable: '/usr/bin/vm_stat',
        argsTemplate: [],
        shellFamily: 'zsh',
        requiresElevation: false,
        supported: true,
      },
    },
    allowedParameters: [],
    requiredPrivilege: 'STANDARD_AGENT',
    riskLevel: 'LOW',
    requiresHumanApproval: false,
    requiredApprovalRole: null,
    allowAiAutoSelection: true,
    networkDisruptionRisk: false,
    idempotent: true,
    maxExecutionTimeMs: 10_000,
    expectedOutputSummary: 'Memory page statistics, free/active memory, and swap activity.',
    enabled: true,
  },
  {
    id: 'diag.system.disk_storage',
    version: '1.0.0',
    name: 'Disk Capacity & Available Storage',
    description: 'Checks mounted filesystem capacity, used space, and available free storage.',
    category: 'SYSTEM',
    kind: 'DIAGNOSTIC',
    supportedPlatforms: ['windows', 'linux', 'macos'],
    adapters: {
      windows: {
        executable: 'powershell.exe',
        argsTemplate: ['-NoProfile', '-NonInteractive', '-Command', 'Get-PSDrive -PSProvider FileSystem | Select-Object Name,Used,Free | Format-Table -AutoSize'],
        shellFamily: 'powershell',
        requiresElevation: false,
        supported: true,
      },
      linux: {
        executable: 'df',
        argsTemplate: ['-h', '-P'],
        shellFamily: 'bash',
        requiresElevation: false,
        supported: true,
      },
      macos: {
        executable: '/bin/df',
        argsTemplate: ['-h', '/'],
        shellFamily: 'zsh',
        requiresElevation: false,
        supported: true,
      },
    },
    allowedParameters: [],
    requiredPrivilege: 'STANDARD_AGENT',
    riskLevel: 'LOW',
    requiresHumanApproval: false,
    requiredApprovalRole: null,
    allowAiAutoSelection: true,
    networkDisruptionRisk: false,
    idempotent: true,
    maxExecutionTimeMs: 8_000,
    expectedOutputSummary: 'Filesystem size, used bytes, available storage, and mount capacity percentage.',
    enabled: true,
  },
  {
    id: WINDOWS_STORAGE,
    version: '1.0.0',
    name: 'Windows Fixed Volume Capacity',
    description: 'Reads local fixed drive capacity in MiB with a fixed CIM query.',
    category: 'SYSTEM',
    kind: 'DIAGNOSTIC',
    supportedPlatforms: ['windows'],
    adapters: {
      windows: {
        executable: 'powershell.exe',
        argsTemplate: ['-NoProfile', '-NonInteractive', '-Command', '$ErrorActionPreference = "Stop"; $volumes = @(Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | Select-Object DeviceID,@{Name="SizeMiB";Expression={[long][Math]::Floor($_.Size / 1MB)}},@{Name="FreeMiB";Expression={[long][Math]::Floor($_.FreeSpace / 1MB)}}); ConvertTo-Json -InputObject $volumes -Compress'],
        shellFamily: 'powershell',
        requiresElevation: false,
        supported: true,
      },
    },
    allowedParameters: [],
    requiredPrivilege: 'STANDARD_AGENT',
    riskLevel: 'LOW',
    requiresHumanApproval: false,
    requiredApprovalRole: null,
    allowAiAutoSelection: true,
    networkDisruptionRisk: false,
    idempotent: true,
    maxExecutionTimeMs: 8_000,
    expectedOutputSummary: 'Fixed local drive letters, capacity and available space in MiB.',
    enabled: true,
  },
  {
    id: WINDOWS_CPU_MEMORY,
    version: '1.0.0',
    name: 'Windows CPU Utilization & Memory Pressure',
    description: 'Reads processor load, logical core count, physical RAM, and commit memory pressure in MiB via fixed CIM queries.',
    category: 'SYSTEM',
    kind: 'DIAGNOSTIC',
    supportedPlatforms: ['windows'],
    adapters: {
      windows: {
        executable: 'powershell.exe',
        argsTemplate: [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '$ErrorActionPreference = "Stop"; $cpus = @(Get-CimInstance Win32_Processor); $load = if ($cpus.Count -gt 0) { [double][Math]::Round(($cpus | Measure-Object -Property LoadPercentage -Average).Average, 2) } else { 0 }; $cores = [int](($cpus | Measure-Object -Property NumberOfLogicalProcessors -Sum).Sum); $os = Get-CimInstance Win32_OperatingSystem; $out = [ordered]@{ CpuLoadPercent = $load; LogicalProcessors = [Math]::Max(1, $cores); TotalMemoryMiB = [int][Math]::Floor($os.TotalVisibleMemorySize / 1KB); FreeMemoryMiB = [int][Math]::Floor($os.FreePhysicalMemory / 1KB); TotalCommitMiB = [int][Math]::Floor($os.TotalVirtualMemorySize / 1KB); FreeCommitMiB = [int][Math]::Floor($os.FreeVirtualMemory / 1KB) }; ConvertTo-Json -InputObject $out -Compress',
        ],
        shellFamily: 'powershell',
        requiresElevation: false,
        supported: true,
      },
    },
    allowedParameters: [],
    requiredPrivilege: 'STANDARD_AGENT',
    riskLevel: 'LOW',
    requiresHumanApproval: false,
    requiredApprovalRole: null,
    allowAiAutoSelection: true,
    networkDisruptionRisk: false,
    idempotent: true,
    maxExecutionTimeMs: 10_000,
    expectedOutputSummary: 'Structured JSON with CPU load percentage, logical cores, physical RAM MiB, and commit memory MiB.',
    enabled: true,
  },
  {
    id: WINDOWS_UPTIME,
    version: '1.0.0',
    name: 'Windows OS Build & Device Uptime',
    description: 'Reads Windows product caption, version, build number, architecture, and boot uptime in seconds via CIM.',
    category: 'SYSTEM',
    kind: 'DIAGNOSTIC',
    supportedPlatforms: ['windows'],
    adapters: {
      windows: {
        executable: 'powershell.exe',
        argsTemplate: [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '$ErrorActionPreference = "Stop"; $os = Get-CimInstance Win32_OperatingSystem; $boot = $os.LastBootUpTime.ToUniversalTime(); $uptime = [int][Math]::Max(0, [Math]::Floor(([DateTime]::UtcNow - $boot).TotalSeconds)); $out = [ordered]@{ Caption = [string]$os.Caption; Version = [string]$os.Version; BuildNumber = [string]$os.BuildNumber; Architecture = [string]$os.OSArchitecture; UptimeSeconds = $uptime; LastBootUtc = $boot.ToString("yyyy-MM-ddTHH:mm:ss.fffZ") }; ConvertTo-Json -InputObject $out -Compress',
        ],
        shellFamily: 'powershell',
        requiresElevation: false,
        supported: true,
      },
    },
    allowedParameters: [],
    requiredPrivilege: 'STANDARD_AGENT',
    riskLevel: 'LOW',
    requiresHumanApproval: false,
    requiredApprovalRole: null,
    allowAiAutoSelection: true,
    networkDisruptionRisk: false,
    idempotent: true,
    maxExecutionTimeMs: 8_000,
    expectedOutputSummary: 'Structured JSON with Windows edition, build, architecture, uptime seconds, and UTC boot timestamp.',
    enabled: true,
  },
  {
    id: WINDOWS_NETWORK_ADAPTERS,
    version: '1.0.0',
    name: 'Windows Network Adapter Status',
    description: 'Reads up to 32 Windows network adapters with operational state, link speed in Mbps, and virtual flag.',
    category: 'NETWORK',
    kind: 'DIAGNOSTIC',
    supportedPlatforms: ['windows'],
    adapters: {
      windows: {
        executable: 'powershell.exe',
        argsTemplate: [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '$ErrorActionPreference = "Stop"; $rows = @(Get-NetAdapter | Select-Object -First 32 | ForEach-Object { $mbps = if ($null -ne $_.Speed -and $_.Speed -ge 0) { [double][Math]::Round($_.Speed / 1e6, 2) } else { $null }; [ordered]@{ Name = [string]$_.Name; InterfaceDescription = [string]$_.InterfaceDescription; Status = [string]$_.Status; LinkSpeedMbps = $mbps; Virtual = [bool]$_.Virtual } }); ConvertTo-Json -InputObject $rows -Compress',
        ],
        shellFamily: 'powershell',
        requiresElevation: false,
        supported: true,
      },
    },
    allowedParameters: [],
    requiredPrivilege: 'STANDARD_AGENT',
    riskLevel: 'LOW',
    requiresHumanApproval: false,
    requiredApprovalRole: null,
    allowAiAutoSelection: true,
    networkDisruptionRisk: false,
    idempotent: true,
    maxExecutionTimeMs: 10_000,
    expectedOutputSummary: 'Structured JSON list of Windows network adapters, link states, speeds, and virtual flags.',
    enabled: true,
  },
  {
    id: WINDOWS_DNS_RESOLUTION,
    version: '1.0.0',
    name: 'Windows Structured DNS Resolution Check',
    description: 'Counts configured IPv4 resolvers and tests resolution against an allowlisted hostname.',
    category: 'NETWORK',
    kind: 'DIAGNOSTIC',
    supportedPlatforms: ['windows'],
    adapters: {
      windows: {
        executable: 'powershell.exe',
        argsTemplate: [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '& { param([string]$Target) $ErrorActionPreference = "Stop"; $resolvers = @(Get-DnsClientServerAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | ForEach-Object { $_.ServerAddresses } | Where-Object { $_ } | Select-Object -Unique).Count; $records = @(Resolve-DnsName -Name $Target -QuickTimeout -ErrorAction SilentlyContinue); $out = [ordered]@{ QueryHost = $Target; Resolved = ($records.Count -gt 0); RecordCount = [int]$records.Count; ConfiguredIpv4Resolvers = [int]$resolvers }; ConvertTo-Json -InputObject $out -Compress } \'{{queryHost}}\'',
        ],
        shellFamily: 'powershell',
        requiresElevation: false,
        supported: true,
      },
    },
    allowedParameters: [
      {
        name: 'queryHost',
        label: 'Allowlisted Hostname',
        description: 'Hostname from approved diagnostic allowlist.',
        type: 'hostname_allowlisted',
        required: false,
        defaultValue: 'localhost',
        allowedValues: [...APPROVED_DIAGNOSTIC_DESTINATIONS],
      },
    ],
    requiredPrivilege: 'STANDARD_AGENT',
    riskLevel: 'LOW',
    requiresHumanApproval: false,
    requiredApprovalRole: null,
    allowAiAutoSelection: true,
    networkDisruptionRisk: false,
    idempotent: true,
    maxExecutionTimeMs: 10_000,
    expectedOutputSummary: 'Structured JSON with allowlisted query host, resolution status, record count, and IPv4 resolver count.',
    enabled: true,
  },
  {
    id: WINDOWS_CONNECTIVITY_CHECK,
    version: '1.0.0',
    name: 'Windows Structured Network Connectivity Check',
    description: 'Verifies bounded TCP port handshake and ICMP reachability to an allowlisted target.',
    category: 'NETWORK',
    kind: 'DIAGNOSTIC',
    supportedPlatforms: ['windows'],
    adapters: {
      windows: {
        executable: 'powershell.exe',
        argsTemplate: [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '& { param([string]$Target, [int]$Port) $ErrorActionPreference = "Stop"; $sw = [Diagnostics.Stopwatch]::StartNew(); $tcp = $false; $client = [Net.Sockets.TcpClient]::new(); try { $iar = $client.BeginConnect($Target, $Port, $null, $null); if ($iar.AsyncWaitHandle.WaitOne(2500, $false) -and $client.Connected) { $client.EndConnect($iar); $tcp = $true } } catch { $tcp = $false } finally { $sw.Stop(); $client.Dispose() }; $icmp = [bool](Test-Connection -ComputerName $Target -Count 1 -Quiet -ErrorAction SilentlyContinue); $lat = if ($tcp) { [double][Math]::Round($sw.Elapsed.TotalMilliseconds, 2) } else { $null }; $out = [ordered]@{ Destination = $Target; Port = $Port; TcpReachable = $tcp; IcmpReachable = $icmp; LatencyMs = $lat }; ConvertTo-Json -InputObject $out -Compress } \'{{destination}}\' {{port}}',
        ],
        shellFamily: 'powershell',
        requiresElevation: false,
        supported: true,
      },
    },
    allowedParameters: [
      {
        name: 'destination',
        label: 'Allowlisted Destination',
        description: 'Target host from approved diagnostic allowlist.',
        type: 'hostname_allowlisted',
        required: false,
        defaultValue: '127.0.0.1',
        allowedValues: [...APPROVED_DIAGNOSTIC_DESTINATIONS],
      },
      {
        name: 'port',
        label: 'Approved Service Port',
        description: 'TCP port between 80 and 65535.',
        type: 'integer',
        required: false,
        defaultValue: 443,
        min: 80,
        max: 65535,
      },
    ],
    requiredPrivilege: 'STANDARD_AGENT',
    riskLevel: 'LOW',
    requiresHumanApproval: false,
    requiredApprovalRole: null,
    allowAiAutoSelection: true,
    networkDisruptionRisk: false,
    idempotent: true,
    maxExecutionTimeMs: 10_000,
    expectedOutputSummary: 'Structured JSON with TCP reachability, ICMP reachability, and connection latency in ms.',
    enabled: true,
  },
  {
    id: WINDOWS_SERVICE_STATUS,
    version: '1.0.0',
    name: 'Windows Scoped Service Health Check',
    description: 'Reads Windows Service Control Manager state and start mode for an allowlisted OS service.',
    category: 'SERVICES',
    kind: 'DIAGNOSTIC',
    supportedPlatforms: ['windows'],
    adapters: {
      windows: {
        executable: 'powershell.exe',
        argsTemplate: [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '& { param([string]$SvcName) $ErrorActionPreference = "Stop"; $svc = Get-Service -Name $SvcName -ErrorAction Stop; $out = [ordered]@{ Name = [string]$svc.Name; Status = [string]$svc.Status; StartType = [string]$svc.StartType }; ConvertTo-Json -InputObject $out -Compress } \'{{serviceName}}\'',
        ],
        shellFamily: 'powershell',
        requiresElevation: false,
        supported: true,
      },
    },
    allowedParameters: [
      {
        name: 'serviceName',
        label: 'Approved Windows Service',
        description: 'Service identifier from Windows service allowlist.',
        type: 'service_allowlisted',
        required: true,
        defaultValue: 'Spooler',
        allowedValues: [...APPROVED_SERVICE_NAMES.windows],
      },
    ],
    requiredPrivilege: 'STANDARD_AGENT',
    riskLevel: 'LOW',
    requiresHumanApproval: false,
    requiredApprovalRole: null,
    allowAiAutoSelection: true,
    networkDisruptionRisk: false,
    idempotent: true,
    maxExecutionTimeMs: 8_000,
    expectedOutputSummary: 'Structured JSON with service name, operational status, and start type.',
    enabled: true,
  },
  {
    id: WINDOWS_APPLICATION_ERRORS,
    version: '1.0.0',
    name: 'Recent Windows Application Errors',
    description: 'Counts recent Windows Application Error events. Returns no event messages or application paths.',
    category: 'SYSTEM',
    kind: 'DIAGNOSTIC',
    supportedPlatforms: ['windows'],
    adapters: {
      windows: {
        executable: 'powershell.exe', shellFamily: 'powershell', requiresElevation: false, supported: true,
        argsTemplate: ['-NoProfile','-NonInteractive','-Command',
          '$ErrorActionPreference="Stop"; $count=0; try { $count=@(Get-WinEvent -FilterHashtable @{LogName="Application"; ProviderName="Application Error"; Id=1000; StartTime=(Get-Date).AddMinutes(-60)} -MaxEvents 100 -ErrorAction Stop).Count } catch { if ($_.FullyQualifiedErrorId -notlike "NoMatchingEventsFound,*") { throw } }; @{count=$count;windowMinutes=60} | ConvertTo-Json -Compress'],
      },
    },
    allowedParameters: [],
    requiredPrivilege: 'STANDARD_AGENT',
    riskLevel: 'LOW',
    requiresHumanApproval: false,
    requiredApprovalRole: null,
    allowAiAutoSelection: false,
    networkDisruptionRisk: false,
    idempotent: true,
    maxExecutionTimeMs: 8_000,
    expectedOutputSummary: 'Count capped at 100 over the last hour.',
    enabled: true,
  },
  {
    id: WINDOWS_AGENT_HEALTH,
    version: '1.0.0',
    name: 'Endpoint Agent Runtime Health',
    description: 'Reports bounded read-only runtime telemetry for the AIIT endpoint agent process without disclosing paths or secrets.',
    category: 'SYSTEM',
    kind: 'DIAGNOSTIC',
    supportedPlatforms: ['windows', 'linux', 'macos'],
    adapters: {
      windows: {
        executable: 'builtin:agent-health',
        argsTemplate: [],
        shellFamily: 'direct',
        requiresElevation: false,
        supported: true,
      },
      linux: {
        executable: 'builtin:agent-health',
        argsTemplate: [],
        shellFamily: 'direct',
        requiresElevation: false,
        supported: true,
      },
      macos: {
        executable: 'builtin:agent-health',
        argsTemplate: [],
        shellFamily: 'direct',
        requiresElevation: false,
        supported: true,
      },
    },
    allowedParameters: [],
    requiredPrivilege: 'STANDARD_AGENT',
    riskLevel: 'LOW',
    requiresHumanApproval: false,
    requiredApprovalRole: null,
    allowAiAutoSelection: true,
    networkDisruptionRisk: false,
    idempotent: true,
    maxExecutionTimeMs: 5_000,
    expectedOutputSummary: 'Structured JSON with agent version, runtime uptime, RSS memory MiB, HTTPS/state booleans, and replay ledger size.',
    enabled: true,
  },
  {
    id: 'diag.system.process_summary',
    version: '1.0.0',
    name: 'Running Process Summary',
    description: 'Lists running processes (PID, owner, state, command name) without arguments or environment.',
    category: 'SYSTEM',
    kind: 'DIAGNOSTIC',
    supportedPlatforms: ['windows', 'linux', 'macos'],
    adapters: {
      windows: {
        executable: 'powershell.exe',
        argsTemplate: ['-NoProfile', '-NonInteractive', '-Command', 'Get-Process | Select-Object -First 60 Id,ProcessName | Format-Table -AutoSize'],
        shellFamily: 'powershell',
        requiresElevation: false,
        supported: true,
      },
      linux: {
        executable: 'ps',
        argsTemplate: ['-o', 'pid,user,stat,comm'],
        shellFamily: 'bash',
        requiresElevation: false,
        supported: true,
      },
      macos: {
        executable: '/bin/ps',
        argsTemplate: ['-axo', 'pid,user,stat,comm'],
        shellFamily: 'zsh',
        requiresElevation: false,
        supported: true,
      },
    },
    allowedParameters: [],
    requiredPrivilege: 'STANDARD_AGENT',
    riskLevel: 'LOW',
    requiresHumanApproval: false,
    requiredApprovalRole: null,
    allowAiAutoSelection: true,
    networkDisruptionRisk: false,
    idempotent: true,
    maxExecutionTimeMs: 8_000,
    expectedOutputSummary: 'Process identifiers, owners, states and command names (no arguments).',
    enabled: true,
  },

  {
    id: 'diag.system.approved_cache_capacity',
    version: '1.0.0',
    name: 'Approved Agent Cache Capacity',
    description: 'Reads filesystem capacity at the managed agent cache directory.',
    category: 'SYSTEM',
    kind: 'DIAGNOSTIC',
    supportedPlatforms: ['linux'],
    adapters: {
      linux: { executable: 'builtin:approved-cache-capacity', argsTemplate: [], shellFamily: 'direct',
        requiresElevation: false, supported: true },
    },
    allowedParameters: [],
    requiredPrivilege: 'STANDARD_AGENT',
    riskLevel: 'LOW',
    requiresHumanApproval: false,
    requiredApprovalRole: null,
    allowAiAutoSelection: true,
    networkDisruptionRisk: false,
    idempotent: true,
    maxExecutionTimeMs: 5_000,
    expectedOutputSummary: 'Canonical cache path, total capacity and space available to the agent.',
    enabled: true,
  },

  // ==========================================================================
  // 3. SERVICE DIAGNOSTICS (LOW RISK)
  // ==========================================================================
  {
    id: 'diag.services.status',
    version: '1.0.0',
    name: 'Inspect Approved System Service Status',
    description: 'Checks whether an explicitly allowlisted OS service or daemon is running or stopped.',
    category: 'SERVICES',
    kind: 'DIAGNOSTIC',
    supportedPlatforms: ['windows', 'linux', 'macos'],
    adapters: {
      windows: {
        executable: 'powershell.exe',
        argsTemplate: ['-NoProfile', '-NonInteractive', '-Command', 'Get-Service -Name {{serviceName}} | Select-Object Name,DisplayName,Status,StartType | Format-List'],
        shellFamily: 'powershell',
        requiresElevation: false,
        supported: true,
      },
      linux: {
        executable: 'systemctl',
        argsTemplate: ['status', '--no-pager', '{{serviceName}}'],
        shellFamily: 'bash',
        requiresElevation: false,
        supported: true,
      },
      macos: {
        executable: '/bin/launchctl',
        argsTemplate: ['print', 'system/{{serviceName}}'],
        shellFamily: 'zsh',
        requiresElevation: false,
        supported: true,
      },
    },
    allowedParameters: [
      {
        name: 'serviceName',
        label: 'Approved Service Name',
        description: 'Service identifier from platform allowlist.',
        type: 'service_allowlisted',
        required: true,
        defaultValue: 'com.apple.syslogd',
        allowedValues: [
          ...APPROVED_SERVICE_NAMES.windows,
          ...APPROVED_SERVICE_NAMES.linux,
          ...APPROVED_SERVICE_NAMES.macos,
        ],
      },
    ],
    requiredPrivilege: 'STANDARD_AGENT',
    riskLevel: 'LOW',
    requiresHumanApproval: false,
    requiredApprovalRole: null,
    allowAiAutoSelection: true,
    networkDisruptionRisk: false,
    idempotent: true,
    maxExecutionTimeMs: 10_000,
    expectedOutputSummary: 'Service state, PID (if active), and sanitized diagnostic summary.',
    enabled: true,
  },

  // ==========================================================================
  // 4. ENTERPRISE DIAGNOSTICS (LOW RISK — ISOLATED SAFE ADAPTERS)
  // ==========================================================================
  {
    id: 'diag.enterprise.identity_enrollment',
    version: '1.0.0',
    name: 'Device Identity, Domain & Enrollment Status',
    description: 'Inspects local workstation enrollment identity, OS user context, and synthetic directory/mail readiness without probing live corporate servers.',
    category: 'ENTERPRISE',
    kind: 'DIAGNOSTIC',
    supportedPlatforms: ['windows', 'linux', 'macos'],
    adapters: {
      windows: {
        executable: 'whoami.exe',
        argsTemplate: [],
        shellFamily: 'cmd',
        requiresElevation: false,
        supported: true,
      },
      linux: {
        executable: 'id',
        argsTemplate: ['-un'],
        shellFamily: 'bash',
        requiresElevation: false,
        supported: true,
      },
      macos: {
        executable: '/usr/bin/id',
        argsTemplate: ['-un'],
        shellFamily: 'zsh',
        requiresElevation: false,
        supported: true,
      },
    },
    allowedParameters: [],
    requiredPrivilege: 'STANDARD_AGENT',
    riskLevel: 'LOW',
    requiresHumanApproval: false,
    requiredApprovalRole: null,
    allowAiAutoSelection: true,
    networkDisruptionRisk: false,
    idempotent: true,
    maxExecutionTimeMs: 8_000,
    expectedOutputSummary: 'Least-privilege agent execution identity and device enrollment verification.',
    enabled: true,
  },
  {
    id: 'diag.enterprise.directory_mail_check',
    version: '1.0.0',
    name: 'Directory & Mail Server Connectivity Check (Isolated Adapter)',
    description: 'Executes a safe isolated synthetic check for Active Directory LDAPS and corporate mail endpoints respecting the Office Infrastructure Isolation Policy.',
    category: 'ENTERPRISE',
    kind: 'DIAGNOSTIC',
    supportedPlatforms: ['windows', 'linux', 'macos'],
    adapters: {
      windows: {
        executable: 'enterprise_mock_adapter',
        argsTemplate: ['check-directory-and-mail', '{{checkTarget}}'],
        shellFamily: 'enterprise_mock_adapter',
        requiresElevation: false,
        supported: true,
      },
      linux: {
        executable: 'enterprise_mock_adapter',
        argsTemplate: ['check-directory-and-mail', '{{checkTarget}}'],
        shellFamily: 'enterprise_mock_adapter',
        requiresElevation: false,
        supported: true,
      },
      macos: {
        executable: 'enterprise_mock_adapter',
        argsTemplate: ['check-directory-and-mail', '{{checkTarget}}'],
        shellFamily: 'enterprise_mock_adapter',
        requiresElevation: false,
        supported: true,
      },
    },
    allowedParameters: [
      {
        name: 'checkTarget',
        label: 'Enterprise Subsystem',
        description: 'Target subsystem to inspect using isolated adapter.',
        type: 'enum',
        required: false,
        defaultValue: 'all',
        allowedValues: ['all', 'active_directory', 'mail_server'],
      },
    ],
    requiredPrivilege: 'ENTERPRISE_BRIDGE',
    riskLevel: 'LOW',
    requiresHumanApproval: false,
    requiredApprovalRole: null,
    allowAiAutoSelection: true,
    networkDisruptionRisk: false,
    idempotent: true,
    maxExecutionTimeMs: 8_000,
    expectedOutputSummary: 'Isolated directory/mail adapter readiness and synthetic domain status.',
    enabled: true,
  },

  // ==========================================================================
  // 5. AUTOMATED REPAIR RUNBOOKS (MEDIUM RISK — APPROVAL ENFORCED)
  // ==========================================================================
  {
    id: 'repair.network.flush_dns',
    version: '1.0.0',
    name: 'Flush Local DNS Resolver Cache',
    description: 'Clears stale or poisoned local DNS cache entries and verifies post-flush DNS resolution.',
    category: 'REPAIR',
    kind: 'REPAIR',
    supportedPlatforms: ['windows', 'linux', 'macos'],
    adapters: {
      windows: {
        executable: 'ipconfig.exe',
        argsTemplate: ['/flushdns'],
        shellFamily: 'cmd',
        requiresElevation: false,
        supported: true,
      },
      linux: {
        executable: 'resolvectl',
        argsTemplate: ['flush-caches'],
        shellFamily: 'bash',
        requiresElevation: false,
        supported: true,
      },
      macos: {
        executable: '/usr/bin/dscacheutil',
        argsTemplate: ['-flushcache'],
        shellFamily: 'zsh',
        requiresElevation: false,
        supported: true,
      },
    },
    allowedParameters: [],
    requiredPrivilege: 'STANDARD_AGENT',
    riskLevel: 'MEDIUM',
    requiresHumanApproval: true,
    requiredApprovalRole: 'IT_ADMIN',
    allowAiAutoSelection: true,
    networkDisruptionRisk: false,
    idempotent: true,
    maxExecutionTimeMs: 12_000,
    expectedOutputSummary: 'DNS resolver cache flushed cleanly followed by verified DNS readback.',
    preCheckCommandId: 'diag.network.dns_resolution',
    verificationCommandId: 'diag.network.dns_resolution',
    rollbackProcedure: 'Cache repopulates automatically on next DNS lookup; no destructive state modified.',
    enabled: true,
  },
  {
    id: 'repair.system.cleanup_approved_temp',
    version: '1.0.0',
    name: 'Approved Temporary Cache Directory Cleanup',
    description: 'Removes stale temporary diagnostic/cache files strictly inside the isolated AIIT agent temp directory. Never touches user files.',
    category: 'REPAIR',
    kind: 'REPAIR',
    supportedPlatforms: ['windows', 'linux', 'macos'],
    adapters: {
      windows: {
        executable: 'node',
        argsTemplate: ['builtin:cleanup-approved-temp', '{{tempScope}}'],
        shellFamily: 'direct',
        requiresElevation: false,
        supported: true,
      },
      linux: {
        executable: 'node',
        argsTemplate: ['builtin:cleanup-approved-temp', '{{tempScope}}'],
        shellFamily: 'direct',
        requiresElevation: false,
        supported: true,
      },
      macos: {
        executable: process.execPath,
        argsTemplate: ['builtin:cleanup-approved-temp', '{{tempScope}}'],
        shellFamily: 'direct',
        requiresElevation: false,
        supported: true,
      },
    },
    allowedParameters: [
      {
        name: 'tempScope',
        label: 'Approved Temp Subdirectory',
        description: 'Strictly scoped subdirectory inside OS temp root.',
        type: 'directory_allowlisted',
        required: true,
        defaultValue: 'aiit-agent-cache',
        allowedValues: [...APPROVED_TEMP_SUBDIRS],
      },
    ],
    requiredPrivilege: 'STANDARD_AGENT',
    riskLevel: 'MEDIUM',
    requiresHumanApproval: true,
    requiredApprovalRole: 'IT_ADMIN',
    allowAiAutoSelection: true,
    networkDisruptionRisk: false,
    idempotent: true,
    maxExecutionTimeMs: 12_000,
    expectedOutputSummary: 'Count of removed expired cache files and verified available storage.',
    preCheckCommandId: 'diag.system.disk_storage',
    verificationCommandId: 'diag.system.disk_storage',
    rollbackProcedure: 'Non-reversible cache eviction restricted exclusively to ephemeral AIIT cache files.',
    // Phase 2D.2B: unavailable. It removes every regular file in the scope with no count, byte, age or manifest
    // bound. The reviewed replacement is 1.3.0 (quarantine-verified, manifest-bound).
    enabled: false,
  },
  {
    id: 'repair.system.cleanup_approved_temp',
    version: '1.1.0',
    name: 'Bounded Synthetic Cache Cleanup (Autonomous Pilot)',
    description: 'Dry-run manifest or manifest-bound eviction of expired synthetic cache entries in the fixed aiit-agent-cache directory on a dedicated quota mount. Never touches files outside that directory.',
    category: 'REPAIR',
    kind: 'REPAIR',
    supportedPlatforms: ['linux'],
    adapters: {
      linux: {
        executable: 'builtin:cleanup-pilot-v1',
        argsTemplate: ['{{tempScope}}', '{{mode}}', '{{manifestDigest}}', '{{maxFiles}}', '{{maxBytes}}', '{{minAgeSeconds}}', '{{requiredFreeBytes}}'],
        shellFamily: 'direct',
        requiresElevation: false,
        supported: true,
        verificationNote: 'Agent built-in: descriptor-free Node adapter with lstat/realpath containment, single-link regular files owned by the cache account, writer lease, and per-entry inode/size/ctime/SHA-256 re-check before unlink.',
      },
    },
    allowedParameters: [
      { name: 'tempScope', label: 'Synthetic cache', description: 'Fixed pilot directory.', type: 'directory_allowlisted', required: true, defaultValue: 'aiit-agent-cache', allowedValues: ['aiit-agent-cache'] },
      { name: 'mode', label: 'Mode', description: 'dry_run reports the manifest; execute evicts exactly that manifest.', type: 'enum', required: true, defaultValue: 'dry_run', allowedValues: ['dry_run', 'execute'] },
      { name: 'manifestDigest', label: 'Approved manifest digest', description: 'SHA-256 of the dry-run manifest (none for dry runs).', type: 'enum', required: true, defaultValue: 'none', pattern: '[0-9a-f]{64}|none' },
      { name: 'maxFiles', label: 'File ceiling', description: 'Maximum entries per operation.', type: 'integer', required: true, defaultValue: 10, min: 1, max: 10 },
      { name: 'maxBytes', label: 'Byte ceiling', description: 'Maximum bytes per operation.', type: 'integer', required: true, defaultValue: 1_048_576, min: 1, max: 1_048_576 },
      { name: 'minAgeSeconds', label: 'Minimum entry age', description: 'Kernel ctime age an entry must exceed to be eligible.', type: 'integer', required: true, defaultValue: 86_400, min: 60, max: 86_400 },
      { name: 'requiredFreeBytes', label: 'Recovery threshold', description: 'Free bytes the quota mount must report after eviction.', type: 'integer', required: true, defaultValue: 0, min: 0, max: 4_194_304 },
    ],
    requiredPrivilege: 'STANDARD_AGENT',
    riskLevel: 'MEDIUM',
    requiresHumanApproval: true,
    requiredApprovalRole: 'IT_ADMIN',
    allowAiAutoSelection: false,
    networkDisruptionRisk: false,
    idempotent: true,
    maxExecutionTimeMs: 12_000,
    expectedOutputSummary: 'Canonical JSON manifest (dry run) or eviction receipt with before/after free space (execute).',
    rollbackProcedure: 'Not reversible: evicted entries are expired synthetic cache data that the consumer regenerates on demand.',
    // Phase 2D.2A integration: disabled. Its path-based unlink can only detect, not prevent, a last-moment
    // replacement. The autonomous engine stays intact but inert until a quarantine-based version is authorized.
    enabled: false,
  },
  {
    id: 'diag.system.cleanup_manifest',
    version: '1.0.0',
    name: 'Bounded Cache Cleanup Manifest (Superseded)',
    description: 'Superseded by 1.1.0, whose manifest binds the agent-controlled cache root. Non-executable reservation.',
    category: 'SYSTEM',
    kind: 'DIAGNOSTIC',
    supportedPlatforms: ['linux'],
    adapters: {},
    allowedParameters: [],
    requiredPrivilege: 'STANDARD_AGENT',
    riskLevel: 'LOW',
    requiresHumanApproval: false,
    requiredApprovalRole: null,
    allowAiAutoSelection: false,
    networkDisruptionRisk: false,
    idempotent: true,
    maxExecutionTimeMs: 10_000,
    expectedOutputSummary: 'Non-executable reservation.',
    enabled: false,
  },
  {
    id: 'diag.system.cleanup_manifest',
    version: '1.1.0',
    name: 'Bounded Cache Cleanup Manifest (Dry Run)',
    description: 'Read-only inventory of files that the approved cache contract allows a later cleanup to remove, with a recovery projection. Deletes nothing.',
    category: 'SYSTEM',
    kind: 'DIAGNOSTIC',
    supportedPlatforms: ['linux'],
    adapters: {
      linux: { executable: 'node', argsTemplate: ['builtin:cleanup-manifest', '{{tempScope}}', 'dry_run', 'none'],
        shellFamily: 'direct', requiresElevation: false, supported: true },
    },
    allowedParameters: [{
      name: 'tempScope', label: 'Approved cache', description: 'Approved cache contract.', type: 'directory_allowlisted',
      required: true, defaultValue: 'aiit-agent-cache', allowedValues: ['aiit-agent-cache'],
    }],
    requiredPrivilege: 'STANDARD_AGENT',
    riskLevel: 'LOW',
    requiresHumanApproval: false,
    requiredApprovalRole: null,
    allowAiAutoSelection: false,
    networkDisruptionRisk: false,
    idempotent: true,
    maxExecutionTimeMs: 10_000,
    expectedOutputSummary: 'Manifest digest, eligible file identities, totals, exclusion counts and recovery projection.',
    enabled: true,
  },
  {
    id: 'repair.system.cleanup_approved_temp',
    version: '1.2.0',
    name: 'Bounded Manifest Cleanup (Superseded, Review Only)',
    description: 'Superseded by 1.3.0: path-based unlink could only detect, not prevent, a last-moment replacement. Non-executable reservation.',
    category: 'REPAIR',
    kind: 'REPAIR',
    supportedPlatforms: ['linux'],
    adapters: {},
    allowedParameters: [],
    requiredPrivilege: 'STANDARD_AGENT',
    riskLevel: 'MEDIUM',
    requiresHumanApproval: true,
    requiredApprovalRole: 'IT_ADMIN',
    allowAiAutoSelection: false,
    networkDisruptionRisk: false,
    idempotent: false,
    maxExecutionTimeMs: 12_000,
    expectedOutputSummary: 'Non-executable reservation.',
    enabled: false,
  },
  {
    id: 'repair.system.cleanup_approved_temp',
    version: '1.3.0',
    name: 'Bounded Quarantine Cache Cleanup',
    description: 'Moves only reviewed-manifest cache entries into an agent-only quarantine, verifies them there, and only then removes them.',
    category: 'REPAIR',
    kind: 'REPAIR',
    supportedPlatforms: ['linux'],
    adapters: {
      linux: { executable: 'node', argsTemplate: ['builtin:cleanup-manifest', '{{tempScope}}', 'execute', '{{manifestDigest}}'],
        shellFamily: 'direct', requiresElevation: false, supported: true },
    },
    allowedParameters: [
      { name: 'tempScope', label: 'Approved cache', description: 'Approved cache contract.', type: 'directory_allowlisted',
        required: true, defaultValue: 'aiit-agent-cache', allowedValues: ['aiit-agent-cache'] },
      { name: 'manifestDigest', label: 'Reviewed manifest digest', description: 'SHA-256 of the reviewed dry-run manifest.',
        type: 'enum', required: true, pattern: '^[a-f0-9]{64}$' },
    ],
    requiredPrivilege: 'STANDARD_AGENT',
    riskLevel: 'MEDIUM',
    requiresHumanApproval: true,
    requiredApprovalRole: 'IT_ADMIN',
    allowAiAutoSelection: false,
    networkDisruptionRisk: false,
    idempotent: false,
    maxExecutionTimeMs: 12_000,
    expectedOutputSummary: 'Outcome, removed, restored and quarantined entries, freed bytes, before and after capacity.',
    manifestCommandId: 'diag.system.cleanup_manifest',
    manifestCommandVersion: '1.1.0',
    preCheckCommandId: 'diag.system.cleanup_manifest',
    preCheckCommandVersion: '1.1.0',
    verificationCommandId: 'diag.system.approved_cache_capacity',
    rollbackProcedure: 'Not reversible once verified in quarantine. A replaced entry is restored or held in quarantine, never deleted.',
    // Disabled for native execution until a separate review and activation authorization.
    enabled: false,
  },
  {
    id: 'repair.services.restart_approved',
    version: '1.0.0',
    name: 'Restart Explicitly Approved Application Service',
    description: 'Restarts an approved non-critical workstation service via scoped service helper and verifies active status.',
    category: 'REPAIR',
    kind: 'REPAIR',
    supportedPlatforms: ['windows', 'linux', 'macos'],
    adapters: {
      windows: {
        executable: 'powershell.exe',
        argsTemplate: ['-NoProfile', '-NonInteractive', '-Command', 'Restart-Service -Name {{serviceName}} -Force -PassThru | Select-Object Name,Status | Format-List'],
        shellFamily: 'powershell',
        requiresElevation: true,
        supported: true,
      },
      linux: {
        executable: 'systemctl',
        argsTemplate: ['restart', '{{serviceName}}'],
        shellFamily: 'bash',
        requiresElevation: true,
        supported: true,
      },
      macos: {
        executable: 'builtin:scoped-service-helper',
        argsTemplate: ['restart', '{{serviceName}}'],
        shellFamily: 'direct',
        requiresElevation: false,
        supported: true,
      },
    },
    allowedParameters: [
      {
        name: 'serviceName',
        label: 'Approved Service Name',
        description: 'Service to restart from approved list.',
        type: 'service_allowlisted',
        required: true,
        defaultValue: 'aiit.local.test-worker',
        allowedValues: [
          'aiit.local.test-worker',
          ...APPROVED_SERVICE_NAMES.windows,
          ...APPROVED_SERVICE_NAMES.linux,
        ],
      },
    ],
    requiredPrivilege: 'SCOPED_SERVICE_HELPER',
    riskLevel: 'MEDIUM',
    requiresHumanApproval: true,
    requiredApprovalRole: 'IT_ADMIN',
    allowAiAutoSelection: true,
    networkDisruptionRisk: false,
    idempotent: false,
    maxExecutionTimeMs: 15_000,
    expectedOutputSummary: 'Service restarted and verified running.',
    preCheckCommandId: 'diag.services.status',
    verificationCommandId: 'diag.services.status',
    rollbackProcedure: 'Re-verify service state; if unhealthy, stop helper and escalate to IT.',
    enabled: true,
  },
  {
    id: 'repair.windows.print_spooler_recovery',
    version: '1.0.0',
    name: 'Windows Print Spooler Troubleshooting & Recovery',
    description: 'Restarts the Windows Spooler service and verifies queue responsiveness.',
    category: 'REPAIR',
    kind: 'REPAIR',
    supportedPlatforms: ['windows'],
    adapters: {
      windows: {
        executable: 'powershell.exe',
        argsTemplate: ['-NoProfile', '-NonInteractive', '-Command', 'Restart-Service -Name Spooler -Force; Get-Service -Name Spooler | Select-Object Name,Status | Format-List'],
        shellFamily: 'powershell',
        requiresElevation: true,
        supported: true,
        verificationNote: 'Windows-only PowerShell runbook; rejected on macOS/Linux devices.',
      },
    },
    allowedParameters: [],
    requiredPrivilege: 'SCOPED_SERVICE_HELPER',
    riskLevel: 'MEDIUM',
    requiresHumanApproval: true,
    requiredApprovalRole: 'IT_ADMIN',
    allowAiAutoSelection: true,
    networkDisruptionRisk: false,
    idempotent: false,
    maxExecutionTimeMs: 20_000,
    expectedOutputSummary: 'Windows Print Spooler service restarted and verified Running.',
    preCheckCommandId: 'diag.services.status',
    verificationCommandId: 'diag.services.status',
    rollbackProcedure: 'Start-Service -Name Spooler if stopped.',
    enabled: true,
  },
  {
    id: 'repair.network.recover_config',
    version: '1.0.0',
    name: 'Controlled Network Resolver & Route Recovery',
    description: 'Performs controlled network DNS/ARP cache refresh with mandatory human approval due to transient connectivity impact.',
    category: 'REPAIR',
    kind: 'REPAIR',
    supportedPlatforms: ['windows', 'linux', 'macos'],
    adapters: {
      windows: {
        executable: 'ipconfig.exe',
        argsTemplate: ['/registerdns'],
        shellFamily: 'cmd',
        requiresElevation: true,
        supported: true,
      },
      linux: {
        executable: 'resolvectl',
        argsTemplate: ['reset-server-features'],
        shellFamily: 'bash',
        requiresElevation: true,
        supported: true,
      },
      macos: {
        executable: '/usr/bin/dscacheutil',
        argsTemplate: ['-flushcache'],
        shellFamily: 'zsh',
        requiresElevation: false,
        supported: true,
      },
    },
    allowedParameters: [],
    requiredPrivilege: 'SCOPED_SERVICE_HELPER',
    riskLevel: 'MEDIUM',
    requiresHumanApproval: true, // Mandatory human approval: networkDisruptionRisk = true
    requiredApprovalRole: 'IT_ADMIN',
    allowAiAutoSelection: false, // Never run automatically per Section 12 safeguard
    networkDisruptionRisk: true,
    idempotent: false,
    maxExecutionTimeMs: 15_000,
    expectedOutputSummary: 'Network configuration refreshed and gateway reachability verified.',
    preCheckCommandId: 'diag.network.gateway_connectivity',
    verificationCommandId: 'diag.network.gateway_connectivity',
    rollbackProcedure: 'Verify loopback/gateway reachability; if degraded, retain local lease and alert IT.',
    enabled: true,
  },

  // ==========================================================================
  // 6. HIGH-RISK OPERATIONS (DISABLED BY DEFAULT PER SECTION 14)
  // ==========================================================================
  {
    id: 'highrisk.ad.account_modification',
    version: '1.0.0',
    name: 'Active Directory Account & Group Modification (DISABLED)',
    description: 'High-risk directory write operation. Disabled until live LDAPS bridge and CTO/IT governance gates are authorized.',
    category: 'ENTERPRISE',
    kind: 'REPAIR',
    supportedPlatforms: ['windows'],
    adapters: {},
    allowedParameters: [],
    requiredPrivilege: 'ENTERPRISE_BRIDGE',
    riskLevel: 'HIGH',
    requiresHumanApproval: true,
    requiredApprovalRole: 'CTO',
    allowAiAutoSelection: false,
    networkDisruptionRisk: false,
    idempotent: false,
    maxExecutionTimeMs: 15_000,
    expectedOutputSummary: 'Disabled high-risk operation.',
    enabled: false,
  },
  {
    id: 'highrisk.system.firewall_policy_change',
    version: '1.0.0',
    name: 'Host Firewall Policy Modification (DISABLED)',
    description: 'High-risk firewall modification. Strictly disabled by security policy.',
    category: 'SYSTEM',
    kind: 'REPAIR',
    supportedPlatforms: ['windows', 'linux', 'macos'],
    adapters: {},
    allowedParameters: [],
    requiredPrivilege: 'SCOPED_SERVICE_HELPER',
    riskLevel: 'HIGH',
    requiresHumanApproval: true,
    requiredApprovalRole: 'CTO',
    allowAiAutoSelection: false,
    networkDisruptionRisk: true,
    idempotent: false,
    maxExecutionTimeMs: 15_000,
    expectedOutputSummary: 'Disabled high-risk operation.',
    enabled: false,
  },
];

export function listRegistryCommands(includeDisabled = false): CommandRegistryEntry[] {
  return TERMINAL_COMMAND_REGISTRY.filter(cmd => includeDisabled || cmd.enabled);
}

export function getRegistryCommand(commandId: string, version?: string): CommandRegistryEntry | undefined {
  return TERMINAL_COMMAND_REGISTRY.find(
    cmd => cmd.id === commandId && (version === undefined || cmd.version === version)
  );
}

/**
 * Trusted absolute binary search directories per operating system.
 * Eliminates PATH hijacking when resolving command registry executables.
 */
export const TRUSTED_EXECUTABLE_DIRS: Record<SupportedPlatform, readonly string[]> = {
  macos: ['/usr/sbin', '/sbin', '/usr/bin', '/bin'],
  linux: ['/usr/sbin', '/sbin', '/usr/bin', '/bin'],
  windows: [
    'C:\\Windows\\System32',
    'C:\\Windows\\System32\\WindowsPowerShell\\v1.0',
  ],
};

const SAFE_LINUX_ABSOLUTE_MAP: Record<string, string> = {
  ip: '/usr/sbin/ip',
  ping: '/bin/ping',
  getent: '/usr/bin/getent',
  uname: '/bin/uname',
  uptime: '/usr/bin/uptime',
  free: '/usr/bin/free',
  df: '/bin/df',
  ps: '/bin/ps',
  systemctl: '/bin/systemctl',
  id: '/usr/bin/id',
  resolvectl: '/usr/bin/resolvectl',
};

const SAFE_WINDOWS_ABSOLUTE_MAP: Record<string, string> = {
  'powershell.exe': 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
  'ping.exe': 'C:\\Windows\\System32\\ping.exe',
  'whoami.exe': 'C:\\Windows\\System32\\whoami.exe',
  'ipconfig.exe': 'C:\\Windows\\System32\\ipconfig.exe',
};

const SHELL_INJECTION_METACHARACTERS = /[;&|`$<>\\!\n\r\0'"()*?[\]{}]/;
const PATH_TRAVERSAL_PATTERN = /(?:^|[\\/])\.\.(?:[\\/]|$)|~|[\\/]/;

/**
 * Strictly validates parameters against the command registry specification.
 * Rejects unknown keys, shell metacharacters, path traversal, and non-allowlisted values.
 */
export function validateCommandParameters(
  entry: CommandRegistryEntry,
  platform: SupportedPlatform,
  rawParams: Record<string, unknown> = {}
): Record<string, string | number> {
  if (!rawParams || typeof rawParams !== 'object' || Array.isArray(rawParams)) {
    throw new ValidationError(['Command parameters must be a plain JSON object.']);
  }

  const allowedNames = new Set(entry.allowedParameters.map(p => p.name));
  const errors: string[] = [];

  for (const suppliedKey of Object.keys(rawParams)) {
    if (!allowedNames.has(suppliedKey)) {
      errors.push(`Unknown or prohibited parameter "${suppliedKey}" for command ${entry.id}.`);
    }
  }

  const validated: Record<string, string | number> = {};

  for (const spec of entry.allowedParameters) {
    let value = Object.hasOwn(rawParams, spec.name) ? rawParams[spec.name] : spec.defaultValue;
    if (value === undefined || value === null || value === '') {
      if (spec.required) {
        errors.push(`Parameter "${spec.name}" is required.`);
      }
      continue;
    }

    if (spec.type === 'integer') {
      const num = typeof value === 'number' ? value : Number(value);
      if (!Number.isSafeInteger(num)) {
        errors.push(`Parameter "${spec.name}" must be an integer.`);
        continue;
      }
      if (spec.min !== undefined && num < spec.min) {
        errors.push(`Parameter "${spec.name}" must be >= ${spec.min}.`);
        continue;
      }
      if (spec.max !== undefined && num > spec.max) {
        errors.push(`Parameter "${spec.name}" must be <= ${spec.max}.`);
        continue;
      }
      validated[spec.name] = num;
      continue;
    }

    if (typeof value !== 'string') {
      errors.push(`Parameter "${spec.name}" must be a string.`);
      continue;
    }

    const trimmed = value.trim();
    if (trimmed.length > 128) {
      errors.push(`Parameter "${spec.name}" exceeds maximum length of 128 characters.`);
      continue;
    }

    if (SHELL_INJECTION_METACHARACTERS.test(trimmed)) {
      errors.push(`Parameter "${spec.name}" contains prohibited shell control or injection characters.`);
      continue;
    }

    if (spec.type === 'directory_allowlisted' && PATH_TRAVERSAL_PATTERN.test(trimmed)) {
      errors.push(`Parameter "${spec.name}" contains prohibited path traversal characters.`);
      continue;
    }

    if (spec.pattern && !new RegExp('^(?:' + spec.pattern + ')$').test(trimmed)) {
      errors.push(`Parameter "${spec.name}" does not match its required format.`);
      continue;
    }

    if (spec.allowedValues && !spec.allowedValues.includes(trimmed)) {
      errors.push(`Parameter "${spec.name}" value "${trimmed}" is not in the approved policy allowlist.`);
      continue;
    }

    if (spec.type === 'service_allowlisted') {
      const platformServices =
        entry.id === 'repair.services.restart_approved'
          ? ['aiit.local.test-worker', ...APPROVED_SERVICE_NAMES[platform]]
          : [...APPROVED_SERVICE_NAMES[platform]];
      if (!platformServices.includes(trimmed)) {
        if (!Object.hasOwn(rawParams, spec.name) && platformServices.length > 0) {
          validated[spec.name] = platformServices[0];
          continue;
        }
        errors.push(`Service "${trimmed}" is not in the approved ${platform} service allowlist.`);
        continue;
      }
    }

    validated[spec.name] = trimmed;
  }

  if (errors.length > 0) {
    throw new ValidationError(errors);
  }

  return validated;
}

/**
 * Resolves the concrete executable and fixed argument array for a validated command on a platform.
 * Substitutes placeholders strictly inside individual array elements (never shell string concatenation).
 */
export function resolvePlatformExecutionArgs(
  entry: CommandRegistryEntry,
  platform: SupportedPlatform,
  validatedParams: Record<string, string | number>
): { executable: string; args: string[]; shellFamily: string; requiresElevation: boolean } {
  if (!entry.enabled) {
    throw new ValidationError([`Command "${entry.id}" is disabled by security policy.`]);
  }
  if (!entry.supportedPlatforms.includes(platform)) {
    throw new ValidationError([`Command "${entry.id}" is not supported on platform "${platform}".`]);
  }
  const adapter = entry.adapters[platform];
  if (!adapter || !adapter.supported) {
    throw new ValidationError([`No verified execution adapter for "${entry.id}" on "${platform}".`]);
  }

  const args = adapter.argsTemplate.map(token =>
    token.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (_match, key: string) => {
      if (!Object.hasOwn(validatedParams, key)) {
        throw new ValidationError([`Missing validated parameter "${key}" during argument binding.`]);
      }
      const val = String(validatedParams[key]);
      if (SHELL_INJECTION_METACHARACTERS.test(val)) {
        throw new ValidationError([`Unsafe parameter value rejected for "${key}".`]);
      }
      return val;
    })
  );

  let executable = adapter.executable;
  if (adapter.shellFamily !== 'enterprise_mock_adapter' && !executable.startsWith('builtin:')) {
    if (executable === '/usr/bin/env' && args[0] === process.execPath) {
      executable = process.execPath;
      args.shift();
    } else if (executable === 'node') {
      executable = process.execPath;
    } else if (platform === 'linux' && SAFE_LINUX_ABSOLUTE_MAP[executable]) {
      executable = SAFE_LINUX_ABSOLUTE_MAP[executable];
    } else if (platform === 'windows' && SAFE_WINDOWS_ABSOLUTE_MAP[executable.toLowerCase()]) {
      executable = SAFE_WINDOWS_ABSOLUTE_MAP[executable.toLowerCase()];
    }
  }

  return {
    executable,
    args,
    shellFamily: adapter.shellFamily,
    requiresElevation: adapter.requiresElevation,
  };
}
