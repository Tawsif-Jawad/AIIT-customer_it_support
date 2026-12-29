import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { soccIncident } from './socc-recovery.ts';

export const lifecycleCategory = 'cat-socc-lifecycle';
export const profiles = {
  'FIC-009': {employee:'employee-009',sbu:'office-sbu-2',department:'dept-2-1',asset:'office-asset-8'},
  'FIC-010': {employee:'employee-010',sbu:'office-sbu-3',department:'dept-2-2',asset:'office-asset-9'},
} as const;
const actions = ['password-reset','onboard','offboard'] as const;
type Action = typeof actions[number] | 'software-install' | 'software-remove';
type Employee = {id:string; email:string; roleName:string};
export type LifecycleScope = {action:Action; employee:string; targetId:string};

export function lifecycleScope(actor: Employee, raw: unknown): LifecycleScope | null {
  const body=z.strictObject({lifecycleAction:z.enum(actions),lifecycleTarget:z.string().optional()}).safeParse(raw);
  if (!body.success) return null;
  const {lifecycleAction:action,lifecycleTarget:target}=body.data;
  if (action==='password-reset') {
    const id=/^FIC-00([3-8])$/.exec(actor.id)?.[1];
    return actor.roleName==='EMPLOYEE' && id && actor.email===`employee${id}@example.test` && (!target||target===actor.id)
      ? {action,employee:'employee-00'+id,targetId:actor.id} : null;
  }
  const profile=target && Object.hasOwn(profiles,target) ? profiles[target as keyof typeof profiles] : undefined;
  return actor.roleName==='IT_ADMIN' && profile && target ? {action,employee:profile.employee,targetId:target} : null;
}

const step = z.enum(['directory-password-verified','directory-created','department-entitlement-provisioned','mailbox-provisioned',
  'directory-mail-and-share-verified','directory-disabled','mailbox-access-disabled','department-entitlement-revoked','revocation-verified','software-verified']);
const account=z.object({available:z.boolean(),identityVerified:z.boolean(),locked:z.boolean().nullable(),disabled:z.boolean().nullable(),
  authenticated:z.boolean().nullable(),departmentMember:z.boolean().nullable(),container:z.enum(['Users','Lifecycle']).nullable()});
const share=z.enum(['readable','denied','unavailable']);
const nativeState=z.object({directory:account,shares:z.object({ownAccess:share,otherAccess:share}),mail:z.object({
  smtp:z.boolean(),imap:z.boolean(),smtpAuth:z.boolean().nullable(),imapAuth:z.boolean().nullable(),received:z.boolean().nullable(),
})});
const reset=z.object({newSecretAuthenticated:z.literal(true),previousSecretRejected:z.literal(true),
  mustChangeAtNextSignIn:z.boolean(),credentialHandoff:z.literal('authorized-it-required')});
const verdict=z.object({attemptId:z.string().regex(soccIncident),employee:z.string(),action:z.enum([...actions,'software-install','software-remove']),state:z.enum(['verified','partial']),
  steps:z.array(step).max(5),evidence:z.union([nativeState,reset,z.object({packageId:z.literal('socc-office-diagnostic'),
    version:z.literal('1.0.0').nullable(),present:z.boolean(),functional:z.boolean()})]).optional(),reason:z.string().max(120).optional()});
const record=z.object({attemptId:z.string().regex(soccIncident),ticketId:z.string(),state:z.enum(['running','unknown','verified','partial']),
  receipt:verdict.optional()});

export function lifecycleFailurePhase(reason: string | undefined) {
  if(reason?.startsWith('password-reset-'))return 'password verification';
  const phase=reason?.split(' [')[0]??'';
  const phases: Readonly<Record<string,string>>={
    'directory-connect':'directory availability','directory-create':'directory account creation',
    'group-entitlement':'department access assignment','mail-availability':'mail service availability',
    'onboarding-readback':'onboarding verification','password-rotation':'password verification',
    'Resource busy':'conflicting laboratory activity','Lifecycle operation unavailable':'laboratory availability',
    'Interrupted before verification':'interrupted before verification',
  };
  return Object.hasOwn(phases,phase)?phases[phase]:null;
}

export function validReadback(receipt: z.infer<typeof verdict>, scope: LifecycleScope) {
  const evidence=receipt.evidence;
  if(receipt.state!=='verified'||receipt.employee!==scope.employee||receipt.action!==scope.action||!evidence)return false;
  if(scope.action==='software-install'||scope.action==='software-remove') {
    return 'packageId' in evidence && receipt.steps.includes('software-verified') &&
      (scope.action==='software-install' ? evidence.present&&evidence.functional&&evidence.version==='1.0.0' :
        !evidence.present&&!evidence.functional&&evidence.version===null);
  }
  if(scope.action==='password-reset')return 'mustChangeAtNextSignIn' in evidence && evidence.mustChangeAtNextSignIn &&
    receipt.steps.includes('directory-password-verified');
  if(!('directory' in evidence)||!evidence.directory.available||!evidence.directory.identityVerified)return false;
  return scope.action==='onboard'
    ? evidence.directory.authenticated===true && evidence.directory.disabled===false && evidence.directory.departmentMember===true &&
      evidence.directory.container==='Lifecycle' && evidence.shares.ownAccess==='readable' && evidence.shares.otherAccess==='denied' &&
      evidence.mail.smtpAuth===true && evidence.mail.imapAuth===true && evidence.mail.received===true &&
      receipt.steps.includes('directory-mail-and-share-verified')
    : evidence.directory.disabled===true && evidence.directory.authenticated===false && evidence.directory.departmentMember===false &&
      evidence.shares.ownAccess==='denied' && evidence.mail.smtp && evidence.mail.imap &&
      evidence.mail.imapAuth===false && evidence.mail.smtpAuth===false && receipt.steps.includes('revocation-verified');
}

export function configuredLifecycle() {
  const port=Number(process.env.AIIT_SOCC_RECOVERY_PORT);
  const token=process.env.AIIT_SOCC_RECOVERY_TOKEN;
  const key=process.env.AIIT_SOCC_REPAIR_GRANT_TOKEN;
  if (process.env.AIIT_SOCC_LIFECYCLE!=='1'||process.env.NODE_ENV!=='test'||!Number.isInteger(port)||port<1024||port>65535||
      !token||!key||!/^[a-f0-9]{64}$/.test(token)||!/^[a-f0-9]{64}$/.test(key))return undefined;
  return async function call(operation:'run'|'read',scope:LifecycleScope,ticketId:string,attemptId:string,expiresAt:number) {
    const {action,employee}=scope;
    const signed={action,employee,ticketId,attemptId,expiresAt};
    const payload=Buffer.from(JSON.stringify(signed)).toString('base64url');
    const grant=payload+'.'+createHmac('sha256',key).update('lifecycle-v1.'+payload).digest('hex');
    try {
      const response=await fetch(`http://127.0.0.1:${port}/api/integration/live-lab/lifecycle`,{
        method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},
        body:JSON.stringify({operation,ticketId,attemptId,...(operation==='run'?{action,employee,grant}:{})}),
        signal:AbortSignal.timeout(7000),redirect:'error',
      });
      if(!response.ok)return null;
      const value=await response.json();
      if(value?.state==='not-started')return {state:'not-started' as const};
      const parsed=record.safeParse(value);
      if(!parsed.success||parsed.data.attemptId!==attemptId||parsed.data.ticketId!==ticketId||
        (parsed.data.receipt && parsed.data.receipt.attemptId!==attemptId))return null;
      return parsed.data;
    } catch {return null;}
  };
}
