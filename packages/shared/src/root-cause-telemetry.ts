import { z } from 'zod';

/** Names come only from dedicated native executable-name fields. Fail closed on suspicious records. */
export function isSafeProcessName(name: string) {
  return /^[\p{L}\p{N}][\p{L}\p{N} ._+()-]{0,63}$/u.test(name) && name === name.trim() &&
    !/(?:\s-\S|(?:^|\s)(?:password|passwd|secret|token|authorization|bearer|api[ _-]?key)(?:\s|$)|\.[a-z]{2,5}\s+\S|(?:gh[pousr]_|xox[baprs]-|AIza|AKIA)|\b[a-z0-9_-]{32,}\b)/i.test(name);
}

/** Extract an executable basename from a native comm field, never from a command line. */
export function rootCauseProcessBasename(value: string): string | null {
  if (/[\p{C}="'<>|;&`?$*]/u.test(value) || /(?:^|\s)-\S|\b[a-z]+:\/\//i.test(value)) return null;
  const raw = value.trim();
  if (!/^(?:[a-z]:[\\/]|\/)/i.test(raw) && /[\\/]/.test(raw)) return null;
  // Whitespace is allowed in app bundles. Refuse a path that looks like it has a second argument/path.
  if (/\s[\\/]/.test(raw)) return null;
  const name = raw.split(/[\\/]/).at(-1) ?? '';
  return isSafeProcessName(name) ? name : null;
}

const percent = z.number().min(0).max(100);
const size = z.number().min(0).max(1e9);
const latency = z.number().min(0).max(120_000).nullable();
const processName = z.string().refine(isSafeProcessName);
const serviceName = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._@-]{0,62}$/);

export const rootCauseDetailsSchema = z.strictObject({
  // Per-process CPU is per-core % (Activity Monitor, top, ps): a process busy on 4 cores reads 400.
  topCpuProcesses: z.array(z.strictObject({ name: processName, cpuPercent: z.number().min(0).max(10_000), memoryMb: size })).max(5).nullable(),
  topMemoryProcesses: z.array(z.strictObject({ name: processName, memoryMb: size, memoryPercent: percent })).max(5).nullable(),
  storageSummary: z.strictObject({ usedPercent: percent, freeGb: size, approvedCacheMb: size.nullable() }).nullable(),
  networkSummary: z.strictObject({
    gatewayLatencyMs: latency, dnsLatencyMs: latency, packetLossPercent: percent.nullable(),
    gatewayReachable: z.boolean().nullable(), dnsReachable: z.boolean(),
    interfaceType: z.enum(['wifi', 'ethernet', 'virtual', 'unknown']),
    // Additive Tier 1 fields (absent on older agents): jitter, external path, Wi-Fi radio and VPN state.
    gatewayJitterMs: latency.optional(), externalLatencyMs: latency.optional(), externalJitterMs: latency.optional(),
    externalPacketLossPercent: percent.nullable().optional(), wifiSignalPercent: percent.nullable().optional(),
    wifiChannel: z.number().int().min(1).max(233).nullable().optional(), wifiTxRateMbps: z.number().min(0).max(100_000).nullable().optional(),
    vpnActive: z.boolean().nullable().optional(),
  }).nullable(),
  /** Local print spooler / CUPS scheduler state and queued job count only: no job titles, owners or printer names. */
  printerSummary: z.strictObject({ spoolerRunning: z.boolean().nullable(), queuedJobs: z.number().int().min(0).max(10_000).nullable() }).nullable().optional(),
  degradedServices: z.array(z.strictObject({ name: serviceName, state: z.enum(['STOPPED', 'FAILED']) })).max(16).nullable(),
});

export type RootCauseDetails = z.infer<typeof rootCauseDetailsSchema>;
export interface DeviceRootCauseSnapshot {
  sampledAt: string;
  details: RootCauseDetails;
  cpuPercent: number | null;
  memoryPercent: number | null;
  swapPercent: number | null;
}
