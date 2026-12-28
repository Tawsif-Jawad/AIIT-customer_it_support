/**
 * @it-support/api — Continuous Multi-Signal Endpoint Health Ingestion,
 * Deterministic Breach/Recovery Evaluation, Noise Control, and Proactive Notifications.
 *
 * Security & Architectural Invariants:
 * - Verifies enrolled device identity, HMAC-SHA256 telemetry envelope signature, freshness,
 *   per-device replay nonces, monotonic timestamps, and strict SBU isolation.
 * - Works 100% deterministically with zero LLM dependency.
 * - Enforces sustained-fault confirmation (N consecutive breaches), hysteresis (separate
 *   trigger vs. recovery thresholds), per-(device, signal) incident deduplication, and cooldowns.
 * - Strict separation between monitoring and repair: may emit employee/IT notifications and
 *   optional Mode A read-only diagnostics, NEVER unauthorized repairs.
 */

import crypto from 'node:crypto';
import {
  ENDPOINT_SIGNAL_KINDS,
  getRegistryCommand,
  selectEscalationRecipient,
  verifyAgentTelemetryEnvelope,
  type AgentHeartbeatTelemetrySummary,
  type AgentTelemetryReport,
  type CpuHealthSignal,
  type EndpointHealthPosture,
  type EndpointMultiSignalHealthState,
  type EndpointSignalKind,
  type EndpointTelemetrySignals,
  type ManagedDevice,
  type MemoryHealthSignal,
  type NetworkHealthSignal,
  type Notification,
  type ProactiveHealthIncident,
  type ProactiveHealthIncidentView,
  type ProactiveIncidentSeverity,
  type ServiceHealthSignal,
  type SignalEvaluationState,
  type SignedAgentTelemetryEnvelope,
  type StorageHealthSignal,
  type TerminalSystemPolicy,
  type User,
} from '../../../packages/shared/src/index.ts';
import type { DatabaseState } from './store.ts';
import type { TerminalExecutionService } from './terminal-service.ts';

export interface SignalRuleConfig {
  sustainedBreachSamples: number;
  sustainedRecoverySamples: number;
}

export interface EndpointMonitoringPolicy {
  enabled: boolean;
  telemetryIntervalMs: number;
  staleSampleMultiplier: number;
  cooldownMs: number;
  maxBufferedSampleAgeMs: number;
  notificationChannel: 'IN_APP_ONLY' | 'EMAIL_AND_IN_APP';
  thresholds: {
    cpuTriggerPercent: number;
    cpuHighPercent: number;
    cpuCriticalPercent: number;
    cpuRecoverPercent: number;
    memoryTriggerPercent: number;
    memoryHighPercent: number;
    memoryCriticalPercent: number;
    memoryRecoverPercent: number;
    swapTriggerPercent: number;
    swapRecoverPercent: number;
    storageTriggerPercent: number;
    storageHighPercent: number;
    storageCriticalPercent: number;
    storageRecoverPercent: number;
    inodeTriggerPercent: number;
    inodeRecoverPercent: number;
    gatewayLatencyTriggerMs: number;
    gatewayLatencyRecoverMs: number;
    dnsLatencyTriggerMs: number;
    dnsLatencyRecoverMs: number;
  };
  rules: Record<EndpointSignalKind, SignalRuleConfig>;
}

function envInt(env: NodeJS.ProcessEnv, key: string, fallback: number, min: number, max: number): number {
  const v = Number(env[key]);
  return Number.isInteger(v) && v >= min && v <= max ? v : fallback;
}

export function proactiveMonitoringPolicy(env: NodeJS.ProcessEnv = process.env): EndpointMonitoringPolicy {
  const enabled =
    env.NODE_ENV === 'test'
      ? env.AIIT_PROACTIVE_MONITORING === '1'
      : env.AIIT_PROACTIVE_MONITORING !== '0';
  const intervalSec = envInt(env, 'AIIT_PROACTIVE_TELEMETRY_INTERVAL_SECONDS', 30, 5, 3600);
  const cooldownSec = envInt(env, 'AIIT_PROACTIVE_COOLDOWN_SECONDS', 900, 0, 86_400);
  const maxBufSec = envInt(env, 'AIIT_PROACTIVE_MAX_BUFFERED_AGE_SECONDS', 3600, 60, 86_400);
  const channel = env.AIIT_PROACTIVE_NOTIFICATION_CHANNEL === 'EMAIL_AND_IN_APP' ? 'EMAIL_AND_IN_APP' : 'IN_APP_ONLY';

  return {
    enabled,
    telemetryIntervalMs: intervalSec * 1000,
    staleSampleMultiplier: 3,
    cooldownMs: cooldownSec * 1000,
    maxBufferedSampleAgeMs: maxBufSec * 1000,
    notificationChannel: channel,
    thresholds: {
      cpuTriggerPercent: envInt(env, 'AIIT_CPU_TRIGGER_PERCENT', 90, 50, 100),
      cpuHighPercent: 94,
      cpuCriticalPercent: 98,
      cpuRecoverPercent: envInt(env, 'AIIT_CPU_RECOVER_PERCENT', 75, 20, 89),
      memoryTriggerPercent: envInt(env, 'AIIT_MEMORY_TRIGGER_PERCENT', 90, 50, 100),
      memoryHighPercent: 94,
      memoryCriticalPercent: 97,
      memoryRecoverPercent: envInt(env, 'AIIT_MEMORY_RECOVER_PERCENT', 80, 20, 89),
      swapTriggerPercent: envInt(env, 'AIIT_SWAP_TRIGGER_PERCENT', 85, 50, 100),
      swapRecoverPercent: envInt(env, 'AIIT_SWAP_RECOVER_PERCENT', 70, 10, 84),
      storageTriggerPercent: envInt(env, 'AIIT_STORAGE_TRIGGER_PERCENT', 90, 50, 100),
      storageHighPercent: 95,
      storageCriticalPercent: 98,
      storageRecoverPercent: envInt(env, 'AIIT_STORAGE_RECOVER_PERCENT', 85, 20, 89),
      inodeTriggerPercent: envInt(env, 'AIIT_INODE_TRIGGER_PERCENT', 90, 50, 100),
      inodeRecoverPercent: envInt(env, 'AIIT_INODE_RECOVER_PERCENT', 85, 20, 89),
      gatewayLatencyTriggerMs: envInt(env, 'AIIT_GATEWAY_LATENCY_TRIGGER_MS', 250, 50, 5000),
      gatewayLatencyRecoverMs: envInt(env, 'AIIT_GATEWAY_LATENCY_RECOVER_MS', 120, 10, 249),
      dnsLatencyTriggerMs: envInt(env, 'AIIT_DNS_LATENCY_TRIGGER_MS', 300, 50, 5000),
      dnsLatencyRecoverMs: envInt(env, 'AIIT_DNS_LATENCY_RECOVER_MS', 150, 10, 299),
    },
    rules: {
      cpu: {
        sustainedBreachSamples: envInt(env, 'AIIT_CPU_BREACH_SAMPLES', 3, 1, 20),
        sustainedRecoverySamples: envInt(env, 'AIIT_CPU_RECOVERY_SAMPLES', 2, 1, 20),
      },
      memory: {
        sustainedBreachSamples: envInt(env, 'AIIT_MEMORY_BREACH_SAMPLES', 3, 1, 20),
        sustainedRecoverySamples: envInt(env, 'AIIT_MEMORY_RECOVERY_SAMPLES', 2, 1, 20),
      },
      storage: {
        sustainedBreachSamples: envInt(env, 'AIIT_STORAGE_BREACH_SAMPLES', 2, 1, 20),
        sustainedRecoverySamples: envInt(env, 'AIIT_STORAGE_RECOVERY_SAMPLES', 2, 1, 20),
      },
      network: {
        sustainedBreachSamples: envInt(env, 'AIIT_NETWORK_BREACH_SAMPLES', 2, 1, 20),
        sustainedRecoverySamples: envInt(env, 'AIIT_NETWORK_RECOVERY_SAMPLES', 2, 1, 20),
      },
      services: {
        sustainedBreachSamples: envInt(env, 'AIIT_SERVICES_BREACH_SAMPLES', 2, 1, 20),
        sustainedRecoverySamples: envInt(env, 'AIIT_SERVICES_RECOVERY_SAMPLES', 2, 1, 20),
      },
    },
  };
}

function getTelemetrySigningSecret(): string {
  return process.env.TERMINAL_SIGNING_SECRET || process.env.JWT_SIGNING_SECRET || 'aiit-terminal-job-signing-secret-dev-v1';
}

export function deriveDeviceTelemetryKeyFromHash(deviceId: string, credentialHash: string): Buffer {
  return crypto
    .createHmac('sha256', getTelemetrySigningSecret())
    .update(`device-job-key:${deviceId}:${credentialHash}`)
    .digest();
}

const SEVERITY_RANK: Record<ProactiveIncidentSeverity, number> = {
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  CRITICAL: 4,
};

interface EvaluatedSignalOutcome {
  zone: 'BREACH' | 'HYSTERESIS' | 'RECOVERED';
  severity: ProactiveIncidentSeverity;
  title: string;
  employeeSummaryEn: string;
  employeeSummaryBn: string;
  technicalSummary: string;
  metricsSnapshot: Record<string, unknown>;
  recommendedDiagnostics: string[];
}

function evaluateCpu(signal: CpuHealthSignal, policy: EndpointMonitoringPolicy): EvaluatedSignalOutcome {
  const { cpuTriggerPercent, cpuHighPercent, cpuCriticalPercent, cpuRecoverPercent } = policy.thresholds;
  const util = signal.utilizationPercent;
  const rp = signal.runawayProcess;
  const breached = util >= cpuTriggerPercent || rp !== null;
  const recovered = util <= cpuRecoverPercent && rp === null;

  let severity: ProactiveIncidentSeverity = 'MEDIUM';
  if (util >= cpuCriticalPercent) severity = 'CRITICAL';
  else if (util >= cpuHighPercent || (rp && rp.cpuPercent >= 95)) severity = 'HIGH';

  const procNote = rp ? ` (process "${rp.commandName}" PID ${rp.pid} at ${rp.cpuPercent}% CPU)` : '';
  return {
    zone: breached ? 'BREACH' : recovered ? 'RECOVERED' : 'HYSTERESIS',
    severity,
    title: 'Sustained high CPU utilization',
    employeeSummaryEn:
      'Your computer processor has been running near capacity, which may cause apps or calls to feel slow. IT has been notified automatically.',
    employeeSummaryBn:
      'আপনার কম্পিউটারের প্রসেসর অতিরিক্ত চাপে চলছে, ফলে অ্যাপ ধীরগতির হতে পারে। আইটি টিমকে স্বয়ংক্রিয়ভাবে জানানো হয়েছে।',
    technicalSummary: `CPU at ${util}% (1m load ${signal.loadAvg1m} across ${signal.coreCount} cores)${procNote}.`,
    metricsSnapshot: {
      utilizationPercent: util,
      loadAvg1m: signal.loadAvg1m,
      coreCount: signal.coreCount,
      runawayProcess: rp,
    },
    recommendedDiagnostics: ['diag.system.resource_snapshot'],
  };
}

function evaluateMemory(signal: MemoryHealthSignal, policy: EndpointMonitoringPolicy): EvaluatedSignalOutcome {
  const {
    memoryTriggerPercent,
    memoryHighPercent,
    memoryCriticalPercent,
    memoryRecoverPercent,
    swapTriggerPercent,
    swapRecoverPercent,
  } = policy.thresholds;

  const swapActive = signal.swapTotalBytes > 0;
  const breached =
    signal.usedPercent >= memoryTriggerPercent || (swapActive && signal.swapUsedPercent >= swapTriggerPercent);
  const recovered =
    signal.usedPercent <= memoryRecoverPercent && (!swapActive || signal.swapUsedPercent <= swapRecoverPercent);

  let severity: ProactiveIncidentSeverity = 'MEDIUM';
  if (signal.usedPercent >= memoryCriticalPercent) severity = 'CRITICAL';
  else if (signal.usedPercent >= memoryHighPercent || (swapActive && signal.swapUsedPercent >= 92)) severity = 'HIGH';

  return {
    zone: breached ? 'BREACH' : recovered ? 'RECOVERED' : 'HYSTERESIS',
    severity,
    title: 'Sustained memory or swap pressure',
    employeeSummaryEn:
      'Your computer is running very low on available memory, which can cause apps to freeze or close unexpectedly. IT has been notified.',
    employeeSummaryBn:
      'আপনার কম্পিউটারে ব্যবহারযোগ্য মেমোরি অনেক কমে গেছে, ফলে অ্যাপ আটকে যেতে পারে। আইটি টিমকে জানানো হয়েছে।',
    technicalSummary: `RAM ${signal.usedPercent}% used (${Math.round(signal.availableBytes / (1024 * 1024))} MiB available)${
      swapActive ? `, swap ${signal.swapUsedPercent}% used` : ''
    }.`,
    metricsSnapshot: {
      usedPercent: signal.usedPercent,
      availableBytes: signal.availableBytes,
      totalBytes: signal.totalBytes,
      swapUsedPercent: signal.swapUsedPercent,
      swapTotalBytes: signal.swapTotalBytes,
    },
    recommendedDiagnostics: ['diag.system.resource_snapshot'],
  };
}

function evaluateStorage(signal: StorageHealthSignal, policy: EndpointMonitoringPolicy): EvaluatedSignalOutcome {
  const {
    storageTriggerPercent,
    storageHighPercent,
    storageCriticalPercent,
    storageRecoverPercent,
    inodeTriggerPercent,
    inodeRecoverPercent,
  } = policy.thresholds;

  const inodePct = signal.worstInodeUsedPercent;
  const breached =
    signal.worstUsedPercent >= storageTriggerPercent || (inodePct !== null && inodePct >= inodeTriggerPercent);
  const recovered =
    signal.worstUsedPercent <= storageRecoverPercent && (inodePct === null || inodePct <= inodeRecoverPercent);

  let severity: ProactiveIncidentSeverity = 'MEDIUM';
  if (signal.worstUsedPercent >= storageCriticalPercent || (inodePct !== null && inodePct >= 98)) {
    severity = 'CRITICAL';
  } else if (signal.worstUsedPercent >= storageHighPercent || (inodePct !== null && inodePct >= 95)) {
    severity = 'HIGH';
  }

  const mountLabel = signal.criticalMount || '/';
  return {
    zone: breached ? 'BREACH' : recovered ? 'RECOVERED' : 'HYSTERESIS',
    severity,
    title: 'Low disk capacity or filesystem inode exhaustion',
    employeeSummaryEn:
      'Your computer is running low on disk space, which may prevent saving files or installing updates. IT has been notified.',
    employeeSummaryBn:
      'আপনার কম্পিউটারে স্টোরেজ স্পেস কমে গেছে, ফলে ফাইল সংরক্ষণে সমস্যা হতে পারে। আইটি টিমকে জানানো হয়েছে।',
    technicalSummary: `Mount ${mountLabel} at ${signal.worstUsedPercent}% byte capacity${
      inodePct !== null ? `, ${inodePct}% inode usage` : ''
    }.`,
    metricsSnapshot: {
      criticalMount: signal.criticalMount,
      worstUsedPercent: signal.worstUsedPercent,
      worstInodeUsedPercent: inodePct,
      mounts: signal.mounts,
    },
    recommendedDiagnostics: ['diag.system.disk_storage', 'diag.system.cleanup_manifest'],
  };
}

function evaluateNetwork(signal: NetworkHealthSignal, policy: EndpointMonitoringPolicy): EvaluatedSignalOutcome {
  const {
    gatewayLatencyTriggerMs,
    gatewayLatencyRecoverMs,
    dnsLatencyTriggerMs,
    dnsLatencyRecoverMs,
  } = policy.thresholds;

  const gwHighLatency = signal.gatewayLatencyMs !== null && signal.gatewayLatencyMs >= gatewayLatencyTriggerMs;
  const dnsHighLatency = signal.dnsLatencyMs !== null && signal.dnsLatencyMs >= dnsLatencyTriggerMs;
  const breached = !signal.gatewayReachable || !signal.dnsReachable || gwHighLatency || dnsHighLatency;

  const gwLatencyOk = signal.gatewayLatencyMs === null || signal.gatewayLatencyMs <= gatewayLatencyRecoverMs;
  const dnsLatencyOk = signal.dnsLatencyMs === null || signal.dnsLatencyMs <= dnsLatencyRecoverMs;
  const recovered = signal.gatewayReachable && signal.dnsReachable && gwLatencyOk && dnsLatencyOk;

  const severity: ProactiveIncidentSeverity =
    !signal.gatewayReachable || !signal.dnsReachable ? 'HIGH' : 'MEDIUM';

  const parts: string[] = [];
  if (!signal.gatewayReachable) parts.push(`gateway ${signal.gatewayTarget || 'default'} unreachable`);
  else if (signal.gatewayLatencyMs !== null) parts.push(`gateway RTT ${signal.gatewayLatencyMs}ms`);
  if (!signal.dnsReachable) parts.push(`DNS resolver ${signal.dnsResolver || 'local'} unreachable`);
  else if (signal.dnsLatencyMs !== null) parts.push(`DNS lookup ${signal.dnsLatencyMs}ms`);

  return {
    zone: breached ? 'BREACH' : recovered ? 'RECOVERED' : 'HYSTERESIS',
    severity,
    title: 'Network gateway or DNS connectivity degradation',
    employeeSummaryEn:
      'Your computer is experiencing network or DNS connection issues that may affect internal tools or internet access. IT is investigating.',
    employeeSummaryBn:
      'আপনার কম্পিউটারে নেটওয়ার্ক বা ডিএনএস সংযোগে সমস্যা দেখা দিয়েছে। আইটি টিম বিষয়টি দেখছে।',
    technicalSummary: `Network health degraded: ${parts.join(', ') || 'check failed'}.`,
    // Nearby network names and Outlook's servers stay out of incidents, which IT can read and which are kept.
    metricsSnapshot: { ...signal, nearbyWifi: undefined, outlookMail: undefined },
    recommendedDiagnostics: ['diag.network.gateway_connectivity', 'diag.network.dns_resolution', 'diag.network.ip_config'],
  };
}

function evaluateServices(signal: ServiceHealthSignal): EvaluatedSignalOutcome {
  const hasFailedService = signal.failedServices.length > 0;
  const hasCollectorErr = signal.collectorErrors.length > 0;
  const breached = hasFailedService || hasCollectorErr;
  const recovered = !hasFailedService && !hasCollectorErr;
  const severity: ProactiveIncidentSeverity = hasFailedService ? 'HIGH' : 'LOW';

  const detail = hasFailedService
    ? `Failed/stopped critical services: ${signal.failedServices.join(', ')}`
    : hasCollectorErr
      ? `Agent collector errors: ${signal.collectorErrors.join(', ')}`
      : `All ${signal.checkedServices.length} monitored services healthy`;

  return {
    zone: breached ? 'BREACH' : recovered ? 'RECOVERED' : 'HYSTERESIS',
    severity,
    title: hasFailedService ? 'Critical background service failure' : 'Endpoint telemetry collector degradation',
    employeeSummaryEn:
      'A required background support or system service stopped working on your computer. IT has been notified automatically.',
    employeeSummaryBn:
      'আপনার কম্পিউটারের একটি প্রয়োজনীয় ব্যাকগ্রাউন্ড সার্ভিস বন্ধ হয়ে গেছে। আইটি টিমকে জানানো হয়েছে।',
    technicalSummary: `${detail} (agent uptime ${signal.agentUptimeSeconds}s).`,
    metricsSnapshot: {
      failedServices: signal.failedServices,
      checkedServices: signal.checkedServices,
      collectorErrors: signal.collectorErrors,
      agentUptimeSeconds: signal.agentUptimeSeconds,
    },
    recommendedDiagnostics: ['diag.services.status_check'],
  };
}

function ensureHealthState(device: ManagedDevice): EndpointMultiSignalHealthState {
  const existing = device.capabilities.endpointHealth;
  if (existing && existing.assignedEmployeeId === (device.assignedUserId ?? null)) {
    existing.signalStates ??= {};
    existing.incidents ??= [];
    existing.seenTelemetryNonces ??= [];
    existing.latestSignals ??= {};
    return existing;
  }
  const fresh: EndpointMultiSignalHealthState = {
    assignedEmployeeId: device.assignedUserId ?? null,
    lastSequenceNumber: 0,
    lastSampledAtMs: 0,
    lastReceivedAtMs: 0,
    latestSignals: {},
    signalStates: {},
    incidents: [],
    seenTelemetryNonces: existing?.seenTelemetryNonces ?? [],
  };
  device.capabilities.endpointHealth = fresh;
  return fresh;
}

function findAssignedEmployee(state: DatabaseState, device: ManagedDevice): User | undefined {
  if (!device.assignedUserId) return undefined;
  return state.users.find(
    u => u.id === device.assignedUserId && u.sbuId === device.sbuId && u.isActive && u.roleName === 'EMPLOYEE'
  );
}

function findSameUnitItRecipient(state: DatabaseState, device: ManagedDevice): User | undefined {
  const inUnit = state.users.filter(u => u.sbuId === device.sbuId && u.isActive);
  const itAdmin = inUnit
    .filter(u => u.roleName === 'IT_ADMIN')
    .sort((a, b) => a.id.localeCompare(b.id))[0];
  return itAdmin ?? selectEscalationRecipient(inUnit);
}

function pushProactiveNotification(
  state: DatabaseState,
  input: {
    id: string;
    recipient: User;
    channel: 'IN_APP_ONLY' | 'EMAIL_AND_IN_APP';
    subject: string;
    body: string;
    timestamp: string;
  }
): string {
  const isEmail = input.channel === 'EMAIL_AND_IN_APP';
  const row: Notification = {
    id: input.id,
    ticketId: null,
    recipientId: input.recipient.id,
    recipientEmail: input.recipient.email,
    channel: input.channel,
    subject: input.subject,
    body: input.body,
    status: isEmail ? 'QUEUED' : 'SENT',
    errorDetails: null,
    readAt: null,
    sentAt: isEmail ? null : input.timestamp,
    createdAt: input.timestamp,
  };
  state.notifications.unshift(row);
  return row.id;
}

function maybeQueueSafeReadOnlyDiagnostics(
  state: DatabaseState,
  terminal: TerminalExecutionService | undefined,
  device: ManagedDevice,
  incident: ProactiveHealthIncident
): void {
  if (!terminal) return;
  const allowedSbus = (process.env.AIIT_PROACTIVE_DIAGNOSTIC_SBUS || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  if (!allowedSbus.includes(device.sbuId)) return;

  const terminalPolicy = terminal.getPolicy(state);
  if (!terminalPolicy.aiAutoLowRiskEnabled || terminalPolicy.emergencyStopActive || device.emergencyStopped) return;

  const requester = findAssignedEmployee(state, device) ?? findSameUnitItRecipient(state, device);
  if (!requester) return;

  for (const commandId of incident.recommendedDiagnosticCommandIds.slice(0, 1)) {
    // STRICT BOUNDARY: Only enabled, low-risk, approval-free DIAGNOSTIC commands may ever be auto-queued.
    const entry = getRegistryCommand(commandId);
    if (
      !entry ||
      !entry.enabled ||
      entry.kind !== 'DIAGNOSTIC' ||
      entry.riskLevel !== 'LOW' ||
      entry.requiresHumanApproval ||
      !entry.allowAiAutoSelection ||
      !entry.supportedPlatforms.includes(device.platform) ||
      entry.adapters[device.platform]?.requiresElevation
    ) {
      continue;
    }
    try {
      const { job } = terminal.createExecutionJob(
        state,
        {
          id: requester.id,
          roleName: 'SYSTEM_SERVICE',
          sbuId: device.sbuId,
          displayName: 'AIIT proactive monitoring',
        },
        {
          deviceId: device.id,
          commandId: entry.id,
          commandVersion: entry.version,
          executionMode: 'MODE_A_AI_AUTOMATIC',
          idempotencyKey: `proactive-mon:${incident.id}:${entry.id}`,
          parameters: {},
          justification: `Automated read-only diagnostic for proactive ${incident.signal} alert ${incident.id}.`,
        }
      );
      if (!incident.diagnosticJobIds.includes(job.id)) {
        incident.diagnosticJobIds.push(job.id);
      }
    } catch {
      // Concurrency limits or offline state safely skip optional diagnostic queueing
    }
  }
}

export function recordHeartbeatTelemetrySummary(
  device: ManagedDevice,
  input: unknown
): void {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return;
  const raw = input as Record<string, unknown>;
  if (raw.postureHint !== 'HEALTHY' && raw.postureHint !== 'DEGRADED') return;
  const uptime = typeof raw.agentUptimeSeconds === 'number' && Number.isFinite(raw.agentUptimeSeconds) && raw.agentUptimeSeconds >= 0
    ? Math.floor(raw.agentUptimeSeconds)
    : 0;
  const depth = typeof raw.bufferedQueueDepth === 'number' && Number.isFinite(raw.bufferedQueueDepth) && raw.bufferedQueueDepth >= 0
    ? Math.floor(raw.bufferedQueueDepth)
    : 0;
  const errs = Array.isArray(raw.collectorErrors)
    ? raw.collectorErrors.filter((e): e is string => typeof e === 'string').map(e => e.slice(0, 120)).slice(0, 16)
    : [];
  const state = ensureHealthState(device);
  state.heartbeatTelemetry = {
    postureHint: raw.postureHint,
    agentUptimeSeconds: uptime,
    bufferedQueueDepth: depth,
    collectorErrors: errs,
  } satisfies AgentHeartbeatTelemetrySummary;
}

function applySingleTelemetryReport(
  state: DatabaseState,
  terminal: TerminalExecutionService | undefined,
  device: ManagedDevice,
  report: AgentTelemetryReport,
  policy: EndpointMonitoringPolicy,
  receivedAtMs: number,
  clientIp: string
): { openedIncidents: string[]; recoveredIncidents: string[]; suppressedByCooldown: string[] } {
  const health = ensureHealthState(device);
  const sampledMs = Date.parse(report.sampledAt);
  const sampledIso = new Date(sampledMs).toISOString();
  const receivedIso = new Date(receivedAtMs).toISOString();

  health.lastSampledAtMs = sampledMs;
  health.lastReceivedAtMs = receivedAtMs;
  health.lastSequenceNumber = Math.max(health.lastSequenceNumber, report.sequenceNumber);
  health.latestSignals = { ...health.latestSignals, ...report.signals };
  if (report.rootCause && !report.buffered) {
    health.latestRootCause = {
      sampledAt: sampledIso, details: report.rootCause, sbuId: device.sbuId, credentialId: device.credentialId,
      cpuPercent: report.signals.cpu?.utilizationPercent ?? null,
      memoryPercent: report.signals.memory?.usedPercent ?? null,
      swapPercent: report.signals.memory?.swapUsedPercent ?? null,
    };
  } else {
    delete health.latestRootCause;
  }

  const openedIncidents: string[] = [];
  const recoveredIncidents: string[] = [];
  const suppressedByCooldown: string[] = [];

  const evalMap: Partial<Record<EndpointSignalKind, EvaluatedSignalOutcome>> = {};
  if (report.signals.cpu) evalMap.cpu = evaluateCpu(report.signals.cpu, policy);
  if (report.signals.memory) evalMap.memory = evaluateMemory(report.signals.memory, policy);
  if (report.signals.storage) evalMap.storage = evaluateStorage(report.signals.storage, policy);
  if (report.signals.network) evalMap.network = evaluateNetwork(report.signals.network, policy);
  if (report.signals.services) evalMap.services = evaluateServices(report.signals.services);

  const employee = findAssignedEmployee(state, device);
  const itRecipient = findSameUnitItRecipient(state, device);

  for (const kind of ENDPOINT_SIGNAL_KINDS) {
    const evaluated = evalMap[kind];
    if (!evaluated) continue;

    const rule = policy.rules[kind];
    const prev: SignalEvaluationState = health.signalStates[kind] ?? {
      signal: kind,
      state: 'HEALTHY',
      breachCount: 0,
      recoveryCount: 0,
      lastSampledAt: sampledIso,
      lastReceivedAt: receivedIso,
      summary: evaluated.technicalSummary,
      activeIncidentId: null,
      cooldownUntil: null,
      suppressedByCooldownCount: 0,
    };

    const openIncident = prev.activeIncidentId
      ? health.incidents.find(inc => inc.id === prev.activeIncidentId && inc.status === 'OPEN')
      : health.incidents.find(inc => inc.signal === kind && inc.status === 'OPEN');

    prev.lastSampledAt = sampledIso;
    prev.lastReceivedAt = receivedIso;
    prev.summary = evaluated.technicalSummary;

    if (evaluated.zone === 'BREACH') {
      prev.breachCount += 1;
      prev.recoveryCount = 0;

      if (openIncident) {
        prev.state = 'BREACHED';
        prev.activeIncidentId = openIncident.id;
        openIncident.confirmationCount += 1;
        openIncident.lastConfirmedAt = sampledIso;
        openIncident.technicalSummary = evaluated.technicalSummary;
        openIncident.metricsSnapshot = evaluated.metricsSnapshot;
        if (SEVERITY_RANK[evaluated.severity] > SEVERITY_RANK[openIncident.severity]) {
          openIncident.severity = evaluated.severity;
        }
      } else if (prev.breachCount >= rule.sustainedBreachSamples) {
        prev.state = 'BREACHED';
        const incidentId = `pinc-${crypto.randomUUID()}`;
        const inCooldown =
          prev.cooldownUntil !== null &&
          Number.isFinite(Date.parse(prev.cooldownUntil)) &&
          sampledMs < Date.parse(prev.cooldownUntil) &&
          evaluated.severity !== 'CRITICAL';

        let empNoticeId: string | null = null;
        let itNoticeId: string | null = null;

        if (inCooldown) {
          prev.suppressedByCooldownCount += 1;
          suppressedByCooldown.push(kind);
        } else {
          if (employee) {
            const isBn = employee.preferredLanguage === 'bn';
            empNoticeId = pushProactiveNotification(state, {
              id: `pnotice-emp-${incidentId}`,
              recipient: employee,
              channel: policy.notificationChannel,
              subject: isBn
                ? `ডিভাইস স্বাস্থ্য সতর্কতা: ${device.displayName}`
                : `Device health notice: ${evaluated.title}`,
              body: isBn ? evaluated.employeeSummaryBn : evaluated.employeeSummaryEn,
              timestamp: receivedIso,
            });
          }
          if (itRecipient) {
            const safeRecs = evaluated.recommendedDiagnostics.filter(cmd => {
              const e = getRegistryCommand(cmd);
              return e?.kind === 'DIAGNOSTIC' && e.enabled;
            });
            itNoticeId = pushProactiveNotification(state, {
              id: `pnotice-it-${incidentId}`,
              recipient: itRecipient,
              channel: policy.notificationChannel,
              subject: `[${evaluated.severity}] Proactive ${kind.toUpperCase()} alert on ${device.hostname}`,
              body: `${device.displayName} (${device.hostname}) confirmed ${evaluated.title.toLowerCase()}. ${evaluated.technicalSummary}${
                safeRecs.length ? ` Suggested read-only checks: ${safeRecs.join(', ')}.` : ''
              }`,
              timestamp: receivedIso,
            });
          }
        }

        const safeDiagnosticIds = evaluated.recommendedDiagnostics.filter(cmd => {
          const entry = getRegistryCommand(cmd);
          return Boolean(entry && entry.enabled && entry.kind === 'DIAGNOSTIC');
        });

        const newIncident: ProactiveHealthIncident = {
          id: incidentId,
          deviceId: device.id,
          hostname: device.hostname,
          displayName: device.displayName,
          sbuId: device.sbuId,
          assignedUserId: device.assignedUserId,
          signal: kind,
          severity: evaluated.severity,
          status: 'OPEN',
          title: evaluated.title,
          employeeSummary: employee?.preferredLanguage === 'bn' ? evaluated.employeeSummaryBn : evaluated.employeeSummaryEn,
          technicalSummary: evaluated.technicalSummary,
          metricsSnapshot: evaluated.metricsSnapshot,
          recommendedDiagnosticCommandIds: safeDiagnosticIds,
          diagnosticJobIds: [],
          openedAt: sampledIso,
          lastConfirmedAt: sampledIso,
          recoveredAt: null,
          acknowledgedAt: null,
          acknowledgedById: null,
          confirmationCount: prev.breachCount,
          employeeNotificationId: empNoticeId,
          itNotificationId: itNoticeId,
          recoveryEmployeeNotificationId: null,
          recoveryItNotificationId: null,
        };

        health.incidents.unshift(newIncident);
        // Bound stored incident history per device to prevent unbounded JSONB growth
        if (health.incidents.length > 50) {
          health.incidents = health.incidents.slice(0, 50);
        }
        prev.activeIncidentId = incidentId;
        openedIncidents.push(incidentId);

        maybeQueueSafeReadOnlyDiagnostics(state, terminal, device, newIncident);

        state.auditLogs.unshift({
          id: crypto.randomUUID(),
          actorId: null,
          actorEmail: null,
          actorRole: 'SYSTEM_SERVICE',
          sbuId: device.sbuId,
          action: 'PROACTIVE_HEALTH_INCIDENT_OPENED',
          resource: 'ManagedDevice',
          resourceId: device.id,
          ipAddress: clientIp,
          details: {
            incidentId,
            signal: kind,
            severity: evaluated.severity,
            buffered: report.buffered,
            notificationsSuppressedByCooldown: inCooldown,
          },
          createdAt: receivedIso,
        });
      } else {
        prev.state = 'WATCHING';
      }
    } else if (evaluated.zone === 'RECOVERED') {
      prev.breachCount = 0;
      if (openIncident) {
        prev.recoveryCount += 1;
        if (prev.recoveryCount >= rule.sustainedRecoverySamples) {
          openIncident.status = 'RECOVERED';
          openIncident.recoveredAt = sampledIso;
          prev.state = 'HEALTHY';
          prev.activeIncidentId = null;
          prev.recoveryCount = 0;
          prev.cooldownUntil =
            policy.cooldownMs > 0 ? new Date(sampledMs + policy.cooldownMs).toISOString() : null;
          recoveredIncidents.push(openIncident.id);

          // Notify employee & IT when an open incident that previously notified them recovers
          if (openIncident.employeeNotificationId && employee && !openIncident.recoveryEmployeeNotificationId) {
            const isBn = employee.preferredLanguage === 'bn';
            openIncident.recoveryEmployeeNotificationId = pushProactiveNotification(state, {
              id: `pnotice-rec-emp-${openIncident.id}`,
              recipient: employee,
              channel: policy.notificationChannel,
              subject: isBn
                ? `সমস্যা সমাধান হয়েছে: ${device.displayName}`
                : `Resolved: ${openIncident.title} on ${device.displayName}`,
              body: isBn
                ? `আপনার কম্পিউটারের ${kind.toUpperCase()} স্বাস্থ্য পুনরায় স্বাভাবিক অবস্থায় ফিরে এসেছে।`
                : `Your computer's ${kind.toUpperCase()} health has returned to normal (${evaluated.technicalSummary}). No further action is needed.`,
              timestamp: receivedIso,
            });
          }
          if (openIncident.itNotificationId && itRecipient && !openIncident.recoveryItNotificationId) {
            openIncident.recoveryItNotificationId = pushProactiveNotification(state, {
              id: `pnotice-rec-it-${openIncident.id}`,
              recipient: itRecipient,
              channel: policy.notificationChannel,
              subject: `[RECOVERED] ${kind.toUpperCase()} healthy on ${device.hostname}`,
              body: `Proactive incident ${openIncident.id} (${openIncident.title}) on ${device.displayName} (${device.hostname}) verified recovered at ${sampledIso}. Current state: ${evaluated.technicalSummary}`,
              timestamp: receivedIso,
            });
          }

          state.auditLogs.unshift({
            id: crypto.randomUUID(),
            actorId: null,
            actorEmail: null,
            actorRole: 'SYSTEM_SERVICE',
            sbuId: device.sbuId,
            action: 'PROACTIVE_HEALTH_INCIDENT_RECOVERED',
            resource: 'ManagedDevice',
            resourceId: device.id,
            ipAddress: clientIp,
            details: {
              incidentId: openIncident.id,
              signal: kind,
              buffered: report.buffered,
            },
            createdAt: receivedIso,
          });
        } else {
          prev.state = 'BREACHED';
        }
      } else {
        prev.recoveryCount = 0;
        prev.state = 'HEALTHY';
      }
    } else {
      // HYSTERESIS deadband:
      // - If an incident is already OPEN, reset recoveryCount so intermediate values do not prematurely recover.
      // - If no incident is OPEN, reset breachCount so sub-threshold noise does not accumulate.
      if (openIncident) {
        prev.recoveryCount = 0;
        prev.state = 'BREACHED';
      } else {
        prev.breachCount = 0;
        prev.state = 'HEALTHY';
      }
    }

    health.signalStates[kind] = prev;
  }

  return { openedIncidents, recoveredIncidents, suppressedByCooldown };
}

export interface TelemetryIngestionResult {
  ok: boolean;
  httpStatus: number;
  errorCode?: string;
  message?: string;
  acceptedCount: number;
  lastSequenceNumber: number;
  openedIncidents: string[];
  recoveredIncidents: string[];
  suppressedByCooldown: string[];
}

export function ingestSignedTelemetryEnvelopes(
  state: DatabaseState,
  terminal: TerminalExecutionService | undefined,
  device: ManagedDevice,
  envelopesInput: unknown,
  clientIp: string,
  options: {
    nowMs?: number;
    policy?: EndpointMonitoringPolicy;
  } = {}
): TelemetryIngestionResult {
  const nowMs = options.nowMs ?? Date.now();
  const policy = options.policy ?? proactiveMonitoringPolicy();

  if (!policy.enabled) {
    return {
      ok: false,
      httpStatus: 403,
      errorCode: 'MONITORING_DISABLED',
      message: 'Proactive endpoint telemetry ingestion is disabled by policy.',
      acceptedCount: 0,
      lastSequenceNumber: 0,
      openedIncidents: [],
      recoveredIncidents: [],
      suppressedByCooldown: [],
    };
  }

  if (device.status === 'REVOKED') {
    return {
      ok: false,
      httpStatus: 403,
      errorCode: 'DEVICE_REVOKED',
      message: 'Revoked devices cannot submit telemetry.',
      acceptedCount: 0,
      lastSequenceNumber: 0,
      openedIncidents: [],
      recoveredIncidents: [],
      suppressedByCooldown: [],
    };
  }

  if (device.emergencyStopped || state.terminalPolicy?.emergencyStopActive) {
    return {
      ok: false,
      httpStatus: 409,
      errorCode: 'EMERGENCY_STOP_ACTIVE',
      message: 'Emergency stop is active; telemetry ingestion is paused.',
      acceptedCount: 0,
      lastSequenceNumber: 0,
      openedIncidents: [],
      recoveredIncidents: [],
      suppressedByCooldown: [],
    };
  }

  const envelopes = Array.isArray(envelopesInput) ? envelopesInput : [];
  if (envelopes.length === 0 || envelopes.length > 32) {
    return {
      ok: false,
      httpStatus: 400,
      errorCode: 'INVALID_TELEMETRY_BATCH',
      message: 'Telemetry batch must contain between 1 and 32 signed envelopes.',
      acceptedCount: 0,
      lastSequenceNumber: 0,
      openedIncidents: [],
      recoveredIncidents: [],
      suppressedByCooldown: [],
    };
  }

  const health = ensureHealthState(device);
  // Prune expired replay nonces
  health.seenTelemetryNonces = health.seenTelemetryNonces.filter(n => n.expiresAtMs > nowMs);
  const nonceSet = new Set(health.seenTelemetryNonces.map(n => n.nonce));
  const verificationKey = deriveDeviceTelemetryKeyFromHash(device.id, device.credentialHash);

  // Pre-verify the entire batch atomically before mutating health state
  const verifiedBatch: SignedAgentTelemetryEnvelope[] = [];
  let batchPrevSampledMs = health.lastSampledAtMs;

  for (const rawEnv of envelopes) {
    const candidate = rawEnv as SignedAgentTelemetryEnvelope;
    const verified = verifyAgentTelemetryEnvelope(candidate, device.id, verificationKey, {
      nowMs,
      maxBufferedSampleAgeMs: policy.maxBufferedSampleAgeMs,
    });
    if (!verified.valid) {
      return {
        ok: false,
        httpStatus: 401,
        errorCode: 'INVALID_TELEMETRY_ENVELOPE',
        message: verified.reason || 'Telemetry envelope verification failed.',
        acceptedCount: 0,
        lastSequenceNumber: health.lastSequenceNumber,
        openedIncidents: [],
        recoveredIncidents: [],
        suppressedByCooldown: [],
      };
    }
    if (nonceSet.has(candidate.nonce)) {
      return {
        ok: false,
        httpStatus: 409,
        errorCode: 'TELEMETRY_REPLAY_DETECTED',
        message: 'Duplicate telemetry envelope nonce rejected.',
        acceptedCount: 0,
        lastSequenceNumber: health.lastSequenceNumber,
        openedIncidents: [],
        recoveredIncidents: [],
        suppressedByCooldown: [],
      };
    }
    const sampledMs = Date.parse(candidate.report.sampledAt);
    if (sampledMs <= batchPrevSampledMs) {
      return {
        ok: false,
        httpStatus: 409,
        errorCode: 'OUT_OF_ORDER_TELEMETRY',
        message: 'Telemetry sampledAt must advance monotonically.',
        acceptedCount: 0,
        lastSequenceNumber: health.lastSequenceNumber,
        openedIncidents: [],
        recoveredIncidents: [],
        suppressedByCooldown: [],
      };
    }
    nonceSet.add(candidate.nonce);
    batchPrevSampledMs = sampledMs;
    verifiedBatch.push(candidate);
  }

  device.status = 'ONLINE';
  device.lastHeartbeatAt = new Date(nowMs).toISOString();
  device.lastIpAddress = clientIp;
  device.updatedAt = device.lastHeartbeatAt;

  const allOpened: string[] = [];
  const allRecovered: string[] = [];
  const allSuppressed: string[] = [];

  for (const envItem of verifiedBatch) {
    health.seenTelemetryNonces.push({
      nonce: envItem.nonce,
      expiresAtMs: Math.max(Date.parse(envItem.expiresAt) + 60_000, nowMs + 10 * 60_000),
    });
    const res = applySingleTelemetryReport(
      state,
      terminal,
      device,
      envItem.report,
      policy,
      nowMs,
      clientIp
    );
    allOpened.push(...res.openedIncidents);
    allRecovered.push(...res.recoveredIncidents);
    allSuppressed.push(...res.suppressedByCooldown);
  }

  // Cap replay ledger size
  if (health.seenTelemetryNonces.length > 512) {
    health.seenTelemetryNonces = health.seenTelemetryNonces.slice(-512);
  }

  return {
    ok: true,
    httpStatus: 200,
    acceptedCount: verifiedBatch.length,
    lastSequenceNumber: health.lastSequenceNumber,
    openedIncidents: allOpened,
    recoveredIncidents: allRecovered,
    suppressedByCooldown: allSuppressed,
  };
}

export function formatIncidentForViewer(
  incident: ProactiveHealthIncident,
  viewer: Pick<User, 'roleName'>
): ProactiveHealthIncidentView {
  const isStaff = viewer.roleName === 'IT_ADMIN' || viewer.roleName === 'CTO';
  return {
    id: incident.id,
    deviceId: incident.deviceId,
    hostname: incident.hostname,
    displayName: incident.displayName,
    sbuId: incident.sbuId,
    assignedUserId: incident.assignedUserId,
    signal: incident.signal,
    severity: incident.severity,
    status: incident.status,
    title: incident.title,
    summary: isStaff ? incident.technicalSummary : incident.employeeSummary,
    openedAt: incident.openedAt,
    lastConfirmedAt: incident.lastConfirmedAt,
    recoveredAt: incident.recoveredAt,
    acknowledgedAt: incident.acknowledgedAt,
    confirmationCount: incident.confirmationCount,
    ...(isStaff
      ? {
          technicalSummary: incident.technicalSummary,
          metricsSnapshot: incident.metricsSnapshot,
          recommendedDiagnosticCommandIds: incident.recommendedDiagnosticCommandIds,
          diagnosticJobIds: incident.diagnosticJobIds,
        }
      : {}),
  };
}

export function computeDeviceHealthPosture(
  device: ManagedDevice,
  effectiveConnectivity: ManagedDevice['status'],
  terminalPolicy: TerminalSystemPolicy,
  monitoringPolicy: EndpointMonitoringPolicy,
  nowMs = Date.now()
): {
  connectivity: ManagedDevice['status'];
  healthPosture: EndpointHealthPosture;
  telemetryFresh: boolean;
} {
  if (effectiveConnectivity === 'REVOKED') {
    return { connectivity: 'REVOKED', healthPosture: 'REVOKED', telemetryFresh: false };
  }
  if (effectiveConnectivity !== 'ONLINE') {
    return { connectivity: effectiveConnectivity, healthPosture: 'OFFLINE', telemetryFresh: false };
  }
  if (device.emergencyStopped || terminalPolicy.emergencyStopActive) {
    return { connectivity: 'ONLINE', healthPosture: 'UNKNOWN', telemetryFresh: false };
  }

  const multi = device.capabilities.endpointHealth;
  const legacy = device.capabilities.storageHealth;
  const multiValid = multi && multi.assignedEmployeeId === (device.assignedUserId ?? null);
  const multiFresh = Boolean(
    multiValid &&
      multi.lastReceivedAtMs > 0 &&
      nowMs - multi.lastReceivedAtMs <= monitoringPolicy.telemetryIntervalMs * monitoringPolicy.staleSampleMultiplier
  );

  const hasOpenMultiIncident = Boolean(multiValid && multi.incidents.some(i => i.status === 'OPEN'));
  const hasOpenLegacyIncident = Boolean(
    legacy && legacy.employeeId === device.assignedUserId && legacy.incident && !legacy.incident.recoveredAt
  );
  // Unconfirmed agent self-reports never mark a device UNHEALTHY: only a confirmed (sustained) incident does.
  const heartbeatDegraded = Boolean(multi && multiValid && multi.heartbeatTelemetry?.postureHint === 'DEGRADED');

  if (hasOpenMultiIncident || hasOpenLegacyIncident) {
    return { connectivity: 'ONLINE', healthPosture: 'UNHEALTHY', telemetryFresh: multiFresh };
  }

  const anyWatching = Boolean(
    heartbeatDegraded ||
    (multiFresh &&
      Object.values(multi!.signalStates).some(s => s && s.state === 'WATCHING')) ||
      (legacy && legacy.employeeId === device.assignedUserId && legacy.lowCount > 0)
  );
  if (anyWatching) {
    return { connectivity: 'ONLINE', healthPosture: 'WATCHING', telemetryFresh: multiFresh };
  }

  if (multiFresh) {
    const hasRecoveredMulti = multi!.incidents.some(i => i.status === 'RECOVERED');
    return {
      connectivity: 'ONLINE',
      healthPosture: hasRecoveredMulti && Object.values(multi!.signalStates).every(s => !s || s.state === 'HEALTHY') ? 'HEALTHY' : 'HEALTHY',
      telemetryFresh: true,
    };
  }

  if (multi && multiValid && multi.heartbeatTelemetry?.postureHint === 'HEALTHY') {
    return { connectivity: 'ONLINE', healthPosture: 'HEALTHY', telemetryFresh: false };
  }

  return { connectivity: 'ONLINE', healthPosture: 'UNKNOWN', telemetryFresh: false };
}

export function sanitizeSignalsForViewer(
  health: EndpointMultiSignalHealthState | undefined,
  viewer: Pick<User, 'roleName'>
): Record<string, unknown> | null {
  if (!health) return null;
  const isStaff = viewer.roleName === 'IT_ADMIN' || viewer.roleName === 'CTO';
  const out: Record<string, unknown> = {};
  for (const kind of ENDPOINT_SIGNAL_KINDS) {
    const st = health.signalStates[kind];
    if (!st) continue;
    out[kind] = {
      state: st.state,
      lastSampledAt: st.lastSampledAt,
      activeIncidentId: st.activeIncidentId,
      ...(isStaff
        ? {
            breachCount: st.breachCount,
            recoveryCount: st.recoveryCount,
            summary: st.summary,
            cooldownUntil: st.cooldownUntil,
            suppressedByCooldownCount: st.suppressedByCooldownCount,
            // Nearby Wi-Fi names can reveal where someone is, and Outlook's servers which mail they use: only the device's owner sees them.
            latest: kind === 'network' && health.latestSignals.network ? { ...health.latestSignals.network, nearbyWifi: undefined, outlookMail: undefined } : health.latestSignals[kind] ?? null,
          }
        : {}),
    };
  }
  return out;
}

export function canUserViewDeviceHealth(user: User, device: ManagedDevice): boolean {
  if (user.roleName === 'EMPLOYEE' || user.roleName === 'CUSTOMER') {
    return device.assignedUserId === user.id && device.sbuId === user.sbuId;
  }
  if (user.roleName === 'IT_ADMIN') {
    return device.sbuId === user.sbuId;
  }
  if (user.roleName === 'CTO') {
    return device.sbuId === user.sbuId;
  }
  return false;
}
