/**
 * Independent 3-Day Audit Probe Harness (Non-destructive, isolated fixtures only)
 * Date: 2026-11-10
 * Never touches .data/enterprise-db.json or .env.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';
import { createApiServer } from '../../../../apps/api/src/app.ts';
import { PostgresRepository } from '../../../../apps/api/src/postgres-repository.ts';

process.env.NODE_ENV = 'test';
process.env.AUTH_MODE = 'dev_oidc';
process.env.MAIL_PROVIDER = 'mock';

const bin = process.env.PG_BINDIR ?? '/opt/homebrew/bin';
const pg = (cmd: string, args: string[], env?: NodeJS.ProcessEnv) =>
  execFileSync(path.join(bin, cmd), args, {
    encoding: 'utf8',
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

const probes: Array<{
  id: string;
  title: string;
  severity: string;
  reproduced: boolean;
  evidence: Record<string, unknown>;
}> = [];

async function runProbes() {
  // Probe 1: Custom Form Schema Validation Bypass in API
  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-audit-p1-'));
    const app = createApiServer(path.join(dir, 'db.json'));
    try {
      const login = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        body: { email: 'tawsif.zawad@upstra.com' },
      });
      const token = login.data.token;
      // cat-ad-account has required fields: targetAdGroup (text, required: true), businessJustification (textarea, required: true)
      const createRes = await app.inject({
        method: 'POST',
        url: '/api/tickets',
        token,
        body: {
          title: 'Request AD access with empty customFormPayload',
          description: 'Testing whether required category formSchema fields are validated.',
          serviceCategoryId: 'cat-ad-account',
          customFormPayload: {},
        },
      });
      probes.push({
        id: 'DEF-006',
        title: 'Service catalog category formSchema required fields are neither rendered in UI nor validated by API',
        severity: 'MEDIUM',
        reproduced: createRes.status === 201,
        evidence: {
          httpStatus: createRes.status,
          serviceCategoryId: 'cat-ad-account',
          submittedCustomFormPayload: {},
          persistedCustomFormPayload: createRes.data?.ticket?.customFormPayload,
        },
      });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  // Probe 2: Proxy-collapsed IP Rate Limit & Unbounded rateLimitMap
  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-audit-p2-'));
    const app = createApiServer(path.join(dir, 'db.json'));
    try {
      let status429At = -1;
      for (let i = 1; i <= 255; i++) {
        const res = await app.inject({
          method: 'GET',
          url: '/api/health',
          headers: { 'x-forwarded-for': `203.0.113.${i}` },
        });
        if (res.status === 429) {
          status429At = i;
          break;
        }
      }
      probes.push({
        id: 'DEF-007',
        title: 'API rate limiter buckets all proxied users under 127.0.0.1 socket IP and never prunes expired map entries',
        severity: 'MEDIUM',
        reproduced: status429At === 251,
        evidence: {
          distinctForwardedIpsTested: 251,
          rateLimitedOnRequestNumber: status429At,
          reason: 'req.socket.remoteAddress is always 127.0.0.1 behind apps/web proxy',
        },
      });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  // Probe 3: OIDC Pending Login Map Unauthenticated Capacity Exhaustion (1024 cap)
  {
    const { EnterpriseAuthAdapter } = await import('../../../../apps/api/src/enterprise-auth.ts');
    const adapter = new EnterpriseAuthAdapter({
      issuer: 'http://127.0.0.1:59999/realms/aiit-local',
      clientId: 'aiit-local',
      publicUrl: 'http://127.0.0.1:4300',
      allowLoopbackHttp: true,
      sessionSeconds: 1800,
    });
    const oidc = await import('openid-client');
    const mockCfg = new oidc.Configuration(
      {
        issuer: 'http://127.0.0.1:59999/realms/aiit-local',
        authorization_endpoint: 'http://127.0.0.1:59999/realms/aiit-local/protocol/openid-connect/auth',
        token_endpoint: 'http://127.0.0.1:59999/realms/aiit-local/protocol/openid-connect/token',
        jwks_uri: 'http://127.0.0.1:59999/realms/aiit-local/protocol/openid-connect/certs',
        response_types_supported: ['code'],
        id_token_signing_alg_values_supported: ['RS256'],
        code_challenge_methods_supported: ['S256'],
      },
      'aiit-local'
    );
    oidc.allowInsecureRequests(mockCfg);
    (adapter as unknown as { config: () => Promise<unknown> }).config = async () => mockCfg;
    for (let i = 0; i < 1024; i++) {
      await adapter.begin();
    }
    let capacityError: string | null = null;
    try {
      await adapter.begin();
    } catch (err: unknown) {
      capacityError = err instanceof Error ? err.message : String(err);
    }
    probes.push({
      id: 'DEF-008',
      title: 'Unauthenticated GET /api/auth/oidc/login can exhaust 1,024 pending OIDC state slots and block all logins for 5 minutes (503 OIDC_UNAVAILABLE / OIDC_LOGIN_CAPACITY)',
      severity: 'MEDIUM',
      reproduced: capacityError === 'OIDC_LOGIN_CAPACITY',
      evidence: {
        maxPendingLogins: 1024,
        request1025ErrorMessage: capacityError,
      },
    });
  }

  // Probe 4: PostgreSQL Repository vs JSON API Behavioral Parity & Trigger Conflicts
  {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-audit-pg-'));
    const cluster = path.join(root, 'cluster');
    const socketDir = path.join(root, 'sock');
    fs.mkdirSync(socketDir, { recursive: true });
    const port = String(55400 + Math.floor(Math.random() * 400));
    let started = false;
    try {
      pg('initdb', ['-D', cluster, '-U', 'aiit_test', '-A', 'trust', '--no-locale', '-E', 'UTF8']);
      pg('pg_ctl', ['-D', cluster, '-l', path.join(root, 'pg.log'), '-o', `-F -h 127.0.0.1 -p ${port} -k ${socketDir}`, '-w', 'start']);
      started = true;
      pg('psql', ['-h', '127.0.0.1', '-p', port, '-U', 'aiit_test', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', 'CREATE DATABASE aiit_probe']);
      const dbUrl = `postgresql://aiit_test@127.0.0.1:${port}/aiit_probe?schema=public`;
      execFileSync(path.resolve('node_modules/.bin/prisma'), ['migrate', 'deploy', '--schema', 'apps/api/prisma/schema.prisma'], {
        env: { ...process.env, DATABASE_URL: dbUrl },
        stdio: 'pipe',
      });

      const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
      await prisma.$connect();
      try {
        await prisma.sBU.create({
          data: { id: 'sbu-tech-001', code: 'SBU-TECH', name: 'Tech', description: 'Tech', slaTier: 'MISSION_CRITICAL' },
        });
        await prisma.sBU.create({
          data: { id: 'sbu-corp-003', code: 'SBU-CORP', name: 'Corp', description: 'Corp', slaTier: 'STANDARD' },
        });
        await prisma.role.createMany({
          data: [
            { id: 'role-employee', name: 'EMPLOYEE', description: 'Emp', permissions: [] },
            { id: 'role-it-admin', name: 'IT_ADMIN', description: 'IT', permissions: [] },
            { id: 'role-cto', name: 'CTO', description: 'CTO', permissions: [] },
          ],
        });
        await prisma.user.createMany({
          data: [
            {
              id: 'user-emp-1',
              email: 'emp1@example.test',
              displayName: 'Emp 1',
              oidcIssuer: 'https://issuer-a.example.test',
              oidcSubject: 'shared-sub-123',
              sbuId: 'sbu-tech-001',
              roleId: 'role-employee',
              isActive: true,
            },
            {
              id: 'user-it-1',
              email: 'it1@example.test',
              displayName: 'IT 1',
              sbuId: 'sbu-corp-003',
              roleId: 'role-it-admin',
              isActive: true,
            },
            {
              id: 'user-cto-1',
              email: 'cto1@example.test',
              displayName: 'CTO 1',
              sbuId: 'sbu-corp-003',
              roleId: 'role-cto',
              isActive: true,
            },
          ],
        });
        await prisma.serviceCategory.create({
          data: {
            id: 'cat-ad-account',
            slug: 'ad-account-request',
            name: 'AD Account',
            description: 'AD',
            defaultSeverity: 'MEDIUM',
            aiEligible: false,
            requiresApprovalRole: 'IT_ADMIN',
            formSchema: [],
            slaResponseMinutes: 60,
            slaResolutionMinutes: 480,
          },
        });

        const repo = new PostgresRepository(prisma);
        const empActorId = 'user-emp-1';
        const itActorId = 'user-it-1';

        // 4A: Create ticket in PostgresRepository for an approval-required category (cat-ad-account)
        const created = await repo.createTicket(empActorId, {
          title: 'Need AD group access',
          description: 'Please add me to AD group with password=supersecret',
          serviceCategoryId: 'cat-ad-account',
          severity: 'LOW',
        });
        const aiLogsCount = await prisma.aIActionLog.count({ where: { ticketId: created.id } });
        const approvalsCount = await prisma.approval.count({ where: { ticketId: created.id } });
        const auditRecord = await prisma.auditLog.findFirst({ where: { resourceId: created.id } });

        probes.push({
          id: 'DEF-002',
          title: 'PostgresRepository.createTicket bypasses AI triage, severity floor enforcement, AIActionLog recording, and automatic Approval creation',
          severity: 'HIGH',
          reproduced: created.status === 'NEW' && aiLogsCount === 0 && approvalsCount === 0,
          evidence: {
            postgresTicketStatus: created.status,
            expectedJsonApiStatus: 'ASSIGNED_TO_IT',
            postgresAiActionLogsCreated: aiLogsCount,
            postgresApprovalsCreated: approvalsCount,
            postgresTicketDescriptionRedactedInPlace: created.description.includes('[REDACTED_SECRET]'),
            auditIpAddress: auditRecord?.ipAddress ?? null,
          },
        });

        // 4B: Escalate ticket to CTO in PostgresRepository and check notification recipient
        await repo.transition(itActorId, created.id, 0, 'TRIAGED', 'Triaged');
        await repo.transition(itActorId, created.id, 1, 'ASSIGNED_TO_IT', 'Assigned to IT');
        await repo.transition(itActorId, created.id, 2, 'IN_PROGRESS', 'Working on it');
        await repo.transition(
          itActorId,
          created.id,
          3,
          'ESCALATED_TO_CTO',
          'Core switch failure requires executive sign-off'
        );
        const escNotifs = await prisma.notification.findMany({
          where: { ticketId: created.id },
          orderBy: { createdAt: 'asc' },
        });
        const lastNotif = escNotifs[escNotifs.length - 1];
        probes.push({
          id: 'DEF-003',
          title: 'PostgresRepository CTO escalation notifies the ticket requester (IN_APP_ONLY) instead of the CTO user (EMAIL_AND_IN_APP)',
          severity: 'HIGH',
          reproduced: lastNotif?.recipientId === 'user-emp-1' && lastNotif?.channel === 'IN_APP_ONLY',
          evidence: {
            notificationRecipientId: lastNotif?.recipientId,
            notificationRecipientEmail: lastNotif?.recipientEmail,
            notificationChannel: lastNotif?.channel,
            notificationSubject: lastNotif?.subject,
            expectedRecipientId: 'user-cto-1',
          },
        });

        // 4C: Multi-issuer oidcSubject collision due to @unique on oidcSubject alone
        let multiIssuerError: string | null = null;
        try {
          await prisma.user.create({
            data: {
              id: 'user-emp-2',
              email: 'emp2@example.test',
              displayName: 'Emp 2',
              oidcIssuer: 'https://issuer-b.example.test',
              oidcSubject: 'shared-sub-123',
              sbuId: 'sbu-tech-001',
              roleId: 'role-employee',
              isActive: true,
            },
          });
        } catch (err: unknown) {
          multiIssuerError = (err as { code?: string })?.code ?? String(err);
        }
        probes.push({
          id: 'DEF-004',
          title: 'Prisma schema enforces global @unique on User.oidcSubject instead of composite @@unique([oidcIssuer, oidcSubject])',
          severity: 'MEDIUM',
          reproduced: multiIssuerError === 'P2002',
          evidence: {
            firstUser: { oidcIssuer: 'https://issuer-a.example.test', oidcSubject: 'shared-sub-123' },
            secondUser: { oidcIssuer: 'https://issuer-b.example.test', oidcSubject: 'shared-sub-123' },
            prismaErrorCode: multiIssuerError,
          },
        });

        // 4D: ON DELETE CASCADE vs APPEND_ONLY_HISTORY trigger conflict on Ticket deletion
        let deleteTicketError: string | null = null;
        try {
          await prisma.ticket.delete({ where: { id: created.id } });
        } catch (err: unknown) {
          deleteTicketError = err instanceof Error ? err.message : String(err);
        }
        probes.push({
          id: 'DEF-005',
          title: 'Foreign key ON DELETE CASCADE / SET NULL actions conflict with BEFORE DELETE/UPDATE APPEND_ONLY_HISTORY triggers',
          severity: 'LOW',
          reproduced: Boolean(deleteTicketError && deleteTicketError.includes('APPEND_ONLY_HISTORY')),
          evidence: {
            operation: 'prisma.ticket.delete',
            errorSnippet: deleteTicketError?.slice(0, 220),
          },
        });
      } finally {
        await prisma.$disconnect();
      }
    } finally {
      if (started) {
        pg('pg_ctl', ['-D', cluster, '-m', 'immediate', '-w', 'stop']);
      }
      fs.rmSync(root, { recursive: true, force: true });
    }
  }

  console.log(JSON.stringify({ executedAt: new Date().toISOString(), probes }, null, 2));
}

await runProbes();
