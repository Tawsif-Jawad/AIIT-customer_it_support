/**
 * Tier 2 server-side Mail & DNS operations: typed contracts and hard safety guards.
 *
 * Every operation follows one path: typed input validation -> read-only dry-run and pre-change snapshot
 * (manifestDigest) -> independent human approval (IT_ADMIN / CTO, never the requester) -> bounded adapter
 * execution -> independent post-change verification -> rollback to the snapshot -> immutable audit log.
 * AI may recommend an operation; it can never request, approve or execute one.
 */
import { createHash } from 'node:crypto';
import { BlockList, isIP } from 'node:net';
import { z } from 'zod';

export const infraOperationKinds = ['mail.ip_block_unblock', 'mail.stop_spam_sender', 'mail.selective_queue_clear', 'dns.remove_record'] as const;
export type InfraOperationKind = typeof infraOperationKinds[number];
export type InfraApproverRole = 'IT_ADMIN' | 'CTO';

/** Above this many queued messages a selective clear needs the CTO. */
export const QUEUE_CLEAR_IT_ADMIN_LIMIT = 500;
export const QUEUE_CLEAR_HARD_LIMIT = 5000;
export const INFRA_APPROVAL_TTL_MS = 15 * 60_000;

const reason = z.string().trim().min(5, 'Give a reason of at least 5 characters.').max(500)
  .refine(text => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text), 'Control characters are not allowed.');
const emailPattern = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@(?=.{4,253}$)(?:(?!-)[A-Za-z0-9-]{1,63}(?<!-)\.)+[A-Za-z]{2,63}$/;
const email = z.string().trim().max(254).regex(emailPattern, 'Use a valid email address.').transform(value => value.toLowerCase());
/** RFC 1123 host name: letters, digits and hyphens per label, alphabetic TLD. */
export const hostnamePattern = /^(?=.{1,253}$)(?:(?!-)[A-Za-z0-9_-]{1,63}(?<!-)\.)+[A-Za-z]{2,63}$/;
const hostname = z.string().trim().max(253).transform(value => value.toLowerCase().replace(/\.$/, '')).refine(value => hostnamePattern.test(value), 'Use a valid DNS name.');

export const ipBlockParamsSchema = z.strictObject({
  action: z.enum(['block', 'unblock']),
  ip: z.string().trim().max(45).refine(value => isIP(value) !== 0, 'Use a valid IPv4 or IPv6 address.'),
  jail: z.string().regex(/^[a-z0-9_-]{1,32}$/, 'Jail names are lowercase letters, digits, - and _ (max 32).'),
  reason,
});

export const spamSenderParamsSchema = z.strictObject({ senderEmail: email, action: z.enum(['hold', 'release']), reason });

/** A queue filter: a full address or "@domain". Never a wildcard. */
const queueAddress = z.string().trim().max(254).transform(value => value.toLowerCase())
  .refine(value => emailPattern.test(value) || /^@(?:(?!-)[a-z0-9-]{1,63}(?<!-)\.)+[a-z]{2,63}$/.test(value), 'Use an email address or @domain.');
export const queueClearParamsSchema = z.strictObject({
  matchSender: queueAddress.optional(),
  matchRecipient: queueAddress.optional(),
  matchReason: z.string().trim().min(3).max(120).regex(/^[\p{L}\p{N} .,:;()'"/@_#=+-]+$/u, 'Plain text only.').optional(),
  maxMessages: z.number().int().min(1).max(QUEUE_CLEAR_HARD_LIMIT).default(QUEUE_CLEAR_IT_ADMIN_LIMIT),
  reason,
}).refine(params => !!(params.matchSender || params.matchRecipient || params.matchReason),
  { message: 'A selective clear needs at least one filter (sender, recipient or reason). Blind "delete all" is never allowed.' });

export const dnsRecordTypes = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'SRV', 'NS'] as const;
export type DnsRecordType = typeof dnsRecordTypes[number] | 'SOA';
export const dnsRemoveParamsSchema = z.strictObject({
  zone: hostname,
  // SOA is listed so a request for it reaches the guard and is refused with a clear reason.
  recordType: z.enum([...dnsRecordTypes, 'SOA']),
  recordName: hostname,
  recordValue: z.string().trim().min(1).max(2048).refine(value => !/[\u0000-\u001f\u007f]/.test(value),
    'Record values cannot contain line breaks or control characters.'),
  reason,
  allowCriticalOverride: z.boolean().optional(),
}).refine(params => params.recordName === params.zone || params.recordName.endsWith(`.${params.zone}`), { message: 'The record must be inside the zone.', path: ['recordName'] })
  .refine(params => recordValueValid(params.recordType, params.recordValue), { message: 'The value does not match the record type.', path: ['recordValue'] });

/** Values are checked per type so they can never smuggle a second command into nsupdate or an API body. */
export function recordValueValid(type: string, raw: string): boolean {
  const value = raw.trim();
  if (/[\r\n]/.test(value)) return false;
  const host = (text: string) => hostnamePattern.test(text.replace(/\.$/, ''));
  switch (type) {
    case 'A': return isIP(value) === 4;
    case 'AAAA': return isIP(value) === 6;
    case 'CNAME': case 'NS': return host(value);
    case 'MX': { const match = /^(\d{1,5})\s+(\S+)$/.exec(value); return !!match && Number(match[1]) <= 65535 && host(match[2]!); }
    case 'SRV': { const match = /^(\d{1,5})\s+(\d{1,5})\s+(\d{1,5})\s+(\S+)$/.exec(value); return !!match && [1, 2, 3].every(i => Number(match[i]) <= 65535) && host(match[4]!); }
    case 'TXT': return value.length <= 2048 && !/[\u0000-\u001f\u007f]/.test(value);
    case 'SOA': return value.length <= 512;
    default: return false;
  }
}

export const infraOperationRequestSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('mail.ip_block_unblock'), params: ipBlockParamsSchema }),
  z.strictObject({ kind: z.literal('mail.stop_spam_sender'), params: spamSenderParamsSchema }),
  z.strictObject({ kind: z.literal('mail.selective_queue_clear'), params: queueClearParamsSchema }),
  z.strictObject({ kind: z.literal('dns.remove_record'), params: dnsRemoveParamsSchema }),
]);
export type InfraOperationRequest = z.infer<typeof infraOperationRequestSchema>;
export type IpBlockParams = z.infer<typeof ipBlockParamsSchema>;
export type SpamSenderParams = z.infer<typeof spamSenderParamsSchema>;
export type QueueClearParams = z.infer<typeof queueClearParamsSchema>;
export type DnsRemoveParams = z.infer<typeof dnsRemoveParamsSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Guards
// ---------------------------------------------------------------------------------------------------------------

const infrastructure = new BlockList();
for (const [net, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.168.0.0', 16], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) infrastructure.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) infrastructure.addSubnet(net, prefix, 'ipv6');

/** `AIIT_PROTECTED_IPS`: comma-separated addresses or CIDR ranges that may never be banned. */
export function protectedIpList(raw = process.env.AIIT_PROTECTED_IPS ?? ''): BlockList {
  const list = new BlockList();
  for (const item of raw.split(',').map(part => part.trim()).filter(Boolean).slice(0, 256)) {
    const [address, bits] = item.split('/');
    const family = isIP(address ?? '');
    if (!family) continue;
    const type = family === 4 ? 'ipv4' : 'ipv6';
    if (bits === undefined) list.addAddress(address!, type);
    else if (/^\d{1,3}$/.test(bits) && Number(bits) <= (family === 4 ? 32 : 128)) list.addSubnet(address!, Number(bits), type);
  }
  return list;
}

const mappedIpv4 = (ip: string) => /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip)?.[1];

/** Reasons a ban would be refused: loopback, private / link-local infrastructure ranges, or a protected address. */
export function ipBanRefusal(ip: string, protectedIps: BlockList = protectedIpList()): string | null {
  const address = mappedIpv4(ip) ?? ip;
  const family = isIP(address);
  if (!family) return 'INVALID_IP';
  const type = family === 4 ? 'ipv4' : 'ipv6';
  if (/^127\./.test(address) || address === '::1' || address === '::') return 'LOOPBACK_PROTECTED';
  if (protectedIps.check(address, type)) return 'PROTECTED_IP';
  if (infrastructure.check(address, type)) return 'INTERNAL_INFRASTRUCTURE_PROTECTED';
  return null;
}

/** Jails whose unban weakens authentication defences: unblocking needs the CTO. */
export const securityCriticalJail = /(?:sasl|ssh|auth|recidive|dovecot|login)/;

export interface DnsZoneFacts { apex: boolean; activeMxAtApex: number }

/** Apex SOA, apex NS and the last apex MX are never removed unless the CTO approves an explicit override. */
export function dnsCriticalReason(params: Pick<DnsRemoveParams, 'zone' | 'recordType' | 'recordName'>, facts: DnsZoneFacts): string | null {
  const apex = params.recordName === params.zone;
  if (params.recordType === 'SOA') return 'APEX_SOA_PROTECTED';
  if (apex && params.recordType === 'NS') return 'APEX_NS_PROTECTED';
  if (apex && params.recordType === 'MX' && facts.activeMxAtApex <= 1) return 'LAST_MX_PROTECTED';
  return null;
}

/** Who must approve. Facts come from the dry-run (matched queue size, zone apex). */
export function requiredApproverRole(request: InfraOperationRequest, facts: { matchedMessages?: number } = {}): InfraApproverRole {
  switch (request.kind) {
    case 'mail.ip_block_unblock':
      return request.params.action === 'unblock' && securityCriticalJail.test(request.params.jail) ? 'CTO' : 'IT_ADMIN';
    case 'mail.stop_spam_sender':
      return 'IT_ADMIN';
    case 'mail.selective_queue_clear':
      return request.params.maxMessages > QUEUE_CLEAR_IT_ADMIN_LIMIT || (facts.matchedMessages ?? 0) > QUEUE_CLEAR_IT_ADMIN_LIMIT ? 'CTO' : 'IT_ADMIN';
    case 'dns.remove_record': {
      const p = request.params;
      return ['MX', 'NS', 'TXT', 'SOA'].includes(p.recordType) || p.recordName === p.zone || p.allowCriticalOverride ? 'CTO' : 'IT_ADMIN';
    }
  }
}

/** Stable JSON (sorted keys) so the same manifest always hashes to the same digest. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as Record<string, unknown>).filter(key => (value as Record<string, unknown>)[key] !== undefined).sort()
      .map(key => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

export function manifestDigest(manifest: unknown): string {
  return createHash('sha256').update(canonicalJson(manifest)).digest('hex');
}

export type InfraOperationStatus = 'PENDING' | 'REJECTED' | 'EXPIRED' | 'EXECUTING' | 'VERIFIED' | 'VERIFICATION_FAILED' | 'FAILED'
  | 'ROLLING_BACK' | 'ROLLED_BACK' | 'ROLLBACK_FAILED';

export interface InfraOperation {
  id: string;
  kind: InfraOperationKind;
  sbuId: string;
  status: InfraOperationStatus;
  generation: number;
  params: InfraOperationRequest['params'];
  adapterMode: string;
  requiredRole: InfraApproverRole;
  manifest: { snapshot: unknown; plan: unknown };
  manifestDigest: string;
  requestedById: string;
  requestedByRole: string;
  decidedById: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  expiresAt: string;
  execution: { at: string; ok: boolean; detail: unknown } | null;
  verification: { at: string; ok: boolean; observed: unknown } | null;
  rollback: { at: string; byId: string; ok: boolean; detail: unknown; verification: { ok: boolean; observed: unknown } } | null;
  failure: string | null;
  createdAt: string;
  updatedAt: string;
}
