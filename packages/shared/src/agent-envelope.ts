/**
 * Signed agent job envelope canonicalization and verification.
 *
 * Kept free of server-only dependencies so the managed-device agent bundle
 * only needs Node.js built-ins. The API re-exports these functions unchanged.
 */

import crypto from 'node:crypto';
import type { SignedAgentJobEnvelope } from './terminal-contracts.ts';

function constantTimeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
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
