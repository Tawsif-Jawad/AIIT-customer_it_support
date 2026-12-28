import { rootCauseDetailsSchema } from './root-cause-telemetry.ts';
import { cleanDeviceText } from './device-identity.ts';
import { isOutlookMailConfig } from './outlook-mail.ts';
/**
 * Signed agent job and telemetry envelope canonicalization and verification.
 *
 * Kept free of server-only dependencies so the managed-device agent bundle
 * only needs Node.js built-ins. The API re-exports these functions unchanged.
 */

import crypto from 'node:crypto';
import type {
  AgentTelemetryReport,
  SignedAgentJobEnvelope,
  SignedAgentTelemetryEnvelope,
} from './terminal-contracts.ts';

function constantTimeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

const wifiKeys = ['band', 'channel', 'connected', 'secured', 'security', 'signalDbm', 'signalPercent', 'ssid'].join();

/** Exactly the NearbyWifiNetwork fields: an extra key (such as a BSSID) or text that is not one clean line is refused. */
function isNearbyWifi(value: unknown): boolean {
  return Array.isArray(value) && value.length <= 10 && value.every((item: Record<string, unknown> | null) =>
    !!item && typeof item === 'object' && Object.keys(item).sort().join() === wifiKeys &&
    typeof item.ssid === 'string' && cleanDeviceText(item.ssid, 32) === item.ssid &&
    typeof item.security === 'string' && cleanDeviceText(item.security, 48) === item.security &&
    Number.isInteger(item.signalDbm) && Number(item.signalDbm) >= -120 && Number(item.signalDbm) <= 0 &&
    Number.isInteger(item.signalPercent) && Number(item.signalPercent) >= 0 && Number(item.signalPercent) <= 100 &&
    ['2.4 GHz', '5 GHz', '6 GHz', 'unknown'].includes(String(item.band)) &&
    (item.channel === null || (Number.isInteger(item.channel) && Number(item.channel) >= 1 && Number(item.channel) <= 233)) &&
    typeof item.secured === 'boolean' && typeof item.connected === 'boolean');
}

function canonicalJsonValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(canonicalJsonValue);
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => [k, canonicalJsonValue(v)]);
  return Object.fromEntries(entries);
}

export function canonicalJobSignaturePayload(envelope: Omit<SignedAgentJobEnvelope, 'signature'>): string {
  return JSON.stringify({
    jobId: envelope.jobId,
    attemptNumber: envelope.attemptNumber,
    deviceId: envelope.deviceId,
    commandId: envelope.commandId,
    commandVersion: envelope.commandVersion,
    validatedParams: Object.fromEntries(
      Object.entries(envelope.validatedParams).sort(([a], [b]) => a.localeCompare(b))
    ),
    executionMode: envelope.executionMode,
    maxExecutionTimeMs: envelope.maxExecutionTimeMs,
    maxOutputBytes: envelope.maxOutputBytes,
    issuedAt: envelope.issuedAt,
    expiresAt: envelope.expiresAt,
    nonce: envelope.nonce,
  });
}

export function verifyAgentJobEnvelope(
  envelope: SignedAgentJobEnvelope,
  deviceId: string,
  verificationKey: Buffer,
  nowMs = Date.now()
): { valid: boolean; reason?: string } {
  if (envelope.deviceId !== deviceId) {
    return { valid: false, reason: 'Envelope deviceId does not match local device identity.' };
  }
  const expiry = Date.parse(envelope.expiresAt);
  if (!Number.isFinite(expiry) || expiry <= nowMs) {
    return { valid: false, reason: 'Signed job envelope has expired.' };
  }
  const { signature, ...unsigned } = envelope;
  const expected = crypto
    .createHmac('sha256', verificationKey)
    .update(canonicalJobSignaturePayload(unsigned))
    .digest('hex');
  if (!signature || signature.length !== expected.length || !constantTimeEqual(signature, expected)) {
    return { valid: false, reason: 'Invalid cryptographic job signature.' };
  }
  return { valid: true };
}

// ============================================================================
// Signed Multi-Signal Agent Telemetry Envelopes (Domain-Separated HMAC-SHA256)
// ============================================================================

export const TELEMETRY_SIGNATURE_DOMAIN = 'aiit-telemetry-v1';
export const DEFAULT_TELEMETRY_ENVELOPE_TTL_MS = 5 * 60_000;
export const MAX_TELEMETRY_ENVELOPE_TTL_MS = 10 * 60_000;
export const MAX_TELEMETRY_FUTURE_SKEW_MS = 30_000;

export function canonicalTelemetrySignaturePayload(
  envelope: Omit<SignedAgentTelemetryEnvelope, 'signature'>
): string {
  return JSON.stringify({
    domain: TELEMETRY_SIGNATURE_DOMAIN,
    deviceId: envelope.deviceId,
    nonce: envelope.nonce,
    issuedAt: envelope.issuedAt,
    expiresAt: envelope.expiresAt,
    report: canonicalJsonValue(envelope.report),
  });
}

export function signAgentTelemetryEnvelope(
  input: {
    deviceId: string;
    report: AgentTelemetryReport;
    nonce?: string;
    issuedAtMs?: number;
    ttlMs?: number;
  },
  signingKey: Buffer
): SignedAgentTelemetryEnvelope {
  const issuedMs = input.issuedAtMs ?? Date.now();
  const ttlMs = Math.min(MAX_TELEMETRY_ENVELOPE_TTL_MS, Math.max(10_000, input.ttlMs ?? DEFAULT_TELEMETRY_ENVELOPE_TTL_MS));
  const unsigned: Omit<SignedAgentTelemetryEnvelope, 'signature'> = {
    deviceId: input.deviceId,
    nonce: input.nonce ?? crypto.randomUUID(),
    issuedAt: new Date(issuedMs).toISOString(),
    expiresAt: new Date(issuedMs + ttlMs).toISOString(),
    report: input.report,
  };
  const signature = crypto
    .createHmac('sha256', signingKey)
    .update(canonicalTelemetrySignaturePayload(unsigned))
    .digest('hex');
  return { ...unsigned, signature };
}

function isFinitePct(val: unknown): val is number {
  return typeof val === 'number' && Number.isFinite(val) && val >= 0 && val <= 100;
}

function isNonNegativeNumber(val: unknown): val is number {
  return typeof val === 'number' && Number.isFinite(val) && val >= 0;
}

const SAFE_PROCESS_BASENAME_RE = /^[a-zA-Z0-9._+:()[\]-]{1,64}$/;
const SAFE_MOUNT_PATH_RE = /^(?:\/[^\0\r\n]{0,255}|[A-Za-z]:\\[^\0\r\n]{0,255})$/;
const SAFE_SERVICE_NAME_RE = /^[a-zA-Z0-9._@-]{1,96}$/;

/**
 * Validates that a telemetry report strictly adheres to minimal technical metadata constraints
 * (never carrying personal file contents, command arguments, browser URLs, or credentials).
 */
export function validateTelemetryReportShape(report: unknown): { valid: boolean; reason?: string } {
  if (!report || typeof report !== 'object' || Array.isArray(report)) {
    return { valid: false, reason: 'Telemetry report must be an object.' };
  }
  const r = report as Record<string, unknown>;
  if (r.rootCause !== undefined && !rootCauseDetailsSchema.safeParse(r.rootCause).success) {
    return { valid: false, reason: 'Invalid root-cause telemetry metadata.' };
  }
  if (r.schemaVersion !== '1.0') {
    return { valid: false, reason: 'Unsupported telemetry schemaVersion.' };
  }
  if (typeof r.sequenceNumber !== 'number' || !Number.isSafeInteger(r.sequenceNumber) || r.sequenceNumber < 1) {
    return { valid: false, reason: 'sequenceNumber must be a positive integer.' };
  }
  if (typeof r.sampledAt !== 'string' || !Number.isFinite(Date.parse(r.sampledAt))) {
    return { valid: false, reason: 'sampledAt must be a valid ISO-8601 timestamp.' };
  }
  if (typeof r.buffered !== 'boolean') {
    return { valid: false, reason: 'buffered must be a boolean.' };
  }
  if (!['linux', 'macos', 'windows'].includes(String(r.platform))) {
    return { valid: false, reason: 'platform must be linux, macos, or windows.' };
  }
  if (typeof r.agentVersion !== 'string' || !r.agentVersion.trim() || r.agentVersion.length > 32) {
    return { valid: false, reason: 'agentVersion must be a 1-32 char string.' };
  }
  if (!r.signals || typeof r.signals !== 'object' || Array.isArray(r.signals)) {
    return { valid: false, reason: 'signals must be an object.' };
  }
  const s = r.signals as Record<string, unknown>;
  const allowedKeys = new Set(['cpu', 'memory', 'storage', 'network', 'services']);
  for (const key of Object.keys(s)) {
    if (!allowedKeys.has(key)) {
      return { valid: false, reason: `Unexpected signal key "${key}".` };
    }
  }

  if (s.cpu !== undefined) {
    const cpu = s.cpu as Record<string, unknown>;
    if (!cpu || typeof cpu !== 'object' || !isFinitePct(cpu.utilizationPercent) ||
        !isNonNegativeNumber(cpu.loadAvg1m) || typeof cpu.coreCount !== 'number' ||
        !Number.isInteger(cpu.coreCount) || cpu.coreCount < 1 || cpu.coreCount > 2048) {
      return { valid: false, reason: 'Invalid cpu telemetry payload.' };
    }
    if (cpu.runawayProcess !== null) {
      const rp = cpu.runawayProcess as Record<string, unknown>;
      if (!rp || typeof rp !== 'object' || typeof rp.pid !== 'number' || !Number.isInteger(rp.pid) || rp.pid < 1 ||
          typeof rp.commandName !== 'string' || !SAFE_PROCESS_BASENAME_RE.test(rp.commandName) ||
          rp.commandName.includes('/') || rp.commandName.includes('\\') || rp.commandName.includes(' ') ||
          typeof rp.cpuPercent !== 'number' || !Number.isFinite(rp.cpuPercent) || rp.cpuPercent < 0 || rp.cpuPercent > 102400) {
        return { valid: false, reason: 'Invalid or non-sanitized runawayProcess metadata.' };
      }
    }
  }

  if (s.memory !== undefined) {
    const mem = s.memory as Record<string, unknown>;
    if (!mem || typeof mem !== 'object' || !isNonNegativeNumber(mem.totalBytes) || mem.totalBytes <= 0 ||
        !isNonNegativeNumber(mem.availableBytes) || !isFinitePct(mem.usedPercent) ||
        !isNonNegativeNumber(mem.swapTotalBytes) || !isNonNegativeNumber(mem.swapUsedBytes) ||
        !isFinitePct(mem.swapUsedPercent)) {
      return { valid: false, reason: 'Invalid memory telemetry payload.' };
    }
  }

  if (s.storage !== undefined) {
    const st = s.storage as Record<string, unknown>;
    if (!st || typeof st !== 'object' || !Array.isArray(st.mounts) || st.mounts.length > 32 ||
        !isFinitePct(st.worstUsedPercent) ||
        (st.worstInodeUsedPercent !== null && !isFinitePct(st.worstInodeUsedPercent)) ||
        (st.criticalMount !== null && (typeof st.criticalMount !== 'string' || !SAFE_MOUNT_PATH_RE.test(st.criticalMount)))) {
      return { valid: false, reason: 'Invalid storage telemetry payload.' };
    }
    for (const m of st.mounts as Record<string, unknown>[]) {
      if (!m || typeof m !== 'object' || typeof m.mountPoint !== 'string' || !SAFE_MOUNT_PATH_RE.test(m.mountPoint) ||
          !isNonNegativeNumber(m.totalBytes) || !isNonNegativeNumber(m.availableBytes) || !isFinitePct(m.usedPercent) ||
          (m.inodesTotal !== null && !isNonNegativeNumber(m.inodesTotal)) ||
          (m.inodesAvailable !== null && !isNonNegativeNumber(m.inodesAvailable)) ||
          (m.inodeUsedPercent !== null && !isFinitePct(m.inodeUsedPercent))) {
        return { valid: false, reason: 'Invalid storage mount entry.' };
      }
    }
  }

  if (s.network !== undefined) {
    const net = s.network as Record<string, unknown>;
    if (!net || typeof net !== 'object' || typeof net.gatewayReachable !== 'boolean' ||
        typeof net.dnsReachable !== 'boolean' ||
        (net.gatewayTarget !== null && (typeof net.gatewayTarget !== 'string' || net.gatewayTarget.length > 128)) ||
        (net.dnsResolver !== null && (typeof net.dnsResolver !== 'string' || net.dnsResolver.length > 128)) ||
        (net.gatewayLatencyMs !== null && !isNonNegativeNumber(net.gatewayLatencyMs)) ||
        (net.dnsLatencyMs !== null && !isNonNegativeNumber(net.dnsLatencyMs)) ||
        (net.nearbyWifi !== undefined && !isNearbyWifi(net.nearbyWifi)) ||
        (net.outlookMail !== undefined && !isOutlookMailConfig(net.outlookMail))) {
      return { valid: false, reason: 'Invalid network telemetry payload.' };
    }
  }

  if (s.services !== undefined) {
    const svc = s.services as Record<string, unknown>;
    if (!svc || typeof svc !== 'object' || !Array.isArray(svc.checkedServices) || svc.checkedServices.length > 32 ||
        !Array.isArray(svc.failedServices) || svc.failedServices.length > 32 ||
        !isNonNegativeNumber(svc.agentUptimeSeconds) || !Array.isArray(svc.collectorErrors) || svc.collectorErrors.length > 16) {
      return { valid: false, reason: 'Invalid services telemetry payload.' };
    }
    for (const item of svc.checkedServices as Record<string, unknown>[]) {
      if (!item || typeof item !== 'object' || typeof item.name !== 'string' || !SAFE_SERVICE_NAME_RE.test(item.name) ||
          !['RUNNING', 'STOPPED', 'FAILED', 'UNSUPPORTED'].includes(String(item.state))) {
        return { valid: false, reason: 'Invalid monitored service entry.' };
      }
    }
    for (const name of svc.failedServices) {
      if (typeof name !== 'string' || !SAFE_SERVICE_NAME_RE.test(name)) {
        return { valid: false, reason: 'Invalid failedServices entry.' };
      }
    }
    for (const err of svc.collectorErrors) {
      if (typeof err !== 'string' || err.length > 120) {
        return { valid: false, reason: 'Invalid collectorErrors entry.' };
      }
    }
  }

  return { valid: true };
}

export function verifyAgentTelemetryEnvelope(
  envelope: SignedAgentTelemetryEnvelope,
  expectedDeviceId: string,
  verificationKey: Buffer,
  options: {
    nowMs?: number;
    maxBufferedSampleAgeMs?: number;
  } = {}
): { valid: boolean; reason?: string } {
  const nowMs = options.nowMs ?? Date.now();
  const maxSampleAgeMs = options.maxBufferedSampleAgeMs ?? 60 * 60_000;

  if (!envelope || typeof envelope !== 'object') {
    return { valid: false, reason: 'Telemetry envelope must be an object.' };
  }
  if (envelope.deviceId !== expectedDeviceId) {
    return { valid: false, reason: 'Telemetry envelope deviceId does not match authenticated device.' };
  }
  if (typeof envelope.nonce !== 'string' || envelope.nonce.length < 8 || envelope.nonce.length > 128) {
    return { valid: false, reason: 'Telemetry envelope nonce is missing or malformed.' };
  }
  const issuedMs = Date.parse(envelope.issuedAt);
  const expiresMs = Date.parse(envelope.expiresAt);
  if (!Number.isFinite(issuedMs) || !Number.isFinite(expiresMs)) {
    return { valid: false, reason: 'Telemetry envelope timestamps are invalid.' };
  }
  if (issuedMs > nowMs + MAX_TELEMETRY_FUTURE_SKEW_MS) {
    return { valid: false, reason: 'Telemetry envelope issuedAt is in the future.' };
  }
  if (expiresMs <= nowMs) {
    return { valid: false, reason: 'Telemetry envelope has expired.' };
  }
  if (expiresMs - issuedMs > MAX_TELEMETRY_ENVELOPE_TTL_MS) {
    return { valid: false, reason: 'Telemetry envelope TTL exceeds maximum allowed window.' };
  }

  const shape = validateTelemetryReportShape(envelope.report);
  if (!shape.valid) return shape;

  const sampledMs = Date.parse(envelope.report.sampledAt);
  if (sampledMs > nowMs + MAX_TELEMETRY_FUTURE_SKEW_MS) {
    return { valid: false, reason: 'Telemetry report sampledAt is in the future.' };
  }
  if (nowMs - sampledMs > maxSampleAgeMs) {
    return { valid: false, reason: 'Telemetry report sampledAt exceeds maximum buffered age.' };
  }

  const { signature, ...unsigned } = envelope;
  const expected = crypto
    .createHmac('sha256', verificationKey)
    .update(canonicalTelemetrySignaturePayload(unsigned))
    .digest('hex');
  if (typeof signature !== 'string' || signature.length !== expected.length || !constantTimeEqual(signature, expected)) {
    return { valid: false, reason: 'Invalid cryptographic telemetry signature.' };
  }

  return { valid: true };
}
