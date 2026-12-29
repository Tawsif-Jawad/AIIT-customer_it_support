import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  classifyNetworkObservation,
  SYNTHETIC_NETWORK_RUNBOOK,
} from '../packages/shared/src/network-automation-contract.ts';

test('network runbook contract is fixed to a versioned synthetic diagnostic', () => {
  assert.deepEqual(SYNTHETIC_NETWORK_RUNBOOK, {
    id: 'synthetic.network.connectivity.diagnostic',
    version: '1.0.0',
    risk: 'LOW_DIAGNOSTIC',
    environment: 'SYNTHETIC_ONLY',
  });
});

test('complete observations distinguish healthy, isolated DNS failure and gateway failure', () => {
  assert.equal(classifyNetworkObservation({ kind: 'OBSERVED', gateway: 'AVAILABLE', dns: 'AVAILABLE' }), 'HEALTHY');
  assert.equal(classifyNetworkObservation({ kind: 'OBSERVED', gateway: 'AVAILABLE', dns: 'UNAVAILABLE' }), 'DNS_FAILURE');
  assert.equal(classifyNetworkObservation({ kind: 'OBSERVED', gateway: 'UNAVAILABLE', dns: 'UNKNOWN' }), 'GATEWAY_FAILURE');
  assert.equal(classifyNetworkObservation({ kind: 'OBSERVED', gateway: 'UNAVAILABLE', dns: 'UNAVAILABLE' }), 'GATEWAY_FAILURE');
});

test('incomplete evidence and simulator failures never classify as healthy', () => {
  assert.equal(classifyNetworkObservation({ kind: 'OBSERVED', gateway: 'UNKNOWN', dns: 'UNAVAILABLE' }), 'UNKNOWN');
  assert.equal(classifyNetworkObservation({ kind: 'OBSERVED', gateway: 'AVAILABLE', dns: 'UNKNOWN' }), 'UNKNOWN');
  for (const kind of ['TIMEOUT', 'SIMULATOR_UNAVAILABLE', 'UNKNOWN'] as const) {
    assert.equal(classifyNetworkObservation({ kind }), kind);
  }
});
