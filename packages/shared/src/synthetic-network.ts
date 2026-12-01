import type { SyntheticPrinterTarget, SyntheticPrinterEvidence } from './synthetic-printer.ts';
import { SYNTHETIC_NETWORK_RUNBOOK } from './network-automation-contract.ts';

export const NETWORK_TOOL = 'diag_network_gateway_check';
export const NETWORK_CATEGORY = 'internet-connectivity';
export const NETWORK_POLICY_VERSION = 'network-read-v1';

export type NetworkSymptom = 'DNS_FAILURE' | 'GATEWAY_FAILURE';

export interface SyntheticNetworkTarget {
  fixtureId: string;
  segmentId: string;
  sbuId: string;
}

export interface SyntheticNetworkEvidence extends SyntheticNetworkTarget {
  revision: number;
  observedAt: number;
  gateway: 'AVAILABLE' | 'UNAVAILABLE';
  dns: 'AVAILABLE' | 'UNAVAILABLE';
}

export interface SyntheticNetworkFixture {
  readonly id: string;
  target(sbuId: string): SyntheticNetworkTarget | undefined;
  revision(sbuId: string): number | undefined;
  observePrinter(target: SyntheticPrinterTarget, signal: AbortSignal): Promise<SyntheticPrinterEvidence | null>;
  observeConnectivity(target: SyntheticNetworkTarget, signal: AbortSignal): Promise<SyntheticNetworkEvidence | null>;
}

export const networkRunbook = {
  ...SYNTHETIC_NETWORK_RUNBOOK,
  category: NETWORK_CATEGORY,
  tool: NETWORK_TOOL,
  timeoutMs: 2000,
  leaseMs: 10000,
  deadlineMs: 30000,
  retryMs: 1000,
  maxAttempts: 2,
  evidenceAgeMs: 5000,
} as const;

export function hasNetworkDiagnosticScope(text: string): boolean {
  // A generic connectivity report supports observation, while recovery requires one specific symptom.
  return /\b(network|connectivity|internet|wi[ -]?fi|dns|gateway|packet loss)\b|ডিএনএস/i.test(text.normalize('NFKC'));
}

export function networkSymptom(text: string): NetworkSymptom | null {
  const dns = /\bdns\b/i.test(text);
  const gateway = /\bgateway\b/i.test(text);
  if (dns === gateway) return null;
  return dns ? 'DNS_FAILURE' : 'GATEWAY_FAILURE';
}

export function sameNetworkTarget(left: SyntheticNetworkTarget, right: SyntheticNetworkTarget): boolean {
  return left.fixtureId === right.fixtureId && left.segmentId === right.segmentId && left.sbuId === right.sbuId;
}

export function validateNetworkEvidence(
  value: unknown, target: SyntheticNetworkTarget, now: number,
): SyntheticNetworkEvidence | null {
  if (!value || typeof value !== 'object') return null;
  const evidence = value as SyntheticNetworkEvidence;
  if (!sameNetworkTarget(evidence, target) ||
      !Number.isSafeInteger(evidence.revision) || evidence.revision < 0 ||
      !Number.isSafeInteger(evidence.observedAt) || evidence.observedAt > now || now - evidence.observedAt > networkRunbook.evidenceAgeMs ||
      !['AVAILABLE', 'UNAVAILABLE'].includes(evidence.gateway) || !['AVAILABLE', 'UNAVAILABLE'].includes(evidence.dns)) return null;
  return {
    fixtureId: target.fixtureId, segmentId: target.segmentId, sbuId: target.sbuId,
    revision: evidence.revision, observedAt: evidence.observedAt,
    gateway: evidence.gateway, dns: evidence.dns,
  };
}
