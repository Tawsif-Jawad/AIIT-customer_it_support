/**
 * TC-3R.1 native Ubuntu acceptance (mocked Gemini reasoning, genuine guest execution).
 *
 * Preconditions (operator): the isolated TC-2R guest was restored to its `ready` snapshot and started,
 * the console is logged in, and the agent-only TLS relay forwards 127.0.0.1:4443 to the API port
 * (AIIT_TC3R1_PORT, default 44010, matching AIIT_TC2R_UPSTREAM_PORT on the relay).
 * This script starts a disposable PostgreSQL AIIT API on that loopback port with the MOCKED_GEMINI
 * runtime provider, enrolls the guest through its console, runs Scenarios A, B+H, C and J, writes
 * sanitized evidence lines, then revokes the guest identity. No external provider is contacted.
 *
 *   NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock node scripts/terminal-integration/tc3r1-ubuntu-acceptance.ts EVIDENCE.jsonl
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { connectPostgres, createPostgresApiServer } from '../../apps/api/src/postgres-runtime.ts';
import { DeviceAgentClient } from '../../apps/worker/src/device-agent.ts';
import { importJsonSnapshot } from '../json-import.ts';
import { createGeminiDecisionProvider, decisionFixture, mockGeminiFetcher, type DecisionRequest, type MockReply } from '../../apps/api/src/troubleshooting-provider.ts';
import { disposablePostgres, runtimeFixture } from '../../tests/support/disposable-postgres.ts';

if (process.env.NODE_ENV !== 'test' || process.env.MAIL_PROVIDER !== 'mock') throw new Error('FIXTURE_ENVIRONMENT_REQUIRED');
const evidence = process.argv[2];
if (!evidence) throw new Error('Usage: tc3r1-ubuntu-acceptance.ts EVIDENCE.jsonl');
const vm = process.env.AIIT_TC2R_UBUNTU_DIR ?? path.join(os.homedir(), 'Library/Application Support/AIIT/TC2R/ubuntu');
const model = 'gemini-3.5-flash-lite';
const record = (row: Record<string, unknown>) => fs.appendFileSync(evidence, JSON.stringify({ at: new Date().toISOString(), ...row }) + '\n');

const diagnose = (runbookRef: string, parameters: { name: string; value: string }[] = []): MockReply => ({ decision: decisionFixture('INTAKE', {
  action: 'RUN_DIAGNOSTIC', runbookRef, parameters, escalationReason: null }) });
function script(request: DecisionRequest): MockReply {
  const title = request.ticket.title;
  if (request.stage === 'INTAKE') {
    if (/refused/i.test(title)) return diagnose('diag.network.approved_destination_check@1.0.0', [{ name: 'destination', value: '127.0.0.1' }, { name: 'port', value: '42078' }]);
    if (/disk/i.test(title)) return diagnose('diag.system.disk_storage@1.0.0');
    return diagnose('diag.network.dns_resolution@1.0.0', [{ name: 'queryHost', value: 'localhost' }]);
  }
  if (/disk/i.test(title) && request.history.length === 1) {
    return { decision: decisionFixture('INTERPRET', { action: 'PROPOSE_REPAIR', runbookRef: 'repair.system.cleanup_approved_temp@1.0.0',
      parameters: [{ name: 'tempScope', value: 'aiit-agent-cache' }], verificationRequired: true, escalationReason: null,
      interpretation: { outcome: 'FAULT_CONFIRMED', evidenceSummary: 'Storage pressure; approved AIIT cache is the cleanup target.' },
      employeeExplanation: 'AIIT can clear the temporary AIIT cache after IT approves it.' }) };
  }
  return { decision: decisionFixture('INTERPRET', { interpretation: { outcome: request.evidence?.status === 'SUCCEEDED' ? 'HEALTHY' : 'FAULT_CONFIRMED',
    evidenceSummary: 'Fixture interpretation of the device result.' } }) };
}

let marker = 0;
async function guestCheck(condition: string) {
  const tag = `TC3R1_CHECK_${process.pid}_${++marker}`;
  execFileSync('python3', [path.join(vm, 'console-run.py'), vm, 'command', `if ${condition}; then echo ${tag}_TRUE; else echo ${tag}_FALSE; fi`]);
  for (let i = 0; i < 30; i++) {
    const log = fs.readFileSync(path.join(vm, 'serial.log'), 'utf8');
    if (log.includes(`${tag}_TRUE\r`) || log.includes(`${tag}_TRUE\n`)) return true;
    if (log.includes(`${tag}_FALSE\r`) || log.includes(`${tag}_FALSE\n`)) return false;
    await sleep(200);
  }
  throw new Error('GUEST_CHECK_TIMEOUT');
}

const cluster = await disposablePostgres();
const client = await connectPostgres({ NODE_ENV: 'test', AUTH_MODE: 'dev_oidc', MAIL_PROVIDER: 'mock', STORAGE_MODE: 'postgres', DATABASE_URL: cluster.url });
let macAgent: DeviceAgentClient | undefined;
try {
  await importJsonSnapshot(client, runtimeFixture());
  const provider = createGeminiDecisionProvider({ mode: 'MOCKED_GEMINI', model, apiKey: 'fixture', maxRequests: 40, fictionalFixtures: true, fetcher: mockGeminiFetcher(model, script) });
  const app = await createPostgresApiServer(client, undefined, undefined, undefined, false, provider);
  const port = Number(process.env.AIIT_TC3R1_PORT || 44010);
  await new Promise<void>(resolve => app.server.listen(port, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${port}`;
  const call = async (token: string | null, route: string, body?: unknown) => {
    const res = await fetch(base + route, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: await res.json() as Record<string, any> };
  };
  const login = async (email: string) => (await call(null, '/api/auth/login', { email })).data.token as string;
  const it = await login('it@example.test');
  const employee = await login('employee@example.test');
  const second = await login('second-employee@example.test');
  const users = await client.user.findMany({ where: { email: { in: ['employee@example.test', 'second-employee@example.test'] } } });
  const owner = users.find(row => row.email === 'employee@example.test')!;
  const other = users.find(row => row.email === 'second-employee@example.test')!;

  const issued = await call(it, '/api/terminal/devices/enrollment-tokens', { expectedHostname: 'tc2r-ubuntu24', platform: 'linux', sbuId: owner.sbuId, assignedUserId: owner.id });
  assert.equal(issued.status, 201);
  fs.writeFileSync(path.join(vm, 'enrollment-token'), issued.data.enrollmentToken, { mode: 0o600 });
  execFileSync('python3', [path.join(vm, 'enroll-console.py'), vm]);
  let ubuntu: Record<string, any> | undefined;
  for (let i = 0; i < 40 && !ubuntu; i++) {
    ubuntu = (await call(it, '/api/terminal/devices')).data.items.find((row: any) => row.hostname === 'tc2r-ubuntu24' && row.status === 'ONLINE');
    if (!ubuntu) await sleep(500);
  }
  assert.ok(ubuntu, 'Ubuntu guest agent enrolled over the relay');
  record({ step: 'enrolled', platform: ubuntu.platform, osVersion: ubuntu.osVersion, deviceAlias: 'tc2r-ubuntu24' });

  const ticket = async (token: string, title: string, description: string) => {
    const res = await call(token, '/api/tickets', { serviceCategoryId: 'cat-internet-conn', title, description, severity: 'LOW',
      customFormPayload: { connectionType: 'Corporate Wi-Fi', floorLocation: 'Fixture' } });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    return res.data.ticket.id as string;
  };
  const session = async (id: string) => (await call(it, `/api/terminal/ai/sessions/${id}`)).data.session;
  const waitState = async (id: string, states: string[]) => {
    for (let i = 0; i < 80; i++) {
      const current = await session(id);
      if (states.includes(current?.state)) return current;
      await sleep(300);
    }
    throw new Error(`SESSION_STATE_TIMEOUT ${states.join('|')} last=${(await session(id))?.state}`);
  };
  const job = async (jobId: string) => (await call(it, `/api/terminal/executions/${jobId}`)).data.job;

  // Scenario A: DNS diagnostic on the Ubuntu guest.
  const a = await ticket(employee, 'Websites fail to load by name', 'Name lookups fail on my workstation.');
  const sa = await waitState(a, ['ESCALATED', 'REVIEW_REQUIRED', 'FAILED']);
  const ja = await job(sa.jobs[0].jobId);
  assert.equal(ja.status, 'SUCCEEDED');
  assert.equal(ja.deviceId, ubuntu.id);
  assert.match(ja.stdoutPreview, /localhost/);
  record({ scenario: 'A', reasoning: 'MOCKED_GEMINI', execution: 'GENUINE_UBUNTU', commandId: ja.commandId, status: ja.status, exitCode: ja.exitCode,
    outputMarker: 'localhost', sessionState: sa.state, modelRequests: sa.modelRequestCount, interpretation: sa.lastInterpretation?.outcome });

  // Scenarios B and H: approval-gated cleanup of the guest's disposable fixture.
  const b = await ticket(employee, 'Low disk warning after import', 'Scratch storage warning after the import rehearsal.');
  const sb = await waitState(b, ['APPROVAL_REQUIRED', 'ESCALATED']);
  assert.equal(sb.state, 'APPROVAL_REQUIRED');
  await sleep(1500);
  const repairJob = await job(sb.activeJobId);
  assert.equal(repairJob.status, 'AWAITING_APPROVAL');
  const presentBefore = await guestCheck('test -f "$HOME/tc2r-tmp/aiit-agent-cache/disposable.txt"');
  assert.equal(presentBefore, true, 'fixture unchanged before approval');
  const approval = (await call(it, '/api/approvals')).data.items.find((row: any) => row.id === repairJob.approvalId);
  const decided = await call(it, `/api/approvals/${approval.id}/decide`, { decision: 'APPROVED', decisionNotes: 'TC-3R.1 isolated Ubuntu fixture reviewed',
    actionParams: approval.actionParams, expectedVersion: approval.expectedVersion });
  assert.equal(decided.status, 200);
  const sbDone = await waitState(b, ['EMPLOYEE_CONFIRMATION_PENDING', 'ESCALATED', 'REVIEW_REQUIRED']);
  assert.equal(sbDone.state, 'EMPLOYEE_CONFIRMATION_PENDING');
  const removed = !(await guestCheck('test -e "$HOME/tc2r-tmp/aiit-agent-cache/disposable.txt"'));
  assert.equal(removed, true, 'fixture removed on the guest');
  const verifier = await job(sbDone.jobs.find((row: any) => row.role === 'VERIFICATION').jobId);
  const confirmed = await call(employee, `/api/tickets/${b}/transition`, { status: 'CLOSED', notes: 'Works now' });
  assert.equal(confirmed.status, 200);
  const sbFinal = await session(b);
  assert.equal(sbFinal.state, 'RESOLVED');
  record({ scenario: 'B+H', reasoning: 'MOCKED_GEMINI', execution: 'GENUINE_UBUNTU', approvalHeld: true, fixturePresentBeforeApproval: presentBefore,
    repairStatus: (await job(repairJob.id)).status, fixtureRemoved: removed, independentVerifier: verifier.commandId, verifierStatus: verifier.status,
    sessionState: sbFinal.state, ticketStatus: 'CLOSED' });

  // Scenario C: refused TCP connection on the guest.
  const c = await ticket(employee, 'Local service connection refused', 'The approved local service refuses connections.');
  const sc = await waitState(c, ['ESCALATED', 'REVIEW_REQUIRED']);
  const jc = await job(sc.jobs[0].jobId);
  assert.equal(jc.status, 'FAILED');
  assert.match(jc.stderrPreview, /ECONNREFUSED/);
  const ticketC = (await call(it, `/api/tickets/${c}`)).data.ticket;
  assert.notEqual(ticketC.status, 'RESOLVED_PENDING_CONFIRMATION');
  record({ scenario: 'C', reasoning: 'MOCKED_GEMINI', execution: 'GENUINE_UBUNTU', commandId: jc.commandId, status: jc.status, exitCode: jc.exitCode,
    interpretation: sc.lastInterpretation?.outcome, ticketStatus: ticketC.status });

  // Scenario J: concurrent Ubuntu and macOS sessions through the same application.
  const macToken = await call(it, '/api/terminal/devices/enrollment-tokens', { expectedHostname: 'tc3r1-host-mac.local', platform: 'macos', sbuId: other.sbuId, assignedUserId: other.id });
  macAgent = await DeviceAgentClient.enroll({ apiBaseUrl: base, enrollmentToken: macToken.data.enrollmentToken, hostname: 'tc3r1-host-mac.local', platform: 'macos',
    tempRootDir: fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-tc3r1-j-')) });
  const [ju, jm] = await Promise.all([
    ticket(employee, 'Websites fail to load by name', 'Name lookups fail on my workstation.'),
    ticket(second, 'Websites fail to load by name', 'Name lookups fail on my laptop.'),
  ]);
  const poller = (async () => { for (let i = 0; i < 20; i++) { await macAgent!.pollOnce(); await sleep(250); } })();
  const [su, sm] = await Promise.all([waitState(ju, ['ESCALATED', 'REVIEW_REQUIRED']), waitState(jm, ['ESCALATED', 'REVIEW_REQUIRED'])]);
  await poller;
  const [jobU, jobM] = await Promise.all([job(su.jobs[0].jobId), job(sm.jobs[0].jobId)]);
  assert.equal(jobU.deviceId, ubuntu.id);
  assert.equal(jobM.deviceId, macAgent.getIdentity().deviceId);
  assert.notEqual(su.sessionId, sm.sessionId);
  assert.equal(su.jobs.length, 1);
  assert.equal(sm.jobs.length, 1);
  record({ scenario: 'J', reasoning: 'MOCKED_GEMINI', execution: 'GENUINE_UBUNTU+GENUINE_MACOS', ubuntu: { commandId: jobU.commandId, status: jobU.status },
    macos: { commandId: jobM.commandId, status: jobM.status }, independentSessions: true, jobsPerSession: [su.jobs.length, sm.jobs.length] });

  // Handoff: revoke both fixture identities.
  for (const device of [ubuntu.id, macAgent.getIdentity().deviceId]) {
    assert.equal((await call(it, `/api/terminal/devices/${device}/revoke`, { reason: 'TC-3R.1 fixture complete' })).status, 200);
  }
  record({ step: 'revoked', devices: 2 });
  await new Promise<void>(resolve => app.server.close(() => resolve()));
} finally {
  await client.$disconnect();
  cluster.close();
  fs.rmSync(path.join(vm, 'enrollment-token'), { force: true });
}
