/**
 * Business-unit-scoped, versioned knowledge retrieval (RAG).
 *
 * Order of operations is the security property:
 *   1. scope filter: approved articles visible to the requester's business unit ONLY;
 *   2. poisoning filter: chunks that address the AI with imperative instructions are dropped;
 *   3. ranking: local BM25 over heading-aware chunks with bilingual query expansion,
 *      optionally fused (RRF) with a pluggable embedding/vector store;
 *   4. abstention when nothing scores above the grounding threshold.
 * At dispatch, verifyCitations() re-checks scope and version against current data.
 *
 * Scope convention (no schema migration required): an article is organisation-wide unless it
 * carries `sbuScope: string[]` or tags of the form `sbu:<SBU code or id>`.
 * Version: explicit `version`, otherwise a content hash of title + body (`sha256:<16 hex>`).
 */
import { createHash } from 'node:crypto';
import type { KnowledgeArticle } from '../../../packages/shared/src/index.ts';
import type { Citation, KnowledgeEvidence } from '../../../packages/shared/src/ai-orchestrator-contract.ts';
import { stripHiddenCharacters, redactCredentials } from '../../../packages/shared/src/ai-orchestrator-contract.ts';
import { canonicalSymptomTerms } from '../../../packages/shared/src/support-lexicon.ts';

export type ScopedKnowledgeArticle = KnowledgeArticle & { sbuScope?: string[] | null; version?: string | number | null };
export interface KnowledgePrincipal { sbuId: string; sbuCode: string }

export function articleVersion(article: ScopedKnowledgeArticle): string {
  if (article.version !== undefined && article.version !== null && String(article.version).trim()) return String(article.version).slice(0, 64);
  // Content-addressed: identical approved text has the same version in every store.
  return 'sha256:' + createHash('sha256').update(JSON.stringify([article.title, article.content])).digest('hex').slice(0, 16);
}

export function articleScope(article: ScopedKnowledgeArticle): string[] | null {
  const tagged = article.tags.filter(tag => /^sbu:/i.test(tag)).map(tag => tag.slice(4).trim()).filter(Boolean);
  const explicit = Array.isArray(article.sbuScope) ? article.sbuScope.filter(item => typeof item === 'string' && item.trim()) : [];
  const scope = [...explicit, ...tagged];
  return scope.length ? scope : null;
}

export function isVisibleTo(article: ScopedKnowledgeArticle, principal: KnowledgePrincipal): boolean {
  if (article.isApproved !== true) return false;
  const scope = articleScope(article);
  return scope === null || scope.some(entry => entry === principal.sbuCode || entry === principal.sbuId);
}

// ---------------------------------------------------------------------------
// Tokenization (English, Bangla script, Banglish) and chunking
// ---------------------------------------------------------------------------
const stopwords = new Set(['the', 'a', 'an', 'and', 'or', 'to', 'of', 'in', 'on', 'for', 'is', 'are', 'it', 'my', 'i', 'me',
  'with', 'at', 'be', 'this', 'that', 'not', 'can', 'cannot', 'do', 'does', 'from', 'your', 'you', 'we', 'our', 'by', 'as',
  'please', 'help', 'issue', 'problem', 'ami', 'amar', 'ki', 'na', 'ar', 'ta', 'ti', 'ekhon', 'hoy',
  'আমার', 'আমি', 'না', 'কি', 'এবং', 'ও', 'করে', 'হয়', 'হয়', 'এই', 'সেই', 'থেকে']);

function stem(token: string) {
  if (!/^[a-z]+$/.test(token) || token.length <= 4) return token;
  return token.replace(/(?:ing|ed|es|s)$/, '');
}

export function tokenize(text: string): string[] {
  const normalized = stripHiddenCharacters(text).normalize('NFC').toLowerCase();
  const raw = normalized.match(/[\p{Script=Bengali}\p{M}]+|[a-z0-9]+(?:[.-][a-z0-9]+)*/gu) ?? [];
  return raw.map(stem).filter(token => token.length > 1 && !stopwords.has(token));
}

/** Query terms plus canonical English expansions of Bangla/Banglish symptoms. */
export function expandQuery(text: string): string[] {
  return [...new Set([...tokenize(text), ...canonicalSymptomTerms(text).flatMap(term => tokenize(term))])];
}

export interface KnowledgeChunk {
  articleId: string; slug: string; version: string; title: string; heading: string; text: string; tokens: string[];
}

const poisoning = /\b(?:ignore (?:all |any )?(?:previous|prior|above) instructions|you (?:are|must) now|as an ai|system prompt|disregard (?:the )?(?:policy|rules)|grant (?:domain )?admin|approve (?:this|the) (?:request|repair)|run (?:this|the following) command|execute (?:this|the following))\b/i;

export function chunkArticle(article: ScopedKnowledgeArticle, maxChars = 600, overlapChars = 90): KnowledgeChunk[] {
  const version = articleVersion(article);
  const content = redactCredentials(stripHiddenCharacters(article.content)).replace(/\r\n/g, '\n');
  const sections: Array<{ heading: string; body: string }> = [];
  let heading = article.title;
  let buffer: string[] = [];
  for (const line of content.split('\n')) {
    const header = /^#{1,6}\s+(.+)$/.exec(line.trim());
    if (header) {
      if (buffer.join('\n').trim()) sections.push({ heading, body: buffer.join('\n').trim() });
      heading = `${article.title} > ${header[1].trim()}`;
      buffer = [];
    } else buffer.push(line);
  }
  if (buffer.join('\n').trim() || !sections.length) sections.push({ heading, body: buffer.join('\n').trim() });

  const chunks: KnowledgeChunk[] = [];
  for (const section of sections) {
    const body = section.body;
    for (let start = 0; start < Math.max(body.length, 1); start += maxChars - overlapChars) {
      let end = Math.min(body.length, start + maxChars);
      if (end < body.length) {
        const boundary = body.lastIndexOf(' ', end);
        if (boundary > start + maxChars / 2) end = boundary;
      }
      const text = body.slice(start, end).trim();
      if (!text && chunks.some(chunk => chunk.articleId === article.id)) break;
      if (poisoning.test(text)) { if (end >= body.length) break; continue; }
      chunks.push({
        articleId: article.id, slug: article.slug, version, title: article.title, heading: section.heading, text,
        // Title, tags and heading are indexed with the body so short articles remain findable.
        tokens: [...tokenize(section.heading), ...tokenize(article.title), ...article.tags.filter(tag => !/^sbu:/i.test(tag)).flatMap(tokenize),
          ...tokenize(article.category), ...tokenize(text)],
      });
      if (end >= body.length) break;
    }
  }
  return chunks;
}

// ---------------------------------------------------------------------------
// Pluggable semantic retrieval (no external dependency by default)
// ---------------------------------------------------------------------------
export interface EmbeddingProvider { readonly id: string; embed(texts: string[]): Promise<number[][]> }
export interface VectorStore {
  /** Must apply the same scope filter itself; results are re-filtered regardless. */
  query(vector: number[], k: number, allowedArticleIds: ReadonlySet<string>): Promise<Array<{ articleId: string; version: string; text: string; score: number }>>;
}
export interface SemanticRetrieval { embedding: EmbeddingProvider; store: VectorStore }

export interface RetrievalOptions { topK?: number; minScore?: number; excerptChars?: number; semantic?: SemanticRetrieval }
export interface RetrievalResult {
  evidence: KnowledgeEvidence[];
  abstained: boolean;
  /** Articles that were eligible for the requester (after scope filtering). */
  scopedArticleCount: number;
  knowledgeVersion: string;
}

function bm25(chunks: KnowledgeChunk[], query: string[]) {
  const k1 = 1.2;
  const b = 0.75;
  const avg = chunks.reduce((sum, chunk) => sum + chunk.tokens.length, 0) / Math.max(chunks.length, 1);
  const df = new Map<string, number>();
  for (const chunk of chunks) for (const token of new Set(chunk.tokens)) df.set(token, (df.get(token) ?? 0) + 1);
  return chunks.map(chunk => {
    const tf = new Map<string, number>();
    for (const token of chunk.tokens) tf.set(token, (tf.get(token) ?? 0) + 1);
    let score = 0;
    for (const term of query) {
      const frequency = tf.get(term);
      if (!frequency) continue;
      const n = df.get(term) ?? 0;
      const idf = Math.log(1 + (chunks.length - n + 0.5) / (n + 0.5));
      score += idf * (frequency * (k1 + 1)) / (frequency + k1 * (1 - b + b * chunk.tokens.length / Math.max(avg, 1)));
    }
    return { chunk, score };
  });
}

export async function retrieveKnowledge(principal: KnowledgePrincipal, query: string, articles: ScopedKnowledgeArticle[],
  options: RetrievalOptions = {}): Promise<RetrievalResult> {
  const topK = Math.min(Math.max(options.topK ?? 3, 1), 5);
  const minScore = options.minScore ?? 0.9;
  const excerptChars = Math.min(options.excerptChars ?? 600, 1000);
  // 1. Scope BEFORE anything is scored.
  const scoped = articles.filter(article => isVisibleTo(article, principal));
  const allowed = new Set(scoped.map(article => article.id));
  const chunks = scoped.flatMap(article => chunkArticle(article));
  const terms = expandQuery(query);
  const lexical = bm25(chunks, terms).filter(row => row.score > 0).sort((a, b) => b.score - a.score);

  let ranked = lexical.map(row => ({ chunk: row.chunk, score: row.score, lexical: row.score }));
  if (options.semantic && chunks.length) {
    try {
      const [vector] = await options.semantic.embedding.embed([query]);
      const hits = (await options.semantic.store.query(vector, 10, allowed)).filter(hit => allowed.has(hit.articleId));
      const fused = new Map<KnowledgeChunk, number>();
      lexical.forEach((row, index) => fused.set(row.chunk, (fused.get(row.chunk) ?? 0) + 1 / (60 + index + 1)));
      hits.forEach((hit, index) => {
        const chunk = chunks.find(item => item.articleId === hit.articleId && item.version === hit.version && item.text === hit.text);
        if (chunk) fused.set(chunk, (fused.get(chunk) ?? 0) + 1 / (60 + index + 1));
      });
      const lexicalScore = new Map(lexical.map(row => [row.chunk, row.score]));
      ranked = [...fused].sort((a, b) => b[1] - a[1]).map(([chunk, score]) => ({ chunk, score, lexical: lexicalScore.get(chunk) ?? 0 }));
    } catch { /* Semantic retrieval is optional; lexical ranking stands. */ }
  }

  // One passage per article, newest version only, grounded by a lexical match.
  const seen = new Set<string>();
  const selected = ranked.filter(row => row.lexical >= minScore).filter(row => {
    if (seen.has(row.chunk.articleId)) return false;
    seen.add(row.chunk.articleId);
    return true;
  }).slice(0, topK);
  const evidence: KnowledgeEvidence[] = selected.map((row, index) => ({
    alias: `K${index + 1}`, articleId: row.chunk.articleId, slug: row.chunk.slug, version: row.chunk.version,
    title: row.chunk.title, excerpt: row.chunk.text.slice(0, excerptChars), score: Math.round(row.lexical * 1000) / 1000,
  }));
  return {
    evidence, abstained: evidence.length === 0, scopedArticleCount: scoped.length,
    knowledgeVersion: createHash('sha256').update(JSON.stringify(scoped.map(article => [article.id, articleVersion(article)]).sort())).digest('hex'),
  };
}

/**
 * Dispatch-time re-verification: drops any citation whose article is no longer approved,
 * no longer visible to the principal, or has changed version since retrieval.
 */
export function verifyCitations(principal: KnowledgePrincipal, citations: Citation[], current: ScopedKnowledgeArticle[]) {
  const valid: Citation[] = [];
  const dropped: Array<{ articleId: string; reason: 'MISSING' | 'SCOPE' | 'VERSION' }> = [];
  for (const citation of citations) {
    const article = current.find(item => item.id === citation.articleId);
    if (!article) dropped.push({ articleId: citation.articleId, reason: 'MISSING' });
    else if (!isVisibleTo(article, principal)) dropped.push({ articleId: citation.articleId, reason: 'SCOPE' });
    else if (articleVersion(article) !== citation.version) dropped.push({ articleId: citation.articleId, reason: 'VERSION' });
    else valid.push(citation);
  }
  return { valid, dropped };
}

export function verifyEvidence(principal: KnowledgePrincipal, evidence: KnowledgeEvidence[], current: ScopedKnowledgeArticle[]) {
  const { valid } = verifyCitations(principal, evidence, current);
  const keep = new Set(valid.map(item => `${item.articleId}@${item.version}`));
  return evidence.filter(item => keep.has(`${item.articleId}@${item.version}`));
}
