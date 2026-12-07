/**
 * Modular Critical Services & Agent Health Collector
 * - Linux: inspects configured critical services via `systemctl is-active` (with OpenRC `rc-service` fallback).
 * - macOS: inspects configured `launchd` services via `/bin/launchctl list <service>` / `launchctl print`.
 * - Windows: clean typed adapter stub (`Get-Service` / SCM ready).
 * Also reports agent uptime and sanitized collector error codes so AIIT can distinguish
 * transport `OFFLINE` from live `UNHEALTHY` endpoints.
 */

import type { MonitoredServiceSample, ServiceHealthSignal } from '../../../../packages/shared/src/index.ts';
import { queryWindows, windowsRecords } from './windows.ts';
import type { TelemetryCollectorConfig, TelemetryCollectorDeps } from './types.ts';

const SAFE_SERVICE_NAME_RE = /^[a-zA-Z0-9._@-]{1,96}$/;

export function parseLaunchctlListOutput(serviceName: string, stdout: string, exitCode: number): MonitoredServiceSample {
  if (exitCode !== 0) {
    return { name: serviceName, state: 'STOPPED', exitCode };
  }
  const pidMatch = /"PID"\s*=\s*(\d+)/i.exec(stdout);
  const lastExitMatch = /"LastExitStatus"\s*=\s*(-?\d+)/i.exec(stdout);
  const lastExit = lastExitMatch ? Number(lastExitMatch[1]) : 0;
  if (pidMatch && Number(pidMatch[1]) > 0) {
    return { name: serviceName, state: 'RUNNING', exitCode: lastExit };
  }
  if (lastExit !== 0) {
    return { name: serviceName, state: 'FAILED', exitCode: lastExit };
  }
  // Single-line `launchctl list` tabular format fallback (`PID\tStatus\tLabel`)
  const firstLine = stdout.trim().split('\n')[0]?.trim() || '';
  const cols = firstLine.split(/\s+/);
  if (cols.length >= 3 && cols[2] === serviceName) {
    const pid = cols[0] === '-' ? null : Number(cols[0]);
    const status = Number(cols[1]);
    if (pid && pid > 0) return { name: serviceName, state: 'RUNNING', exitCode: 0 };
    if (Number.isFinite(status) && status !== 0) return { name: serviceName, state: 'FAILED', exitCode: status };
  }
  return { name: serviceName, state: 'STOPPED', exitCode: lastExit };
}

export function parseSystemctlActiveOutput(serviceName: string, stdout: string, exitCode: number): MonitoredServiceSample {
  const stateText = stdout.trim().split('\n')[0]?.trim().toLowerCase() || '';
  if (stateText === 'active' || stateText === 'reloading') {
    return { name: serviceName, state: 'RUNNING', exitCode: 0 };
  }
  if (stateText === 'failed') {
    return { name: serviceName, state: 'FAILED', exitCode: exitCode || 1 };
  }
  if (stateText === 'inactive' || stateText === 'deactivating') {
    return { name: serviceName, state: 'STOPPED', exitCode };
  }
  return { name: serviceName, state: exitCode === 0 ? 'RUNNING' : 'STOPPED', exitCode };
}

async function checkSingleService(
  deps: TelemetryCollectorDeps,
  serviceName: string
): Promise<MonitoredServiceSample> {
  if (deps.platform === 'windows') {
    const records = windowsRecords(await queryWindows(deps,
      `Get-CimInstance Win32_Service -Filter "Name='${serviceName}'" | Select-Object State,ExitCode | ConvertTo-Json -Compress`));
    const service = records[0];
    if (!service) return { name: serviceName, state: 'UNSUPPORTED', exitCode: null };
    const exitCode = typeof service.ExitCode === 'number' ? service.ExitCode : null;
    const state = service.State === 'Running' ? 'RUNNING' : service.State === 'Stopped'
      ? (exitCode ? 'FAILED' : 'STOPPED') : 'UNSUPPORTED';
    return { name: serviceName, state, exitCode };
  }

  if (deps.platform === 'macos') {
    const res = await deps.execCommand('/bin/launchctl', ['list', serviceName], 2500);
    return parseLaunchctlListOutput(serviceName, res.stdout, res.exitCode);
  }

  // Linux: systemd primary, OpenRC fallback
  const systemctlBin = deps.exists('/bin/systemctl') ? '/bin/systemctl' : '/usr/bin/systemctl';
  if (deps.exists(systemctlBin)) {
    const res = await deps.execCommand(systemctlBin, ['is-active', serviceName], 2500);
    return parseSystemctlActiveOutput(serviceName, res.stdout, res.exitCode);
  }
  if (deps.exists('/sbin/rc-service')) {
    const res = await deps.execCommand('/sbin/rc-service', [serviceName, 'status'], 2500);
    return {
      name: serviceName,
      state: res.exitCode === 0 ? 'RUNNING' : 'STOPPED',
      exitCode: res.exitCode,
    };
  }
  return { name: serviceName, state: 'UNSUPPORTED', exitCode: null };
}

export async function collectServiceSignal(
  deps: TelemetryCollectorDeps,
  config: TelemetryCollectorConfig,
  collectorErrors: readonly string[]
): Promise<ServiceHealthSignal> {
  const configured = (config.monitoredServices || [])
    .map(s => s.trim()).filter(s => !s.startsWith('-'))
    .filter(s => SAFE_SERVICE_NAME_RE.test(s))
    .slice(0, 16);

  const checkedServices: MonitoredServiceSample[] = [];
  for (let start = 0; start < configured.length; start += 4) {
    checkedServices.push(...await Promise.all(configured.slice(start, start + 4).map(name => checkSingleService(deps, name))));
  }

  const failedServices = checkedServices
    .filter(s => s.state === 'FAILED' || s.state === 'STOPPED')
    .map(s => s.name);

  const uptimeMs = Math.max(0, deps.now() - deps.agentStartedAtMs);
  const agentUptimeSeconds = Math.floor(uptimeMs / 1000);

  return {
    checkedServices,
    failedServices,
    agentUptimeSeconds,
    collectorErrors: collectorErrors.map(e => String(e).slice(0, 120)).slice(0, 16),
  };
}
