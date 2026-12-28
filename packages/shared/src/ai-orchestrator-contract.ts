import type { DeviceRootCauseSnapshot } from './root-cause-telemetry.ts';
/**
 * Runtime AI orchestration contract (v2).
 *
 * The model is an advisor only. It never emits runbook, tool or command identifiers:
 * it returns a support disposition, wording, facts/hypotheses, ONE clarifying question,
 * guidance-only read-only check aliases and citation aliases (K1..K5) that the server
 * resolves against business-unit-scoped evidence it supplied itself. Every policy and
 * repair decision remains with the deterministic policy engine.
 */
import { z } from 'zod';
import { modelCategories } from './model-provider-contract.ts';
import { redactSensitiveData, type KnowledgeArticle } from './index.ts';

export const supportLanguages = ['en', 'bn', 'banglish'] as const;
export type SupportLanguage = typeof supportLanguages[number];

export const supportDispositions = [
  'SELF_HELP', 'READ_ONLY_CHECKS', 'NEEDS_CLARIFICATION', 'ESCALATE_IT', 'ESCALATE_CTO', 'ABSTAIN',
] as const;
export type SupportDisposition = typeof supportDispositions[number];

/**
 * Guidance-only checks a person can do (or an agent may already have measured).
 * These are NOT runbooks: they never map to a terminal command or a repair.
 */
export const readOnlyChecks = {
  CHECK_NETWORK_LINK: { en: 'Confirm Wi-Fi or the network cable is connected and other sites load.', bn: 'Wi-Fi বা নেটওয়ার্ক কেবল যুক্ত আছে কি না এবং অন্য ওয়েবসাইট খোলে কি না দেখুন।' },
  CHECK_DNS_RESOLUTION: { en: 'Note whether websites fail by name but other apps still connect.', bn: 'ওয়েবসাইটের নাম দিয়ে খুলছে না কিন্তু অন্য অ্যাপ চলছে কি না লক্ষ করুন।' },
  CHECK_VPN_STATUS: { en: 'Check whether the VPN client shows Connected.', bn: 'VPN অ্যাপে Connected দেখাচ্ছে কি না দেখুন।' },
  RESTART_APPLICATION: { en: 'Close the application completely, wait 10 seconds and open it again.', bn: 'অ্যাপটি পুরোপুরি বন্ধ করে ১০ সেকেন্ড পর আবার খুলুন।' },
  CHECK_OUTLOOK_PROFILE: { en: 'In Outlook, open File > Account Settings and note any account error shown.', bn: 'Outlook-এ File > Account Settings খুলে কোনো ত্রুটি দেখাচ্ছে কি না লিখে রাখুন।' },
  CHECK_PRINTER_QUEUE: { en: 'Open the printer queue and note whether jobs are stuck or show an error.', bn: 'প্রিন্টারের কিউ খুলে কাজ আটকে আছে বা ত্রুটি দেখাচ্ছে কি না দেখুন।' },
  CHECK_DISK_SPACE: { en: 'Check how much free space the main drive shows.', bn: 'মূল ড্রাইভে কতটা জায়গা খালি আছে দেখুন।' },
  CAPTURE_ERROR_MESSAGE: { en: 'Write down the exact error message and when it started.', bn: 'ঠিক কোন ত্রুটি বার্তা দেখাচ্ছে এবং কখন শুরু হয়েছে লিখে রাখুন।' },
} as const;
export type ReadOnlyCheckId = keyof typeof readOnlyChecks;
export const readOnlyCheckIds = Object.keys(readOnlyChecks) as [ReadOnlyCheckId, ...ReadOnlyCheckId[]];

const severity = z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);
const line = (max: number) => z.string().trim().min(1).max(max);

/** Local authority for model output. Provider-side schema is only a hint. */
export const supportAdvisorySchema = z.strictObject({
  category: z.enum(modelCategories).nullable(),
  severity,
  disposition: z.enum(supportDispositions),
  language: z.enum(supportLanguages),
  answer: line(1200),
  confirmedFacts: z.array(line(200)).max(5),
  hypotheses: z.array(z.strictObject({ statement: line(200), likelihood: z.enum(['LOW', 'MEDIUM', 'HIGH']) })).max(3),
  clarifyingQuestion: line(240).nullable(),
  readOnlyChecks: z.array(z.enum(readOnlyCheckIds)).max(3),
  citedEvidence: z.array(z.string().regex(/^K[1-5]$/)).max(5),
  confidence: z.number().min(0).max(1),
}).superRefine((value, ctx) => {
  if (value.disposition === 'NEEDS_CLARIFICATION' && !value.clarifyingQuestion) {
    ctx.addIssue({ code: 'custom', path: ['clarifyingQuestion'], message: 'CLARIFICATION_REQUIRED' });
  }
  // One focused question at a time.
  if (value.clarifyingQuestion && (value.clarifyingQuestion.match(/[?？]/g) ?? []).length > 1) {
    ctx.addIssue({ code: 'custom', path: ['clarifyingQuestion'], message: 'MULTIPLE_QUESTIONS' });
  }
  if (value.disposition === 'ABSTAIN' && value.citedEvidence.length) {
    ctx.addIssue({ code: 'custom', path: ['citedEvidence'], message: 'ABSTENTION_WITH_CITATION' });
  }
  if (new Set(value.citedEvidence).size !== value.citedEvidence.length) {
    ctx.addIssue({ code: 'custom', path: ['citedEvidence'], message: 'DUPLICATE_CITATION' });
  }
});
export type SupportAdvisory = z.infer<typeof supportAdvisorySchema>;

/** JSON-Schema subset sent to the provider. Flat enums, no object branching. */
export const supportAdvisoryProviderSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['category', 'severity', 'disposition', 'language', 'answer', 'confirmedFacts', 'hypotheses',
    'clarifyingQuestion', 'readOnlyChecks', 'citedEvidence', 'confidence'],
  properties: {
    category: { type: ['string', 'null'], enum: [...modelCategories, null] },
    severity: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] },
    disposition: { type: 'string', enum: [...supportDispositions] },
    language: { type: 'string', enum: [...supportLanguages] },
    answer: { type: 'string' },
    confirmedFacts: { type: 'array', maxItems: 5, items: { type: 'string' } },
    hypotheses: {
      type: 'array', maxItems: 3,
      items: { type: 'object', additionalProperties: false, required: ['statement', 'likelihood'],
        properties: { statement: { type: 'string' }, likelihood: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH'] } } },
    },
    clarifyingQuestion: { type: ['string', 'null'] },
    readOnlyChecks: { type: 'array', maxItems: 3, items: { type: 'string', enum: [...readOnlyCheckIds] } },
    citedEvidence: { type: 'array', maxItems: 5, items: { type: 'string', enum: ['K1', 'K2', 'K3', 'K4', 'K5'] } },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
  },
} as const;

/** A Tier 1 drawer shown with an earlier AIIT turn (title + plain lines), so a follow-up is answered consistently with it. */
export interface PriorDiagnosticReport { title: string; text: string }
export interface ConversationTurn { role: 'user' | 'assistant'; text: string; report?: PriorDiagnosticReport }

/** One retrieved passage, already filtered to the requester's business unit. */
export interface KnowledgeEvidence {
  alias: string;          // K1..K5, the only handle the model sees
  articleId: string;
  slug: string;
  version: string;
  title: string;
  excerpt: string;
  score: number;
}
export interface Citation { articleId: string; version: string; title: string; excerpt: string }

/** Server-measured endpoint evidence (sealed/verified jobs only). Flat, small values. */
export interface EndpointDiagnosticEvidence {
  source: string;
  observedAt: string;
  facts: Record<string, string | number | boolean | null>;
}

export type KnowledgeArticleLike = KnowledgeArticle;

export interface TicketTriageRequest {
  requestId: string;
  title: string;
  description: string;
  categorySlug: string;
  sbuCode: string;
  /** Legacy knowledge base input for the deterministic policy baseline. */
  knowledgeBase: KnowledgeArticleLike[];
  evidence: KnowledgeEvidence[];
  diagnostics?: EndpointDiagnosticEvidence[];
}

export interface ConversationRequest {
  requestId: string;
  sbuCode: string;
  message: string;
  history: ConversationTurn[];
  /** Server-originated only. No identifiers, addresses or paths. */
  deviceScans?: DeviceRootCauseSnapshot[];
  categoryHint?: string | null;
  evidence: KnowledgeEvidence[];
  diagnostics?: EndpointDiagnosticEvidence[];
  /** The employee's app language, used to answer romanized Bangla in a clear script on small local models. */
  uiLanguage?: 'en' | 'bn';
  /** Tier 1 reports shown earlier in this conversation (newest last, at most 2), kept even when AIIT turns are dropped. */
  priorDiagnostics?: PriorDiagnosticReport[];
}

export const aiFailureCodes = [
  'TIMEOUT', 'CANCELLED', 'AUTHENTICATION', 'BILLING', 'QUOTA', 'UNAVAILABLE', 'INVALID_OUTPUT', 'INVALID_REQUEST',
  'PROVIDER_ERROR', 'NETWORK_ERROR', 'LOCAL_SCHEMA_INVALID', 'RESPONSE_TOO_LARGE', 'MODEL_VERSION_MISMATCH',
  'TOKEN_LIMIT', 'USAGE_MISSING', 'CIRCUIT_OPEN', 'BUDGET_EXHAUSTED', 'NOT_CONFIGURED', 'POLICY_SHORT_CIRCUIT',
  'UNKNOWN_CITATION', 'PREFLIGHT_UNAVAILABLE', 'SCOPE_CHANGED',
] as const;
export type AIFailureCode = typeof aiFailureCodes[number];

/** Recorded on tickets, AI logs and audit entries. Never contains model text or keys. */
export interface AIRuntimeMetadata {
  provider: string;
  model: string;
  modelVersion: string | null;
  promptVersion: string;
  fallback: boolean;
  fallbackReason: AIFailureCode | null;
  /** Structure-only diagnostic of a rejected output: issue paths and codes, never values. */
  rejectedFields: string[];
  attempts: number;
  usage: { inputTokens: number; outputTokens: number } | null;
  estimatedCostMicroUsd: number | null;
  latencyMs: number;
  cached: boolean;
  grounded: boolean;
  citedArticleVersions: Array<{ articleId: string; version: string }>;
  language: SupportLanguage;
}

/** Structural decision shape shared with connectors' AIOrchestrationResult. */
export interface TriageDecisionShape {
  provider: string;
  modelName: string;
  redactedPrompt: string;
  classification: string;
  recommendedSeverity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  confidence: number;
  proposedTool: string | null;
  policyDecision: 'ALLOWED_LOW_RISK' | 'REQUIRES_HUMAN_APPROVAL' | 'BLOCKED_BY_POLICY' | 'ESCALATE_TO_IT';
  dryRun: boolean;
  toolOutput: Record<string, unknown> | null;
  suggestedResponse: string;
  matchedArticles: Array<{ slug: string; title: string }>;
  canAutoResolve: boolean;
  escalateToIT: boolean;
  escalationReason?: string;
}

export interface TriageOutcome<D extends TriageDecisionShape = TriageDecisionShape> {
  decision: D;
  advisory: SupportAdvisory | null;
  citations: Citation[];
  followUpQuestion: string | null;
  runtime: AIRuntimeMetadata;
}

export interface ConversationOutcome {
  answer: string;
  disposition: SupportDisposition;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  confirmedFacts: string[];
  hypotheses: Array<{ statement: string; likelihood: 'LOW' | 'MEDIUM' | 'HIGH' }>;
  followUpQuestion: string | null;
  recommendedChecks: Array<{ id: ReadOnlyCheckId; instruction: string }>;
  escalate: boolean;
  escalationTarget: 'IT' | 'CTO' | null;
  abstained: boolean;
  /** Always false: advice never authorizes a repair, runbook or command. */
  repairAuthorized: false;
  citations: Citation[];
  runtime: AIRuntimeMetadata;
  /** The signed device sample behind the answer, shown collapsed under it (never part of answer). */
  deviceSnapshot?: DeviceSnapshot | null;
}

export interface DeviceSnapshot { sampledAt: string; ageSeconds: number; text: string }

export interface AIOrchestrator<D extends TriageDecisionShape = TriageDecisionShape> {
  readonly providerName: string;
  readonly modelName: string;
  /** True when inference leaves the process and must run outside DB transactions. */
  readonly external: boolean;
  triage(request: TicketTriageRequest, signal?: AbortSignal): Promise<TriageOutcome<D>>;
  converse(request: ConversationRequest, signal?: AbortSignal): Promise<ConversationOutcome>;
}

// ---------------------------------------------------------------------------
// Language detection (English / Bangla script / romanized "Banglish")
// ---------------------------------------------------------------------------
const banglishMarkers = new Set([
  'ami', 'amar', 'amake', 'apni', 'apnar', 'kaj', 'korche', 'korchena', 'korteche', 'hocche', 'hochhe', 'hoche',
  'hoy', 'hoyna', 'hoina', 'na', 'nai', 'nei', 'ki', 'keno', 'kivabe', 'jacche', 'jacchena', 'asche', 'aschena',
  'parchi', 'parchina', 'parina', 'pari', 'bhai', 'vai', 'apu', 'ekhon', 'shob', 'sob', 'onek', 'khub', 'ache',
  'chilo', 'bondho', 'bondo', 'kharap', 'dhire', 'slow', 'bhule', 'gechi', 'gelo', 'dekhay', 'dekhacche', 'dorkar',
  'lagbe', 'theke', 'kintu', 'abar', 'ar', 'eta', 'oita', 'kono', 'kichu', 'hobe', 'korbo', 'korte', 'dite',
  'ase', 'achhe', 'acche', 'koto', 'kotota', 'tuku', 'baki', 'er', 'hoise', 'hoyeche', 'hoye', 'jay', 'jayna', 'kore',
  'kemne', 'kothay', 'amra', 'amader', 'apnake', 'tumi', 'tomar', 'paitesi', 'pacchi', 'pacchina', 'chole', 'cholche', 'cholchena',
  // Everyday Banglish that small models write in replies ("Storage shesh hole computer slow hoy").
  'shesh', 'pore', 'jemon', 'purono', 'shoriye', 'paren', 'parben', 'dekhun', 'khulun', 'koren', 'korun', 'bolun', 'lage',
  'thake', 'kaje', 'tai', 'jodi', 'hole', 'tahole', 'diye', 'din', 'nin', 'kina', 'ekta', 'ektu', 'shudhu', 'abong',
]);
const strongBanglish = new Set(['korche', 'korchena', 'hocche', 'hochhe', 'jacche', 'jacchena', 'asche', 'aschena',
  'parchi', 'parchina', 'parina', 'bhule', 'gechi', 'kharap', 'bondho', 'dekhacche', 'lagbe', 'dorkar', 'amar', 'ami', 'keno',
  'koto', 'baki', 'hoise', 'hoyeche', 'cholche', 'cholchena', 'pacchi', 'pacchina', 'kivabe', 'kothay',
  // Unambiguous verb forms and Bangla-only words. English look-alikes ("ache", "pore", "hoy", "lage") stay weak markers only.
  'shesh', 'jemon', 'purono', 'shoriye', 'paren', 'parben', 'dekhun', 'khulun', 'koren', 'korun', 'bolun', 'thake', 'kaje',
  'onek', 'kono', 'tahole', 'kina', 'shudhu']);

export function detectSupportLanguage(text: string): SupportLanguage {
  const bengali = (text.match(/[\u0980-\u09FF]/g) ?? []).length;
  const letters = (text.match(/\p{L}/gu) ?? []).length || 1;
  if (bengali / letters >= 0.3) return 'bn';
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  const hits = words.filter(word => banglishMarkers.has(word)).length;
  const strong = words.some(word => strongBanglish.has(word));
  return strong && hits >= 2 ? 'banglish' : 'en';
}

// ---------------------------------------------------------------------------
// Credential redaction before any outbound model call or persisted AI draft/log
// ---------------------------------------------------------------------------
const credentialPatterns: Array<[RegExp, string]> = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[REDACTED_PRIVATE_KEY]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_TOKEN]'],
  [/\bAIza[0-9A-Za-z_-]{30,}\b/g, '[REDACTED_API_KEY]'],
  [/\b(?:sk|rk|pk)-(?:live-|test-|proj-|ant-)?[A-Za-z0-9_-]{16,}\b/g, '[REDACTED_API_KEY]'],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, '[REDACTED_API_KEY]'],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}\b/g, '[REDACTED_API_KEY]'],
  [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, '[REDACTED_API_KEY]'],
  [/([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]+@/gi, '$1[REDACTED_SECRET]@'],
  [/\b(password|passwd|pwd|passcode|secret|token|api[_ -]?key|client[_ -]?secret)\s*[:=]\s*(\S+)/gi, '$1=[REDACTED_SECRET]'],
  [/\b(password|passwd|pwd|pass|passcode|pin|secret|token|api[_ -]?key|client[_ -]?secret)(\s+(?:is|was)\s+)(?!(?:not|expired|wrong|incorrect|locked|working|correct|invalid|reset|changed|blocked|empty|too|still|the|my|a|an)\b)(\S+)/gi, '$1$2[REDACTED_SECRET]'],
  [/\b(otp|one[- ]time (?:code|password)|verification code|2fa code|mfa code)(\s*(?:is|was|=|:)?\s*)(\d{4,8})\b/gi, '$1$2[REDACTED_OTP]'],
  [/(পাসওয়ার্ড|পাসওয়ার্ড|ওটিপি|পিন)(\s*(?:হলো|হল|:|=)\s*)(\S+)/g, '$1$2[REDACTED_SECRET]'],
  [/\b(password|pass|otp)(\s+(?:holo|hocche|dilam|ta|ti)\s+)(\S+)/gi, '$1$2[REDACTED_SECRET]'],
];

export function redactCredentials(input: string): string {
  let text = redactSensitiveData(input);
  for (const [pattern, replacement] of credentialPatterns) text = text.replace(pattern, replacement);
  return text;
}

/** Removes control, bidi and zero-width characters that can hide instructions. */
export function stripHiddenCharacters(input: string): string {
  return input.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g, '');
}

export function sanitizeForModel(input: string, limit: number): string {
  return redactCredentials(stripHiddenCharacters(input)).slice(0, limit);
}

/** Bounds and sanitizes client-supplied conversation history (untrusted). */
export const conversationTurnSchema = z.strictObject({
  role: z.enum(['user', 'assistant']),
  text: z.string().trim().min(1).max(2000),
  /** The Tier 1 drawer shown with an AIIT turn (ignored on employee turns). Untrusted like all history. */
  report: z.strictObject({ title: z.string().trim().max(160), text: z.string().trim().min(1).max(1600) }).optional(),
});
/** A clickable reply under an AIIT answer: `label` is the button, `prompt` the message it sends. */
export interface QuickChoice { label: string; prompt: string }

export const conversationRequestBodySchema = z.strictObject({
  // One digit is enough to pick from a numbered list ("2"); anything else needs two characters.
  message: z.string().trim().max(2000).refine(text => text.length >= 2 || /^[1-9১-৯]$/.test(text), 'Message is too short'),
  history: z.array(conversationTurnSchema).max(12).default([]),
  categoryHint: z.enum(modelCategories).nullable().optional(),
  ticketId: z.string().max(128).regex(/^[A-Za-z0-9._:-]+$/).optional(),
  /** The language the employee's app is set to; only used to pick the reply script for romanized Bangla input. */
  uiLanguage: z.enum(['en', 'bn']).optional(),
});
