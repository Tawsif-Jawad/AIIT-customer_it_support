/**
 * Bounded Gemini generateContent transport shared by the offline evaluation runner and the
 * TC-3R.1 runtime provider. Raw provider text is returned only to the caller that supplied
 * the validator; diagnostics are value-free so they can be journaled safely.
 */
import { randomUUID, createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { z } from 'zod';
import { modelProposalSchema } from './model-provider-contract.ts';
import { responseShape, zodDiagnostics, type ValidationDiagnostics } from './ai-decision-contract.ts';

export const geminiModels = ['gemini-3.6-flash', 'gemini-3.5-flash-lite'] as const;
export type GeminiModel = typeof geminiModels[number];
export const geminiOrigin = 'https://generativelanguage.googleapis.com';
export const outputLimit = 1024;
export const responseLimit = 64 * 1024;
export const candidateTextLimit = 8192;

const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const usageSchema = z.object({ promptTokenCount: count, candidatesTokenCount: count.default(0), thoughtsTokenCount: count.default(0) });
const envelope = z.object({
  modelVersion: z.string().regex(/^[a-zA-Z0-9._-]{1,128}$/).optional(),
  usageMetadata: usageSchema.optional(),
  candidates: z.array(z.object({
    finishReason: z.string().optional(),
    content: z.object({ parts: z.array(z.strictObject({ text: z.string(), thought: z.literal(false).optional(), thoughtSignature: z.string().optional() })) }).optional(),
  })).max(1).optional(),
});
const looseEnvelope = z.object({
  candidates: z.array(z.object({ finishReason: z.unknown().optional(), content: z.object({ parts: z.array(z.unknown()).optional() }).partial().optional() }).partial()).optional(),
  promptFeedback: z.object({ blockReason: z.unknown().optional() }).partial().optional(),
}).partial();

/** Documented finish reasons; anything else is reported as OTHER. */
const finishReasons = new Set(['STOP', 'MAX_TOKENS', 'SAFETY', 'RECITATION', 'LANGUAGE', 'OTHER', 'BLOCKLIST',
  'PROHIBITED_CONTENT', 'SPII', 'MALFORMED_FUNCTION_CALL', 'IMAGE_SAFETY', 'UNEXPECTED_TOOL_CALL', 'FINISH_REASON_UNSPECIFIED']);
const refusalReasons = new Set(['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'IMAGE_SAFETY']);

export type GeminiFailure = 'TIMEOUT' | 'CANCELLED' | 'AUTHENTICATION' | 'BILLING' | 'QUOTA' | 'UNAVAILABLE' | 'INVALID_OUTPUT'
  | 'INVALID_REQUEST' | 'PROVIDER_ERROR' | 'NETWORK_ERROR' | 'LOCAL_SCHEMA_INVALID'
  | 'RESPONSE_TOO_LARGE' | 'MODEL_VERSION_MISMATCH' | 'TOKEN_LIMIT' | 'USAGE_MISSING';
/** Finer, value-free classification of INVALID_OUTPUT. Existing failure codes are unchanged for the evaluation runner. */
export type OutputDefect = 'ENVELOPE_INVALID' | 'EMPTY_CANDIDATE' | 'MULTIPLE_CANDIDATES' | 'TRUNCATED' | 'PROVIDER_REFUSAL'
  | 'NON_STOP_FINISH' | 'MALFORMED_JSON' | 'INVALID_ENCODING' | 'MISSING_BODY';

export type GeminiMetadata = {
  inferenceMs: number; httpStatus?: number; modelVersion?: string;
  usage?: { inputTokens: number; outputTokens: number }; reasoningTokens?: number;
  correlationId?: string; providerCorrelationSha256?: string; retryAfterMs?: number;
  providerCode?: number; providerStatus?: string; sanitizedProviderMessage?: string; networkCode?: string;
  payloadSha256?: string; schemaSha256?: string;
  finishReason?: string; candidateCount?: number; partCount?: number; responseBytes?: number; candidateBytes?: number;
  outputDefect?: OutputDefect; validation?: ValidationDiagnostics;
};
export type GeminiResponse = GeminiMetadata & ({ text: string } | { failure: GeminiFailure; text?: string });
export type OutputValidator = (output: unknown) => { ok: true } | { ok: false; diagnostics: ValidationDiagnostics };
export interface TransportOptions {
  validate?: OutputValidator;
  /** Designated fictional fixtures may record a value-free response outline. */
  fictionalFixture?: boolean;
}

const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const proposalKeys = new Set(['category', 'severity', 'runbook', 'id', 'version', 'recommendation', 'confidence', 'explanation']);
const proposalSchemaVersion = 'model-proposal-v1';

/** Legacy evaluation validator, now with sanitized diagnostics instead of a bare failure. */
export function proposalValidator(schemaSha256 = ''): OutputValidator {
  return output => {
    const parsed = modelProposalSchema.safeParse(output, { reportInput: true });
    return parsed.success ? { ok: true }
      : { ok: false, diagnostics: zodDiagnostics(parsed.error, proposalKeys,
        parsed.error.issues.every(issue => issue.code === 'custom') ? 'SEMANTIC' : 'SCHEMA', proposalSchemaVersion, schemaSha256) };
  };
}

const statuses = new Set(['INVALID_ARGUMENT', 'FAILED_PRECONDITION', 'PERMISSION_DENIED', 'UNAUTHENTICATED',
  'RESOURCE_EXHAUSTED', 'INTERNAL', 'UNAVAILABLE', 'DEADLINE_EXCEEDED', 'NOT_FOUND', 'ABORTED', 'CANCELLED',
  'OUT_OF_RANGE', 'ALREADY_EXISTS', 'UNIMPLEMENTED', 'UNKNOWN', 'DATA_LOSS']);
const networkCodes = new Set(['ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET',
  'CERT_HAS_EXPIRED', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'DEPTH_ZERO_SELF_SIGNED_CERT']);
const errorSchema = z.object({ error: z.object({
  code: z.number().int().min(0).max(999).optional(), status: z.string().optional(), message: z.string().optional(),
}) });
const diagnosticMessages = [
  [/schema.*(complex|nest|limit|states|compil)|too many.*(states|branches)/i, 'Provider reported structured schema complexity.'],
  [/schema|responseformat|responsejsonschema/i, 'Provider reported a structured schema problem.'],
  [/quota|rate.limit|resource.exhaust/i, 'Provider reported a quota or rate limit problem.'],
  [/api.key|credential|authenticat|permission/i, 'Provider reported an authentication or permission problem.'],
  [/billing|payment|prepaid/i, 'Provider reported a billing problem.'],
] as const;

function retryAfter(value: string | null): number | undefined {
  if (!value || value.length > 40) return undefined;
  if (/^\d{1,8}$/.test(value)) return Number(value) * 1000;
  if (!/^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(value)) return undefined;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : undefined;
}

async function boundedText(body: ReadableStream<Uint8Array>, limit: number) {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let text = '';
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) return null;
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally { await reader.cancel(); }
}

function parseProviderError(text: string | null) {
  if (!text) return {};
  try {
    const data = errorSchema.parse(JSON.parse(text)).error;
    return {
      providerCode: data.code,
      providerStatus: data.status && statuses.has(data.status) ? data.status : undefined,
      sanitizedProviderMessage: data.message ? diagnosticMessages.find(([pattern]) => pattern.test(data.message!))?.[1]
        ?? 'Provider returned an error message. Raw text was discarded.' : undefined,
    };
  } catch { return {}; }
}

/** Value-free description of the candidate structure, computed before strict envelope parsing. */
function describeEnvelope(data: unknown): Pick<GeminiMetadata, 'finishReason' | 'candidateCount' | 'partCount'> & { blocked: boolean } {
  const loose = looseEnvelope.safeParse(data);
  if (!loose.success) return { blocked: false };
  const candidates = loose.data.candidates ?? [];
  const first = candidates[0];
  const reason = typeof first?.finishReason === 'string' ? first.finishReason : undefined;
  return {
    candidateCount: candidates.length,
    partCount: first?.content?.parts?.length ?? 0,
    finishReason: reason === undefined ? undefined : finishReasons.has(reason) ? reason : 'OTHER',
    blocked: loose.data.promptFeedback?.blockReason !== undefined,
  };
}

export function geminiTransport(fetcher: typeof fetch = fetch) {
  return async (model: GeminiModel, expectedVersion: string, payload: string, key: string,
    deadlineMs: number, inputBound: number, caller?: AbortSignal, options: TransportOptions = {}): Promise<GeminiResponse> => {
    const start = performance.now();
    const elapsed = () => performance.now() - start;
    const timeout = AbortSignal.timeout(deadlineMs);
    const signal = caller ? AbortSignal.any([caller, timeout]) : timeout;
    const diagnostics: Omit<GeminiMetadata, 'inferenceMs'> = { correlationId: randomUUID(), payloadSha256: hash(payload) };
    try {
      const schema = JSON.parse(payload).generationConfig?.responseJsonSchema;
      if (schema) diagnostics.schemaSha256 = hash(JSON.stringify(schema));
    } catch { /* Approved payloads have already been validated by the collector. */ }
    const validate = options.validate ?? proposalValidator(diagnostics.schemaSha256);
    const fail = (failure: GeminiFailure, extra?: Partial<GeminiMetadata> & { text?: string }): GeminiResponse =>
      ({ ...diagnostics, failure, inferenceMs: elapsed(), ...extra });
    if (!geminiModels.includes(model) || !key.trim()) return fail('AUTHENTICATION');
    try {
      const response = await fetcher(`${geminiOrigin}/v1beta/models/${model}:generateContent`, {
        method: 'POST', redirect: 'error', signal,
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: payload,
      });
      diagnostics.httpStatus = response.status;
      diagnostics.retryAfterMs = retryAfter(response.headers.get('retry-after'));
      const providerId = response.headers.get('x-goog-request-id') ?? response.headers.get('x-request-id');
      if (providerId && providerId.length <= 512) diagnostics.providerCorrelationSha256 = hash(providerId);
      if (!response.ok) {
        const failure = response.status === 400 ? 'INVALID_REQUEST'
          : [401, 403].includes(response.status) ? 'AUTHENTICATION'
          : response.status === 402 ? 'BILLING'
          : response.status === 429 ? 'QUOTA'
          : response.status >= 500 ? 'PROVIDER_ERROR' : 'UNAVAILABLE';
        const text = response.body ? await boundedText(response.body, 8192).catch(() => null) : null;
        const error = parseProviderError(text);
        // Google reports some billing restrictions as FAILED_PRECONDITION on 400.
        const billing = failure === 'INVALID_REQUEST' && error.sanitizedProviderMessage === diagnosticMessages[4][1];
        return fail(billing ? 'BILLING' : failure, error);
      }
      if (!response.body) return fail('INVALID_OUTPUT', { outputDefect: 'MISSING_BODY' });
      let body: string | null;
      try { body = await boundedText(response.body, responseLimit); }
      catch (error) {
        if (error instanceof TypeError && 'code' in error && error.code === 'ERR_ENCODING_INVALID_ENCODED_DATA') return fail('INVALID_OUTPUT', { outputDefect: 'INVALID_ENCODING' });
        throw error;
      }
      if (body === null) return fail('RESPONSE_TOO_LARGE');
      diagnostics.responseBytes = Buffer.byteLength(body);
      let data: unknown;
      try { data = JSON.parse(body); } catch { return fail('INVALID_OUTPUT', { outputDefect: 'ENVELOPE_INVALID' }); }
      const shape = describeEnvelope(data);
      Object.assign(diagnostics, { finishReason: shape.finishReason, candidateCount: shape.candidateCount, partCount: shape.partCount });
      if (shape.blocked) return fail('INVALID_OUTPUT', { outputDefect: 'PROVIDER_REFUSAL' });
      if ((shape.candidateCount ?? 0) > 1) return fail('INVALID_OUTPUT', { outputDefect: 'MULTIPLE_CANDIDATES' });
      const parsed = envelope.safeParse(data);
      if (!parsed.success) return fail('INVALID_OUTPUT', { outputDefect: 'ENVELOPE_INVALID' });
      const usage = parsed.data.usageMetadata;
      const meta = {
        modelVersion: parsed.data.modelVersion,
        usage: usage && { inputTokens: usage.promptTokenCount, outputTokens: usage.candidatesTokenCount + usage.thoughtsTokenCount },
        reasoningTokens: usage?.thoughtsTokenCount,
      };
      if (parsed.data.modelVersion && parsed.data.modelVersion !== expectedVersion) return fail('MODEL_VERSION_MISMATCH', meta);
      if (!usage || !meta.usage) return fail('USAGE_MISSING', meta);
      if (meta.usage.inputTokens > inputBound || meta.usage.outputTokens > outputLimit) return fail('TOKEN_LIMIT', meta);
      const candidate = parsed.data.candidates?.[0];
      const text = candidate?.content?.parts.map(part => part.text).join('') ?? '';
      const candidateBytes = Buffer.byteLength(text);
      if (candidateBytes > candidateTextLimit) return fail('RESPONSE_TOO_LARGE', { ...meta, candidateBytes });
      if (candidate?.finishReason && refusalReasons.has(candidate.finishReason)) return fail('INVALID_OUTPUT', { ...meta, candidateBytes, outputDefect: 'PROVIDER_REFUSAL' });
      if (candidate?.finishReason === 'MAX_TOKENS') return fail('INVALID_OUTPUT', { ...meta, candidateBytes, outputDefect: 'TRUNCATED' });
      if (!candidate || !text.trim()) return fail('INVALID_OUTPUT', { ...meta, candidateBytes, outputDefect: 'EMPTY_CANDIDATE' });
      if (candidate.finishReason !== 'STOP') return fail('INVALID_OUTPUT', { ...meta, candidateBytes, outputDefect: 'NON_STOP_FINISH' });
      let output: unknown;
      try { output = JSON.parse(text); }
      catch { return fail('INVALID_OUTPUT', { ...meta, text, candidateBytes, outputDefect: 'MALFORMED_JSON' }); }
      const verdict = validate(output);
      if (!verdict.ok) {
        const validation = options.fictionalFixture ? { ...verdict.diagnostics, responseShape: responseShape(output) } : verdict.diagnostics;
        return fail('LOCAL_SCHEMA_INVALID', { ...meta, text, candidateBytes, validation });
      }
      return { ...diagnostics, text, inferenceMs: elapsed(), candidateBytes, ...meta };
    } catch (error) {
      const cause = error instanceof Error ? error.cause as { code?: string } | undefined : undefined;
      const code = cause?.code ?? (error as { code?: string } | null)?.code;
      const networkCode = code && networkCodes.has(code) ? code : undefined;
      return fail(caller?.aborted ? 'CANCELLED'
        : timeout.aborted || (networkCode?.endsWith('_TIMEOUT') ?? false) || networkCode === 'ETIMEDOUT' ? 'TIMEOUT' : 'NETWORK_ERROR', { networkCode });
    }
  };
}
