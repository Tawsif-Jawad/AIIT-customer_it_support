import { z } from 'zod';
import { APPROVED_DIAGNOSTIC_DESTINATIONS, APPROVED_SERVICE_NAMES } from './terminal-contracts.ts';

export const WINDOWS_CPU_MEMORY = 'diag.windows.cpu_memory';
export const WINDOWS_APPLICATION_ERRORS = 'diag.windows.application_errors';
export const WINDOWS_UPTIME = 'diag.windows.uptime';
export const WINDOWS_NETWORK_ADAPTERS = 'diag.windows.network_adapters';
export const WINDOWS_DNS_RESOLUTION = 'diag.windows.dns_resolution';
export const WINDOWS_CONNECTIVITY_CHECK = 'diag.windows.connectivity_check';
export const WINDOWS_SERVICE_STATUS = 'diag.windows.service_status';
export const WINDOWS_AGENT_HEALTH = 'diag.windows.agent_health';

export const WINDOWS_QUALIFIED_DIAGNOSTIC_IDS = [
  'diag.windows.fixed_storage',
  WINDOWS_CPU_MEMORY,
  WINDOWS_UPTIME,
  WINDOWS_APPLICATION_ERRORS,
  WINDOWS_NETWORK_ADAPTERS,
  WINDOWS_DNS_RESOLUTION,
  WINDOWS_CONNECTIVITY_CHECK,
  WINDOWS_SERVICE_STATUS,
  WINDOWS_AGENT_HEALTH,
] as const;

const cpuMemoryRawSchema = z.strictObject({
  CpuLoadPercent: z.number().min(0).max(100),
  LogicalProcessors: z.number().int().min(1).max(1024),
  TotalMemoryMiB: z.number().int().min(1).max(16_777_216),
  FreeMemoryMiB: z.number().int().min(0).max(16_777_216),
  TotalCommitMiB: z.number().int().min(1).max(33_554_432),
  FreeCommitMiB: z.number().int().min(0).max(33_554_432),
});

export function parseWindowsCpuMemory(stdout: string) {
  try {
    const parsed = cpuMemoryRawSchema.safeParse(JSON.parse(stdout));
    if (!parsed.success) return null;
    const d = parsed.data;
    if (d.FreeMemoryMiB > d.TotalMemoryMiB || d.FreeCommitMiB > d.TotalCommitMiB) return null;
    const memoryUsedPercent = Number(((1 - d.FreeMemoryMiB / d.TotalMemoryMiB) * 100).toFixed(2));
    const commitUsedPercent = Number(((1 - d.FreeCommitMiB / d.TotalCommitMiB) * 100).toFixed(2));
    return {
      cpuLoadPercent: d.CpuLoadPercent,
      logicalProcessors: d.LogicalProcessors,
      totalMemoryMiB: d.TotalMemoryMiB,
      freeMemoryMiB: d.FreeMemoryMiB,
      memoryUsedPercent,
      totalCommitMiB: d.TotalCommitMiB,
      freeCommitMiB: d.FreeCommitMiB,
      commitUsedPercent,
    };
  } catch {
    return null;
  }
}

const uptimeRawSchema = z.strictObject({
  Caption: z.string().min(1).max(160),
  Version: z.string().regex(/^\d+\.\d+(?:\.\d+){0,2}$/),
  BuildNumber: z.string().regex(/^\d{3,8}$/),
  Architecture: z.string().min(1).max(64),
  UptimeSeconds: z.number().int().min(0).max(315_360_000),
  LastBootUtc: z.iso.datetime(),
});

export function parseWindowsUptime(stdout: string) {
  try {
    const parsed = uptimeRawSchema.safeParse(JSON.parse(stdout));
    if (!parsed.success) return null;
    return {
      caption: parsed.data.Caption,
      version: parsed.data.Version,
      buildNumber: parsed.data.BuildNumber,
      architecture: parsed.data.Architecture,
      uptimeSeconds: parsed.data.UptimeSeconds,
      lastBootUtc: parsed.data.LastBootUtc,
    };
  } catch {
    return null;
  }
}

const adapterStatuses = ['Up', 'Disconnected', 'Disabled', 'Not Present', 'Unknown'] as const;
const adapterRowSchema = z.strictObject({
  Name: z.string().min(1).max(128),
  InterfaceDescription: z.string().min(1).max(256),
  Status: z.enum(adapterStatuses),
  LinkSpeedMbps: z.number().min(0).max(1_000_000).nullable(),
  Virtual: z.boolean(),
});

export function parseWindowsNetworkAdapters(stdout: string) {
  try {
    const rows: unknown = JSON.parse(stdout);
    const parsed = z.array(adapterRowSchema).min(1).max(32).safeParse(rows);
    if (!parsed.success) return [];
    const seen = new Set<string>();
    for (const row of parsed.data) {
      if (seen.has(row.Name)) return [];
      seen.add(row.Name);
    }
    return parsed.data.map(row => ({
      name: row.Name,
      description: row.InterfaceDescription,
      status: row.Status,
      linkSpeedMbps: row.LinkSpeedMbps,
      virtual: row.Virtual,
    }));
  } catch {
    return [];
  }
}

const dnsRawSchema = z.strictObject({
  QueryHost: z.enum(APPROVED_DIAGNOSTIC_DESTINATIONS),
  Resolved: z.boolean(),
  RecordCount: z.number().int().min(0).max(64),
  ConfiguredIpv4Resolvers: z.number().int().min(0).max(32),
});

export function parseWindowsDnsResolution(stdout: string) {
  try {
    const parsed = dnsRawSchema.safeParse(JSON.parse(stdout));
    if (!parsed.success) return null;
    if (!parsed.data.Resolved && parsed.data.RecordCount > 0) return null;
    if (parsed.data.Resolved && parsed.data.RecordCount === 0) return null;
    return {
      queryHost: parsed.data.QueryHost,
      resolved: parsed.data.Resolved,
      recordCount: parsed.data.RecordCount,
      configuredIpv4Resolvers: parsed.data.ConfiguredIpv4Resolvers,
    };
  } catch {
    return null;
  }
}

const connectivityRawSchema = z.strictObject({
  Destination: z.enum(APPROVED_DIAGNOSTIC_DESTINATIONS),
  Port: z.number().int().min(80).max(65535),
  TcpReachable: z.boolean(),
  IcmpReachable: z.boolean(),
  LatencyMs: z.number().min(0).max(30_000).nullable(),
});

export function parseWindowsConnectivity(stdout: string) {
  try {
    const parsed = connectivityRawSchema.safeParse(JSON.parse(stdout));
    if (!parsed.success) return null;
    return {
      destination: parsed.data.Destination,
      port: parsed.data.Port,
      tcpReachable: parsed.data.TcpReachable,
      icmpReachable: parsed.data.IcmpReachable,
      latencyMs: parsed.data.LatencyMs,
    };
  } catch {
    return null;
  }
}

const windowsServiceStates = ['Running', 'Stopped', 'StartPending', 'StopPending', 'Paused', 'ContinuePending', 'PausePending'] as const;
const windowsStartTypes = ['Automatic', 'Manual', 'Disabled', 'Boot', 'System'] as const;
const serviceRawSchema = z.strictObject({
  Name: z.enum(APPROVED_SERVICE_NAMES.windows),
  Status: z.enum(windowsServiceStates),
  StartType: z.enum(windowsStartTypes),
});

export function parseWindowsServiceStatus(stdout: string) {
  try {
    const parsed = serviceRawSchema.safeParse(JSON.parse(stdout));
    if (!parsed.success) return null;
    return {
      name: parsed.data.Name,
      status: parsed.data.Status,
      startType: parsed.data.StartType,
    };
  } catch {
    return null;
  }
}

const agentHealthRawSchema = z.strictObject({
  AgentVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  Platform: z.enum(['windows', 'linux', 'macos']),
  Arch: z.string().min(1).max(32),
  NodeVersion: z.string().regex(/^v\d+\.\d+\.\d+/),
  ProcessUptimeSeconds: z.number().int().min(0).max(315_360_000),
  MemoryRssMiB: z.number().min(0).max(65_536),
  StatePathConfigured: z.boolean(),
  HttpsConfigured: z.boolean(),
  SessionAlertsConfigured: z.boolean(),
  ReplayLedgerEntries: z.number().int().min(0).max(100_000),
});

export function parseWindowsAgentHealth(stdout: string) {
  try {
    const parsed = agentHealthRawSchema.safeParse(JSON.parse(stdout));
    if (!parsed.success) return null;
    return {
      agentVersion: parsed.data.AgentVersion,
      platform: parsed.data.Platform,
      arch: parsed.data.Arch,
      nodeVersion: parsed.data.NodeVersion,
      processUptimeSeconds: parsed.data.ProcessUptimeSeconds,
      memoryRssMiB: parsed.data.MemoryRssMiB,
      statePathConfigured: parsed.data.StatePathConfigured,
      httpsConfigured: parsed.data.HttpsConfigured,
      sessionAlertsConfigured: parsed.data.SessionAlertsConfigured,
      replayLedgerEntries: parsed.data.ReplayLedgerEntries,
    };
  } catch {
    return null;
  }
}

const applicationErrorSchema = z.strictObject({ count: z.number().int().min(0).max(100), windowMinutes: z.literal(60) });

export function parseWindowsApplicationErrors(stdout: string) {
  try {
    const result = applicationErrorSchema.safeParse(JSON.parse(stdout));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}
