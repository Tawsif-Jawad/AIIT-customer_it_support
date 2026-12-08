/**
 * Tier 2 server operations (mail and DNS): the approval workflow.
 *
 *   typed input → read-only dry-run + pre-change snapshot (manifestDigest) → independent human approval
 *   (IT_ADMIN / CTO, never the requester) → bounded adapter execution → post-change verification
 *   → rollback from the snapshot → audit event at every step.
 *
 * The AI never reaches this module: it can only recommend an operation in text. Every call here comes from an
 * authenticated IT_ADMIN or CTO through /api/infra/*, and the workflow runs with no database transaction open:
 * the repository writes are single short statements, and adapter I/O happens between them.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { PrismaClient } from '@prisma/client';
import {
  dnsCriticalReason, INFRA_APPROVAL_TTL_MS, infraOperationRequestSchema, ipBanRefusal, manifestDigest, protectedIpList,
  requiredApproverRole, type InfraApproverRole, type InfraOperation, type InfraOperationRequest, type InfraOperationStatus,
} from '../../../packages/shared/src/infra-runbooks.ts';
import { AdapterRefusal, type AdapterDryRun, type InfraAdapter, type Manifest } from './infra-adapters/types.ts';
import { createMailAdapter, type MailServerAdapter } from './infra-adapters/mail-adapter.ts';
import { createDnsAdapter, type DnsProviderAdapter } from './infra-adapters/dns-adapter.ts';

export type InfraActor = { id: string; roleName: string; sbuId: string };
export const INFRA_ROLES = new Set(['IT_ADMIN', 'CTO']);

export class InfraOpError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message = code) { super(message); this.status = status; this.code = code; }
}

export interface InfraAuditEvent { action: string; operation: InfraOperation; actor: InfraActor; details?: Record<string, unknown> }

// ---------------------------------------------------------------------------------------------------------------
// Repositories: every write is a compare-and-set on `generation`, so two approvers can never both execute.
// ---------------------------------------------------------------------------------------------------------------

export interface InfraOperationRepository {
  insert(operation: InfraOperation): Promise<void>;
  get(id: string): Promise<InfraOperation | null>;
  list(filter: { sbuId?: string; limit: number }): Promise<InfraOperation[]>;
  /** Writes `operation` with generation+1 only if the stored generation is still `expected`. */
  replace(operation: InfraOperation, expected: number): Promise<boolean>;
}

/** JSON / development mode. Optionally persisted to its own file (never the enterprise DB file). */
export class MemoryInfraOperationRepository implements InfraOperationRepository {
  private readonly rows = new Map<string, InfraOperation>();
  private readonly file: string | undefined;
  constructor(file?: string) {
    this.file = file;
    if (file && fs.existsSync(file)) {
      for (const row of JSON.parse(fs.readFileSync(file, 'utf8')) as InfraOperation[]) this.rows.set(row.id, row);
    }
  }
  private flush() {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify([...this.rows.values()], null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
  async insert(operation: InfraOperation) {
    if (this.rows.has(operation.id)) throw new Error('INFRA_OPERATION_EXISTS');
    this.rows.set(operation.id, structuredClone(operation));
    this.flush();
  }
  async get(id: string) { const row = this.rows.get(id); return row ? structuredClone(row) : null; }
  async list({ sbuId, limit }: { sbuId?: string; limit: number }) {
    return [...this.rows.values()].filter(row => !sbuId || row.sbuId === sbuId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit).map(row => structuredClone(row));
  }
  async replace(operation: InfraOperation, expected: number) {
    const current = this.rows.get(operation.id);
    if (!current || current.generation !== expected) return false;
    this.rows.set(operation.id, { ...structuredClone(operation), generation: expected + 1 });
    this.flush();
    return true;
  }
}

/** PostgreSQL mode: one standalone statement per call on the root client, never inside `$transaction`. */
export class PostgresInfraOperationRepository implements InfraOperationRepository {
  private readonly client: PrismaClient;
  constructor(client: PrismaClient) { this.client = client; }
  async insert(op: InfraOperation) {
    await this.client.$executeRaw`
      INSERT INTO "InfraOperation" (id, "sbuId", kind, status, generation, data, "createdAt", "updatedAt")
      VALUES (${op.id}, ${op.sbuId}, ${op.kind}, ${op.status}, ${op.generation}, ${JSON.stringify(op)}::jsonb, ${new Date(op.createdAt)}, ${new Date(op.updatedAt)})`;
  }
  async get(id: string) {
    const [row] = await this.client.$queryRaw<{ data: InfraOperation; generation: number }[]>`
      SELECT data, generation FROM "InfraOperation" WHERE id = ${id}`;
    return row ? { ...row.data, generation: row.generation } : null;
  }
  async list({ sbuId, limit }: { sbuId?: string; limit: number }) {
    const rows = sbuId
      ? await this.client.$queryRaw<{ data: InfraOperation; generation: number }[]>`
          SELECT data, generation FROM "InfraOperation" WHERE "sbuId" = ${sbuId} ORDER BY "createdAt" DESC LIMIT ${limit}`
      : await this.client.$queryRaw<{ data: InfraOperation; generation: number }[]>`
          SELECT data, generation FROM "InfraOperation" ORDER BY "createdAt" DESC LIMIT ${limit}`;
    return rows.map(row => ({ ...row.data, generation: row.generation }));
  }
  async replace(op: InfraOperation, expected: number) {
    const next = { ...op, generation: expected + 1 };
    const changed = await this.client.$executeRaw`
      UPDATE "InfraOperation" SET status = ${op.status}, generation = ${expected + 1}, data = ${JSON.stringify(next)}::jsonb, "updatedAt" = ${new Date(op.updatedAt)}
      WHERE id = ${op.id} AND generation = ${expected}`;
    return changed === 1;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Workflow
// ---------------------------------------------------------------------------------------------------------------

export interface InfraOpsOptions {
  repository?: InfraOperationRepository;
  mail?: MailServerAdapter;
  dns?: DnsProviderAdapter;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
  audit?: (event: InfraAuditEvent) => Promise<void>;
}

const ROLLBACKABLE: InfraOperationStatus[] = ['VERIFIED', 'VERIFICATION_FAILED', 'FAILED'];
const refusalCode = (error: unknown) => error instanceof AdapterRefusal ? error.code : 'ADAPTER_ERROR';

export class InfraOperationsService {
  readonly repository: InfraOperationRepository;
  readonly mail: MailServerAdapter;
  readonly dns: DnsProviderAdapter;
  private readonly env: NodeJS.ProcessEnv;
  private readonly now: () => number;
  private readonly audit: (event: InfraAuditEvent) => Promise<void>;

  constructor(options: InfraOpsOptions = {}) {
    this.env = options.env ?? process.env;
    this.repository = options.repository ?? new MemoryInfraOperationRepository(this.env.NODE_ENV !== 'test' ? this.env.AIIT_INFRA_OPERATIONS_FILE : undefined);
    this.mail = createMailAdapter(this.env, options.mail);
    this.dns = createDnsAdapter(this.env, options.dns);
    this.now = options.now ?? Date.now;
    this.audit = options.audit ?? (async () => {});
  }

  status() { return { mail: this.mail.mode, dns: this.dns.mode, approvalTtlMinutes: INFRA_APPROVAL_TTL_MS / 60_000 }; }

  private adapter(request: InfraOperationRequest): InfraAdapter {
    return (request.kind === 'dns.remove_record' ? this.dns : this.mail) as InfraAdapter;
  }
  private request(op: InfraOperation): InfraOperationRequest {
    return { kind: op.kind, params: op.params } as InfraOperationRequest;
  }
  private digestOf(op: Pick<InfraOperation, 'kind' | 'params' | 'adapterMode' | 'requiredRole' | 'sbuId' | 'manifest'>) {
    return manifestDigest({ kind: op.kind, params: op.params, adapterMode: op.adapterMode, requiredRole: op.requiredRole, sbuId: op.sbuId, manifest: op.manifest });
  }
  private assertRole(actor: InfraActor) {
    if (!INFRA_ROLES.has(actor.roleName)) throw new InfraOpError(403, 'FORBIDDEN', 'Only IT administrators and the CTO can run server operations.');
  }
  /** IT_ADMIN sees its own business unit; the CTO sees every unit. Anything else is "not found". */
  private visible(actor: InfraActor, op: InfraOperation) { return actor.roleName === 'CTO' || op.sbuId === actor.sbuId; }
  /** Hard guards, applied at dry-run and again on fresh facts right before execution. */
  private guard(request: InfraOperationRequest, facts: AdapterDryRun['facts']): string | null {
    if (request.kind === 'mail.ip_block_unblock' && request.params.action === 'block') {
      return ipBanRefusal(request.params.ip, protectedIpList(this.env.AIIT_PROTECTED_IPS ?? ''));
    }
    if (request.kind === 'dns.remove_record') {
      const reason = dnsCriticalReason(request.params, { apex: facts.apex ?? false, activeMxAtApex: facts.activeMxAtApex ?? 0 });
      if (reason && !request.params.allowCriticalOverride) return reason;
    }
    return null;
  }
  private async save(op: InfraOperation, patch: Partial<InfraOperation>): Promise<InfraOperation> {
    const next = { ...op, ...patch, updatedAt: new Date(this.now()).toISOString() };
    if (!await this.repository.replace(next, op.generation)) throw new InfraOpError(409, 'CONCURRENT_CHANGE', 'Another administrator changed this operation first.');
    return { ...next, generation: op.generation + 1 };
  }
  private async load(actor: InfraActor, id: string) {
    this.assertRole(actor);
    const op = /^iop_[a-f0-9-]{36}$/.test(id) ? await this.repository.get(id) : null;
    if (!op || !this.visible(actor, op)) throw new InfraOpError(404, 'NOT_FOUND', 'Operation not found.');
    return op;
  }
  /** PENDING past its deadline becomes EXPIRED (persisted best-effort). */
  private async expire(op: InfraOperation, actor: InfraActor) {
    if (op.status !== 'PENDING' || Date.parse(op.expiresAt) > this.now()) return op;
    try {
      const expired = await this.save(op, { status: 'EXPIRED' });
      await this.audit({ action: 'INFRA_OPERATION_EXPIRED', operation: expired, actor });
      return expired;
    } catch { return { ...op, status: 'EXPIRED' as const }; }
  }

  async list(actor: InfraActor) {
    this.assertRole(actor);
    const rows = await this.repository.list({ ...(actor.roleName === 'CTO' ? {} : { sbuId: actor.sbuId }), limit: 100 });
    return Promise.all(rows.map(row => this.expire(row, actor)));
  }

  async dryRun(actor: InfraActor, raw: unknown): Promise<InfraOperation> {
    this.assertRole(actor);
    const parsed = infraOperationRequestSchema.safeParse(raw);
    if (!parsed.success) {
      throw new InfraOpError(400, 'VALIDATION_ERROR', parsed.error.issues.map(issue => `${issue.path.join('.') || 'request'}: ${issue.message}`).join('; '));
    }
    const request = parsed.data;
    // Guards that need no server read run before the adapter is touched.
    const early = this.guard(request, { apex: true, activeMxAtApex: 2 });
    if (early && request.kind === 'mail.ip_block_unblock') throw new InfraOpError(422, early, 'This address is protected and can never be banned.');
    let dry: AdapterDryRun;
    try { dry = await this.adapter(request).dryRun(request); }
    catch (error) { throw new InfraOpError(422, refusalCode(error), 'The server refused the dry-run.'); }
    const refused = this.guard(request, dry.facts);
    if (refused) throw new InfraOpError(422, refused, 'This record is critical for the zone. Removing it needs allowCriticalOverride and CTO approval.');
    if (dry.facts.noop) throw new InfraOpError(409, 'NO_CHANGE_NEEDED', 'The server is already in the requested state.');
    if (request.kind === 'mail.selective_queue_clear' && !dry.facts.matchedMessages) throw new InfraOpError(409, 'NOTHING_MATCHED', 'No queued message matches these filters.');
    const now = this.now();
    const requiredRole: InfraApproverRole = requiredApproverRole(request, dry.facts);
    const base = {
      kind: request.kind, params: request.params, adapterMode: this.adapter(request).mode, requiredRole, sbuId: actor.sbuId,
      manifest: { snapshot: dry.snapshot, plan: dry.plan },
    };
    const op: InfraOperation = {
      id: `iop_${crypto.randomUUID()}`, ...base, status: 'PENDING', generation: 0, manifestDigest: this.digestOf(base),
      requestedById: actor.id, requestedByRole: actor.roleName, decidedById: null, decidedAt: null, decisionNote: null,
      expiresAt: new Date(now + INFRA_APPROVAL_TTL_MS).toISOString(), execution: null, verification: null, rollback: null, failure: null,
      createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(),
    };
    await this.repository.insert(op);
    await this.audit({ action: 'INFRA_OPERATION_DRY_RUN', operation: op, actor, details: { facts: dry.facts } });
    return op;
  }

  async approve(actor: InfraActor, id: string, input: { manifestDigest?: unknown; note?: unknown }): Promise<InfraOperation> {
    let op = await this.expire(await this.load(actor, id), actor);
    if (op.status === 'EXPIRED') throw new InfraOpError(409, 'APPROVAL_EXPIRED', 'The dry-run is older than 15 minutes. Run a new dry-run.');
    if (op.status !== 'PENDING') throw new InfraOpError(409, 'INVALID_STATE', `Operation is ${op.status}.`);
    if (op.requestedById === actor.id) throw new InfraOpError(403, 'SELF_APPROVAL_FORBIDDEN', 'A different administrator must approve this operation.');
    if (op.requiredRole === 'CTO' && actor.roleName !== 'CTO') throw new InfraOpError(403, 'CTO_APPROVAL_REQUIRED', 'This operation needs CTO approval.');
    if (typeof input.manifestDigest !== 'string' || input.manifestDigest !== op.manifestDigest) {
      throw new InfraOpError(409, 'MANIFEST_DIGEST_MISMATCH', 'Approve the exact dry-run you reviewed.');
    }
    if (this.digestOf(op) !== op.manifestDigest) throw new InfraOpError(409, 'MANIFEST_TAMPERED', 'The stored manifest no longer matches its digest.');
    const note = typeof input.note === 'string' ? input.note.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 500) : null;
    const nowIso = () => new Date(this.now()).toISOString();
    op = await this.save(op, { status: 'EXECUTING', decidedById: actor.id, decidedAt: nowIso(), decisionNote: note });
    await this.audit({ action: 'INFRA_OPERATION_APPROVED', operation: op, actor, details: { requiredRole: op.requiredRole } });

    const request = this.request(op);
    const adapter = this.adapter(request);
    const manifest: Manifest = op.manifest;
    // Drift check: the server must still be in the state the approver reviewed, and every guard must still pass.
    try {
      if (adapter.mode !== op.adapterMode) throw new AdapterRefusal('ADAPTER_CHANGED_SINCE_DRY_RUN');
      const fresh = await adapter.dryRun(request);
      const refused = this.guard(request, fresh.facts);
      if (refused) throw new AdapterRefusal(refused);
      if (request.kind === 'dns.remove_record' && request.params.allowCriticalOverride && actor.roleName !== 'CTO') throw new AdapterRefusal('CTO_APPROVAL_REQUIRED');
      if ((request.kind === 'mail.ip_block_unblock' || request.kind === 'dns.remove_record') && manifestDigest(fresh.snapshot) !== manifestDigest(manifest.snapshot)) {
        throw new AdapterRefusal('STATE_CHANGED_SINCE_DRY_RUN');
      }
      if (request.kind === 'mail.stop_spam_sender' && (fresh.snapshot as { senderBlocked: boolean }).senderBlocked !== (manifest.snapshot as { senderBlocked: boolean }).senderBlocked) {
        throw new AdapterRefusal('STATE_CHANGED_SINCE_DRY_RUN');
      }
    } catch (error) {
      op = await this.save(op, { status: 'FAILED', failure: refusalCode(error), execution: { at: nowIso(), ok: false, detail: { stage: 'drift-check', attempted: false } } });
      await this.audit({ action: 'INFRA_OPERATION_FAILED', operation: op, actor, details: { stage: 'drift-check', code: op.failure } });
      return op;
    }
    try {
      const outcome = await adapter.execute(request, manifest);
      op = await this.save(op, { execution: { at: nowIso(), ok: outcome.ok, detail: outcome.detail } });
    } catch (error) {
      op = await this.save(op, { status: 'FAILED', failure: refusalCode(error), execution: { at: nowIso(), ok: false, detail: { stage: 'execute', attempted: true } } });
      await this.audit({ action: 'INFRA_OPERATION_FAILED', operation: op, actor, details: { stage: 'execute', code: op.failure } });
      return op;
    }
    await this.audit({ action: 'INFRA_OPERATION_EXECUTED', operation: op, actor, details: { execution: op.execution?.detail } });
    let verification;
    try { verification = await adapter.verify(request, manifest, 'executed'); }
    catch (error) { verification = { ok: false, observed: { error: refusalCode(error) } }; }
    op = await this.save(op, { status: verification.ok ? 'VERIFIED' : 'VERIFICATION_FAILED', verification: { at: nowIso(), ...verification } });
    await this.audit({ action: verification.ok ? 'INFRA_OPERATION_VERIFIED' : 'INFRA_OPERATION_VERIFICATION_FAILED', operation: op, actor, details: { observed: verification.observed } });
    return op;
  }

  async reject(actor: InfraActor, id: string, input: { note?: unknown }): Promise<InfraOperation> {
    let op = await this.expire(await this.load(actor, id), actor);
    if (op.status !== 'PENDING') throw new InfraOpError(409, 'INVALID_STATE', `Operation is ${op.status}.`);
    const note = typeof input.note === 'string' ? input.note.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 500) : null;
    op = await this.save(op, { status: 'REJECTED', decidedById: actor.id, decidedAt: new Date(this.now()).toISOString(), decisionNote: note });
    await this.audit({ action: 'INFRA_OPERATION_REJECTED', operation: op, actor });
    return op;
  }

  /** Restores the pre-change snapshot. Needs the stronger of the original and the inverse operation's approver role. */
  async rollback(actor: InfraActor, id: string): Promise<InfraOperation> {
    let op = await this.load(actor, id);
    if (!ROLLBACKABLE.includes(op.status) || (op.status === 'FAILED' && !(op.execution?.detail as { attempted?: boolean } | undefined)?.attempted)) {
      throw new InfraOpError(409, 'INVALID_STATE', `Operation is ${op.status}; nothing to roll back.`);
    }
    const request = this.request(op);
    const inverse = request.kind === 'mail.ip_block_unblock'
      ? requiredApproverRole({ ...request, params: { ...request.params, action: request.params.action === 'block' ? 'unblock' : 'block' } }) : op.requiredRole;
    if ((op.requiredRole === 'CTO' || inverse === 'CTO') && actor.roleName !== 'CTO') throw new InfraOpError(403, 'CTO_APPROVAL_REQUIRED', 'Rolling back this operation needs the CTO.');
    if (this.digestOf(op) !== op.manifestDigest) throw new InfraOpError(409, 'MANIFEST_TAMPERED', 'The stored snapshot no longer matches its digest.');
    op = await this.save(op, { status: 'ROLLING_BACK' });
    const adapter = this.adapter(request);
    const at = () => new Date(this.now()).toISOString();
    let outcome;
    try { outcome = await adapter.rollback(request, op.manifest); }
    catch (error) {
      op = await this.save(op, { status: 'ROLLBACK_FAILED', rollback: { at: at(), byId: actor.id, ok: false, detail: { code: refusalCode(error) }, verification: { ok: false, observed: null } } });
      await this.audit({ action: 'INFRA_OPERATION_ROLLBACK_FAILED', operation: op, actor, details: { code: refusalCode(error) } });
      return op;
    }
    let verification;
    try { verification = await adapter.verify(request, op.manifest, 'restored'); }
    catch (error) { verification = { ok: false, observed: { error: refusalCode(error) } }; }
    op = await this.save(op, { status: verification.ok ? 'ROLLED_BACK' : 'ROLLBACK_FAILED', rollback: { at: at(), byId: actor.id, ok: outcome.ok, detail: outcome.detail, verification } });
    await this.audit({ action: verification.ok ? 'INFRA_OPERATION_ROLLED_BACK' : 'INFRA_OPERATION_ROLLBACK_FAILED', operation: op, actor, details: { observed: verification.observed } });
    return op;
  }
}
