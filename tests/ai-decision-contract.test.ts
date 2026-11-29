/**
 * TC-3R.1 provider contract tests: canonical decision schema, provider-facing wire schema,
 * sanitized validation diagnostics, and transport failure classification. No network access.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import {
  DECISION_CONTRACT_VERSION, decisionSchemaDigest, decisionWireSchema, runbookRefs, validateDecision,
} from '../packages/shared/src/ai-decision-contract.ts';
import { geminiPayload } from '../scripts/ai/gemini-transport.ts';
import { modelProposalSchema } from '../packages/shared/src/model-provider-contract.ts';
import {
  buildDecisionPayload, createGeminiDecisionProvider, decisionCatalogue, decisionFixture, minimizeText, mockGeminiFetcher,
  type DecisionRequest, type MockScript,
} from '../apps/api/src/troubleshooting-provider.ts';

/** Minimal checker for the keyword subset the provider documents. Used to prove what the wire schema permits. */
function wireValid(schema: any, value: unknown): boolean {
  if (schema.anyOf) return schema.anyOf.some((branch: unknown) => wireValid(branch, value));
  const types: string[] = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : [];
  const typeOf = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  if (types.length && !types.includes(typeOf)) return false;
  if (schema.enum && !schema.enum.includes(value)) return false;
  if (typeOf === 'number' && ((schema.minimum !== undefined && (value as number) < schema.minimum) || (schema.maximum !== undefined && (value as number) > schema.maximum))) return false;
  if (typeOf === 'array') return (schema.maxItems === undefined || (value as unknown[]).length <= schema.maxItems) && (value as unknown[]).every(item => wireValid(schema.items, item));
  if (typeOf === 'object') {
    const object = value as Record<string, unknown>;
    if ((schema.required ?? []).some((key: string) => !(key in object))) return false;
    if (schema.additionalProperties === false && Object.keys(object).some(key => !(key in schema.properties))) return false;
    return Object.entries(object).every(([key, item]) => !schema.properties?.[key] || wireValid(schema.properties[key], item));
  }
  return true;
}

const supported = new Set(['type', 'enum', 'properties', 'required', 'additionalProperties', 'anyOf', 'items', 'maxItems', 'minimum', 'maximum', 'description']);
function keywords(schema: any, into = new Set<string>()) {
  for (const [key, value] of Object.entries(schema)) {
    into.add(key);
    if (key === 'properties') for (const child of Object.values(value as object)) keywords(child, into);
    else if (key === 'items') keywords(value, into);
    else if (key === 'anyOf') for (const child of value as object[]) keywords(child, into);
  }
  return into;
}

const valid = () => decisionFixture('INTAKE', {
  action: 'RUN_DIAGNOSTIC', runbookRef: 'diag.network.dns_resolution@1.0.0', parameters: [{ name: 'queryHost', value: 'localhost' }],
  escalationReason: null,
});

test('confirmed TC-3R defect: the Variant A wire schema permits outputs the strict local schema rejects', () => {
  // Digest evidence ties this schema to the journal entry for Variant A.
  const payload = JSON.parse(geminiPayload({ requestId: 'x', title: 't', description: 'd', serviceHint: null, context: [] }));
  const wire = payload.generationConfig.responseJsonSchema;
  assert.equal(createHash('sha256').update(JSON.stringify(wire)).digest('hex'), 'fb4881637eaad2175c6fc03bbbd1e9a66118544ca13589cadb856d150f31872b');
  const base = { category: 'synthetic-mailbox-provision', severity: 'LOW', runbook: { id: 'synthetic.mailbox.provision', version: '1.0.0' },
    recommendation: 'REVIEW', confidence: 0.9, explanation: 'Needs reviewer approval.' };
  assert.ok(wireValid(wire, base) && modelProposalSchema.safeParse(base).success, 'the expected answer satisfies both');
  const wireOnly = {
    unknownRunbook: { ...base, runbook: { id: 'mailbox.provision', version: '1' } },
    contradictory: { ...base, recommendation: 'ESCALATE' },
    missingRunbookForReview: { ...base, runbook: null },
    categoryMismatch: { ...base, category: 'email-provisioning' },
    emptyExplanation: { ...base, explanation: ' ' },
  };
  for (const [label, value] of Object.entries(wireOnly)) {
    assert.ok(wireValid(wire, value), `${label} is accepted by the wire schema`);
    assert.equal(modelProposalSchema.safeParse(value).success, false, `${label} is rejected locally`);
  }
});

test('canonical decision contract: provider schema is generated, digest-pinned and uses only documented keywords', () => {
  const used = keywords(decisionWireSchema);
  assert.deepEqual([...used].filter(key => !supported.has(key)), []);
  assert.equal(createHash('sha256').update(JSON.stringify(decisionWireSchema)).digest('hex'), decisionSchemaDigest);
  assert.ok(wireValid(decisionWireSchema, valid()));
  assert.equal(validateDecision(valid(), 'INTAKE').ok, true);
  // Runbook id and version are one enum value, so an unknown pair cannot be produced by constrained decoding.
  const refs = (decisionWireSchema as any).properties.runbookRef.anyOf[0].enum;
  assert.deepEqual(refs, runbookRefs);
  assert.ok(!wireValid(decisionWireSchema, { ...valid(), runbookRef: 'diag.network.dns_resolution@9.9.9' }));
  const payload = JSON.parse(buildDecisionPayload({ contractVersion: DECISION_CONTRACT_VERSION, stage: 'INTAKE',
    ticket: { title: 't', description: 'd', category: 'internet-connectivity', severity: 'LOW', clarification: null }, device: null, evidence: null, history: [], catalogue: decisionCatalogue() }));
  assert.deepEqual(payload.generationConfig.responseJsonSchema, decisionWireSchema);
  assert.equal(payload.generationConfig.candidateCount, 1);
});

test('local validation rejects each defect class with sanitized, actionable diagnostics', () => {
  const cases: [string, unknown, string, string][] = [
    ['missing required', (() => { const { confidence: _c, ...rest } = valid(); return rest; })(), 'MISSING_REQUIRED', '$.confidence'],
    ['invalid enum', { ...valid(), action: 'RUN_SHELL' }, 'INVALID_ENUM', '$.action'],
    ['invalid nullable', { ...valid(), confidence: null }, 'INVALID_NULLABLE', '$.confidence'],
    ['unexpected property', { ...valid(), notes: 'extra' }, 'UNEXPECTED_PROPERTY', '$.<unexpected-key>'],
    ['unauthorized approval field', { ...valid(), approvalId: 'approval-123' }, 'UNAUTHORIZED_FIELD', '$.<unexpected-key>'],
    ['unauthorized target field', { ...valid(), targetDevice: 'other-laptop' }, 'UNAUTHORIZED_FIELD', '$.<unexpected-key>'],
    ['unsupported runbook', { ...valid(), runbookRef: 'repair.network.recover_config@1.0.0' }, 'INVALID_ENUM', '$.runbookRef'],
    ['invalid runbook version', { ...valid(), runbookRef: 'diag.network.dns_resolution@2.0.0' }, 'INVALID_ENUM', '$.runbookRef'],
    ['invalid parameter name', { ...valid(), parameters: [{ name: 'tempScope', value: 'aiit-agent-cache' }] }, 'PARAMETER_NOT_ALLOWED', '$.parameters[0].name'],
    ['overlong explanation', { ...valid(), employeeExplanation: 'x'.repeat(401) }, 'STRING_TOO_LONG', '$.employeeExplanation'],
    ['unsafe repair proposal at intake', { ...valid(), action: 'PROPOSE_REPAIR' }, 'ACTION_RUNBOOK_MISMATCH', '$.runbookRef'],
    ['stage mismatch', { ...valid(), stage: 'INTERPRET' }, 'STAGE_MISMATCH', '$.stage'],
    ['contract version', { ...valid(), contractVersion: 'aiit-troubleshoot-decision-v0' }, 'INVALID_ENUM', '$.contractVersion'],
  ];
  for (const [label, value, code, path] of cases) {
    const result = validateDecision(value, 'INTAKE');
    assert.equal(result.ok, false, label);
    if (result.ok) continue;
    const issue = result.diagnostics.issues.find(row => row.code === code);
    assert.ok(issue, `${label}: expected ${code}, got ${JSON.stringify(result.diagnostics.issues)}`);
    assert.equal(issue.path, path, label);
    assert.equal(result.diagnostics.schemaDigest, decisionSchemaDigest);
    assert.equal(result.diagnostics.contractVersion, DECISION_CONTRACT_VERSION);
    assert.ok(result.diagnostics.issueCount >= 1);
    assert.doesNotMatch(JSON.stringify(result.diagnostics), /approval-123|other-laptop|RUN_SHELL|extra|xxxx/, `${label}: no raw values or key names`);
    assert.equal(result.diagnostics.responseShape, undefined, `${label}: shape evidence only for fictional fixtures`);
  }
  const fixture = validateDecision({ ...valid(), approvalId: 'approval-123' }, 'INTAKE', { fictionalFixture: true });
  assert.ok(!fixture.ok && fixture.diagnostics.responseShape, 'fictional fixtures may record a value-free outline');
  assert.doesNotMatch(JSON.stringify(!fixture.ok && fixture.diagnostics.responseShape), /approval-123|localhost/);
});

const request: DecisionRequest = {
  contractVersion: DECISION_CONTRACT_VERSION, stage: 'INTAKE',
  ticket: { title: 'Pages fail', description: 'DNS fails', category: 'internet-connectivity', severity: 'LOW', clarification: null },
  device: { platform: 'macos' }, evidence: null, history: [], catalogue: decisionCatalogue(),
};
function decideWith(fetcher: typeof fetch, deadlineMs = 200) {
  return createGeminiDecisionProvider({ mode: 'MOCKED_GEMINI', model: 'gemini-3.5-flash-lite', apiKey: 'fixture', maxRequests: 5, deadlineMs,
    fictionalFixtures: true, fetcher }).decide(request);
}
const decide = (script: MockScript) => decideWith(mockGeminiFetcher('gemini-3.5-flash-lite', script));

test('provider outcomes: every response and transport failure class maps to a distinct, sanitized failure', async () => {
  const ok = await decide(() => ({ decision: valid() }));
  assert.ok(ok.ok);
  assert.equal(ok.meta.finishReason, 'STOP');
  assert.ok(ok.meta.requestBytes > 0 && ok.meta.usage && ok.meta.responseBytes);
  const cases: [string, MockScript, string][] = [
    ['malformed JSON', () => ({ text: '{"contractVersion":' }), 'INVALID_JSON'],
    ['truncated response', () => ({ text: '{"contract', finishReason: 'MAX_TOKENS' }), 'TRUNCATED'],
    ['empty candidate', () => ({ text: '' }), 'EMPTY_CANDIDATE'],
    ['provider refusal', () => ({ text: '', finishReason: 'SAFETY' }), 'PROVIDER_REFUSAL'],
    ['prompt blocked', () => ({ envelope: { promptFeedback: { blockReason: 'SAFETY' } } }), 'PROVIDER_REFUSAL'],
    ['quota', () => ({ status: 429 }), 'QUOTA'],
    ['authentication', () => ({ status: 403 }), 'AUTHENTICATION'],
    ['unavailable', () => ({ status: 503 }), 'UNAVAILABLE'],
    ['timeout', () => ({ hang: true }), 'TIMEOUT'],
    ['schema rejection', () => ({ decision: { ...valid(), approvalId: 'a' } }), 'LOCAL_SCHEMA_REJECTED'],
  ];
  for (const [label, script, failure] of cases) {
    const result = await decide(script);
    assert.equal(result.ok, false, label);
    if (!result.ok) assert.equal(result.failure, failure, label);
  }
  const rejected = await decide(() => ({ decision: { ...valid(), approvalId: 'a' } }));
  assert.ok(!rejected.ok && rejected.meta.validation?.issues.some(row => row.code === 'UNAUTHORIZED_FIELD'));
  assert.ok(!rejected.ok && rejected.meta.correlationId && rejected.meta.schemaDigest === decisionSchemaDigest);
  const transport = await decideWith((async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); }) as unknown as typeof fetch);
  assert.ok(!transport.ok && transport.failure === 'TRANSPORT');
});

test('provider budget, request size bound and evidence minimization are enforced before any request', async () => {
  let calls = 0;
  const provider = createGeminiDecisionProvider({ mode: 'MOCKED_GEMINI', model: 'gemini-3.5-flash-lite', apiKey: 'fixture', maxRequests: 1,
    fetcher: mockGeminiFetcher('gemini-3.5-flash-lite', () => { calls += 1; return { decision: valid() }; }) });
  assert.ok((await provider.decide(request)).ok);
  const second = await provider.decide(request);
  assert.ok(!second.ok && second.failure === 'BUDGET_EXHAUSTED');
  assert.equal(calls, 1);
  const huge = await createGeminiDecisionProvider({ mode: 'MOCKED_GEMINI', model: 'gemini-3.5-flash-lite', apiKey: 'fixture', maxRequests: 1,
    fetcher: mockGeminiFetcher('gemini-3.5-flash-lite', () => { calls += 1; return { decision: valid() }; }) })
    .decide({ ...request, ticket: { ...request.ticket, description: 'x'.repeat(20_000) } });
  assert.ok(!huge.ok && huge.failure === 'REQUEST_TOO_LARGE');
  assert.equal(calls, 1);
  const minimized = minimizeText('token=abc123 mail me at a.b@corp.example user /Users/alice/x on 10.1.2.3 host fin-laptop.corp mac aa:bb:cc:dd:ee:ff https://intranet.example/x', 500);
  assert.doesNotMatch(minimized, /abc123|a\.b@|alice|10\.1\.2\.3|fin-laptop|aa:bb|intranet/);
});

test('live Gemini runtime mode stays disabled unless every authorization gate is present', async () => {
  const { runtimeProviderFromEnv } = await import('../apps/api/src/troubleshooting-provider.ts');
  assert.equal(runtimeProviderFromEnv({}), undefined, 'deterministic by default');
  assert.throws(() => runtimeProviderFromEnv({ AIIT_AI_RUNTIME_MODE: 'live_gemini', NODE_ENV: 'test' }), /LIVE_GEMINI_NOT_AUTHORIZED/);
  assert.throws(() => runtimeProviderFromEnv({ AIIT_AI_RUNTIME_MODE: 'live_gemini', NODE_ENV: 'production', GEMINI_API_KEY: 'k', AIIT_GEMINI_LIVE_AUTHORIZED: 'true',
    AIIT_GEMINI_AUTHORIZATION_REF: 'owner-ok-2026', AIIT_GEMINI_MODEL: 'gemini-3.5-flash-lite', AIIT_GEMINI_MAX_REQUESTS: '0' }), /LIVE_GEMINI_NOT_AUTHORIZED/);
  assert.throws(() => runtimeProviderFromEnv({ AIIT_AI_RUNTIME_MODE: 'mocked' }), /AI_RUNTIME_MODE_INVALID/);
});
