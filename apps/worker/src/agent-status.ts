/**
 * Writes the local `agent-status.json` for the menu-bar / tray companion.
 * Atomic (write a 0600 temp file, fsync, rename) so a companion never reads a half-written file.
 * Built only from aggregate telemetry numbers and server-confirmed alert summaries; validated against
 * the strict shared schema before every write, so nothing else (keys, tokens, paths) can slip in.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import {
  AGENT_STATUS_VERSION, agentStatusSchema, derivePosture, type AgentStatus,
} from '../../../packages/shared/src/agent-status.ts';
import { replaceFile } from './replace-file.ts';
import { formatAlert, safeText, type DeviceAlert } from './desktop-notifier.ts';

type Signals = { cpu?: { utilizationPercent?: number }; memory?: { usedPercent?: number }; storage?: { worstUsedPercent?: number } };
type RootCause = { topCpuProcesses?: { name?: string }[] | null; topMemoryProcesses?: { name?: string }[] | null } | undefined;

const pct = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? Math.min(100, Math.max(0, Math.round(value))) : null;
const proc = (value: unknown) => typeof value === 'string' && value.trim() ? safeText(value.replace(/[/\\]/g, ' '), 60) : null;
const iso = (ms: number) => new Date(ms).toISOString();

export function defaultStatusFile(env: NodeJS.ProcessEnv = process.env, cwd = process.cwd()) {
  return path.resolve(env.AIIT_AGENT_STATUS_FILE || path.join(cwd, '.data', 'agent-status.json'));
}

/** Atomic 0600 write. */
export function writeStatusAtomic(file: string, status: AgentStatus) {
  const parsed = agentStatusSchema.parse(status);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  const fd = fs.openSync(temp, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify(parsed, null, 2) + '\n');
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
  replaceFile(temp, file);
  fs.chmodSync(file, 0o600);
}

export interface AgentStatusOptions { file?: string | null; hostname: string; platform: 'macos' | 'windows' | 'linux'; portalUrl?: string; now?: () => number }

export class AgentStatusTracker {
  readonly file: string | null;
  private readonly hostname: string;
  private readonly platform: AgentStatus['platform'];
  private readonly portalUrl: string;
  private readonly now: () => number;
  private online = false;
  private metrics: AgentStatus['metrics'] = { cpuPercent: null, memoryPercent: null, diskPercent: null, topCpuProcess: null, topMemoryProcess: null };
  private readonly active = new Map<string, AgentStatus['activeAlerts'][number]>();
  private latestEvent: AgentStatus['latestEvent'] = null;

  constructor(options: AgentStatusOptions) {
    // Under NODE_ENV=test nothing is written unless a file is given explicitly.
    this.file = options.file === undefined ? (process.env.NODE_ENV === 'test' ? null : defaultStatusFile()) : options.file;
    this.hostname = safeText(options.hostname, 80);
    this.platform = options.platform;
    const url = options.portalUrl || process.env.AIIT_PORTAL_URL || 'http://127.0.0.1:3000/app';
    this.portalUrl = /^https?:\/\/[^\s]{1,190}$/.test(url) ? url : 'http://127.0.0.1:3000/app';
    this.now = options.now ?? Date.now;
  }

  recordSample(signals: Signals | undefined, rootCause?: RootCause) {
    this.metrics = {
      cpuPercent: pct(signals?.cpu?.utilizationPercent), memoryPercent: pct(signals?.memory?.usedPercent), diskPercent: pct(signals?.storage?.worstUsedPercent),
      topCpuProcess: proc(rootCause?.topCpuProcesses?.[0]?.name), topMemoryProcess: proc(rootCause?.topMemoryProcesses?.[0]?.name),
    };
    this.write();
  }

  setOnline(online: boolean) {
    if (this.online === online) return;
    this.online = online;
    this.write();
  }

  /** Server-confirmed alerts. The newest event becomes `latestEvent` (its id changes once per event). */
  recordAlerts(alerts: (DeviceAlert & { severity?: string; summary?: string })[]) {
    const at = this.now();
    for (const alert of alerts) {
      if (alert.kind === 'opened') {
        this.active.set(alert.incidentId, {
          id: safeText(alert.incidentId, 80), severity: (['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(alert.severity ?? '') ? alert.severity : 'MEDIUM') as AgentStatus['activeAlerts'][number]['severity'],
          title: safeText(alert.title, 120), summary: safeText(alert.summary ?? '', 240), openedAt: iso(at),
        });
      } else this.active.delete(alert.incidentId);
      const text = formatAlert(alert, this.portalUrl);
      this.latestEvent = { id: safeText(`${alert.incidentId}:${alert.kind}`, 120), kind: alert.kind, title: safeText(text.title, 120), body: safeText(text.body, 240), at: iso(at) };
    }
    while (this.active.size > 5) this.active.delete(this.active.keys().next().value!);
    if (alerts.length) this.write();
  }

  /** A message about the agent itself. The companion shows it once, because its id stays the same. */
  recordNotice(id: string, title: string, body: string) {
    this.latestEvent = { id: safeText(id, 120), kind: 'opened', title: safeText(title, 120), body: safeText(body, 240), at: iso(this.now()) };
    this.write();
  }

  snapshot(): AgentStatus {
    const activeAlerts = [...this.active.values()];
    return {
      version: AGENT_STATUS_VERSION, posture: derivePosture({ online: this.online, activeAlerts, metrics: this.metrics }),
      hostname: this.hostname, platform: this.platform, updatedAt: iso(this.now()), portalUrl: this.portalUrl,
      metrics: { ...this.metrics }, activeAlerts, latestEvent: this.latestEvent,
    };
  }

  write() {
    if (!this.file) return;
    try { writeStatusAtomic(this.file, this.snapshot()); } catch { /* status is best-effort; monitoring continues */ }
  }
}

/** True when a companion has shown it is running in the last 15 s (it touches `<status>.companion`). */
export function companionActive(statusFile: string | null, nowMs = Date.now()) {
  if (!statusFile) return false;
  try { return nowMs - fs.statSync(statusFile + '.companion').mtimeMs < 15_000; } catch { return false; }
}
