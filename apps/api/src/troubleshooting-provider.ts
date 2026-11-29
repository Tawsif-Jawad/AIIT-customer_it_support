/**
 * TC-3R.1 runtime decision providers.
 *
 * MOCKED_GEMINI and LIVE_GEMINI share one code path: payload construction, the bounded Gemini
 * transport, envelope checks and the strict decision validator. Only the fetcher differs.
 * The deterministic planner is not a provider; the orchestrator records it as its own mode.
 */
import { createHash, randomUUID } from 'node:crypto';
import {
  DECISION_CONTRACT_VERSION, decisionPromptVersion, decisionSchemaDigest, decisionSystemInstruction, decisionWireSchema,
  troubleshootingCatalogue, validateDecision, type DecisionStage, type TroubleshootingDecision, type ValidationDiagnostics,
} from '../../../packages/shared/src/ai-decision-contract.ts';
import { geminiTransport, outputLimit, type GeminiModel, type GeminiResponse, type OutputDefect } from '../../../packages/shared/src/gemini-transport.ts';
import { redactSensitiveData, sanitizeTerminalOutput } from '../../../packages/shared/src/index.ts';

export type ProviderMode = 'MOCKED_GEMINI' | 'LIVE_GEMINI';
export type PlanningMode = 'DETERMINISTIC' | ProviderMode | 'DETERMINISTIC_FALLBACK';
export type DecisionFailure = 'TIMEOUT' | 'AUTHENTICATION' | 'QUOTA' | 'BILLING' | 'UNAVAILABLE' | 'TRANSPORT'
  | 'INVALID_JSON' | 'LOCAL_SCHEMA_REJECTED' | 'EMPTY_CANDIDATE' | 'TRUNCATED' | 'PROVIDER_REFUSAL'
  | 'RESPONSE_TOO_LARGE' | 'TOKEN_LIMIT' | 'MODEL_VERSION_MISMATCH' | 'REQUEST_TOO_LARGE' | 'BUDGET_EXHAUSTED' | 'CANCELLED';

/** Minimized, sanitized request. No device identifiers, hostnames, ticket numbers or personal names. */
export interface DecisionRequest {
  contractVersion: typeof DECISION_CONTRACT_VERSION;
  stage: DecisionStage;
  ticket: { title: string; description: string; category: string; severity: string; clarification: string | null };
  device: { platform: 'macos' | 'linux' | 'windows' } | null;
  evidence: null | {
    runbookRef: string; status: string; exitCode: number | null; verified: boolean;
    timedOut: boolean; injectionFlagged: boolean; truncated: boolean; output: string;
  };
  history: { runbookRef: string; status: string }[];
  catalogue: { runbookRef: string; kind: string; risk: string; categories: readonly string[]; parameters: readonly string[] }[];
}

export interface ProviderMetadata {
  mode: ProviderMode; model: string; correlationId: string; promptVersion: string; contractVersion: string; schemaDigest: string;
  requestBytes: number; httpStatus?: number; finishReason?: string; responseBytes?: number; candidateBytes?: number;
  usage?: { inputTokens: number; outputTokens: number }; inferenceMs: number; outputDefect?: OutputDefect;
  validation?: ValidationDiagnostics; providerStatus?: string;
}
export type DecisionOutcome =
  | { ok: true; decision: TroubleshootingDecision; meta: ProviderMetadata }
  | { ok: false; failure: DecisionFailure; meta: ProviderMetadata };

export interface TroubleshootingDecisionProvider {
  readonly mode: ProviderMode;
  readonly model: string;
  /** True only for providers fed exclusively by designated fictional fixtures. */
  readonly fictionalFixtures: boolean;
  decide(request: DecisionRequest, signal?: AbortSignal): Promise<DecisionOutcome>;
}

// ---------------------------------------------------------------------------
// Evidence minimization
// ---------------------------------------------------------------------------
const ipv4 = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const ipv6 = /\b(?:[0-9a-f]{1,4}:){2,7}[0-9a-f]{0,4}\b/gi;
const mac = /\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b/gi;
const email = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu;
const url = /\b[a-z][a-z0-9+.-]*:\/\/\S+/gi;
const fqdn = /\b(?:[a-z0-9-]+\.)+(?:local|lan|corp|internal|test|com|net|org|io|bd)\b/gi;
const homePath = /(?:\/Users|\/home)\/[^\s/]+/g;
const serial = /\b(?:serial|asset|device)[ _-]?(?:no|number|id)?\s*[:=#]\s*\S+/gi;

/** Strip credentials, network identifiers, personal paths and addresses before any provider call. */
export function minimizeText(value: string, limit: number): string {
  const cleaned = sanitizeTerminalOutput(redactSensitiveData(value), limit * 4).text
    .normalize('NFKC')
    .replace(email, '[email]').replace(url, '[url]').replace(mac, '[mac]').replace(ipv4, '[ip]')
    .replace(ipv6, '[ip6]').replace(homePath, '[home]').replace(fqdn, '[host]').replace(serial, '[identifier]');
  return cleaned.length > limit ? cleaned.slice(0, limit) + ' [truncated]' : cleaned;
}

export const requestByteLimit = 12 * 1024;
export const inputTokenBound = 6000;

export function decisionCatalogue(): DecisionRequest['catalogue'] {
  return troubleshootingCatalogue.map(row => ({
    runbookRef: row.ref, kind: row.kind, risk: row.risk, categories: row.categories, parameters: row.parameterNames,
  }));
}

export function buildDecisionPayload(request: DecisionRequest): string {
  return JSON.stringify({
    systemInstruction: { parts: [{ text: `${decisionPromptVersion}\n${decisionSystemInstruction}` }] },
    contents: [{ role: 'user', parts: [{ text: JSON.stringify(request) }] }],
    generationConfig: {
      candidateCount: 1, maxOutputTokens: outputLimit, temperature: 0, responseMimeType: 'application/json',
      responseJsonSchema: decisionWireSchema, thinkingConfig: { thinkingLevel: 'MINIMAL' },
    },
  });
}

function mapFailure(result: GeminiResponse & { failure: string }): DecisionFailure {
  switch (result.failure) {
    case 'TIMEOUT': return 'TIMEOUT';
    case 'CANCELLED': return 'CANCELLED';
    case 'AUTHENTICATION': return 'AUTHENTICATION';
    case 'QUOTA': return 'QUOTA';
    case 'BILLING': return 'BILLING';
    case 'LOCAL_SCHEMA_INVALID': return 'LOCAL_SCHEMA_REJECTED';
    case 'RESPONSE_TOO_LARGE': return 'RESPONSE_TOO_LARGE';
    case 'TOKEN_LIMIT': return 'TOKEN_LIMIT';
    case 'MODEL_VERSION_MISMATCH': return 'MODEL_VERSION_MISMATCH';
    case 'NETWORK_ERROR': return 'TRANSPORT';
    case 'INVALID_OUTPUT':
      return result.outputDefect === 'MALFORMED_JSON' ? 'INVALID_JSON'
        : result.outputDefect === 'EMPTY_CANDIDATE' ? 'EMPTY_CANDIDATE'
        : result.outputDefect === 'TRUNCATED' ? 'TRUNCATED'
        : result.outputDefect === 'PROVIDER_REFUSAL' ? 'PROVIDER_REFUSAL' : 'INVALID_JSON';
    default: return 'UNAVAILABLE';
  }
}

export function createGeminiDecisionProvider(options: {
  mode: ProviderMode; model: GeminiModel; modelVersion?: string; apiKey: string; fetcher: typeof fetch;
  deadlineMs?: number; maxRequests: number; fictionalFixtures?: boolean;
}): TroubleshootingDecisionProvider & { requestCount(): number } {
  const transport = geminiTransport(options.fetcher);
  let dispatched = 0;
  const deadline = options.deadlineMs ?? 15_000;
  return {
    mode: options.mode,
    model: options.model,
    fictionalFixtures: !!options.fictionalFixtures,
    requestCount: () => dispatched,
    async decide(request, signal) {
      const payload = buildDecisionPayload(request);
      const meta: ProviderMetadata = {
        mode: options.mode, model: options.model, correlationId: randomUUID(), promptVersion: decisionPromptVersion,
        contractVersion: DECISION_CONTRACT_VERSION, schemaDigest: decisionSchemaDigest,
        requestBytes: Buffer.byteLength(payload), inferenceMs: 0,
      };
      if (meta.requestBytes > requestByteLimit) return { ok: false, failure: 'REQUEST_TOO_LARGE', meta };
      if (dispatched >= options.maxRequests) return { ok: false, failure: 'BUDGET_EXHAUSTED', meta };
      dispatched += 1;
      let decision: TroubleshootingDecision | undefined;
      const result = await transport(options.model, options.modelVersion ?? options.model, payload, options.apiKey, deadline,
        inputTokenBound, signal, {
          fictionalFixture: options.fictionalFixtures,
          validate: output => {
            const verdict = validateDecision(output, request.stage);
            if (verdict.ok) { decision = verdict.decision; return { ok: true }; }
            return verdict;
          },
        });
      Object.assign(meta, {
        httpStatus: result.httpStatus, finishReason: result.finishReason, responseBytes: result.responseBytes,
        candidateBytes: result.candidateBytes, usage: result.usage, inferenceMs: Math.round(result.inferenceMs),
        outputDefect: result.outputDefect, validation: result.validation, providerStatus: result.providerStatus,
      });
      if ('failure' in result) return { ok: false, failure: mapFailure(result), meta };
      return decision ? { ok: true, decision, meta } : { ok: false, failure: 'LOCAL_SCHEMA_REJECTED', meta };
    },
  };
}

// ---------------------------------------------------------------------------
// Mocked Gemini fixtures (designated fictional; automated tests only)
// ---------------------------------------------------------------------------
export type MockReply =
  | { decision: object }
  | { text: string; finishReason?: string }
  | { status: number; body?: unknown }
  | { hang: true }
  | { envelope: unknown };
export type MockScript = (request: DecisionRequest, call: number) => MockReply;

/** A fetcher that answers like generateContent, after reading the real payload the runtime built. */
export function mockGeminiFetcher(model: string, script: MockScript, observe?: (request: DecisionRequest, payload: Record<string, unknown>) => void): typeof fetch {
  let call = 0;
  return (async (_url: string | URL | Request, init?: RequestInit) => {
    const payload = JSON.parse(String(init?.body)) as Record<string, any>;
    const request = JSON.parse(payload.contents[0].parts[0].text) as DecisionRequest;
    observe?.(request, payload);
    const reply = script(request, ++call);
    if ('hang' in reply) {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true });
      });
    }
    if ('status' in reply) return Response.json(reply.body ?? { error: { code: reply.status, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded for fixture.' } }, { status: reply.status });
    if ('envelope' in reply) return Response.json(reply.envelope);
    const text = 'decision' in reply ? JSON.stringify(reply.decision) : reply.text;
    return Response.json({
      modelVersion: model,
      usageMetadata: { promptTokenCount: Math.ceil(String(init?.body).length / 4), candidatesTokenCount: Math.ceil(text.length / 4) },
      candidates: [{ finishReason: 'finishReason' in reply && reply.finishReason ? reply.finishReason : 'STOP', content: { parts: [{ text }] } }],
    });
  }) as typeof fetch;
}

export function decisionFixture(stage: DecisionStage, overrides: Partial<TroubleshootingDecision> = {}): TroubleshootingDecision {
  return {
    contractVersion: DECISION_CONTRACT_VERSION, stage,
    classification: { category: 'internet-connectivity', severity: 'LOW' },
    action: 'ESCALATE', runbookRef: null, parameters: [], interpretation: null, clarificationQuestion: null,
    verificationRequired: false, confidence: 0.9, escalationReason: 'Fixture escalation.',
    employeeExplanation: 'IT Support will take a closer look.',
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Runtime configuration. Live Gemini is disabled unless separately authorized.
// ---------------------------------------------------------------------------
export function runtimeProviderFromEnv(env: NodeJS.ProcessEnv = process.env): TroubleshootingDecisionProvider | undefined {
  const mode = env.AIIT_AI_RUNTIME_MODE ?? 'deterministic';
  if (mode === 'deterministic') return undefined;
  if (mode !== 'live_gemini') throw new Error('AI_RUNTIME_MODE_INVALID');
  // Every gate is required. The authorization reference must be a fresh owner approval identifier.
  const budget = Number(env.AIIT_GEMINI_MAX_REQUESTS ?? '0');
  if (env.NODE_ENV === 'test' || env.AIIT_GEMINI_LIVE_AUTHORIZED !== 'true' || !/^[A-Za-z0-9._-]{8,64}$/.test(env.AIIT_GEMINI_AUTHORIZATION_REF ?? '') ||
      !env.GEMINI_API_KEY || !Number.isInteger(budget) || budget < 1 || budget > 20 || env.AIIT_GEMINI_MODEL !== 'gemini-3.5-flash-lite') {
    throw new Error('LIVE_GEMINI_NOT_AUTHORIZED');
  }
  return createGeminiDecisionProvider({ mode: 'LIVE_GEMINI', model: 'gemini-3.5-flash-lite', apiKey: env.GEMINI_API_KEY, fetcher: fetch, maxRequests: budget, deadlineMs: 30_000 });
}

export const requestDigest = (request: DecisionRequest) => createHash('sha256').update(JSON.stringify(request)).digest('hex');
