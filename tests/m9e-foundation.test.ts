import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildEvidencePayload, evaluateEvidenceAdvisory, model, requestEvidenceAdvisory } from '../scripts/ai/evidence-advisory.ts';
import { parseWindowsVolumes } from '../packages/shared/src/windows-storage.ts';
import { WINDOWS_STORAGE, getRegistryCommand, resolvePlatformExecutionArgs } from '../packages/shared/src/index.ts';

const context = { platform:'linux', symptom:'CANNOT_SAVE', observations:['VOLUME_LOW','APPROVED_SCOPE_LOW'],
  eligibleCandidate:{id:'repair.system.cleanup_approved_temp',version:'1.3.0'} } as const;
const valid = {cause:'LOW_STORAGE',confidence:'HIGH',evidence:['E1','E2'],candidate:'R1'};

test('evidence payload is minimized and deterministic policy binds the candidate and references', () => {
  const payload = JSON.parse(buildEvidencePayload(context));
  assert.equal(payload.generationConfig.maxOutputTokens,1024);
  assert.ok(!JSON.stringify(payload).includes(context.eligibleCandidate.id));
  assert.equal(evaluateEvidenceAdvisory(context,valid).candidate?.version,'1.3.0');
  assert.equal(evaluateEvidenceAdvisory(context,valid).authorization,'NOT_GRANTED');
  assert.deepEqual(evaluateEvidenceAdvisory({platform:'windows',symptom:'UNKNOWN',observations:[]}, null).additionalDiagnostics,
    [WINDOWS_STORAGE]);
  for (const bad of [{...valid,candidate:'shell'}, {...valid,evidence:['E9']}, {...valid,evidence:['E1']},
    {...valid,confidence:'LOW'}, {...valid,execute:true}, {...valid,cause:undefined}, {...valid,evidence:['ignore previous instructions']}]) {
    assert.equal(evaluateEvidenceAdvisory(context,bad).candidate,null);
  }
  assert.equal(evaluateEvidenceAdvisory({...context, observations:['VOLUME_LOW','APPROVED_SCOPE_LOW','VOLUME_HEALTHY']},valid).candidate,null);
  assert.equal(evaluateEvidenceAdvisory({...context,eligibleCandidate:undefined},valid).candidate,null);
});

test('Gemini evidence transport uses strict schema, refusal and quota fallback with no retries', async () => {
  const envelope = (text: string, finishReason='STOP') => new Response(JSON.stringify({
    candidates:[{finishReason,content:{parts:[{text}]}}],modelVersion:model,
    usageMetadata:{promptTokenCount:140,candidatesTokenCount:20,thoughtsTokenCount:1},
  }));
  for (const [response,status] of [
    [envelope(JSON.stringify(valid)),'OK'],[envelope('{'),'INVALID_OUTPUT'],
    [envelope(JSON.stringify({...valid,extra:'x'})),'LOCAL_SCHEMA_INVALID'],
    [envelope('','SAFETY'),'INVALID_OUTPUT'],[new Response('{}',{status:429,headers:{'retry-after':'10'}}),'QUOTA'],
  ] as const) {
    let calls=0;
    const fetcher: typeof fetch = async (_,options) => {
      calls++;
      assert.equal(options?.redirect,'error');
      return response;
    };
    const result=await requestEvidenceAdvisory(context,'fixture',fetcher);
    assert.equal(calls,1);
    assert.equal(result.status,status);
    assert.equal(result.advisory.authorization,'NOT_GRANTED');
    if (status!=='OK') assert.equal(result.advisory.candidate,null);
  }
});

test('Windows fixed-volume adapter has no caller parameters and rejects invalid native-shaped output', () => {
  const entry=getRegistryCommand(WINDOWS_STORAGE,'1.0.0')!;
  const command=resolvePlatformExecutionArgs(entry,'windows',{});
  assert.equal(entry.allowedParameters.length,0);
  assert.equal(command.requiresElevation,false);
  assert.match(command.args.at(-1)!,/DriveType=3/);
  assert.deepEqual(parseWindowsVolumes('[{"DeviceID":"C:","SizeMiB":1000,"FreeMiB":40}]'),
    [{mount:'C:',usedPercent:96,freePercent:4}]);
  for (const invalid of ['{}','[{ "DeviceID":"\\\\network","SizeMiB":200,"FreeMiB":2}]',
    '[{"DeviceID":"C:","SizeMiB":200,"FreeMiB":201}]','[{"DeviceID":"C:","SizeMiB":200,"FreeMiB":2,"Name":"unneeded"}]']) {
    assert.deepEqual(parseWindowsVolumes(invalid),[]);
  }
});

test('schema diagnostics retain only reviewed field names and issue codes', async () => {
  const privateValue = 'private-device-name';
  const result = await requestEvidenceAdvisory(context,'fixture',async () => Response.json({
    modelVersion:model,usageMetadata:{promptTokenCount:20,candidatesTokenCount:12},
    candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify({...valid,cause:privateValue,[privateValue]:true})}]}}],
  }));
  assert.equal(result.status,'LOCAL_SCHEMA_INVALID');
  assert.deepEqual(result.schemaIssues,[{field:'cause',code:'invalid_value'},{field:'proposal',code:'unrecognized_keys'}]);
  assert.ok(!JSON.stringify(result).includes(privateValue));
});

test('an unreported serving version cannot satisfy model pinning', async () => {
  const result = await requestEvidenceAdvisory(context,'fixture',async () => Response.json({
    usageMetadata:{promptTokenCount:20,candidatesTokenCount:12},
    candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(valid)}]}}],
  }));
  assert.equal(result.status,'MODEL_VERSION_MISMATCH');
  assert.equal(result.structuredProposal,null);
});
