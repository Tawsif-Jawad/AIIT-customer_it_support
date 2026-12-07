/**
 * Native desktop notifications: argv-only command construction per platform, control-character and
 * injection stripping, cooldown, quiet hours, NODE_ENV=test suppression, and agent wiring.
 * Uses a mocked runner only: no real notification is ever shown.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DesktopNotifier, desktopNotifierOptionsFromEnv, formatAlert, inQuietHours, notificationCommand, safeText, type DeviceAlert } from '../apps/worker/src/desktop-notifier.ts';
import { DeviceAgentClient } from '../apps/worker/src/device-agent.ts';
import { deviceAlertsForAgent } from '../apps/api/src/device-alerts.ts';
import type { ManagedDevice } from '../packages/shared/src/index.ts';

const hostile = 'Chrome"); do shell script "rm -rf ~" --\u0007\n$(whoami)`id`‮';
const alert = (over: Partial<DeviceAlert> = {}): DeviceAlert =>
  ({ incidentId: 'inc-1', kind: 'opened', signal: 'cpu', title: 'Sustained high CPU utilization', metricPercent: 84.4, culprit: 'Google Chrome Helper', ...over });

function recorder() {
  const calls: { file: string; args: string[]; env?: NodeJS.ProcessEnv }[] = [];
  return { calls, run: async (file: string, args: string[], options: { env?: NodeJS.ProcessEnv }) => { calls.push({ file, args, env: options.env }); } };
}

test('message text is plain, truncated and stripped of control and bidi characters', () => {
  assert.equal(safeText('a\u0000b\u001bc‮d\n e', 50), 'a b c d e');
  assert.equal(safeText('x'.repeat(300), 20).length, 20);
  const text = formatAlert(alert(), 'http://127.0.0.1:3000/app');
  assert.equal(text.title, 'AIIT: High CPU usage (84%) — Google Chrome Helper');
  assert.equal(text.body, 'Open AIIT to inspect: http://127.0.0.1:3000/app');
  assert.equal(formatAlert(alert({ kind: 'recovered' }), 'x').title, 'AIIT: back to normal');
  assert.doesNotMatch(JSON.stringify(formatAlert(alert({ culprit: hostile }), 'x')), /[\u0000-\u001f‮]/);
});

test('macOS, Linux and Windows commands pass user text only as data, never as script', () => {
  const title = safeText(hostile, 90), body = 'Open AIIT';
  const mac = notificationCommand('darwin', title, body)!;
  assert.equal(mac.file, '/usr/bin/osascript');
  assert.deepEqual(mac.args.slice(2), [title, body], 'text travels as argv items');
  assert.doesNotMatch(mac.args[1], /Chrome|whoami|rm -rf/, 'the AppleScript is fixed');
  assert.match(mac.args[1], /on run argv/);

  const linux = notificationCommand('linux', title, body)!;
  assert.deepEqual(linux, { file: 'notify-send', args: ['--app-name=AIIT', '--', title, body] });

  const win = notificationCommand('win32', title, body)!;
  assert.equal(win.file, 'powershell.exe');
  assert.doesNotMatch(win.args.join(' '), /Chrome|whoami|rm -rf/, 'the PowerShell script is fixed');
  assert.match(win.args.at(-1)!, /SecurityElement\]::Escape/);
  assert.equal(Buffer.from(win.env!.AIIT_NOTIFY_TITLE!, 'base64').toString('utf8'), title);
  assert.equal(notificationCommand('aix', title, body), null);
});

test('cooldown per incident and kind, quiet hours, and default config', async () => {
  let now = Date.parse('2026-12-06T12:00:00Z');
  const { calls, run } = recorder();
  const notifier = new DesktopNotifier({ platform: 'darwin', run, now: () => now, cooldownMs: 10 * 60_000, localClock: () => ({ hours: 12, minutes: 0 }) });
  assert.equal(await notifier.notify(alert()), 'sent');
  assert.equal(await notifier.notify(alert()), 'cooldown');
  assert.equal(await notifier.notify(alert({ kind: 'recovered' })), 'sent', 'recovery is a different notification');
  now += 10 * 60_000;
  assert.equal(await notifier.notify(alert()), 'sent');
  assert.equal(calls.length, 3);

  assert.equal(inQuietHours('22:00-07:00', 23, 30), true);
  assert.equal(inQuietHours('22:00-07:00', 6, 59), true);
  assert.equal(inQuietHours('22:00-07:00', 7, 0), false);
  assert.equal(inQuietHours('12:00-13:00', 12, 30), true);
  assert.equal(inQuietHours('garbage', 12, 30), false);
  const quiet = new DesktopNotifier({ platform: 'darwin', run, quietHours: '22:00-07:00', localClock: () => ({ hours: 23, minutes: 0 }) });
  assert.equal(await quiet.notify(alert()), 'quiet-hours');

  assert.deepEqual(desktopNotifierOptionsFromEnv({ NODE_ENV: 'development' }),
    { enabled: true, cooldownMs: 600_000, quietHours: null, portalUrl: 'http://127.0.0.1:3000/app' });
  assert.equal(desktopNotifierOptionsFromEnv({ NODE_ENV: 'test' }).enabled, false);
  assert.equal(desktopNotifierOptionsFromEnv({ NODE_ENV: 'development', AIIT_DESKTOP_NOTIFICATIONS: '0' }).enabled, false);
  assert.equal(desktopNotifierOptionsFromEnv({ AIIT_NOTIFY_COOLDOWN_MINUTES: '3', AIIT_PORTAL_URL: 'http://x/app' }).cooldownMs, 180_000);
});

test('NODE_ENV=test never reaches the real OS, and a failed or missing notifier never throws', async () => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(await new DesktopNotifier({ platform: 'darwin' }).notify(alert()), 'disabled');
  const failing = new DesktopNotifier({ platform: 'linux', run: async () => { throw new Error('ENOENT notify-send'); } });
  assert.equal(await failing.notify(alert()), 'unsupported');
  const mac = new DesktopNotifier({ platform: 'darwin', run: async () => { throw new Error('denied'); } });
  assert.equal(await mac.notify(alert()), 'failed');
});

test('agent notifies only for server-confirmed alerts and ignores malformed entries', async () => {
  const { calls, run } = recorder();
  const notifier = new DesktopNotifier({ platform: 'linux', run, localClock: () => ({ hours: 12, minutes: 0 }) });
  const agent = new DeviceAgentClient({ apiBaseUrl: 'http://127.0.0.1:1', deviceId: 'd1', hostname: 'h', platform: 'linux', credentialId: 'c',
    credentialSecret: 's', jobVerificationKeyHex: '00'.repeat(32) }, { request: async () => ({ status: 200, data: {} }) }, undefined, undefined, undefined,
  { enabled: false, notifier });
  await (agent as unknown as { notifyAlerts(a: unknown): Promise<void> }).notifyAlerts([
    { incidentId: 'i1', kind: 'opened', signal: 'memory', title: 'Sustained memory or swap pressure', metricPercent: 93, culprit: 'Teams' },
    { incidentId: 'i2', kind: 'deleted', signal: 'cpu', title: 'x' }, { nope: true }, 'string',
  ]);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args.slice(2), ['AIIT: High memory use (93%) — Teams', 'Open AIIT to inspect: http://127.0.0.1:3000/app']);
});

test('server alert reduction: own device incidents only, culprit only on opened alerts', () => {
  const device = { id: 'd1', capabilities: { endpointHealth: {
    incidents: [
      { id: 'a', deviceId: 'd1', signal: 'cpu', severity: 'HIGH', title: 'Sustained high CPU utilization', employeeSummary: 's', metricsSnapshot: { utilizationPercent: 84.2, runawayProcess: null } },
      { id: 'b', deviceId: 'other', signal: 'cpu', severity: 'HIGH', title: 'x', employeeSummary: 's', metricsSnapshot: {} },
    ],
    latestRootCause: { details: { topCpuProcesses: [{ name: 'Chrome Helper' }] } },
  } } } as unknown as ManagedDevice;
  const alerts = deviceAlertsForAgent(device, ['a', 'b', 'missing'], ['a']);
  assert.equal(alerts.length, 2);
  assert.deepEqual([alerts[0].kind, alerts[0].metricPercent, alerts[0].culprit], ['opened', 84, 'Chrome Helper']);
  assert.deepEqual([alerts[1].kind, alerts[1].culprit], ['recovered', null]);
});
