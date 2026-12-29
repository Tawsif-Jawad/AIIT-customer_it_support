import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const TICKET_TABLES_IN_DELETE_ORDER = [
  'AutomationReconciliationDisposition',
  'AutomationExecutionAuthorization',
  'AutomationPolicyDecision',
  'AutomationStepAttempt',
  'AutomationRun',
  'NotificationJob',
  'Notification',
  'SlaJob',
  'TicketAttachment',
  'TicketComment',
  'AIActionLog',
  'TicketEvent',
  'Approval',
  'Ticket',
];

const PRESERVED_TABLES = [
  'SBU',
  'Role',
  'User',
  'ServiceCategory',
  'Asset',
  'KnowledgeArticle',
  'SyntheticMailboxSnapshot',
  'SyntheticMailboxWitness',
];

/**
 * Transaction-safe cleanup of an active disposable synthetic AIIT PostgreSQL cluster.
 * Archives all existing tickets, queue items, approvals, comments, attachments, notifications,
 * background jobs, and audit logs before clearing them inside a single SERIALIZABLE transaction,
 * while preserving all identities, roles, SBUs, assets, KB articles, service categories, and DB triggers.
 */
export function cleanLiveAiitDatabase({ clusterDir, pgPort, archiveDir }) {
  if (!clusterDir || !/^\/[-_a-z0-9/.]+$/i.test(clusterDir) || !existsSync(join(clusterDir, 'pg', 'PG_VERSION'))) {
    throw Error('Refusing cleanup: target is not a valid disposable synthetic PostgreSQL cluster directory');
  }
  const portStr = String(pgPort);
  if (!/^\d+$/.test(portStr)) throw Error('Invalid disposable PostgreSQL port');

  const psql = sql =>
    execFileSync('psql', ['-h', clusterDir, '-p', portStr, '-U', 'aiit_test', '-X', '-Aqt', '-v', 'ON_ERROR_STOP=1', '-d', 'aiit_test', '-c', sql], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    }).trim();

  const countSnapshot = tables =>
    JSON.parse(
      psql(
        `SELECT json_build_object(${tables
          .map(t => `'${t}', (SELECT count(*)::int FROM "${t}")`)
          .join(', ')})::text;`
      )
    );

  const preservedBefore = countSnapshot(PRESERVED_TABLES);
  const ticketBefore = countSnapshot([...TICKET_TABLES_IN_DELETE_ORDER, 'AuditLog']);

  // 1. Archive existing rows before clearing
  let archiveFile = null;
  const totalToArchive = Object.values(ticketBefore).reduce((a, b) => a + b, 0);
  if (archiveDir && totalToArchive > 0) {
    mkdirSync(archiveDir, { recursive: true, mode: 0o700 });
    const tables = {};
    for (const tbl of [...TICKET_TABLES_IN_DELETE_ORDER, 'AuditLog']) {
      tables[tbl] = JSON.parse(psql(`SELECT COALESCE(json_agg(t), '[]'::json)::text FROM "${tbl}" t;`));
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    archiveFile = join(archiveDir, `aiit-live-clean-${stamp}-${randomUUID().slice(0, 8)}.json`);
    writeFileSync(
      archiveFile,
      JSON.stringify({ archivedAt: new Date().toISOString(), preservedCounts: preservedBefore, clearedCounts: ticketBefore, tables }, null, 2),
      { mode: 0o600, flag: 'wx' }
    );
  }

  // 2. Single atomic SERIALIZABLE transaction clearing tickets, queues, approvals, notifications, comments, attachments, and jobs
  const deleteSql = [
    'BEGIN ISOLATION LEVEL SERIALIZABLE;',
    'SELECT pg_advisory_xact_lock(611102026);',
    "SET LOCAL session_replication_role = 'replica';",
    ...TICKET_TABLES_IN_DELETE_ORDER.map(t => `DELETE FROM "${t}";`),
    'DELETE FROM "AuditLog";',
    `INSERT INTO "TicketCounter" (id, value) VALUES ('tickets', 1000) ON CONFLICT (id) DO UPDATE SET value = 1000;`,
    'COMMIT;',
  ].join('\n');
  psql(deleteSql);

  // 3. Verify preserved office entities are untouched and all append-only/security triggers remain enabled
  const preservedAfter = countSnapshot(PRESERVED_TABLES);
  const ticketAfter = countSnapshot([...TICKET_TABLES_IN_DELETE_ORDER, 'AuditLog']);
  if (JSON.stringify(preservedBefore) !== JSON.stringify(preservedAfter)) {
    throw Error(`Preserved inventory count mismatch after cleanup: before=${JSON.stringify(preservedBefore)} after=${JSON.stringify(preservedAfter)}`);
  }
  const guardsEnabled = psql(`
    SELECT bool_and(tgenabled IN ('O', 'A'))::text
    FROM pg_trigger
    WHERE tgname IN (
      'audit_append_only',
      'event_append_only',
      'ai_append_only',
      'approval_once',
      'custody_append_only',
      'custody_delete_guard',
      'revoke_changed_identity_sessions',
      'advance_ticket_floor'
    );
  `);
  if (guardsEnabled !== 'true') {
    throw Error('Database integrity/append-only triggers are not all origin-enabled after cleanup');
  }

  return {
    archiveFile,
    preservedCounts: preservedAfter,
    clearedBefore: ticketBefore,
    remainingAfter: ticketAfter,
    triggersVerified: true,
  };
}

/**
 * Explicit Clean Manual-Testing Startup Mode for AIIT synthetic office.
 * Imports all synthetic SBUs, roles, 129 user identities (employees, IT admins, CTO),
 * 180 assets, 9 service categories, 4 knowledge base articles, synthetic network,
 * AD unlock directory, and mailbox fixtures — WITHOUT generating the 240 seeded tickets
 * or 40 seeded approvals.
 */
export async function startCleanManualOffice({ aiitRoot, aiitPort, retainedRoot, liveMailTransport, enableLifecycle=false }) {
  const toUrl = rel => pathToFileURL(resolve(aiitRoot, rel)).href;

  const [
    { disposablePostgres, localPostgres },
    { connectPostgres },
    { officeDataset },
    { importJsonSnapshot, verifyImportedSnapshot },
    { syntheticOutlookArticles },
    { printerRunbook },
    { unlockRunbook },
    { mailboxRunbook },
    { createSyntheticUnlockFixture },
    { createSyntheticMailboxFixture },
    { startOffice },
  ] = await Promise.all([
    import(toUrl('tests/support/disposable-postgres.ts')),
    import(toUrl('apps/api/src/postgres-runtime.ts')),
    import(toUrl('scripts/synthetic/dataset.ts')),
    import(toUrl('scripts/json-import.ts')),
    import(toUrl('packages/shared/src/synthetic-outlook.ts')),
    import(toUrl('packages/shared/src/synthetic-printer.ts')),
    import(toUrl('packages/shared/src/synthetic-unlock.ts')),
    import(toUrl('packages/shared/src/synthetic-mailbox.ts')),
    import(toUrl('scripts/synthetic/directory-unlock.ts')),
    import(toUrl('scripts/synthetic/mailbox-provision.ts')),
    import(toUrl('scripts/synthetic/office.ts')),
  ]);

  const enterpriseCategories=[
    ['directory','Office account'],
    ['mail','Office email'],
    ['files','Department folder'],
  ].map(([key,name])=>({
    id:'cat-socc-'+key,slug:'socc-live-'+key,name,description:'Synthetic office support',
    defaultSeverity:'LOW',aiEligible:true,requiresApprovalRole:null,formSchema:[],
    slaResponseMinutes:30,slaResolutionMinutes:180,createdAt:'2026-11-27T00:00:00.000Z',
  }));
  for(const [key,name,severity,options] of [
    ['endpoint-health','Computer and application support','MEDIUM',['Slow or unresponsive','Disk space','Application or service unavailable','System configuration']],
    ['software-request','Software requests','MEDIUM',['Install','Remove','Configure','Check version']],
    ['printer-peripheral','Printer and peripheral support','MEDIUM',['Cannot print','Print job stalled','Scanner or peripheral problem']],
    ['windows-support','Windows and Outlook support','MEDIUM',['Windows sign-in or startup','Outlook setup or sign-in','Outlook send or receive','Windows device or service']],
    ['remote-access','VPN and remote access support','MEDIUM',['Cannot connect','Sign-in failure','Routing','DNS','Unrecognized access']],
    ['security-report','Report a security concern','HIGH',['Suspicious email','Unrecognized sign-in','Unauthorized access','Possible malware','Lost equipment','Credential disclosure']],
  ]) enterpriseCategories.push({
    id:'cat-socc-'+key,slug:'socc-live-'+key,name,description:'IT staff review',
    defaultSeverity:severity,aiEligible:false,requiresApprovalRole:key==='software-request'?'IT_ADMIN':null,slaResponseMinutes:30,slaResolutionMinutes:180,
    formSchema:[{key:'problemType',label:'Request type',type:'select',required:true,options},
      ...(key==='software-request'?[{key:'software',label:'Software',type:'select',required:true,
        options:['SOCC Office Diagnostic','Managed network utilities','Managed print client','Other software for IT review']}]:[])],
    createdAt:'2026-11-28T00:00:00.000Z',
  });
  if(enableLifecycle)enterpriseCategories.push({
    id:'cat-socc-lifecycle',slug:'socc-live-lifecycle',name:'Office account lifecycle',
    description:'Fictional account recovery, employee starts and employee departures',
    defaultSeverity:'MEDIUM',aiEligible:false,requiresApprovalRole:null,slaResponseMinutes:30,slaResolutionMinutes:180,
    formSchema:[
      {key:'lifecycleAction',label:'Account action',type:'select',required:true,options:['password-reset','onboard','offboard']},
      {key:'lifecycleTarget',label:'Approved employee slot (IT only)',type:'select',required:false,options:['FIC-009','FIC-010']},
    ],createdAt:'2026-11-27T00:00:00.000Z',
  });
  const manifest = retainedRoot && join(retainedRoot,'aiit-pg.json');
  const lifecycleMarker=retainedRoot&&join(retainedRoot,'lifecycle-preview-v1');
  if(enableLifecycle&&!retainedRoot)throw Error('Lifecycle requires a retained preview workspace');
  const saved = manifest && existsSync(manifest) ? JSON.parse(readFileSync(manifest,'utf8')) : null;
  if (saved && (typeof saved.dir !== 'string' || dirname(saved.dir) !== retainedRoot ||
      !/^aiit-day5-[a-z0-9]+$/i.test(saved.dir.split('/').at(-1)) || !/^\d+$/.test(saved.systemId))) {
    throw Error('Invalid retained AIIT cluster manifest');
  }
  const cluster = saved ? localPostgres(saved.dir,saved.port) : await disposablePostgres(retainedRoot || process.env.TMPDIR || '/tmp');
  const prevNodeEnv = process.env.NODE_ENV;
  function releaseCluster() {
    if (!retainedRoot) cluster.close();
    else if (cluster.isRunning()) cluster.pg('pg_ctl',['-D',join(cluster.dir,'pg'),'-m','fast','-w','stop']);
  }
  async function open(importedCounts) {
    const office = await startOffice(aiitPort,true,false,undefined,true,true,{cluster,resume:true,mailTransport:liveMailTransport},true);
    return {...office,counts:importedCounts,mode:'clean-manual',async close() {
      try {await office.close();}
      finally {releaseCluster();}
    }};
  }
  if (saved) {
    if(enableLifecycle&&!existsSync(lifecycleMarker))throw Error('Use a dedicated lifecycle preview');
    if (cluster.systemId() !== saved.systemId) throw Error('Retained AIIT data identity changed');
    if (!cluster.isRunning()) cluster.start();
    cluster.assertOwnedServer();
    try {
      const client=await connectPostgres({NODE_ENV:'test',STORAGE_MODE:'postgres',MAIL_PROVIDER:'mock',DATABASE_URL:cluster.url});
      try {await client.serviceCategory.createMany({data:enterpriseCategories,skipDuplicates:true});}
      finally {await client.$disconnect();}
      return await open(null);
    } catch (error) {releaseCluster();throw error;}
  }
  let seedClient;
  try {
    process.env.NODE_ENV = 'test';
    const baseDataset = officeDataset().snapshot;
    if(enableLifecycle){
      const reserved=new Set(['FIC-009','FIC-010']);
      for(const user of baseDataset.users)if(reserved.has(user.id))user.isActive=false;
      for(const asset of baseDataset.assets)if(reserved.has(asset.assignedUserId)){
        asset.assignedUserId=null;asset.status='AVAILABLE';
      }
    }
    const cleanSnapshot = {
      ...baseDataset,
      serviceCategories: [
        ...baseDataset.serviceCategories,
        ...enterpriseCategories,
        {
          id: 'cat-synthetic-printer-queue',
          slug: printerRunbook.category,
          name: 'Synthetic Printer & Queue',
          description: 'Read-only checks of the authorized synthetic printer and print queue.',
          defaultSeverity: 'LOW',
          aiEligible: true,
          requiresApprovalRole: null,
          formSchema: [],
          slaResponseMinutes: 30,
          slaResolutionMinutes: 180,
          createdAt: '2026-11-23T00:00:00.000Z',
        },
        {
          id: 'cat-synthetic-self-unlock',
          slug: unlockRunbook.category,
          name: 'Fictional Account Unlock',
          description: 'Request an IT-reviewed unlock of your own fictional fixture account.',
          defaultSeverity: 'MEDIUM',
          aiEligible: false,
          requiresApprovalRole: 'IT_ADMIN',
          formSchema: [],
          slaResponseMinutes: 60,
          slaResolutionMinutes: 480,
          createdAt: '2026-11-23T00:00:00.000Z',
        },
        {
          id: 'cat-synthetic-mailbox',
          slug: mailboxRunbook.category,
          name: 'Fictional Mailbox Provisioning',
          description: 'Request an IT-reviewed fictional mailbox for your own synthetic account.',
          defaultSeverity: 'MEDIUM',
          aiEligible: false,
          requiresApprovalRole: 'IT_ADMIN',
          formSchema: [],
          slaResponseMinutes: 60,
          slaResolutionMinutes: 480,
          createdAt: '2026-11-23T00:00:00.000Z',
        },
      ],
      knowledgeArticles: syntheticOutlookArticles.map(article => ({
        ...article,
        createdAt: '2026-11-23T00:00:00.000Z',
        updatedAt: '2026-11-23T00:00:00.000Z',
      })),
      tickets: [],
      approvals: [],
      ticketEvents: [],
      ticketComments: [],
      ticketAttachments: [],
      notifications: [],
      aiActionLogs: [],
      auditLogs: [],
      authSessions: [],
      ticketNumberHighWatermark: 1000,
    };

    const seedEnv = {
      NODE_ENV: 'test',
      STORAGE_MODE: 'postgres',
      MAIL_PROVIDER: 'mock',
      DATABASE_URL: cluster.url,
    };

    // Initialize TicketCounter before the schema readiness check on a fresh fixture.
    cluster.sql(`INSERT INTO "TicketCounter" (id, value) VALUES ('tickets', 1000) ON CONFLICT DO NOTHING`);

    seedClient = await connectPostgres(seedEnv);
    const importedCounts = await importJsonSnapshot(seedClient, cleanSnapshot);
    await verifyImportedSnapshot(seedClient, cleanSnapshot);

    // Initialize matching epoch across synthetic network, unlock directory, and mailbox fixtures
    const epoch = randomUUID();
    const directoryPath = join(cluster.dir, 'fictional-directory.json');
    createSyntheticUnlockFixture(epoch, cleanSnapshot.users, directoryPath);
    await createSyntheticMailboxFixture(seedClient, epoch, cleanSnapshot.users, false);
    await seedClient.$disconnect();
    seedClient = undefined;

    if (enableLifecycle)writeFileSync(lifecycleMarker,'1',{mode:0o600,flag:'wx',flush:true});
    if (manifest) writeFileSync(manifest,JSON.stringify({
      dir:cluster.dir,port:cluster.port,systemId:cluster.systemId(),
    }),{mode:0o600,flag:'wx',flush:true});
    return await open(importedCounts);
  } catch (err) {
    if (seedClient) await seedClient.$disconnect().catch(() => {});
    releaseCluster();
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    throw err;
  }
}
