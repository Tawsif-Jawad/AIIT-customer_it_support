export const SYNTHETIC_NETWORK_RUNBOOK = {
  id: 'synthetic.network.connectivity.diagnostic',
  version: '1.0.0',
  risk: 'LOW_DIAGNOSTIC',
  environment: 'SYNTHETIC_ONLY',
} as const;

type ComponentState = 'AVAILABLE' | 'UNAVAILABLE' | 'UNKNOWN';

export type NetworkObservation =
  | { kind: 'OBSERVED'; gateway: ComponentState; dns: ComponentState }
  | { kind: 'TIMEOUT' | 'SIMULATOR_UNAVAILABLE' | 'UNKNOWN' };

export type NetworkOutcome =
  | 'HEALTHY'
  | 'DNS_FAILURE'
  | 'GATEWAY_FAILURE'
  | 'TIMEOUT'
  | 'SIMULATOR_UNAVAILABLE'
  | 'UNKNOWN';

export function classifyNetworkObservation(observation: NetworkObservation): NetworkOutcome {
  if (observation.kind !== 'OBSERVED') return observation.kind;
  if (observation.gateway === 'UNAVAILABLE') return 'GATEWAY_FAILURE';
  if (observation.gateway !== 'AVAILABLE') return 'UNKNOWN';
  if (observation.dns === 'UNAVAILABLE') return 'DNS_FAILURE';
  return observation.dns === 'AVAILABLE' ? 'HEALTHY' : 'UNKNOWN';
}
