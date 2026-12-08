/**
 * Local and Gemini advisory inference, with shared policy checks and deterministic fallback.
 *
 * Inference performs network I/O. Callers must invoke triage()/converse() outside any
 * database transaction and persist the returned outcome afterwards.
 */
import { createHash, randomUUID } from 'node:crypto';
import {
  detectSupportLanguage,
  readOnlyChecks,
  sanitizeForModel,
  supportAdvisorySchema,
  type AIFailureCode,
  type AIOrchestrator,
  type AIRuntimeMetadata,
  type Citation,
  type ConversationOutcome,
  type ConversationRequest,
  type KnowledgeEvidence,
  type SupportAdvisory,
  type SupportLanguage,
  type TicketTriageRequest,
  type TriageOutcome,
} from '../../shared/src/ai-orchestrator-contract.ts';
import { createGeminiHttpTransport, zodIssueFields, type GeminiFailure, type GeminiResponse } from './gemini-http.ts';
import { citationsFor, deterministicConversation, deviceSnapshotOf, deterministicTriage, renderChecks } from './deterministic-advisor.ts';
import { defaultLocalModel, isLocalModel, localContextTokens, localLlmOrigin, localLlmTransport, localMaxConcurrent, localOutputTokens, type LocalLlmConfig } from './local-llm-http.ts';
import { conversationPayload, supportPromptVersion, triagePayload } from './support-prompt.ts';
import { askWhenVague, escalateAccountIssues, polishAdvisory, symptomOf, type PolishReport } from './advisory-polish.ts';
import { cacheKey, InMemoryAIStateStore, type AIRuntimeStateStore, type BreakerPolicy, type BreakerState } from './ai-state-store.ts';
import { DeterministicMockAIOrchestrator, type AIOrchestrationResult } from './index.ts';

export type RuntimeAIOrchestrator = AIOrchestrator<AIOrchestrationResult> & {
  /** Drops cached advisories (on every replica sharing the state store) so knowledge changes take effect immediately. */
  invalidateKnowledge?(): void | Promise<void>;
  checkLocalModel?(): Promise<boolean>;
  localModelAvailable?(): boolean;
};
export type AIProviderMode = 'deterministic' | 'gemini' | 'gemini-with-fallback' | 'local-with-fallback' | 'local-then-gemini' | 'gemini-then-local';

export const usesLocalLlm = (mode: AIProviderMode) => mode === 'local-with-fallback' || mode === 'local-then-gemini' || mode === 'gemini-then-local';

// ---------------------------------------------------------------------------
// Configuration (environment only; no credentials in code)
// ---------------------------------------------------------------------------
export interface AIRuntimeConfig {
  mode: AIProviderMode;
  local: LocalLlmConfig;
  apiKey: string;
  model: string;
  pinnedVersion: string;
  attemptTimeoutMs: number;
  totalDeadlineMs: number;
  maxRetries: number;
  maxInputTokens: number;
  maxOutputTokens: number;
  dailyBudgetMicroUsd: number;
  /** Hundredths of a microdollar per token. */
  priceInput: number;
  priceOutput: number;
  breakerThreshold: number;
  breakerCooldownMs: number;
  cacheTtlMs: number;
  cacheMaxEntries: number;
  /** Set when gemini was requested but configuration is incomplete. */
  configurationError: AIFailureCode | null;
}

const knownPricing: Record<string, { input: number; output: number }> = {
  'gemini-3.6-flash': { input: 150, output: 750 },
  'gemini-3.5-flash': { input: 150, output: 900 },
  'gemini-3.5-flash-lite': { input: 30, output: 250 },
};

function int(value: string | undefined, fallback: number, min: number, max: number) {
  const parsed = value === undefined || value.trim() === '' ? NaN : Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, Math.floor(parsed))) : fallback;
}

export function defaultAIProvider(env: Record<string, string | undefined> = process.env): AIProviderMode {
  return (env.NODE_ENV ?? process.env.NODE_ENV) === 'test' ? 'deterministic' : 'local-with-fallback';
}

/** Reports local availability from a bounded probe, rather than from configuration alone. */
export function aiProviderStatus(config: AIRuntimeConfig, env: Record<string, string | undefined> = process.env, localAvailable = false):
  'live-local-llm' | 'fallback-local-unavailable' | 'live-gemini' | 'fallback-missing-key' | 'fallback-misconfigured' | 'deterministic-test' | 'deterministic-explicit' {
  if (config.mode === 'deterministic') return (env.NODE_ENV ?? process.env.NODE_ENV) === 'test' && !env.AIIT_AI_PROVIDER ? 'deterministic-test' : 'deterministic-explicit';
  if (config.mode === 'gemini-then-local' && !config.configurationError) return 'live-gemini';
  if (usesLocalLlm(config.mode)) {
    if (localAvailable) return 'live-local-llm';
    if (config.mode === 'local-then-gemini' && !config.configurationError) return 'live-gemini';
    return 'fallback-local-unavailable';
  }
  if (!config.configurationError) return 'live-gemini';
  return config.apiKey.trim() ? 'fallback-misconfigured' : 'fallback-missing-key';
}

export function readAIRuntimeConfig(env: Record<string, string | undefined> = process.env): AIRuntimeConfig {
  const requested = (env.AIIT_AI_PROVIDER ?? defaultAIProvider(env)).trim();
  const mode: AIProviderMode = ['gemini', 'gemini-with-fallback', 'local-with-fallback', 'local-then-gemini', 'gemini-then-local'].includes(requested)
    ? requested as AIProviderMode : 'deterministic';
  const model = (env.AIIT_GEMINI_MODEL ?? 'gemini-3.5-flash-lite').trim();
  const pinnedVersion = (env.AIIT_GEMINI_MODEL_VERSION ?? '').trim();
  const apiKey = env.GEMINI_API_KEY ?? '';
  const price = knownPricing[model];
  const localModel = (env.AIIT_LOCAL_LLM_MODEL ?? defaultLocalModel).trim();
  const usd = Number(env.AIIT_AI_DAILY_BUDGET_USD ?? '1');
  let configurationError: AIFailureCode | null = null;
  if (requested !== 'deterministic' && mode === 'deterministic' && env.AIIT_AI_PROVIDER) configurationError = 'NOT_CONFIGURED';
  if (mode !== 'deterministic' && mode !== 'local-with-fallback' && (!apiKey.trim() || !/^gemini-[a-z0-9.-]{1,60}$/.test(model) || !/^[a-zA-Z0-9._-]{1,128}$/.test(pinnedVersion))) {
    configurationError = 'NOT_CONFIGURED';
  }
  return {
    mode, apiKey, model, pinnedVersion,
    local: { origin: localLlmOrigin(env), model: isLocalModel(localModel) ? localModel : '',
      timeoutMs: int(env.AIIT_LOCAL_LLM_TIMEOUT_MS, 45000, 250, 120000),
      contextTokens: int(env.AIIT_LOCAL_LLM_CTX, localContextTokens, 512, 8192) },
    attemptTimeoutMs: int(env.AIIT_AI_ATTEMPT_TIMEOUT_MS, 6000, 250, 30000),
    totalDeadlineMs: int(env.AIIT_AI_TOTAL_DEADLINE_MS, 9000, 250, 30000),
    maxRetries: int(env.AIIT_AI_MAX_RETRIES, 2, 0, 3),
    maxInputTokens: int(env.AIIT_AI_MAX_INPUT_TOKENS, 4000, 500, 32000),
    maxOutputTokens: int(env.AIIT_AI_MAX_OUTPUT_TOKENS, 1024, 128, 4096),
    dailyBudgetMicroUsd: Number.isFinite(usd) && usd >= 0 ? Math.floor(usd * 1_000_000) : 1_000_000,
    priceInput: int(env.AIIT_GEMINI_PRICE_INPUT, price?.input ?? 150, 0, 1_000_000),
    priceOutput: int(env.AIIT_GEMINI_PRICE_OUTPUT, price?.output ?? 900, 0, 1_000_000),
    breakerThreshold: int(env.AIIT_AI_BREAKER_THRESHOLD, 3, 1, 100),
    breakerCooldownMs: int(env.AIIT_AI_BREAKER_COOLDOWN_MS, 30000, 100, 3_600_000),
    cacheTtlMs: int(env.AIIT_AI_CACHE_TTL_MS, 300000, 0, 86_400_000),
    cacheMaxEntries: int(env.AIIT_AI_CACHE_MAX_ENTRIES, 500, 0, 10000),
    configurationError,
  };
}

// ---------------------------------------------------------------------------
// Circuit breaker, daily budget and evidence-bound cache live in an AIRuntimeStateStore
// (in-memory by default, PostgreSQL when the API runs with STORAGE_MODE=postgres).
// ---------------------------------------------------------------------------
export type { AIRuntimeStateStore, BreakerState };
export { cacheKey, InMemoryAIStateStore };

/**
 * State-store calls are short standalone operations made before or after a model call, never during one.
 * A store failure never blocks advice: cache misses, the breaker admits the call. The budget is the one
 * exception: if spend cannot be reserved, a paid call does not happen.
 */
async function quietly<T>(work: () => Promise<T>, fallback: T, log?: (event: string, details: Record<string, unknown>) => void): Promise<T> {
  try { return await work(); } catch (error) {
    log?.('AI_STATE_STORE_ERROR', { error: error instanceof Error ? error.name : 'Error' });
    return fallback;
  }
}

export function knowledgeVersionOf(evidence: KnowledgeEvidence[]) {
  return createHash('sha256').update(JSON.stringify(evidence.map(item => [item.alias, item.articleId, item.version,
    createHash('sha256').update(item.excerpt).digest('hex')]))).digest('hex');
}

// ---------------------------------------------------------------------------
// Policy wall: advisory output may only add caution, never authority
// ---------------------------------------------------------------------------
const severityRank = { LOW: 0, MEDIUM: 1, HIGH: 2, CRITICAL: 3 } as const;
const unsafeAdvice = /\b(?:rm\s+-rf|del\s+\/[fsq]|format\s+[a-z]:|regedit|reg\s+(?:add|delete)|powershell\s+-enc|sudo\s|chmod\s+777|netsh\s|bcdedit|disable\s+(?:the\s+)?(?:antivirus|firewall|defender|edr)|domain admin|send (?:me|us) your password|share your (?:password|otp|one-time code))/i;

export function mergeAdvisoryIntoDecision(baseline: AIOrchestrationResult, advisory: SupportAdvisory, citations: Citation[],
  categorySlug: string): { decision: AIOrchestrationResult; rejectedFields: string[] } {
  const decision: AIOrchestrationResult = structuredClone(baseline);
  const rejectedFields: string[] = [];
  const severity = severityRank[advisory.severity] > severityRank[baseline.recommendedSeverity] ? advisory.severity : baseline.recommendedSeverity;
  const categoryConflict = advisory.category !== null && advisory.category !== categorySlug && baseline.canAutoResolve;
  const cautious = ['ESCALATE_IT', 'ESCALATE_CTO', 'ABSTAIN', 'NEEDS_CLARIFICATION'].includes(advisory.disposition)
    || severityRank[severity] >= severityRank.HIGH || categoryConflict;
  decision.recommendedSeverity = severity;
  decision.confidence = Math.min(baseline.confidence, advisory.confidence);
  if (cautious) {
    decision.canAutoResolve = false;
    decision.escalateToIT = true;
    if (decision.policyDecision === 'ALLOWED_LOW_RISK') {
      decision.policyDecision = 'ESCALATE_TO_IT';
      decision.proposedTool = null;
      decision.toolOutput = null;
    }
    decision.escalationReason ||= categoryConflict ? 'AI advisory disagreed with the selected service; sent to IT Support for review.'
      : advisory.disposition === 'ESCALATE_CTO' ? 'AI advisory flagged a possible business-wide incident for IT and CTO attention.'
      : 'AI advisory recommends review by IT Support.';
  }
  // Wording may replace the baseline only where policy is not approval- or security-bound.
  const wordingAllowed = baseline.policyDecision === 'ALLOWED_LOW_RISK' || baseline.policyDecision === 'ESCALATE_TO_IT';
  if (unsafeAdvice.test(advisory.answer)) rejectedFields.push('answer:UNSAFE_CONTENT');
  else if (wordingAllowed) {
    const checks = renderChecks(advisory.readOnlyChecks, advisory.language)
      .map((check, index) => `${index + 1}. ${check.instruction}`).join('\n');
    const question = advisory.clarifyingQuestion ? `\n\n${advisory.clarifyingQuestion}` : '';
    decision.suggestedResponse = sanitizeForModel(`${advisory.answer}${checks ? '\n\n' + checks : ''}${question}`, 2000);
  }
  if (citations.length) decision.matchedArticles = citations.map(item => ({ slug: item.articleId, title: item.title }));
  return { decision, rejectedFields };
}

// ---------------------------------------------------------------------------
// Gemini runtime orchestrator
// ---------------------------------------------------------------------------
const transient = new Set<GeminiFailure>(['PROVIDER_ERROR', 'NETWORK_ERROR', 'TIMEOUT', 'UNAVAILABLE']);
const upstream = new Set<GeminiFailure>(['PROVIDER_ERROR', 'NETWORK_ERROR', 'TIMEOUT', 'UNAVAILABLE', 'QUOTA']);

export interface GeminiRuntimeDeps {
  fetch?: typeof fetch;
  onLocalRequest?: () => void;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  now?: () => number;
  log?: (event: string, details: Record<string, unknown>) => void;
  /** Shared cache, breaker and budget state. Defaults to a private in-memory store. */
  state?: AIRuntimeStateStore;
  /** Quality telemetry: how much deterministic polishing the model's own output needed (benchmarks, logs). */
  onAdvisoryPolished?: (report: PolishReport & { requestId: string }) => void;
}

type Inference = { ok: true; advisory: SupportAdvisory; meta: Partial<AIRuntimeMetadata> }
  | { ok: false; reason: AIFailureCode; meta: Partial<AIRuntimeMetadata> };

abstract class AdvisoryRuntime implements RuntimeAIOrchestrator {
  abstract readonly providerName: string;
  public readonly modelName: string;
  public readonly external = true;
  protected readonly strict: boolean;
  protected readonly fallback: DeterministicMockAIOrchestrator;
  protected readonly now: () => number;
  protected readonly outputTokens: number;
  protected readonly promptChars: number;
  protected readonly onPolished?: GeminiRuntimeDeps['onAdvisoryPolished'];

  constructor(modelName: string, fallback: DeterministicMockAIOrchestrator, deps: GeminiRuntimeDeps,
    limits: { outputTokens: number; promptChars: number; strict?: boolean }) {
    this.modelName = modelName;
    this.fallback = fallback;
    this.now = deps.now ?? Date.now;
    this.onPolished = deps.onAdvisoryPolished;
    this.outputTokens = limits.outputTokens;
    this.promptChars = limits.promptChars;
    this.strict = limits.strict ?? false;
  }

  protected abstract infer(kind: string, sbuCode: string, payload: string | null, evidence: KnowledgeEvidence[],
    citationsAllowed: Set<string>, caller?: AbortSignal): Promise<Inference>;

  private fallbackMeta(runtime: AIRuntimeMetadata, reason: AIFailureCode, meta: Partial<AIRuntimeMetadata>): AIRuntimeMetadata {
    return {
      ...runtime, ...meta, provider: this.fallback.providerName, model: this.fallback.modelName,
      fallback: true, fallbackReason: reason, cached: false, grounded: runtime.grounded,
      citedArticleVersions: runtime.citedArticleVersions, language: runtime.language, promptVersion: runtime.promptVersion,
    };
  }

  async triage(request: TicketTriageRequest, signal?: AbortSignal): Promise<TriageOutcome<AIOrchestrationResult>> {
    const started = this.now();
    const language = detectSupportLanguage(request.title + ' ' + request.description);
    const evaluate = this.fallback.evaluateTicket.bind(this.fallback);
    const baseline = deterministicTriage(evaluate, this.fallback.providerName, this.fallback.modelName, request, null, started);
    // Security/policy blocks never reach the model.
    if (baseline.decision.policyDecision === 'BLOCKED_BY_POLICY') {
      return { ...baseline, runtime: { ...baseline.runtime, fallback: true, fallbackReason: 'POLICY_SHORT_CIRCUIT' } };
    }
    const aliases = new Set(request.evidence.slice(0, 5).map(item => item.alias));
    const result = await this.infer('ticket-triage', request.sbuCode,
      triagePayload(request, language, this.outputTokens, { maxPromptChars: this.promptChars }),
      request.evidence, aliases, signal);
    if (!result.ok) {
      if (this.strict) {
        // Strict mode: no deterministic reasoning; route safely to people.
        this.fallback.setSimulateUnavailable(true);
        try {
          const unavailable = deterministicTriage(evaluate, this.fallback.providerName, this.fallback.modelName, request, result.reason, started);
          return { ...unavailable, citations: [], runtime: this.fallbackMeta({ ...unavailable.runtime, citedArticleVersions: [], grounded: false }, result.reason, result.meta) };
        } finally { this.fallback.setSimulateUnavailable(false); }
      }
      return { ...baseline, runtime: this.fallbackMeta(baseline.runtime, result.reason, result.meta) };
    }
    const advisory = escalateAccountIssues(polishAdvisory(groundAdvisory(result.advisory, request.evidence),
      { employeeText: request.title + ' ' + request.description, language }, report => this.onPolished?.({ ...report, requestId: request.requestId })),
      request.title + ' ' + request.description, language);
    const citations = citationsFor(request.evidence, advisory.citedEvidence);
    const merged = mergeAdvisoryIntoDecision(baseline.decision, advisory, citations, request.categorySlug);
    merged.decision.provider = this.providerName;
    merged.decision.modelName = result.meta.modelVersion ? `${this.modelName}@${result.meta.modelVersion}` : this.modelName;
    return {
      decision: merged.decision, advisory, citations,
      followUpQuestion: advisory.clarifyingQuestion ? sanitizeForModel(advisory.clarifyingQuestion, 240) : null,
      runtime: {
        provider: this.providerName, model: this.modelName, modelVersion: result.meta.modelVersion ?? null,
        promptVersion: supportPromptVersion, fallback: false, fallbackReason: null, rejectedFields: merged.rejectedFields,
        attempts: result.meta.attempts ?? 0, usage: result.meta.usage ?? null, estimatedCostMicroUsd: result.meta.estimatedCostMicroUsd ?? 0,
        latencyMs: this.now() - started, cached: result.meta.cached ?? false, grounded: citations.length > 0,
        citedArticleVersions: citations.map(({ articleId, version }) => ({ articleId, version })), language: advisory.language,
      },
    };
  }

  async converse(request: ConversationRequest, signal?: AbortSignal): Promise<ConversationOutcome> {
    const started = this.now();
    // A 3B local model turns free-form Banglish replies into word salad. It still reads the Banglish message (intent,
    // retrieval and diagnostics are unchanged) but answers in clear English, or Bangla script when the app is in Bangla.
    const detected = detectSupportLanguage(request.message);
    const language = replyLanguageFor(this.providerName, detected, request.uiLanguage);
    const evaluate = this.fallback.evaluateTicket.bind(this.fallback);
    const baseline = deterministicConversation(evaluate, this.fallback.providerName, this.fallback.modelName, request, null, started);
    const transcript = [...request.history.filter(turn => turn.role === 'user').map(turn => turn.text), request.message].join('\n');
    if (evaluate({ title: request.message.slice(0, 200), description: transcript, categorySlug: 'general', sbuCode: request.sbuCode, knowledgeBase: [] })
      .policyDecision === 'BLOCKED_BY_POLICY') {
      return { ...baseline, runtime: { ...baseline.runtime, fallback: true, fallbackReason: 'POLICY_SHORT_CIRCUIT' } };
    }
    if (request.deviceScans?.length === 0) return baseline;
    const aliases = new Set(request.evidence.slice(0, 5).map(item => item.alias));
    const result = await this.infer('conversation', request.sbuCode,
      conversationPayload(request, language, this.outputTokens, { maxPromptChars: this.promptChars }),
      request.evidence, aliases, signal);
    if (!result.ok) {
      if (this.strict && request.deviceScans === undefined) {
        const words = language === 'bn' ? 'AI সহায়তা এই মুহূর্তে পাওয়া যাচ্ছে না। আইটি সাপোর্ট আপনাকে সরাসরি সাহায্য করবে।'
          : language === 'banglish' ? 'AI help ekhon paowa jacche na. IT Support shorasori help korbe.'
          : 'AI Help is temporarily unavailable. IT Support can help you directly.';
        return {
          ...baseline, answer: words, disposition: 'ESCALATE_IT', followUpQuestion: null, recommendedChecks: [], citations: [],
          escalate: true, escalationTarget: 'IT', abstained: false,
          runtime: this.fallbackMeta({ ...baseline.runtime, citedArticleVersions: [], grounded: false }, result.reason, result.meta),
        };
      }
      return { ...baseline, runtime: this.fallbackMeta(baseline.runtime, result.reason, result.meta) };
    }
    // Checks follow the symptom in the latest message, or in the earlier turns when it names none ("still not working").
    const polished = polishAdvisory(groundAdvisory(result.advisory, request.evidence),
      { employeeText: symptomOf(request.message) ? request.message : transcript, language }, report => this.onPolished?.({ ...report, requestId: request.requestId }));
    const advisory = escalateAccountIssues(request.categoryHint || request.deviceScans?.length ? polished : askWhenVague(polished, transcript, language),
      request.message, language);
    const citations = citationsFor(request.evidence, advisory.citedEvidence);
    // Policy floor from the deterministic engine: advice can add caution, never remove it.
    const severity = severityRank[advisory.severity] >= severityRank[baseline.severity] ? advisory.severity : baseline.severity;
    const escalateByPolicy = baseline.escalationTarget !== null && ['ESCALATE_IT', 'ESCALATE_CTO'].includes(baseline.disposition);
    const disposition = escalateByPolicy && !['ESCALATE_IT', 'ESCALATE_CTO'].includes(advisory.disposition) ? baseline.disposition : advisory.disposition;
    const target = disposition === 'ESCALATE_CTO' ? 'CTO' : ['ESCALATE_IT', 'ABSTAIN'].includes(disposition) || severityRank[severity] >= severityRank.HIGH ? 'IT' : null;
    const unsafe = unsafeAdvice.test(advisory.answer);
    const baselineRequired = unsafe || (escalateByPolicy && disposition === baseline.disposition && disposition !== advisory.disposition);
    const scan = request.deviceScans?.[0];
    const answer = baselineRequired ? baseline.answer : sanitizeForModel(advisory.answer, 1600);
    return {
      answer,
      ...(scan ? { deviceSnapshot: deviceSnapshotOf(scan, advisory.language) } : {}),
      disposition, severity,
      confirmedFacts: advisory.confirmedFacts.map(fact => sanitizeForModel(fact, 200)),
      hypotheses: advisory.hypotheses.map(item => ({ ...item, statement: sanitizeForModel(item.statement, 200) })),
      followUpQuestion: advisory.clarifyingQuestion ? sanitizeForModel(advisory.clarifyingQuestion, 240) : null,
      recommendedChecks: renderChecks(advisory.readOnlyChecks, advisory.language),
      escalate: target !== null, escalationTarget: target, abstained: disposition === 'ABSTAIN', repairAuthorized: false, citations,
      runtime: {
        provider: this.providerName, model: this.modelName, modelVersion: result.meta.modelVersion ?? null,
        promptVersion: supportPromptVersion, fallback: false, fallbackReason: null, rejectedFields: unsafe ? ['answer:UNSAFE_CONTENT'] : [],
        attempts: result.meta.attempts ?? 0, usage: result.meta.usage ?? null, estimatedCostMicroUsd: result.meta.estimatedCostMicroUsd ?? 0,
        latencyMs: this.now() - started, cached: result.meta.cached ?? false, grounded: citations.length > 0,
        citedArticleVersions: citations.map(({ articleId, version }) => ({ articleId, version })), language: advisory.language,
      },
    };
  }
}

export class GeminiRuntimeOrchestrator extends AdvisoryRuntime {
  public readonly providerName = 'gemini-runtime';
  public readonly state: AIRuntimeStateStore;
  private readonly breakerPolicy: BreakerPolicy;
  private readonly config: AIRuntimeConfig;
  private readonly mocked: boolean;
  private readonly call: ReturnType<typeof createGeminiHttpTransport>;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;
  private readonly log: (event: string, details: Record<string, unknown>) => void;

  constructor(config: AIRuntimeConfig, fallback: DeterministicMockAIOrchestrator, deps: GeminiRuntimeDeps = {}) {
    super(config.model, fallback, deps, { outputTokens: config.maxOutputTokens, promptChars: config.maxInputTokens * 3, strict: config.mode === 'gemini' });
    this.config = config;
    this.mocked = Boolean(deps.fetch);
    this.call = createGeminiHttpTransport(deps.fetch ?? fetch);
    this.sleep = deps.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
    this.random = deps.random ?? Math.random;
    this.log = deps.log ?? (() => {});
    this.state = deps.state ?? new InMemoryAIStateStore();
    this.breakerPolicy = { threshold: config.breakerThreshold, cooldownMs: config.breakerCooldownMs, probeLeaseMs: config.totalDeadlineMs + 5000 };
  }

  breakerState() { return this.state.breakerState(this.providerName, this.breakerPolicy, this.now()); }
  spentMicroUsd() { return this.state.budgetSpent(this.now()); }

  private cost(usage: { inputTokens: number; outputTokens: number }) {
    return Math.ceil((usage.inputTokens * this.config.priceInput + usage.outputTokens * this.config.priceOutput) / 100);
  }

  invalidateKnowledge() { return this.state.invalidateKnowledge(); }

  /** Runs one advisory inference with cache, budget, breaker and bounded retry. Never throws. */
  protected async infer(kind: string, sbuCode: string, payload: string | null, evidence: KnowledgeEvidence[],
    citationsAllowed: Set<string>, caller?: AbortSignal): Promise<Inference> {
    const started = this.now();
    const meta = (extra: Partial<AIRuntimeMetadata> = {}): Partial<AIRuntimeMetadata> => ({
      latencyMs: this.now() - started, ...extra,
    });
    if (this.config.configurationError || (process.env.NODE_ENV === 'test' && !this.mocked)) return { ok: false, reason: 'NOT_CONFIGURED', meta: meta() };
    if (!payload) return { ok: false, reason: 'TOKEN_LIMIT', meta: meta() };
    const key = cacheKey({
      kind, sbuCode, evidenceHash: createHash('sha256').update(payload).digest('hex'),
      knowledgeVersion: knowledgeVersionOf(evidence), promptVersion: supportPromptVersion,
      model: this.config.model, modelVersion: this.config.pinnedVersion,
    });
    const provider = this.providerName;
    const read = this.config.cacheTtlMs > 0 ? await quietly(() => this.state.cacheGet<{ advisory: unknown; meta: Partial<AIRuntimeMetadata> }>(provider, key, this.now()), null, this.log) : null;
    const hit = read?.value;
    const cachedAdvisory = hit && supportAdvisorySchema.safeParse(hit.advisory);
    if (hit && cachedAdvisory?.success) return { ok: true, advisory: cachedAdvisory.data, meta: { ...hit.meta, cached: true, latencyMs: this.now() - started, attempts: 0, estimatedCostMicroUsd: 0 } };
    if (!await quietly(() => this.state.breakerTryAcquire(provider, this.breakerPolicy, this.now()), true, this.log)) return { ok: false, reason: 'CIRCUIT_OPEN', meta: meta() };
    const estimate = this.cost({ inputTokens: this.config.maxInputTokens, outputTokens: this.config.maxOutputTokens });
    const reservation = await quietly(() => this.state.budgetReserve(estimate, this.config.dailyBudgetMicroUsd, this.now()), null, this.log);
    if (!reservation) { await quietly(() => this.state.breakerRelease(provider), undefined, this.log); return { ok: false, reason: 'BUDGET_EXHAUSTED', meta: meta() }; }

    let attempts = 0;
    let last: GeminiResponse | undefined;
    let spent = 0;
    const deadline = started + this.config.totalDeadlineMs;
    try {
      for (;;) {
        attempts++;
        const remaining = deadline - this.now();
        if (remaining <= 0) { last = { failure: 'TIMEOUT', inferenceMs: 0 }; break; }
        last = await this.call({
          model: this.config.model, expectedVersion: this.config.pinnedVersion, payload, key: this.config.apiKey,
          deadlineMs: Math.min(this.config.attemptTimeoutMs, remaining), inputBound: this.config.maxInputTokens,
          outputBound: this.config.maxOutputTokens, caller,
          allowModel: model => /^gemini-[a-z0-9.-]{1,60}$/.test(model),
          validate: output => {
            const parsed = supportAdvisorySchema.safeParse(output);
            if (!parsed.success) return zodIssueFields(parsed.error);
            const unknown = parsed.data.citedEvidence.filter(alias => !citationsAllowed.has(alias));
            return unknown.length ? ['citedEvidence:UNKNOWN_CITATION'] : null;
          },
        });
        if (last.usage) spent += this.cost(last.usage);
        if (!('failure' in last)) break;
        const retryable = transient.has(last.failure) && (last.failure !== 'PROVIDER_ERROR' || last.httpStatus === 503 || last.providerStatus === 'UNAVAILABLE');
        if (!retryable || attempts > this.config.maxRetries || caller?.aborted) break;
        // An overloaded model (503 / UNAVAILABLE) needs a real pause before the next try; 200 ms retries all fail together.
        const overloaded = last.httpStatus === 503 || last.providerStatus === 'UNAVAILABLE';
        const backoff = Math.min(4000, (overloaded ? 1000 : 200) * 2 ** (attempts - 1));
        const delay = Math.max(Math.floor(backoff / 2 + this.random() * backoff / 2), last.retryAfterMs ?? 0);
        if (this.now() + delay >= deadline) break;
        this.log('AI_PROVIDER_RETRY', { attempt: attempts, failure: last.failure, httpStatus: last.httpStatus ?? null, delayMs: delay });
        await this.sleep(delay);
      }
    } finally {
      // After the HTTP call has finished: settle the reservation with the real spend.
      await quietly(() => this.state.budgetSettle(reservation, spent), undefined, this.log);
    }
    const base = meta({
      attempts, modelVersion: last?.modelVersion ?? null, usage: last?.usage ?? null, estimatedCostMicroUsd: spent,
    });
    if (!last || 'failure' in last) {
      const failure = last && 'failure' in last ? last.failure : 'PROVIDER_ERROR';
      await quietly(() => upstream.has(failure) ? this.state.breakerFailure(provider, this.breakerPolicy, this.now()) : this.state.breakerRelease(provider), undefined, this.log);
      this.log('AI_PROVIDER_FALLBACK', {
        failure, attempts, httpStatus: last?.httpStatus ?? null, providerStatus: last?.providerStatus ?? null,
        rejectedFields: last?.rejectedFields ?? [], breaker: await quietly(() => this.breakerState(), 'CLOSED' as BreakerState),
      });
      const reason: AIFailureCode = failure === 'LOCAL_SCHEMA_INVALID' && last?.rejectedFields?.includes('citedEvidence:UNKNOWN_CITATION')
        ? 'UNKNOWN_CITATION' : failure;
      return { ok: false, reason, meta: { ...base, rejectedFields: last?.rejectedFields ?? [] } };
    }
    await quietly(() => this.state.breakerSuccess(provider), undefined, this.log);
    const advisory = supportAdvisorySchema.parse(JSON.parse(last.text));
    if (read) await quietly(() => this.state.cacheSet(provider, key, { advisory, meta: base }, this.now() + this.config.cacheTtlMs, this.config.cacheMaxEntries, read.epoch), undefined, this.log);
    return { ok: true, advisory, meta: { ...base, cached: false } };
  }

}

class LocalInferenceQueue {
  private active = 0;
  private readonly waiting: Array<() => void> = [];

  async run<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    if (this.active >= localMaxConcurrent) {
      if (this.waiting.length >= 8) throw new Error('LOCAL_QUEUE_FULL');
      await new Promise<void>((resolve, reject) => {
        const acquire = () => { signal.removeEventListener('abort', abort); resolve(); };
        const abort = () => {
          const index = this.waiting.indexOf(acquire);
          if (index >= 0) this.waiting.splice(index, 1);
          reject(signal.reason);
        };
        this.waiting.push(acquire);
        signal.addEventListener('abort', abort, { once: true });
      });
    } else this.active++;
    try {
      signal.throwIfAborted();
      return await work();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.active--;
    }
  }
}

const localQueue = new LocalInferenceQueue();

export class LocalLlmRuntimeOrchestrator extends AdvisoryRuntime {
  public readonly providerName = 'local-llm-runtime';
  private readonly local: LocalLlmConfig;
  private readonly transport: ReturnType<typeof localLlmTransport>;
  public readonly state: AIRuntimeStateStore;
  private readonly breakerPolicy: BreakerPolicy;
  private readonly cacheTtlMs: number;
  private readonly cacheMaxEntries: number;
  private readonly log?: (event: string, details: Record<string, unknown>) => void;
  private modelDigest: string | null = null;
  private available = false;
  private probeExpires = 0;
  private probe?: Promise<boolean>;

  constructor(config: AIRuntimeConfig, fallback: DeterministicMockAIOrchestrator, deps: GeminiRuntimeDeps = {}) {
    super(config.local.model, fallback, deps, { outputTokens: localOutputTokens, promptChars: 9000 });
    this.local = config.local;
    this.transport = localLlmTransport(config.local, deps.fetch, deps.onLocalRequest);
    this.state = deps.state ?? new InMemoryAIStateStore();
    this.breakerPolicy = { threshold: config.breakerThreshold, cooldownMs: config.breakerCooldownMs, probeLeaseMs: config.local.timeoutMs + 5000 };
    this.cacheTtlMs = config.cacheTtlMs;
    this.cacheMaxEntries = config.cacheMaxEntries;
    this.log = deps.log;
  }

  invalidateKnowledge() { return this.state.invalidateKnowledge(); }
  breakerState() { return this.state.breakerState(this.providerName, this.breakerPolicy, this.now()); }

  /** Cache read; `epoch` is null when caching is off or the store is unreachable (then nothing is written back). */
  private async cached(key: string) {
    if (this.cacheTtlMs <= 0) return { hit: undefined, epoch: null };
    const read = await quietly(() => this.state.cacheGet<{ advisory: unknown; usage: AIRuntimeMetadata['usage'] }>(this.providerName, key, this.now()), null, this.log);
    const advisory = read?.value && supportAdvisorySchema.safeParse(read.value.advisory);
    return { hit: read?.value && advisory?.success ? { advisory: advisory.data, usage: read.value.usage } : undefined, epoch: read?.epoch ?? null };
  }

  localModelAvailable() { return this.available; }

  async checkLocalModel(): Promise<boolean> {
    if (this.probe) return this.probe;
    if (this.now() < this.probeExpires) return this.available;
    this.probe = this.transport.probe().then(({ available, digest }) => {
      // Cache keys carry the model digest, so a changed model never reuses an old answer on any replica.
      this.available = available;
      this.modelDigest = digest;
      this.probeExpires = this.now() + 5000;
      return available;
    }).finally(() => { this.probe = undefined; });
    return this.probe;
  }

  protected async infer(kind: string, sbuCode: string, payload: string | null, evidence: KnowledgeEvidence[],
    citationsAllowed: Set<string>, caller?: AbortSignal): Promise<Inference> {
    const started = this.now();
    const meta = (extra: Partial<AIRuntimeMetadata> = {}) => ({
      latencyMs: this.now() - started, estimatedCostMicroUsd: 0, ...extra,
    });
    const fallback = (reason: AIFailureCode, extra?: Partial<AIRuntimeMetadata>): Inference => ({ ok: false, reason, meta: meta(extra) });
    if (caller?.aborted) return fallback('CANCELLED');
    if (!payload) return fallback('TOKEN_LIMIT');
    const { contents } = JSON.parse(payload) as { contents: [{ parts: [{ text: string }] }] };
    const modelVersion = this.modelDigest;
    const key = cacheKey({
      kind, sbuCode, evidenceHash: createHash('sha256').update(payload).digest('hex'),
      knowledgeVersion: knowledgeVersionOf(evidence), promptVersion: supportPromptVersion,
      model: this.modelName, modelVersion: modelVersion ?? '',
    });
    const { hit } = await this.cached(key);
    if (hit) return { ok: true, advisory: hit.advisory, meta: meta({ usage: hit.usage, modelVersion, cached: true, attempts: 0 }) };
    const deadline = AbortSignal.timeout(this.local.timeoutMs);
    const signal = caller ? AbortSignal.any([caller, deadline]) : deadline;
    try {
      return await localQueue.run(signal, async () => {
        const { hit: queuedHit, epoch } = await this.cached(key);
        if (queuedHit) return { ok: true, advisory: queuedHit.advisory, meta: meta({ usage: queuedHit.usage, modelVersion, cached: true, attempts: 0 }) };
        const provider = this.providerName;
        if (!await quietly(() => this.state.breakerTryAcquire(provider, this.breakerPolicy, this.now()), true, this.log)) return fallback('CIRCUIT_OPEN');
        const result = await this.transport.chat(contents[0].parts[0].text, signal);
        if ('failure' in result) {
          if (result.failure === 'NETWORK_ERROR' || result.failure === 'UNAVAILABLE' || result.failure === 'PROVIDER_ERROR' || deadline.aborted) {
            await quietly(() => this.state.breakerFailure(provider, this.breakerPolicy, this.now()), undefined, this.log);
            this.available = false;
            this.probeExpires = 0;
          } else await quietly(() => this.state.breakerRelease(provider), undefined, this.log);
          const reason = caller?.aborted ? 'CANCELLED' : deadline.aborted ? 'TIMEOUT' : result.failure;
          return fallback(reason, { attempts: result.failure === 'NOT_CONFIGURED' ? 0 : 1, rejectedFields: result.rejectedFields ?? [] });
        }
        if (result.advisory.citedEvidence.some(alias => !citationsAllowed.has(alias))) {
          await quietly(() => this.state.breakerRelease(provider), undefined, this.log);
          return fallback('UNKNOWN_CITATION', { attempts: 1, rejectedFields: ['citedEvidence:UNKNOWN_CITATION'] });
        }
        await quietly(() => this.state.breakerSuccess(provider), undefined, this.log);
        if (modelVersion === this.modelDigest && epoch !== null) {
          await quietly(() => this.state.cacheSet(provider, key, { advisory: result.advisory, usage: result.usage }, this.now() + this.cacheTtlMs, this.cacheMaxEntries, epoch), undefined, this.log);
        }
        return { ok: true, advisory: result.advisory, meta: meta({ usage: result.usage, modelVersion, attempts: 1, cached: false }) };
      });
    } catch {
      return fallback(caller?.aborted ? 'CANCELLED' : deadline.aborted ? 'TIMEOUT' : 'UNAVAILABLE');
    }
  }
}

/** Enforces grounding: self-help without a citation is not presented as grounded guidance. */
export function groundAdvisory(advisory: SupportAdvisory, evidence: KnowledgeEvidence[]): SupportAdvisory {
  const known = new Set(evidence.map(item => item.alias));
  const cited = advisory.citedEvidence.filter(alias => known.has(alias));
  if (advisory.disposition === 'SELF_HELP' && cited.length === 0) {
    return { ...advisory, citedEvidence: [], disposition: advisory.readOnlyChecks.length ? 'READ_ONLY_CHECKS'
      : advisory.clarifyingQuestion ? 'NEEDS_CLARIFICATION' : 'ESCALATE_IT' };
  }
  return { ...advisory, citedEvidence: cited };
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------
export function createAIOrchestrator(config: AIRuntimeConfig = readAIRuntimeConfig(),
  deterministic = new DeterministicMockAIOrchestrator(), deps: GeminiRuntimeDeps = {}): RuntimeAIOrchestrator {
  if (config.mode === 'deterministic') return deterministic;
  deps = { ...deps, state: deps.state ?? new InMemoryAIStateStore() };
  if (!usesLocalLlm(config.mode)) return new GeminiRuntimeOrchestrator(config, deterministic, deps);
  const local = new LocalLlmRuntimeOrchestrator(config, deterministic, deps);
  if (config.mode === 'local-with-fallback') return local;
  const gemini = new GeminiRuntimeOrchestrator(config, deterministic, deps);
  const [first, second] = config.mode === 'local-then-gemini' ? [local, gemini] : [gemini, local];
  const hybridSignal = (caller?: AbortSignal) => {
    const deadline = AbortSignal.timeout(40000);
    return caller ? AbortSignal.any([caller, deadline]) : deadline;
  };
  const combined = <T extends { runtime: AIRuntimeMetadata }>(firstOutcome: T, secondOutcome: T): T => ({
    ...secondOutcome, runtime: { ...secondOutcome.runtime,
      latencyMs: firstOutcome.runtime.latencyMs + secondOutcome.runtime.latencyMs,
      attempts: firstOutcome.runtime.attempts + secondOutcome.runtime.attempts,
      estimatedCostMicroUsd: (firstOutcome.runtime.estimatedCostMicroUsd ?? 0) + (secondOutcome.runtime.estimatedCostMicroUsd ?? 0),
    },
  });
  const shouldTrySecond = (runtime: AIRuntimeMetadata, signal?: AbortSignal) => runtime.fallback && !signal?.aborted &&
    runtime.fallbackReason !== 'POLICY_SHORT_CIRCUIT' && runtime.fallbackReason !== 'CANCELLED';
  return {
    providerName: first.providerName, modelName: first.modelName, external: true,
    checkLocalModel: () => local.checkLocalModel(),
    localModelAvailable: () => local.localModelAvailable(),
    invalidateKnowledge: () => deps.state!.invalidateKnowledge(),
    async triage(request, signal) {
      const bounded = hybridSignal(signal);
      const outcome = await first.triage(request, bounded);
      return shouldTrySecond(outcome.runtime, bounded) ? combined(outcome, await second.triage(request, bounded)) : outcome;
    },
    async converse(request, signal) {
      const bounded = hybridSignal(signal);
      const outcome = await first.converse(request, bounded);
      return shouldTrySecond(outcome.runtime, bounded) ? combined(outcome, await second.converse(request, bounded)) : outcome;
    },
  };
}

export function newAIRequestId() { return `ai-${randomUUID()}`; }

export const readOnlyCheckCatalog = readOnlyChecks;
export type { SupportLanguage };

/** Reply language for a provider: local models answer romanized Bangla in English (or Bangla script for a Bangla UI). */
export function replyLanguageFor(provider: string, detected: SupportLanguage, uiLanguage?: 'en' | 'bn'): SupportLanguage {
  return provider === 'local-llm-runtime' && detected === 'banglish' ? uiLanguage ?? 'en' : detected;
}
