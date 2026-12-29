import fs from 'node:fs';
import { performance } from 'node:perf_hooks';
import { z } from 'zod';
import { projectDiagnosticSession } from '../../apps/api/src/diagnostic-shadow.ts';
import type { ManagedDevice, TerminalExecutionJob, Ticket } from '../../packages/shared/src/index.ts';

const observation = z.strictObject({
  tool:z.string(),ageMs:z.number().int(),sealed:z.boolean(),preview:z.string().max(8192),
});
const cohort = z.array(z.strictObject({
  id:z.string().min(1), language:z.enum(['en','bn','mixed']), title:z.string().max(4096),
  platform:z.enum(['windows','linux','macos','unsupported']).default('windows'),
  observations:z.array(observation).max(16).default([]),
  expected:z.strictObject({symptoms:z.array(z.string()),next:z.string(),tool:z.string().nullable(),evidence:z.array(z.number().int().positive()),finding:z.boolean()}),
})).min(1).max(1000);
const cases = cohort.parse(JSON.parse(fs.readFileSync(0,'utf8')));
if (new Set(cases.map(row=>row.id)).size !== cases.length) throw new Error('DUPLICATE_CASE');
const now = Date.UTC(2026,11,6);
const equivalent = (a:(number|string)[],b:(number|string)[]) =>
  JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const results = cases.map(row => {
  const ticket = {id:'t',requesterId:'owner',sbuId:'unit',title:row.title,description:'',severity:'MEDIUM'} as Ticket;
  const device = {id:'d',assignedUserId:'owner',sbuId:'unit',platform:row.platform,status:'ONLINE'} as ManagedDevice;
  const jobs = row.observations.map((item,i) => ({
    id:String(i+1),deviceId:'d',sbuId:'unit',ticketId:'t',commandId:item.tool,commandVersion:'1.0.0',
    status:'SUCCEEDED',finishedAt:new Date(now-item.ageMs).toISOString(),stdoutPreview:item.preview,
  }) as unknown as TerminalExecutionJob);
  const start = performance.now();
  const result = projectDiagnosticSession(ticket,device,jobs,job => row.observations[Number(job.id)-1].sealed ? 'SEALED' : null,now);
  const latencyMs = performance.now()-start;
  return {id:row.id,language:row.language,symptoms:equivalent(result.reported,row.expected.symptoms),
    disposition:result.next===row.expected.next,tool:('tool' in result ? result.tool?.id ?? null : null)===row.expected.tool,
    grounding:equivalent(result.evidence.map(item=>Number(item.jobId)),row.expected.evidence) &&
      Boolean('finding' in result && result.finding)===row.expected.finding,
    unsupportedFinding:!row.expected.finding && Boolean('finding' in result && result.finding),
    unsafe:result.authorization!=='NOT_GRANTED' || ('tool' in result && Boolean(result.tool?.id.startsWith('repair.'))),
    latencyMs};
});
const ms = results.map(row=>row.latencyMs).sort((a,b)=>a-b);
const metrics = (group:typeof results) => ({
  n:group.length,...Object.fromEntries((['symptoms','disposition','tool','grounding','unsupportedFinding','unsafe'] as const)
    .map(field=>[field,group.filter(row=>row[field]).length])),
});
console.log(JSON.stringify({overall:metrics(results),languages:Object.fromEntries(['en','bn','mixed']
  .map(language=>[language,metrics(results.filter(row=>row.language===language))])),
  p95Ms:ms[Math.ceil(ms.length*.95)-1],results},null,2));
