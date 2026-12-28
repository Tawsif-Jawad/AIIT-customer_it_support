import type { RootCauseDetails } from '../../../../packages/shared/src/root-cause-telemetry.ts';
/**
 * Shared types and dependency-injectable OS adapter interfaces for real-device
 * continuous endpoint health telemetry collectors.
 *
 * Security & privacy invariants:
 * - Structured process execution (`execFile` with `shell: false`) only.
 * - Minimal technical metadata only: never collects personal file contents,
 *   command-line arguments, browser history, or credentials.
 */

import type fs from 'node:fs';
import type { CpuInfo } from 'node:os';
import type {
  CpuHealthSignal,
  EndpointTelemetrySignals,
  MemoryHealthSignal,
  NetworkHealthSignal,
  ServiceHealthSignal,
  StorageHealthSignal,
  SupportedPlatform,
} from '../../../../packages/shared/src/index.ts';

export interface CpuTickSnapshot {
  idle: number;
  total: number;
}

export interface ExecCommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export type ExecCommandFn = (
  executable: string,
  args: string[],
  timeoutMs?: number
) => Promise<ExecCommandResult>;

export type DnsProbeFn = (hostname: string, timeoutMs?: number) => Promise<{ reachable: boolean; latencyMs: number | null }>;

export interface TelemetryCollectorConfig {
  rootCause?: boolean;
  approvedCacheRoot?: string;
  /** Threshold (%) above which the top process is flagged as a runaway process (default: 85). */
  runawayProcessCpuThresholdPercent?: number;
  /** Optional explicit mount paths to monitor in addition to discovered OS mounts. */
  monitoredMounts?: string[];
  /** Optional list of critical OS services (`systemd` / `launchd` / SCM names) to inspect. */
  monitoredServices?: string[];
  /** Network probe mode: `'auto'` (default OS gateway + resolver), `'loopback_safe'`, or `'disabled'`. */
  networkMode?: 'auto' | 'loopback_safe' | 'disabled';
  /** Optional explicit gateway IP/hostname override for controlled environments. */
  gatewayTargetOverride?: string;
  /** Hostname resolved via local OS DNS client to measure DNS health (default: `'localhost'`; `'google.com'` in Tier 1 auto mode). */
  dnsQueryHost?: string;
  /** Allowlisted public IPv4 for the Tier 1 external path ping (default `1.1.1.1`; see EXTERNAL_PING_TARGETS). */
  externalPingTarget?: string;
  /** macOS: the Wi-Fi scan written by AIIT.app, tried before its default locations (AIIT_WIFI_SCAN_FILE). */
  wifiScanFile?: string;
}

export interface TelemetryCollectorDeps {
  platform: SupportedPlatform;
  agentStartedAtMs: number;
  now: () => number;
  cpus: () => CpuInfo[];
  loadavg: () => number[];
  totalmem: () => number;
  freemem: () => number;
  hostname: () => string;
  readFile: (filePath: string) => string;
  exists: (filePath: string) => boolean;
  statfs: (mountPath: string) => fs.StatsFs | fs.BigIntStatsFs;
  execCommand: ExecCommandFn;
  dnsProbe: DnsProbeFn;
  sleepMs: (ms: number) => Promise<void>;
}

export interface PlatformTelemetryAdapter {
  readonly platform: SupportedPlatform;
  collectCpu(
    deps: TelemetryCollectorDeps,
    config: TelemetryCollectorConfig,
    previousTicks: CpuTickSnapshot | null
  ): Promise<{ signal: CpuHealthSignal; nextTicks: CpuTickSnapshot }>;
  collectMemory(deps: TelemetryCollectorDeps, config: TelemetryCollectorConfig): Promise<MemoryHealthSignal>;
  collectStorage(deps: TelemetryCollectorDeps, config: TelemetryCollectorConfig): Promise<StorageHealthSignal>;
  collectNetwork(deps: TelemetryCollectorDeps, config: TelemetryCollectorConfig): Promise<NetworkHealthSignal>;
  collectServices(
    deps: TelemetryCollectorDeps,
    config: TelemetryCollectorConfig,
    collectorErrors: readonly string[]
  ): Promise<ServiceHealthSignal>;
}

export interface CollectedTelemetrySnapshot {
  signals: EndpointTelemetrySignals;
  rootCause?: RootCauseDetails;
  nextCpuTicks: CpuTickSnapshot | null;
  collectorErrors: string[];
}
