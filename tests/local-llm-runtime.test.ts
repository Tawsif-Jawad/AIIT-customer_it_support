import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createAIOrchestrator, readAIRuntimeConfig } from '../packages/connectors/src/ai-runtime.ts';
import { localLlmOrigin, normalizeLocalAdvisory } from '../packages/connectors/src/local-llm-http.ts';
import { supportAdvisorySchema, type ConversationRequest, type SupportAdvisory, type TicketTriageRequest } from '../packages/shared/src/ai-orchestrator-contract.ts';
import { DEFAULT_ASK, verifyLiveRuntime } from '../scripts/ai/verify-live-runtime.ts';

const advisory: SupportAdvisory = {
  category: 'outlook-configuration', severity: 'LOW', disposition: 'READ_ONLY_CHECKS', language: 'en',
  answer: 'Check whether Outlook shows Work Offline.', confirmedFacts: [], hypotheses: [],
  clarifyingQuestion: null, readOnlyChecks: ['CHECK_OUTLOOK_PROFILE'], citedEvidence: [], confidence: 0.8,
};
const model = 'qwen2.5:3b';
const env = { NODE_ENV: 'test', AIIT_AI_PROVIDER: 'local-with-fallback' };
const config = (overrides: Record<string, string> = {}) => readAIRuntimeConfig({ ...env, ...overrides });
const request: ConversationRequest = { requestId: 'fixture', sbuCode: 'TECH', message: 'Outlook cannot connect to mail.', history: [], evidence: [] };
const wire = (output: unknown = advisory) => Response.json({
  model, done: true, done_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(output) }, prompt_eval_count: 64, eval_count: 32,
});

test('local ask and triage use the policy wall, redaction and structured bounded Ollama wire format', async () => {
  let calls = 0;
  const runtime = createAIOrchestrator(config(), undefined, { fetch: async (input, init) => {
    calls++;
    assert.equal(String(input), 'http://127.0.0.1:11434/api/chat');
    assert.equal(init?.redirect, 'error');
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, model);
    assert.equal(body.stream, false);
    assert.equal(body.keep_alive, '2m');
    assert.deepEqual(body.options, { num_ctx: 2048, num_predict: 320, temperature: 0.1, top_p: 0.85, repeat_penalty: 1.1 });
    // Structured output: the grammar only offers this request's symptom-scoped checks.
    assert.equal(body.format.type, 'object');
    assert.ok(body.format.properties.readOnlyChecks.items.enum.includes('CHECK_OUTLOOK_PROFILE'));
    assert.ok(!body.format.properties.readOnlyChecks.items.enum.includes('CHECK_PRINTER_QUEUE'));
    assert.equal(body.messages[0].role, 'system');
    assert.match(body.messages[0].content, /untrusted data/);
    assert.match(body.messages[1].content, /REDACTED/);
    assert.doesNotMatch(body.messages[1].content, /private-fixture-123/);
    return wire();
  } });
  const output = await runtime.converse({ ...request, message: request.message + ' password=private-fixture-123' });
  assert.equal(output.runtime.provider, 'local-llm-runtime');
  assert.equal(output.runtime.estimatedCostMicroUsd, 0);
  assert.equal(output.repairAuthorized, false);
  const triage: TicketTriageRequest = { ...request, title: 'Outlook offline', description: 'Outlook is offline. token=private-fixture-123',
    categorySlug: 'outlook-configuration', knowledgeBase: [] };
  const ticket = await runtime.triage(triage);
  assert.equal(ticket.runtime.provider, 'local-llm-runtime');
  assert.equal(ticket.runtime.fallback, false);
  assert.equal(calls, 2);
});

test('bad schema, unknown citations, network failure and an oversized wire response fail to offline advice', async () => {
  const cases = [
    [async () => wire({ ...advisory, repairAuthorized: true }), 'LOCAL_SCHEMA_INVALID'],
    [async () => wire({ ...advisory, citedEvidence: ['K1'] }), 'UNKNOWN_CITATION'],
    [async () => { throw new Error('secret provider error'); }, 'NETWORK_ERROR'],
    [async () => new Response(new Uint8Array(64 * 1024 + 1)), 'RESPONSE_TOO_LARGE'],
  ] as const;
  for (const [fetch, code] of cases) {
    const result = await createAIOrchestrator(config(), undefined, { fetch }).converse(request);
    assert.equal(result.runtime.fallbackReason, code);
    assert.equal(result.runtime.estimatedCostMicroUsd, 0);
    assert.equal(result.repairAuthorized, false);
  }
  const unconfigured = await createAIOrchestrator(config()).converse(request);
  assert.equal(unconfigured.runtime.fallbackReason, 'NOT_CONFIGURED', 'test mode cannot open a live provider socket');
});

test('local address policy denies public, DNS, redirect and unapproved private destinations', async () => {
  for (const url of ['https://8.8.8.8:11434', 'https://ollama.example.test', 'http://2130706433:11434',
    'http://127.0.0.1:11434/api/chat', 'http://127.0.0.1:11434?x', 'http://u:p@127.0.0.1:11434',
    'https://169.254.169.254', 'https://10.42.0.15', 'http://10.42.0.15']) {
    const settings = { AIIT_LOCAL_LLM_URL: url, AIIT_LOCAL_LLM_ALLOW_PRIVATE_LAN: '1' };
    assert.equal(localLlmOrigin(settings), null, url);
    const result = await createAIOrchestrator(config(settings), undefined, { fetch: async () => {
      assert.fail('denied hosts must not be contacted');
    } }).converse(request);
    assert.equal(result.runtime.fallbackReason, 'NOT_CONFIGURED');
  }
  assert.equal(localLlmOrigin({ AIIT_LOCAL_LLM_URL: 'http://localhost:11434' }), 'http://127.0.0.1:11434');
  assert.equal(localLlmOrigin({ AIIT_LOCAL_LLM_URL: 'https://10.42.0.15', AIIT_LOCAL_LLM_ALLOWED_HOSTS: '10.42.0.15',
    AIIT_LOCAL_LLM_ALLOW_PRIVATE_LAN: '1' }), 'https://10.42.0.15');
  const redirected = await createAIOrchestrator(config(), undefined, { fetch: async () =>
    new Response(null, { status: 307, headers: { location: 'https://external.example.test' } }) }).converse(request);
  assert.equal(redirected.runtime.fallbackReason, 'PROVIDER_ERROR');
});

test('local inference queues at single concurrency, cancels a queued caller and scopes cache to the business unit', async () => {
  let active = 0, peak = 0, calls = 0;
  const runtime = createAIOrchestrator(config(), undefined, { fetch: async () => {
    calls++; active++; peak = Math.max(peak, active);
    await delay(20);
    active--;
    return wire();
  } });
  const controller = new AbortController();
  const first = runtime.converse(request);
  const cancelled = runtime.converse({ ...request, message: 'Another Outlook question' }, controller.signal);
  const otherUnit = runtime.converse({ ...request, sbuCode: 'OTHER' });
  controller.abort();
  const [a, b, c] = await Promise.all([first, cancelled, otherUnit]);
  assert.equal(a.runtime.fallback, false);
  assert.equal(b.runtime.fallbackReason, 'CANCELLED');
  assert.equal(c.runtime.fallback, false);
  assert.equal(peak, 1);
  assert.equal(calls, 2);
  const hit = await runtime.converse(request);
  assert.equal(hit.runtime.cached, true);
  assert.equal(calls, 2);
});

test('reachability requires an installed local model and live verification counts one chat request', async () => {
  const runtime = createAIOrchestrator(config(), undefined, { fetch: async (input) => {
    assert.equal(new URL(String(input)).pathname, '/api/tags');
    return Response.json({ models: [{ name: model, digest: 'a'.repeat(64) }] });
  } });
  assert.equal(await runtime.checkLocalModel?.(), true);
  const fetch: typeof globalThis.fetch = async (input) => {
    assert.equal(new URL(String(input)).pathname, '/api/chat');
    return wire();
  };
  for (const ask of [null, DEFAULT_ASK]) {
    const report = await verifyLiveRuntime(env, { fetch }, ask);
    assert.equal(report.result, 'PASS');
    assert.equal(report.fetchCalls, 1);
    assert.equal(report.model, model);
    assert.equal(report.repairAuthorized, false);
  }
});

test('hybrid provider modes keep their requested priority and fall back in order', async () => {
  const ordering = [['local-then-gemini', 'local', 'gemini'], ['gemini-then-local', 'gemini', 'local']] as const;
  const pinned = 'gemini-3.5-flash-lite-001';
  for (const [mode, first, second] of ordering) {
    const seen: string[] = [];
    const runtime = createAIOrchestrator(config({ AIIT_AI_PROVIDER: mode, GEMINI_API_KEY: 'fixture', AIIT_GEMINI_MODEL_VERSION: pinned,
      AIIT_AI_MAX_RETRIES: '0' }), undefined, { fetch: async input => {
      const provider = new URL(String(input)).hostname === '127.0.0.1' ? 'local' : 'gemini';
      seen.push(provider);
      if (provider === first) throw new Error('fixture unavailable');
      if (provider === 'local') return wire();
      return Response.json({ modelVersion: pinned, usageMetadata: { promptTokenCount: 64, candidatesTokenCount: 32 },
        candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(advisory) }] } }] });
    } });
    const result = await runtime.converse(request);
    assert.deepEqual(seen, [first, second]);
    assert.equal(result.runtime.fallback, false);
    assert.equal(result.repairAuthorized, false);
  }
});

test('local timeout aborts the wire and releases the queue for subsequent requests', async () => {
  let aborted = false;
  const runtime = createAIOrchestrator(config({ AIIT_LOCAL_LLM_TIMEOUT_MS: '250' }), undefined, { fetch: async (_input, init) => {
    init?.signal?.addEventListener('abort', () => { aborted = true; }, { once: true });
    await delay(350);
    return wire();
  } });
  const result = await runtime.converse(request);
  assert.equal(result.runtime.fallbackReason, 'TIMEOUT');
  assert.equal(aborted, true);
  const successor = await createAIOrchestrator(config(), undefined, { fetch: async () => wire() }).converse(request);
  assert.equal(successor.runtime.fallback, false);
});

test('local normalizer cleans benign 3B quirks while rejecting forged authorization and invalid enums', async () => {
  const defaultConfig = config();
  assert.equal(defaultConfig.local.contextTokens, 2048);
  assert.equal(defaultConfig.local.timeoutMs, 45000);
  const tunedConfig = config({ AIIT_LOCAL_LLM_CTX: '3072', AIIT_LOCAL_LLM_TIMEOUT_MS: '60000' });
  assert.equal(tunedConfig.local.contextTokens, 3072);
  assert.equal(tunedConfig.local.timeoutMs, 60000);

  const normalized = normalizeLocalAdvisory({
    category: '   ',
    severity: ' LOW ',
    disposition: ' READ_ONLY_CHECKS ',
    language: ' en ',
    answer: '  Check whether Outlook shows Work Offline.  ',
    clarifyingQuestion: '',
    escalationTarget: '  ',
    notes: 'benign extra field from 3B model',
    confidence: 0.75,
  });
  const parsed = supportAdvisorySchema.safeParse(normalized);
  assert.equal(parsed.success, true);
  if (parsed.success) {
    assert.equal(parsed.data.category, null);
    assert.equal(parsed.data.clarifyingQuestion, null);
    assert.equal(parsed.data.answer, 'Check whether Outlook shows Work Offline.');
    assert.deepEqual(parsed.data.confirmedFacts, []);
    assert.deepEqual(parsed.data.hypotheses, []);
    assert.deepEqual(parsed.data.readOnlyChecks, []);
    assert.deepEqual(parsed.data.citedEvidence, []);
    assert.equal('escalationTarget' in parsed.data, false);
    assert.equal('notes' in parsed.data, false);
  }

  for (const forged of [
    { ...advisory, repairAuthorized: true },
    { ...advisory, runbook: { id: 'rb-1', version: '1' } },
    { ...advisory, command: 'rm -rf /' },
    { ...advisory, proposedTool: 'unlock_account' },
    { ...advisory, policyDecision: 'ALLOWED_LOW_RISK' },
    { ...advisory, severity: 'INVALID_ENUM' },
    { ...advisory, citedEvidence: ['K99'] },
  ]) {
    assert.equal(supportAdvisorySchema.safeParse(normalizeLocalAdvisory(forged)).success, false);
  }

  // End-to-end wire check: benign quirks pass through the transport, forged fields still fail schema validation.
  const ok = await createAIOrchestrator(config({ AIIT_LOCAL_LLM_CTX: '1536' }), undefined, {
    fetch: async (_input, init) => {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.options.num_ctx, 1536);
      assert.equal(body.format.type, 'object');
      return wire({
        category: '',
        severity: 'LOW',
        disposition: 'READ_ONLY_CHECKS',
        language: 'en',
        answer: '  Check Outlook connection status. ',
        clarifyingQuestion: '  ',
        escalationTarget: '',
        confidence: 0.8,
      });
    },
  }).converse(request);
  assert.equal(ok.runtime.fallback, false);
  assert.equal(ok.repairAuthorized, false);
});
