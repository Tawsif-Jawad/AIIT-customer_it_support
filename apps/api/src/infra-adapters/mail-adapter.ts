/**
 * Mail server adapters for Tier 2 operations.
 *
 * - PostfixFail2banAdapter (AIIT_MAIL_ADAPTER=postfix-fail2ban): fail2ban-client, postqueue -j, postsuper and
 *   postmap, each a fixed allowlisted binary with an argument array. Queue IDs are passed on stdin ("-"), one
 *   validated ID per line. The sender access map lives at an allowlisted /etc/postfix path.
 * - DryRunMailAdapter (default for NODE_ENV=test and local development): an in-memory Postfix queue and
 *   Fail2ban jail simulator, so the whole workflow runs on a Mac with no mail server.
 *
 * A selective queue clear never deletes blindly: it moves exactly the queue IDs captured in the approved
 * manifest to Postfix's hold queue (quarantine, out of delivery), which rollback releases with postsuper -H.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { InfraOperationRequest, QueueClearParams } from '../../../../packages/shared/src/infra-runbooks.ts';
import { AdapterRefusal, allowlistedBinary, spawnRunner, type AdapterDryRun, type AdapterOutcome, type AdapterVerification, type CommandRunner, type InfraAdapter, type Manifest } from './types.ts';

export type MailRequest = Extract<InfraOperationRequest, { kind: `mail.${string}` }>;
export type MailServerAdapter = InfraAdapter<MailRequest>;

export interface QueuedMessage {
  id: string;
  queue: 'active' | 'deferred' | 'hold' | 'incoming' | 'maildrop';
  sender: string;
  recipients: { address: string; reason: string | null }[];
  size: number;
  arrivalTime: number;
}

const queueIdPattern = /^[0-9A-Za-z]{5,32}$/;
const lower = (value: string) => value.toLowerCase();

/** One message as the manifest keeps it: no subject, body or headers, only routing facts. */
const summary = (message: QueuedMessage) => ({ id: message.id, queue: message.queue, sender: message.sender,
  recipients: message.recipients.length, size: message.size, arrivalTime: message.arrivalTime });

function addressMatches(address: string, filter: string) {
  const value = lower(address);
  return filter.startsWith('@') ? value.endsWith(filter) : value === filter;
}

/** Messages a selective clear may touch: in delivery (never already held) and matching every given filter. */
export function selectQueueMessages(queue: QueuedMessage[], params: Pick<QueueClearParams, 'matchSender' | 'matchRecipient' | 'matchReason' | 'maxMessages'>) {
  if (!params.matchSender && !params.matchRecipient && !params.matchReason) throw new AdapterRefusal('FILTER_REQUIRED');
  const reason = params.matchReason?.toLowerCase();
  const matched = queue.filter(message => message.queue !== 'hold' &&
    (!params.matchSender || addressMatches(message.sender, params.matchSender)) &&
    (!params.matchRecipient || message.recipients.some(item => addressMatches(item.address, params.matchRecipient!))) &&
    (!reason || message.recipients.some(item => (item.reason ?? '').toLowerCase().includes(reason))))
    .sort((a, b) => a.arrivalTime - b.arrivalTime || a.id.localeCompare(b.id));
  return { total: matched.length, selected: matched.slice(0, params.maxMessages) };
}

/** `postqueue -j`: one JSON object per line. */
export function parsePostqueueJson(stdout: string): QueuedMessage[] {
  const out: QueuedMessage[] = [];
  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line) as Record<string, unknown>;
      const id = String(row.queue_id ?? '');
      const queue = String(row.queue_name ?? '') as QueuedMessage['queue'];
      if (!queueIdPattern.test(id) || !['active', 'deferred', 'hold', 'incoming', 'maildrop'].includes(queue)) continue;
      const recipients = Array.isArray(row.recipients) ? (row.recipients as Record<string, unknown>[]).slice(0, 1000).map(item => ({
        address: String(item?.address ?? '').slice(0, 254), reason: typeof item?.delay_reason === 'string' ? item.delay_reason.slice(0, 300) : null })) : [];
      out.push({ id, queue, sender: String(row.sender ?? '').slice(0, 254), recipients,
        size: Number(row.message_size) || 0, arrivalTime: Number(row.arrival_time) || 0 });
    } catch { /* skip a malformed line rather than guess */ }
  }
  return out;
}

/** `fail2ban-client status <jail>`: the "Banned IP list" line. */
export function parseFail2banBanned(stdout: string): string[] {
  const line = /Banned IP list:\s*(.*)$/m.exec(stdout)?.[1] ?? '';
  return line.split(/\s+/).filter(Boolean);
}

// ---------------------------------------------------------------------------------------------------------------
// Shared planning on top of three primitives (queue read, jail read, sender-map read)
// ---------------------------------------------------------------------------------------------------------------

abstract class MailPlanner implements MailServerAdapter {
  abstract readonly mode: string;
  protected abstract readQueue(): Promise<QueuedMessage[]>;
  protected abstract banned(jail: string): Promise<string[]>;
  protected abstract setBan(jail: string, ip: string, banned: boolean): Promise<void>;
  protected abstract senderBlocked(sender: string): Promise<boolean>;
  protected abstract setSenderBlocked(sender: string, blocked: boolean, reason: string): Promise<void>;
  protected abstract setHeld(ids: string[], held: boolean): Promise<void>;

  async dryRun(request: MailRequest): Promise<AdapterDryRun> {
    if (request.kind === 'mail.ip_block_unblock') {
      const { jail, ip, action } = request.params;
      const banned = (await this.banned(jail)).includes(ip);
      return { snapshot: { jail, ip, banned }, plan: { jail, ip, banned: action === 'block' }, facts: { noop: banned === (action === 'block') } };
    }
    const queue = await this.readQueue();
    if (request.kind === 'mail.stop_spam_sender') {
      const { senderEmail, action } = request.params;
      const blocked = await this.senderBlocked(senderEmail);
      const theirs = queue.filter(message => lower(message.sender) === senderEmail);
      const ids = theirs.filter(message => action === 'hold' ? message.queue !== 'hold' : message.queue === 'hold').map(message => message.id).sort().slice(0, 5000);
      return { snapshot: { sender: senderEmail, senderBlocked: blocked, messages: theirs.map(summary) },
        plan: { sender: senderEmail, senderBlocked: action === 'hold', [action === 'hold' ? 'holdIds' : 'releaseIds']: ids },
        facts: { matchedMessages: ids.length, noop: blocked === (action === 'hold') && !ids.length } };
    }
    const { total, selected } = selectQueueMessages(queue, request.params);
    return { snapshot: { matchedTotal: total, messages: selected.map(summary) },
      plan: { quarantineIds: selected.map(message => message.id), truncated: total > selected.length }, facts: { matchedMessages: total } };
  }

  async execute(request: MailRequest, manifest: Manifest): Promise<AdapterOutcome> {
    const plan = manifest.plan as Record<string, unknown>;
    if (request.kind === 'mail.ip_block_unblock') {
      await this.setBan(request.params.jail, request.params.ip, plan.banned === true);
      return { ok: true, detail: { jail: request.params.jail, ip: request.params.ip, banned: plan.banned } };
    }
    if (request.kind === 'mail.stop_spam_sender') {
      const hold = request.params.action === 'hold';
      await this.setSenderBlocked(request.params.senderEmail, hold, request.params.reason);
      // Only the IDs captured at dry-run time that are still in the expected state: never a message queued later.
      const live = new Map((await this.readQueue()).map(message => [message.id, message]));
      const ids = ((plan.holdIds ?? plan.releaseIds ?? []) as string[]).filter(id => {
        const message = live.get(id);
        return message && lower(message.sender) === request.params.senderEmail && (hold ? message.queue !== 'hold' : message.queue === 'hold');
      });
      await this.setHeld(ids, hold);
      return { ok: true, detail: { senderBlocked: hold, [hold ? 'held' : 'released']: ids } };
    }
    const live = new Map((await this.readQueue()).map(message => [message.id, message]));
    const ids = (plan.quarantineIds as string[]).filter(id => live.get(id) && live.get(id)!.queue !== 'hold');
    await this.setHeld(ids, true);
    return { ok: true, detail: { quarantined: ids, skippedGone: (plan.quarantineIds as string[]).length - ids.length } };
  }

  async verify(request: MailRequest, manifest: Manifest, phase: 'executed' | 'restored'): Promise<AdapterVerification> {
    const plan = manifest.plan as Record<string, unknown>;
    const snapshot = manifest.snapshot as Record<string, unknown>;
    if (request.kind === 'mail.ip_block_unblock') {
      const banned = (await this.banned(request.params.jail)).includes(request.params.ip);
      const expected = phase === 'executed' ? plan.banned : snapshot.banned;
      return { ok: banned === expected, observed: { banned } };
    }
    const queue = new Map((await this.readQueue()).map(message => [message.id, message]));
    if (request.kind === 'mail.stop_spam_sender') {
      const blocked = await this.senderBlocked(request.params.senderEmail);
      const ids = (plan.holdIds ?? plan.releaseIds ?? []) as string[];
      if (phase === 'executed') {
        const wantHeld = request.params.action === 'hold';
        const wrong = ids.filter(id => queue.has(id) && (queue.get(id)!.queue === 'hold') !== wantHeld);
        return { ok: blocked === wantHeld && !wrong.length, observed: { senderBlocked: blocked, notInExpectedQueue: wrong } };
      }
      const before = new Map((snapshot.messages as { id: string; queue: string }[]).map(item => [item.id, item.queue === 'hold']));
      const wrong = ids.filter(id => queue.has(id) && (queue.get(id)!.queue === 'hold') !== before.get(id));
      return { ok: blocked === snapshot.senderBlocked && !wrong.length, observed: { senderBlocked: blocked, notRestored: wrong } };
    }
    const ids = plan.quarantineIds as string[];
    const wrong = ids.filter(id => queue.has(id) && (queue.get(id)!.queue === 'hold') !== (phase === 'executed'));
    return { ok: !wrong.length, observed: { checked: ids.length, held: ids.filter(id => queue.get(id)?.queue === 'hold').length, wrong } };
  }

  async rollback(request: MailRequest, manifest: Manifest): Promise<AdapterOutcome> {
    const plan = manifest.plan as Record<string, unknown>;
    const snapshot = manifest.snapshot as Record<string, unknown>;
    if (request.kind === 'mail.ip_block_unblock') {
      await this.setBan(request.params.jail, request.params.ip, snapshot.banned === true);
      return { ok: true, detail: { banned: snapshot.banned } };
    }
    if (request.kind === 'mail.stop_spam_sender') {
      await this.setSenderBlocked(request.params.senderEmail, snapshot.senderBlocked === true, 'AIIT rollback');
      const ids = (plan.holdIds ?? plan.releaseIds ?? []) as string[];
      await this.setHeld(ids, request.params.action !== 'hold');
      return { ok: true, detail: { senderBlocked: snapshot.senderBlocked, restored: ids } };
    }
    const ids = plan.quarantineIds as string[];
    await this.setHeld(ids, false);
    return { ok: true, detail: { released: ids } };
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Postfix + Fail2ban
// ---------------------------------------------------------------------------------------------------------------

export interface PostfixFail2banConfig {
  run?: CommandRunner;
  fs?: Pick<typeof fs, 'readFileSync' | 'writeFileSync' | 'renameSync' | 'existsSync'>;
  senderAccessMap?: string;
  binaries?: Partial<Record<'fail2ban-client' | 'postqueue' | 'postsuper' | 'postmap', string>>;
}

const accessMapPattern = /^\/etc\/postfix\/[a-z0-9_.-]{1,64}$/;

export class PostfixFail2banAdapter extends MailPlanner {
  readonly mode = 'postfix-fail2ban';
  private readonly run: CommandRunner;
  private readonly files: NonNullable<PostfixFail2banConfig['fs']>;
  private readonly accessMap: string;
  private readonly bin: Record<'fail2ban-client' | 'postqueue' | 'postsuper' | 'postmap', string>;

  constructor(config: PostfixFail2banConfig = {}) {
    super();
    this.run = config.run ?? spawnRunner;
    this.files = config.fs ?? fs;
    const map = config.senderAccessMap ?? '/etc/postfix/aiit_sender_access';
    if (!accessMapPattern.test(map) || path.normalize(map) !== map) throw new AdapterRefusal('ACCESS_MAP_PATH_NOT_ALLOWED');
    this.accessMap = map;
    this.bin = {
      'fail2ban-client': allowlistedBinary('fail2ban-client', config.binaries?.['fail2ban-client'] ?? '/usr/bin/fail2ban-client'),
      postqueue: allowlistedBinary('postqueue', config.binaries?.postqueue),
      postsuper: allowlistedBinary('postsuper', config.binaries?.postsuper),
      postmap: allowlistedBinary('postmap', config.binaries?.postmap),
    };
  }

  private async must(bin: string, args: string[], input?: string) {
    const result = await this.run(bin, args, { timeoutMs: 15_000, input });
    if (result.exitCode !== 0) throw new AdapterRefusal(`COMMAND_FAILED:${path.basename(bin)}:${result.exitCode}`);
    return result.stdout;
  }

  protected async readQueue() { return parsePostqueueJson(await this.must(this.bin.postqueue, ['-j'])); }
  protected async banned(jail: string) { return parseFail2banBanned(await this.must(this.bin['fail2ban-client'], ['status', jail])); }
  protected async setBan(jail: string, ip: string, banned: boolean) {
    await this.must(this.bin['fail2ban-client'], ['set', jail, banned ? 'banip' : 'unbanip', ip]);
  }
  protected async senderBlocked(sender: string) {
    const result = await this.run(this.bin.postmap, ['-q', sender, `hash:${this.accessMap}`], { timeoutMs: 10_000 });
    return result.exitCode === 0 && /^REJECT\b/.test(result.stdout.trim());
  }
  protected async setSenderBlocked(sender: string, blocked: boolean, reason: string) {
    const existing = this.files.existsSync(this.accessMap) ? String(this.files.readFileSync(this.accessMap, 'utf8')) : '';
    const others = existing.split('\n').filter(line => line.trim() && line.split(/\s+/)[0]?.toLowerCase() !== sender);
    // The reason text is reduced to safe characters: the map is one "key value" pair per line.
    const note = reason.replace(/[^A-Za-z0-9 .,:_-]/g, '').slice(0, 80).trim() || 'blocked by IT';
    const next = [...others, ...(blocked ? [`${sender} REJECT ${note}`] : [])].join('\n') + '\n';
    const tmp = `${this.accessMap}.aiit-tmp`;
    this.files.writeFileSync(tmp, next, { mode: 0o640 });
    this.files.renameSync(tmp, this.accessMap);
    await this.must(this.bin.postmap, [`hash:${this.accessMap}`]);
  }
  protected async setHeld(ids: string[], held: boolean) {
    const safe = ids.filter(id => queueIdPattern.test(id));
    if (!safe.length) return;
    // "-" reads queue IDs from stdin, one per line: no ID ever becomes an option or a shell word.
    for (let start = 0; start < safe.length; start += 500) {
      await this.must(this.bin.postsuper, [held ? '-h' : '-H', '-'], safe.slice(start, start + 500).join('\n') + '\n');
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Dry-run lab simulator
// ---------------------------------------------------------------------------------------------------------------

export interface MailLabSeed { queue: QueuedMessage[]; jails: Record<string, string[]>; blockedSenders?: string[] }

export function defaultMailLab(now = Date.now()): MailLabSeed {
  const at = (minutes: number) => Math.floor((now - minutes * 60_000) / 1000);
  const queue: QueuedMessage[] = [];
  const spam = ['promo@spam-burst.net', 'offers@spam-burst.net'];
  for (let i = 0; i < 8; i++) {
    queue.push({ id: `SPAM${String(i).padStart(4, '0')}AA`, queue: i < 6 ? 'deferred' : 'active', sender: spam[i % 2]!,
      recipients: [{ address: `user${i}@partner-mail.com`, reason: i < 6 ? 'connect to mx.partner-mail.com[198.51.100.7]:25: Connection timed out' : null }],
      size: 4200 + i, arrivalTime: at(90 - i) });
  }
  queue.push({ id: 'ALICE0001BB', queue: 'active', sender: 'alice@acme-corp.com', recipients: [{ address: 'bob@client-corp.com', reason: null }], size: 18_000, arrivalTime: at(5) });
  queue.push({ id: 'FULL0001CC', queue: 'deferred', sender: 'hr@acme-corp.com', recipients: [{ address: 'old.staff@client-corp.com', reason: '552 5.2.2 Mailbox full' }], size: 9_100, arrivalTime: at(240) });
  queue.push({ id: 'FULL0002CC', queue: 'deferred', sender: 'finance@acme-corp.com', recipients: [{ address: 'old.staff@client-corp.com', reason: '552 5.2.2 Mailbox full' }], size: 9_300, arrivalTime: at(200) });
  queue.push({ id: 'HELD0001DD', queue: 'hold', sender: 'promo@spam-burst.net', recipients: [{ address: 'x@partner-mail.com', reason: null }], size: 4000, arrivalTime: at(300) });
  return { queue, jails: { postfix: [], 'postfix-sasl': ['203.0.113.45'], sshd: [] }, blockedSenders: [] };
}

export class DryRunMailAdapter extends MailPlanner {
  readonly mode = 'dry-run';
  private readonly queue: QueuedMessage[];
  private readonly jails: Map<string, Set<string>>;
  private readonly blocked: Set<string>;
  constructor(seed: MailLabSeed = defaultMailLab()) {
    super();
    this.queue = structuredClone(seed.queue);
    this.jails = new Map(Object.entries(seed.jails).map(([jail, ips]) => [jail, new Set(ips)]));
    this.blocked = new Set(seed.blockedSenders ?? []);
  }
  /** Lab helper: what the simulated server holds now. */
  state() { return { queue: structuredClone(this.queue), jails: Object.fromEntries([...this.jails].map(([jail, ips]) => [jail, [...ips]])), blockedSenders: [...this.blocked] }; }
  /** Lab helper: a message that arrives after a dry-run (it must never be touched by that operation). */
  enqueue(message: QueuedMessage) { this.queue.push(structuredClone(message)); }
  protected async readQueue() { return structuredClone(this.queue); }
  protected async banned(jail: string) {
    if (!this.jails.has(jail)) throw new AdapterRefusal('UNKNOWN_JAIL');
    return [...this.jails.get(jail)!];
  }
  protected async setBan(jail: string, ip: string, banned: boolean) {
    if (!this.jails.has(jail)) throw new AdapterRefusal('UNKNOWN_JAIL');
    if (banned) this.jails.get(jail)!.add(ip); else this.jails.get(jail)!.delete(ip);
  }
  protected async senderBlocked(sender: string) { return this.blocked.has(sender); }
  protected async setSenderBlocked(sender: string, blocked: boolean) { if (blocked) this.blocked.add(sender); else this.blocked.delete(sender); }
  protected async setHeld(ids: string[], held: boolean) {
    const wanted = new Set(ids);
    for (const message of this.queue) {
      if (!wanted.has(message.id)) continue;
      message.queue = held ? 'hold' : message.recipients.some(item => item.reason) ? 'deferred' : 'active';
    }
  }
}

/** AIIT_MAIL_ADAPTER=postfix-fail2ban selects the real server; anything else (and every test run) is the lab. */
export function createMailAdapter(env: NodeJS.ProcessEnv = process.env, injected?: MailServerAdapter): MailServerAdapter {
  if (injected) return injected;
  if (env.NODE_ENV !== 'test' && env.AIIT_MAIL_ADAPTER === 'postfix-fail2ban') {
    return new PostfixFail2banAdapter({ ...(env.AIIT_POSTFIX_SENDER_ACCESS_MAP ? { senderAccessMap: env.AIIT_POSTFIX_SENDER_ACCESS_MAP } : {}) });
  }
  return new DryRunMailAdapter();
}
