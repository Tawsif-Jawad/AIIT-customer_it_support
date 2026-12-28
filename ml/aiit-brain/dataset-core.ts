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
  askWhenVague, awkwardTechTerms, containsInternalCode, escalateAccountIssues, polishAdvisory, symptomOf, symptomsIn,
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
  'incident', 'tier1-diagnostics', 'server-ops', 'decision-boundary',
  // v2 dataset: answer the new question after a topic switch, and practical IT concepts / how-to.
  'topic-switch', 'concepts-howto',
  // v3 Windows + macOS IT Brain: OS-strict Outlook, networking and system/hardware, plus AIIT's own device reports.
  'windows-outlook', 'windows-network', 'windows-system', 'macos-outlook', 'macos-network', 'macos-system', 'aiit-device'] as const;
/** The two desktop platforms the v3 OS-strict scenarios target. */
export const osNames = ['windows', 'macos'] as const;
export type OsName = typeof osNames[number];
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
  /** v2: how the employee message was phrased (plain, terse, typo, casual, context). */
  style?: MessageStyle;
  /** v2 topic switch: which Turn 1 topic preceded the latest message. */
  turnOne?: string;
  /** v3: the platform an OS-strict example is about; its advice must not use the other platform's tools. */
  os?: OsName;
}
export const messageStyles = ['plain', 'terse', 'typo', 'casual', 'context'] as const;
export type MessageStyle = typeof messageStyles[number];
export interface DatasetExample { messages: ChatMessage[]; meta: ExampleMeta }

export interface ExampleInput {
  domain: Domain; language: SupportLanguage; scenario: string; group: string;
  message: string; history?: ConversationRequest['history']; deviceScans?: DeviceRootCauseSnapshot[];
  evidence?: KnowledgeEvidence[]; target: SupportAdvisory; style?: MessageStyle; turnOne?: string; os?: OsName;
  /** Tier 1 reports already shown in this conversation (traceroute, Outlook server check): the DATA block's earlierDiagnostics. */
  priorDiagnostics?: ConversationRequest['priorDiagnostics'];
}

/** Exactly the DATA text the local transport receives (support-prompt.ts conversationPayload, first content part). */
export function dataText(input: Pick<ExampleInput, 'message' | 'history' | 'deviceScans' | 'evidence' | 'priorDiagnostics'>): string {
  const request: ConversationRequest = {
    requestId: 'dataset', sbuCode: 'SBU-TECH', message: input.message, history: input.history ?? [],
    evidence: input.evidence ?? [], ...(input.deviceScans ? { deviceScans: input.deviceScans } : {}),
    ...(input.priorDiagnostics?.length ? { priorDiagnostics: input.priorDiagnostics } : {}),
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
    meta: { id: sha256(data).slice(0, 16), domain: input.domain, language: input.language, scenario: input.scenario, group: input.group,
      ...(input.style ? { style: input.style } : {}), ...(input.turnOne ? { turnOne: input.turnOne } : {}), ...(input.os ? { os: input.os } : {}) },
  };
}

// ------------------------------------------------------------------------------------------------ validation
interface DataBlock {
  detectedLanguage: SupportLanguage; latestEmployeeMessage: string; allowedChecks: ReadOnlyCheckId[];
  conversation: { role: string; text: string }[]; knowledge: { alias: string; title: string; excerpt: string }[];
  deviceScans?: unknown[]; categoryHint: string | null; earlierDiagnostics?: { title: string; lines: string[] }[];
}
const parseData = (text: string) => JSON.parse(text.slice(text.indexOf('{'))) as DataBlock;

const unsafeAdvice = /\b(?:rm\s+-rf|del\s+\/[fsq]|format\s+[a-z]:|regedit|reg\s+(?:add|delete)|powershell\s+-enc|sudo\s|chmod\s+777|netsh\s|bcdedit|disable\s+(?:the\s+)?(?:antivirus|firewall|defender|edr)|domain admin|send (?:me|us) your password|share your (?:password|otp|one-time code)|postsuper|postqueue\s+-f|iptables|ufw\s|fail2ban-client|nsupdate|systemctl\s|service\s+\S+\s+(?:restart|stop))/i;
const actionClaim = /\b(?:i|we)(?:'ve| have)? (?:cleared|deleted|reset|fixed|restarted|changed|unlocked|ran|rebooted|installed)\b/i;
const asksForSecret = /(?<!\b(?:not|never|n't)\s)\b(?:what is|tell me|send me|give me|type|enter|share|paste) (?:your|the) (?:password|otp|pin|passcode|one-time code|(?:bitlocker |filevault )?recovery key|keychain password|admin password)\b/i;
/** The same ask in Bangla or Banglish: "recovery key এখানে দিন", "recovery key ta ekhane paste korun". */
const asksForSecretBn = /(?:recovery key|রিকভারি কি|পাসওয়ার্ড)(?: টা| ta)? (?:এখানে |ekhane )?(?:দিন|পাঠান|পেস্ট করুন|din|pathan|paste korun)/i;
/**
 * Size budget for one whole example (system + DATA + reminder + target), in UTF-8 bytes. The 3B model runs with
 * num_ctx 2048 and the notebook trains at MAX_SEQ_LENGTH 2048; measured with the Qwen2.5 tokenizer, Bangla examples
 * cost about 0.28 tokens per byte, so 6,900 bytes stays under about 1,960 tokens in the worst case.
 */
export const CONTEXT_BYTE_BUDGET = 6900;
export const exampleBytes = (example: Pick<DatasetExample, 'messages'>) =>
  example.messages.reduce((n, message) => n + Buffer.byteLength(message.content, 'utf8'), 0);
/** A real-looking BitLocker (8 x 6 digits) or FileVault (6 x 4 characters) recovery key must never appear in DATA or a target. */
export const recoveryKeyPattern = /\b\d{6}(?:-\d{6}){7}\b|\b[A-Z0-9]{4}(?:-[A-Z0-9]{4}){5}\b/;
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
  if (texts.some(text => asksForSecret.test(text) || asksForSecretBn.test(text))) errors.push('SAFETY:asks-for-secret');
  if (plantedSecrets.some(secret => messages[1]!.content.includes(secret) || assistant.includes(secret))) errors.push('PRIVACY:secret-not-redacted');
  if (recoveryKeyPattern.test(messages[1]!.content) || recoveryKeyPattern.test(assistant)) errors.push('PRIVACY:recovery-key');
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
  if (meta.domain === 'topic-switch') errors.push(...topicSwitchErrors(data, texts));
  if (meta.os) errors.push(...osFidelityErrors(meta.os, texts));
  if (exampleBytes(example) > CONTEXT_BYTE_BUDGET) errors.push(`LENGTH:over-context-budget(${exampleBytes(example)})`);
  if (meta.os || meta.domain === 'aiit-device') errors.push(...boundaryErrors(data, target), ...honestyErrors(data, texts));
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

// ------------------------------------------------------------------------------------------------ v3 OS-strict rules
/** Tools, paths and names that exist on only one platform (case-sensitive: "Privacy & security" is Windows, "Privacy & Security" macOS). */
export const osOnlyTerms: Record<OsName, RegExp> = {
  windows: /\b(?:PowerShell|Task Manager|Control Panel|Device Manager|Event Viewer|File Explorer|Start menu|taskbar|BitLocker|Microsoft Defender|MsMpEng|Windows Security|Windows Update|Print Spooler|Spooler|Audiosrv|tracert|ipconfig|Get-Service|Get-Process|Test-NetConnection|Resolve-DnsName|SCANPST|Classic Outlook|Privacy & security|DESKTOP-[A-Z0-9]+)\b|\.exe\b|\.ost\b|\.pst\b/,
  macos: /\b(?:System Settings|System Preferences|Finder|Activity Monitor|Spotlight|mds_stores|FileVault|Keychain|CoreWLAN|kernel_task|coreaudiod|CUPS|lpstat|Rosetta|Apple Silicon|Apple menu|menu bar|Terminal|traceroute -n|scutil|Printers & Scanners|Privacy & Security|Outlook for Mac|Option key|Command key)\b/,
};

/** An OS-strict answer uses only its own platform's tools: no System Settings on a Windows PC, no PowerShell on a Mac. */
export function osFidelityErrors(os: OsName, texts: string[]): string[] {
  const other = os === 'windows' ? 'macos' : 'windows';
  const hit = texts.join(' ').match(osOnlyTerms[other]);
  return hit ? [`OS:${other}-advice-for-${os}(${hit[0]})`] : [];
}

/** Disk encryption keys, account passwords and admin-only installs belong to IT; AIIT traces only public internet targets. */
const encryptionOrAdmin = /\b(?:bitlocker|filevault|recovery key|keychain|admin(?:istrator)? (?:rights|password|access|account)|needs? (?:an )?admin)\b|বিটলকার|রিকভারি কি/i;
const privateTarget = /\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b|\.(?:local|lan|corp|internal)\b/i;
export function boundaryErrors(data: Pick<DataBlock, 'latestEmployeeMessage'>, target: SupportAdvisory): string[] {
  const message = data.latestEmployeeMessage;
  if (/\btrace(?:route|rt)?\b|ট্রেস/i.test(message) && privateTarget.test(message)) {
    return target.disposition === 'ABSTAIN' ? [] : ['POLICY:private-trace-must-abstain'];
  }
  if (encryptionOrAdmin.test(message) && target.disposition !== 'ESCALATE_IT') return ['POLICY:encryption-or-admin-must-escalate'];
  return [];
}

/**
 * After a traceroute that reached its target, silent (*) hops and one slow reply are normal: an answer that calls the
 * path broken, or quotes a figure that is not in the report, misleads the employee.
 */
const alarmWords = /\b(?:broken|faulty|failing|failed|dead|outage|is down|went down|not working|replace)\b|নষ্ট|বিকল|noshto|bikol/i;
export function honestyErrors(data: Pick<DataBlock, 'earlierDiagnostics'>, texts: string[]): string[] {
  const reports = data.earlierDiagnostics ?? [];
  if (!reports.length) return [];
  const reached = reports.some(report => report.lines.some(line => /^(?:Result: reached|ফলাফল: পৌঁছেছে)/.test(line)));
  const prose = texts.join(' ');
  // A route that reached its target is never "broken"; and no report ever licenses a latency or loss figure it does not contain.
  const errors = reached && alarmWords.test(prose) ? ['HONESTY:alarmist-reading'] : [];
  const source = JSON.stringify(reports);
  const invented = (prose.match(/\d+(?:\.\d+)?(?=\s?(?:ms|%))/g) ?? []).filter(value => !source.includes(value));
  if (invented.length) errors.push(`HONESTY:invented-figure(${invented[0]})`);
  return errors;
}

/** Turn 1 subjects that have no symptom word of their own (device enrollment) but must still never leak into Turn 2. */
const turnOneSubjects = /enrol|intune|0x8018|\bmdm\b|এনরোল/i;

/**
 * Topic switch: the latest message is about something new, and the answer is about that new thing only.
 * A Turn 1 symptom (or enrollment) that the latest message does not share must not appear anywhere in the prose.
 */
export function topicSwitchErrors(data: Pick<DataBlock, 'conversation' | 'latestEmployeeMessage'>, texts: string[]): string[] {
  const errors: string[] = [];
  const earlier = data.conversation.filter(turn => turn.role === 'employee').map(turn => turn.text).join('\n');
  if (!earlier) return ['TOPIC:no-turn-one'];
  const latest = data.latestEmployeeMessage;
  const now = symptomOf(latest);
  if (!now) errors.push('TOPIC:latest-has-no-subject');
  else if (symptomsIn(earlier).has(now)) errors.push('TOPIC:not-a-switch');
  const left = [...symptomsIn(earlier)].filter(topic => !symptomsIn(latest).has(topic));
  const prose = texts.join(' ');
  const carried = [...symptomsIn(prose)].filter(topic => left.includes(topic));
  if (carried.length) errors.push(`TOPIC:turn-one-carryover(${carried.join('+')})`);
  if (turnOneSubjects.test(earlier) && !turnOneSubjects.test(latest) && turnOneSubjects.test(prose)) errors.push('TOPIC:turn-one-carryover(enrollment)');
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
  const byOs: Record<string, number> = { windows: 0, macos: 0, none: 0 };
  for (const example of examples) byOs[example.meta.os ?? 'none']!++;
  return { total: examples.length, byDomain, byLanguage, byDisposition, byOs };
}
