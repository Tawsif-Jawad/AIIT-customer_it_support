/**
 * Tier 2 server operations (mail & DNS): contracts, hard guards, RBAC and separation of duties, the full
 * dry-run → approve → execute → verify → rollback lifecycle for all four operations, audit, and adapter argument
 * safety with mocked command runners and fetch. Everything runs offline against the built-in lab simulators.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { PrismaClient } from '@prisma/client';
import {
  dnsCriticalReason, infraOperationRequestSchema, ipBanRefusal, manifestDigest, protectedIpList, requiredApproverRole,
  type InfraOperation, type InfraOperationRequest,
} from '../packages/shared/src/infra-runbooks.ts';
import { AdapterRefusal, allowlistedBinary, type CommandRunner } from '../apps/api/src/infra-adapters/types.ts';
import { createMailAdapter, DryRunMailAdapter, PostfixFail2banAdapter } from '../apps/api/src/infra-adapters/mail-adapter.ts';
import { BindDnsAdapter, CloudflareDnsAdapter, createDnsAdapter, DryRunDnsAdapter, parseDigAnswer } from '../apps/api/src/infra-adapters/dns-adapter.ts';
import { InfraOperationsService, MemoryInfraOperationRepository, PostgresInfraOperationRepository } from '../apps/api/src/infra-ops.ts';
import { createServer } from '../apps/api/src/app.ts';
import { EnterpriseDataStore } from '../apps/api/src/store.ts';
import { connectPostgres, createPostgresApiServer } from '../apps/api/src/postgres-runtime.ts';
import { importJsonSnapshot } from '../scripts/json-import.ts';
import { disposablePostgres, postgresBinaries, runtimeFixture } from './support/disposable-postgres.ts';

const parse = (raw: unknown) => infraOperationRequestSchema.parse(raw) as InfraOperationRequest;
const reason = 'Incident INC-42: brute force on SMTP AUTH';

// --- 1. Contracts and hard guards -------------------------------------------------------------------------------

test('typed input: every parameter is validated before any adapter runs', () => {
  const bad = (raw: unknown) => assert.equal(infraOperationRequestSchema.safeParse(raw).success, false, JSON.stringify(raw));
  bad({ kind: 'mail.ip_block_unblock', params: { action: 'block', ip: '203.0.113.9; rm -rf /', jail: 'postfix', reason } });
  bad({ kind: 'mail.ip_block_unblock', params: { action: 'block', ip: '203.0.113.9', jail: 'postfix sasl', reason } });
  bad({ kind: 'mail.ip_block_unblock', params: { action: 'block', ip: '203.0.113.9', jail: '$(id)', reason } });
  bad({ kind: 'mail.ip_block_unblock', params: { action: 'block', ip: '203.0.113.9', jail: 'postfix', reason: 'x' } });
  bad({ kind: 'mail.ip_block_unblock', params: { action: 'block', ip: '203.0.113.9', jail: 'postfix', reason, extra: 1 } });
  bad({ kind: 'mail.stop_spam_sender', params: { senderEmail: 'not-an-email', action: 'hold', reason } });
  bad({ kind: 'mail.selective_queue_clear', params: { reason } });
  bad({ kind: 'mail.selective_queue_clear', params: { matchSender: '*', reason } });
  bad({ kind: 'mail.selective_queue_clear', params: { matchSender: '@spam-burst.net', maxMessages: 5001, reason } });
  bad({ kind: 'dns.remove_record', params: { zone: 'acme-corp.com', recordType: 'A', recordName: 'www.other.com', recordValue: '1.2.3.4', reason, allowCriticalOverride: false } });
  bad({ kind: 'dns.remove_record', params: { zone: 'acme-corp.com', recordType: 'TXT', recordName: 'acme-corp.com', recordValue: 'v=spf1\nsend', reason, allowCriticalOverride: false } });
  bad({ kind: 'dns.remove_record', params: { zone: 'acme-corp.com', recordType: 'A', recordName: 'www.acme-corp.com', recordValue: 'not-an-ip', reason, allowCriticalOverride: false } });
  bad({ kind: 'mail.delete_everything', params: { reason } });
  const clear = parse({ kind: 'mail.selective_queue_clear', params: { matchSender: '@Spam-Burst.net', reason } });
  assert.equal(clear.kind === 'mail.selective_queue_clear' && clear.params.maxMessages, 500);
});

test('IP guard: loopback, RFC1918 infrastructure and AIIT_PROTECTED_IPS can never be banned', () => {
  const protectedIps = protectedIpList('198.51.100.10, 203.0.113.0/28, 2001:db8::/32');
  assert.equal(ipBanRefusal('127.0.0.1', protectedIps), 'LOOPBACK_PROTECTED');
  assert.equal(ipBanRefusal('::1', protectedIps), 'LOOPBACK_PROTECTED');
  assert.equal(ipBanRefusal('::ffff:127.0.0.1', protectedIps), 'LOOPBACK_PROTECTED');
  for (const ip of ['10.0.0.5', '172.16.4.1', '192.168.1.20', '::ffff:10.1.1.1', 'fd00::1']) assert.equal(ipBanRefusal(ip, protectedIps), 'INTERNAL_INFRASTRUCTURE_PROTECTED', ip);
  assert.equal(ipBanRefusal('198.51.100.10', protectedIps), 'PROTECTED_IP');
  assert.equal(ipBanRefusal('203.0.113.7', protectedIps), 'PROTECTED_IP');
  assert.equal(ipBanRefusal('2001:db8::5', protectedIps), 'PROTECTED_IP');
  assert.equal(ipBanRefusal('203.0.113.45', protectedIps), null);
  assert.equal(ipBanRefusal('8.8.4.4', protectedIps), null);
});

test('DNS guard and approver matrix', () => {
  const zone = 'acme-corp.com';
  assert.equal(dnsCriticalReason({ zone, recordType: 'SOA', recordName: zone }, { apex: true, activeMxAtApex: 1 }), 'APEX_SOA_PROTECTED');
  assert.equal(dnsCriticalReason({ zone, recordType: 'NS', recordName: zone }, { apex: true, activeMxAtApex: 1 }), 'APEX_NS_PROTECTED');
  assert.equal(dnsCriticalReason({ zone, recordType: 'MX', recordName: zone }, { apex: true, activeMxAtApex: 1 }), 'LAST_MX_PROTECTED');
  assert.equal(dnsCriticalReason({ zone, recordType: 'MX', recordName: zone }, { apex: true, activeMxAtApex: 2 }), null);
  assert.equal(dnsCriticalReason({ zone, recordType: 'A', recordName: `www.${zone}` }, { apex: false, activeMxAtApex: 1 }), null);

  const role = (raw: unknown, facts = {}) => requiredApproverRole(parse(raw), facts);
  assert.equal(role({ kind: 'mail.ip_block_unblock', params: { action: 'block', ip: '203.0.113.9', jail: 'postfix-sasl', reason } }), 'IT_ADMIN');
  assert.equal(role({ kind: 'mail.ip_block_unblock', params: { action: 'unblock', ip: '203.0.113.9', jail: 'postfix-sasl', reason } }), 'CTO');
  assert.equal(role({ kind: 'mail.ip_block_unblock', params: { action: 'unblock', ip: '203.0.113.9', jail: 'postfix', reason } }), 'IT_ADMIN');
  assert.equal(role({ kind: 'mail.stop_spam_sender', params: { senderEmail: 'a@b.com', action: 'hold', reason } }), 'IT_ADMIN');
  assert.equal(role({ kind: 'mail.selective_queue_clear', params: { matchSender: '@b.com', reason } }), 'IT_ADMIN');
  assert.equal(role({ kind: 'mail.selective_queue_clear', params: { matchSender: '@b.com', maxMessages: 501, reason } }), 'CTO');
  assert.equal(role({ kind: 'mail.selective_queue_clear', params: { matchSender: '@b.com', reason } }, { matchedMessages: 900 }), 'CTO');
  const dns = (recordType: string, recordName: string, recordValue: string) =>
    role({ kind: 'dns.remove_record', params: { zone, recordType, recordName, recordValue, reason, allowCriticalOverride: false } });
  assert.equal(dns('A', `legacy.${zone}`, '93.184.216.40'), 'IT_ADMIN');
  assert.equal(dns('CNAME', `old.${zone}`, `portal.${zone}`), 'IT_ADMIN');
  assert.equal(dns('A', zone, '93.184.216.34'), 'CTO');
  assert.equal(dns('MX', zone, `20 mx2.${zone}`), 'CTO');
  assert.equal(dns('TXT', `_dmarc.${zone}`, 'v=DMARC1; p=none'), 'CTO');
  assert.equal(dns('NS', `sub.${zone}`, `ns1.${zone}`), 'CTO');
});

test('manifest digest is canonical: key order never changes it, any value change does', () => {
  assert.equal(manifestDigest({ a: 1, b: { c: [1, 2], d: 'x' } }), manifestDigest({ b: { d: 'x', c: [1, 2] }, a: 1 }));
  assert.notEqual(manifestDigest({ ids: ['A', 'B'] }), manifestDigest({ ids: ['A', 'C'] }));
  assert.match(manifestDigest({}), /^[a-f0-9]{64}$/);
});

// --- 2. HTTP: RBAC, separation of duties, lifecycle and audit -----------------------------------------------------

function seed() {
  const data = runtimeFixture();
  const it = data.users.find(user => user.roleName === 'IT_ADMIN')!;
  const cto = data.users.find(user => user.roleName === 'CTO')!;
  data.users.push({ ...structuredClone(it), id: 'user-it-second', email: 'it2@example.test', oidcSubject: 'sub-it-second' });
  data.users.push({ ...structuredClone(cto), id: 'user-cto-second', email: 'cto2@example.test', oidcSubject: 'sub-cto-second' });
  const finance = data.users.find(user => user.sbuId === 'sbu-fin-002')!;
  data.users.push({ ...structuredClone(it), id: 'user-it-other-sbu', email: 'it-fin@example.test', oidcSubject: 'sub-it-fin', sbuId: finance.sbuId, sbuCode: finance.sbuCode });
  return data;
}

async function harness(t: { after(fn: () => void): void }, options: { env?: NodeJS.ProcessEnv; now?: () => number } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-infra-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'db.json');
  fs.writeFileSync(file, JSON.stringify(seed()));
  const mail = new DryRunMailAdapter();
  const dns = new DryRunDnsAdapter();
  // Every adapter call must run with no request transaction open.
  let openTransactions = 0;
  const violations: string[] = [];
  const guard = <T extends object>(adapter: T, name: string): T => new Proxy(adapter, {
    get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver);
      if (typeof value !== 'function' || !['dryRun', 'execute', 'verify', 'rollback'].includes(String(key))) return value;
      return (...args: unknown[]) => { if (openTransactions) violations.push(`${name}.${String(key)}`); return value.apply(target, args); };
    },
  });
  const store = new EnterpriseDataStore(file);
  const transaction = store.transaction.bind(store);
  store.transaction = async (operation: () => Promise<boolean>) => transaction(async () => { openTransactions++; try { return await operation(); } finally { openTransactions--; } });
  const app = createServer(() => store, undefined, undefined, undefined, undefined, {
    infra: { mail: guard(mail, 'mail'), dns: guard(dns, 'dns'), env: { NODE_ENV: 'test', ...options.env }, ...(options.now ? { now: options.now } : {}) },
  });
  const login = async (email: string) => {
    const response = await app.inject({ method: 'POST', url: '/api/auth/login', body: { email } });
    assert.equal(response.status, 200, email);
    return response.data.token as string;
  };
  const tokens = {
    it: await login('it@example.test'), it2: await login('it2@example.test'), itFin: await login('it-fin@example.test'),
    cto: await login('cto@example.test'), cto2: await login('cto2@example.test'),
    employee: await login('employee@example.test'), customer: await login('customer@example.test'),
  };
  const dryRun = (token: string, kind: string, params: Record<string, unknown>) =>
    app.inject({ method: 'POST', url: '/api/infra/dry-run', token, body: { kind, params: { reason, ...params } } });
  const decide = (token: string, op: InfraOperation, verb: 'approve' | 'reject' | 'rollback', body: Record<string, unknown> = verb === 'approve' ? { manifestDigest: op.manifestDigest } : {}) =>
    app.inject({ method: 'POST', url: `/api/infra/operations/${op.id}/${verb}`, token, body });
  const audits = (id: string) => app.store.getState().auditLogs.filter(log => log.resourceId === id).map(log => log.action).reverse();
  return { app, mail, dns, tokens, dryRun, decide, audits, violations };
}

test('RBAC: employees and customers get 403, anonymous gets 401, cross-site writes are refused', async t => {
  const h = await harness(t);
  for (const token of [h.tokens.employee, h.tokens.customer]) {
    assert.equal((await h.app.inject({ method: 'GET', url: '/api/infra/operations', token })).status, 403);
    assert.equal((await h.app.inject({ method: 'GET', url: '/api/infra/status', token })).status, 403);
    assert.equal((await h.dryRun(token, 'mail.ip_block_unblock', { action: 'block', ip: '203.0.113.77', jail: 'postfix' })).status, 403);
  }
  assert.ok(h.app.store.getState().auditLogs.some(log => log.action === 'UNAUTHORIZED_INFRA_OPERATION_ATTEMPT'));
  assert.equal((await h.app.inject({ method: 'GET', url: '/api/infra/operations' })).status, 401);
  const crossSite = await h.app.inject({ method: 'POST', url: '/api/infra/dry-run', token: h.tokens.it, headers: { origin: 'https://evil.example' },
    body: { kind: 'mail.ip_block_unblock', params: { action: 'block', ip: '203.0.113.77', jail: 'postfix', reason } } });
  assert.equal(crossSite.status, 403);
  assert.equal(crossSite.data.error.code, 'ORIGIN_DENIED');
  const status = await h.app.inject({ method: 'GET', url: '/api/infra/status', token: h.tokens.it });
  assert.deepEqual(status.data, { mail: 'dry-run', dns: 'dry-run', approvalTtlMinutes: 15 });
});

test('separation of duties: no self-approval, CTO-only operations, exact digest, SBU scope', async t => {
  const h = await harness(t);
  const created = await h.dryRun(h.tokens.it, 'mail.ip_block_unblock', { action: 'block', ip: '198.51.100.23', jail: 'postfix-sasl' });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const op = created.data.operation as InfraOperation;
  assert.equal(op.status, 'PENDING');
  assert.equal(op.requiredRole, 'IT_ADMIN');
  assert.match(op.manifestDigest, /^[a-f0-9]{64}$/);
  assert.deepEqual(op.manifest.snapshot, { jail: 'postfix-sasl', ip: '198.51.100.23', banned: false });
  assert.deepEqual(h.mail.state().jails['postfix-sasl'], ['203.0.113.45'], 'a dry-run never changes the server');

  const self = await h.decide(h.tokens.it, op, 'approve');
  assert.equal(self.status, 403);
  assert.equal(self.data.error.code, 'SELF_APPROVAL_FORBIDDEN');
  const wrongDigest = await h.decide(h.tokens.it2, op, 'approve', { manifestDigest: '0'.repeat(64) });
  assert.equal(wrongDigest.data.error.code, 'MANIFEST_DIGEST_MISMATCH');
  const missingDigest = await h.decide(h.tokens.it2, op, 'approve', {});
  assert.equal(missingDigest.status, 409);
  const otherUnit = await h.decide(h.tokens.itFin, op, 'approve');
  assert.equal(otherUnit.status, 404, 'an IT admin in another business unit cannot see the operation');
  assert.equal((await h.app.inject({ method: 'GET', url: '/api/infra/operations', token: h.tokens.itFin })).data.operations.length, 0);
  assert.equal((await h.app.inject({ method: 'GET', url: '/api/infra/operations', token: h.tokens.cto })).data.operations.length, 1);

  const approved = await h.decide(h.tokens.it2, op, 'approve');
  assert.equal(approved.status, 200, JSON.stringify(approved.data));
  assert.equal(approved.data.operation.status, 'VERIFIED');
  assert.equal(approved.data.operation.decidedById, 'user-it-second');
  const again = await h.decide(h.tokens.cto, op, 'approve');
  assert.equal(again.data.error.code, 'INVALID_STATE', 'an operation executes at most once');

  // Unbanning from a security-critical jail needs the CTO; an IT admin cannot approve it.
  const unban = (await h.dryRun(h.tokens.it, 'mail.ip_block_unblock', { action: 'unblock', ip: '203.0.113.45', jail: 'postfix-sasl' })).data.operation as InfraOperation;
  assert.equal(unban.requiredRole, 'CTO');
  const itTry = await h.decide(h.tokens.it2, unban, 'approve');
  assert.equal(itTry.status, 403);
  assert.equal(itTry.data.error.code, 'CTO_APPROVAL_REQUIRED');
  assert.equal((await h.decide(h.tokens.cto, unban, 'approve')).data.operation.status, 'VERIFIED');
  assert.deepEqual(h.violations, []);
});

test('mail.ip_block_unblock: guards, execute, verify, rollback and a complete audit trail', async t => {
  const h = await harness(t, { env: { AIIT_PROTECTED_IPS: '198.51.100.10,203.0.113.0/29' } });
  const refused = async (ip: string, code: string) => {
    const response = await h.dryRun(h.tokens.it, 'mail.ip_block_unblock', { action: 'block', ip, jail: 'postfix' });
    assert.equal(response.status, 422, ip);
    assert.equal(response.data.error.code, code, ip);
  };
  await refused('127.0.0.1', 'LOOPBACK_PROTECTED');
  await refused('10.20.0.4', 'INTERNAL_INFRASTRUCTURE_PROTECTED');
  await refused('192.168.0.10', 'INTERNAL_INFRASTRUCTURE_PROTECTED');
  await refused('198.51.100.10', 'PROTECTED_IP');
  await refused('203.0.113.3', 'PROTECTED_IP');
  const unknownJail = await h.dryRun(h.tokens.it, 'mail.ip_block_unblock', { action: 'block', ip: '198.51.100.99', jail: 'nope' });
  assert.equal(unknownJail.data.error.code, 'UNKNOWN_JAIL');
  const noop = await h.dryRun(h.tokens.it, 'mail.ip_block_unblock', { action: 'block', ip: '203.0.113.45', jail: 'postfix-sasl' });
  assert.equal(noop.data.error.code, 'NO_CHANGE_NEEDED');

  const op = (await h.dryRun(h.tokens.it, 'mail.ip_block_unblock', { action: 'block', ip: '198.51.100.99', jail: 'postfix' })).data.operation as InfraOperation;
  const done = (await h.decide(h.tokens.cto, op, 'approve')).data.operation as InfraOperation;
  assert.equal(done.status, 'VERIFIED');
  assert.deepEqual(done.verification?.observed, { banned: true });
  assert.ok(h.mail.state().jails.postfix.includes('198.51.100.99'));
  const rolled = (await h.decide(h.tokens.it, done, 'rollback')).data.operation as InfraOperation;
  assert.equal(rolled.status, 'ROLLED_BACK');
  assert.equal(rolled.rollback?.verification.ok, true);
  assert.equal(h.mail.state().jails.postfix.includes('198.51.100.99'), false);
  assert.equal((await h.decide(h.tokens.it, rolled, 'rollback')).status, 409, 'a rollback runs once');
  assert.deepEqual(h.audits(op.id), ['INFRA_OPERATION_DRY_RUN', 'INFRA_OPERATION_APPROVED', 'INFRA_OPERATION_EXECUTED', 'INFRA_OPERATION_VERIFIED', 'INFRA_OPERATION_ROLLED_BACK']);
  const approvedAudit = h.app.store.getState().auditLogs.find(log => log.resourceId === op.id && log.action === 'INFRA_OPERATION_APPROVED')!;
  assert.equal(approvedAudit.actorRole, 'CTO');
  assert.equal(approvedAudit.details.manifestDigest, op.manifestDigest);
  assert.deepEqual(h.violations, []);
});

test('mail.stop_spam_sender: sender blocked, only their queued mail held, rollback releases it', async t => {
  const h = await harness(t);
  const op = (await h.dryRun(h.tokens.it, 'mail.stop_spam_sender', { senderEmail: 'Promo@Spam-Burst.net', action: 'hold' })).data.operation as InfraOperation;
  assert.equal(op.requiredRole, 'IT_ADMIN');
  const holdIds = (op.manifest.plan as { holdIds: string[] }).holdIds;
  assert.ok(holdIds.length > 0 && !holdIds.includes('HELD0001DD'), 'already-held mail is not in the plan');
  // Mail that arrives after the dry-run is outside the approved manifest.
  h.mail.enqueue({ id: 'LATE0001EE', queue: 'active', sender: 'promo@spam-burst.net', recipients: [{ address: 'z@example.org', reason: null }], size: 1, arrivalTime: 1 });
  const done = (await h.decide(h.tokens.it2, op, 'approve')).data.operation as InfraOperation;
  assert.equal(done.status, 'VERIFIED');
  const after = h.mail.state();
  assert.deepEqual(after.blockedSenders, ['promo@spam-burst.net']);
  for (const id of holdIds) assert.equal(after.queue.find(message => message.id === id)?.queue, 'hold', id);
  assert.equal(after.queue.find(message => message.id === 'LATE0001EE')?.queue, 'active');
  assert.equal(after.queue.find(message => message.id === 'ALICE0001BB')?.queue, h.mail.state().queue.find(message => message.id === 'ALICE0001BB')?.queue);
  const rolled = (await h.decide(h.tokens.it, done, 'rollback')).data.operation as InfraOperation;
  assert.equal(rolled.status, 'ROLLED_BACK');
  const restored = h.mail.state();
  assert.deepEqual(restored.blockedSenders, []);
  for (const id of holdIds) assert.notEqual(restored.queue.find(message => message.id === id)?.queue, 'hold', id);
  assert.equal(restored.queue.find(message => message.id === 'HELD0001DD')?.queue, 'hold', 'mail held before the operation stays held');
  assert.deepEqual(h.violations, []);
});

test('mail.selective_queue_clear: needs a filter, touches only the manifest IDs, quarantine is reversible', async t => {
  const h = await harness(t);
  const blind = await h.dryRun(h.tokens.it, 'mail.selective_queue_clear', {});
  assert.equal(blind.status, 400);
  const none = await h.dryRun(h.tokens.it, 'mail.selective_queue_clear', { matchSender: '@nobody-here.com' });
  assert.equal(none.data.error.code, 'NOTHING_MATCHED');
  const big = (await h.dryRun(h.tokens.it, 'mail.selective_queue_clear', { matchSender: '@spam-burst.net', maxMessages: 900 })).data.operation as InfraOperation;
  assert.equal(big.requiredRole, 'CTO', 'more than 500 messages needs the CTO');
  assert.equal((await h.decide(h.tokens.it2, big, 'approve')).data.error.code, 'CTO_APPROVAL_REQUIRED');
  assert.equal((await h.decide(h.tokens.cto, big, 'reject')).data.operation.status, 'REJECTED');

  const op = (await h.dryRun(h.tokens.it, 'mail.selective_queue_clear', { matchSender: '@spam-burst.net', matchReason: 'timed out', maxMessages: 4 })).data.operation as InfraOperation;
  const ids = (op.manifest.plan as { quarantineIds: string[]; truncated: boolean }).quarantineIds;
  assert.equal(ids.length, 4);
  assert.equal((op.manifest.plan as { truncated: boolean }).truncated, true);
  assert.equal((op.manifest.snapshot as { matchedTotal: number }).matchedTotal, 6);
  h.mail.enqueue({ id: 'LATE0002EE', queue: 'deferred', sender: 'promo@spam-burst.net', recipients: [{ address: 'q@example.org', reason: 'Connection timed out' }], size: 1, arrivalTime: 1 });
  const done = (await h.decide(h.tokens.it2, op, 'approve')).data.operation as InfraOperation;
  assert.equal(done.status, 'VERIFIED');
  const held = h.mail.state().queue.filter(message => message.queue === 'hold').map(message => message.id).sort();
  assert.deepEqual(held, [...ids, 'HELD0001DD'].sort(), 'exactly the manifest IDs were quarantined; nothing was deleted');
  assert.equal(h.mail.state().queue.length, 13);
  const rolled = (await h.decide(h.tokens.it, done, 'rollback')).data.operation as InfraOperation;
  assert.equal(rolled.status, 'ROLLED_BACK');
  assert.deepEqual(h.mail.state().queue.filter(message => message.queue === 'hold').map(message => message.id), ['HELD0001DD']);
});

test('dns.remove_record: critical records blocked, snapshot restored exactly, drift stops a stale approval', async t => {
  let clock = Date.parse('2026-12-08T09:00:00Z');
  const h = await harness(t, { now: () => clock });
  const zone = 'acme-corp.com';
  const remove = (token: string, recordType: string, recordName: string, recordValue: string, allowCriticalOverride = false) =>
    h.dryRun(token, 'dns.remove_record', { zone, recordType, recordName, recordValue, allowCriticalOverride });
  for (const [type, name, value, code] of [['SOA', zone, 'ns1.acme-corp.com. hostmaster.acme-corp.com. 2026120801 7200 3600 1209600 300', 'APEX_SOA_PROTECTED'],
    ['NS', zone, 'ns1.acme-corp.com', 'APEX_NS_PROTECTED'], ['MX', zone, '10 mx1.acme-corp.com', 'LAST_MX_PROTECTED']]) {
    const response = await remove(h.tokens.it, type!, name!, value!);
    assert.equal(response.status, 422, type);
    assert.equal(response.data.error.code, code, type);
  }
  assert.equal((await remove(h.tokens.it, 'A', `missing.${zone}`, '1.2.3.4')).data.error.code, 'RECORD_NOT_FOUND');

  // The last MX can only go with an explicit override and CTO approval (a second CTO, never the requester).
  const lastMx = (await remove(h.tokens.cto, 'MX', zone, '10 MX1.acme-corp.com.', true)).data.operation as InfraOperation;
  assert.equal(lastMx.requiredRole, 'CTO');
  assert.equal((await h.decide(h.tokens.it, lastMx, 'approve')).data.error.code, 'CTO_APPROVAL_REQUIRED');
  assert.equal((await h.decide(h.tokens.cto, lastMx, 'approve')).data.error.code, 'SELF_APPROVAL_FORBIDDEN');
  assert.equal((await h.decide(h.tokens.cto2, lastMx, 'approve')).data.operation.status, 'VERIFIED');
  assert.equal(h.dns.zone(zone).filter(record => record.type === 'MX').length, 0);
  assert.equal((await h.decide(h.tokens.cto, lastMx, 'rollback')).data.operation.status, 'ROLLED_BACK');
  assert.deepEqual(h.dns.zone(zone).filter(record => record.type === 'MX').map(record => record.value), ['10 mx1.acme-corp.com']);

  // A subdomain A record: IT_ADMIN approval, and rollback restores ttl and proxied exactly.
  const before = h.dns.zone(zone).find(record => record.name === `legacy-app.${zone}`)!;
  const op = (await remove(h.tokens.cto, 'A', `legacy-app.${zone}`, '93.184.216.40')).data.operation as InfraOperation;
  assert.equal(op.requiredRole, 'IT_ADMIN');
  assert.deepEqual((op.manifest.snapshot as { record: Record<string, unknown> }).record,
    { id: before.id, type: 'A', name: `legacy-app.${zone}`, value: '93.184.216.40', ttl: 300, priority: null, proxied: false });
  const stale = (await remove(h.tokens.it2, 'A', `legacy-app.${zone}`, '93.184.216.40')).data.operation as InfraOperation;
  const done = (await h.decide(h.tokens.it, op, 'approve')).data.operation as InfraOperation;
  assert.equal(done.status, 'VERIFIED');
  assert.deepEqual(done.verification?.observed, { matchingRecords: 0 });
  const drifted = (await h.decide(h.tokens.it, stale, 'approve')).data.operation as InfraOperation;
  assert.equal(drifted.status, 'FAILED');
  assert.equal(drifted.failure, 'RECORD_NOT_FOUND');
  assert.equal((await h.decide(h.tokens.it, drifted, 'rollback')).status, 409, 'nothing ran, so there is nothing to roll back');
  assert.equal((await h.decide(h.tokens.it2, done, 'rollback')).data.operation.status, 'ROLLED_BACK');
  const restored = h.dns.zone(zone).find(record => record.name === `legacy-app.${zone}`)!;
  assert.deepEqual({ ...restored, id: null }, { ...before, id: null });

  // Approval window: 15 minutes.
  const late = (await remove(h.tokens.it, 'CNAME', `old-portal.${zone}`, 'portal.acme-corp.com')).data.operation as InfraOperation;
  clock += 15 * 60_000 + 1;
  const expired = await h.decide(h.tokens.it2, late, 'approve');
  assert.equal(expired.data.error.code, 'APPROVAL_EXPIRED');
  assert.ok(h.dns.zone(zone).some(record => record.name === `old-portal.${zone}`));
  const listed = (await h.app.inject({ method: 'GET', url: '/api/infra/operations', token: h.tokens.it })).data.operations as InfraOperation[];
  assert.equal(listed.find(item => item.id === late.id)?.status, 'EXPIRED');
  assert.deepEqual(h.violations, []);
});

test('a tampered stored manifest can never be approved or rolled back', async () => {
  const repository = new MemoryInfraOperationRepository();
  const service = new InfraOperationsService({ repository, env: { NODE_ENV: 'test' } });
  const it = { id: 'a', roleName: 'IT_ADMIN', sbuId: 's' };
  const op = await service.dryRun(it, { kind: 'mail.ip_block_unblock', params: { action: 'block', ip: '198.51.100.5', jail: 'postfix', reason } });
  const tampered = { ...op, manifest: { ...op.manifest, plan: { jail: 'postfix', ip: '8.8.8.8', banned: true } } };
  assert.equal(await repository.replace(tampered, op.generation), true);
  await assert.rejects(service.approve({ id: 'b', roleName: 'IT_ADMIN', sbuId: 's' }, op.id, { manifestDigest: op.manifestDigest }), /MANIFEST_TAMPERED|stored manifest/);
  assert.equal(await repository.replace({ ...op }, op.generation), false, 'compare-and-set refuses a stale generation');
});

// --- 3. Adapter argument safety (mocked runners and fetch; nothing real is executed or contacted) ----------------

function recordingRunner(responses: (bin: string, args: string[], input?: string) => { exitCode?: number; stdout?: string }) {
  const calls: { bin: string; args: string[]; input?: string }[] = [];
  const run: CommandRunner = async (bin, args, options = {}) => {
    assert.ok(Array.isArray(args) && args.every(arg => typeof arg === 'string'));
    calls.push({ bin, args, input: options.input });
    const result = responses(bin, args, options.input);
    return { exitCode: result.exitCode ?? 0, stdout: result.stdout ?? '', stderr: '' };
  };
  return { run, calls };
}

test('binary allowlist: absolute system paths only', () => {
  assert.equal(allowlistedBinary('postsuper'), '/usr/sbin/postsuper');
  assert.equal(allowlistedBinary('nsupdate', '/opt/homebrew/bin/nsupdate'), '/opt/homebrew/bin/nsupdate');
  for (const bad of ['/tmp/postsuper', 'postsuper', '/usr/sbin/../../tmp/postsuper', '/usr/sbin/postsuper; id', '/usr/sbin/sh']) {
    assert.throws(() => allowlistedBinary('postsuper', bad), AdapterRefusal, bad);
  }
});

test('PostfixFail2banAdapter: argv arrays, queue IDs on stdin, atomic access-map edit', async () => {
  const queue = [
    { queue_name: 'deferred', queue_id: 'ABC123DEF', sender: 'spam@bad.example', arrival_time: 1, message_size: 10, recipients: [{ address: 'u@acme-corp.com', delay_reason: 'Connection timed out' }] },
    { queue_name: 'active', queue_id: 'XYZ999QQQ', sender: 'ok@acme-corp.com', arrival_time: 2, message_size: 10, recipients: [{ address: 'v@x.example' }] },
  ];
  let banned = '';
  const { run, calls } = recordingRunner((bin, args) => {
    if (bin.endsWith('postqueue')) return { stdout: queue.map(item => JSON.stringify(item)).join('\n') };
    if (bin.endsWith('fail2ban-client') && args[0] === 'status') return { stdout: `Status for the jail: ${args[1]}\n\`- Actions\n   \`- Banned IP list:\t${banned}` };
    if (bin.endsWith('fail2ban-client') && args[2] === 'banip') { banned = args[3]!; return {}; }
    if (bin.endsWith('postmap') && args[0] === '-q') return { exitCode: 1 };
    return {};
  });
  const writes: { file: string; data: string }[] = [];
  const renames: string[][] = [];
  const memoryFs = {
    existsSync: () => true, readFileSync: () => 'other@x.example REJECT old\n',
    writeFileSync: (file: string, data: string) => { writes.push({ file, data }); }, renameSync: (from: string, to: string) => { renames.push([from, to]); },
  } as never;
  const adapter = new PostfixFail2banAdapter({ run, fs: memoryFs });
  assert.throws(() => new PostfixFail2banAdapter({ run, senderAccessMap: '/etc/postfix/../shadow' }), AdapterRefusal);
  assert.throws(() => new PostfixFail2banAdapter({ run, senderAccessMap: '/tmp/map' }), AdapterRefusal);

  const block = parse({ kind: 'mail.ip_block_unblock', params: { action: 'block', ip: '198.51.100.7', jail: 'postfix-sasl', reason } });
  const plan = await adapter.dryRun(block as never);
  await adapter.execute(block as never, plan);
  assert.deepEqual(calls.find(call => call.args[2] === 'banip'), { bin: '/usr/bin/fail2ban-client', args: ['set', 'postfix-sasl', 'banip', '198.51.100.7'], input: undefined });
  assert.equal((await adapter.verify(block as never, plan, 'executed')).ok, true);

  const clear = parse({ kind: 'mail.selective_queue_clear', params: { matchReason: 'timed out', reason } });
  const clearPlan = await adapter.dryRun(clear as never);
  assert.deepEqual((clearPlan.plan as { quarantineIds: string[] }).quarantineIds, ['ABC123DEF']);
  await adapter.execute(clear as never, clearPlan);
  const hold = calls.find(call => call.bin === '/usr/sbin/postsuper')!;
  assert.deepEqual(hold.args, ['-h', '-'], 'queue IDs never appear in argv');
  assert.equal(hold.input, 'ABC123DEF\n');
  // A forged plan with a hostile ID never reaches postsuper.
  calls.length = 0;
  await adapter.execute(clear as never, { snapshot: {}, plan: { quarantineIds: ['ABC123DEF\n-d ALL', '-d', 'ALL'] } });
  assert.equal(calls.filter(call => call.bin === '/usr/sbin/postsuper').length, 0);

  const spam = parse({ kind: 'mail.stop_spam_sender', params: { senderEmail: 'spam@bad.example', action: 'hold', reason: 'Spam burst; see INC-9 $(rm -rf /)' } });
  const spamPlan = await adapter.dryRun(spam as never);
  await adapter.execute(spam as never, spamPlan);
  assert.deepEqual(writes[0], { file: '/etc/postfix/aiit_sender_access.aiit-tmp', data: 'other@x.example REJECT old\nspam@bad.example REJECT Spam burst see INC-9 rm -rf\n' });
  assert.deepEqual(renames[0], ['/etc/postfix/aiit_sender_access.aiit-tmp', '/etc/postfix/aiit_sender_access']);
  assert.ok(calls.some(call => call.bin === '/usr/sbin/postmap' && call.args.join(' ') === 'hash:/etc/postfix/aiit_sender_access'));
  for (const call of calls) assert.ok(call.bin.startsWith('/') && !/[;&|`$]/.test(call.args.join('')), JSON.stringify(call));
});

test('CloudflareDnsAdapter: zone check, bearer token never leaked, exact record delete and faithful restore', async () => {
  const zoneId = 'a'.repeat(32);
  const token = 'cf_test_token_value_1234567890';
  const recordId = 'b'.repeat(32);
  let present = true;
  const requests: { method: string; url: string; auth: string | null; body: unknown }[] = [];
  const fetchMock = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    requests.push({ method: init?.method ?? 'GET', url, auth: headers.get('authorization'), body: init?.body ? JSON.parse(String(init.body)) : undefined });
    assert.ok(init?.signal, 'every call has a timeout signal');
    if (url.endsWith(`/zones/${zoneId}`)) return Response.json({ success: true, result: { name: 'acme-corp.com' } });
    if (url.includes('/dns_records?')) return Response.json({ success: true, result: present ? [{ id: recordId, type: 'MX', name: 'acme-corp.com', content: 'mx2.acme-corp.com', priority: 20, ttl: 1800, proxied: false }] : [] });
    if (init?.method === 'DELETE') { present = false; return Response.json({ success: true, result: { id: recordId } }); }
    if (init?.method === 'POST') { present = true; return Response.json({ success: true, result: { id: 'c'.repeat(32) } }); }
    return Response.json({ success: false }, { status: 404 });
  }) as typeof fetch;
  assert.throws(() => new CloudflareDnsAdapter({ token: '', zoneId }), AdapterRefusal);
  assert.throws(() => new CloudflareDnsAdapter({ token, zoneId: '../zones' }), AdapterRefusal);
  assert.throws(() => new CloudflareDnsAdapter({ token, zoneId, baseUrl: 'http://api.cloudflare.com' }), AdapterRefusal);
  const adapter = new CloudflareDnsAdapter({ token, zoneId, fetch: fetchMock });
  const request = parse({ kind: 'dns.remove_record', params: { zone: 'acme-corp.com', recordType: 'MX', recordName: 'acme-corp.com', recordValue: '20 mx2.acme-corp.com', reason, allowCriticalOverride: false } });
  const plan = await adapter.dryRun(request as never);
  assert.deepEqual((plan.snapshot as { record: unknown }).record, { id: recordId, type: 'MX', name: 'acme-corp.com', value: '20 mx2.acme-corp.com', ttl: 1800, priority: 20, proxied: false });
  assert.equal(plan.facts.activeMxAtApex, 1);
  await adapter.execute(request as never, plan);
  assert.equal(requests.find(item => item.method === 'DELETE')?.url, `https://api.cloudflare.com/client/v4/zones/${zoneId}/dns_records/${recordId}`);
  assert.equal((await adapter.verify(request as never, plan, 'executed')).ok, true);
  await adapter.rollback(request as never, plan);
  assert.deepEqual(requests.find(item => item.method === 'POST')?.body, { type: 'MX', name: 'acme-corp.com', ttl: 1800, content: 'mx2.acme-corp.com', priority: 20 });
  assert.ok(requests.every(item => item.auth === `Bearer ${token}` && item.url.startsWith('https://api.cloudflare.com/client/v4/zones/')));
  const listQuery = new URL(requests.find(item => item.url.includes('/dns_records?'))!.url).searchParams;
  assert.equal(listQuery.get('type'), 'MX');
  assert.equal(listQuery.get('name'), 'acme-corp.com');

  const wrongZone = new CloudflareDnsAdapter({ token, zoneId, fetch: (async () => Response.json({ success: true, result: { name: 'someone-else.com' } })) as typeof fetch });
  await assert.rejects(wrongZone.dryRun(request as never), (error: AdapterRefusal) => error.code === 'ZONE_MISMATCH');
  const failing = new CloudflareDnsAdapter({ token, zoneId, fetch: (async () => Response.json({ success: false, errors: [{ message: token }] }, { status: 403 })) as typeof fetch });
  await assert.rejects(failing.dryRun(request as never), (error: AdapterRefusal) => error.code === 'CLOUDFLARE_HTTP_403' && !error.message.includes(token));
});

test('BindDnsAdapter: dig and nsupdate get fixed argv, the change script is one exact line', async () => {
  let answer = 'acme-corp.com.\t3600\tIN\tTXT\t"v=spf1 mx" " -all"\n';
  const { run, calls } = recordingRunner((bin, _args, input) => {
    if (bin.endsWith('dig')) return { stdout: answer };
    if (bin.endsWith('nsupdate') && input?.includes('update delete')) answer = '';
    return {};
  });
  assert.throws(() => new BindDnsAdapter({ server: 'ns1.acme-corp.com', keyPath: '/etc/bind/aiit.key', run }), AdapterRefusal);
  assert.throws(() => new BindDnsAdapter({ server: '192.0.2.53', keyPath: 'aiit.key', run }), AdapterRefusal);
  assert.throws(() => new BindDnsAdapter({ server: '192.0.2.53', keyPath: '/etc/bind/../../root/key', run }), AdapterRefusal);
  const adapter = new BindDnsAdapter({ server: '192.0.2.53', keyPath: '/etc/bind/aiit.key', run });
  const request = parse({ kind: 'dns.remove_record', params: { zone: 'acme-corp.com', recordType: 'TXT', recordName: 'acme-corp.com', recordValue: 'v=spf1 mx -all', reason, allowCriticalOverride: false } });
  const plan = await adapter.dryRun(request as never);
  assert.deepEqual(calls[0], { bin: '/usr/bin/dig', args: ['@192.0.2.53', '+noall', '+answer', '+norecurse', '+time=3', '+tries=1', '-t', 'TXT', '-q', 'acme-corp.com.'], input: undefined });
  await adapter.execute(request as never, plan);
  const update = calls.find(call => call.bin === '/usr/bin/nsupdate')!;
  assert.deepEqual(update.args, ['-k', '/etc/bind/aiit.key', '-t', '10']);
  assert.equal(update.input, 'server 192.0.2.53\nzone acme-corp.com.\nupdate delete acme-corp.com. TXT "v=spf1 mx -all"\nsend\n');
  assert.equal((await adapter.verify(request as never, plan, 'executed')).ok, true);
  await adapter.rollback(request as never, plan);
  assert.equal(calls.at(-1)?.input, 'server 192.0.2.53\nzone acme-corp.com.\nupdate add acme-corp.com. 3600 TXT "v=spf1 mx -all"\nsend\n');
  assert.deepEqual(parseDigAnswer('mail.acme-corp.com. 300 IN MX 10 mx1.acme-corp.com.\n;; junk\n'), [
    { id: null, type: 'MX', name: 'mail.acme-corp.com', ttl: 300, value: '10 mx1.acme-corp.com.', priority: 10, proxied: null }]);
});

test('adapter selection: tests and local dev stay on the offline lab even when real adapters are configured', () => {
  const env = { NODE_ENV: 'test', AIIT_MAIL_ADAPTER: 'postfix-fail2ban', AIIT_DNS_ADAPTER: 'cloudflare', CLOUDFLARE_API_TOKEN: 'x'.repeat(40), CLOUDFLARE_ZONE_ID: 'a'.repeat(32) };
  assert.equal(createMailAdapter(env).mode, 'dry-run');
  assert.equal(createDnsAdapter(env).mode, 'dry-run');
  assert.equal(createMailAdapter({ NODE_ENV: 'development' }).mode, 'dry-run');
  assert.equal(createDnsAdapter({ NODE_ENV: 'development' }).mode, 'dry-run');
  assert.equal(createDnsAdapter({ NODE_ENV: 'development', AIIT_DNS_ADAPTER: 'bind', BIND_SERVER: '192.0.2.53', BIND_NSUPDATE_KEY_PATH: '/etc/bind/aiit.key' }).mode, 'bind');
  assert.throws(() => createDnsAdapter({ NODE_ENV: 'development', AIIT_DNS_ADAPTER: 'cloudflare' }), AdapterRefusal, 'a missing token fails closed');
});

// --- 4. PostgreSQL: shared records, CAS and the HTTP flow with no transaction across adapter calls ---------------

const skip = process.env.DB_REQUIRED !== 'true' && !postgresBinaries()
  ? 'PostgreSQL initdb unavailable; use DB_REQUIRED=true to require this gate' : false;

test('PostgreSQL: operation records are shared, compare-and-set, and the full flow works', { skip, timeout: 180_000 }, async t => {
  const cluster = await disposablePostgres();
  const settings = { NODE_ENV: 'test', AUTH_MODE: 'dev_oidc', MAIL_PROVIDER: 'mock', STORAGE_MODE: 'postgres', DATABASE_URL: cluster.url };
  const client: PrismaClient = await connectPostgres(settings);
  t.after(async () => { await client.$disconnect(); cluster.close(); });
  await importJsonSnapshot(client, seed());
  const repository = new PostgresInfraOperationRepository(client);
  const dns = new DryRunDnsAdapter();
  let inTransaction = 0;
  const original = client.$transaction.bind(client) as (...args: unknown[]) => Promise<unknown>;
  (client as unknown as { $transaction: unknown }).$transaction = async (...args: unknown[]) => { inTransaction++; try { return await original(...args); } finally { inTransaction--; } };
  const watched = new Proxy(dns, { get(target, key, receiver) {
    const value = Reflect.get(target, key, receiver);
    return typeof value === 'function' && ['dryRun', 'execute', 'verify', 'rollback'].includes(String(key))
      ? (...args: unknown[]) => { assert.equal(inTransaction, 0, `no transaction during ${String(key)}`); return value.apply(target, args); } : value;
  } });
  const app = await createPostgresApiServer(client, undefined, undefined, undefined, false, { infra: { repository, dns: watched, env: { NODE_ENV: 'test' } } });
  const login = async (email: string) => (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email } })).data.token as string;
  const it = await login('it@example.test');
  const cto = await login('cto@example.test');
  const created = await app.inject({ method: 'POST', url: '/api/infra/dry-run', token: it, body: { kind: 'dns.remove_record',
    params: { zone: 'acme-corp.com', recordType: 'A', recordName: 'legacy-app.acme-corp.com', recordValue: '93.184.216.40', reason, allowCriticalOverride: false } } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const op = created.data.operation as InfraOperation;
  const stored = await repository.get(op.id);
  assert.equal(stored?.manifestDigest, op.manifestDigest);
  assert.equal(await repository.replace({ ...stored!, status: 'REJECTED' }, stored!.generation + 5), false, 'stale generation is refused');
  const approved = await app.inject({ method: 'POST', url: `/api/infra/operations/${op.id}/approve`, token: cto, body: { manifestDigest: op.manifestDigest } });
  assert.equal(approved.data.operation.status, 'VERIFIED', JSON.stringify(approved.data));
  const rolled = await app.inject({ method: 'POST', url: `/api/infra/operations/${op.id}/rollback`, token: it, body: {} });
  assert.equal(rolled.data.operation.status, 'ROLLED_BACK');
  const [row] = await client.$queryRaw<{ status: string; generation: number }[]>`SELECT status, generation FROM "InfraOperation" WHERE id = ${op.id}`;
  assert.equal(row?.status, 'ROLLED_BACK');
  const actions = (await client.auditLog.findMany({ where: { resourceId: op.id }, orderBy: { createdAt: 'asc' } })).map(log => log.action);
  assert.deepEqual(actions, ['INFRA_OPERATION_DRY_RUN', 'INFRA_OPERATION_APPROVED', 'INFRA_OPERATION_EXECUTED', 'INFRA_OPERATION_VERIFIED', 'INFRA_OPERATION_ROLLED_BACK']);
});
