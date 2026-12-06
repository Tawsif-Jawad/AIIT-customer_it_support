/**
 * Native desktop notifications for confirmed proactive device-health alerts.
 *
 * Injection safety: every OS call uses execFile with an argument array (no shell). Untrusted text
 * (incident titles, process names, URLs) is stripped of control characters and truncated, and it is
 * never spliced into a script:
 *   - macOS:   osascript runs a FIXED AppleScript that reads the text from `argv` (`on run argv`).
 *   - Linux:   notify-send receives title and body as separate argv entries ("--" ends options).
 *   - Windows: a FIXED PowerShell script reads the text from base64 environment variables, and the
 *              toast XML is built with SecurityElement.Escape.
 * Suppressed entirely under NODE_ENV=test unless a runner is injected, so tests never show real notifications.
 * Read-only: a notification only tells the employee; it never runs a diagnostic or repair.
 */
import { execFile } from 'node:child_process';

export type NotifyPlatform = 'darwin' | 'linux' | 'win32';
export type NotifyRunner = (file: string, args: string[], options: { env?: NodeJS.ProcessEnv; timeout: number }) => Promise<void>;

export interface DeviceAlert {
  incidentId: string; kind: 'opened' | 'recovered'; signal: string; severity?: string;
  title: string; summary?: string; metricPercent: number | null; culprit: string | null;
}

export interface DesktopNotifierOptions {
  enabled?: boolean;
  platform?: NotifyPlatform | string;
  run?: NotifyRunner;
  now?: () => number;
  cooldownMs?: number;
  /** "HH:MM-HH:MM" in local time, e.g. "22:00-07:00". */
  quietHours?: string | null;
  portalUrl?: string;
  /** Hours/minutes of "now" in local time; injectable for tests. */
  localClock?: (ms: number) => { hours: number; minutes: number };
}

const defaultRunner: NotifyRunner = (file, args, options) => new Promise((resolve, reject) => {
  execFile(file, args, { env: options.env, timeout: options.timeout, windowsHide: true, shell: false }, error => error ? reject(error) : resolve());
});

/** Removes control/bidi characters, collapses whitespace and truncates. */
export function safeText(value: unknown, max: number): string {
  const text = String(value ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g, ' ')
    .replace(/\s+/g, ' ').trim();
  return text.length > max ? text.slice(0, max - 1) + '…' : text;
}

const signalLabel: Record<string, string> = {
  cpu: 'High CPU usage', memory: 'High memory use', storage: 'Low disk space', network: 'Network problem', services: 'Background service stopped',
};

export function formatAlert(alert: DeviceAlert, portalUrl: string) {
  const label = signalLabel[alert.signal] ?? safeText(alert.title, 60);
  const metric = alert.metricPercent !== null && Number.isFinite(alert.metricPercent) ? ` (${Math.round(alert.metricPercent)}%)` : '';
  const culprit = alert.culprit ? ` — ${safeText(alert.culprit, 40)}` : '';
  if (alert.kind === 'recovered') {
    return { title: 'AIIT: back to normal', body: safeText(`${label} has cleared. No action is needed.`, 180) };
  }
  return { title: safeText(`AIIT: ${label}${metric}${culprit}`, 90), body: safeText(`Open AIIT to inspect: ${portalUrl}`, 200) };
}

function parseQuietHours(spec: string | null | undefined) {
  const match = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/.exec(spec?.trim() ?? '');
  if (!match) return null;
  const [a, b, c, d] = match.slice(1).map(Number);
  if (a > 23 || c > 23 || b > 59 || d > 59) return null;
  return { start: a * 60 + b, end: c * 60 + d };
}

export function inQuietHours(spec: string | null | undefined, hours: number, minutes: number): boolean {
  const range = parseQuietHours(spec);
  if (!range || range.start === range.end) return false;
  const at = hours * 60 + minutes;
  return range.start < range.end ? at >= range.start && at < range.end : at >= range.start || at < range.end;
}

/** Fixed scripts: user text only ever arrives as data (argv or environment), never as code. */
const MAC_SCRIPT = 'on run argv\ndisplay notification (item 2 of argv) with title (item 1 of argv)\nend run';
const WINDOWS_SCRIPT = [
  "$ErrorActionPreference='Stop'",
  "$t=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:AIIT_NOTIFY_TITLE))",
  "$b=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:AIIT_NOTIFY_BODY))",
  "[Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime]|Out-Null",
  "[Windows.Data.Xml.Dom.XmlDocument,Windows.Data.Xml.Dom.XmlDocument,ContentType=WindowsRuntime]|Out-Null",
  "$x=New-Object Windows.Data.Xml.Dom.XmlDocument",
  "$x.LoadXml('<toast><visual><binding template=\"ToastGeneric\"><text>'+[Security.SecurityElement]::Escape($t)+'</text><text>'+[Security.SecurityElement]::Escape($b)+'</text></binding></visual></toast>')",
  "[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('AIIT').Show([Windows.UI.Notifications.ToastNotification]::new($x))",
].join(';');

export function notificationCommand(platform: string, title: string, body: string): { file: string; args: string[]; env?: NodeJS.ProcessEnv } | null {
  if (platform === 'darwin') return { file: '/usr/bin/osascript', args: ['-e', MAC_SCRIPT, title, body] };
  if (platform === 'linux') return { file: 'notify-send', args: ['--app-name=AIIT', '--', title, body] };
  if (platform === 'win32') {
    return {
      file: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WINDOWS_SCRIPT],
      env: { ...process.env, AIIT_NOTIFY_TITLE: Buffer.from(title, 'utf8').toString('base64'), AIIT_NOTIFY_BODY: Buffer.from(body, 'utf8').toString('base64') },
    };
  }
  return null;
}

export function desktopNotifierOptionsFromEnv(env: NodeJS.ProcessEnv = process.env): DesktopNotifierOptions {
  const minutes = Number(env.AIIT_NOTIFY_COOLDOWN_MINUTES ?? '10');
  return {
    enabled: env.NODE_ENV !== 'test' && env.AIIT_DESKTOP_NOTIFICATIONS !== '0',
    cooldownMs: Number.isFinite(minutes) && minutes >= 0 ? Math.min(minutes, 24 * 60) * 60_000 : 600_000,
    quietHours: env.AIIT_QUIET_HOURS ?? null,
    portalUrl: env.AIIT_PORTAL_URL || 'http://127.0.0.1:3000/app',
  };
}

export class DesktopNotifier {
  private readonly last = new Map<string, number>();
  private readonly options: Required<Omit<DesktopNotifierOptions, 'quietHours'>> & { quietHours: string | null };

  constructor(options: DesktopNotifierOptions = {}) {
    const env = desktopNotifierOptionsFromEnv();
    this.options = {
      // Under NODE_ENV=test nothing is shown unless the test injects its own runner.
      enabled: options.enabled ?? (env.enabled || !!options.run),
      platform: options.platform ?? process.platform,
      run: options.run ?? defaultRunner,
      now: options.now ?? Date.now,
      cooldownMs: options.cooldownMs ?? env.cooldownMs!,
      quietHours: options.quietHours ?? env.quietHours ?? null,
      portalUrl: safeText(options.portalUrl ?? env.portalUrl, 120),
      localClock: options.localClock ?? (ms => { const d = new Date(ms); return { hours: d.getHours(), minutes: d.getMinutes() }; }),
    };
    if (process.env.NODE_ENV === 'test' && !options.run) this.options.enabled = false;
  }

  /** Returns what happened, for logs and tests. Never throws. */
  async notify(alert: DeviceAlert): Promise<'sent' | 'disabled' | 'cooldown' | 'quiet-hours' | 'unsupported' | 'failed'> {
    if (!this.options.enabled) return 'disabled';
    const now = this.options.now();
    const key = `${alert.incidentId}:${alert.kind}`;
    const previous = this.last.get(key);
    if (previous !== undefined && now - previous < this.options.cooldownMs) return 'cooldown';
    const clock = this.options.localClock(now);
    if (inQuietHours(this.options.quietHours, clock.hours, clock.minutes)) return 'quiet-hours';
    const { title, body } = formatAlert(alert, this.options.portalUrl);
    const command = notificationCommand(this.options.platform, title, body);
    if (!command) return 'unsupported';
    this.last.set(key, now);
    try {
      await this.options.run(command.file, command.args, { env: command.env, timeout: 10_000 });
      return 'sent';
    } catch {
      return this.options.platform === 'linux' ? 'unsupported' : 'failed';
    }
  }
}
