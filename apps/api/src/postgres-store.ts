import { isPrivilegedAction } from '../../../packages/shared/src/synthetic-mailbox.ts';
import type { AutomationAdmission, AutomationRepository } from './automation-repository.ts';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Prisma, type PrismaClient } from '@prisma/client';
import { isDeepStrictEqual } from 'node:util';
import { ticketAccessScope, type KnowledgeArticle, type User } from '../../../packages/shared/src/index.ts';
import type { DatabaseState, RequestScope, RequestStore, TicketPageFilters } from './store.ts';

type Tx = Prisma.TransactionClient;
type Row = { id: string };

export function applicationUser({ role, sbu, oidcIssuer, oidcSubject, adDistinguishedName, preferredLanguage, autoJoinPending, createdAt, updatedAt, ...user }: Prisma.UserGetPayload<{ include: { role: true; sbu: true } }>): User {
  return {
    ...user, roleName: role.name, sbuCode: sbu.code,
    oidcSubject: oidcSubject ?? '',
    ...(preferredLanguage === 'en' || preferredLanguage === 'bn' ? { preferredLanguage } : {}),
    ...(oidcIssuer ? { oidcIssuer } : {}),
    ...(adDistinguishedName ? { adDistinguishedName } : {}),
    ...(autoJoinPending ? { autoJoinPending } : {}),
    createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString(),
  };
}

const newest = [{ createdAt: 'desc' }, { id: 'desc' }] as const;
const oldest = [{ createdAt: 'asc' }, { id: 'asc' }] as const;
const json = (value: unknown) => value as Prisma.InputJsonValue;
const nullableJson = (value: unknown) => value == null ? Prisma.DbNull : json(value);

function splitChanges<T extends Row>(before: T[], after: T[]) {
  const existing = new Map(before.map(row => [row.id, row]));
  return {
    inserted: after.filter(row => !existing.has(row.id)),
    updated: after.filter(row => existing.has(row.id) && !isDeepStrictEqual(existing.get(row.id), row)),
  };
}

function project<T>(value: unknown): T {
  // Prisma rows use Dates; the HTTP workflow consumes ISO strings and plain JSON.
  return JSON.parse(JSON.stringify(value)) as T;
}

function unversion<T extends Row>(rows: (T & { version: number })[]) {
  return rows.map(({ version, ...row }) => { void version; return row; });
}

async function readState(tx: Tx, { pathname, method, developmentSessionDigest }: RequestScope): Promise<DatabaseState> {
  const ticketDetail = /^\/api\/tickets\/([^/]+)(?:\/([^/]+))?$/.exec(pathname);
  let ticketKey: string | undefined;
  try { if (ticketDetail) ticketKey = decodeURIComponent(ticketDetail[1]); } catch { /* HTTP validation handles malformed input */ }
  const ticketWhere = ticketKey ? { OR: [{ id: ticketKey }, { ticketNumber: ticketKey }] } : undefined;
  const scopedRead = method === 'GET' && ['/api/tickets', '/api/analytics/summary', '/api/approvals', '/api/assets', '/api/notifications', '/api/kb', '/api/sla/status', '/api/reports/summary'].includes(pathname);
  const approvalDecision = method === 'POST' && /^\/api\/approvals\/([^/]+)\/(?:decide|revoke)$/.exec(pathname);
  const assetAck = method === 'POST' && /^\/api\/assets\/([^/]+)\/acknowledge$/.exec(pathname);
  const assetLifecycle = method === 'POST' && /^\/api\/assets\/([^/]+)\/lifecycle$/.exec(pathname);
  let approvalId: string | undefined;
  let assetId: string | undefined;
  try {
    if (approvalDecision) approvalId = decodeURIComponent(approvalDecision[1]);
    if (assetAck) assetId = decodeURIComponent(assetAck[1]);
    if (assetLifecycle) assetId = decodeURIComponent(assetLifecycle[1]);
  } catch { /* HTTP validation handles malformed input */ }
  const creating = method === 'POST' && pathname === '/api/tickets';
  const detail = !!ticketKey && method === 'GET' && !ticketDetail?.[2];
  const assigning = !!ticketKey && method === 'POST' && ticketDetail?.[2] === 'assign';
  const ticketFilter = ticketKey ? { ticket: ticketWhere } : undefined;
  const notificationRead = /^\/api\/notifications\/([^/]+)\/read$/.exec(pathname);
  let notificationId: string | undefined;
  try { if (notificationRead) notificationId = decodeURIComponent(notificationRead[1]); } catch { /* HTTP validation handles malformed input */ }
  // Ask AIIT may cite fresh, verified endpoint evidence of the requester's ticket.
  const aiAsk = method === 'POST' && pathname === '/api/ai/ask';
  const aiPreflight = pathname === '/api/ai/preflight';
  // The Outlook check reads the requester's own device before its probes.
  // Plug-and-play: joining makes an owner (roles) and a device; the CTO's review changes both.
  const deviceAdmin = pathname === '/api/agent/auto-enroll' || pathname.startsWith('/api/admin/devices/');
  // Assigning checks whether the owner has help requests or equipment, which keep their business unit.
  const deviceAssign = method === 'PATCH' && pathname.startsWith('/api/admin/devices/');
  const deviceScope = aiPreflight || aiAsk || pathname === '/api/ai/tier1-preflight' || pathname.startsWith('/api/device-health')
    // Sign-in keeps the computer this browser is pinned to, so it has to see that computer.
    || ['/api/agent/portal-launch', '/api/auth/device-launch', '/api/auth/login'].includes(pathname) || deviceAdmin;
  const terminalScope = aiAsk || pathname === '/api/audit-logs' || pathname.startsWith('/api/device-health') || pathname.startsWith('/api/terminal') || pathname.startsWith('/api/approvals') || creating || !!ticketKey;
  const [users, sbus, roles, categories, tickets, events, comments, attachments, assets, approvals, notifications, aiLogs, audits, articles, sessions, counter, devices, enrollTokens, terminalJobs, terminalPolicyRow, autonomousAuths] = await Promise.all([
    !scopedRead || developmentSessionDigest
      ? tx.user.findMany({
        where: scopedRead ? { sessions: { some: { id: developmentSessionDigest, kind: null } } } : undefined,
        include: { role: true, sbu: true }, orderBy: [...oldest],
      }) : [],
    scopedRead ? [] : tx.sBU.findMany({ orderBy: [...oldest] }),
    pathname === '/api/auth/me' || pathname.startsWith('/api/admin/users') || deviceAdmin ? tx.role.findMany() : [],
    creating || detail || aiPreflight || ['/api/catalog','/api/sla/policies','/api/sla/status','/api/sla/review'].includes(pathname) ? tx.serviceCategory.findMany({ orderBy: [...oldest] }) : [],
    ticketWhere || approvalId || aiAsk || deviceAssign || pathname.startsWith('/api/terminal') || ['/api/sla/status', '/api/sla/review', '/api/reports/summary'].includes(pathname) ? tx.ticket.findMany({
      where: ticketWhere ?? (approvalId ? { approvals: { some: { id: approvalId } } } : undefined), orderBy: [...newest],
    }) : [],
    detail || assigning || aiAsk || pathname.startsWith('/api/terminal') || (method === 'POST' && ticketDetail?.[2] === 'socc-recovery') ? tx.ticketEvent.findMany({ where: ticketFilter, orderBy: [...oldest] })
      : pathname === '/api/reports/summary' ? tx.ticketEvent.findMany({ where: { toStatus: { in: ['RESOLVED_PENDING_CONFIRMATION','REOPENED'] } }, orderBy: [...oldest] }) : [],
    detail ? tx.ticketComment.findMany({ where: ticketFilter, orderBy: [...oldest] }) : [],
    ticketKey ? tx.ticketAttachment.findMany({ where: { ticketId: ticketKey }, orderBy: [...oldest] }) : pathname === '/api/reports/summary' ? tx.ticketAttachment.findMany({ orderBy: [...oldest] }) : [],
    assetId ? tx.asset.findMany({ where: { id: assetId } }) : ['/api/assets','/api/reports/summary'].includes(pathname) || pathname.startsWith('/api/terminal') || deviceAssign ? tx.asset.findMany({ orderBy: [...oldest] }) : [],
    detail || approvalId || pathname === '/api/reports/summary' || pathname === '/api/device-health' || pathname.startsWith('/api/terminal') ? tx.approval.findMany({
      where: pathname === '/api/reports/summary' ? { status: 'PENDING' } : ticketFilter ?? (approvalId ? { id: approvalId } : undefined),
      orderBy: [...newest],
    }) : [],
    notificationId ? tx.notification.findMany({ where: { id: notificationId } }) : [],
    detail ? tx.aIActionLog.findMany({ where: ticketFilter, orderBy: [...newest] }) : [],
    pathname === '/api/audit-logs' || pathname.startsWith('/api/terminal') ? tx.auditLog.findMany({ orderBy: [...newest], take: 100 })
      : pathname === '/api/reports/summary' ? tx.auditLog.findMany({ where: { action:'TICKET_STATUS_TRANSITION',details:{path:['toStatus'],equals:'RESOLVED_PENDING_CONFIRMATION'} } })
      // All-time AI reliability totals: every AI-bearing audit row, not the latest 100.
      : pathname === '/api/analytics/ai' ? tx.auditLog.findMany({ where: { action: { in: ['AI_ASSIST_CONVERSATION', 'TICKET_CREATED'] } }, orderBy: [...newest] }) : [],
    creating ? tx.knowledgeArticle.findMany({ where: { isApproved: true }, orderBy: [...oldest] })
      // Help-guide authoring reads every row (drafts and archived too); scope is enforced in kb-authoring.ts.
      : pathname === '/api/kb/manage' || pathname === '/api/kb' && method === 'POST' || /^\/api\/kb\/[\w-]+$/.test(pathname) && method === 'PATCH'
        ? tx.knowledgeArticle.findMany({ orderBy: [...oldest] }) : [],
    developmentSessionDigest
      ? tx.authSession.findMany({ where: { id: developmentSessionDigest, kind: null } }) : [],
    creating ? tx.ticketCounter.findUniqueOrThrow({ where: { id: 'tickets' } }) : null,
    terminalScope || deviceScope ? tx.managedDevice.findMany({ orderBy: [...oldest] }) : [],
    terminalScope ? tx.deviceEnrollmentToken.findMany({ orderBy: [...oldest] }) : [],
    terminalScope ? tx.terminalExecutionJob.findMany({ orderBy: [...newest] }) : [],
    terminalScope || deviceScope ? tx.terminalSystemPolicyState.findUnique({ where: { id: 'singleton' } }) : null,
    terminalScope ? tx.terminalAutonomousAuthorization.findMany({ orderBy: [...newest] }) : [],
  ]);
  return {
    users: users.map(applicationUser), sbus: project(sbus), roles: project(roles),
    serviceCategories: project(categories), tickets: project(unversion(tickets)),
    ticketEvents: project(events), ticketComments: project(comments), ticketAttachments: project(attachments), assets: project(unversion(assets)),
    approvals: project(unversion(approvals)), notifications: project(notifications), aiActionLogs: project(aiLogs),
    auditLogs: project(audits), knowledgeArticles: project(articles),
    authSessions: sessions.map(({ id, userId, expiresAt, activeDeviceId }) => ({ id, userId, expiresAt: expiresAt.getTime(), ...(activeDeviceId ? { activeDeviceId } : {}) })),
    ticketNumberHighWatermark: counter?.value,
    ...(terminalScope || deviceScope ? {
      // A NULL approval status is an older, approved device: left out, as in the JSON store.
      managedDevices: project<Record<string, unknown>[]>(devices).map(({ approvalStatus, ...device }) => (approvalStatus ? { ...device, approvalStatus } : device)) as unknown as DatabaseState['managedDevices'],
      deviceEnrollmentTokens: project(enrollTokens),
      terminalExecutionJobs: project(terminalJobs),
      terminalAutonomousAuthorizations: project(autonomousAuths),
      ...(terminalPolicyRow ? { terminalPolicy: (() => { const { id: _id, updatedAt: _u, ...rest } = project<Record<string, unknown>>(terminalPolicyRow); return rest as unknown as DatabaseState['terminalPolicy']; })() } : {}),
    } : {}),
  };
}

async function commitChanges(tx: Tx, before: DatabaseState, after: DatabaseState) {
  const tickets = splitChanges(before.tickets, after.tickets);
  if (tickets.inserted.length) await tx.ticket.createMany({ data: tickets.inserted.map(ticket => ({
    ...ticket, customFormPayload: json(ticket.customFormPayload),
  })) });
  for (const { id, status, severity, assigneeId, escalationReason, aiSuggestedFix, updatedAt, resolvedAt, closedAt, slaResponseDueAt, slaResolutionDueAt, slaBreached, slaBreachedAt, slaEscalatedAt } of tickets.updated) {
    await tx.ticket.update({
      where: { id },
      data: {
        status, severity, assigneeId, escalationReason, aiSuggestedFix, updatedAt, resolvedAt, closedAt,
        slaResponseDueAt: slaResponseDueAt ? new Date(slaResponseDueAt) : null,
        slaResolutionDueAt: slaResolutionDueAt ? new Date(slaResolutionDueAt) : null,
        slaBreached: slaBreached ?? false,
        slaBreachedAt: slaBreachedAt ? new Date(slaBreachedAt) : null,
        slaEscalatedAt: slaEscalatedAt ? new Date(slaEscalatedAt) : null,
        version: { increment: 1 },
      },
    });
  }

  const users = splitChanges(before.users, after.users);
  for (const { id, email, displayName, oidcSubject, sbuId, roleId, isActive, autoJoinPending, createdAt, updatedAt } of users.inserted) {
    await tx.user.create({ data: { id, email, displayName, oidcSubject, sbuId, roleId, isActive, autoJoinPending: autoJoinPending ?? false, createdAt: new Date(createdAt), updatedAt: new Date(updatedAt) } });
  }
  // A change of role, business unit or isActive ends the person's sessions (revoke_changed_identity_sessions).
  for (const { id, preferredLanguage, roleId, displayName, sbuId, isActive, autoJoinPending } of users.updated) {
    await tx.user.update({ where: { id }, data: { preferredLanguage, roleId, displayName, sbuId, isActive, autoJoinPending: autoJoinPending ?? false } });
  }

  const categories = splitChanges(before.serviceCategories, after.serviceCategories);
  for (const row of categories.updated) {
    await tx.serviceCategory.update({
      where: { id: row.id },
      data: { slaResponseMinutes: row.slaResponseMinutes, slaResolutionMinutes: row.slaResolutionMinutes },
    });
  }

  const approvals = splitChanges(before.approvals, after.approvals);
  if (approvals.inserted.length) {
    await tx.approval.createMany({ data: approvals.inserted.map(row => ({
      ...row,
      expiresAt: row.expiresAt ? new Date(row.expiresAt) : null,
      actionParams: row.actionParams ? json(row.actionParams) : Prisma.JsonNull,
      consumedAt: row.consumedAt ? new Date(row.consumedAt) : null,
    })) });
  }
  for (const { id, status, approverId, decisionNotes, decidedAt, consumedAt, expectedVersion } of approvals.updated) {
    await tx.approval.update({
      where: { id, status: 'PENDING' },
      data: {
        status,
        approverId,
        decisionNotes,
        decidedAt: decidedAt ? new Date(decidedAt) : null,
        consumedAt: consumedAt ? new Date(consumedAt) : null,
        expectedVersion: expectedVersion ?? 0,
        version: { increment: 1 },
      },
    });
  }
  const assets = splitChanges(before.assets, after.assets);
  if (assets.inserted.length) {
    await tx.asset.createMany({ data: assets.inserted.map(row => ({
      ...row,
      history: json(row.history),
      location: row.location ?? null,
      lifecycleNotes: row.lifecycleNotes ?? null,
      lastMaintenanceAt: row.lastMaintenanceAt ? new Date(row.lastMaintenanceAt) : null,
      retiredAt: row.retiredAt ? new Date(row.retiredAt) : null,
    })) });
  }
  for (const row of assets.updated) {
    await tx.asset.update({
      where: { id: row.id },
      data: {
        assignedUserId: row.assignedUserId,
        status: row.status,
        handoverAckStatus: row.handoverAckStatus,
        handoverNotes: row.handoverNotes,
        updatedAt: new Date(row.updatedAt),
        history: json(row.history),
        location: row.location ?? null,
        condition: row.condition ?? 'GOOD',
        lifecycleNotes: row.lifecycleNotes ?? null,
        lastMaintenanceAt: row.lastMaintenanceAt ? new Date(row.lastMaintenanceAt) : null,
        retiredAt: row.retiredAt ? new Date(row.retiredAt) : null,
        version: { increment: 1 },
      },
    });
  }

  const events = splitChanges(before.ticketEvents, after.ticketEvents).inserted;
  if (events.length) await tx.ticketEvent.createMany({ data: events.map(row => ({ ...row, metadata: nullableJson(row.metadata) })) });
  const comments = splitChanges(before.ticketComments, after.ticketComments).inserted;
  if (comments.length) await tx.ticketComment.createMany({ data: comments.map(row => ({ ...row, attachments: nullableJson(row.attachments) })) });
  const attachments = splitChanges(before.ticketAttachments || [], after.ticketAttachments || []).inserted;
  if (attachments.length) {
    await tx.ticketAttachment.createMany({ data: attachments.map(row => ({
      id: row.id,
      ticketId: row.ticketId,
      uploaderId: row.uploaderId,
      fileName: row.fileName,
      mimeType: row.mimeType,
      sizeBytes: row.sizeBytes,
      contentBase64: row.contentBase64,
      sha256: row.sha256,
      createdAt: new Date(row.createdAt),
    })) });
  }
  const articleChanges = splitChanges(before.knowledgeArticles, after.knowledgeArticles);
  const articleData = (row: typeof after.knowledgeArticles[number]) => {
    const managed = row as typeof row & { status?: string; authorId?: string | null; sbuScope?: string[] };
    return { slug: row.slug, title: row.title, category: row.category, tags: row.tags, content: row.content, isApproved: row.isApproved,
      sbuScope: managed.sbuScope ?? [], status: managed.status ?? (row.isApproved ? 'APPROVED' : 'DRAFT'), authorId: managed.authorId ?? null,
      updatedAt: new Date(row.updatedAt) };
  };
  for (const row of articleChanges.inserted) await tx.knowledgeArticle.create({ data: { id: row.id, ...articleData(row), createdAt: new Date(row.createdAt) } });
  for (const row of articleChanges.updated) await tx.knowledgeArticle.update({ where: { id: row.id }, data: articleData(row) });
  const aiLogs = splitChanges(before.aiActionLogs, after.aiActionLogs).inserted;
  if (aiLogs.length) await tx.aIActionLog.createMany({ data: aiLogs.map(row => ({ ...row, toolOutput: nullableJson(row.toolOutput) })) });
  const audits = splitChanges(before.auditLogs, after.auditLogs).inserted;
  if (audits.length) await tx.auditLog.createMany({ data: audits.map(row => ({ ...row, details: nullableJson(row.details) })) });

  const notifications = splitChanges(before.notifications, after.notifications);
  if (notifications.inserted.length) {
    await tx.notification.createMany({ data: notifications.inserted });
    const deliveries = notifications.inserted.filter(row => row.status === 'QUEUED');
    if (deliveries.length) await tx.notificationJob.createMany({ data: deliveries.map(row => ({ id: row.id, notificationId: row.id })) });
  }

  for (const { id, readAt } of notifications.updated) {
    await tx.notification.update({ where: { id }, data: { readAt } });
  }

  const sessions = after.authSessions ?? [];
  const remaining = new Set(sessions.map(row => row.id));
  const removed = (before.authSessions ?? []).filter(row => !remaining.has(row.id)).map(row => row.id);
  if (removed.length) await tx.authSession.deleteMany({ where: { id: { in: removed }, kind: null } });
  const inserted = splitChanges(before.authSessions ?? [], sessions).inserted;
  if (inserted.length) await tx.authSession.deleteMany({ where: { kind: null, expiresAt: { lte: new Date() } } });
  for (const row of inserted) {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${row.userId} FOR UPDATE`;
    await tx.authSession.create({ data: { ...row, expiresAt: new Date(row.expiresAt) } });
  }

  const devicesDiff = splitChanges(before.managedDevices || [], after.managedDevices || []);
  for (const dev of devicesDiff.inserted) {
    await tx.managedDevice.create({ data: {
      ...dev,
      capabilities: json(dev.capabilities),
      credentialExpiresAt: dev.credentialExpiresAt ? new Date(dev.credentialExpiresAt) : null,
      lastHeartbeatAt: dev.lastHeartbeatAt ? new Date(dev.lastHeartbeatAt) : null,
      enrolledAt: new Date(dev.enrolledAt),
      revokedAt: dev.revokedAt ? new Date(dev.revokedAt) : null,
      createdAt: new Date(dev.createdAt),
      updatedAt: new Date(dev.updatedAt),
    } });
  }
  for (const dev of devicesDiff.updated) {
    await tx.managedDevice.update({ where: { id: dev.id }, data: {
      hostname: dev.hostname,
      sbuId: dev.sbuId,
      approvalStatus: dev.approvalStatus ?? null,
      displayName: dev.displayName,
      osVersion: dev.osVersion,
      arch: dev.arch,
      assignedUserId: dev.assignedUserId,
      assetId: dev.assetId,
      status: dev.status,
      capabilities: json(dev.capabilities),
      agentVersion: dev.agentVersion,
      credentialId: dev.credentialId,
      credentialHash: dev.credentialHash,
      credentialExpiresAt: dev.credentialExpiresAt ? new Date(dev.credentialExpiresAt) : null,
      signingKeyId: dev.signingKeyId,
      lastHeartbeatAt: dev.lastHeartbeatAt ? new Date(dev.lastHeartbeatAt) : null,
      lastIpAddress: dev.lastIpAddress,
      revokedAt: dev.revokedAt ? new Date(dev.revokedAt) : null,
      revokedReason: dev.revokedReason,
      emergencyStopped: dev.emergencyStopped,
      updatedAt: new Date(dev.updatedAt),
    } });
  }

  const tokenDiff = splitChanges(before.deviceEnrollmentTokens || [], after.deviceEnrollmentTokens || []);
  for (const tok of tokenDiff.inserted) {
    await tx.deviceEnrollmentToken.create({ data: {
      ...tok,
      expiresAt: new Date(tok.expiresAt),
      consumedAt: tok.consumedAt ? new Date(tok.consumedAt) : null,
      createdAt: new Date(tok.createdAt),
    } });
  }
  for (const tok of tokenDiff.updated) {
    await tx.deviceEnrollmentToken.update({ where: { id: tok.id }, data: {
      consumedAt: tok.consumedAt ? new Date(tok.consumedAt) : null,
      consumedByDeviceId: tok.consumedByDeviceId,
    } });
  }

  const jobDiff = splitChanges(before.terminalExecutionJobs || [], after.terminalExecutionJobs || []);
  for (const job of jobDiff.inserted) {
    await tx.terminalExecutionJob.create({ data: {
      ...job,
      parameters: json(job.parameters),
      attempts: json(job.attempts),
      verification: nullableJson(job.verification),
      dispatchedEnvelope: nullableJson(job.dispatchedEnvelope),
      cancelRequestedAt: job.cancelRequestedAt ? new Date(job.cancelRequestedAt) : null,
      startedAt: job.startedAt ? new Date(job.startedAt) : null,
      finishedAt: job.finishedAt ? new Date(job.finishedAt) : null,
      createdAt: new Date(job.createdAt),
      updatedAt: new Date(job.updatedAt),
    } });
  }
  for (const job of jobDiff.updated) {
    await tx.terminalExecutionJob.update({ where: { id: job.id }, data: {
      status: job.status,
      approvalId: job.approvalId,
      policyDecision: job.policyDecision,
      policyReason: job.policyReason,
      attempts: json(job.attempts),
      verification: nullableJson(job.verification),
      rollbackStatus: job.rollbackStatus,
      rollbackNotes: job.rollbackNotes,
      exitCode: job.exitCode,
      stdoutPreview: job.stdoutPreview,
      stderrPreview: job.stderrPreview,
      durationMs: job.durationMs,
      dispatchedEnvelope: nullableJson(job.dispatchedEnvelope),
      cancelRequestedAt: job.cancelRequestedAt ? new Date(job.cancelRequestedAt) : null,
      cancelRequestedById: job.cancelRequestedById,
      startedAt: job.startedAt ? new Date(job.startedAt) : null,
      finishedAt: job.finishedAt ? new Date(job.finishedAt) : null,
      updatedAt: new Date(job.updatedAt),
    } });
  }

  const authDiff = splitChanges(before.terminalAutonomousAuthorizations || [], after.terminalAutonomousAuthorizations || []);
  for (const auth of authDiff.inserted) {
    await tx.terminalAutonomousAuthorization.create({ data: {
      ...auth,
      terms: json(auth.terms),
      reservations: json(auth.reservations),
      decidedAt: auth.decidedAt ? new Date(auth.decidedAt) : null,
      revokedAt: auth.revokedAt ? new Date(auth.revokedAt) : null,
      createdAt: new Date(auth.createdAt),
      updatedAt: new Date(auth.updatedAt),
    } });
  }
  for (const auth of authDiff.updated) {
    // Fence: the row must still carry the generation this (serializable) request read.
    const prior = (before.terminalAutonomousAuthorizations || []).find(a => a.id === auth.id);
    const updated = await tx.terminalAutonomousAuthorization.updateMany({
      where: { id: auth.id, generation: prior?.generation ?? auth.generation },
      data: {
        status: auth.status,
        generation: auth.generation,
        usedExecutions: auth.usedExecutions,
        usedDryRuns: auth.usedDryRuns,
        reservedFiles: auth.reservedFiles,
        reservedBytes: auth.reservedBytes,
        reservations: json(auth.reservations),
        decidedById: auth.decidedById,
        decidedAt: auth.decidedAt ? new Date(auth.decidedAt) : null,
        revokedAt: auth.revokedAt ? new Date(auth.revokedAt) : null,
        revokedById: auth.revokedById,
        revokedReason: auth.revokedReason,
        updatedAt: new Date(auth.updatedAt),
      },
    });
    if (updated.count !== 1) throw new Error('AUTONOMOUS_AUTHORIZATION_CONFLICT');
  }

  if (after.terminalPolicy && !isDeepStrictEqual(before.terminalPolicy, after.terminalPolicy)) {
    const p = after.terminalPolicy;
    await tx.terminalSystemPolicyState.upsert({
      where: { id: 'singleton' },
      create: {
        id: 'singleton',
        ...p,
        emergencyStopActivatedAt: p.emergencyStopActivatedAt ? new Date(p.emergencyStopActivatedAt) : null,
      },
      update: {
        ...p,
        emergencyStopActivatedAt: p.emergencyStopActivatedAt ? new Date(p.emergencyStopActivatedAt) : null,
      },
    });
  }
}

function visibleTicketSql(user: User) {
  const scope = ticketAccessScope(user);
  if (scope === 'all') return Prisma.sql`TRUE`;
  if (scope === 'none') return Prisma.sql`FALSE`;
  return Prisma.sql`t."requesterId" = ${user.id} AND t."sbuId" = ${user.sbuId}`;
}

class RollbackResponse extends Error {}

/** PostgreSQL SQLSTATE 40001 (serialization_failure) or 40P01 (deadlock_detected), as surfaced by Prisma. */
export function isSerializationFailure(error: Prisma.PrismaClientKnownRequestError) {
  return error.code === 'P2034' || (error.code === 'P2010' && ['40001', '40P01'].includes(String(error.meta?.code)));
}

/** Request-scoped relational projection. Writes use targeted DML in the same
 * serializable transaction as the route, including its audit and outbox intent. */
export class PostgresRequestStore implements RequestStore {
  private readonly context = new AsyncLocalStorage<{ tx: Tx; state: DatabaseState; automationAdmissions: AutomationAdmission[]; afterCommit: (() => void)[] }>();
  private ticketCreationTail: Promise<void> = Promise.resolve();

  private readonly client: PrismaClient;

  private readonly automation?: AutomationRepository;

  constructor(client: PrismaClient, automation?: AutomationRepository) {
    this.client = client;
    this.automation = automation;
  }

  async hasOtherActiveAsset(assetId: string, assigneeId: string) {
    const row=await this.transactionClient.asset.findFirst({where:{id:{not:assetId},assignedUserId:assigneeId,
      status:{in:['ASSIGNED','HANDOVER_PENDING_ACK','TAKEOVER_PENDING_ACK']}},select:{id:true}});
    return !!row;
  }

  /** Defers an in-memory side effect (for example live terminal output) until this request's
   * transaction commits, so a rolled-back or retried attempt leaves no trace outside PostgreSQL. */
  afterCommit(effect: () => void) {
    const request = this.context.getStore();
    if (request) request.afterCommit.push(effect);
    else effect();
  }

  queueAutomationAdmission(admission: AutomationAdmission) {
    const request = this.context.getStore();
    if (!request || !this.automation) throw new Error('AUTOMATION_TRANSACTION_REQUIRED');
    request.automationAdmissions.push(admission);
  }

  get transactionClient() {
    const request = this.context.getStore();
    if (!request) throw new Error('POSTGRES_TRANSACTION_REQUIRED');
    return request.tx;
  }

  getState() {
    const request = this.context.getStore();
    if (!request) throw new Error('POSTGRES_TRANSACTION_REQUIRED');
    return request.state;
  }

  persist() { void this.transactionClient; }

  async ticketPage(user: User, { status, severity, sbuId, category, assigneeId, search, page, pageSize }: TicketPageFilters) {
    const tx = this.transactionClient;
    const filters = [visibleTicketSql(user)];
    if (status) filters.push(Prisma.sql`t.status::text = ${status}`);
    if (severity) filters.push(Prisma.sql`t.severity::text = ${severity}`);
    if (assigneeId) filters.push(Prisma.sql`t."assigneeId" = ${assigneeId}`);
    if (sbuId) filters.push(Prisma.sql`t."sbuId" = ${sbuId}`);
    if (category) filters.push(Prisma.sql`t."serviceCategoryId" IN (SELECT id FROM "ServiceCategory" WHERE id = ${category} OR slug = ${category})`);
    if (search) filters.push(Prisma.sql`strpos(lower(t."ticketNumber" || ' ' || t.title || ' ' || t.description), ${search}) > 0`);
    const where = Prisma.join(filters, ' AND ');
    const [{ total }] = await tx.$queryRaw<{ total: number }[]>`SELECT count(*)::int AS total FROM "Ticket" t WHERE ${where}`;
    const offset = (page - 1) * pageSize;
    if (offset >= total) return { items: [], total };
    const items = await tx.$queryRaw<Record<string, unknown>[]>`
      SELECT t.*, u."displayName" AS "requesterName", u.email AS "requesterEmail",
             s.code AS "sbuCode", c.name AS "categoryName"
      FROM (
        SELECT t.* FROM "Ticket" t WHERE ${where}
        ORDER BY t."createdAt" DESC, t.id DESC LIMIT ${pageSize} OFFSET ${offset}
      ) t
      JOIN "User" u ON u.id = t."requesterId"
      JOIN "SBU" s ON s.id = t."sbuId"
      JOIN "ServiceCategory" c ON c.id = t."serviceCategoryId"
      ORDER BY t."createdAt" DESC, t.id DESC`;
    return { items: items.map(({ version, ...item }) => { void version; return item; }), total };
  }

  async approvedKnowledgeItems() {
    const rows = await this.transactionClient.knowledgeArticle.findMany({
      where: { isApproved: true },
      orderBy: [...oldest],
    });
    return project<KnowledgeArticle[]>(rows);
  }

  async approvalItems(user: User) {
    const rows = await this.transactionClient.approval.findMany({
      include: {
        ticket: { select: { ticketNumber: true, title: true, sbuId: true } },
        executionAuthorization: { select: { run: { select: { state: true, outcome: true } } } },
      },
      orderBy: [...newest],
    });
    return project<unknown[]>(unversion(rows).filter(row => !isPrivilegedAction(row.actionType) ||
      (user.roleName === 'IT_ADMIN' && user.sbuId === row.ticket.sbuId &&
        this.automation?.unlock?.fixture.canReview(user.id, user.sbuId)))
      .map(({ ticket, executionAuthorization, ...approval }) => ({
        ...approval, ticketNumber: ticket.ticketNumber, ticketTitle: ticket.title,
        ...(isPrivilegedAction(approval.actionType) ? { execution: executionAuthorization?.run ?? null } : {}),
      })));
  }

  async assetItems(user: User) {
    const global = user.roleName === 'IT_ADMIN' || user.roleName === 'CTO';
    const rows = await this.transactionClient.asset.findMany({
      where: global ? undefined : { assignedUserId: user.id, sbuId: user.sbuId },
      orderBy: [...oldest],
    });
    return project<unknown[]>(unversion(rows));
  }

  async notificationFeed(user: User) {
    const global = user.roleName === 'IT_ADMIN' || user.roleName === 'CTO';
    const where = global ? { OR: [{ NOT: { channel: 'IN_APP_ONLY', ticketId: null } }, { recipientId: user.id }] }
      : { recipientId: user.id };
    const tx = this.transactionClient;
    const [rows, deliveredTransportCount] = await Promise.all([
      tx.notification.findMany({ where, orderBy: [...newest], take: global ? 50 : undefined }),
      tx.notification.count({ where: { ...where, status: 'SENT', channel: 'EMAIL_AND_IN_APP' } }),
    ]);
    return { items: project<unknown[]>(rows), deliveredTransportCount };
  }

  async ticketAnalytics(user: User) {
    const tx = this.transactionClient;
    const where = visibleTicketSql(user);
    const groups = await tx.$queryRaw<{ status: string; code: string; count: number }[]>`
      SELECT t.status, s.code, count(*)::int AS count
      FROM "Ticket" t JOIN "SBU" s ON s.id = t."sbuId"
      WHERE ${where} GROUP BY t.status, s.code`;
    const [{ pendingApprovals }] = await tx.$queryRaw<{ pendingApprovals: number }[]>`
      SELECT count(*)::int AS "pendingApprovals"
      FROM "Approval" a JOIN "Ticket" t ON t.id = a."ticketId"
      WHERE a.status = 'PENDING' AND ${where}`;
    const byStatus: Record<string, number> = Object.create(null);
    const bySbu: Record<string, number> = Object.create(null);
    let totalAccessibleTickets = 0;
    for (const { status, code, count } of groups) {
      totalAccessibleTickets += count;
      byStatus[status] = (byStatus[status] ?? 0) + count;
      bySbu[code] = (bySbu[code] ?? 0) + count;
    }
    return {
      totalAccessibleTickets,
      aiResolvedPendingConfirmation: byStatus.RESOLVED_PENDING_CONFIRMATION ?? 0,
      assignedToIT: (byStatus.ASSIGNED_TO_IT ?? 0) + (byStatus.IN_PROGRESS ?? 0),
      escalatedToCTO: byStatus.ESCALATED_TO_CTO ?? 0,
      pendingApprovals, byStatus, bySbu,
    };
  }

  async isHealthy(recycleIdlePool?: () => boolean) {
    try { await this.client.$queryRaw`SELECT 1`; return true; }
    catch {
      if (recycleIdlePool?.()) await this.client.$disconnect().catch(() => {});
      return false;
    }
  }

  async transaction(operation: () => Promise<boolean>, scope: RequestScope = { pathname: '/', method: 'GET' }) {
    // Ticket numbering uses one shared counter. Wait before taking a database
    // snapshot so same-process creates do not take stale snapshots of that row.
    let release: (() => void) | undefined;
    if (scope.method === 'POST' && scope.pathname === '/api/tickets') {
      const previous = this.ticketCreationTail;
      this.ticketCreationTail = new Promise<void>(resolve => { release = resolve; });
      await previous;
    }
    const afterCommit: (() => void)[] = [];
    let committed = false;
    try {
      await this.client.$transaction(async tx => {
        afterCommit.length = 0;
        const before = await readState(tx, scope);
        const state = structuredClone(before);
        const automationAdmissions: AutomationAdmission[] = [];
        await this.context.run({ tx, state, automationAdmissions, afterCommit }, async () => {
          if (!await operation()) throw new RollbackResponse();
          await commitChanges(tx, before, state);
          if (this.automation) for (const admission of automationAdmissions) await this.automation.admit(tx, admission);
        });
      }, { isolationLevel: 'Serializable', timeout: 15000 });
      committed = true;
    } catch (error) {
      if (error instanceof RollbackResponse) return;
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        // Only serialization failures and deadlocks are safe to replay: PostgreSQL aborted the
        // whole transaction, so nothing was written. Unique violations (P2002) and missing rows
        // (P2025) can be genuine duplicates or races and are never retried.
        if (isSerializationFailure(error)) throw new Error('PERSISTENCE_CONFLICT_RETRYABLE');
        if (['P2002', 'P2025'].includes(error.code)) throw new Error('PERSISTENCE_CONFLICT');
      }
      throw new Error('POSTGRES_TRANSACTION_FAILED');
    } finally {
      if (committed) for (const effect of afterCommit) effect();
      release?.();
    }
  }
}
