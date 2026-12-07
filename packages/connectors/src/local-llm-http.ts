import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';
import { z } from 'zod';
import { isLoopbackDestination } from '../../shared/src/isolation.ts';
import { supportAdvisorySchema, type AIFailureCode, type SupportAdvisory } from '../../shared/src/ai-orchestrator-contract.ts';
import { zodIssueFields } from './gemini-http.ts';
import { supportSystemInstruction } from './support-prompt.ts';

const responseLimit = 64 * 1024;
const advisoryFormat = z.toJSONSchema(supportAdvisorySchema, { target: 'draft-7' });
const localInstruction = supportSystemInstruction + '\n' + [
  'Keep the JSON compact. Use an empty array for confirmedFacts and hypotheses if you have nothing useful to add.',
  'Use null for an unknown category and for no clarifying question. Never use a blank string for any field.',
  'For NEEDS_CLARIFICATION, ask exactly one short question. For ABSTAIN, use an empty citedEvidence array.',
  'Use each citation alias at most once and only when that alias appears in this request.',
].join('\n');
export const localContextTokens = 4096;
export const localOutputTokens = 512;
export const localMaxConcurrent = 1;
export const defaultLocalModel = 'qwen2.5:3b';

export interface LocalLlmConfig {
  origin: string | null;
  model: string;
  timeoutMs: number;
}

export function localLlmOrigin(env: Record<string, string | undefined>): string | null {
  const raw = (env.AIIT_LOCAL_LLM_URL ?? 'http://127.0.0.1:11434').trim();
  const match = /^(https?):\/\/(\[[0-9a-f:]+\]|[a-z0-9.]+)(?::[0-9]{1,5})?\/?$/i.exec(raw);
  if (!match) return null;
  try {
    const url = new URL(raw);
    const literal = match[2].toLowerCase();
    if (literal === 'localhost') url.hostname = '127.0.0.1';
    else if (!literal.startsWith('[') && literal !== url.hostname) return null;
    if (isLoopbackDestination(url)) return url.origin;
    const host = url.hostname;
    const [first, second] = host.split('.').map(Number);
    const privateAddress = isIP(host) === 4 && (first === 10 || (first === 172 && second >= 16 && second <= 31) ||
      (first === 192 && second === 168));
    const allowlist = (env.AIIT_LOCAL_LLM_ALLOWED_HOSTS ?? '').split(',').map(entry => entry.trim());
    return env.AIIT_LOCAL_LLM_ALLOW_PRIVATE_LAN === '1' && url.protocol === 'https:' &&
      privateAddress && allowlist.includes(host) ? url.origin : null;
  } catch { return null; }
}

export function isLocalModel(model: string): boolean {
  // Reject cloud model tags. The Ollama daemon must already have the local model.
  return /^(?:[a-z0-9][a-z0-9._-]{0,62}\/)*[a-z0-9][a-z0-9._-]{0,62}:[a-z0-9][a-z0-9._-]{0,62}$/i.test(model) &&
    model.length <= 128 && !/cloud/i.test(model);
}

type RequestLocal = (url: URL, init: RequestInit) => Promise<Response>;

// Use a literal address with a direct socket, even when Node has environment-proxy opt-in.
const directRequest: RequestLocal = (url, init) => new Promise((resolve, reject) => {
  const request = (url.protocol === 'https:' ? https : http).request(url, {
    agent: false, method: init.method, headers: init.headers as Record<string, string>,
    signal: init.signal ?? undefined, ...(url.protocol === 'https:' ? { rejectUnauthorized: true, minVersion: 'TLSv1.2' as const } : {}),
  }, response => {
    const headers = new Headers();
    for (const [key, value] of Object.entries(response.headers)) {
      if (typeof value === 'string') headers.set(key, value);
    }
    const status = response.statusCode ?? 500;
    if (status < 200 || status >= 300 || status === 204 || status === 205) {
      response.destroy();
      reject(new LocalRequestFailure(status === 404 || status === 503 ? 'UNAVAILABLE' : 'PROVIDER_ERROR'));
      return;
    }
    resolve(new Response(Readable.toWeb(response) as ReadableStream<Uint8Array>, { status, headers }));
  });
  request.on('error', reject);
  request.end(typeof init.body === 'string' ? init.body : undefined);
});

class LocalRequestFailure extends Error {
  readonly code: AIFailureCode;
  constructor(code: AIFailureCode) {
    super(code);
    this.code = code;
  }
}

async function jsonBody(response: Response): Promise<unknown> {
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw new LocalRequestFailure(response.status === 404 || response.status === 503 ? 'UNAVAILABLE' : 'PROVIDER_ERROR');
  }
  if (Number(response.headers.get('content-length')) > responseLimit) {
    void response.body?.cancel().catch(() => {});
    throw new LocalRequestFailure('RESPONSE_TOO_LARGE');
  }
  const reader = response.body?.getReader();
  if (!reader) throw new LocalRequestFailure('INVALID_OUTPUT');
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > responseLimit) throw new LocalRequestFailure('RESPONSE_TOO_LARGE');
      text += decoder.decode(value, { stream: true });
    }
    try { return JSON.parse(text + decoder.decode()); }
    catch { throw new LocalRequestFailure('INVALID_OUTPUT'); }
  } finally {
    void reader.cancel().catch(() => {});
  }
}

const usageCount = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const chatResponse = z.object({
  model: z.string(), done: z.literal(true), done_reason: z.string().optional(),
  message: z.object({ role: z.literal('assistant'), content: z.string() }),
  prompt_eval_count: usageCount.optional(), eval_count: usageCount.optional(),
});
const tagsResponse = z.object({ models: z.array(z.object({ name: z.string(), digest: z.string().optional(), remote_host: z.string().optional(), remote_model: z.string().optional() })) });
type LocalReply = { advisory: SupportAdvisory; usage: { inputTokens: number; outputTokens: number } | null }
  | { failure: AIFailureCode; rejectedFields?: string[] };

export function localLlmTransport(config: LocalLlmConfig, mockedFetch?: typeof fetch, onRequest?: () => void) {
  const request = mockedFetch ?? directRequest;
  const configuredHost = URL.parse(config.origin ?? '')?.hostname;
  const allowedOrigin = config.origin && localLlmOrigin({ AIIT_LOCAL_LLM_URL: config.origin,
    AIIT_LOCAL_LLM_ALLOW_PRIVATE_LAN: '1', AIIT_LOCAL_LLM_ALLOWED_HOSTS: configuredHost });
  const enabled = Boolean(allowedOrigin) && isLocalModel(config.model) && (process.env.NODE_ENV !== 'test' || Boolean(mockedFetch));

  async function call(path: '/api/chat' | '/api/tags', body: string | undefined, signal: AbortSignal) {
    if (!allowedOrigin) throw new LocalRequestFailure('NOT_CONFIGURED');
    signal.throwIfAborted();
    let onAbort: () => void = () => {};
    try {
      const aborted = new Promise<never>((_, reject) => {
        onAbort = () => reject(signal.reason);
        signal.addEventListener('abort', onAbort, { once: true });
      });
      if (path === '/api/chat') onRequest?.();
      return await Promise.race([aborted, request(new URL(path, allowedOrigin), {
        method: body ? 'POST' : 'GET', body, signal, redirect: 'error',
        headers: { accept: 'application/json', ...(body ? {
          'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)),
        } : {}) },
      }).then(jsonBody)]);
    } finally { signal.removeEventListener('abort', onAbort); }
  }

  return {
    async probe(): Promise<{ available: boolean; digest: string | null }> {
      if (!enabled) return { available: false, digest: null };
      try {
        const tags = tagsResponse.safeParse(await call('/api/tags', undefined, AbortSignal.timeout(1250)));
        const match = tags.success && tags.data.models.find(model => model.name === config.model && !model.remote_host && !model.remote_model);
        return match ? { available: true, digest: /^[a-f0-9]{64}$/.test(match.digest ?? '') ? match.digest! : null }
          : { available: false, digest: null };
      } catch { return { available: false, digest: null }; }
    },

    async chat(data: string, caller?: AbortSignal): Promise<LocalReply> {
      if (!enabled) return { failure: 'NOT_CONFIGURED' };
      const deadline = AbortSignal.timeout(config.timeoutMs);
      const signal = caller ? AbortSignal.any([deadline, caller]) : deadline;
      try {
        const wire = chatResponse.safeParse(await call('/api/chat', JSON.stringify({
          model: config.model,
          messages: [
            { role: 'system', content: localInstruction },
            { role: 'user', content: data },
          ],
          format: advisoryFormat,
          stream: false, keep_alive: '2m',
          options: { num_ctx: localContextTokens, num_predict: localOutputTokens, temperature: 0.2 },
        }), signal));
        if (!wire.success || wire.data.model !== config.model || (wire.data.done_reason && wire.data.done_reason !== 'stop')) return { failure: 'INVALID_OUTPUT' };
        let raw: unknown;
        try { raw = JSON.parse(wire.data.message.content); } catch { return { failure: 'INVALID_OUTPUT' }; }
        const advisory = supportAdvisorySchema.safeParse(raw);
        if (!advisory.success) return { failure: 'LOCAL_SCHEMA_INVALID', rejectedFields: zodIssueFields(advisory.error) };
        return { advisory: advisory.data, usage: wire.data.prompt_eval_count !== undefined && wire.data.eval_count !== undefined
          ? { inputTokens: wire.data.prompt_eval_count, outputTokens: wire.data.eval_count } : null };
      } catch (error) {
        return { failure: caller?.aborted ? 'CANCELLED' : deadline.aborted ? 'TIMEOUT'
          : error instanceof LocalRequestFailure ? error.code : 'NETWORK_ERROR' };
      }
    },
  };
}
