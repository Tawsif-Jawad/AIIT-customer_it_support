/**
 * DNS provider adapters for dns.remove_record.
 *
 * - CloudflareDnsAdapter (AIIT_DNS_ADAPTER=cloudflare; CLOUDFLARE_API_TOKEN, CLOUDFLARE_ZONE_ID): Cloudflare v4 DNS
 *   Records API over HTTPS with a 10 s timeout. The configured zone ID must belong to the requested zone name.
 * - BindDnsAdapter (AIIT_DNS_ADAPTER=bind; BIND_NSUPDATE_KEY_PATH, BIND_SERVER): reads with `dig`, changes with an
 *   `nsupdate -k` batch on stdin. Every value is type-validated first, so no line can add a second command.
 * - DryRunDnsAdapter (default for NODE_ENV=test and local development): an in-memory zone with apex SOA / NS / MX.
 *
 * Every adapter snapshots the exact record (type, name, value, ttl, priority, proxied) before deleting it, so
 * rollback recreates it as it was. Tokens are read from the environment and never logged or returned.
 */
import { isIP } from 'node:net';
import { isAbsolute, normalize } from 'node:path';
import { recordValueValid, type DnsRemoveParams } from '../../../../packages/shared/src/infra-runbooks.ts';
import { AdapterRefusal, allowlistedBinary, spawnRunner, type AdapterDryRun, type AdapterOutcome, type AdapterVerification, type CommandRunner, type InfraAdapter, type Manifest } from './types.ts';

export type DnsRequest = { kind: 'dns.remove_record'; params: DnsRemoveParams };
export type DnsProviderAdapter = InfraAdapter<DnsRequest>;

export interface DnsRecordSnapshot {
  id: string | null;
  type: string;
  name: string;
  /** Presentation form: MX "10 mx1.example.com", SRV "prio weight port target", TXT unquoted text. */
  value: string;
  ttl: number;
  priority: number | null;
  proxied: boolean | null;
}

const unquote = (value: string) => value.trim().replace(/^"(.*)"$/s, '$1').replace(/"\s+"/g, '').replace(/\\"/g, '"');
const dot = (value: string) => value.toLowerCase().replace(/\.$/, '');
/** Comparable form of a value: host names without trailing dots and in lowercase; TXT text unquoted. */
export function normalizeValue(type: string, value: string): string {
  if (type === 'TXT') return unquote(value);
  if (type === 'MX') { const [prio, host] = value.trim().split(/\s+/); return `${Number(prio)} ${dot(host ?? '')}`; }
  if (type === 'SRV') { const parts = value.trim().split(/\s+/); return `${parts.slice(0, 3).map(Number).join(' ')} ${dot(parts[3] ?? '')}`; }
  if (type === 'CNAME' || type === 'NS') return dot(value);
  return value.trim().toLowerCase();
}

/** Shared planning over three provider primitives: list records, delete one, create one. */
abstract class DnsPlanner implements DnsProviderAdapter {
  abstract readonly mode: string;
  protected abstract records(zone: string, name: string, type: string): Promise<DnsRecordSnapshot[]>;
  protected abstract remove(zone: string, record: DnsRecordSnapshot): Promise<void>;
  protected abstract create(zone: string, record: DnsRecordSnapshot): Promise<void>;
  protected async checkZone(_zone: string): Promise<void> { /* providers that can confirm zone ownership override this */ }

  private async find(params: DnsRemoveParams) {
    const want = normalizeValue(params.recordType, params.recordValue);
    return (await this.records(params.zone, params.recordName, params.recordType))
      .filter(record => record.type === params.recordType && dot(record.name) === params.recordName && normalizeValue(record.type, record.value) === want);
  }

  async dryRun(request: DnsRequest): Promise<AdapterDryRun> {
    const params = request.params;
    await this.checkZone(params.zone);
    const matches = await this.find(params);
    if (!matches.length) throw new AdapterRefusal('RECORD_NOT_FOUND');
    if (matches.length > 1) throw new AdapterRefusal('RECORD_AMBIGUOUS');
    const apexMx = (await this.records(params.zone, params.zone, 'MX')).filter(record => record.type === 'MX' && dot(record.name) === params.zone);
    const record = matches[0]!;
    return { snapshot: { record }, plan: { remove: { type: record.type, name: record.name, value: record.value } },
      facts: { apex: params.recordName === params.zone, activeMxAtApex: apexMx.length } };
  }

  async execute(request: DnsRequest, manifest: Manifest): Promise<AdapterOutcome> {
    const { record } = manifest.snapshot as { record: DnsRecordSnapshot };
    const live = await this.find(request.params);
    if (live.length !== 1) throw new AdapterRefusal('RECORD_CHANGED_SINCE_DRY_RUN');
    await this.remove(request.params.zone, { ...record, id: live[0]!.id });
    return { ok: true, detail: { removed: { type: record.type, name: record.name, value: record.value } } };
  }

  async verify(request: DnsRequest, _manifest: Manifest, phase: 'executed' | 'restored'): Promise<AdapterVerification> {
    const present = (await this.find(request.params)).length;
    return { ok: phase === 'executed' ? present === 0 : present === 1, observed: { matchingRecords: present } };
  }

  async rollback(request: DnsRequest, manifest: Manifest): Promise<AdapterOutcome> {
    const { record } = manifest.snapshot as { record: DnsRecordSnapshot };
    if ((await this.find(request.params)).length) return { ok: true, detail: { recreated: false, reason: 'ALREADY_PRESENT' } };
    await this.create(request.params.zone, record);
    return { ok: true, detail: { recreated: { type: record.type, name: record.name, value: record.value, ttl: record.ttl } } };
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Cloudflare
// ---------------------------------------------------------------------------------------------------------------

export interface CloudflareConfig { token: string; zoneId: string; fetch?: typeof fetch; baseUrl?: string; timeoutMs?: number }
interface CloudflareRecord { id: string; type: string; name: string; content: string; ttl: number; priority?: number; proxied?: boolean }

export class CloudflareDnsAdapter extends DnsPlanner {
  readonly mode = 'cloudflare';
  private readonly config: Required<Omit<CloudflareConfig, 'fetch'>> & { fetch: typeof fetch };
  constructor(config: CloudflareConfig) {
    super();
    if (!/^[A-Za-z0-9_-]{20,200}$/.test(config.token)) throw new AdapterRefusal('CLOUDFLARE_TOKEN_MISSING');
    if (!/^[a-f0-9]{32}$/.test(config.zoneId)) throw new AdapterRefusal('CLOUDFLARE_ZONE_ID_INVALID');
    this.config = { baseUrl: 'https://api.cloudflare.com/client/v4', timeoutMs: 10_000, fetch: globalThis.fetch, ...config };
    if (!this.config.baseUrl.startsWith('https://')) throw new AdapterRefusal('CLOUDFLARE_HTTPS_REQUIRED');
  }
  private async call<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<T> {
    const response = await this.config.fetch(`${this.config.baseUrl}${path}`, {
      method, signal: AbortSignal.timeout(this.config.timeoutMs), redirect: 'error',
      headers: { authorization: `Bearer ${this.config.token}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }).catch(() => { throw new AdapterRefusal('CLOUDFLARE_UNREACHABLE'); });
    const data = await response.json().catch(() => null) as { success?: boolean; result?: T } | null;
    if (!response.ok || !data?.success) throw new AdapterRefusal(`CLOUDFLARE_HTTP_${response.status}`);
    return data.result as T;
  }
  protected async checkZone(zone: string) {
    const result = await this.call<{ name: string }>('GET', `/zones/${this.config.zoneId}`);
    if (dot(result.name) !== zone) throw new AdapterRefusal('ZONE_MISMATCH');
  }
  protected async records(_zone: string, name: string, type: string): Promise<DnsRecordSnapshot[]> {
    const query = new URLSearchParams({ type, name, per_page: '100' });
    const rows = await this.call<CloudflareRecord[]>('GET', `/zones/${this.config.zoneId}/dns_records?${query}`);
    return rows.filter(row => /^[a-f0-9]{32}$/.test(row.id)).map(row => ({
      id: row.id, type: row.type, name: dot(row.name), ttl: row.ttl, priority: row.priority ?? null, proxied: row.proxied ?? null,
      value: row.type === 'MX' ? `${row.priority ?? 0} ${row.content}` : row.type === 'TXT' ? unquote(row.content) : row.content,
    }));
  }
  protected async remove(_zone: string, record: DnsRecordSnapshot) {
    if (!record.id || !/^[a-f0-9]{32}$/.test(record.id)) throw new AdapterRefusal('RECORD_ID_INVALID');
    await this.call('DELETE', `/zones/${this.config.zoneId}/dns_records/${record.id}`);
  }
  protected async create(_zone: string, record: DnsRecordSnapshot) {
    if (!recordValueValid(record.type, record.value)) throw new AdapterRefusal('SNAPSHOT_VALUE_INVALID');
    const [priority, host] = record.type === 'MX' ? record.value.split(/\s+/) : [];
    await this.call('POST', `/zones/${this.config.zoneId}/dns_records`, {
      type: record.type, name: record.name, ttl: record.ttl,
      content: record.type === 'MX' ? host : record.type === 'TXT' ? `"${record.value.replace(/"/g, '\\"')}"` : record.value,
      ...(record.type === 'MX' ? { priority: Number(priority) } : {}),
      ...(record.proxied !== null && ['A', 'AAAA', 'CNAME'].includes(record.type) ? { proxied: record.proxied } : {}),
    });
  }
}

// ---------------------------------------------------------------------------------------------------------------
// BIND (nsupdate + dig)
// ---------------------------------------------------------------------------------------------------------------

export interface BindConfig { server: string; keyPath: string; run?: CommandRunner; binaries?: { nsupdate?: string; dig?: string } }

/** `dig +noall +answer`: "name. TTL IN TYPE rdata". */
export function parseDigAnswer(stdout: string): DnsRecordSnapshot[] {
  return stdout.split('\n').flatMap(line => {
    const match = /^(\S+)\s+(\d+)\s+IN\s+([A-Z]+)\s+(.+)$/.exec(line.trim());
    if (!match) return [];
    const [, name, ttl, type, value] = match;
    return [{ id: null, type: type!, name: dot(name!), ttl: Number(ttl), value: type === 'TXT' ? unquote(value!) : value!.trim(),
      priority: type === 'MX' ? Number(value!.trim().split(/\s+/)[0]) : null, proxied: null }];
  });
}

/** A record in nsupdate's presentation form; TXT is quoted with escapes. Values were type-checked before. */
function rdata(record: Pick<DnsRecordSnapshot, 'type' | 'value'>) {
  if (!recordValueValid(record.type, record.value)) throw new AdapterRefusal('VALUE_INVALID');
  if (record.type === 'TXT') return `"${record.value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  if (record.type === 'MX' || record.type === 'SRV') return record.value.trim().replace(/\s+/g, ' ').replace(/([^.])$/, '$1.');
  if (record.type === 'CNAME' || record.type === 'NS') return `${dot(record.value)}.`;
  return record.value.trim();
}

export class BindDnsAdapter extends DnsPlanner {
  readonly mode = 'bind';
  private readonly server: string;
  private readonly keyPath: string;
  private readonly run: CommandRunner;
  private readonly bin: { nsupdate: string; dig: string };
  constructor(config: BindConfig) {
    super();
    if (!isIP(config.server)) throw new AdapterRefusal('BIND_SERVER_MUST_BE_IP');
    if (!isAbsolute(config.keyPath) || normalize(config.keyPath) !== config.keyPath || !/^[A-Za-z0-9/_.+-]{1,255}$/.test(config.keyPath)) {
      throw new AdapterRefusal('BIND_KEY_PATH_INVALID');
    }
    this.server = config.server;
    this.keyPath = config.keyPath;
    this.run = config.run ?? spawnRunner;
    this.bin = { nsupdate: allowlistedBinary('nsupdate', config.binaries?.nsupdate ?? '/usr/bin/nsupdate'), dig: allowlistedBinary('dig', config.binaries?.dig ?? '/usr/bin/dig') };
  }
  protected async records(_zone: string, name: string, type: string) {
    const result = await this.run(this.bin.dig, [`@${this.server}`, '+noall', '+answer', '+norecurse', '+time=3', '+tries=1', '-t', type, '-q', `${name}.`], { timeoutMs: 8000 });
    if (result.exitCode !== 0) throw new AdapterRefusal(`DIG_FAILED:${result.exitCode}`);
    return parseDigAnswer(result.stdout);
  }
  private async update(zone: string, line: string) {
    const script = [`server ${this.server}`, `zone ${zone}.`, line, 'send', ''].join('\n');
    if (script.split('\n').length !== 5) throw new AdapterRefusal('SCRIPT_INJECTION_BLOCKED');
    const result = await this.run(this.bin.nsupdate, ['-k', this.keyPath, '-t', '10'], { timeoutMs: 15_000, input: script });
    if (result.exitCode !== 0) throw new AdapterRefusal(`NSUPDATE_FAILED:${result.exitCode}`);
  }
  protected async remove(zone: string, record: DnsRecordSnapshot) { await this.update(zone, `update delete ${record.name}. ${record.type} ${rdata(record)}`); }
  protected async create(zone: string, record: DnsRecordSnapshot) {
    const ttl = Number.isInteger(record.ttl) && record.ttl > 0 && record.ttl <= 604_800 ? record.ttl : 300;
    await this.update(zone, `update add ${record.name}. ${ttl} ${record.type} ${rdata(record)}`);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Dry-run lab simulator
// ---------------------------------------------------------------------------------------------------------------

export function defaultDnsLab(): Record<string, DnsRecordSnapshot[]> {
  const r = (name: string, type: string, value: string, ttl = 3600, extra: Partial<DnsRecordSnapshot> = {}): DnsRecordSnapshot =>
    ({ id: null, name, type, value, ttl, priority: type === 'MX' ? Number(value.split(' ')[0]) : null, proxied: null, ...extra });
  return {
    'acme-corp.com': [
      r('acme-corp.com', 'SOA', 'ns1.acme-corp.com. hostmaster.acme-corp.com. 2026120801 7200 3600 1209600 300'),
      r('acme-corp.com', 'NS', 'ns1.acme-corp.com'), r('acme-corp.com', 'NS', 'ns2.acme-corp.com'),
      r('acme-corp.com', 'MX', '10 mx1.acme-corp.com'),
      r('acme-corp.com', 'TXT', 'v=spf1 mx include:_spf.acme-corp.com -all'),
      r('_dmarc.acme-corp.com', 'TXT', 'v=DMARC1; p=quarantine'),
      r('www.acme-corp.com', 'A', '93.184.216.34', 300, { proxied: true }),
      r('legacy-app.acme-corp.com', 'A', '93.184.216.40', 300, { proxied: false }),
      r('old-portal.acme-corp.com', 'CNAME', 'portal.acme-corp.com', 300, { proxied: false }),
    ],
    'acme-labs.com': [
      r('acme-labs.com', 'SOA', 'ns1.acme-labs.com. hostmaster.acme-labs.com. 2026120801 7200 3600 1209600 300'),
      r('acme-labs.com', 'NS', 'ns1.acme-labs.com'),
      r('acme-labs.com', 'MX', '10 mx1.acme-labs.com'), r('acme-labs.com', 'MX', '20 mx2.acme-labs.com'),
    ],
  };
}

export class DryRunDnsAdapter extends DnsPlanner {
  readonly mode = 'dry-run';
  private readonly zones: Map<string, DnsRecordSnapshot[]>;
  private next = 1;
  constructor(seed: Record<string, DnsRecordSnapshot[]> = defaultDnsLab()) {
    super();
    this.zones = new Map(Object.entries(structuredClone(seed)).map(([zone, records]) => [zone, records.map(record => ({ ...record, id: record.id ?? this.id() }))]));
  }
  private id() { return `lab${String(this.next++).padStart(29, '0')}`; }
  /** Lab helper: the simulated zone as it is now. */
  zone(name: string) { return structuredClone(this.zones.get(name) ?? []); }
  protected async checkZone(zone: string) { if (!this.zones.has(zone)) throw new AdapterRefusal('ZONE_NOT_FOUND'); }
  protected async records(zone: string, name: string, type: string) {
    return structuredClone((this.zones.get(zone) ?? []).filter(record => record.name === name && record.type === type));
  }
  protected async remove(zone: string, record: DnsRecordSnapshot) {
    const records = this.zones.get(zone) ?? [];
    const index = records.findIndex(item => item.id === record.id);
    if (index < 0) throw new AdapterRefusal('RECORD_NOT_FOUND');
    records.splice(index, 1);
  }
  protected async create(zone: string, record: DnsRecordSnapshot) { this.zones.get(zone)?.push({ ...structuredClone(record), id: this.id() }); }
}

/** AIIT_DNS_ADAPTER=cloudflare | bind selects a real provider; anything else (and every test run) is the lab. */
export function createDnsAdapter(env: NodeJS.ProcessEnv = process.env, injected?: DnsProviderAdapter): DnsProviderAdapter {
  if (injected) return injected;
  if (env.NODE_ENV !== 'test' && env.AIIT_DNS_ADAPTER === 'cloudflare') {
    return new CloudflareDnsAdapter({ token: env.CLOUDFLARE_API_TOKEN ?? '', zoneId: env.CLOUDFLARE_ZONE_ID ?? '' });
  }
  if (env.NODE_ENV !== 'test' && env.AIIT_DNS_ADAPTER === 'bind') {
    return new BindDnsAdapter({ server: env.BIND_SERVER ?? '', keyPath: env.BIND_NSUPDATE_KEY_PATH ?? '' });
  }
  return new DryRunDnsAdapter();
}
