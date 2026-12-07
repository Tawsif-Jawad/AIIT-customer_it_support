/**
 * Database-backed AI reliability totals and cited-article titles.
 *
 * Totals come from every AI-bearing audit row the store holds (in PostgreSQL the route loads all
 * `AI_ASSIST_CONVERSATION` and `TICKET_CREATED` rows), not the latest 100 that `/api/audit-logs` returns.
 * Only aggregate counts and rates leave this module: no prompt, answer, user or ticket text.
 */
import type { AuditLog, KnowledgeArticle, TicketEvent } from '../../../packages/shared/src/index.ts';
import { articleVersion, isVisibleTo, type KnowledgePrincipal, type ScopedKnowledgeArticle } from './knowledge-rag.ts';

interface AiAudit { provider?: string; fallback?: boolean; grounded?: boolean; latencyMs?: number; usage?: { input?: number; output?: number } | null }

const share = (part: number, whole: number) => whole ? Math.round(part / whole * 1000) / 1000 : null;

function aiOf(row: AuditLog): AiAudit | null {
  const details = row.details as Record<string, unknown> | null | undefined;
  const ai = row.action === 'AI_ASSIST_CONVERSATION' ? details?.ai : row.action === 'TICKET_CREATED' ? details?.aiRuntime : undefined;
  return ai && typeof ai === 'object' ? ai as AiAudit : null;
}

function summarize(rows: { row: AuditLog; ai: AiAudit }[]) {
  const runs = rows.length;
  const grounded = rows.filter(item => item.ai.grounded === true).length;
  const fallback = rows.filter(item => item.ai.fallback === true).length;
  // A live model answered when the provider is external and the deterministic fallback was not used.
  const liveModel = rows.filter(item => item.ai.fallback !== true && item.ai.provider !== undefined && !/deterministic|mock/i.test(item.ai.provider)).length;
  const latencies = rows.map(item => item.ai.latencyMs).filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  const usage = rows.reduce((sum, item) => ({
    input: sum.input + (Number(item.ai.usage?.input) || 0), output: sum.output + (Number(item.ai.usage?.output) || 0),
  }), { input: 0, output: 0 });
  return {
    conversations: rows.filter(item => item.row.action === 'AI_ASSIST_CONVERSATION').length,
    triagedRequests: rows.filter(item => item.row.action === 'TICKET_CREATED').length,
    auditedRuns: runs,
    grounded, fallback, liveModel,
    groundedShare: share(grounded, runs), fallbackShare: share(fallback, runs), liveModelShare: share(liveModel, runs),
    averageLatencyMs: latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : null,
    usage,
  };
}

export function aiReliabilityTotals(auditLogs: AuditLog[], ownSbuId: string) {
  const rows = auditLogs.flatMap(row => { const ai = aiOf(row); return ai ? [{ row, ai }] : []; });
  const bySbu: Record<string, ReturnType<typeof summarize>> = {};
  for (const sbuId of new Set(rows.map(item => item.row.sbuId ?? 'unknown'))) {
    bySbu[sbuId] = summarize(rows.filter(item => (item.row.sbuId ?? 'unknown') === sbuId));
  }
  return {
    source: 'audit-log',
    window: 'all-time',
    generatedAt: new Date().toISOString(),
    totals: summarize(rows),
    ownBusinessUnit: summarize(rows.filter(item => item.row.sbuId === ownSbuId)),
    bySbu,
  };
}

/**
 * Titles for the knowledge versions cited in a ticket's AI advisory. Articles outside the ticket's
 * business unit, unapproved or missing are returned without a title, so nothing out of scope leaks.
 */
export function citedArticleTitles(events: Pick<TicketEvent, 'eventType' | 'metadata'>[], articles: KnowledgeArticle[], principal: KnowledgePrincipal) {
  const seen = new Set<string>();
  const result: { articleId: string; version: string; title: string | null; current: boolean }[] = [];
  for (const event of events) {
    if (event.eventType !== 'AI_HANDLING_STARTED') continue;
    const ai = (event.metadata as { ai?: { citedArticleVersions?: unknown } } | null)?.ai;
    const cited = Array.isArray(ai?.citedArticleVersions) ? ai.citedArticleVersions : [];
    for (const entry of cited) {
      const { articleId, version } = (entry ?? {}) as { articleId?: unknown; version?: unknown };
      if (typeof articleId !== 'string' || typeof version !== 'string') continue;
      const key = articleId + '\u0000' + version;
      if (seen.has(key)) continue;
      seen.add(key);
      const article = articles.find(item => item.id === articleId) as ScopedKnowledgeArticle | undefined;
      const visible = !!article && isVisibleTo(article, principal);
      result.push({ articleId, version, title: visible ? article.title : null, current: visible && articleVersion(article) === version });
    }
  }
  return result;
}
