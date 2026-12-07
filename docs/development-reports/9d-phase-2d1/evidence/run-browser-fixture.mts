/*
 * Phase 2D.1 browser fixture. Disposable in-process AIIT (JSON store in a mkdtemp directory) and a disposable
 * in-process agent whose cache is a mkdtemp directory. Nothing touches the lab, shared services or real data.
 *
 * Fixture-only measures, never used against a real endpoint:
 * - repair.system.cleanup_approved_temp@1.2.0 is activated in this process only;
 * - the organization allowlist permits it on HIGH-severity incidents in this process only;
 * - a HIGH-severity incident (as produced by Phase 2C.2) is planted on the disposable device;
 * - lstat/fstat ctime of two disposable entry files is shifted by 48 h so the 24 h age rule can be exercised;
 * - the requester and approver are seeded disposable test identities. Their decisions are not human approvals.
 *
 * Run from the project root: TMPDIR=/tmp NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock node docs/development-reports/9d-phase-2d1/evidence/run-browser-fixture.mts <outDir>
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, expect } from '@playwright/test';
import { createApiServer } from '../../../../apps/api/src/app.ts';
import { createWebServer } from '../../../../apps/web/src/server.ts';
import { DeviceAgentClient } from '../../../../apps/worker/src/device-agent.ts';
import { getRegistryCommand } from '../../../../packages/shared/src/index.ts';

const out = path.resolve(process.argv[2] ?? 'browser-fixture-output');
fs.mkdirSync(out, { recursive: true });
process.env.AIIT_HIGH_SEVERITY_REPAIR_ALLOWLIST = 'repair.system.cleanup_approved_temp@1.2.0';
process.env.AIIT_PROACTIVE_DIAGNOSTIC_SBUS = 'sbu-tech-001';
process.env.AIIT_ENDPOINT_HEALTH = '1';
getRegistryCommand('repair.system.cleanup_approved_temp', '1.2.0')!.enabled = true;

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-2d1-browser-')));
const root = path.join(dir, 'agent-tmp');
fs.mkdirSync(path.join(root, 'aiit-agent-cache'), { recursive: true, mode: 0o700 });
for (const name of ['entry-000.bin', 'entry-001.bin']) fs.writeFileSync(path.join(root, 'aiit-agent-cache', name), Buffer.alloc(300_000, 7));
fs.writeFileSync(path.join(root, 'aiit-agent-cache', 'entry-002.bin'), Buffer.alloc(1000, 1)); // stays recent: must survive
fs.writeFileSync(path.join(dir, 'employee-document.txt'), 'protected sentinel');

const realLstat = fs.lstatSync;
let shiftCtime = false;
(fs as { lstatSync: unknown }).lstatSync = (target: fs.PathLike, options?: fs.StatSyncOptions) => {
  const st = realLstat(target, options as never) as fs.BigIntStats | fs.Stats;
  if (!shiftCtime || !/entry-00[01]\.bin$/.test(String(target))) return st;
  const shifted = Object.create(Object.getPrototypeOf(st), Object.getOwnPropertyDescriptors(st));
  shifted.ctimeMs = typeof st.ctimeMs === 'bigint' ? st.ctimeMs - 172_800_000n : st.ctimeMs - 172_800_000;
  return shifted;
};

const agedInodes = new Set(['entry-000.bin', 'entry-001.bin'].map(name => String(realLstat(path.join(root, 'aiit-agent-cache', name)).ino)));
const realFstat = fs.fstatSync;
(fs as { fstatSync: unknown }).fstatSync = (fd: number, options?: fs.StatOptions) => {
  const st = realFstat(fd, options as never) as fs.BigIntStats | fs.Stats;
  if (!shiftCtime || !agedInodes.has(String(st.ino))) return st;
  const shifted = Object.create(Object.getPrototypeOf(st), Object.getOwnPropertyDescriptors(st));
  shifted.ctimeMs = typeof st.ctimeMs === 'bigint' ? st.ctimeMs - 172_800_000n : st.ctimeMs - 172_800_000;
  return shifted;
};

const app = createApiServer(path.join(dir, 'db.json'));
const seeded = app.store.getState().users.find(u => u.email === 'it@example.test')!;
const fixtureUser = (id: string, email: string, roleName: 'IT_ADMIN' | 'CTO') => ({ ...seeded, id, email, roleName,
  displayName: `Fixture ${roleName} (${id})`, oidcSubject: 'fixture-' + id, sbuId: 'sbu-tech-001', sbuCode: 'SBU-TECH',
  roleId: roleName === 'CTO' ? 'role-cto' : 'role-it-admin' });
app.store.getState().users.push(fixtureUser('fixture-it-requester', 'it-requester@example.test', 'IT_ADMIN'),
  fixtureUser('fixture-cto-approver', 'cto-approver@example.test', 'CTO'));
app.store.persist();
await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve));
const apiUrl = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
const web = createWebServer(apiUrl);
await new Promise<void>(resolve => web.listen(0, '127.0.0.1', resolve));
const webUrl = `http://127.0.0.1:${(web.address() as { port: number }).port}`;

const login = async (email: string) => (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email } })).data.token as string;
const itToken = await login('it-requester@example.test');
const enroll = await app.inject({ method: 'POST', url: '/api/terminal/devices/enrollment-tokens', token: itToken,
  body: { expectedHostname: 'fixture-ws.local', platform: 'linux', sbuId: 'sbu-tech-001', assignedUserId: 'user-emp-tawsif' } });
const transport = { request: async (method: string, url: string, body?: unknown, headers?: Record<string, string>) => {
  const res = await app.inject({ method, url, body, headers }); return { status: res.status, data: res.data };
} };
const agent = await DeviceAgentClient.enroll({ apiBaseUrl: 'http://127.0.0.1:4000', enrollmentToken: enroll.data.enrollmentToken,
  hostname: 'fixture-ws.local', platform: 'linux', transport, tempRootDir: root });
const deviceId = agent.getIdentity().deviceId;
const incidentId = 'incident-2d1-fixture';
const plant = () => {
  const device = app.store.getState().managedDevices!.find(d => d.id === deviceId)!;
  const existing = device.capabilities.storageHealth;
  device.capabilities = { ...device.capabilities, storageDiagnosticVersion: '1.0.0', diagnosticCategories: ['SYSTEM'], repairCapable: true,
    storageHealth: existing ?? { employeeId: 'user-emp-tawsif', lastSampleAt: Date.now(), receivedAt: Date.now(), freePercent: 0, lowCount: 3,
      incident: { id: incidentId, openedAt: new Date().toISOString(), recoveredAt: null, investigation: { state: 'IT_REQUIRED', jobIds: [],
        candidate: { runbookId: 'repair.system.cleanup_approved_temp', version: '1.0.0', eligibility: 'POLICY_RESTRICTED' },
        findings: [{ mount: '/var/lib/aiit-agent/tmp', usedPercent: 100 }], routedAt: new Date().toISOString(), routing: 'IT_ADMIN',
        recipientId: 'fixture-it-requester' } } } as never };
  app.store.persist();
};
plant();
const poll = async () => { shiftCtime = true; try { return await agent.pollOnce(); } finally { shiftCtime = false; plant(); } };

const record: Record<string, unknown> = {};
const browser = await chromium.launch({ headless: true });
const errors: string[] = [];
async function signIn(email: string) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 1600 } });
  await context.route('**/*', route => ['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.request.post(webUrl + '/api/auth/login', { data: { email } });
  await page.goto(webUrl + '/app');
  await expect(page.locator('#workspace-section')).toBeVisible();
  await page.locator('#tab-btn-notifications').click();
  return page;
}
const panel = (page: import('@playwright/test').Page) => page.locator('section[aria-label="Device health incidents"]');
try {
  // 1. IT requester runs the read-only manifest from the portal, then requests approval for it.
  const it = await signIn('it-requester@example.test');
  await panel(it).getByText('Device health', { exact: true }).first().click();
  it.on('dialog', dialog => dialog.accept('Cache exhaustion confirmed by sealed diagnostics; manifest reviewed.'));
  await Promise.all([it.waitForResponse(/cleanup-manifest/), panel(it).getByRole('button', { name: 'Run read-only manifest' }).click()]);
  record.manifestPoll = await poll();
  await it.reload(); await it.locator('#tab-btn-notifications').click();
  await panel(it).getByText('Device health', { exact: true }).first().click();
  await expect(panel(it)).toContainText('MANIFEST_READY · 2 file(s) · 600,000 bytes');
  await Promise.all([it.waitForResponse(/repair-request/), panel(it).getByRole('button', { name: 'Request approval for this manifest' }).click()]);
  await it.reload(); await it.locator('#tab-btn-notifications').click();
  await panel(it).getByText('Device health', { exact: true }).first().click();
  await expect(panel(it)).toContainText('State: AWAITING_APPROVAL');
  await expect(panel(it)).toContainText('requires CTO');
  await expect(panel(it)).toContainText('Requesters can never approve their own repairs.');
  await expect(panel(it).getByRole('button', { name: 'Approve this exact cleanup' })).toHaveCount(0);
  await it.screenshot({ path: path.join(out, '1-it-requester-awaiting-independent-approval.png'), fullPage: true });
  const job = app.store.getState().terminalExecutionJobs!.find(j => j.commandId === 'repair.system.cleanup_approved_temp')!;
  const selfAttempt = await app.inject({ method: 'POST', url: `/api/approvals/${job.approvalId}/decide`, token: itToken,
    body: { decision: 'APPROVED', decisionNotes: 'self' } });
  record.selfApprovalApi = { status: selfAttempt.status, code: selfAttempt.data.error?.code };

  // 2. Employee sees plain-language status.
  const emp = await signIn('employee@example.test');
  record.employeeBeforeApproval = await emp.locator('#notifications-list, body').first().innerText().then(t => /independent IT approval/.test(t));

  // 3. Independent approver reviews and approves the exact action.
  const cto = await signIn('cto-approver@example.test');
  await panel(cto).getByText('Device health', { exact: true }).first().click();
  await expect(panel(cto)).toContainText('repair.system.cleanup_approved_temp@1.2.0');
  await cto.screenshot({ path: path.join(out, '2-independent-approver-review.png'), fullPage: true });
  cto.on('dialog', dialog => dialog.accept('Reviewed device, incident, manifest digest and limits (fixture approver).'));
  const [decided] = await Promise.all([cto.waitForResponse(/\/decide$/), panel(cto).getByRole('button', { name: 'Approve this exact cleanup' }).click()]);
  record.approverDecision = { status: decided.status(), body: await decided.json() };

  // 4. Agent executes the bounded cleanup; AIIT schedules independent read-only verification.
  for (let i = 0; i < 4; i++) record['poll' + i] = await poll();
  await cto.reload(); await cto.locator('#tab-btn-notifications').click();
  await panel(cto).getByText('Device health', { exact: true }).first().click();
  await cto.screenshot({ path: path.join(out, '3-approver-after-execution-and-verification.png'), fullPage: true });
  const state = app.store.getState();
  const device = state.managedDevices!.find(d => d.id === deviceId)!;
  record.repair = device.capabilities.storageHealth?.incident?.investigation?.repair;
  record.remainingCacheFiles = fs.readdirSync(path.join(root, 'aiit-agent-cache')).sort();
  record.sentinelIntact = fs.readFileSync(path.join(dir, 'employee-document.txt'), 'utf8') === 'protected sentinel';
  record.repairJobs = state.terminalExecutionJobs!.filter(j => j.commandId === 'repair.system.cleanup_approved_temp')
    .map(j => ({ status: j.status, approvalId: j.approvalId, stdout: j.stdoutPreview.trim() }));
  record.audit = state.auditLogs.filter(a => /REPAIR|APPROVAL/.test(a.action)).map(a => ({ action: a.action, actorRole: a.actorRole, details: a.details })).reverse();
  record.notifications = state.notifications.filter(n => n.id.startsWith('repair-')).map(n => ({ recipientId: n.recipientId, subject: n.subject, body: n.body }));
  const empAfter = await signIn('employee@example.test');
  await empAfter.screenshot({ path: path.join(out, '4-employee-after.png'), fullPage: true });
  record.employeeView = (await (await app.inject({ method: 'GET', url: '/api/device-health', token: await login('employee@example.test') })).data).items
    .map((item: { incident?: { repair?: unknown } }) => item.incident?.repair);
  record.pageErrors = errors;
  assert.equal((record.selfApprovalApi as { status: number }).status, 403);
} finally {
  fs.writeFileSync(path.join(out, 'browser-fixture.json'), JSON.stringify(record, null, 1) + '\n');
  await browser.close();
  web.close(); app.server.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(JSON.stringify({ state: (record.repair as { state?: string } | undefined)?.state, remaining: record.remainingCacheFiles, self: record.selfApprovalApi, errors }));
