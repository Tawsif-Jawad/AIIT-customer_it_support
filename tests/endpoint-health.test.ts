import assert from 'node:assert/strict';
import { test } from 'node:test';
import { observeEndpointHealth, endpointHealthPolicy } from '../apps/api/src/endpoint-health.ts';
import { TerminalExecutionService } from '../apps/api/src/terminal-service.ts';
import type { DatabaseState, RequestStore } from '../apps/api/src/store.ts';
import { DEFAULT_TERMINAL_POLICY, type ManagedDevice, type User } from '../packages/shared/src/index.ts';
import { DeviceAgentClient, type AgentTransport } from '../apps/worker/src/device-agent.ts';

function fixture() {
  const employee = { id:'employee', sbuId:'a', isActive:true, roleName:'EMPLOYEE', email:'employee@example.test' } as User;
  const device = { id:'device', status:'ONLINE', platform:'linux', sbuId:'a', assignedUserId:employee.id,
    capabilities:{ diagnosticCategories:['SYSTEM'] } } as ManagedDevice;
  const state = { users:[employee], auditLogs:[], notifications:[], tickets:[] } as unknown as DatabaseState;
  const origin = Date.now();
  const sample = (offset: number, freePercent: number | null, skew=0) =>
    observeEndpointHealth(state, device, { at: origin + offset + skew, freePercent }, origin + offset);
  return { device, state, sample, origin };
}

function enable(t: import('node:test').TestContext) {
  const priorEnabled = process.env.AIIT_ENDPOINT_HEALTH;
  const priorInterval = process.env.AIIT_ENDPOINT_HEALTH_INTERVAL_SECONDS;
  process.env.AIIT_ENDPOINT_HEALTH = '1';
  process.env.AIIT_ENDPOINT_HEALTH_INTERVAL_SECONDS = '10';
  t.after(() => {
    if (priorEnabled === undefined) delete process.env.AIIT_ENDPOINT_HEALTH;
    else process.env.AIIT_ENDPOINT_HEALTH = priorEnabled;
    if (priorInterval === undefined) delete process.env.AIIT_ENDPOINT_HEALTH_INTERVAL_SECONDS;
    else process.env.AIIT_ENDPOINT_HEALTH_INTERVAL_SECONDS = priorInterval;
  });
}

test('storage health confirms sustained pressure, emits one portal notice, and recovers with hysteresis', t => {
  enable(t);
  const { sample, device, state } = fixture();
  assert.equal(endpointHealthPolicy()?.intervalMs, 10000);
  sample(0, 2);
  sample(10000, 50);
  sample(20000, 1);
  assert.equal(state.notifications.length, 0);
  sample(30000, 1);
  sample(40000, 1);
  sample(50000, 1);
  assert.equal(state.notifications.length, 1);
  assert.equal(state.notifications[0].channel, 'IN_APP_ONLY');
  assert.equal(state.notifications[0].ticketId, null);
  assert.equal(state.tickets.length, 0);
  assert.equal(device.capabilities.storageHealth?.incident?.id, state.notifications[0].id);
  sample(60000, 8);
  sample(70000, 11);
  assert.equal(device.capabilities.storageHealth?.incident?.recoveredAt, null);
  sample(80000, 12);
  assert.ok(device.capabilities.storageHealth?.incident?.recoveredAt);
  sample(90000, 2);
  assert.equal(state.notifications.length, 1);
  sample(100000, 2);
  assert.equal(state.notifications.length, 2);
  assert.deepEqual(state.auditLogs.map(log => log.action), [
    'ENDPOINT_STORAGE_INCIDENT_OPENED', 'ENDPOINT_STORAGE_INCIDENT_RECOVERED', 'ENDPOINT_STORAGE_INCIDENT_OPENED',
  ]);
});

test('storage health ignores stale, malformed, duplicate and oversized-rate samples and resets a broken window', t => {
  enable(t);
  const { device, state, sample } = fixture();
  sample(0, 0, -31000);
  sample(0, 0, 6000);
  sample(0, 101);
  const health = () => device.capabilities.storageHealth;
  assert.equal(health(), undefined);
  sample(0, 0);
  sample(100, 0);
  sample(10000, 0, -10000);
  assert.equal(device.capabilities.storageHealth?.lowCount, 1);
  sample(30000, 0);
  sample(40000, null);
  sample(50000, 0);
  assert.equal(state.notifications.length, 0);
  sample(60000, 0);
  assert.equal(state.notifications.length, 1);
});

test('employee and organization assignment, platform and emergency stop fence health state and notices', t => {
  enable(t);
  const { device, state, sample, origin } = fixture();
  device.sbuId = 'other';
  sample(0, 1);
  device.sbuId = 'a';
  device.assignedUserId = 'other';
  sample(10000, 1);
  device.assignedUserId = 'employee';
  device.emergencyStopped = true;
  sample(20000, 1);
  device.emergencyStopped = false;
  device.platform = 'windows';
  sample(30000, 1);
  device.platform = 'linux';
  device.status = 'REVOKED';
  sample(40000, 1);
  assert.equal(device.capabilities.storageHealth, undefined);
  assert.equal(state.notifications.length, 0);
  const terminal = new TerminalExecutionService({} as RequestStore);
  device.status='ONLINE';
  device.lastHeartbeatAt=new Date(origin - DEFAULT_TERMINAL_POLICY.heartbeatStaleMs - 1).toISOString();
  assert.equal(terminal.sanitizeDeviceForViewer(device, DEFAULT_TERMINAL_POLICY).status, 'OFFLINE');
  terminal.recordHeartbeat(state,device,'127.0.0.1',{});
  assert.equal(terminal.sanitizeDeviceForViewer(device, DEFAULT_TERMINAL_POLICY).status, 'ONLINE');
});

test('agent honors opt-in cadence and sends no repeated sample inside the health window', async () => {
  const samples: unknown[] = [];
  const transport: AgentTransport = {
    async request(_method, route, body) {
      if (route.endsWith('/enroll')) return {status:201,data:{device:{id:'device',hostname:'test',platform:'linux'},
        credentialId:'fixture',credentialSecret:'fixture',jobVerificationKeyHex:'fixture'}};
      assert.ok(route.endsWith('/heartbeat'));
      samples.push((body as {healthSample?: unknown}).healthSample);
      return {status:200,data:{healthSampleIntervalMs:10_000,pendingJobCount:0}};
    },
  };
  const agent = await DeviceAgentClient.enroll({apiBaseUrl:'http://127.0.0.1',hostname:'test',platform:'linux',
    enrollmentToken:'fixture',transport});
  for (let count=0;count<4;count++) await agent.pollOnce();
  assert.equal(samples[0], undefined);
  assert.ok(samples[1]);
  assert.deepEqual(samples.slice(2), [undefined,undefined]);
});
