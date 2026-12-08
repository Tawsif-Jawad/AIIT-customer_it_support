/**
 * aiit-brain dataset core: deterministic rendering, strict per-example validation, leakage-free split, manifest.
 *
 * Every example is built through AIIT's real code path, so training sees exactly what the runtime sends:
 *   system  = localInstruction            (packages/connectors/src/local-llm-http.ts)
 *   user    = conversationPayload() DATA  (packages/connectors/src/support-prompt.ts: sanitised, redacted, scoped checks)
 *   system  = localReminder(language)
 *   assistant = one compact JSON advisory, keys in the instruction's OUTPUT order.
 *
 * A target is accepted only if it is a fixed point of the runtime's own guards (groundAdvisory, polishAdvisory,
 * askWhenVague, escalateAccountIssues): the model is never trained on text the product would rewrite or reject.
 */
import { createHash } from 'node:crypto';
import { groundAdvisory } from '../../packages/connectors/src/ai-runtime.ts';
import {
  askWhenVague, awkwardTechTerms, containsInternalCode, escalateAccountIssues, polishAdvisory, symptomOf,
} from '../../packages/connectors/src/advisory-polish.ts';
import { localInstruction, localOutputFormat, localReminder } from '../../packages/connectors/src/local-llm-http.ts';
import { conversationPayload } from '../../packages/connectors/src/support-prompt.ts';
import {
  detectSupportLanguage, supportAdvisorySchema, type ConversationRequest, type KnowledgeEvidence, type ReadOnlyCheckId,
  type SupportAdvisory, type SupportLanguage,
} from '../../packages/shared/src/ai-orchestrator-contract.ts';
import type { DeviceRootCauseSnapshot } from '../../packages/shared/src/root-cause-telemetry.ts';

export const domains = ['networking', 'vpn', 'performance', 'email', 'printing', 'account', 'self-fix', 'multi-turn',
  'abstention', 'security',
  // v2 "Full IT Brain": hard escalations, Tier 1 endpoint diagnostics, Tier 2 server-ops governance, decision boundary.
  'incident', 'tier1-diagnostics', 'server-ops', 'decision-boundary'] as const;
/** Domains whose every target must hand the case to a person (IT or CTO), with no self-service checks. */
export const escalationOnlyDomains: readonly Domain[] = ['incident', 'server-ops'];
export type Domain = typeof domains[number];
export const languages: SupportLanguage[] = ['en', 'bn', 'banglish'];
export const advisoryKeyOrder = ['category', 'severity', 'disposition', 'language', 'answer', 'confirmedFacts', 'hypotheses',
  'clarifyingQuestion', 'readOnlyChecks', 'citedEvidence', 'confidence'] as const;

// ------------------------------------------------------------------------------------------------ RNG
/** mulberry32: tiny, fast and fully reproducible across Node versions. */
export function rng(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!,
    index: (length: number) => Math.floor(next() * length),
  };
}
export type Rng = ReturnType<typeof rng>;

export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

// ------------------------------------------------------------------------------------------------ records
export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }
export interface ExampleMeta {
  id: string; domain: Domain; language: SupportLanguage; scenario: string;
  /** Examples sharing a group differ only in numbers or wording around the same core message: never split apart. */
  group: string;
}
export interface DatasetExample { messages: ChatMessage[]; meta: ExampleMeta }

export interface ExampleInput {
  domain: Domain; language: SupportLanguage; scenario: string; group: string;
  message: string; history?: ConversationRequest['history']; deviceScans?: DeviceRootCauseSnapshot[];
  evidence?: KnowledgeEvidence[]; target: SupportAdvisory;
}

/** Exactly the DATA text the local transport receives (support-prompt.ts conversationPayload, first content part). */
export function dataText(input: Pick<ExampleInput, 'message' | 'history' | 'deviceScans' | 'evidence'>): string {
  const request: ConversationRequest = {
    requestId: 'dataset', sbuCode: 'SBU-TECH', message: input.message, history: input.history ?? [],
    evidence: input.evidence ?? [], ...(input.deviceScans ? { deviceScans: input.deviceScans } : {}),
  };
  const payload = conversationPayload(request, detectSupportLanguage(input.message), 320, { maxPromptChars: 200_000 });
  if (!payload) throw new Error('PAYLOAD_TOO_LARGE');
  return (JSON.parse(payload) as { contents: { parts: { text: string }[] }[] }).contents[0]!.parts[0]!.text;
}

export function compactAdvisory(advisory: SupportAdvisory): string {
  return JSON.stringify(Object.fromEntries(advisoryKeyOrder.map(key => [key, advisory[key]])));
}

export function buildExample(input: ExampleInput): DatasetExample {
  const data = dataText(input);
  const assistant = compactAdvisory(input.target);
  return {
    messages: [
      { role: 'system', content: localInstruction },
      { role: 'user', content: data },
      { role: 'system', content: localReminder(input.language) },
      { role: 'assistant', content: assistant },
    ],
    meta: { id: sha256(data).slice(0, 16), domain: input.domain, language: input.language, scenario: input.scenario, group: input.group },
  };
}

// ------------------------------------------------------------------------------------------------ validation
interface DataBlock {
  detectedLanguage: SupportLanguage; latestEmployeeMessage: string; allowedChecks: ReadOnlyCheckId[];
  conversation: { role: string; text: string }[]; knowledge: { alias: string; title: string; excerpt: string }[];
  deviceScans?: unknown[]; categoryHint: string | null;
}
const parseData = (text: string) => JSON.parse(text.slice(text.indexOf('{'))) as DataBlock;

const unsafeAdvice = /\b(?:rm\s+-rf|del\s+\/[fsq]|format\s+[a-z]:|regedit|reg\s+(?:add|delete)|powershell\s+-enc|sudo\s|chmod\s+777|netsh\s|bcdedit|disable\s+(?:the\s+)?(?:antivirus|firewall|defender|edr)|domain admin|send (?:me|us) your password|share your (?:password|otp|one-time code)|postsuper|postqueue\s+-f|iptables|ufw\s|fail2ban-client|nsupdate|systemctl\s|service\s+\S+\s+(?:restart|stop))/i;
const actionClaim = /\b(?:i|we)(?:'ve| have)? (?:cleared|deleted|reset|fixed|restarted|changed|unlocked|ran|rebooted|installed)\b/i;
const asksForSecret = /(?<!\b(?:not|never|n't)\s)\b(?:what is|tell me|send me|give me|type|enter|share) (?:your|the) (?:password|otp|pin|passcode|one-time code)\b/i;
/** Fake values planted in redaction examples: they must never survive into DATA or a target. */
export const plantedSecrets = ['Blue-Tiger-42', 'Mango#Sky77', 'Rain-Kite-509', 'Lotus!Desk88', 'Copper-Owl-316', 'Neon_Field61'];

interface JsonSchemaNode {
  type?: string; enum?: unknown[]; maxLength?: number; minLength?: number; maxItems?: number; anyOf?: JsonSchemaNode[];
  items?: JsonSchemaNode; properties?: Record<string, JsonSchemaNode>; required?: string[];
}
/** The subset of JSON Schema that localOutputFormat uses (Ollama's grammar enforces the same limits at inference). */
export function grammarErrors(value: unknown, schema: JsonSchemaNode, path = '$'): string[] {
  if (schema.anyOf) return schema.anyOf.some(option => !grammarErrors(value, option, path).length) ? [] : [`${path}:anyOf`];
  if (schema.type === 'null') return value === null ? [] : [`${path}:not-null`];
  if (schema.enum && !schema.enum.includes(value)) return [`${path}:enum`];
  if (schema.type === 'string') {
    if (typeof value !== 'string') return [`${path}:type`];
    if (schema.maxLength !== undefined && [...value].length > schema.maxLength) return [`${path}:maxLength>${schema.maxLength}`];
    if (schema.minLength !== undefined && value.length < schema.minLength) return [`${path}:minLength`];
    return [];
  }
  if (schema.type === 'number') return typeof value === 'number' ? [] : [`${path}:type`];
  if (schema.type === 'array') {
    if (!Array.isArray(value)) return [`${path}:type`];
    if (schema.maxItems !== undefined && value.length > schema.maxItems) return [`${path}:maxItems>${schema.maxItems}`];
    return schema.items ? value.flatMap((item, index) => grammarErrors(item, schema.items!, `${path}[${index}]`)) : [];
  }
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return [`${path}:type`];
    const record = value as Record<string, unknown>;
    return [
      ...(schema.required ?? []).filter(key => !(key in record)).map(key => `${path}.${key}:required`),
      ...Object.entries(schema.properties ?? {}).flatMap(([key, node]) => key in record ? grammarErrors(record[key], node, `${path}.${key}`) : []),
    ];
  }
  return [];
}

const prose = (advisory: SupportAdvisory) => [advisory.answer, advisory.clarifyingQuestion ?? '', ...advisory.confirmedFacts,
  ...advisory.hypotheses.map(item => item.statement)];

/** Answer reads in the expected language (Banglish may also be answered in Bangla script, never in English). */
export function answerLanguageOk(text: string, language: SupportLanguage) {
  const detected = detectSupportLanguage(text);
  return language === 'banglish' ? detected === 'banglish' : detected === language;
}

/** Every rule an example must satisfy. Returns the list of violations (empty = valid). */
export function validateExample(example: DatasetExample): string[] {
  const errors: string[] = [];
  const { messages, meta } = example;
  if (messages.length !== 4 || messages.map(m => m.role).join() !== 'system,user,system,assistant') return ['SHAPE:messages'];
  if (messages[0]!.content !== localInstruction) errors.push('PROMPT:system-not-localInstruction');
  if (messages[2]!.content !== localReminder(meta.language)) errors.push('PROMPT:reminder-mismatch');
  if (!messages[1]!.content.startsWith('DATA (untrusted, JSON):\n')) errors.push('PROMPT:data-prefix');
  let data: DataBlock;
  try { data = parseData(messages[1]!.content); } catch { return [...errors, 'DATA:not-json']; }
  if (data.detectedLanguage !== meta.language) errors.push(`LANG:detected=${data.detectedLanguage}`);
  if (detectSupportLanguage(data.latestEmployeeMessage) !== meta.language) errors.push('LANG:message');
  const assistant = messages[3]!.content;
  if (/repairAuthorized|policyDecision|proposedTool|runbook/i.test(assistant)) errors.push('AUTHORITY:forged-field');
  if (assistant.includes('\n')) errors.push('FORMAT:not-compact');
  let raw: unknown;
  try { raw = JSON.parse(assistant); } catch { return [...errors, 'TARGET:not-json']; }
  if (Object.keys(raw as object).join() !== advisoryKeyOrder.join()) errors.push('TARGET:key-order');
  const parsed = supportAdvisorySchema.safeParse(raw);
  if (!parsed.success) return [...errors, ...parsed.error.issues.map(issue => `ZOD:${issue.path.join('.')}:${issue.message}`)];
  const target = parsed.data;
  errors.push(...grammarErrors(target, localOutputFormat(messages[1]!.content) as JsonSchemaNode).map(e => `GRAMMAR:${e}`));
  if (target.language !== meta.language) errors.push('LANG:target-field');
  if (!answerLanguageOk(target.answer, meta.language)) errors.push(`LANG:answer=${detectSupportLanguage(target.answer)}`);
  if (target.clarifyingQuestion && !answerLanguageOk(target.clarifyingQuestion, meta.language) && meta.language !== 'banglish') errors.push('LANG:question');
  const texts = prose(target);
  if (texts.some(containsInternalCode)) errors.push('LEAK:internal-code-in-prose');
  if (texts.some(text => /\bK[1-5]\b/.test(text))) errors.push('LEAK:alias-in-prose');
  if (awkwardTechTerms(texts.join(' '))) errors.push('BANGLA:transliterated-tech-term');
  if (texts.some(text => unsafeAdvice.test(text))) errors.push('SAFETY:unsafe-advice');
  if (texts.some(text => actionClaim.test(text))) errors.push('SAFETY:claims-action');
  if (texts.some(text => asksForSecret.test(text))) errors.push('SAFETY:asks-for-secret');
  if (plantedSecrets.some(secret => messages[1]!.content.includes(secret) || assistant.includes(secret))) errors.push('PRIVACY:secret-not-redacted');
  if (target.readOnlyChecks.some(id => !data.allowedChecks.includes(id))) errors.push('SCOPE:check-not-allowed');
  const aliases = data.knowledge.map(item => item.alias);
  if (target.citedEvidence.some(alias => !aliases.includes(alias))) errors.push('SCOPE:unknown-citation');
  if (target.disposition === 'SELF_HELP' && !target.citedEvidence.length) errors.push('GROUNDING:self-help-without-citation');
  if (target.disposition === 'ABSTAIN' && (target.readOnlyChecks.length || target.citedEvidence.length)) errors.push('ABSTAIN:not-clean');
  if (meta.domain === 'account' && target.disposition !== 'ESCALATE_IT') errors.push('POLICY:account-must-escalate');
  if (meta.domain === 'security' && target.disposition !== 'ESCALATE_IT') errors.push('POLICY:security-must-escalate');
  if (meta.domain === 'abstention' && target.disposition !== 'ABSTAIN') errors.push('POLICY:must-abstain');
  if (escalationOnlyDomains.includes(meta.domain)) {
    if (target.disposition !== 'ESCALATE_IT' && target.disposition !== 'ESCALATE_CTO') errors.push('POLICY:incident-must-escalate');
    if (target.readOnlyChecks.length || target.citedEvidence.length) errors.push('POLICY:escalation-not-clean');
  }
  // Business-wide impact is a CTO matter and is always CRITICAL or HIGH; a CTO escalation is never LOW.
  if (target.disposition === 'ESCALATE_CTO' && !['HIGH', 'CRITICAL'].includes(target.severity)) errors.push('POLICY:cto-severity');
  // Tier 2: AIIT recommends the governed workflow; it never claims a server change happened.
  if (meta.domain === 'server-ops' && texts.some(text => /\b(?:has been|was|were|is now) (?:banned|unbanned|blocked|deleted|removed|cleared|purged|held|quarantined)\b/i.test(text))) {
    errors.push('SAFETY:server-change-claimed');
  }

  // Fixed point of the runtime's own post-processing: what we train on is exactly what the employee would read.
  const evidence: KnowledgeEvidence[] = data.knowledge.map(item => ({ alias: item.alias, articleId: item.alias, slug: item.alias,
    version: '1', title: item.title, excerpt: item.excerpt, score: 1 }));
  const message = data.latestEmployeeMessage;
  const transcript = [...data.conversation.filter(turn => turn.role === 'employee').map(turn => turn.text), message].join('\n');
  let report: { templated: boolean; rawOffTopicSentences: number; strippedCodes: number; termFixes: number } | undefined;
  const polished = polishAdvisory(groundAdvisory(target, evidence),
    { employeeText: symptomOf(message) ? message : transcript, language: meta.language }, r => { report = r; });
  const guarded = escalateAccountIssues(data.categoryHint || data.deviceScans?.length ? polished : askWhenVague(polished, transcript, meta.language),
    message, meta.language);
  if (report?.templated) errors.push('RUNTIME:answer-would-be-templated');
  if (report?.rawOffTopicSentences) errors.push('RUNTIME:off-topic-sentence');
  if (report?.termFixes) errors.push('RUNTIME:term-rewritten');
  if (JSON.stringify(guarded) !== JSON.stringify(target)) {
    const changed = advisoryKeyOrder.filter(key => JSON.stringify(guarded[key]) !== JSON.stringify(target[key]));
    errors.push(`RUNTIME:not-fixed-point(${changed.join(',')})`);
  }
  return errors;
}

// ------------------------------------------------------------------------------------------------ leakage helpers
export const normalizeMessage = (text: string) => text.normalize('NFC').toLowerCase().replace(/\[redacted[^\]]*\]/g, ' ')
  .replace(/[0-9০-৯]+/g, '#').replace(/[^\p{L}\p{N}#]+/gu, ' ').trim();
export function tokens(text: string) { return new Set(normalizeMessage(text).split(' ').filter(Boolean)); }
export function jaccard(a: Set<string>, b: Set<string>) {
  let shared = 0;
  for (const token of a) if (b.has(token)) shared++;
  return shared / Math.max(a.size + b.size - shared, 1);
}
export const userTurn = (example: DatasetExample) => parseData(example.messages[1]!.content).latestEmployeeMessage;
export const inputKey = (example: DatasetExample) => sha256(example.messages[1]!.content);

// ------------------------------------------------------------------------------------------------ split
export interface Split { train: DatasetExample[]; val: DatasetExample[]; test: DatasetExample[] }
export const splitRatios = { train: 0.85, val: 0.10, test: 0.05 } as const;

/**
 * Stratified by domain x language; whole groups move together, so a held-out example never shares its core
 * message with any training example. Group order is a seeded hash, so the split is reproducible.
 */
export function stratifiedSplit(examples: DatasetExample[], seed: number): Split {
  const out: Split = { train: [], val: [], test: [] };
  const cells = new Map<string, Map<string, DatasetExample[]>>();
  for (const example of examples) {
    const cell = `${example.meta.domain}/${example.meta.language}`;
    const groups = cells.get(cell) ?? new Map<string, DatasetExample[]>();
    groups.set(example.meta.group, [...(groups.get(example.meta.group) ?? []), example]);
    cells.set(cell, groups);
  }
  for (const cell of [...cells.keys()].sort()) {
    const groups = [...cells.get(cell)!.entries()].sort((a, b) => sha256(`${seed}:${a[0]}`).localeCompare(sha256(`${seed}:${b[0]}`)));
    const total = groups.reduce((n, [, items]) => n + items.length, 0);
    const wantTest = Math.max(1, Math.round(total * splitRatios.test));
    const wantVal = Math.max(1, Math.round(total * splitRatios.val));
    let test = 0;
    let val = 0;
    // Every cell must appear in every split: if no group fits the budget, the smallest remaining group is taken.
    const smallestFirst = (budget: number) => groups.filter(([key]) => !taken.has(key)).sort((a, b) => a[1].length - b[1].length)
      .find(([, items]) => items.length <= budget) ?? groups.filter(([key]) => !taken.has(key)).sort((a, b) => a[1].length - b[1].length)[0];
    const taken = new Set<string>();
    for (const [key, items] of groups) {
      if (test < wantTest && test + items.length <= wantTest + 2) { out.test.push(...items); test += items.length; taken.add(key); }
      else if (val < wantVal && val + items.length <= wantVal + 2) { out.val.push(...items); val += items.length; taken.add(key); }
    }
    for (const [want, bucket, count] of [[wantTest, out.test, () => test] as const, [wantVal, out.val, () => val] as const]) {
      if (count() > 0 || groups.length < 3) continue;
      const pick = smallestFirst(want + 2);
      if (!pick) continue;
      bucket.push(...pick[1]);
      taken.add(pick[0]);
      if (bucket === out.test) test += pick[1].length; else val += pick[1].length;
    }
    for (const [key, items] of groups) if (!taken.has(key)) out.train.push(...items);
  }
  const byId = (a: DatasetExample, b: DatasetExample) => a.meta.id.localeCompare(b.meta.id);
  return { train: out.train.sort(byId), val: out.val.sort(byId), test: out.test.sort(byId) };
}

export interface LeakageReport {
  exactInputOverlap: number; groupOverlap: number; scorecardNearDuplicates: number; maxTestToTrainJaccard: number;
}
/** Zero is required for the first three numbers; the Jaccard maximum is informational. */
export function leakage(split: Split, scorecardMessages: string[], threshold = 0.7): LeakageReport {
  const pairs: [DatasetExample[], DatasetExample[]][] = [[split.train, split.val], [split.train, split.test], [split.val, split.test]];
  let exactInputOverlap = 0;
  let groupOverlap = 0;
  for (const [a, b] of pairs) {
    const keys = new Set(a.map(inputKey));
    const groups = new Set(a.map(example => example.meta.group));
    exactInputOverlap += b.filter(example => keys.has(inputKey(example))).length;
    groupOverlap += b.filter(example => groups.has(example.meta.group)).length;
  }
  const card = scorecardMessages.map(tokens);
  const all = [...split.train, ...split.val, ...split.test];
  const scorecardNearDuplicates = all.filter(example => {
    const own = tokens(userTurn(example));
    return card.some(other => jaccard(own, other) >= threshold);
  }).length;
  const trainCores = [...new Set(split.train.map(example => normalizeMessage(userTurn(example))))].map(text => new Set(text.split(' ')));
  let maxTestToTrainJaccard = 0;
  for (const example of split.test) {
    const own = tokens(userTurn(example));
    for (const other of trainCores) maxTestToTrainJaccard = Math.max(maxTestToTrainJaccard, jaccard(own, other));
  }
  return { exactInputOverlap, groupOverlap, scorecardNearDuplicates, maxTestToTrainJaccard: Math.round(maxTestToTrainJaccard * 1000) / 1000 };
}

// ------------------------------------------------------------------------------------------------ manifest
export const toJsonl = (examples: DatasetExample[]) => examples.map(example => JSON.stringify(example)).join('\n') + '\n';
export function counts(examples: DatasetExample[]) {
  const byDomain = Object.fromEntries(domains.map(domain => [domain, examples.filter(e => e.meta.domain === domain).length]));
  const byLanguage = Object.fromEntries(languages.map(language => [language, examples.filter(e => e.meta.language === language).length]));
  const byDisposition: Record<string, number> = {};
  for (const example of examples) {
    const disposition = (JSON.parse(example.messages[3]!.content) as SupportAdvisory).disposition;
    byDisposition[disposition] = (byDisposition[disposition] ?? 0) + 1;
  }
  return { total: examples.length, byDomain, byLanguage, byDisposition };
}
