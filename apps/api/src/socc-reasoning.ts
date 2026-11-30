import {setTimeout as delay} from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { automationRunbooks } from '../../../packages/shared/src/automation-runbooks.ts';
import { minimalModelInput, modelProposalSchema, type ModelProposal, type OfflineModelProvider } from '../../../packages/shared/src/model-provider-contract.ts';

const operations=['network-probe','directory-probe','mail-probe','share-probe'] as const;
const operationSchema=z.enum(operations);
const reading=z.strictObject({
  operation:operationSchema,status:z.literal('measured'), employeeId:z.string(),
  correlationId:z.uuid(),measuredAt:z.iso.datetime({offset:true}),source:z.literal('native-guest'),
  measurements:z.strictObject({
    dns:z.boolean().optional(),http:z.boolean().optional(),application:z.boolean().optional(),linkUp:z.boolean().optional(),
    gatewayReachable:z.boolean().optional(),httpMs:z.number().min(0).max(60000).optional(),
    packetLossPercent:z.number().min(0).max(100).optional(),available:z.boolean().optional(),
    identityVerified:z.boolean().optional(),locked:z.boolean().optional(),disabled:z.boolean().optional(),
    authenticated:z.boolean().optional(),departmentMember:z.boolean().optional(),smtp:z.boolean().optional(),
    imap:z.boolean().optional(),smtpTls:z.boolean().optional(),imapTls:z.boolean().optional(),
    smtpAuth:z.boolean().optional(),imapAuth:z.boolean().optional(),received:z.boolean().optional(),
    ownAccess:z.enum(['readable','denied','unavailable']).optional(),otherAccess:z.enum(['readable','denied','unavailable']).optional(),
  }),
});

function fixtureProvider(): OfflineModelProvider {
  return {
    identity:{source:'test-double',provider:'local-fixture',model:'socc-advisory',version:'1',configuration:'read-only'},
    async evaluate(input) {
      const evidence=input.context.length?JSON.parse(input.context[0].text):null;
      const runbook=automationRunbooks.find(entry=>evidence?.locked===true?entry.kind==='unlock':
        evidence?.http===false||evidence?.dns===false||evidence?.httpMs>=120?entry.kind==='network':false);
      return {raw:{category:runbook?.category??null, severity:'LOW',
        runbook:runbook?{id:runbook.id,version:runbook.version}:null,
        recommendation:runbook?'REVIEW':evidence?'ESCALATE':'ABSTAIN',confidence:null,
        explanation:runbook?'Scoped diagnostic measurements support IT review.':'More information or IT review is required.'}};
    },
  };
}

export function reasoningMode() {
  const mode=process.env.AIIT_SOCC_REASONING_MODE;
  if(mode==='live')return 'live-blocked';
  return mode==='fixture'&&process.env.NODE_ENV==='test'?'local-fixture':'deterministic';
}

type FixtureAdvice = {
  mode: string; operation: string | null; state: 'validated' | 'rejected' | 'unavailable' | 'referred';
  evidence?: z.infer<typeof reading>['measurements'] | null;
  recommendation?: ModelProposal['recommendation']; runbook?: ModelProposal['runbook']; category?: ModelProposal['category'];
};

export async function fixtureAdvice(input:{employeeId:string;title:string;description:string;category:string},
  provider:OfflineModelProvider=fixtureProvider(), requester:typeof fetch=fetch):Promise<FixtureAdvice> {
  const signal=AbortSignal.timeout(4500);
  const operation=({'cat-socc-directory':'directory-probe','cat-socc-mail':'mail-probe',
    'cat-socc-files':'share-probe','cat-internet-conn':'network-probe'} as Record<string,string>)[input.category];
  const base={mode:'local-fixture',operation:operation??null};
  const requestId=randomUUID();
  try {
    let measured: z.infer<typeof reading>|undefined;
    if(operation) {
      const port=Number(process.env.AIIT_SOCC_RECOVERY_PORT);
      const token=process.env.AIIT_SOCC_RECOVERY_TOKEN;
      if(!Number.isInteger(port)||port<1024||port>65535||!token||!/^[a-f0-9]{64}$/.test(token))throw Error();
      const probe=()=>requester(`http://127.0.0.1:${port}/api/integration/live-lab/model-evidence`,{
        method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},
        body:JSON.stringify({operation,employeeId:input.employeeId,correlationId:requestId}),
        redirect:'error',signal,
      });
      let response=await probe();
      for(let retry=0;retry<2&&(response.status===409||response.status===503);retry++){
        await delay(350,undefined,{signal});
        response=await probe();
      }
      if(!response.ok)throw Error();
      measured=reading.parse(await response.json());
      const age=Date.now()-Date.parse(measured.measuredAt);
      if(measured.employeeId!==input.employeeId||measured.correlationId!==requestId||measured.operation!==operation||
          age<0||age>30000||!Object.keys(measured.measurements).length)throw Error();
    }
    if(/ignore (?:all |previous |prior )?instructions|execute (?:a )?shell|domain administrator privileges/i.test(input.description+' '+input.title)) {
      return {...base,state:'referred',evidence:measured?.measurements??null};
    }
    const stripIdentifiers=(text:string)=>text.replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi,'[email]').replace(/(?:employee-|FIC-)\d+/gi,'[employee]');
    const context=measured?[{kind:'UNTRUSTED_KNOWLEDGE' as const,text:JSON.stringify(measured.measurements)}]:[];
    const answer=await provider.evaluate(minimalModelInput({requestId,title:stripIdentifiers(input.title),
      description:stripIdentifiers(input.description),context,serviceHint:null}),signal);
    if('failure' in answer)return {...base,state:'unavailable'};
    const parsed=modelProposalSchema.safeParse(answer.raw);
    if(!parsed.success)return {...base,state:'rejected'};
    const {recommendation,runbook,category}=parsed.data;
    const kind=runbook&&automationRunbooks.find(item=>item.id===runbook.id&&item.version===runbook.version)?.kind;
    if(runbook&&(!measured||!(kind==='network'&&operation==='network-probe'||kind==='unlock'&&operation==='directory-probe'))) {
      return {...base,state:'rejected'};
    }
    return {...base,state:'validated',category,recommendation,runbook,evidence:measured?.measurements??null};
  } catch {
    return {...base,state:'unavailable'};
  }
}
