import { OfficeDiagnosticWorker } from '../../apps/worker/src/office-diagnostic-worker.ts';
import { readFileSync } from 'node:fs';
import type { EmailTransportAdapter } from '../../packages/connectors/src/index.ts';
import { DevelopmentEmailTransport } from '../../packages/connectors/src/index.ts';
import { mailboxRunbook } from '../../packages/shared/src/synthetic-mailbox.ts';
import { createSyntheticMailboxFixture } from './mailbox-provision.ts';
import { join } from 'node:path';
import { unlockRunbook } from '../../packages/shared/src/synthetic-unlock.ts';
import { createSyntheticUnlockFixture, readUnlockEpoch } from './directory-unlock.ts';
import { printerRunbook } from '../../packages/shared/src/synthetic-printer.ts';
import { syntheticOutlookArticles } from '../../packages/shared/src/synthetic-outlook.ts';
import { AutomationWorker } from '../../apps/worker/src/automation-worker.ts';
import { AutomationRepository } from '../../apps/api/src/automation-repository.ts';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createServer, type Server } from 'node:http';
import { createServer as createTlsServer, type ServerOptions } from 'node:https';
import { setTimeout as delay } from 'node:timers/promises';
import { createWebServer } from '../../apps/web/src/server.ts';
import { connectPostgres, createPostgresApiServer } from '../../apps/api/src/postgres-runtime.ts';
import { NotificationWorker } from '../../apps/worker/src/notification-worker.ts';
import { createRehearsalSmtp } from '../../apps/worker/src/rehearsal-smtp.ts';
import { disposablePostgres } from '../../tests/support/disposable-postgres.ts';
import { rehearsalCertificate, startRehearsalSink } from '../../tests/support/staging-transport.ts';
import { startTestIssuer } from '../../tests/support/oidc-issuer.ts';
import { importJsonSnapshot, verifyImportedSnapshot } from '../json-import.ts';
import { officeDataset } from './dataset.ts';
import { createOfficeNetwork } from './network.ts';

export const demoPassword = 'fictional-office-demo';
const loopback = '127.0.0.1';
const listen = async (server: Server, port: number) => {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, loopback, () => { server.removeListener('error', reject); resolve(); });
  });
  return (server.address() as AddressInfo).port;
};
const closeServer = async (server: Server) => {
  await new Promise<void>(resolve => server.close(() => resolve()));
};

interface FederatedIdentity {
  issuer: string;
  clientId: string;
  serverTls: ServerOptions;
  subjects: ReadonlyMap<string, string>;
}

export async function startOffice(preferredPort = 0, autoWorker = false, authenticatedMail = false, federated?: FederatedIdentity, enableAutomation = false, enablePrivilegedUnlock = false, retained?: { cluster: Awaited<ReturnType<typeof disposablePostgres>>; persistentDiagnosticFixture?: true; resume?: boolean; directoryWitness?: string; recoveryOnly?: boolean; expectedSystemId?: string; mailTransport?: Pick<EmailTransportAdapter,'sendEmail'|'reconcileEmail'> }, enableMailbox = false) {
  if (enableMailbox && !enablePrivilegedUnlock) throw new Error('MAILBOX_REQUIRES_PRIVILEGED_HARNESS');
  if (retained && !enablePrivilegedUnlock && !(retained.persistentDiagnosticFixture &&
    retained.expectedSystemId && !enableAutomation && !federated && !authenticatedMail && !enableMailbox)) {
    throw new Error('SYNTHETIC_RECOVERY_REQUIRES_UNLOCK_FIXTURE');
  }
  if (enablePrivilegedUnlock && !enableAutomation) throw new Error('SYNTHETIC_UNLOCK_REQUIRES_AUTOMATION');
  if (enableAutomation && (federated || authenticatedMail)) throw new Error('AUTOMATION_REQUIRES_LOCAL_SYNTHETIC_OFFICE');
  const cleanup: Array<() => unknown | Promise<unknown>> = [];
  const close = async () => {
    // Drain the worker, then shut down everything it can reach.
    const errors: unknown[] = [];
    for (const release of cleanup.splice(0).reverse()) {
      try { await release(); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, 'Synthetic shutdown failed');
  };
  try {
    // Bind once and keep the assigned port while OIDC and persistence initialize.
    let web: Server | undefined;
    const handle: Parameters<typeof createServer>[1] = (req, res) => {
      if (web) web.emit('request', req, res);
      else res.writeHead(503).end('Synthetic office is starting');
    };
    const certPath=process.env.SOCC_SYNTHETIC_HTTPS_CERT;
    const keyPath=process.env.SOCC_SYNTHETIC_HTTPS_KEY;
    if(!!certPath!==!!keyPath)throw new Error('Synthetic HTTPS requires both certificate and key');
    const tls=federated?.serverTls??(certPath&&keyPath?{cert:readFileSync(certPath),key:readFileSync(keyPath)}:undefined);
    const portal=tls?createTlsServer(tls,handle):createServer(handle);
    const closePortal = () => closeServer(portal);
    cleanup.push(closePortal);
    const port = await listen(portal, preferredPort);
    const publicUrl = tls ? `https://${loopback}:${port}` : `http://${loopback}:${port}`;
    const fixture = officeDataset();
    const accounts = new Map(fixture.snapshot.users.map(user => [user.email, { subject: user.oidcSubject, active: user.isActive }]));
    const issuer = federated ?? await startTestIssuer({ redirect: publicUrl + '/api/auth/oidc/callback', clientId: 'synthetic-office', accounts, password: demoPassword });
    if ('close' in issuer) cleanup.push(() => issuer.close());
    const cluster = retained?.cluster ?? await disposablePostgres();
    if (!retained) cleanup.push(() => cluster.close());
    const cert = rehearsalCertificate(cluster.dir);
    const auth = authenticatedMail ? { user: 'synthetic-relay', pass: randomBytes(24).toString('base64url') } : undefined;
    const sink = await startRehearsalSink(cert, { auth });
    cleanup.push(() => sink.close());
    const settings = {
      NODE_ENV: 'test', AUTH_MODE: 'oidc', MAIL_PROVIDER: 'mock', STORAGE_MODE: 'postgres',
      DATABASE_URL: cluster.url, OIDC_ISSUER_URL: issuer.issuer, OIDC_CLIENT_ID: federated?.clientId ?? 'synthetic-office',
      OIDC_ALLOW_INSECURE_LOOPBACK: federated ? 'false' : 'true', APP_PUBLIC_URL: publicUrl, AIIT_REHEARSAL_SMTP_PORT: String(sink.port),
      AIIT_REHEARSAL_SMTP_USER: auth?.user, AIIT_REHEARSAL_SMTP_PASSWORD: auth?.pass,
      AIIT_REHEARSAL_SMTP_CA: cert.caFile, OIDC_CLIENT_SECRET: undefined,
    };
    const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
    const setEnv = (values: NodeJS.ProcessEnv) => {
      for (const [key, value] of Object.entries(values)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    };
    setEnv(settings);
    cleanup.push(() => setEnv(previous));
    const client = await connectPostgres(settings);
    cleanup.push(() => client.$disconnect());
    if (retained?.expectedSystemId) {
      const [row] = await client.$queryRaw<{ id: string }[]>`SELECT system_identifier::text AS id FROM pg_control_system()`;
      if (row.id !== retained.expectedSystemId) throw new Error('SYNTHETIC_POSTGRES_IDENTITY_MISMATCH');
    }
    const snapshot = {
      ...officeDataset(issuer.issuer).snapshot,
      knowledgeArticles: enableAutomation ? syntheticOutlookArticles.map(article => ({
        ...article, createdAt: '2026-11-23T00:00:00.000Z', updatedAt: '2026-11-23T00:00:00.000Z',
      })) : [],
    };
    if (enableAutomation) snapshot.serviceCategories.push({
      id: 'cat-synthetic-printer-queue', slug: printerRunbook.category, name: 'Synthetic Printer & Queue',
      description: 'Read-only checks of the authorized synthetic printer and print queue.',
      defaultSeverity: 'LOW', aiEligible: true, requiresApprovalRole: null, formSchema: [],
      slaResponseMinutes: 30, slaResolutionMinutes: 180, createdAt: '2026-11-23T00:00:00.000Z',
    });
    if (enablePrivilegedUnlock) snapshot.serviceCategories.push({
      id: 'cat-synthetic-self-unlock', slug: unlockRunbook.category, name: 'Fictional Account Unlock',
      description: 'Request an IT-reviewed unlock of your own fictional fixture account.',
      defaultSeverity: 'MEDIUM', aiEligible: false, requiresApprovalRole: 'IT_ADMIN', formSchema: [],
      slaResponseMinutes: 60, slaResolutionMinutes: 480, createdAt: '2026-11-23T00:00:00.000Z',
    });
    if (enableMailbox) snapshot.serviceCategories.push({
      id: 'cat-synthetic-mailbox', slug: mailboxRunbook.category, name: 'Fictional Mailbox Provisioning',
      description: 'Request an IT-reviewed fictional mailbox for your own synthetic account.',
      defaultSeverity: 'MEDIUM', aiEligible: false, requiresApprovalRole: 'IT_ADMIN', formSchema: [],
      slaResponseMinutes: 60, slaResolutionMinutes: 480, createdAt: '2026-11-23T00:00:00.000Z',
    });
    if (federated) {
      for (const user of snapshot.users) {
        const subject = federated.subjects.get(user.email);
        user.oidcSubject = subject ?? 'unbound-' + user.id;
        if (!subject) delete user.oidcIssuer;
      }
    }
    if (retained?.resume) {
      // Rebind only the disposable fixture identities to the new loopback issuer.
      await client.user.updateMany({ where: { id: { in: snapshot.users.map(user => user.id) } }, data: { oidcIssuer: issuer.issuer } });
      for (const user of await client.user.findMany({ select: { email: true, isActive: true } })) {
        const identity = accounts.get(user.email);
        // In the lifecycle rehearsal the application database is the live access gate.
        // The local issuer keeps the two reserved synthetic identities able to prove identity.
        const lifecycleSubject=process.env.AIIT_SOCC_LIFECYCLE==='1' && ['employee9@example.test','employee10@example.test'].includes(user.email);
        if (identity) identity.active = lifecycleSubject || user.isActive;
      }
    }
    const counts = retained?.resume ? null : await importJsonSnapshot(client, snapshot);
    if (!retained?.resume) await verifyImportedSnapshot(client, snapshot);
    const directoryPath = join(cluster.dir, 'fictional-directory.json');
    const epoch = enablePrivilegedUnlock && retained?.resume ? readUnlockEpoch(directoryPath) : null;
    const network = createOfficeNetwork(snapshot.sbus.map(sbu => sbu.id), epoch ?? undefined);
    const unlockDirectory = enablePrivilegedUnlock ? createSyntheticUnlockFixture(network.fixture.id, snapshot.users, directoryPath, retained?.directoryWitness ? { path: retained.directoryWitness, resume: !!retained.resume } : undefined) : undefined;
    const mailboxDirectory = enableMailbox ? await createSyntheticMailboxFixture(client, network.fixture.id, snapshot.users, !!retained?.resume) : undefined;
    if (retained?.directoryWitness && retained.resume && mailboxDirectory) await mailboxDirectory.fixture.inspect('FIC-001');
    const automation = enableAutomation ? new AutomationRepository(client, network.fixture, unlockDirectory?.fixture, mailboxDirectory?.fixture, !!retained?.recoveryOnly) : undefined;
    const createAutomationWorker = () => automation ? new AutomationWorker(automation) : undefined;
    const api = await createPostgresApiServer(client, automation?.fixture, unlockDirectory?.fixture, mailboxDirectory?.fixture, !!retained?.recoveryOnly);
    cleanup.push(() => closeServer(api.server));
    const apiPort = await listen(api.server, 0);
    web = createWebServer(`http://${loopback}:${apiPort}`, true);
    // Drain the browser-facing server before shutting down API and storage.
    cleanup.splice(cleanup.indexOf(closePortal), 1);
    cleanup.push(closePortal);
    const transport = retained?.mailTransport ?? (retained?.expectedSystemId ? new DevelopmentEmailTransport({
      mode: 'mock', smtpHost: '127.0.0.1', smtpPort: 1025, fromAddress: 'noreply@example.test',
    }) : createRehearsalSmtp(settings)!);
    const worker = new NotificationWorker(client, transport);
    if (autoWorker) {
      const officeDiagnostics = new OfficeDiagnosticWorker(client);
      const controller = new AbortController();
      const automationWorker = createAutomationWorker();
      const run = (async () => {
        while (!controller.signal.aborted) {
          try { await officeDiagnostics.runOnce(); } catch { console.error('Office diagnostic worker retrying after an operational error'); }
          try { await automationWorker?.runOnce(controller.signal); } catch { console.error('Synthetic automation worker retrying after an operational error'); }
          try { if (await worker.runOnce()) continue; } catch { console.error('Synthetic worker retrying after an operational error'); }
          await delay(250, undefined, { signal: controller.signal }).catch(() => {});
        }
      })();
      cleanup.push(async () => { controller.abort(); await run; });
    }
    const setDirectoryActive = async (email: string, isActive: boolean) => {
      const account = accounts.get(email);
      const user = await client.user.findUnique({ where: { email }, select: { id: true, sbuId: true } });
      if (!account || !user) throw new Error('Unknown synthetic directory account');
      await client.$transaction(async tx => {
        await tx.user.update({ where: { id: user.id }, data: { isActive } });
        await tx.auditLog.create({ data: {
          action: isActive ? 'SYNTHETIC_DIRECTORY_ENABLED' : 'SYNTHETIC_DIRECTORY_DISABLED',
          resource: 'User', resourceId: user.id, sbuId: user.sbuId,
          details: { source: 'synthetic-directory' },
        } });
      });
      account.active = isActive;
    };
    const registerDirectoryAccount = (email: string, subject: string, active = true) => {
      accounts.set(email, { subject, active });
    };
    return { publicUrl, counts, issuer, client, sink, worker, network, automation, createAutomationWorker, unlockDirectory, mailboxDirectory,
      close, snapshot, version: cluster.version, setDirectoryActive, registerDirectoryAccount,
      async connectRestoredSnapshot() {
        return connectPostgres({ ...settings, DATABASE_URL: cluster.restoreBackup() });
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
