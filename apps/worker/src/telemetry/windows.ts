import type { TelemetryCollectorDeps } from './types.ts';

export const windowsSystem32 = 'C:\\Windows\\System32';
export const windowsPowerShell = windowsSystem32 + '\\WindowsPowerShell\\v1.0\\powershell.exe';

/** Execute a fixed PowerShell query. Callers must validate any identifier embedded in the script. */
export async function queryWindows(deps: Pick<TelemetryCollectorDeps, 'execCommand'>, script: string, timeoutMs = 3000): Promise<unknown> {
  const result = await deps.execCommand(windowsPowerShell,
    ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop'; " + script], timeoutMs);
  if (result.exitCode !== 0) return null;
  try { return JSON.parse(result.stdout); } catch { return null; }
}

export function windowsRecords(value: unknown): Record<string, unknown>[] {
  return (Array.isArray(value) ? value : [value])
    .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && !Array.isArray(item));
}

export function windowsNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}
