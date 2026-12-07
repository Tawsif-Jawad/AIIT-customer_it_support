import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diagnose, readEvidence } from './diagnosis.mjs';

const endpoints = (left, right = left) => [
  { employeeId: 'employee-003', ...left },
  { employeeId: 'employee-005', ...right },
];

test('network observations distinguish a DNS failure, HTTP failure and latency', () => {
  const healthy = { dns: true, http: true, application: true, httpMs: 2, linkUp: true, gatewayReachable: true };
  const dnsFailed = { ...healthy, dns: false, application: false };
  const httpFailed = { ...healthy, http: false, application: false, httpMs: null };
  const disconnected = { dns: false, http: false, application: false, httpMs: null, linkUp: false, gatewayReachable: false };

  assert.equal(diagnose(readEvidence(endpoints(dnsFailed)), 2), 'live-dns');
  assert.equal(diagnose(readEvidence(endpoints(httpFailed)), 2), 'live-http');
  assert.equal(diagnose(readEvidence(endpoints({ ...healthy, httpMs: 369 }, healthy)), 2), 'latency');
  assert.equal(diagnose(readEvidence(endpoints(disconnected, healthy)), 2), 'live-link');
  assert.equal(diagnose(readEvidence(endpoints({ ...disconnected, linkUp: true }, healthy)), 2), 'live-packet');
  assert.equal(diagnose(readEvidence(endpoints({ ...disconnected, linkUp: true, gatewayReachable: true })), 2), 'live-gateway');
  assert.equal(diagnose(readEvidence(endpoints(disconnected)), 2), null);
  assert.equal(diagnose(readEvidence(endpoints(healthy)), 2), null);
  assert.equal(readEvidence([endpoints(healthy)[0]]), null);
});
