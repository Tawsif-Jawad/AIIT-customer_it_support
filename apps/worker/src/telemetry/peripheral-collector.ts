/**
 * Read-only printer spooler and audio service health for Tier 1 diagnostics.
 * - macOS / Linux: CUPS scheduler state (`lpstat -r`) and the number of queued jobs (`lpstat -o` line count);
 *   audio from `pgrep -x coreaudiod` (macOS) or PulseAudio / PipeWire (Linux).
 * - Windows: `Spooler` and `Audiosrv` service state plus the print queue count.
 * Only states and counts leave the device: never job titles, owners, document names or printer names.
 * Every probe is a fixed executable with an argument array, bounded by a timeout.
 */
import type { RootCauseDetails } from '../../../../packages/shared/src/root-cause-telemetry.ts';
import { queryWindows, windowsRecords } from './windows.ts';
import type { TelemetryCollectorDeps } from './types.ts';

export type PrinterSummary = NonNullable<RootCauseDetails['printerSummary']>;
export interface PeripheralReading { printerSummary: PrinterSummary | null; audioService: { name: string; state: 'RUNNING' | 'STOPPED' } | null }

/** `lpstat -r`: "scheduler is running" / "scheduler is not running". */
export function parseLpstatScheduler(stdout: string): boolean | null {
  if (/scheduler is not running/i.test(stdout)) return false;
  return /scheduler is running/i.test(stdout) ? true : null;
}

/** `lpstat -o`: one line per queued job; only the count is kept. */
export function countLpstatJobs(stdout: string): number {
  return Math.min(10_000, stdout.split('\n').filter(line => /^\S+-\d+\s/.test(line)).length);
}

const exists = (deps: TelemetryCollectorDeps, path: string) => { try { return deps.exists(path); } catch { return false; } };
const running = async (deps: TelemetryCollectorDeps, name: string) => {
  const result = await deps.execCommand('/usr/bin/pgrep', ['-x', name], 2000).catch(() => null);
  return result ? result.exitCode === 0 : null;
};

export async function collectPeripheralHealth(deps: TelemetryCollectorDeps): Promise<PeripheralReading> {
  if (deps.platform === 'windows') {
    const [record] = windowsRecords(await queryWindows(deps,
      "$p=Get-Service -Name Spooler -ErrorAction SilentlyContinue; $a=Get-Service -Name Audiosrv -ErrorAction SilentlyContinue; " +
      "[pscustomobject]@{ Spooler=[string]$p.Status; Audio=[string]$a.Status; " +
      "Jobs=@(Get-Printer -ErrorAction SilentlyContinue | Get-PrintJob -ErrorAction SilentlyContinue).Count } | ConvertTo-Json -Compress", 5000));
    if (!record) return { printerSummary: null, audioService: null };
    const jobs = Number(record.Jobs);
    return {
      printerSummary: { spoolerRunning: record.Spooler === 'Running' ? true : record.Spooler === 'Stopped' ? false : null,
        queuedJobs: Number.isInteger(jobs) && jobs >= 0 ? Math.min(10_000, jobs) : null },
      audioService: record.Audio === 'Running' ? { name: 'Audiosrv', state: 'RUNNING' }
        : record.Audio === 'Stopped' ? { name: 'Audiosrv', state: 'STOPPED' } : null,
    };
  }
  const lpstat = exists(deps, '/usr/bin/lpstat') ? '/usr/bin/lpstat' : exists(deps, '/bin/lpstat') ? '/bin/lpstat' : null;
  const [scheduler, jobs, audio] = await Promise.all([
    lpstat ? deps.execCommand(lpstat, ['-r'], 2500).catch(() => null) : null,
    lpstat ? deps.execCommand(lpstat, ['-o'], 2500).catch(() => null) : null,
    deps.platform === 'macos'
      ? running(deps, 'coreaudiod').then(on => on === null ? null : { name: 'coreaudiod', state: on ? 'RUNNING' as const : 'STOPPED' as const })
      : Promise.all([running(deps, 'pulseaudio'), running(deps, 'pipewire')]).then(([pulse, pipewire]) =>
        pulse ? { name: 'pulseaudio', state: 'RUNNING' as const } : pipewire ? { name: 'pipewire', state: 'RUNNING' as const } : null),
  ]);
  const spoolerRunning = scheduler ? parseLpstatScheduler(scheduler.stdout + '\n' + scheduler.stderr) : null;
  return {
    printerSummary: lpstat ? { spoolerRunning, queuedJobs: jobs && jobs.exitCode === 0 ? countLpstatJobs(jobs.stdout) : spoolerRunning === false ? null : 0 } : null,
    audioService: audio,
  };
}
