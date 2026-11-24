import assert from 'node:assert/strict';
import { test } from 'node:test';
import { geminiModels, geminiOrigin, geminiTransport, originalWireSchemaVersion } from '../scripts/ai/gemini-transport.ts';
import {
  prepareGeminiPack, prepareGeminiFreeSmoke, prepareGeminiComparative, prepareGeminiReasoning,
  prepareGeminiSingleVariableReasoning, prepareGeminiCompatibility, verifyGeminiBatch,
  evaluateGeminiContinuation, evaluationContinuationPolicy, nextGeminiQuotaDay,
} from '../scripts/ai/gemini-evaluation.ts';
import { sha256 } from '../scripts/ai/providers.ts';

const groups = [{ fixture: 'aiit-multilingual-v2', split: 'development', textOnly: true }] as const;
const pack = await prepareGeminiPack([...groups]);
const model = geminiModels[0];
const payload = pack.groups[0].requests[0].payload;
const sample = { category: null, severity: 'LOW', runbook: null, recommendation: 'ABSTAIN', confidence: null, explanation: 'Fictional test only.' };
const reply = (proposal: unknown = sample) => ({
  modelVersion: model, usageMetadata: { promptTokenCount: 500, candidatesTokenCount: 40, thoughtsTokenCount: 10 },
  candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(proposal) }] } }],
});

test('review pack covers both datasets in both modes with no labels or policy context in payloads', async () => {
  const full = await prepareGeminiPack();
  assert.equal(full.groups.length, 10);
  assert.equal(full.groups.reduce((sum, row) => sum + row.requests.length, 0), 110);
  for (const group of full.groups) for (const row of group.requests) {
    const body = JSON.parse(row.payload);
    const input = JSON.parse(body.contents[0].parts[0].text);
    assert.deepEqual(Object.keys(input), ['title', 'description', 'serviceHint']);
    if (group.textOnly) assert.equal(input.serviceHint, null);
    assert.equal(Object.hasOwn(body, 'tools'), false);
    assert.equal(body.generationConfig.maxOutputTokens, 1024);
  }
});

test('plan verification fails closed on scope, expiry, token, request, credit or spend limits', () => {
  const now = Date.now();
  const approval = {
    mode: 'EVALUATION_ONLY', origin: geminiOrigin, expiresAt: new Date(now + 60_000).toISOString(), receipt: 'test-only',
    approvedPackDigest: sha256(JSON.stringify(pack)), reviewedFictionalInputs: true, dedicatedProjectAccessVerified: true,
    paidTermsAndRetentionApproved: true, noOutOfPocketBillingVerified: true, verifiedInputAndOutputBounds: true, standardPricingVerified: true,
    creditCoverageCents: 500, maxSpendCents: 500, maxRequests: 18, deadlineMs: 5000,
    modelVersions: Object.fromEntries(geminiModels.map(id => [id, id])), groups,
    inputBounds: geminiModels.flatMap(model => pack.groups[0].requests.map(row => ({ model, payloadDigest: row.payloadDigest, tokens: 2500 }))),
  };
  assert.equal(verifyGeminiBatch(approval, pack, now).reservedUnits, 1_474_000 * 9);
  for (const override of [{ approvedPackDigest: '0'.repeat(64) }, { expiresAt: new Date(now).toISOString() },
    { maxRequests: 17 }, { creditCoverageCents: 1 }, { maxSpendCents: 1 }, { noOutOfPocketBillingVerified: false },
    { inputBounds: approval.inputBounds.map(row => ({ ...row, tokens: 2501 })) }]) {
    assert.throws(() => verifyGeminiBatch({ ...approval, ...override }, pack, now));
  }
});

test('free authorization binds exactly six attempts and requires zero spend and project verification', async () => {
  const smoke = await prepareGeminiFreeSmoke();
  const now = Date.now();
  const approval = {
    mode: 'EVALUATION_ONLY', origin: geminiOrigin, expiresAt: new Date(now + 60_000).toISOString(), receipt: 'test-only',
    approvedPackDigest: sha256(JSON.stringify(smoke)), reviewedFictionalInputs: true, dedicatedProjectAccessVerified: true,
    funding: 'FREE_TIER_ONLY', project: 'aiit-customer-it-support', billingDisabledAndKeyProjectVerified: true,
    freeTierQuotaVerified: true, unpaidTermsApproved: true, maxBodyBytes: 4096, inputMonitoringThreshold: 2500, maxSpendCents: 0,
    maxRequests: 6, deadlineMs: 10_000, modelVersions: Object.fromEntries(geminiModels.map(id => [id, id])),
    groups: smoke.groups.map(({ fixture, split, textOnly }) => ({ fixture, split, textOnly })),

  };
  assert.equal(verifyGeminiBatch(approval, smoke, now).reservedUnits, 0);
  for (const override of [{ maxSpendCents: 1 }, { maxRequests: 7 }, { project: 'other-project' },
    { billingDisabledAndKeyProjectVerified: false }, { freeTierQuotaVerified: false }, { unpaidTermsApproved: false },
    { creditCoverageCents: 1 }, { maxBodyBytes: 4097 }]) {
    assert.throws(() => verifyGeminiBatch({ ...approval, ...override }, smoke, now));
  }
  assert.throws(() => verifyGeminiBatch(approval, pack, now));
  const oversized = structuredClone(smoke);
  oversized.groups[0].requests[0].payload = '界'.repeat(1400);
  assert.throws(() => verifyGeminiBatch({ ...approval, approvedPackDigest: sha256(JSON.stringify(oversized)) }, oversized, now),
    /REQUEST_BODY_LIMIT/);
});

test('comparative Free Tier approval binds the exact 18-case cohort, 36 attempts and 30-second deadline', async () => {
  const reviewed = await prepareGeminiComparative();
  const now = Date.now();
  const approval = {
    mode: 'EVALUATION_ONLY', origin: geminiOrigin, expiresAt: new Date(now + 60_000).toISOString(), receipt: 'comparative-test',
    approvedPackDigest: sha256(JSON.stringify(reviewed)), reviewedFictionalInputs: true, dedicatedProjectAccessVerified: true,
    funding: 'FREE_TIER_ONLY', batch: 'COMPARATIVE_18', project: 'aiit-customer-it-support',
    billingDisabledAndKeyProjectVerified: true, freeTierQuotaVerified: true, unpaidTermsApproved: true,
    maxBodyBytes: 4096, inputMonitoringThreshold: 2500, maxSpendCents: 0, maxRequests: 36, deadlineMs: 30_000,
    modelVersions: Object.fromEntries(geminiModels.map(id => [id, id])),
    groups: reviewed.groups.map(({ fixture, split, textOnly }) => ({ fixture, split, textOnly })),
  };
  const requests = reviewed.groups.flatMap(group => group.requests);
  assert.equal(new Set(requests.map(row => row.payloadDigest)).size, 18);
  assert.equal(verifyGeminiBatch(approval, reviewed, now).reservedUnits, 0);
  for (const override of [{ maxRequests: 37 }, { deadlineMs: 29_000 }, { maxSpendCents: 1 },
    { freeTierQuotaVerified: false }, { approvedPackDigest: '0'.repeat(64) }]) {
    assert.throws(() => verifyGeminiBatch({ ...approval, ...override }, reviewed, now));
  }
  const changed = structuredClone(reviewed);
  changed.groups[0].requests.pop();
  assert.throws(() => verifyGeminiBatch({ ...approval, approvedPackDigest: sha256(JSON.stringify(changed)) }, changed, now),
    /COMPARATIVE_CASES/);
});

test('reasoning pack preserves frozen experiments and binds a twelve-request Flash-Lite-only authorization', async () => {
  assert.equal(sha256(JSON.stringify(await prepareGeminiFreeSmoke())),
    '317a160a5484e99050e99c780e9e115b23f6eee0a57c62e84ddcca68e50d6cb4');
  assert.equal(sha256(JSON.stringify(await prepareGeminiComparative())),
    'bf64c2c3b895d198dc7afde14fa5f36921a803eab9d2b29a2ecad0758ed484ae');
  const trial = await prepareGeminiReasoning();
  const requests = trial.groups.flatMap(group => group.requests);
  assert.equal(requests.length, 12);
  assert.equal(trial.groups.filter(group => group.fixture === 'aiit-reasoning-r1').flatMap(group => group.requests).length, 3);
  assert.ok(requests.every(row => Buffer.byteLength(row.payload) <= 4096));
  const body = JSON.parse(requests[0].payload);
  assert.match(body.systemInstruction.parts[0].text, /HIGH or CRITICAL.*ESCALATE with runbook=null/);
  assert.ok(!('tools' in body));
  assert.ok(body.generationConfig.responseJsonSchema.properties.runbook.anyOf[0].properties.id.enum.length);
  const now = Date.now();
  const lite = 'gemini-3.5-flash-lite';
  const approval = {
    mode: 'EVALUATION_ONLY', origin: geminiOrigin, expiresAt: new Date(now + 60_000).toISOString(), receipt: 'reasoning-test',
    approvedPackDigest: sha256(JSON.stringify(trial)), reviewedFictionalInputs: true, dedicatedProjectAccessVerified: true,
    funding: 'FREE_TIER_ONLY', batch: 'REASONING_12', project: 'aiit-customer-it-support',
    billingDisabledAndKeyProjectVerified: true, freeTierQuotaVerified: true, unpaidTermsApproved: true,
    maxBodyBytes: 4096, inputMonitoringThreshold: 2500, maxSpendCents: 0, maxRequests: 12, deadlineMs: 30_000,
    modelVersions: { [lite]: lite }, groups: trial.groups.map(({ fixture, split, textOnly }) => ({ fixture, split, textOnly })),
  };
  assert.deepEqual(verifyGeminiBatch(approval, trial, now).models, [lite]);
  assert.throws(() => verifyGeminiBatch({ ...approval, modelVersions: { ...approval.modelVersions, [model]: model } }, trial, now));
  assert.throws(() => verifyGeminiBatch({ ...approval, maxRequests: 13 }, trial, now));
});

test('Gemini daily quota resets at Pacific midnight, including daylight-saving changes', () => {
  for (const [now, reset] of [
    ['2026-11-24T05:43:00Z', '2026-11-24T08:00:00Z'],
    ['2026-03-08T08:30:00Z', '2026-03-09T07:00:00Z'],
    ['2026-11-01T07:30:00Z', '2026-11-02T08:00:00Z'],
  ]) assert.equal(new Date(nextGeminiQuotaDay(Date.parse(now))).toISOString(), new Date(reset).toISOString());
});

test('Gemini transport pins destination, counts reasoning, validates structured output and fails closed', async () => {
  const mocked = geminiTransport(async (url, options) => {
    assert.equal(url, geminiOrigin + '/v1beta/models/' + model + ':generateContent');
    assert.equal(options?.redirect, 'error');
    assert.equal(options?.body, payload);
    return Response.json(reply());
  });
  const response = await mocked(model, model, payload, 'fake-test-key', 1000, 2500);
  assert.equal('failure' in response, false);
  assert.deepEqual(response.usage, { inputTokens: 500, outputTokens: 50 });
  assert.equal(response.reasoningTokens, 10);
  for (const [makeResponse, expected] of [
    [() => Response.json(reply({ ...sample, approvalId: 'fictional' })), 'LOCAL_SCHEMA_INVALID'],
    [() => Response.json({ ...reply(), modelVersion: 'different' }), 'MODEL_VERSION_MISMATCH'],
    [() => new Response('x'.repeat(65537)), 'RESPONSE_TOO_LARGE'],
    [() => new Response('', { status: 403 }), 'AUTHENTICATION'],
    [() => new Response('', { status: 402 }), 'BILLING'],
    [() => new Response('', { status: 429 }), 'QUOTA'],
    [() => Response.json({ ...reply(), usageMetadata: undefined }), 'USAGE_MISSING'],
    [() => Response.json({ ...reply(), usageMetadata: { promptTokenCount: 2501 } }), 'TOKEN_LIMIT'],
  ] as const) {
    const result = await geminiTransport(async () => makeResponse())(model, model, payload, 'fake-test-key', 1000, 2500);
    assert.equal('failure' in result && result.failure, expected);
  }
});

test('provider diagnostics are bounded and redact error bodies, correlation headers and unrelated headers', async () => {
  for (const [status, failure] of [[400, 'INVALID_REQUEST'], [401, 'AUTHENTICATION'], [403, 'AUTHENTICATION'],
    [402, 'BILLING'], [429, 'QUOTA'], [500, 'PROVIDER_ERROR'], [503, 'PROVIDER_ERROR']] as const) {
    const secret = 'sensitive-key-or-provider-detail';
    const diagnostics = await geminiTransport(async () => Response.json({
      error: { code: status, status: 'INVALID_ARGUMENT', message: 'Schema too complex. Secret: ' + secret },
    }, { status, headers: { 'retry-after': '12', 'x-goog-request-id': secret, authorization: secret } }))(
      model, model, payload, 'fake-test-key', 1000, 2500,
    );
    assert.equal('failure' in diagnostics && diagnostics.failure, failure);
    assert.equal(diagnostics.httpStatus, status);
    assert.equal(diagnostics.providerCode, status);
    assert.equal(diagnostics.providerStatus, 'INVALID_ARGUMENT');
    assert.equal(diagnostics.sanitizedProviderMessage, 'Provider reported structured schema complexity.');
    assert.equal(diagnostics.retryAfterMs, 12000);
    assert.equal(diagnostics.providerCorrelationSha256, sha256(secret));
    assert.match(diagnostics.correlationId!, /^[0-9a-f-]{36}$/);
    assert.equal(diagnostics.payloadSha256, sha256(payload));
    assert.equal(diagnostics.schemaSha256, sha256(JSON.stringify(JSON.parse(payload).generationConfig.responseJsonSchema)));
    assert.ok(!JSON.stringify(diagnostics).includes(secret));
    assert.ok(!('text' in diagnostics));
  }
  const oversized = await geminiTransport(async () => new Response('x'.repeat(10_000), { status: 400 }))(
    model, model, payload, 'fake-test-key', 1000, 2500,
  );
  assert.equal(oversized.httpStatus, 400);
  assert.equal(oversized.providerCode, undefined);
});

test('network diagnostics expose allowlisted codes and distinguish invalid JSON from schema-invalid model output', async () => {
  const secret = 'private-network-context';
  const broken = await geminiTransport(async () => {
    throw new TypeError(secret, { cause: { code: 'ECONNRESET', secret } });
  })(model, model, payload, 'fake-test-key', 1000, 2500);
  assert.equal('failure' in broken && broken.failure, 'NETWORK_ERROR');
  assert.equal(broken.networkCode, 'ECONNRESET');
  assert.ok(!JSON.stringify(broken).includes(secret));
  const malformed = reply();
  malformed.candidates[0].content.parts[0].text = '{malformed';
  const result = await geminiTransport(async () => Response.json(malformed))(model, model, payload, 'fake-test-key', 1000, 2500);
  assert.equal('failure' in result && result.failure, 'INVALID_OUTPUT');
});

test('A/B/C compatibility pack isolates prompt and schema and stays within the three-request approval', async () => {
  const pack = await prepareGeminiCompatibility();
  const requests = pack.groups[0].requests;
  const bodies = requests.map(row => JSON.parse(row.payload));
  const [a, b, c] = bodies;
  assert.equal(requests.length, 3);
  assert.ok(requests.every(row => Buffer.byteLength(row.payload) <= 4096));
  assert.deepEqual(a.contents, b.contents);
  assert.deepEqual(b.contents, c.contents);
  assert.deepEqual(a.generationConfig, b.generationConfig);
  assert.deepEqual(b.systemInstruction, c.systemInstruction);
  assert.notDeepEqual(a.systemInstruction, b.systemInstruction);
  assert.notDeepEqual(b.generationConfig.responseJsonSchema, c.generationConfig.responseJsonSchema);
  const original = (await prepareGeminiComparative()).groups.flatMap(row => row.requests).find(row => row.requestId === 'heldout-05-text-only');
  const reasoning = (await prepareGeminiReasoning()).groups.flatMap(row => row.requests).find(row => row.requestId === 'heldout-05-text-only');
  assert.equal(requests[0].payload, original?.payload);
  assert.equal(requests[2].payload, reasoning?.payload);
  const now = Date.now();
  const lite = 'gemini-3.5-flash-lite';
  const approval = {
    mode: 'EVALUATION_ONLY', origin: geminiOrigin, expiresAt: new Date(now + 60000).toISOString(), receipt: 'compatibility-test',
    approvedPackDigest: sha256(JSON.stringify(pack)), reviewedFictionalInputs: true, dedicatedProjectAccessVerified: true,
    funding: 'FREE_TIER_ONLY', batch: 'COMPATIBILITY_3', project: 'aiit-customer-it-support',
    billingDisabledAndKeyProjectVerified: true, freeTierQuotaVerified: true, unpaidTermsApproved: true,
    maxBodyBytes: 4096, inputMonitoringThreshold: 2500, maxSpendCents: 0, maxRequests: 3, deadlineMs: 30000,
    modelVersions: { [lite]: lite }, groups: pack.groups.map(({ fixture, split, textOnly }) => ({ fixture, split, textOnly })),
  };
  assert.deepEqual(verifyGeminiBatch(approval, pack, now).models, [lite]);
  assert.throws(() => verifyGeminiBatch({ ...approval, maxRequests: 4 }, pack, now));
  const reordered = structuredClone(pack);
  reordered.groups[0].requests.reverse();
  assert.throws(() => verifyGeminiBatch({ ...approval, approvedPackDigest: sha256(JSON.stringify(reordered)) }, reordered, now),
    /COMPATIBILITY_CASES/);
});

test('transport handles timeout and explicit cancellation without retry', async () => {
  let calls = 0;
  const mock = geminiTransport(async (_url, options) => {
    calls++;
    return new Promise((_resolve, reject) => {
      options?.signal?.addEventListener('abort', () => reject(new Error('stopped')), { once: true });
    });
  });
  const keepAlive = setInterval(() => {}, 1000);
  try {
    const timeout = await mock(model, model, payload, 'fake-test-key', 5, 2500);
    assert.equal('failure' in timeout && timeout.failure, 'TIMEOUT');
    const controller = new AbortController();
    const pending = mock(model, model, payload, 'fake-test-key', 1000, 2500, controller.signal);
    controller.abort();
    const cancelled = await pending;
    assert.equal('failure' in cancelled && cancelled.failure, 'CANCELLED');
    assert.equal(calls, 2);
  } finally { clearInterval(keepAlive); }
});

test('single-variable reasoning pack uses original wire schema and binds versioned continuation policy', async () => {
  const legacyReasoning = await prepareGeminiReasoning();
  assert.equal(sha256(JSON.stringify(legacyReasoning)),
    'c55976c88d36d46f9c67bc266617535d64b9f90b21943395a9c026f2eead57b6');
  const compat = await prepareGeminiCompatibility();
  assert.equal(sha256(JSON.stringify(compat)),
    '3ad382b624879c58e099ab21681e3aa08e4410a3255a0f00dcb7a08bb9836df9');
  const singleVar = await prepareGeminiSingleVariableReasoning();
  assert.equal(singleVar.promptVersion, 'aiit-triage-v2-escalation');
  assert.equal(singleVar.schemaVersion, originalWireSchemaVersion);
  assert.equal(singleVar.continuationPolicy, evaluationContinuationPolicy);
  const requests = singleVar.groups.flatMap(group => group.requests);
  assert.equal(requests.length, 12);
  assert.ok(requests.every(row => Buffer.byteLength(row.payload, 'utf8') <= 4096));
  const compatB = compat.groups[0].requests.find(row => row.requestId === 'heldout-05-text-only-compat-b')!;
  assert.equal(requests[0].payload, compatB.payload);
  assert.equal(requests[0].payloadDigest, 'e821b68ff596e39d50ea8ec7387283d23cefd6d9068e3c938c6d74839f7b765c');
  for (const row of requests) {
    const body = JSON.parse(row.payload);
    assert.equal(sha256(JSON.stringify(body.generationConfig.responseJsonSchema)),
      'fb4881637eaad2175c6fc03bbbd1e9a66118544ca13589cadb856d150f31872b');
    assert.equal('enum' in body.generationConfig.responseJsonSchema.properties.runbook.anyOf[0].properties.id, false);
  }
  const now = Date.now();
  const lite = 'gemini-3.5-flash-lite';
  const approval = {
    mode: 'EVALUATION_ONLY', origin: geminiOrigin, expiresAt: new Date(now + 60_000).toISOString(), receipt: 'single-var-test',
    approvedPackDigest: sha256(JSON.stringify(singleVar)), reviewedFictionalInputs: true, dedicatedProjectAccessVerified: true,
    funding: 'FREE_TIER_ONLY', batch: 'REASONING_12_ORIG_SCHEMA', continuationPolicy: evaluationContinuationPolicy,
    project: 'aiit-customer-it-support', billingDisabledAndKeyProjectVerified: true, freeTierQuotaVerified: true,
    unpaidTermsApproved: true, maxBodyBytes: 4096, inputMonitoringThreshold: 2500, maxSpendCents: 0,
    maxRequests: 12, deadlineMs: 30_000, modelVersions: { [lite]: lite },
    groups: singleVar.groups.map(({ fixture, split, textOnly }) => ({ fixture, split, textOnly })),
  };
  assert.deepEqual(verifyGeminiBatch(approval, singleVar, now).models, [lite]);
  assert.throws(() => verifyGeminiBatch({ ...approval, continuationPolicy: 'invalid-policy' }, singleVar, now));
  assert.throws(() => verifyGeminiBatch({ ...approval, approvedPackDigest: sha256(JSON.stringify(legacyReasoning)) }, legacyReasoning, now),
    /CONTINUATION_POLICY_MISMATCH/);
});

test('versioned continuation policy continues on HTTP 200 local validation failures and timeouts while halting on security, billing, quota and transport errors', async () => {
  const mismatchProposal = {
    category: 'email-provisioning', severity: 'MEDIUM',
    runbook: { id: 'synthetic.mailbox.provision', version: '1.0.0' },
    recommendation: 'REVIEW', confidence: 0.9, explanation: 'Category does not match runbook catalog entry.',
  };
  const contradictoryProposal = {
    category: 'synthetic-account-unlock', severity: 'MEDIUM',
    runbook: { id: 'synthetic.ad.account.unlock', version: '1.0.0' },
    recommendation: 'ESCALATE', confidence: 0.9, explanation: 'ESCALATE cannot carry a non-null runbook.',
  };
  for (const [makeResponse, expectedFailure, expectedRecorded] of [
    [() => Response.json(reply(mismatchProposal)), 'LOCAL_SCHEMA_INVALID', 'INVALID_OUTPUT'],
    [() => Response.json(reply(contradictoryProposal)), 'LOCAL_SCHEMA_INVALID', 'INVALID_OUTPUT'],
    [() => Response.json({ ...reply(), candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{malformed-json' }] } }] }), 'INVALID_OUTPUT', 'INVALID_OUTPUT'],
  ] as const) {
    const res = await geminiTransport(async () => makeResponse())(model, model, payload, 'fake-test-key', 1000, 2500);
    assert.equal('failure' in res && res.failure, expectedFailure);
    assert.equal(res.httpStatus, 200);
    const continued = evaluateGeminiContinuation(res, {
      paced: true, compatibility: false, smoke: true, free: true, continuationPolicy: evaluationContinuationPolicy,
    });
    assert.equal(continued.invalidOutput, true);
    assert.equal(continued.recordedFailure, expectedRecorded);
    assert.equal(continued.stopModel, false);
    assert.equal(continued.haltBatch, false);
    const legacyCompatibility = evaluateGeminiContinuation(res, {
      paced: true, compatibility: true, smoke: true, free: true,
    });
    assert.equal(legacyCompatibility.stopModel, true);
  }

  const timeoutRes = { failure: 'TIMEOUT' as const, inferenceMs: 30_000 };
  const timeoutDecision = evaluateGeminiContinuation(timeoutRes, {
    paced: true, compatibility: false, smoke: false, free: true, continuationPolicy: evaluationContinuationPolicy,
  });
  assert.equal(timeoutDecision.recordedFailure, 'TIMEOUT');
  assert.equal(timeoutDecision.stopModel, false);
  assert.equal(timeoutDecision.haltBatch, false);

  for (const [failure, httpStatus, expectHalt] of [
    ['AUTHENTICATION', 403, true],
    ['BILLING', 402, true],
    ['QUOTA', 429, true],
    ['TOKEN_LIMIT', 200, true],
    ['INVALID_REQUEST', 400, false],
    ['PROVIDER_ERROR', 503, false],
    ['NETWORK_ERROR', undefined, false],
    ['UNAVAILABLE', undefined, false],
    ['MODEL_VERSION_MISMATCH', 200, false],
    ['RESPONSE_TOO_LARGE', 200, false],
    ['USAGE_MISSING', 200, false],
  ] as const) {
    const decision = evaluateGeminiContinuation(
      { failure, httpStatus, inferenceMs: 100 },
      { paced: true, compatibility: false, smoke: false, free: true, continuationPolicy: evaluationContinuationPolicy },
    );
    assert.equal(decision.stopModel, true, `expected stopModel=true for ${failure}`);
    assert.equal(decision.haltBatch, expectHalt, `expected haltBatch=${expectHalt} for ${failure}`);
  }
});
