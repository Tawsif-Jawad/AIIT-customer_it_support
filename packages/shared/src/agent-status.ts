/**
 * Local agent status contract (`agent-status.json`), read by the macOS menu-bar and Windows tray companions.
 *
 * Safe aggregate data only: posture, CPU/memory/disk percentages, top process basenames, active alert
 * summaries, the latest alert event and the portal URL. It never contains credentials, keys, tokens,
 * session cookies, IP addresses, file paths or command lines. The schema is strict: unknown keys are rejected.
 */
import { z } from 'zod';

export const AGENT_STATUS_VERSION = 1;
export const AGENT_STATUS_STALE_MS = 60_000;
export const agentPostures = ['HEALTHY', 'WATCHING', 'NEEDS_ATTENTION', 'OFFLINE'] as const;
export type AgentPosture = typeof agentPostures[number];

const pct = z.number().min(0).max(100).nullable();
const short = (max: number) => z.string().max(max);
const processName = z.string().max(60).regex(/^[^/\\\u0000-\u001f]*$/).nullable();

export const agentStatusSchema = z.strictObject({
  version: z.literal(AGENT_STATUS_VERSION),
  posture: z.enum(agentPostures),
  hostname: short(80),
  platform: z.enum(['macos', 'windows', 'linux']),
  updatedAt: z.string().datetime(),
  portalUrl: z.string().url().max(200).refine(url => /^https?:\/\//.test(url)),
  metrics: z.strictObject({ cpuPercent: pct, memoryPercent: pct, diskPercent: pct, topCpuProcess: processName, topMemoryProcess: processName }),
  activeAlerts: z.array(z.strictObject({
    id: short(80), severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']), title: short(120), summary: short(240), openedAt: z.string().datetime(),
  })).max(5),
  latestEvent: z.strictObject({ id: short(120), kind: z.enum(['opened', 'recovered']), title: short(120), body: short(240), at: z.string().datetime() }).nullable(),
});
export type AgentStatus = z.infer<typeof agentStatusSchema>;

/** Watching thresholds for the local view; confirmed incidents always win. */
export const WATCH_THRESHOLDS = { cpuPercent: 85, memoryPercent: 90, diskPercent: 90 } as const;

export function derivePosture(input: { online: boolean; activeAlerts: { severity: string }[]; metrics: AgentStatus['metrics'] }): AgentPosture {
  if (!input.online) return 'OFFLINE';
  if (input.activeAlerts.some(alert => alert.severity === 'HIGH' || alert.severity === 'CRITICAL')) return 'NEEDS_ATTENTION';
  if (input.activeAlerts.length) return 'WATCHING';
  const m = input.metrics;
  if ((m.cpuPercent ?? 0) >= WATCH_THRESHOLDS.cpuPercent || (m.memoryPercent ?? 0) >= WATCH_THRESHOLDS.memoryPercent ||
    (m.diskPercent ?? 0) >= WATCH_THRESHOLDS.diskPercent) return 'WATCHING';
  return 'HEALTHY';
}

/** What a companion should show: a status older than 60 s (or unreadable) is OFFLINE. */
export function effectivePosture(status: AgentStatus | null, nowMs: number): AgentPosture {
  if (!status) return 'OFFLINE';
  const age = nowMs - Date.parse(status.updatedAt);
  return !Number.isFinite(age) || age > AGENT_STATUS_STALE_MS ? 'OFFLINE' : status.posture;
}
