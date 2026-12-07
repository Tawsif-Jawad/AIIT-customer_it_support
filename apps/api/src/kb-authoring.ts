/**
 * Help-guide (knowledge article) authoring and governance.
 *
 * Roles: only IT_ADMIN and CTO may list, author or change guides. Employees and customers keep
 * read-only access to approved, in-scope guides through GET /api/kb.
 * Business units: an IT_ADMIN may only manage guides scoped exactly to their own business unit and
 * can read (not change) organisation-wide guides. The CTO may manage organisation-wide (`sbuScope: []`)
 * and any business-unit-scoped guide. `sbu:` tags still count as scope (articleScope()).
 * Status: DRAFT -> APPROVED -> ARCHIVED (also APPROVED -> DRAFT and ARCHIVED -> DRAFT). Only APPROVED
 * is visible to employees and to Ask AIIT; `isApproved` mirrors it for existing readers.
 * Version: content hash of title + content (articleVersion), recomputed on every read.
 */
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { KnowledgeArticle, SBU, User } from '../../../packages/shared/src/index.ts';
import { articleScope, articleVersion, type ScopedKnowledgeArticle } from './knowledge-rag.ts';

export const KB_STATUSES = ['DRAFT', 'APPROVED', 'ARCHIVED'] as const;
export type KbStatus = typeof KB_STATUSES[number];
export type ManagedArticle = KnowledgeArticle & { status?: KbStatus; authorId?: string | null; sbuScope?: string[] };

const text = (max: number) => z.string().trim().min(1).max(max);
const scope = z.array(z.string().trim().min(1).max(64)).max(10);
export const createGuideSchema = z.strictObject({
  title: text(160), content: text(20_000), category: text(64).optional(), tags: z.array(text(40)).max(15).optional(),
  sbuScope: scope.optional(), status: z.enum(['DRAFT', 'APPROVED']).optional(),
});
export const updateGuideSchema = z.strictObject({
  title: text(160).optional(), content: text(20_000).optional(), category: text(64).optional(), tags: z.array(text(40)).max(15).optional(),
  sbuScope: scope.optional(), status: z.enum(KB_STATUSES).optional(), expectedVersion: z.string().max(80).optional(),
}).refine(value => Object.keys(value).some(key => key !== 'expectedVersion'), { message: 'NO_CHANGES' });

const transitions: Record<KbStatus, KbStatus[]> = { DRAFT: ['APPROVED', 'ARCHIVED'], APPROVED: ['ARCHIVED', 'DRAFT'], ARCHIVED: ['DRAFT'] };

export class KbError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}

export const statusOf = (article: ManagedArticle): KbStatus => article.status ?? (article.isApproved ? 'APPROVED' : 'DRAFT');
export const canAuthor = (user: Pick<User, 'roleName'>) => user.roleName === 'IT_ADMIN' || user.roleName === 'CTO';

/** Normalises a requested scope to known SBU codes; unknown entries are rejected. */
export function normaliseScope(requested: string[], sbus: Pick<SBU, 'id' | 'code'>[]): string[] {
  const codes = requested.map(entry => sbus.find(sbu => sbu.code === entry || sbu.id === entry)?.code);
  if (codes.some(code => !code)) throw new KbError(400, 'UNKNOWN_BUSINESS_UNIT', 'Choose a business unit from the list.');
  return [...new Set(codes as string[])].sort();
}

function scopeOf(article: ManagedArticle, sbus: Pick<SBU, 'id' | 'code'>[]) {
  return (articleScope(article as ScopedKnowledgeArticle) ?? []).map(entry => sbus.find(sbu => sbu.id === entry)?.code ?? entry);
}

export function canView(user: Pick<User, 'roleName' | 'sbuCode'>, article: ManagedArticle, sbus: Pick<SBU, 'id' | 'code'>[]) {
  if (user.roleName === 'CTO') return true;
  if (user.roleName !== 'IT_ADMIN') return false;
  const s = scopeOf(article, sbus);
  return s.length === 0 || s.includes(user.sbuCode);
}

export function canEdit(user: Pick<User, 'roleName' | 'sbuCode'>, article: ManagedArticle, sbus: Pick<SBU, 'id' | 'code'>[]) {
  if (user.roleName === 'CTO') return true;
  if (user.roleName !== 'IT_ADMIN') return false;
  const s = scopeOf(article, sbus);
  return s.length === 1 && s[0] === user.sbuCode;
}

function assertScopeAllowed(user: Pick<User, 'roleName' | 'sbuCode'>, codes: string[]) {
  if (user.roleName === 'CTO') return;
  if (codes.length !== 1 || codes[0] !== user.sbuCode) {
    throw new KbError(403, 'KB_SCOPE_FORBIDDEN', 'IT administrators can only publish guides for their own business unit.');
  }
}

export function managedView(article: ManagedArticle, user: Pick<User, 'roleName' | 'sbuCode'>, sbus: Pick<SBU, 'id' | 'code'>[]) {
  return {
    id: article.id, slug: article.slug, title: article.title, category: article.category, tags: article.tags.filter(tag => !/^sbu:/i.test(tag)),
    content: article.content, sbuScope: scopeOf(article, sbus), status: statusOf(article), version: articleVersion(article as ScopedKnowledgeArticle),
    authorId: article.authorId ?? null, createdAt: article.createdAt, updatedAt: article.updatedAt, editable: canEdit(user, article, sbus),
  };
}

const slugify = (title: string) => (title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'guide');

export function createGuide(user: User, input: z.infer<typeof createGuideSchema>, articles: ManagedArticle[], sbus: Pick<SBU, 'id' | 'code'>[], now = new Date()) {
  if (!canAuthor(user)) throw new KbError(403, 'FORBIDDEN', 'Only IT administrators and the CTO can author help guides.');
  const codes = normaliseScope(input.sbuScope ?? (user.roleName === 'CTO' ? [] : [user.sbuCode]), sbus);
  assertScopeAllowed(user, codes);
  const status = input.status ?? 'DRAFT';
  const base = slugify(input.title);
  let slug = base;
  for (let i = 2; articles.some(item => item.slug === slug); i++) slug = `${base}-${i}`;
  const at = now.toISOString();
  const article: ManagedArticle = {
    id: 'kb-' + randomUUID(), slug, title: input.title, category: input.category ?? 'general',
    tags: (input.tags ?? []).filter(tag => !/^sbu:/i.test(tag)), content: input.content, sbuScope: codes,
    isApproved: status === 'APPROVED', status, authorId: user.id, createdAt: at, updatedAt: at,
  };
  return article;
}

/** Returns the changed copy and the audit action. Throws KbError on any denial. */
export function updateGuide(user: User, article: ManagedArticle, input: z.infer<typeof updateGuideSchema>, sbus: Pick<SBU, 'id' | 'code'>[], now = new Date()) {
  if (!canAuthor(user) || !canEdit(user, article, sbus)) throw new KbError(403, 'KB_SCOPE_FORBIDDEN', 'You cannot change this guide.');
  if (input.expectedVersion && input.expectedVersion !== articleVersion(article as ScopedKnowledgeArticle)) {
    throw new KbError(409, 'KB_VERSION_CONFLICT', 'This guide changed since you opened it. Reload and try again.');
  }
  const from = statusOf(article);
  const to = input.status ?? from;
  if (to !== from && !transitions[from].includes(to)) throw new KbError(409, 'KB_INVALID_TRANSITION', `A ${from.toLowerCase()} guide cannot become ${to.toLowerCase()}.`);
  const next: ManagedArticle = { ...article, tags: [...article.tags] };
  if (input.title !== undefined) next.title = input.title;
  if (input.content !== undefined) next.content = input.content;
  if (input.category !== undefined) next.category = input.category;
  if (input.sbuScope !== undefined) {
    const codes = normaliseScope(input.sbuScope, sbus);
    assertScopeAllowed(user, codes);
    next.sbuScope = codes;
    // Explicit scope replaces any legacy `sbu:` tags so the two can never disagree.
    next.tags = next.tags.filter(tag => !/^sbu:/i.test(tag));
  }
  if (input.tags !== undefined) next.tags = [...input.tags.filter(tag => !/^sbu:/i.test(tag)), ...(input.sbuScope === undefined ? article.tags.filter(tag => /^sbu:/i.test(tag)) : [])];
  next.status = to;
  next.isApproved = to === 'APPROVED';
  next.updatedAt = now.toISOString();
  const action = to !== from ? (to === 'APPROVED' ? 'KB_ARTICLE_APPROVED' : to === 'ARCHIVED' ? 'KB_ARTICLE_ARCHIVED' : 'KB_ARTICLE_RETURNED_TO_DRAFT') : 'KB_ARTICLE_UPDATED';
  return { article: next, action, from, to, previousVersion: articleVersion(article as ScopedKnowledgeArticle), version: articleVersion(next as ScopedKnowledgeArticle) };
}
