/**
 * DW-2A regression suite: trustworthy metrics and workflow guards.
 *
 * Each DW-1 probe (P-01 … P-12) that confirmed a defect is turned into an
 * assertion of the corrected behaviour. The same HTTP journey runs against the
 * JSON store and a disposable PostgreSQL database, and both must produce the
 * same observable record.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { PrismaClient } from '@prisma/client';
import { createApiServer, type AppInstance } from '../apps/api/src/app.ts';
import type { RequestStore } from '../apps/api/src/store.ts';
import { classifyResolution, firstStaffResponse, partitionStatuses, responseBreached, statusBucket, type OutcomeEvent } from '../apps/api/src/metrics.ts';
import { validateAssetTransition, statusAfterReturn } from '../apps/api/src/functional-extension.ts';
import { canRequestServiceCategory, validateStatusTransition } from '../packages/shared/src/index.ts';
import { connectPostgres, createPostgresApiServer } from '../apps/api/src/postgres-runtime.ts';
import { importJsonSnapshot } from '../scripts/json-import.ts';
import { disposablePostgres, fixtureIdentities, postgresBinaries, runtimeFixture } from './support/disposable-postgres.ts';

const dev = { NODE_ENV: 'test', AUTH_MODE: 'dev_oidc', MAIL_PROVIDER: 'mock' };
const skipDatabase = process.env.DB_REQUIRED !== 'true' && !postgresBinaries()
  ? 'PostgreSQL initdb unavailable; use DB_REQUIRED=true to require this gate' : false;

type API = Pick<AppInstance<RequestStore>, 'inject'>;
type Adjust = (ticketId: string, patch: { slaResponseDueAt?: string; firstRespondedAt?: string | null }) => Promise<void>;

const outlook = (title: string) => ({
  title, description: 'Please help configure Outlook IMAP 993 and SMTP 587 STARTTLS.', serviceCategoryId: 'cat-outlook-config',
  customFormPayload: { osPlatform: 'macOS' },
});
const access = (title: string) => ({
  title, description: 'Synthetic request for read access to a fixture group.', serviceCategoryId: 'cat-ad-account',
  customFormPayload: { targetAdGroup: 'Synthetic Readers', businessJustification: 'Review fixture access' },
});
const minutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString();

/** The DW-2A journey. Returns only store-independent observations. */
async function journey(app: API, adjust: Adjust) {
  const seen: Record<string, unknown> = {};
  const tokens: string[] = [];
  for (const identity of fixtureIdentities) {
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', body: { email: identity.email } });
    assert.equal(login.status, 200);
    tokens.push(login.data.token);
  }
  const [employee, other, customer, it, cto] = tokens;
  async function call(key: string, method: string, url: string, token: string, expected: number, body?: unknown, headers?: Record<string, string>) {
    const response = await app.inject({ method, url, token, body, headers });
    assert.equal(response.status, expected, key + ' ' + JSON.stringify(response.data.error ?? {}));
    seen[key] = [response.status, response.data.error?.code ?? null];
    return response.data;
  }
  const detail = async (id: string, token = it) => (await call('detail', 'GET', '/api/tickets/' + id, token, 200)).ticket;
  const feed = async (token: string) => (await call('feed', 'GET', '/api/notifications', token, 200)).items as { recipientId: string; ticketId: string | null; subject: string }[];
  const me = async (token: string) => (await call('me', 'GET', '/api/auth/me', token, 200)).user.id as string;
  const [employeeId, itId, ctoId] = [await me(employee), await me(it), await me(cto)];

  // P-03 / D-11: Idempotency-Key on ticket creation.
  const key = { 'idempotency-key': 'dw2a-retry-0001' };
  const before = (await call('list before', 'GET', '/api/tickets', employee, 200)).pagination.total;
  const created = await call('create with key', 'POST', '/api/tickets', employee, 201, outlook('DW-2A Outlook guided'), key);
  const replay = await call('replay same key', 'POST', '/api/tickets', employee, 200, outlook('DW-2A Outlook guided'), key);
  assert.equal(replay.ticket.id, created.ticket.id);
  assert.equal(replay.idempotentReplay, true);
  await call('same key different request', 'POST', '/api/tickets', employee, 409, outlook('DW-2A changed title'), key);
  await call('malformed key', 'POST', '/api/tickets', employee, 400, outlook('DW-2A bad key'), { 'idempotency-key': 'short' });
  await call('same key other requester', 'POST', '/api/tickets', other, 201, outlook('DW-2A other requester'), key);
  seen.ticketsAddedByRetries = (await call('list after', 'GET', '/api/tickets', employee, 200)).pagination.total - before;

  // P-01 / D-01: only the requester can confirm closure.
  const guided = created.ticket;
  assert.equal(guided.status, 'RESOLVED_PENDING_CONFIRMATION');
  await call('IT close denied', 'POST', `/api/tickets/${guided.id}/transition`, it, 403, { status: 'CLOSED' });
  await call('CTO close denied', 'POST', `/api/tickets/${guided.id}/transition`, cto, 403, { status: 'CLOSED' });
  await call('requester close', 'POST', `/api/tickets/${guided.id}/transition`, employee, 200, { status: 'CLOSED' });

  // Human path with first-response tracking (P-12 / D-02).
  const human = (await call('create IT request', 'POST', '/api/tickets', employee, 201, access('DW-2A human request'))).ticket;
  assert.equal(human.status, 'ASSIGNED_TO_IT');
  seen.firstResponseAtCreate = (await detail(human.id)).firstRespondedAt ?? null;
  await call('requester comment', 'POST', `/api/tickets/${human.id}/comments`, employee, 201, { body: 'Any update on this request?' });
  seen.firstResponseAfterRequesterComment = (await detail(human.id)).firstRespondedAt ?? null;
  await call('IT start', 'POST', `/api/tickets/${human.id}/transition`, it, 200, { status: 'IN_PROGRESS' });
  seen.firstResponseRecorded = typeof (await detail(human.id)).firstRespondedAt === 'string';
  // Responded 10 minutes ago, due 5 minutes ago: a timely reply is not a breach.
  await adjust(human.id, { firstRespondedAt: minutes(-10), slaResponseDueAt: minutes(-5) });
  const silent = (await call('create silent request', 'POST', '/api/tickets', employee, 201, access('DW-2A unanswered request'))).ticket;
  await adjust(silent.id, { slaResponseDueAt: minutes(-5) });
  const late = (await call('create late request', 'POST', '/api/tickets', employee, 201, access('DW-2A late reply'))).ticket;
  await adjust(late.id, { firstRespondedAt: minutes(-1), slaResponseDueAt: minutes(-5) });
  const sla = await call('sla status', 'GET', '/api/sla/status', it, 200);
  const breach = (id: string) => sla.items.find((row: { ticketId: string }) => row.ticketId === id).responseBreached;
  seen.responseBreach = { timelyThenInProgress: breach(human.id), unanswered: breach(silent.id), lateReply: breach(late.id) };
  // Legacy history: the seed escalation by IT is the first response of INC-2026-1003.
  seen.seedFirstResponse = sla.items.find((row: { ticketNumber: string }) => row.ticketNumber === 'INC-2026-1003')?.firstRespondedAt ?? null;

  // P-06 / D-09: comments notify the other party and are audited.
  const itFeedBefore = (await feed(it)).filter(row => row.ticketId === human.id).length;
  await call('requester follow-up', 'POST', `/api/tickets/${human.id}/comments`, employee, 201, { body: 'The group is still missing.' });
  seen.assigneeNotifiedOfComment = (await feed(it)).filter(row => row.ticketId === human.id).length - itFeedBefore;
  const employeeFeedBefore = (await feed(employee)).filter(row => row.ticketId === human.id).length;
  await call('IT reply', 'POST', `/api/tickets/${human.id}/comments`, it, 201, { body: 'Working on it now.' });
  const employeeAfterReply = (await feed(employee)).filter(row => row.ticketId === human.id).length;
  await call('IT internal note', 'POST', `/api/tickets/${human.id}/comments`, it, 201, { body: 'Checked the fixture group.', isInternal: true });
  const employeeAfterNote = (await feed(employee)).filter(row => row.ticketId === human.id).length;
  seen.commentNotifications = { requesterOnReply: employeeAfterReply - employeeFeedBefore, requesterOnInternalNote: employeeAfterNote - employeeAfterReply };
  const audit = (await call('audit', 'GET', '/api/audit-logs', cto, 200)).items as { action: string; resourceId: string; details: Record<string, unknown> }[];
  const commentAudits = audit.filter(row => row.resourceId === human.id && /^TICKET_(COMMENT|INTERNAL_NOTE)_ADDED$/.test(row.action));
  seen.commentAudits = commentAudits.map(row => row.action).sort();
  assert.ok(commentAudits.every(row => !JSON.stringify(row.details).includes('Working on it')), 'comment bodies stay out of audit details');

  await call('IT resolve', 'POST', `/api/tickets/${human.id}/transition`, it, 200, { status: 'RESOLVED_PENDING_CONFIRMATION' });
  await call('IT close human denied', 'POST', `/api/tickets/${human.id}/transition`, it, 403, { status: 'CLOSED' });
  await call('requester close human', 'POST', `/api/tickets/${human.id}/transition`, employee, 200, { status: 'CLOSED' });

  // AI attempt rejected, then IT resolves: AI-assisted human outcome.
  const assisted = (await call('create assisted', 'POST', '/api/tickets', employee, 201, outlook('DW-2A assisted Outlook'))).ticket;
  await call('requester rejects AI', 'POST', `/api/tickets/${assisted.id}/transition`, employee, 200, { status: 'REOPENED', notes: 'Still failing' });
  await call('IT start assisted', 'POST', `/api/tickets/${assisted.id}/transition`, it, 200, { status: 'IN_PROGRESS' });
  await call('IT resolve assisted', 'POST', `/api/tickets/${assisted.id}/transition`, it, 200, { status: 'RESOLVED_PENDING_CONFIRMATION' });
  await call('requester close assisted', 'POST', `/api/tickets/${assisted.id}/transition`, employee, 200, { status: 'CLOSED' });

  // P-04 / D-18: customers only see and request customer services.
  const catalog = await call('customer catalog', 'GET', '/api/catalog', customer, 200);
  seen.customerCatalog = catalog.categories.map((row: { slug: string }) => row.slug).sort();
  await call('customer internal category', 'POST', '/api/tickets', customer, 403, access('DW-2A customer access'));
  await call('customer Outlook', 'POST', '/api/tickets', customer, 201, outlook('DW-2A customer Outlook'));
  seen.employeeCatalogSize = (await call('employee catalog', 'GET', '/api/catalog', employee, 200)).categories.length;

  // P-05 / D-08: every feed holds only the caller's own notifications.
  seen.ownFeeds = {
    it: (await feed(it)).every(row => row.recipientId === itId),
    cto: (await feed(cto)).every(row => row.recipientId === ctoId),
    employee: (await feed(employee)).every(row => row.recipientId === employeeId),
  };

  // P-09 … P-11 / D-04 … D-07: asset lifecycle state machine and custody.
  const asset = (action: string, id: string, expected: number, body: Record<string, unknown> = {}) =>
    call('asset ' + action + ' ' + id, 'POST', `/api/assets/${id}/lifecycle`, it, expected, { action, ...body });
  const acknowledge = (id: string, token: string, expected: number) => call('ack ' + id + ' ' + expected, 'POST', `/api/assets/${id}/acknowledge`, token, expected, {});
  await acknowledge('asset-002', it, 403);
  await acknowledge('asset-002', cto, 403);
  seen.handoverAck = (await acknowledge('asset-002', employee, 200)).asset.status;
  await asset('takeover', 'asset-002', 200, { notes: 'Refresh' });
  await acknowledge('asset-002', it, 403);
  const takeover = (await acknowledge('asset-002', employee, 200)).asset;
  const takeoverRetry = (await acknowledge('asset-002', employee, 200)).asset;
  seen.takeoverAck = [takeover.status, takeover.assignedUserId, takeover.history.at(-1).action, takeoverRetry.history.length === takeover.history.length];
  const damaged = (await asset('return', 'asset-001', 200, { condition: 'DAMAGED', notes: 'Cracked hinge' })).asset;
  seen.damagedReturn = [damaged.status, damaged.assignedUserId, damaged.condition];
  await asset('assign', 'asset-001', 409, { assigneeId: employeeId });
  seen.restored = (await asset('restore', 'asset-001', 200)).asset.status;
  await asset('maintenance', 'asset-001', 200);
  await asset('retire', 'asset-001', 200);
  for (const action of ['maintenance', 'assign', 'restore', 'retire', 'handover', 'takeover', 'return']) {
    await asset(action, 'asset-001', 409, { assigneeId: employeeId });
  }
  await asset('teleport', 'asset-001', 400);

  // P-07 / P-08: exact status partition, outcomes over CLOSED only, IT report = queue scope.
  const metrics: Record<string, unknown> = {};
  for (const [role, token] of Object.entries({ employee, customer, it, cto })) {
    const summary = await call('analytics ' + role, 'GET', '/api/analytics/summary', token, 200);
    const { total, open, awaitingConfirmation, closed } = summary.partition;
    assert.equal(open + awaitingConfirmation + closed, total, role + ' partition');
    assert.equal(total, summary.totalAccessibleTickets);
    const o = summary.outcomes;
    assert.equal(o.autonomous + o.aiGuided + o.aiAssistedHuman + o.human + o.unattributedLegacy, closed, role + ' outcomes');
    assert.equal(o.human, o.humanByRole.IT_ADMIN + o.humanByRole.CTO);
    metrics[role] = { partition: summary.partition, outcomes: o };
  }
  const reports = [];
  for (const token of [it, cto]) {
    const { generatedAt, ...report } = await call('report', 'GET', '/api/reports/summary', token, 200);
    void generatedAt;
    assert.equal(report.openTickets + report.awaitingConfirmationTickets + report.closedTickets, report.ticketTotal);
    reports.push(report);
  }
  assert.deepEqual(reports[0], reports[1], 'IT report scope equals the organisation-wide queue');
  assert.deepEqual(reports[1].partition, (metrics.cto as { partition: unknown }).partition);
  await call('employee report denied', 'GET', '/api/reports/summary', employee, 403);
  seen.metrics = metrics;
  seen.report = reports[1];
  return seen;
}

test('DW-2A unit rules: partition, outcomes, response SLA, asset machine and policy', () => {
  assert.deepEqual(partitionStatuses(['NEW', 'IN_PROGRESS', 'RESOLVED_PENDING_CONFIRMATION', 'CLOSED', 'ESCALATED_TO_CTO']),
    { total: 5, open: 3, awaitingConfirmation: 1, closed: 1 });
  assert.equal(statusBucket('AWAITING_USER'), 'open');

  const at = (n: number) => new Date(Date.UTC(2026, 10, 1, 0, n)).toISOString();
  const ev = (eventType: string, toStatus: string | null, n: number, actorId: string | null = null, actorRole: OutcomeEvent['actorRole'] = null, metadata: unknown = {}): OutcomeEvent =>
    ({ eventType, toStatus, createdAt: at(n), actorId, actorRole, metadata });
  const closedBy = (actor: string) => ev('STATUS_CHANGED_TO_CLOSED', 'CLOSED', 9, actor, 'EMPLOYEE');
  const ticket = { status: 'CLOSED', requesterId: 'req' };
  assert.equal(classifyResolution(ticket, [ev('AUTOMATION_COMPLETED', 'RESOLVED_PENDING_CONFIRMATION', 1, null, null, { outcome: 'PRINTER_RECOVERED' }), closedBy('req')]), 'AUTONOMOUS');
  assert.equal(classifyResolution(ticket, [ev('AUTOMATION_COMPLETED', 'RESOLVED_PENDING_CONFIRMATION', 1, null, null, { outcome: 'GUIDANCE_DELIVERED' }), closedBy('req')]), 'AI_GUIDED');
  assert.equal(classifyResolution(ticket, [ev('AI_PROPOSED_RESOLUTION', 'RESOLVED_PENDING_CONFIRMATION', 1), closedBy('req')]), 'AI_GUIDED');
  assert.equal(classifyResolution(ticket, [
    ev('AI_PROPOSED_RESOLUTION', 'RESOLVED_PENDING_CONFIRMATION', 1), ev('STATUS_CHANGED_TO_REOPENED', 'REOPENED', 2, 'req', 'EMPLOYEE'),
    ev('STATUS_CHANGED_TO_RESOLVED_PENDING_CONFIRMATION', 'RESOLVED_PENDING_CONFIRMATION', 3, 'it', 'IT_ADMIN'), closedBy('req'),
  ]), 'AI_ASSISTED_HUMAN');
  assert.equal(classifyResolution(ticket, [ev('STATUS_CHANGED_TO_RESOLVED_PENDING_CONFIRMATION', 'RESOLVED_PENDING_CONFIRMATION', 3, 'cto', 'CTO'), closedBy('req')]), 'HUMAN');
  // Unconfirmed proposals are not outcomes; staff-closed or event-less history is legacy.
  assert.equal(classifyResolution({ status: 'RESOLVED_PENDING_CONFIRMATION', requesterId: 'req' }, [ev('AI_PROPOSED_RESOLUTION', 'RESOLVED_PENDING_CONFIRMATION', 1)]), null);
  assert.equal(classifyResolution(ticket, [ev('AI_PROPOSED_RESOLUTION', 'RESOLVED_PENDING_CONFIRMATION', 1), closedBy('it')]), 'UNATTRIBUTED_LEGACY');
  assert.equal(classifyResolution(ticket, []), 'UNATTRIBUTED_LEGACY');

  const due = Date.parse(at(30));
  assert.equal(responseBreached({ status: 'IN_PROGRESS', firstRespondedAt: at(10) }, due, Date.parse(at(60))), false);
  assert.equal(responseBreached({ status: 'IN_PROGRESS', firstRespondedAt: at(45) }, due, Date.parse(at(60))), true);
  assert.equal(responseBreached({ status: 'ASSIGNED_TO_IT', firstRespondedAt: null }, due, Date.parse(at(60))), true);
  assert.equal(responseBreached({ status: 'ASSIGNED_TO_IT', firstRespondedAt: null }, due, Date.parse(at(20))), false);
  assert.equal(responseBreached({ status: 'RESOLVED_PENDING_CONFIRMATION', firstRespondedAt: null }, due, Date.parse(at(60))), false);
  assert.equal(firstStaffResponse([ev('COMMENT_ADDED', null, 5, 'req', 'EMPLOYEE'), ev('INTERNAL_NOTE_ADDED', null, 6, 'it', 'IT_ADMIN'), ev('COMMENT_ADDED', null, 7, 'it', 'IT_ADMIN')]), at(7));

  assert.equal(validateAssetTransition('RETIRED', 'maintenance'), false);
  assert.equal(validateAssetTransition('RETIRED', 'assign'), false);
  assert.equal(validateAssetTransition('MAINTENANCE', 'assign'), false);
  assert.equal(validateAssetTransition('MAINTENANCE', 'restore'), true);
  assert.equal(validateAssetTransition('ASSIGNED', 'retire'), false);
  assert.equal(statusAfterReturn('NEEDS_REPAIR'), 'MAINTENANCE');
  assert.equal(statusAfterReturn('GOOD'), 'AVAILABLE');

  for (const role of ['IT_ADMIN', 'CTO'] as const) assert.equal(validateStatusTransition('RESOLVED_PENDING_CONFIRMATION', 'CLOSED', role, false).valid, false);
  assert.equal(validateStatusTransition('RESOLVED_PENDING_CONFIRMATION', 'CLOSED', 'EMPLOYEE', true).valid, true);
  assert.equal(canRequestServiceCategory({ roleName: 'CUSTOMER' }, { slug: 'ad-account-request' }), false);
  assert.equal(canRequestServiceCategory({ roleName: 'CUSTOMER' }, { slug: 'outlook-configuration' }), true);
  assert.equal(canRequestServiceCategory({ roleName: 'EMPLOYEE' }, { slug: 'ad-account-request' }), true);
});

test('DW-2A JSON journey: guards, notifications, SLA and metrics', async () => {
  Object.assign(process.env, dev);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-dw2a-'));
  try {
    const file = path.join(dir, 'db.json');
    fs.writeFileSync(file, JSON.stringify(runtimeFixture()));
    const app = createApiServer(file);
    const seen = await journey(app, async (id, patch) => {
      const ticket = app.store.getState().tickets.find(row => row.id === id)!;
      Object.assign(ticket, patch);
      app.store.persist();
    });
    assert.equal(seen.ticketsAddedByRetries, 1);
    assert.equal(seen.firstResponseAtCreate, null);
    assert.equal(seen.firstResponseAfterRequesterComment, null);
    assert.equal(seen.firstResponseRecorded, true);
    assert.deepEqual(seen.responseBreach, { timelyThenInProgress: false, unanswered: true, lateReply: true });
    assert.equal(seen.assigneeNotifiedOfComment, 1);
    assert.deepEqual(seen.commentNotifications, { requesterOnReply: 1, requesterOnInternalNote: 0 });
    assert.deepEqual(seen.commentAudits, ['TICKET_COMMENT_ADDED', 'TICKET_COMMENT_ADDED', 'TICKET_COMMENT_ADDED', 'TICKET_INTERNAL_NOTE_ADDED']);
    assert.deepEqual(seen.customerCatalog, ['internet-connectivity', 'outlook-configuration']);
    assert.deepEqual(seen.ownFeeds, { it: true, cto: true, employee: true });
    assert.equal(seen.handoverAck, 'ASSIGNED');
    assert.deepEqual(seen.takeoverAck, ['AVAILABLE', null, 'EMPLOYEE_ACKNOWLEDGED_TAKEOVER', true]);
    assert.deepEqual(seen.damagedReturn, ['MAINTENANCE', null, 'DAMAGED']);
    assert.equal(seen.restored, 'AVAILABLE');
    assert.equal(typeof seen.seedFirstResponse, 'string');
    const cto = (seen.metrics as Record<string, { outcomes: Record<string, number> }>).cto.outcomes;
    assert.ok(cto.aiGuided >= 1 && cto.human >= 1 && cto.aiAssistedHuman >= 1, JSON.stringify(cto));
    const report = seen.report as Record<string, unknown>;
    assert.equal(report.scope, 'ORGANISATION');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('DW-2A JSON and PostgreSQL stores produce the same journey', { timeout: 120000, skip: skipDatabase }, async t => {
  Object.assign(process.env, dev);
  const cluster = await disposablePostgres();
  const client: PrismaClient = await connectPostgres({ ...dev, STORAGE_MODE: 'postgres', DATABASE_URL: cluster.url });
  t.after(async () => { await client.$disconnect(); cluster.close(); });
  const source = runtimeFixture();
  await importJsonSnapshot(client, source);
  // The migration backfill derives the same first response as the importer and JSON store.
  const escalation = source.ticketEvents.find(row => row.ticketId === 'ticket-seed-1003' && row.eventType === 'ESCALATED_TO_CTO')!;
  const imported = await client.ticket.findUniqueOrThrow({ where: { id: 'ticket-seed-1003' } });
  assert.equal(imported.firstRespondedAt?.toISOString(), new Date(escalation.createdAt).toISOString());
  const migration = fs.readFileSync('apps/api/prisma/migrations/20261129000000_dw2a_first_response_idempotency/migration.sql', 'utf8');
  await client.$executeRawUnsafe('UPDATE "Ticket" SET "firstRespondedAt" = NULL');
  await client.$executeRawUnsafe(migration.slice(migration.indexOf('UPDATE "Ticket" t')).trim().replace(/;$/, ''));
  const backfilled = await client.ticket.findMany({ where: { firstRespondedAt: { not: null } }, select: { id: true, firstRespondedAt: true } });
  assert.deepEqual(backfilled.map(row => [row.id, row.firstRespondedAt?.toISOString()]), [['ticket-seed-1003', new Date(escalation.createdAt).toISOString()]]);
  const postgres = await createPostgresApiServer(client);
  const file = path.join(cluster.dir, 'dw2a.json');
  fs.writeFileSync(file, JSON.stringify(source));
  const json = createApiServer(file);
  const expected = await journey(json, async (id, patch) => {
    Object.assign(json.store.getState().tickets.find(row => row.id === id)!, patch);
    json.store.persist();
  });
  const actual = await journey(postgres, async (id, patch) => {
    await client.ticket.update({
      where: { id },
      data: {
        ...(patch.slaResponseDueAt ? { slaResponseDueAt: new Date(patch.slaResponseDueAt) } : {}),
        ...(patch.firstRespondedAt !== undefined ? { firstRespondedAt: patch.firstRespondedAt ? new Date(patch.firstRespondedAt) : null } : {}),
      },
    });
  });
  assert.deepEqual(actual, expected);
  const stored = await client.ticket.findMany({ where: { idempotencyKey: 'dw2a-retry-0001' }, select: { requesterId: true } });
  assert.equal(stored.length, 2, 'one keyed ticket per requester');
  t.diagnostic('DW2A_PARITY ' + JSON.stringify({ metrics: actual.metrics, responseBreach: actual.responseBreach }));
});
