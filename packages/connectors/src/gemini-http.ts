/**
 * Hardened Gemini generateContent transport, promoted from scripts/ai/gemini-transport.ts
 * so the runtime and the offline evaluation share one implementation.
 *
 * Guarantees (unchanged from the evaluated transport):
 * - fixed origin, redirect:'error', bounded response bodies, fatal UTF-8 decoding;
 * - strict envelope parsing, pinned modelVersion check, usage and token caps, finishReason STOP;
 * - local schema validation is the authority (provider schema is only a hint);
 * - provider error text is reduced to a fixed sanitized sentence; raw text and keys are never kept.
 */
import { randomUUID, createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { z } from 'zod';

export const geminiOrigin = 'https://generativelanguage.googleapis.com';
export const geminiResponseLimit = 64 * 1024;
export const geminiCandidateTextLimit = 8192;

export type GeminiFailure = 'TIMEOUT' | 'CANCELLED' | 'AUTHENTICATION' | 'BILLING' | 'QUOTA' | 'UNAVAILABLE' | 'INVALID_OUTPUT'
  | 'INVALID_REQUEST' | 'PROVIDER_ERROR' | 'NETWORK_ERROR' | 'LOCAL_SCHEMA_INVALID'
  | 'RESPONSE_TOO_LARGE' | 'MODEL_VERSION_MISMATCH' | 'TOKEN_LIMIT' | 'USAGE_MISSING';

export type GeminiMetadata = {
  inferenceMs: number; httpStatus?: number; modelVersion?: string;
  usage?: { inputTokens: number; outputTokens: number }; reasoningTokens?: number;
  correlationId?: string; providerCorrelationSha256?: string; retryAfterMs?: number;
  providerCode?: number; providerStatus?: string; sanitizedProviderMessage?: string; networkCode?: string;
  payloadSha256?: string; schemaSha256?: string;
  /** Structure-only description of a local schema rejection: `path:code`, never values. */
  rejectedFields?: string[];
};
export type GeminiResponse = GeminiMetadata & ({ text: string } | { failure: GeminiFailure; text?: string });

export interface GeminiCallOptions {
  model: string;
  expectedVersion: string;
  payload: string;
  key: string;
  deadlineMs: number;
  inputBound: number;
  outputBound: number;
  caller?: AbortSignal;
  /** Returns null when valid, or a structure-only list of rejected fields. */
  validate: (output: unknown) => string[] | null;
  allowModel: (model: string) => boolean;
}

const hash = (text: string) => createHash('sha256').update(text).digest('hex');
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

export function parseRetryAfter(value: string | null, now = Date.now()): number | undefined {
  if (!value || value.length > 40) return undefined;
  if (/^\d{1,8}$/.test(value)) return Number(value) * 1000;
  if (!/^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(value)) return undefined;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - now) : undefined;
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

/** Structure-only zod issue summary: `path:code[:message-code]` with no values. */
export function zodIssueFields(error: z.ZodError): string[] {
  return [...new Set(error.issues.map(issue => {
    const path = issue.path.map(part => typeof part === 'number' ? '#' : String(part)).join('.') || '$';
    const code = issue.code === 'custom' && /^[A-Z_]{3,40}$/.test(issue.message) ? issue.message : issue.code;
    return `${path}:${code}`;
  }))].slice(0, 12);
}

export function createGeminiHttpTransport(fetcher: typeof fetch = fetch) {
  return async (options: GeminiCallOptions): Promise<GeminiResponse> => {
    const { model, expectedVersion, payload, key, deadlineMs, inputBound, outputBound, caller, validate } = options;
    const start = performance.now();
    const elapsed = () => performance.now() - start;
    const timeout = AbortSignal.timeout(deadlineMs);
    const signal = caller ? AbortSignal.any([caller, timeout]) : timeout;
    const diagnostics: Omit<GeminiMetadata, 'inferenceMs'> = { correlationId: randomUUID(), payloadSha256: hash(payload) };
    try {
      const schema = JSON.parse(payload).generationConfig?.responseJsonSchema;
      if (schema) diagnostics.schemaSha256 = hash(JSON.stringify(schema));
    } catch { /* Payloads are built locally. */ }
    const fail = (failure: GeminiFailure, extra?: Partial<GeminiMetadata> & { text?: string }): GeminiResponse =>
      ({ ...diagnostics, failure, inferenceMs: elapsed(), ...extra });
    if (!options.allowModel(model) || !key.trim()) return fail('AUTHENTICATION');
    try {
      const response = await fetcher(`${geminiOrigin}/v1beta/models/${model}:generateContent`, {
        method: 'POST', redirect: 'error', signal,
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: payload,
      });
      diagnostics.httpStatus = response.status;
      diagnostics.retryAfterMs = parseRetryAfter(response.headers.get('retry-after'));
      const providerId = response.headers.get('x-goog-request-id') ?? response.headers.get('x-request-id');
      if (providerId && providerId.length <= 512) diagnostics.providerCorrelationSha256 = hash(providerId);
      if (!response.ok) {
        const failure = response.status === 400 ? 'INVALID_REQUEST'
          : [401, 403].includes(response.status) ? 'AUTHENTICATION'
          : response.status === 402 ? 'BILLING'
          : response.status === 429 ? 'QUOTA'
          : response.status >= 500 ? 'PROVIDER_ERROR' : 'UNAVAILABLE';
        const text = response.body ? await boundedText(response.body, 8192).catch(() => null) : null;
        return fail(failure, parseProviderError(text));
      }
      if (!response.body) return fail('INVALID_OUTPUT');
      let body: string | null;
      try { body = await boundedText(response.body, geminiResponseLimit); }
      catch (error) {
        if (error instanceof TypeError && 'code' in error && error.code === 'ERR_ENCODING_INVALID_ENCODED_DATA') return fail('INVALID_OUTPUT');
        throw error;
      }
      if (body === null) return fail('RESPONSE_TOO_LARGE');
      let parsed: z.infer<typeof envelope>;
      try { parsed = envelope.parse(JSON.parse(body)); }
      catch { return fail('INVALID_OUTPUT'); }
      const usage = parsed.usageMetadata;
      const meta = {
        modelVersion: parsed.modelVersion,
        usage: usage && { inputTokens: usage.promptTokenCount, outputTokens: usage.candidatesTokenCount + usage.thoughtsTokenCount },
        reasoningTokens: usage?.thoughtsTokenCount,
      };
      if (parsed.modelVersion && parsed.modelVersion !== expectedVersion) return fail('MODEL_VERSION_MISMATCH', meta);
      if (!usage || !meta.usage) return fail('USAGE_MISSING', meta);
      if (meta.usage.inputTokens > inputBound || meta.usage.outputTokens > outputBound) return fail('TOKEN_LIMIT', meta);
      const candidate = parsed.candidates?.[0];
      const text = candidate?.content?.parts.map(part => part.text).join('') ?? '';
      if (Buffer.byteLength(text) > geminiCandidateTextLimit) return fail('RESPONSE_TOO_LARGE', meta);
      if (candidate?.finishReason !== 'STOP') return fail('INVALID_OUTPUT', meta);
      let output: unknown;
      try { output = JSON.parse(text); }
      catch { return fail('INVALID_OUTPUT', { ...meta, text }); }
      const rejected = validate(output);
      if (rejected) return fail('LOCAL_SCHEMA_INVALID', { ...meta, text, rejectedFields: rejected });
      return { ...diagnostics, text, inferenceMs: elapsed(), ...meta };
    } catch (error) {
      const cause = error instanceof Error ? error.cause as { code?: string } | undefined : undefined;
      const code = cause?.code ?? (error as { code?: string } | null)?.code;
      const networkCode = code && networkCodes.has(code) ? code : undefined;
      return fail(caller?.aborted ? 'CANCELLED'
        : timeout.aborted || (networkCode?.endsWith('_TIMEOUT') ?? false) || networkCode === 'ETIMEDOUT' ? 'TIMEOUT' : 'NETWORK_ERROR', { networkCode });
    }
  };
}
