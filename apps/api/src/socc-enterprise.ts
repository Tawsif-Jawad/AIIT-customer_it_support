import { z } from 'zod';

const categories = {
  'live-account': 'cat-socc-directory',
  'live-share': 'cat-socc-files',
  'live-smtp': 'cat-socc-mail',
  'live-imap': 'cat-socc-mail',
  'live-emp-smtp': 'cat-socc-mail',
  'live-emp-imap': 'cat-socc-mail',
} as const;
export type EnterpriseRepair = keyof typeof categories;
export function enterpriseRepair(kind: string): kind is EnterpriseRepair {
  return Object.hasOwn(categories,kind);
}
export const soccCategory = (kind: string) => enterpriseRepair(kind) ? categories[kind] : 'cat-internet-conn';

export function livingEmployee(id: string, email: string) {
  const number = /^FIC-00([13-8])$/.exec(id)?.[1];
  return number && email === 'employee'+number+'@example.test' ? 'employee-00'+number : null;
}

const base = z.object({
  source:z.literal('guest-enterprise-probe'), employeeId:z.string().regex(/^employee-00[13-8]$/),
  segment:z.string().regex(/^Business unit [1-3]$/),departmentId:z.string().regex(/^dept-[1-3]-[12]$/),
  measuredAt:z.string().datetime({offset:true}),
});
const flags = z.boolean().nullable();
export const enterpriseProbe = z.discriminatedUnion('service',[
  base.extend({service:z.literal('directory'),data:z.object({
    available:z.boolean(), identityVerified:z.boolean(), locked:flags, disabled:flags,
    authenticated:flags, departmentMember:flags, container:z.literal('Users').nullable(),
  })}),
  base.extend({service:z.literal('files'),data:z.object({
    ownAccess:z.enum(['readable','denied','unavailable']),otherAccess:z.enum(['readable','denied','unavailable']),
  })}),
  base.extend({service:z.literal('mail'),data:z.object({
    dns:z.boolean(),network:z.boolean(),smtp:z.boolean(),imap:z.boolean(),smtpAuth:flags,imapAuth:flags,received:flags,
  })}),
]);
type Probe = z.infer<typeof enterpriseProbe>;
const healthy = (probe: Probe, delivery = false) => {
  switch (probe.service) {
    case 'directory': return probe.data.available && probe.data.identityVerified && probe.data.locked===false &&
      probe.data.disabled===false && probe.data.authenticated===true;
    case 'files': return probe.data.ownAccess==='readable' && probe.data.otherAccess==='denied';
    case 'mail': return probe.data.dns && probe.data.network && probe.data.smtp && probe.data.imap &&
      probe.data.smtpAuth===true && probe.data.imapAuth===true && (!delivery || probe.data.received===true);
  }
};
function affected(probe: Probe, kind: EnterpriseRepair) {
  if (kind==='live-account' && probe.service==='directory') {
    return probe.data.available && probe.data.identityVerified && probe.data.locked===true &&
      probe.data.disabled===false && probe.data.authenticated===false;
  }
  if (kind==='live-share' && probe.service==='files') return probe.data.ownAccess==='denied' && probe.data.otherAccess==='denied';
  if (probe.service==='mail' && probe.data.dns && probe.data.network) {
    return (kind==='live-smtp' || kind==='live-emp-smtp') && !probe.data.smtp && probe.data.imapAuth===true ||
      (kind==='live-imap' || kind==='live-emp-imap') && !probe.data.imap && probe.data.smtpAuth===true;
  }
  return false;
}
const proofFields = z.object({
  baseline:z.tuple([enterpriseProbe]),before:z.tuple([enterpriseProbe]),after:z.tuple([enterpriseProbe]).nullable(),
});

export function validateEnterpriseProof(value: unknown, kind: EnterpriseRepair, employee: string, verified: boolean) {
  const scope = proofFields.safeParse(value);
  if (!scope.success) return null;
  const baseline=scope.data.baseline[0], before=scope.data.before[0], after=scope.data.after?.[0]??null;
  const requesterScope=kind==='live-smtp'||kind==='live-imap'?'employee-003':employee;
  if ([baseline,before,...(after?[after]:[])].some(row=>row.employeeId!==requesterScope || row.service!==before.service ||
      row.departmentId!==before.departmentId || row.segment!==before.segment) ||
      !healthy(baseline) || !affected(before,kind) || (verified && (!after || !healthy(after,true)))) return null;
  return { baseline,before,after };
}
