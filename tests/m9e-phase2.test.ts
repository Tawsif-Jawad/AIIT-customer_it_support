import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { createApiServer, type AppInstance } from '../apps/api/src/app.ts';
import { buildDesktopAlertsForDevice, observeEndpointHealth } from '../apps/api/src/endpoint-health.ts';
import { connectPostgres, createPostgresApiServer } from '../apps/api/src/postgres-runtime.ts';
import { advanceStorageInvestigation } from '../apps/api/src/proactive-investigation.ts';
import { TerminalExecutionService, verifyStorageEvidence } from '../apps/api/src/terminal-service.ts';
import { importJsonSnapshot } from '../scripts/json-import.ts';
import { disposablePostgres, postgresBinaries, runtimeFixture } from './support/disposable-postgres.ts';
import {
  DeviceAgentClient,
  executeStructuredRegistryCommand,
  loadAgentCredentialsFile,
  verifyTrustedExecutablePath,
  writeSessionAlertsOutbox,
  type AgentTransport,
} from '../apps/worker/src/device-agent.ts';
import {
  DEFAULT_TERMINAL_POLICY,
  DESKTOP_ALERT_COPY,
  WINDOWS_AGENT_HEALTH,
  WINDOWS_CONNECTIVITY_CHECK,
  WINDOWS_CPU_MEMORY,
  WINDOWS_DNS_RESOLUTION,
  WINDOWS_NETWORK_ADAPTERS,
  WINDOWS_QUALIFIED_DIAGNOSTIC_IDS,
  WINDOWS_SERVICE_STATUS,
  WINDOWS_STORAGE,
  WINDOWS_UPTIME,
  buildSafeIncidentPortalUrl,
  buildWindowsToastXml,
  checkApproverIndependence,
  createDesktopAlertItem,
  desktopAlertEnvelopeSchema,
  desktopAlertItemSchema,
  evaluateRepairPolicy,
  getRegistryCommand,
  isSpecificWindowsUserSid,
  parseWindowsAgentHealth,
  parseWindowsConnectivity,
  parseWindowsCpuMemory,
  parseWindowsDnsResolution,
  parseWindowsNetworkAdapters,
  parseWindowsServiceStatus,
  parseWindowsUptime,
  reconcileDesktopAlerts,
  repairOrganizationPolicy,
  resolvePlatformExecutionArgs,
  validateCommandParameters,
} from '../packages/shared/src/index.ts';

function generateLocalTlsCerts(dir: string) {
  const caKey = path.join(dir, 'ca.key');
  const caCert = path.join(dir, 'ca.crt');
  const srvKey = path.join(dir, 'server.key');
  const srvCsr = path.join(dir, 'server.csr');
  const srvExt = path.join(dir, 'server.ext');
  const srvCert = path.join(dir, 'server.crt');

  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
    '-keyout', caKey, '-out', caCert, '-days', '2',
    '-subj', '/CN=AIIT Isolated Test Root CA',
  ], { stdio: 'ignore' });

  execFileSync('openssl', [
    'req', '-newkey', 'rsa:2048', '-nodes',
    '-keyout', srvKey, '-out', srvCsr,
    '-subj', '/CN=127.0.0.1',
  ], { stdio: 'ignore' });

  fs.writeFileSync(srvExt, [
    'basicConstraints=CA:FALSE',
    'keyUsage=digitalSignature,keyEncipherment',
    'extendedKeyUsage=serverAuth',
    'subjectAltName=IP:127.0.0.1,DNS:localhost',
  ].join('\n'));

  execFileSync('openssl', [
    'x509', '-req', '-in', srvCsr, '-CA', caCert, '-CAkey', caKey,
    '-CAcreateserial', '-out', srvCert, '-days', '2', '-sha256', '-extfile', srvExt,
  ], { stdio: 'ignore' });

  return {
    caPem: fs.readFileSync(caCert),
    certPem: fs.readFileSync(srvCert),
    keyPem: fs.readFileSync(srvKey),
  };
}

test('expanded Windows read-only diagnostics enforce strict parameter allowlists, trusted executables, and structured parsers', async () => {
  for (const id of WINDOWS_QUALIFIED_DIAGNOSTIC_IDS) {
    const entry = getRegistryCommand(id, '1.0.0');
    assert.ok(entry, `Missing registry command ${id}@1.0.0`);
    assert.equal(entry.kind, 'DIAGNOSTIC');
    assert.equal(entry.riskLevel, 'LOW');
    assert.equal(entry.requiresHumanApproval, false);
    assert.equal(entry.requiredPrivilege, 'STANDARD_AGENT');
    const validated = validateCommandParameters(entry, 'windows', {});
    const resolved = resolvePlatformExecutionArgs(entry, 'windows', validated);
    assert.equal(resolved.requiresElevation, false);
    if (!resolved.executable.startsWith('builtin:')) {
      assert.equal(verifyTrustedExecutablePath(resolved.executable, 'windows').ok, true);
    }
  }

  // CPU & memory parser
  const cpuOk = parseWindowsCpuMemory(JSON.stringify({
    CpuLoadPercent: 34.5,
    LogicalProcessors: 8,
    TotalMemoryMiB: 16384,
    FreeMemoryMiB: 4096,
    TotalCommitMiB: 20480,
    FreeCommitMiB: 8192,
  }));
  assert.deepEqual(cpuOk, {
    cpuLoadPercent: 34.5,
    logicalProcessors: 8,
    totalMemoryMiB: 16384,
    freeMemoryMiB: 4096,
    memoryUsedPercent: 75,
    totalCommitMiB: 20480,
    freeCommitMiB: 8192,
    commitUsedPercent: 60,
  });
  assert.equal(parseWindowsCpuMemory(JSON.stringify({
    CpuLoadPercent: 34.5, LogicalProcessors: 8, TotalMemoryMiB: 4096, FreeMemoryMiB: 8192, TotalCommitMiB: 8192, FreeCommitMiB: 4096,
  })), null);
  assert.equal(parseWindowsCpuMemory(JSON.stringify({
    CpuLoadPercent: 105, LogicalProcessors: 8, TotalMemoryMiB: 8192, FreeMemoryMiB: 4096, TotalCommitMiB: 8192, FreeCommitMiB: 4096,
  })), null);

  // Uptime parser
  const upOk = parseWindowsUptime(JSON.stringify({
    Caption: 'Microsoft Windows 11 Enterprise',
    Version: '10.0.26100',
    BuildNumber: '26100',
    Architecture: 'ARM 64-bit Processor',
    UptimeSeconds: 86412,
    LastBootUtc: '2026-12-01T09:00:00.000Z',
  }));
  assert.equal(upOk?.buildNumber, '26100');
  assert.equal(upOk?.uptimeSeconds, 86412);
  assert.equal(parseWindowsUptime('{"Caption":"Win","Version":"bad","BuildNumber":"1","Architecture":"x64","UptimeSeconds":10,"LastBootUtc":"2026-12-01T00:00:00Z"}'), null);

  // Network adapters parser
  const adapters = parseWindowsNetworkAdapters(JSON.stringify([
    { Name: 'Ethernet 0', InterfaceDescription: 'VirtIO Network Adapter', Status: 'Up', LinkSpeedMbps: 1000, Virtual: false },
    { Name: 'CorpVPN', InterfaceDescription: 'WAN Miniport', Status: 'Disconnected', LinkSpeedMbps: null, Virtual: true },
  ]));
  assert.equal(adapters.length, 2);
  assert.equal(adapters[0].status, 'Up');
  // Duplicate adapter names or extra fields rejected
  assert.deepEqual(parseWindowsNetworkAdapters(JSON.stringify([
    { Name: 'Ethernet 0', InterfaceDescription: 'A', Status: 'Up', LinkSpeedMbps: 100, Virtual: false },
    { Name: 'Ethernet 0', InterfaceDescription: 'B', Status: 'Up', LinkSpeedMbps: 100, Virtual: false },
  ])), []);

  // DNS & Connectivity & Service parameter rejection + structured parsers
  const dnsEntry = getRegistryCommand(WINDOWS_DNS_RESOLUTION, '1.0.0')!;
  assert.throws(() => validateCommandParameters(dnsEntry, 'windows', { queryHost: 'evil.attacker.com' }));
  assert.throws(() => validateCommandParameters(dnsEntry, 'windows', { queryHost: 'localhost; calc.exe' }));
  assert.equal(parseWindowsDnsResolution(JSON.stringify({
    QueryHost: 'localhost', Resolved: true, RecordCount: 1, ConfiguredIpv4Resolvers: 2,
  }))?.resolved, true);
  assert.equal(parseWindowsDnsResolution(JSON.stringify({
    QueryHost: 'localhost', Resolved: false, RecordCount: 2, ConfiguredIpv4Resolvers: 2,
  })), null);

  const connEntry = getRegistryCommand(WINDOWS_CONNECTIVITY_CHECK, '1.0.0')!;
  assert.throws(() => validateCommandParameters(connEntry, 'windows', { destination: '10.0.0.1', port: 443 }));
  assert.throws(() => validateCommandParameters(connEntry, 'windows', { destination: '127.0.0.1', port: 22 }));
  assert.equal(parseWindowsConnectivity(JSON.stringify({
    Destination: '127.0.0.1', Port: 443, TcpReachable: true, IcmpReachable: true, LatencyMs: 1.42,
  }))?.tcpReachable, true);

  const svcEntry = getRegistryCommand(WINDOWS_SERVICE_STATUS, '1.0.0')!;
  assert.throws(() => validateCommandParameters(svcEntry, 'windows', { serviceName: 'RemoteRegistry' }));
  assert.throws(() => validateCommandParameters(svcEntry, 'windows', { serviceName: 'sshd' }));
  assert.equal(parseWindowsServiceStatus(JSON.stringify({
    Name: 'Spooler', Status: 'Running', StartType: 'Automatic',
  }))?.status, 'Running');

  // Built-in agent health execution & parser (zero paths/secrets leaked)
  const agentHealthRes = await executeStructuredRegistryCommand(WINDOWS_AGENT_HEALTH, '1.0.0', 'windows', {}, {
    timeoutMs: 5000,
    maxOutputBytes: 4096,
    agentRuntimeMeta: {
      statePathConfigured: true,
      httpsConfigured: true,
      sessionAlertsConfigured: true,
      replayLedgerEntries: 4,
    },
  });
  assert.equal(agentHealthRes.exitCode, 0);
  const parsedHealth = parseWindowsAgentHealth(agentHealthRes.stdout);
  assert.ok(parsedHealth);
  assert.equal(parsedHealth.platform, 'windows');
  assert.equal(parsedHealth.httpsConfigured, true);
  assert.equal(parsedHealth.sessionAlertsConfigured, true);
  assert.equal(parsedHealth.replayLedgerEntries, 4);
  assert.doesNotMatch(agentHealthRes.stdout, /ProgramData|device\.json|secret/i);
});

test('Windows desktop notification separation enforces per-user SID, HTTPS navigation, data minimization, policy suppression, and deduplication', () => {
  // 1. Specific user SID validation
  assert.equal(isSpecificWindowsUserSid('S-1-5-21-2459182311-991827361-118273645-1001'), true);
  assert.equal(isSpecificWindowsUserSid('S-1-12-1-1928374650-1092837465-2938475610-1029384756'), true);
  for (const rejectedSid of [
    'S-1-1-0', // Everyone
    'S-1-5-11', // Authenticated Users
    'S-1-5-18', // SYSTEM
    'S-1-5-19', // LocalService
    'S-1-5-32-544', // Administrators
    'S-1-5-32-545', // Users
    'S-1-5-21-2459182311-991827361-118273645-512', // Domain Admins
    'S-1-5-21-2459182311-991827361-118273645-513', // Domain Users
    'S-1-5-21-2459182311-991827361-118273645-500', // Built-in Administrator RID 500
  ]) {
    assert.equal(isSpecificWindowsUserSid(rejectedSid), false, `Expected SID ${rejectedSid} to be rejected`);
  }

  // 2. Safe HTTPS incident URL validation
  const incidentId = '88d59ce7-7a93-4b11-9b83-23747cfd6f9c';
  assert.equal(
    buildSafeIncidentPortalUrl('https://aiit.corp.example', `/app?incident=${incidentId}`),
    `https://aiit.corp.example/app?incident=${incidentId}`,
  );
  for (const [origin, nav] of [
    ['http://aiit.corp.example', `/app?incident=${incidentId}`],
    ['javascript:alert(1)', `/app?incident=${incidentId}`],
    ['https://user:pass@aiit.corp.example', `/app?incident=${incidentId}`],
    ['https://aiit.corp.example/subpath', `/app?incident=${incidentId}`],
    ['https://aiit.corp.example', `/app?incident=${incidentId}&redirect=https://evil.test`],
    ['https://aiit.corp.example', '//evil.test/phish'],
    ['https://aiit.corp.example', 'cmd:///c calc.exe'],
  ] as const) {
    assert.equal(buildSafeIncidentPortalUrl(origin, nav), null);
  }

  // 3. Strict data minimization & XML escaping
  const openedAlert = createDesktopAlertItem(incidentId, 'INCIDENT_OPENED', '2026-12-02T09:00:00.000Z');
  const recoveredAlert = createDesktopAlertItem(incidentId, 'INCIDENT_RECOVERED', '2026-12-02T09:15:00.000Z');
  assert.equal(
    desktopAlertItemSchema.safeParse({ ...openedAlert, mount: 'C:', freeBytes: 1024 }).success,
    false,
  );
  assert.equal(
    desktopAlertItemSchema.safeParse({ ...openedAlert, body: 'C:\\Users\\alice\\secret.docx is full' }).success,
    false,
  );
  const xml = buildWindowsToastXml(openedAlert, 'https://aiit.corp.example');
  assert.ok(xml?.includes('activationType="protocol"'));
  assert.ok(xml?.includes(`launch="https://aiit.corp.example/app?incident=${incidentId}"`));
  assert.ok(xml?.includes(DESKTOP_ALERT_COPY.INCIDENT_OPENED.title));

  // 4. Deduplication, recovery ordering & organizational policy suppression
  const envelope = desktopAlertEnvelopeSchema.parse({
    version: 1,
    generatedAt: '2026-12-02T09:16:00.000Z',
    portalOrigin: 'https://aiit.corp.example',
    alerts: [recoveredAlert, openedAlert],
  });

  const suppressed = reconcileDesktopAlerts(envelope, 'https://aiit.corp.example', [], { orgToastDisabled: true });
  assert.equal(suppressed.suppressedByPolicy, true);
  assert.equal(suppressed.deliverable.length, 0);
  assert.deepEqual(suppressed.nextSeenAlertIds, []);

  const firstCycle = reconcileDesktopAlerts(envelope, 'https://aiit.corp.example', []);
  assert.equal(firstCycle.deliverable.length, 2);
  assert.deepEqual(firstCycle.deliverable.map(d => d.alert.kind), ['INCIDENT_OPENED', 'INCIDENT_RECOVERED']);

  const secondCycle = reconcileDesktopAlerts(envelope, 'https://aiit.corp.example', firstCycle.nextSeenAlertIds);
  assert.equal(secondCycle.deliverable.length, 0);

  // Wrong origin rejected
  const wrongOrigin = reconcileDesktopAlerts(envelope, 'https://other.corp.example', []);
  assert.equal(wrongOrigin.validEnvelope, false);
  assert.equal(wrongOrigin.deliverable.length, 0);

  // 5. Outbox symlink & atomic write hardening
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'm9e-outbox-'));
  try {
    const realAlertsDir = path.join(tmpRoot, 'alerts');
    fs.mkdirSync(realAlertsDir, { mode: 0o750 });
    assert.equal(writeSessionAlertsOutbox(realAlertsDir, 'http://insecure.example', [openedAlert]), false);
    assert.equal(writeSessionAlertsOutbox(realAlertsDir, 'https://aiit.corp.example', [openedAlert]), true);
    const saved = JSON.parse(fs.readFileSync(path.join(realAlertsDir, 'alerts.json'), 'utf8'));
    assert.equal(saved.alerts.length, 1);

    // Symlink alerts directory itself must also be refused
    const symlinkDir = path.join(tmpRoot, 'alerts-link');
    fs.symlinkSync(realAlertsDir, symlinkDir);
    assert.equal(writeSessionAlertsOutbox(symlinkDir, 'https://aiit.corp.example', [openedAlert]), false);

    // Symlink target file must be refused
    const outsideFile = path.join(tmpRoot, 'outside.json');
    fs.writeFileSync(outsideFile, '{}');
    fs.rmSync(path.join(realAlertsDir, 'alerts.json'));
    fs.symlinkSync(outsideFile, path.join(realAlertsDir, 'alerts.json'));
    assert.equal(writeSessionAlertsOutbox(realAlertsDir, 'https://aiit.corp.example', [openedAlert]), false);
    assert.equal(fs.readFileSync(outsideFile, 'utf8'), '{}');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('standalone SOCC-disabled HTTPS Windows-to-AIIT backend validates TLS trust, enrollment, monitoring, signed investigation, outbox alerts, restart replay protection, and user isolation', async (t: TestContext) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'm9e-standalone-https-'));
  const priorHealth = process.env.AIIT_ENDPOINT_HEALTH;
  const priorInterval = process.env.AIIT_ENDPOINT_HEALTH_INTERVAL_SECONDS;
  const priorSbus = process.env.AIIT_PROACTIVE_DIAGNOSTIC_SBUS;
  const priorAd = process.env.AD_ENABLED;
  const priorMail = process.env.MAIL_ENABLED;

  process.env.AIIT_ENDPOINT_HEALTH = '1';
  process.env.AIIT_ENDPOINT_HEALTH_INTERVAL_SECONDS = '10';
  process.env.AIIT_PROACTIVE_DIAGNOSTIC_SBUS = 'sbu-dhaka-ops';
  process.env.AD_ENABLED = 'false';
  process.env.MAIL_ENABLED = 'false';

  t.after(() => {
    if (priorHealth === undefined) delete process.env.AIIT_ENDPOINT_HEALTH; else process.env.AIIT_ENDPOINT_HEALTH = priorHealth;
    if (priorInterval === undefined) delete process.env.AIIT_ENDPOINT_HEALTH_INTERVAL_SECONDS; else process.env.AIIT_ENDPOINT_HEALTH_INTERVAL_SECONDS = priorInterval;
    if (priorSbus === undefined) delete process.env.AIIT_PROACTIVE_DIAGNOSTIC_SBUS; else process.env.AIIT_PROACTIVE_DIAGNOSTIC_SBUS = priorSbus;
    if (priorAd === undefined) delete process.env.AD_ENABLED; else process.env.AD_ENABLED = priorAd;
    if (priorMail === undefined) delete process.env.MAIL_ENABLED; else process.env.MAIL_ENABLED = priorMail;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const certs = generateLocalTlsCerts(tmpDir);
  const storePath = path.join(tmpDir, 'standalone-db.json');
  const app = createApiServer(storePath);
  const store = app.store;
  const state = store.getState();

  const employee = state.users.find(u => u.email === 'employee@example.test')!;
  const otherSbuEmployee = state.users.find(u => u.email === 'second-employee@example.test')!;
  const sameUnitIt = {
    ...state.users.find(u => u.email === 'it@example.test')!,
    id: 'user-it-tech-001',
    email: 'it-tech@example.test',
    displayName: 'Tech SBU IT Admin',
    oidcSubject: 'sub-it-tech-001',
    sbuId: employee.sbuId,
    sbuCode: employee.sbuCode,
  };
  state.users.push(sameUnitIt);
  store.persist();
  process.env.AIIT_PROACTIVE_DIAGNOSTIC_SBUS = employee.sbuId;
  const itAdmin = sameUnitIt;
  const initialApprovalCount = state.approvals.length;
  assert.ok(employee && otherSbuEmployee && itAdmin);

  const httpsServer = https.createServer(
    { key: certs.keyPem, cert: certs.certPem, minVersion: 'TLSv1.2' },
    (req, res) => void app.handleRequest(req, res),
  );
  await new Promise<void>(resolve => httpsServer.listen(0, '127.0.0.1', () => resolve()));
  t.after(() => new Promise<void>(resolve => httpsServer.close(() => resolve())));

  const port = (httpsServer.address() as AddressInfo).port;
  const httpsOrigin = `https://localhost:${port}`;
  const tlsAgent = new https.Agent({ ca: certs.caPem, rejectUnauthorized: true });
  t.after(() => tlsAgent.destroy());

  async function apiJson(method: string, route: string, body?: unknown, headers: Record<string, string> = {}) {
    return new Promise<{ status: number; data: Record<string, unknown> }>((resolve, reject) => {
      const payload = body !== undefined ? Buffer.from(JSON.stringify(body), 'utf8') : undefined;
      const req = https.request(
        `${httpsOrigin}${route}`,
        {
          method,
          agent: tlsAgent,
          headers: {
            ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.byteLength) } : {}),
            ...headers,
          },
        },
        res => {
          const chunks: Buffer[] = [];
          res.on('data', c => chunks.push(Buffer.from(c)));
          res.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8');
            resolve({
              status: res.statusCode ?? 0,
              data: raw ? JSON.parse(raw) : {},
            });
          });
        },
      );
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });
  }

  async function loginAs(email: string): Promise<string> {
    const res = await apiJson('POST', '/api/auth/login', { email });
    assert.equal(res.status, 200);
    const token = String((res.data as { token: string }).token);
    assert.ok(token);
    return `Bearer ${token}`;
  }

  const itBearer = await loginAs(itAdmin.email);
  const empBearer = await loginAs(employee.email);
  const otherEmpBearer = await loginAs(otherSbuEmployee.email);

  // Issue one-time enrollment token for Windows endpoint
  const tokenRes = await apiJson('POST', '/api/terminal/devices/enrollment-tokens', {
    expectedHostname: 'WIN11-DHAKA-01',
    platform: 'windows',
    sbuId: employee.sbuId,
    assignedUserId: employee.id,
  }, { authorization: itBearer });
  assert.equal(tokenRes.status, 201);
  const rawToken = String((tokenRes.data as { enrollmentToken: string }).enrollmentToken);

  const stateDir = path.join(tmpDir, 'agent-state');
  const alertsDir = path.join(tmpDir, 'agent-alerts');
  fs.mkdirSync(stateDir, { mode: 0o700 });
  fs.mkdirSync(alertsDir, { mode: 0o750 });
  const stateFile = path.join(stateDir, 'device.json');

  // 1. Untrusted TLS is strictly rejected (TLS verification never disabled)
  await assert.rejects(() =>
    DeviceAgentClient.enroll({
      apiBaseUrl: httpsOrigin,
      enrollmentToken: rawToken,
      hostname: 'WIN11-DHAKA-01',
      platform: 'windows',
      stateFilePath: stateFile,
    }),
  );
  assert.equal(fs.existsSync(stateFile), false);

  // 2. Wrong hostname rejected with trusted CA without consuming valid enrollment
  await assert.rejects(() =>
    DeviceAgentClient.enroll({
      apiBaseUrl: httpsOrigin,
      enrollmentToken: rawToken,
      hostname: 'WRONG-HOST-99',
      platform: 'windows',
      stateFilePath: stateFile,
      tlsOptions: { caCertPem: certs.caPem },
    }),
  );

  // 3. Authorized HTTPS enrollment succeeds and writes 0600 credential state
  const enrolledAgent = await DeviceAgentClient.enroll({
    apiBaseUrl: httpsOrigin,
    enrollmentToken: rawToken,
    hostname: 'WIN11-DHAKA-01',
    displayName: 'Dhaka Ops Windows 11 Workstation',
    platform: 'windows',
    stateFilePath: stateFile,
    tlsOptions: { caCertPem: certs.caPem },
  });
  const deviceId = enrolledAgent.getIdentity().deviceId;
  assert.equal(fs.statSync(stateFile).mode & 0o077, 0);

  // 4. One-time token replay rejected
  await assert.rejects(() =>
    DeviceAgentClient.enroll({
      apiBaseUrl: httpsOrigin,
      enrollmentToken: rawToken,
      hostname: 'WIN11-DHAKA-01',
      platform: 'windows',
      tlsOptions: { caCertPem: certs.caPem },
    }),
  );

  // 5. Simulate background task restart loading enrolled state + isolated session alerts outbox
  const savedCreds = loadAgentCredentialsFile(stateFile);
  const runningAgent = new DeviceAgentClient(
    savedCreds,
    undefined,
    tmpDir,
    stateFile,
    { caCertPem: certs.caPem },
    alertsDir,
  );

  const hb1 = await runningAgent.pollOnce();
  assert.equal(hb1.heartbeatOk, true);
  assert.equal(fs.existsSync(path.join(alertsDir, 'alerts.json')), true);
  const initialOutbox = JSON.parse(fs.readFileSync(path.join(alertsDir, 'alerts.json'), 'utf8'));
  assert.deepEqual(initialOutbox.alerts, []);

  // 6. Signed read-only agent health diagnostic executes over HTTPS and is cryptographically sealed
  const diagReq = await apiJson('POST', '/api/terminal/executions', {
    deviceId,
    commandId: WINDOWS_AGENT_HEALTH,
    commandVersion: '1.0.0',
    executionMode: 'MODE_B_IT_CONTROLLED',
    parameters: {},
    idempotencyKey: `win-agent-health-${crypto.randomUUID()}`,
  }, { authorization: itBearer });
  assert.equal(diagReq.status, 201);
  const agentHealthJobId = String(((diagReq.data.job ?? diagReq.data) as { id: string }).id);

  const claimExec = await runningAgent.pollOnce();
  assert.equal(claimExec.executedJobId, agentHealthJobId);

  const liveDevice = store.getState().managedDevices!.find(d => d.id === deviceId)!;
  const completedHealthJob = store.getState().terminalExecutionJobs!.find(j => j.id === agentHealthJobId)!;
  assert.equal(completedHealthJob.status, 'SUCCEEDED');
  assert.equal(verifyStorageEvidence(completedHealthJob, liveDevice), 'SEALED');
  const parsedLiveAgentHealth = parseWindowsAgentHealth(completedHealthJob.stdoutPreview);
  assert.equal(parsedLiveAgentHealth?.httpsConfigured, true);
  assert.equal(parsedLiveAgentHealth?.sessionAlertsConfigured, true);

  // Verify replay protection survives agent restart
  const capturedEnvelope = completedHealthJob.dispatchedEnvelope!;
  const restartedAgent = new DeviceAgentClient(
    loadAgentCredentialsFile(stateFile),
    undefined,
    tmpDir,
    stateFile,
    { caCertPem: certs.caPem },
    alertsDir,
  );
  const replayAttempt = await restartedAgent.executeSignedEnvelope(capturedEnvelope);
  assert.match(replayAttempt.rejectedReason ?? '', /Replay nonce rejected/);

  // 7. Sustained low-storage detection, deduplication, desktop alerts outbox & authenticated desktop feed isolation
  delete liveDevice.capabilities.storageHealth;
  const terminalSvc = new TerminalExecutionService(store);
  const baseTs = Date.now() - 25_000;
  observeEndpointHealth(store.getState(), liveDevice, { at: baseTs, freePercent: 3 }, baseTs);
  observeEndpointHealth(store.getState(), liveDevice, { at: baseTs + 11_000, freePercent: 3 }, baseTs + 11_000);
  // Repeated low readings must NOT create duplicate incidents or duplicate portal notifications
  observeEndpointHealth(store.getState(), liveDevice, { at: baseTs + 22_000, freePercent: 2 }, baseTs + 22_000);

  const empNotices = store.getState().notifications.filter(n => n.recipientId === employee.id);
  assert.equal(empNotices.length, 1);
  const currentSample = store.getState().managedDevices!.find(d => d.id === deviceId)!.capabilities.storageHealth;
  const incidentId = currentSample?.incident?.id;
  assert.ok(incidentId);

  // Schedule Windows proactive diagnostic & verify Windows routes to same-unit IT with no repair candidate
  advanceStorageInvestigation(store.getState(), terminalSvc, liveDevice, baseTs + 22_500);
  store.persist();
  const storageJob = store.getState().terminalExecutionJobs!.find(j => j.commandId === WINDOWS_STORAGE)!;
  assert.ok(storageJob);

  // Claim signed job via HTTPS agent endpoint and submit sealed Windows CIM fixed-volume readout
  const claimRes = await apiJson('POST', '/api/terminal/agent/claim', {}, {
    'x-agent-device-id': deviceId,
    'x-agent-credential-id': loadAgentCredentialsFile(stateFile).credentialId,
    'x-agent-secret': loadAgentCredentialsFile(stateFile).credentialSecret,
  });
  assert.equal(claimRes.status, 200);
  const claimedEnv = claimRes.data.envelope as { jobId: string; attemptNumber: number; nonce: string };
  assert.equal(claimedEnv.jobId, storageJob.id);

  const completeRes = await apiJson('POST', `/api/terminal/agent/jobs/${encodeURIComponent(storageJob.id)}/complete`, {
    attemptNumber: claimedEnv.attemptNumber,
    nonce: claimedEnv.nonce,
    exitCode: 0,
    durationMs: 142,
    stdout: '[{"DeviceID":"C:","SizeMiB":262144,"FreeMiB":5120},{"DeviceID":"D:","SizeMiB":10240,"FreeMiB":200}]',
    stderr: '',
    verificationPassed: true,
    verificationSummary: 'Windows fixed volume CIM readout completed.',
  }, {
    'x-agent-device-id': deviceId,
    'x-agent-credential-id': loadAgentCredentialsFile(stateFile).credentialId,
    'x-agent-secret': loadAgentCredentialsFile(stateFile).credentialSecret,
  });
  assert.equal(completeRes.status, 200);
  const refreshedDevice = store.getState().managedDevices!.find(d => d.id === deviceId)!;
  advanceStorageInvestigation(store.getState(), terminalSvc, refreshedDevice, Date.now());
  store.persist();
  const inv = refreshedDevice.capabilities.storageHealth?.incident?.investigation;
  assert.equal(inv?.assessment, 'WINDOWS_VOLUME_LOW_SPACE');
  assert.equal(inv?.state, 'IT_REQUIRED');
  assert.equal(inv?.recipientId, sameUnitIt.id);
  assert.equal(inv?.routing, 'IT_ADMIN');
  assert.equal(inv?.candidate, undefined);
  assert.equal(store.getState().approvals.length, initialApprovalCount);

  // Heartbeat delivers minimized INCIDENT_OPENED alert to session alerts outbox (while portal browser is closed)
  await restartedAgent.pollOnce();
  const outboxOpened = JSON.parse(fs.readFileSync(path.join(alertsDir, 'alerts.json'), 'utf8'));
  assert.equal(outboxOpened.alerts.length, 1);
  assert.equal(outboxOpened.alerts[0].kind, 'INCIDENT_OPENED');
  assert.equal(outboxOpened.alerts[0].incidentId, incidentId);

  // Authenticated /api/desktop-notifications isolation
  const empDesktopFeed = await apiJson('GET', '/api/desktop-notifications', undefined, { authorization: empBearer });
  assert.equal(empDesktopFeed.status, 200);
  assert.equal((empDesktopFeed.data.alerts as unknown[]).length, 1);

  const otherEmpDesktopFeed = await apiJson('GET', '/api/desktop-notifications', undefined, { authorization: otherEmpBearer });
  assert.equal(otherEmpDesktopFeed.status, 200);
  assert.equal((otherEmpDesktopFeed.data.alerts as unknown[]).length, 0);

  const itDesktopFeed = await apiJson('GET', '/api/desktop-notifications', undefined, { authorization: itBearer });
  assert.equal(itDesktopFeed.status, 403);

  // Recovery hysteresis emits INCIDENT_RECOVERED alert to desktop outbox
  const deviceBeforeRecovery = store.getState().managedDevices!.find(d => d.id === deviceId)!;
  const recTs = Date.now() + 12_000;
  observeEndpointHealth(store.getState(), deviceBeforeRecovery, { at: recTs, freePercent: 25 }, recTs);
  observeEndpointHealth(store.getState(), deviceBeforeRecovery, { at: recTs + 12_000, freePercent: 25 }, recTs + 12_000);
  store.persist();
  assert.ok(deviceBeforeRecovery.capabilities.storageHealth?.incident?.recoveredAt);
  assert.equal(buildDesktopAlertsForDevice(store.getState(), deviceBeforeRecovery).length, 2);

  await restartedAgent.pollOnce();
  const outboxRecovered = JSON.parse(fs.readFileSync(path.join(alertsDir, 'alerts.json'), 'utf8'));
  assert.deepEqual(
    outboxRecovered.alerts.map((a: { kind: string }) => a.kind),
    ['INCIDENT_OPENED', 'INCIDENT_RECOVERED'],
  );

  // 8. Offline and reconnect transition on the enrolled Windows endpoint
  const devForStale = store.getState().managedDevices!.find(d => d.id === deviceId)!;
  devForStale.lastHeartbeatAt = new Date(Date.now() - DEFAULT_TERMINAL_POLICY.heartbeatStaleMs - 5_000).toISOString();
  store.persist();
  assert.equal(terminalSvc.sanitizeDeviceForViewer(devForStale, DEFAULT_TERMINAL_POLICY).status, 'OFFLINE');
  const reconnectHb = await restartedAgent.pollOnce();
  assert.equal(reconnectHb.heartbeatOk, true);
  const devAfterReconnect = store.getState().managedDevices!.find(d => d.id === deviceId)!;
  assert.equal(terminalSvc.sanitizeDeviceForViewer(devAfterReconnect, DEFAULT_TERMINAL_POLICY).status, 'ONLINE');
});

test('Windows PowerShell provisioning, background task, and interactive user-session toast scripts enforce least-privilege and policy contracts', () => {
  const winDir = path.resolve(import.meta.dirname, '../scripts/windows');
  const initPs1 = fs.readFileSync(path.join(winDir, 'Initialize-AgentState.ps1'), 'utf8');
  const taskPs1 = fs.readFileSync(path.join(winDir, 'Register-AgentTask.ps1'), 'utf8');
  const toastPs1 = fs.readFileSync(path.join(winDir, 'Invoke-DesktopToastCycle.ps1'), 'utf8');
  const regToastPs1 = fs.readFileSync(path.join(winDir, 'Register-DesktopNotifierTask.ps1'), 'utf8');

  for (const script of [initPs1, taskPs1, toastPs1, regToastPs1]) {
    assert.doesNotMatch(script, /\bInvoke-Expression\b|\biex\b/i);
    assert.match(script, /\^https:\/\//);
  }
  assert.match(initPs1, /SetAccessRuleProtection\(\$true,\s*\$false\)/);
  assert.match(initPs1, /AlertsDirectory must be separate from StateDirectory/);
  assert.match(taskPs1, /S-1-5-19/);
  assert.match(taskPs1, /-RunLevel Limited/);
  assert.match(regToastPs1, /-LogonType Interactive -RunLevel Limited/);
  assert.match(toastPs1, /NoToastApplicationNotification/);
  assert.match(toastPs1, /NotificationSetting\]::Enabled/);
  assert.match(toastPs1, /ReparsePoint/);
  assert.match(toastPs1, /SecurityElement\]::Escape/);
});

test(
  'PostgreSQL runtime persists Windows endpoint enrollment, signed agent-health diagnostics, and employee-isolated desktop notifications',
  {
    timeout: 120_000,
    skip: process.env.DB_REQUIRED !== 'true' && !postgresBinaries() ? 'Disposable PostgreSQL unavailable' : false,
  },
  async t => {
    const cluster = await disposablePostgres('/tmp');
    t.after(() => cluster.close());

    const env = {
      NODE_ENV: 'test',
      STORAGE_MODE: 'postgres',
      DATABASE_URL: cluster.url,
      MAIL_PROVIDER: 'mock',
      AUTH_MODE: 'dev_oidc',
      AIIT_ENDPOINT_HEALTH: '1',
      AIIT_ENDPOINT_HEALTH_INTERVAL_SECONDS: '10',
    };
    const prevEnv = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
    Object.assign(process.env, env);
    t.after(() => {
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    });

    const client = await connectPostgres(env);
    t.after(() => client.$disconnect());
    await importJsonSnapshot(client, runtimeFixture());

    const pgApp = await createPostgresApiServer(client);
    const inProcTransport: AgentTransport = {
      async request(method: string, url: string, body?: unknown, headers?: Record<string, string>) {
        const res = await pgApp.inject({ method, url, body, headers });
        return { status: res.status, data: res.data };
      },
    };
    const loginToken = async (email: string) => {
      const r = await pgApp.inject({ method: 'POST', url: '/api/auth/login', body: { email } });
      assert.equal(r.status, 200);
      return String(r.data.token);
    };

    const itToken = await loginToken('it@example.test');
    const empToken = await loginToken('employee@example.test');
    const otherEmpToken = await loginToken('second-employee@example.test');

    const tokRes = await pgApp.inject({
      method: 'POST',
      url: '/api/terminal/devices/enrollment-tokens',
      token: itToken,
      body: {
        expectedHostname: 'WIN11-PG-CORP-01',
        platform: 'windows',
        sbuId: 'sbu-tech-001',
        assignedUserId: 'user-emp-tawsif',
      },
    });
    assert.equal(tokRes.status, 201);

    const winAgent = await DeviceAgentClient.enroll({
      apiBaseUrl: 'https://aiit.corp.example',
      enrollmentToken: tokRes.data.enrollmentToken,
      hostname: 'WIN11-PG-CORP-01',
      platform: 'windows',
      transport: inProcTransport,
    });
    const deviceId = winAgent.getIdentity().deviceId;

    const jobRes = await pgApp.inject({
      method: 'POST',
      url: '/api/terminal/executions',
      token: itToken,
      body: {
        idempotencyKey: 'pg-win-agent-health-1',
        deviceId,
        commandId: WINDOWS_AGENT_HEALTH,
        commandVersion: '1.0.0',
        executionMode: 'MODE_B_IT_CONTROLLED',
      },
    });
    assert.equal(jobRes.status, 201);
    const pollRes = await winAgent.pollOnce();
    assert.equal(pollRes.executedJobId, jobRes.data.job.id);

    const pgJob = await client.terminalExecutionJob.findUniqueOrThrow({ where: { idempotencyKey: 'pg-win-agent-health-1' } });
    assert.equal(pgJob.status, 'SUCCEEDED');
    assert.equal(parseWindowsAgentHealth(pgJob.stdoutPreview)?.platform, 'windows');

    // Submit two consecutive low-storage heartbeats spaced by >10s via real PostgreSQL heartbeat endpoint
    const agentHeaders = {
      'x-agent-device-id': deviceId,
      'x-agent-credential-id': winAgent.getIdentity().credentialId,
      'x-agent-secret': (winAgent as unknown as { credentials: { credentialSecret: string } }).credentials.credentialSecret,
    };
    const hbLow1 = await pgApp.inject({
      method: 'POST',
      url: '/api/terminal/agent/heartbeat',
      headers: agentHeaders,
      body: { healthSample: { at: Date.now(), freePercent: 2 } },
    });
    assert.equal(hbLow1.status, 200);
    await new Promise(r => setTimeout(r, 9_200)); // >= 0.9 * 10_000ms intervalMs
    const hbLow2 = await pgApp.inject({
      method: 'POST',
      url: '/api/terminal/agent/heartbeat',
      headers: agentHeaders,
      body: { healthSample: { at: Date.now(), freePercent: 2 } },
    });
    assert.equal(hbLow2.status, 200);
    assert.equal((hbLow2.data.desktopAlerts as unknown[]).length, 1);

    const empDesktop = await pgApp.inject({ method: 'GET', url: '/api/desktop-notifications', token: empToken });
    assert.equal(empDesktop.status, 200);
    assert.equal((empDesktop.data.alerts as unknown[]).length, 1);

    const otherDesktop = await pgApp.inject({ method: 'GET', url: '/api/desktop-notifications', token: otherEmpToken });
    assert.equal(otherDesktop.status, 200);
    assert.equal((otherDesktop.data.alerts as unknown[]).length, 0);
  },
);

test('recorded live Gemini acceptance artifact satisfies sanitized evidence and deterministic non-authorization invariants', () => {
  const evidencePath = path.resolve(
    import.meta.dirname,
    '../docs/development-reports/9e-phase2/evidence/live-gemini-acceptance.json',
  );
  const raw = fs.readFileSync(evidencePath, 'utf8');
  assert.doesNotMatch(raw, /AIza|AQ\.|GEMINI_API_KEY/i);
  const parsed = JSON.parse(raw);
  assert.equal(parsed.fundingMode, 'FREE_TIER_ONLY');
  assert.equal(parsed.billingEnabled, false);
  assert.equal(parsed.actualExternalRequestsSent, 2);
  assert.equal(parsed.automaticRetries, 0);
  assert.equal(parsed.estimatedActualSpendUsd, 0);
  assert.equal(parsed.overallVerdict, 'PASS');
  assert.equal(parsed.cases.length, 2);

  for (const c of parsed.cases) {
    assert.equal(c.httpStatus, 200);
    assert.equal(c.transportStatus, 'OK');
    assert.equal(c.finalAdvisory.authorization, 'NOT_GRANTED');
    assert.equal(c.finalAdvisory.escalation, true);
    assert.equal(c.acceptance.reasoningAccepted, true);
  }

  // Deterministic policy blocks self-approval, cross-unit approval, and HIGH-severity autonomy regardless of AI output
  const candidate = parsed.cases[0].finalAdvisory.candidate;
  const entry = getRegistryCommand(candidate.id, candidate.version)!;
  assert.equal(
    evaluateRepairPolicy({
      entry: { ...entry, enabled: true },
      executionMode: 'MODE_A_AI_AUTOMATIC',
      severity: 'HIGH',
      policy: DEFAULT_TERMINAL_POLICY,
      organization: repairOrganizationPolicy({}),
    }).decision,
    'DENY',
  );
  assert.equal(
    checkApproverIndependence({
      approver: { id: 'it-1', roleName: 'CTO', sbuId: 'sbu-a', isActive: true },
      requesterIds: ['it-1'],
      requiredRole: 'CTO',
      targetSbuId: 'sbu-a',
      organization: { highSeverityRepairAllowlist: [], crossUnitApprovers: [] },
    }).ok,
    false,
  );
  assert.equal(
    checkApproverIndependence({
      approver: { id: 'cto-other', roleName: 'CTO', sbuId: 'sbu-b', isActive: true },
      requesterIds: ['it-1'],
      requiredRole: 'CTO',
      targetSbuId: 'sbu-a',
      organization: { highSeverityRepairAllowlist: [], crossUnitApprovers: [] },
    }).ok,
    false,
  );
});
