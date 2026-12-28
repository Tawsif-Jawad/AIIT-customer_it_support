/**
 * Real device name for Device Health: OS hostname, hardware model and friendly OS name.
 *
 * Read-only: fixed OS queries and world-readable files, never a serial number or UUID. Every source is optional;
 * a missing tool, timeout or odd value leaves the field out and never stops the agent.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import type { SupportedPlatform } from '../../../packages/shared/src/index.ts';
import { cleanDeviceIdentity, cleanDeviceText, type DeviceIdentityFields } from '../../../packages/shared/src/device-identity.ts';
import { windowsPowerShell } from './telemetry/windows.ts';

export interface HostIdentityDeps {
  hostname: () => string;
  /** Stdout of a fixed executable; throws when it fails or times out. */
  run: (executable: string, args: string[]) => string;
  readFile: (file: string) => string;
}

const defaultDeps: HostIdentityDeps = {
  hostname: () => os.hostname(),
  run: (executable, args) => execFileSync(executable, args, {
    encoding: 'utf8', timeout: 8000, killSignal: 'SIGKILL', maxBuffer: 256 * 1024, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
    env: process.platform === 'win32'
      ? { PATH: 'C:\\Windows\\System32;C:\\Windows\\System32\\WindowsPowerShell\\v1.0', SystemRoot: 'C:\\Windows' }
      : { PATH: '/usr/sbin:/usr/bin:/sbin:/bin', LC_ALL: 'C' },
  }),
  readFile: file => fs.readFileSync(file, 'utf8'),
};

/** Values board makers leave in firmware when nobody filled in the real model. */
const placeholder = /^(?:system (?:product name|manufacturer|version|model)|to be filled by o\.?\s?e\.?\s?m\.?|default string|not (?:applicable|available|specified)|unknown|none|n\/a|o\.?e\.?m\.?|type1productconfigid|invalid|[0x.\s-]+)$/i;

function attempt<T>(read: () => T): T | undefined {
  try { return read(); } catch { return undefined; }
}

/** "HP" + "HP EliteBook 840 G8" -> "HP EliteBook 840 G8"; "Dell Inc." + "Latitude 5420" -> "Dell Inc. Latitude 5420". */
export function joinHardwareModel(manufacturer: unknown, model: unknown): string | undefined {
  const usable = (value: unknown) => {
    const text = cleanDeviceText(value, 96);
    return text && !placeholder.test(text) ? text : undefined;
  };
  const maker = usable(manufacturer);
  const name = usable(model);
  if (!maker || !name) return name ?? maker;
  const lower = name.toLowerCase();
  // "HP Inc." also counts as already present in "HP EliteBook ...".
  const repeated = [maker, maker.split(' ')[0]!].some(prefix => lower === prefix.toLowerCase() || lower.startsWith(`${prefix.toLowerCase()} `));
  return repeated ? name : `${maker} ${name}`;
}

const windowsQuery = "$ErrorActionPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; " +
  '$c=Get-CimInstance Win32_ComputerSystem; $o=Get-CimInstance Win32_OperatingSystem; ' +
  '[pscustomobject]@{manufacturer=$c.Manufacturer;model=$c.Model;os=$o.Caption} | ConvertTo-Json -Compress';

function readIdentity(platform: SupportedPlatform, deps: HostIdentityDeps): DeviceIdentityFields {
  if (platform === 'windows') {
    const row = attempt(() => JSON.parse(deps.run(windowsPowerShell, ['-NoProfile', '-NonInteractive', '-Command', windowsQuery])
      .replace(/^\uFEFF/, '')) as Record<string, unknown> | null);
    return {
      hardwareModel: joinHardwareModel(row?.manufacturer, row?.model),
      // "Microsoft Windows 11 Pro" -> "Windows 11 Pro"
      osName: cleanDeviceText(row?.os, 64)?.replace(/^Microsoft\s+(?=Windows)/i, ''),
    };
  }
  if (platform === 'macos') {
    const hardware = attempt(() => (JSON.parse(deps.run('/usr/sbin/system_profiler', ['-json', 'SPHardwareDataType'])) as
      { SPHardwareDataType?: Record<string, unknown>[] }).SPHardwareDataType?.[0]);
    const profiled = [hardware?.machine_name, hardware?.machine_model].map(value => cleanDeviceText(value, 48)).filter(Boolean).join(' ');
    const version = (flag: string) => cleanDeviceText(attempt(() => deps.run('/usr/bin/sw_vers', [flag])), 32);
    const product = version('-productName');
    return {
      hardwareModel: profiled || attempt(() => deps.run('/usr/sbin/sysctl', ['-n', 'hw.model'])),
      osName: product ? [product, version('-productVersion')].filter(Boolean).join(' ') : undefined,
    };
  }
  const dmi = (name: string) => attempt(() => deps.readFile(`/sys/class/dmi/id/${name}`));
  const release = attempt(() => deps.readFile('/etc/os-release'));
  return {
    hardwareModel: joinHardwareModel(dmi('sys_vendor'), dmi('product_name')),
    osName: release?.match(/^PRETTY_NAME=(.*)$/m)?.[1]?.trim().replace(/^(["'])(.*)\1$/, '$2'),
  };
}

export function collectHostIdentity(platform: SupportedPlatform, deps: HostIdentityDeps = defaultDeps): DeviceIdentityFields {
  return cleanDeviceIdentity({ machineName: attempt(deps.hostname), ...attempt(() => readIdentity(platform, deps)) });
}

const RETRY_MS = 10 * 60_000;
const cache = new Map<SupportedPlatform, { value: DeviceIdentityFields; at: number; tries: number }>();

/**
 * Cached: the agent rebuilds its capabilities on every poll, and these values only change with a restart.
 * An incomplete reading (for example a slow first PowerShell start) is tried again after ten minutes, three tries in all.
 */
export function hostIdentity(platform: SupportedPlatform): DeviceIdentityFields {
  const known = cache.get(platform);
  if (known && ((known.value.hardwareModel && known.value.osName) || known.tries >= 3 || performance.now() - known.at < RETRY_MS)) return known.value;
  const value = { ...known?.value, ...collectHostIdentity(platform) };
  cache.set(platform, { value, at: performance.now(), tries: (known?.tries ?? 0) + 1 });
  return value;
}
