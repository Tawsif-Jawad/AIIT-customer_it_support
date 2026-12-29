import { createHash, verify, type KeyObject } from 'node:crypto';
import { z } from 'zod';

export const cleanupPilot = {
  commandId: 'repair.system.cleanup_approved_temp',
  commandVersion: '1.1.0',
  directory: '/tmp/aiit-agent-cache',
  device: 'workstation-001',
  employee: 'FIC-001',
  image: '0a52b8895f39bf896635bfa1f93303f39e5f7ae57c69d5281ae772e55833f3f0',
  maxFiles: 10,
  maxBytes: 1048576,
  maxDispatches: 3,
  maxAggregateFiles: 30,
  maxAggregateBytes: 3145728,
} as const;

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const id = z.string().min(1).max(128);
const timestamp = z.number().int().nonnegative();
const count = z.number().int().nonnegative();
const identity = z.strictObject({
  device: z.literal(cleanupPilot.device), employee: z.literal(cleanupPilot.employee),
  image: z.literal(cleanupPilot.image), enrollment: id, boot: id,
  os: z.literal('alpine-linux'), arch: z.literal('aarch64'),
});
const mount = z.strictObject({
  directory: z.literal(cleanupPilot.directory), type: z.literal('tmpfs'),
  target: z.literal('/tmp'), mountId: id, deviceNumber: id, directoryInode: id,
  uid: count.positive(), mode: z.literal(448), nested: z.literal(false), bind: z.literal(false),
});
const file = z.strictObject({
  name: z.string().regex(/^aiit-synthetic-disposable-[a-zA-Z0-9_-]{1,80}$/),
  inode: id, uid: count, bytes: count, sha256: digest,
});
const manifestSchema = z.strictObject({
  generator: z.literal('aiit-synthetic-cache-fixture@1.0.0'),
  identity, mount,
  files: z.array(file.extend({createdAt: timestamp})).min(1).max(cleanupPilot.maxFiles),
});
const evidenceSchema = z.strictObject({
  identity, mount, measuredAt: timestamp, manifestDigest: digest,
  files: z.array(file.extend({kind: z.literal('regular'), links: z.literal(1)})).min(1).max(cleanupPilot.maxFiles),
  controlDigest: digest, freeBytes: count, requiredFreeBytes: count.positive(),
});

type SignedDocument = { payload: string; signature: string };

function authenticated(document: SignedDocument, key: KeyObject): unknown {
  if (key.type !== 'public' || key.asymmetricKeyType !== 'ed25519' ||
      document.payload.length > 16_384 || !/^[a-f0-9]{128}$/.test(document.signature) ||
      !verify(null, Buffer.from(document.payload), key, Buffer.from(document.signature, 'hex'))) return null;
  try { return JSON.parse(document.payload); } catch { return null; }
}

/** Offline review only. Keys and enrollment must come from the reviewing host, never request data. */
export function reviewCleanupPilot(input: {
  manifest: SignedDocument; evidence: SignedDocument; manifestKey: KeyObject; evidenceKey: KeyObject;
  enrollment: string; boot: string; now: number;
}) {
  const manifest = manifestSchema.safeParse(authenticated(input.manifest,input.manifestKey));
  const evidence = evidenceSchema.safeParse(authenticated(input.evidence,input.evidenceKey));
  if (!manifest.success || !evidence.success) return {status:'REJECTED',reason:'INVALID_SIGNED_DOCUMENT'} as const;
  const m=manifest.data, e=evidence.data;
  const manifestDigest=createHash('sha256').update(input.manifest.payload).digest('hex');
  if (e.manifestDigest!==manifestDigest || m.identity.enrollment!==input.enrollment || m.identity.boot!==input.boot ||
      JSON.stringify(m.identity)!==JSON.stringify(e.identity) || JSON.stringify(m.mount)!==JSON.stringify(e.mount)) {
    return {status:'REJECTED',reason:'SCOPE_MISMATCH'} as const;
  }
  const age=input.now-e.measuredAt;
  if (!Number.isSafeInteger(input.now) || age<0 || age>30_000) return {status:'REJECTED',reason:'STALE_EVIDENCE'} as const;
  const observed=new Map(e.files.map(row=>[row.name,row]));
  const bytes=m.files.reduce((total,row)=>total+row.bytes,0);
  if (observed.size!==e.files.length || new Set(m.files.map(row=>row.name)).size!==m.files.length ||
      new Set(m.files.map(row=>row.inode)).size!==m.files.length || m.files.length!==observed.size ||
      bytes>cleanupPilot.maxBytes || m.files.some(row=>{
        const match=observed.get(row.name);
        return row.uid!==m.mount.uid || e.measuredAt-row.createdAt<86_400_000 ||
          !match || row.inode!==match.inode || row.uid!==match.uid ||
          row.bytes!==match.bytes || row.sha256!==match.sha256;
      })) return {status:'REJECTED',reason:'FILE_SET_MISMATCH'} as const;
  if (e.freeBytes>=e.requiredFreeBytes || bytes<e.requiredFreeBytes-e.freeBytes) {
    return {status:'REJECTED',reason:'CACHE_CONDITION_UNSUPPORTED'} as const;
  }
  return {status:'BLOCKED',reason:'PILOT_DISABLED',manifestDigest,
    evidenceDigest:createHash('sha256').update(input.evidence.payload).digest('hex'),
    eligibleFiles:m.files.length,eligibleBytes:bytes,
    proposal:{commandId:cleanupPilot.commandId,commandVersion:cleanupPilot.commandVersion,
      parameters:{tempScope:'aiit-agent-cache'}}} as const;
}
