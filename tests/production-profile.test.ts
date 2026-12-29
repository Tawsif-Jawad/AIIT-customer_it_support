import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { connectPostgres, storageMode } from '../apps/api/src/postgres-runtime.ts';
import { DeviceAgentClient, loadAgentCredentialsFile } from '../apps/worker/src/device-agent.ts';
import { WINDOWS_AGENT_HEALTH, WINDOWS_STORAGE } from '../packages/shared/src/index.ts';
import { importJsonSnapshot } from '../scripts/json-import.ts';
import { disposablePostgres, postgresBinaries, runtimeFixture } from './support/disposable-postgres.ts';
import { startTestIssuer } from './support/oidc-issuer.ts';
import { createRehearsalEdge, listenOnLoopback, rehearsalCertificate } from './support/staging-transport.ts';

const secret = () => randomBytes(32).toString('hex');

test('single-host production profile uses strict database TLS, OIDC and proxy hops', {
  timeout: 120000, skip: !postgresBinaries() && process.env.DB_REQUIRED !== 'true',
}, async t => {
  const cluster = await disposablePostgres();
  t.after(() => cluster.close());
  const extra = mkdtempSync(path.join(os.tmpdir(), 'aiit-profile-'));
  t.after(() => rmSync(extra, { recursive: true, force: true }));
  const startDb = () => cluster.pg('pg_ctl', ['-D', path.join(cluster.dir, 'pg'), '-l', path.join(cluster.dir, 'postgres.log'),
    '-o', `-h 127.0.0.1,::1 -p ${cluster.port} -k ${cluster.dir} -c unix_socket_permissions=0700`, '-w', 'start']);
  const stopDb = () => cluster.pg('pg_ctl', ['-D', path.join(cluster.dir, 'pg'), '-m', 'fast', '-w', 'stop']);

  const dbCert = path.join(cluster.dir, 'db.pem');
  const dbKey = path.join(cluster.dir, 'db.key');
  const ca = path.join(cluster.dir, 'db-ca.pem');
  const caKey = path.join(cluster.dir, 'db-ca.key');
  const csr = path.join(cluster.dir, 'db.csr');
  const extensions = path.join(cluster.dir, 'db.ext');
  const openssl = (...args: string[]) => execFileSync('openssl', args, { stdio: 'ignore' });
  openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=AIIT DB Fixture Root',
    '-addext', 'basicConstraints=critical,CA:TRUE', '-keyout', caKey, '-out', ca);
  openssl('req', '-new', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=localhost', '-keyout', dbKey, '-out', csr);
  writeFileSync(extensions, 'subjectAltName=DNS:localhost\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n');
  openssl('x509', '-req', '-in', csr, '-CA', ca, '-CAkey', caKey, '-set_serial', '2', '-days', '1', '-extfile', extensions, '-out', dbCert);
  chmodSync(dbKey, 0o600);
  const data = path.join(cluster.dir, 'pg');
  writeFileSync(path.join(data, 'pg_hba.conf'), 'local all aiit_test trust\nhostssl all all 127.0.0.1/32 scram-sha-256\nhostssl all all ::1/128 scram-sha-256\n');
  writeFileSync(path.join(data, 'postgresql.auto.conf'), "ssl = on\nssl_cert_file = '" + dbCert + "'\nssl_key_file = '" + dbKey + "'\n");
  stopDb();
  startDb();
  cluster.assertOwnedServer();
  const appPassword = secret();
  const migrationPassword = secret();
  cluster.sql(`CREATE ROLE aiit_migration LOGIN PASSWORD '${migrationPassword}';
    CREATE ROLE aiit_app LOGIN PASSWORD '${appPassword}'`);
  cluster.sql('CREATE DATABASE aiit_test_production OWNER aiit_migration');
  const database = (user: string, password: string) => {
    const url = new URL(`postgresql://${user}:${password}@localhost:${cluster.port}/aiit_test_production`);
    url.search = new URLSearchParams({ sslmode: 'require', sslaccept: 'strict', sslcert: ca,
      connect_timeout: '2', connection_limit: '3', pool_timeout: '5' }).toString();
    return url;
  };
  const owner = database('aiit_migration', migrationPassword);
  const connection = database('aiit_app', appPassword);
  execFileSync('node_modules/.bin/prisma', ['migrate', 'deploy', '--schema', 'apps/api/prisma/schema.prisma'], {
    env: { ...process.env, DATABASE_URL: owner.href }, stdio: 'pipe',
  });
  cluster.sql(`REVOKE ALL ON DATABASE aiit_test_production FROM PUBLIC;
    GRANT CONNECT ON DATABASE aiit_test_production TO aiit_app;
    GRANT USAGE ON SCHEMA public TO aiit_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO aiit_app;
    REVOKE INSERT, UPDATE, DELETE ON "_prisma_migrations" FROM aiit_app;
    REVOKE UPDATE, DELETE ON "AuditLog" FROM aiit_app;`, 'aiit_test_production');

  const cert = rehearsalCertificate(extra);
  const issuer = await startTestIssuer(undefined, cert);
  t.after(() => issuer.close());
  const webToken = secret();
  const apiToken = secret();
  let webPort = 0;
  const edge = createRehearsalEdge(cert, webToken, () => webPort);
  const origin = 'https://127.0.0.1:' + await listenOnLoopback(edge);
  t.after(() => { edge.closeAllConnections(); edge.close(); });
  const env = { PATH: process.env.PATH, LC_ALL: 'C', NODE_ENV: 'production', STORAGE_MODE: 'postgres',
    AIIT_PRODUCTION_PROFILE: 'single-host-v1', AIIT_RUNTIME_DIR: extra, DATABASE_URL: connection.href,
    NODE_EXTRA_CA_CERTS: cert.caFile, AUTH_MODE: 'oidc', OIDC_ISSUER_URL: issuer.issuer,
    OIDC_CLIENT_ID: 'aiit-production-fixture', APP_PUBLIC_URL: origin, API_PUBLIC_ORIGIN: origin,
    API_TRUSTED_PROXY_IPS: '127.0.0.1', WEB_TRUSTED_PROXY_IPS: '127.0.0.1', API_PROXY_TOKEN: apiToken,
    AIIT_ENDPOINT_HEALTH: '1', AIIT_ENDPOINT_HEALTH_INTERVAL_SECONDS: '10', AIIT_PROACTIVE_DIAGNOSTIC_SBUS: 'sbu-tech-001',
    WEB_API_PROXY_TOKEN: apiToken, WEB_PROXY_TOKEN: webToken, MAIL_PROVIDER: 'disabled', TERMINAL_SIGNING_SECRET: secret(),
  };
  for (const change of [{ STORAGE_MODE: 'json' }, { AUTH_MODE: 'dev_oidc' }, { MAIL_PROVIDER: 'mock' },
    { MAIL_PROVIDER: 'smtp' }, { OIDC_ISSUER_URL: issuer.issuer.replace('https:', 'http:') },
    { WEB_API_PROXY_TOKEN: webToken }, { OIDC_ALLOW_INSECURE_LOOPBACK: 'true' }, { AIIT_HIGH_SEVERITY_REPAIR_ALLOWLIST: 'test' }, { NODE_TLS_REJECT_UNAUTHORIZED: '0' }, { AIIT_GEMINI_ENABLED: '1' }]) {
    assert.throws(() => storageMode({ ...env, ...change }));
  }
  for (const mutate of [(url: URL) => { url.password = ''; },
    (url: URL) => { url.password = secret(); },
    (url: URL) => { url.hostname = '127.0.0.1'; },
    (url: URL) => { url.searchParams.set('sslcert', cert.caFile); },
    (url: URL) => { url.searchParams.set('sslaccept', 'accept_invalid_certs'); },
    (url: URL) => { url.searchParams.append('host', '/tmp'); }]) {
    const url = new URL(connection);
    mutate(url);
    await assert.rejects(connectPostgres({ ...env, DATABASE_URL: url.href }));
  }
  await assert.rejects(connectPostgres({ ...env, DATABASE_URL: owner.href }), /PRODUCTION_DATABASE_ROLE_OR_TLS_DENIED/);
  const client = await connectPostgres(env);
  t.after(() => client.$disconnect());
  await assert.rejects(client.$executeRaw`CREATE TABLE runtime_must_not_create (id integer)`);
  await assert.rejects(client.$executeRaw`DELETE FROM "AuditLog" WHERE false`);
  await assert.rejects(client.$executeRaw`UPDATE "_prisma_migrations" SET finished_at = NULL WHERE false`);
  const fixture = runtimeFixture();
  fixture.users.forEach((user: { oidcIssuer?: string; oidcSubject?: string }, index: number) => {
    user.oidcIssuer = issuer.issuer;
    user.oidcSubject = 'production-fixture-' + index;
  });
  const seed = new PrismaClient({ datasourceUrl: owner.href });
  try { await importJsonSnapshot(seed, fixture); }
  finally { await seed.$disconnect(); }

  async function start(entry: string, marker: string, vars: Record<string, string> = {}) {
    const processHandle = spawn(process.execPath, [entry], { env: { ...env, ...vars }, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    for (const stream of [processHandle.stdout, processHandle.stderr]) stream.on('data', data => { output += data.toString(); });
    t.after(() => { if (processHandle.exitCode === null) processHandle.kill('SIGTERM'); });
    for (let i = 0; i < 200 && !output.includes(marker) && processHandle.exitCode === null; i++) await delay(50);
    assert.ok(output.includes(marker), output);
    return { processHandle, get output() { return output; } };
  }
  async function stop(child: Awaited<ReturnType<typeof start>>) {
    const exit = once(child.processHandle, 'exit', { signal: AbortSignal.timeout(8000) });
    child.processHandle.kill('SIGTERM');
    assert.deepEqual(await exit, [0, null]);
  }
  const availablePort = async () => {
    const server = http.createServer();
    const port = await listenOnLoopback(server);
    await new Promise<void>(resolve => server.close(() => resolve()));
    return port;
  };
  const rejectedApi = await start('apps/api/src/main.ts', 'API_STARTUP_FAILED', { NODE_EXTRA_CA_CERTS: '', API_PORT: '0' });
  assert.doesNotMatch(rejectedApi.output, /SERVER_LISTENING/);
  if (rejectedApi.processHandle.exitCode === null) await once(rejectedApi.processHandle, 'exit');
  assert.equal(rejectedApi.processHandle.exitCode, 1);
  const api = await start('apps/api/src/main.ts', 'SERVER_LISTENING', { API_PORT: '0' });
  const apiPort = JSON.parse(api.output.split('\n').find(line => line.includes('SERVER_LISTENING'))!).port;
  webPort = await availablePort();
  const web = await start('apps/web/src/server.ts', 'WEB_SERVER_LISTENING', {
    WEB_PORT: String(webPort), NEXT_PUBLIC_API_URL: 'http://127.0.0.1:' + apiPort,
  });
  const worker = await start('apps/worker/src/main.ts', 'WORKER_READY');
  assert.match(worker.output, /external-mail-disabled/);
  const duplicate = await start('apps/worker/src/main.ts', 'PRODUCTION_PROCESS_LOCK_UNAVAILABLE');
  if (duplicate.processHandle.exitCode === null) assert.deepEqual(await once(duplicate.processHandle, 'exit'), [1, null]);
  else assert.equal(duplicate.processHandle.exitCode, 1);

  const request = (address: string, options: https.RequestOptions = {}, body?: string) =>
    new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>((resolve, reject) => {
      const req = https.request(address, { ca: cert.cert, ...options }, res => {
        const chunks: Buffer[] = [];
        res.on('data', data => chunks.push(data));
        res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks).toString() }));
        res.on('error', reject);
      });
      req.on('error', reject);
      req.setTimeout(6000, () => req.destroy(new Error('HTTPS_REQUEST_TIMEOUT')));
      req.end(body);
    });
  assert.equal((await fetch(`http://127.0.0.1:${apiPort}/api/ready`)).status, 403);
  assert.equal((await fetch(`http://127.0.0.1:${webPort}/app`)).status, 403);
  await assert.rejects(request(origin + '/app', { ca: undefined }));
  const landing = await request(origin + '/app');
  assert.equal(landing.status, 200);
  assert.ok(landing.headers['strict-transport-security']);
  assert.ok(landing.headers['content-security-policy']);
  const readiness = () => request(origin + '/api/ready');
  assert.equal((await readiness()).status, 200);
  assert.equal((await request(origin + '/api/auth/identities')).status, 503);
  const developmentLogin = await request(origin + '/api/auth/login', {
    method: 'POST', headers: { origin, 'content-type': 'application/json' },
  }, JSON.stringify({ email: 'employee@example.test' }));
  assert.equal(developmentLogin.status, 503);
  assert.equal(JSON.parse(developmentLogin.body).error.code, 'IDENTITY_PROVIDER_NOT_CONFIGURED');

  const signIn = async (index: number, rejected = false) => {
    issuer.setSubject('production-fixture-' + index);
    const login = await request(origin + '/api/auth/oidc/login', { headers: { 'x-forwarded-for': '203.0.113.42' } });
    assert.equal(login.status, 302);
    assert.ok(login.headers.location?.startsWith(issuer.issuer));
    const flow = login.headers['set-cookie']![0];
    assert.match(flow, /; Secure/i);
    const auth = await request(login.headers.location!);
    assert.ok(auth.headers.location?.startsWith(origin));
    const callback = await request(auth.headers.location!, { headers: { cookie: flow.split(';')[0] } });
    if (rejected) {
      assert.equal(callback.status, 400);
      assert.ok(!callback.headers['set-cookie']?.some(value => value.startsWith('itsupport_session=')));
      return undefined;
    }
    assert.equal(callback.status, 303);
    const cookie = callback.headers['set-cookie']!.find(value => value.startsWith('itsupport_session='))!;
    assert.match(cookie, /; Secure/i);
    assert.match(cookie, /; HttpOnly/i);
    const session = cookie.split(';')[0];
    const me = await request(origin + '/api/auth/me', { headers: { cookie: session } });
    assert.equal(me.status, 200);
    return { session, info: JSON.parse(me.body) };
  };
  for (const mode of ['bad-signature', 'wrong-audience', 'expired', 'wrong-nonce']) {
    issuer.setMode(mode);
    await signIn(0, true);
  }
  issuer.setMode('valid');
  const employee = await signIn(0);
  const it = await signIn(3);
  const cto = await signIn(4);
  assert.ok(employee && it && cto);
  assert.equal(employee.info.user.roleName, 'EMPLOYEE');
  assert.equal(it.info.user.roleName, 'IT_ADMIN');
  assert.equal(cto.info.user.roleName, 'CTO');
  const browserHeaders = (actor: typeof employee) => ({
    cookie: actor.session, origin, 'x-csrf-token': actor.info.csrfToken, 'content-type': 'application/json',
  });
  for (const route of ['/api/reports/summary', '/api/approvals', '/api/sla/status', '/api/assets']) {
    assert.equal((await request(origin + route, { headers: browserHeaders(cto) })).status, 200);
  }
  const post = (route: string, body: unknown, headers: Record<string, string>) =>
    request(origin + route, { method: 'POST', headers }, JSON.stringify(body));
  const enrollment = await post('/api/terminal/devices/enrollment-tokens', {
    expectedHostname: 'AIIT-PROFILE-FIXTURE', platform: 'windows',
    sbuId: employee.info.user.sbuId, assignedUserId: employee.info.user.id,
  }, browserHeaders(it));
  assert.equal(enrollment.status, 201, enrollment.body);
  const stateFilePath = path.join(extra, 'agent.json');
  const agent = await DeviceAgentClient.enroll({
    apiBaseUrl: origin, enrollmentToken: JSON.parse(enrollment.body).enrollmentToken,
    hostname: 'AIIT-PROFILE-FIXTURE', platform: 'windows', stateFilePath, tlsOptions: { caCertPem: cert.cert.toString() },
  });
  const deviceId = agent.getIdentity().deviceId;
  const scheduled = await post('/api/terminal/executions', {
    deviceId, commandId: WINDOWS_AGENT_HEALTH, commandVersion: '1.0.0',
    executionMode: 'MODE_B_IT_CONTROLLED', parameters: {}, idempotencyKey: 'production-fixture-agent-health',
  }, browserHeaders(it));
  assert.equal(scheduled.status, 201, scheduled.body);
  const diagnostic = JSON.parse(scheduled.body).job;
  assert.equal((await agent.pollOnce()).executedJobId, diagnostic.id);
  const result = await client.terminalExecutionJob.findUniqueOrThrow({ where: { id: diagnostic.id } });
  assert.equal(result.status, 'SUCCEEDED');
  assert.match(JSON.stringify(result.verification), /"storageEvidenceSeal":"[a-f0-9]{64}"/);
  const creds = loadAgentCredentialsFile(stateFilePath);
  const agentHeaders = { 'content-type': 'application/json', 'x-agent-device-id': deviceId,
    'x-agent-credential-id': creds.credentialId, 'x-agent-secret': creds.credentialSecret };
  const lowSample = () => post('/api/terminal/agent/heartbeat', { healthSample: { at: Date.now(), freePercent: 2 } }, agentHeaders);
  assert.equal((await lowSample()).status, 200);
  await delay(9100);
  const incident = await lowSample();
  assert.equal(incident.status, 200);
  assert.equal(JSON.parse(incident.body).desktopAlerts.length, 1);
  assert.equal(await client.auditLog.count({ where: { action: 'ENDPOINT_STORAGE_INCIDENT_OPENED', resourceId: deviceId } }), 1);
  assert.equal(await client.terminalExecutionJob.count({ where: { deviceId, commandId: WINDOWS_STORAGE } }), 1);
  const baseline = await client.ticket.count();
  const headers = browserHeaders(employee);
  const submitted = await request(origin + '/api/tickets', { method: 'POST', headers }, JSON.stringify({
    title: 'Production profile fixture request', description: 'Synthetic isolated Outlook setup request',
    serviceCategoryId: 'cat-outlook-config', customFormPayload: { osPlatform: 'macOS' },
  }));
  assert.equal(submitted.status, 201, submitted.body);
  const ticket = JSON.parse(submitted.body).ticket;
  const portalNotice = await client.notification.findFirst({ where: { ticketId: ticket.id, recipientId: employee.info.user.id } });
  assert.equal(portalNotice?.channel, 'IN_APP_ONLY');
  assert.equal(await client.notificationJob.count({ where: { notification: { ticketId: ticket.id } } }), 0);
  const notifications = await request(origin + '/api/notifications', { headers });
  assert.equal(notifications.status, 200);
  assert.ok(notifications.body.includes(portalNotice!.id));
  await client.ticket.update({ where: { id: ticket.id }, data: {
    status: 'ASSIGNED_TO_IT', slaResolutionDueAt: new Date(Date.now() - 1000),
  } });
  for (let i = 0; i < 15 && !await client.slaJob.count({ where: { ticketId: ticket.id } }); i++) await delay(150);
  assert.equal(await client.slaJob.count({ where: { ticketId: ticket.id, state: 'COMPLETED' } }), 1);
  assert.equal(await client.notificationJob.count({ where: { notification: { ticketId: ticket.id } } }), 0);
  stopDb();
  assert.equal((await readiness()).status, 503);
  await delay(1500);
  assert.match(worker.output, /WORKER_UNAVAILABLE/);
  startDb();
  await client.$disconnect();
  for (let i = 0; i < 20 && worker.output.match(/WORKER_READY/g)?.length !== 2; i++) await delay(200);
  assert.equal(worker.output.match(/WORKER_READY/g)?.length, 2);
  for (let i = 0; i < 12 && (await readiness()).status !== 200; i++) await delay(300);
  assert.equal((await readiness()).status, 200);
  assert.equal(await client.ticket.count(), baseline + 1);
  assert.equal((await request(origin + '/api/auth/me', { headers: { cookie: employee.session } })).status, 200);
  const logout = await request(origin + '/api/auth/logout', { method: 'POST', headers });
  assert.equal(logout.status, 200);
  assert.equal((await request(origin + '/api/auth/me', { headers })).status, 401);
  for (const component of [worker, web, api]) await stop(component);
  const service = path.join(extra, 'backup-services');
  const serviceEntry = (name: string, db: string) => `[${name}]
host=localhost
port=${cluster.port}
dbname=${db}
user=aiit_migration
sslmode=verify-full
sslrootcert=${ca}
password=${migrationPassword}
`;
  writeFileSync(service, serviceEntry('source', 'aiit_test_production') + serviceEntry('restore', 'aiit_test_production_restore'), { mode: 0o600 });
  const execPg = (command: string, args: string[]) => execFileSync(path.join(postgresBinaries()!, command), args, {
    env: { PATH: process.env.PATH, LC_ALL: 'C', PGSERVICEFILE: service, PGHOST: '127.0.0.1', PGPORT: String(cluster.port) },
    stdio: 'pipe',
  });
  const backup = path.join(extra, 'qualified.dump');
  const dumpStart = performance.now();
  execPg('pg_dump', ['--dbname', 'service=source', '--format=custom', '--no-owner', '--no-privileges', '--file', backup]);
  chmodSync(backup, 0o600);
  assert.match(execPg('pg_restore', ['--list', backup]).toString(), /TABLE DATA public Ticket/);
  const dumpMs = Math.round(performance.now() - dumpStart);
  cluster.sql('CREATE DATABASE aiit_test_production_restore OWNER aiit_migration');
  const restoreStart = performance.now();
  execPg('pg_restore', ['--dbname', 'service=restore', '--exit-on-error', '--single-transaction', '--no-owner', '--no-privileges', backup]);
  const restoreMs = Math.round(performance.now() - restoreStart);
  for (const table of ['_prisma_migrations', 'User', 'SBU', 'Ticket', 'Approval', 'Notification', 'AuditLog', 'ManagedDevice', 'TerminalExecutionJob']) {
    const snapshot = `SELECT md5(string_agg(md5(to_jsonb(row)::text), '' ORDER BY md5(to_jsonb(row)::text))) FROM "${table}" AS row`;
    assert.equal(cluster.sql(snapshot, 'aiit_test_production'), cluster.sql(snapshot, 'aiit_test_production_restore'));
  }
  t.diagnostic(`PRODUCTION_PROFILE_RECOVERY dumpAndCatalogMs=${dumpMs} separateRestoreMs=${restoreMs} nineTableDigestsMatched=true`);
  await client.$disconnect();
  const rotated = secret();
  cluster.sql(`ALTER ROLE aiit_app PASSWORD '${rotated}'`);
  const rotateStart = performance.now();
  openssl('req', '-new', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=localhost', '-keyout', dbKey, '-out', csr);
  chmodSync(dbKey, 0o600);
  openssl('x509', '-req', '-in', csr, '-CA', ca, '-CAkey', caKey, '-set_serial', '3', '-days', '1', '-extfile', extensions, '-out', dbCert);
  stopDb();
  startDb();
  await assert.rejects(connectPostgres(env), /POSTGRES_UNAVAILABLE_OR_SCHEMA_NOT_READY/);
  const rotatedUrl = database('aiit_app', rotated).href;
  const restartedWorker = await start('apps/worker/src/main.ts', 'WORKER_READY', { DATABASE_URL: rotatedUrl });
  await stop(restartedWorker);
  const rotatedApi = await start('apps/api/src/main.ts', 'SERVER_LISTENING', { DATABASE_URL: rotatedUrl, API_PORT: String(apiPort) });
  const restartedWeb = await start('apps/web/src/server.ts', 'WEB_SERVER_LISTENING', {
    WEB_PORT: String(webPort), NEXT_PUBLIC_API_URL: 'http://127.0.0.1:' + apiPort,
  });
  assert.equal((await readiness()).status, 200);
  for (const component of [restartedWeb, rotatedApi]) await stop(component);
  t.diagnostic(`PRODUCTION_PROFILE_ROTATION oldCredentialRejected=true renewedLeafAndKey=true servicesRestarted=true elapsedMs=${Math.round(performance.now() - rotateStart)}`);
});
