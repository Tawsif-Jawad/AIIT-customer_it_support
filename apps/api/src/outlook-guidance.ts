import type { Prisma } from '@prisma/client';
import { outlookArticle, outlookTopic, OUTLOOK_SOURCE_VERSION } from '../../../packages/shared/src/synthetic-outlook.ts';

export type OutlookResult =
  | { outcome: 'GUIDANCE_DELIVERED'; source: { id: string; slug: string; version: string; updatedAt: string }; guidance: string }
  | { outcome: 'KNOWLEDGE_UNAVAILABLE' | 'OUTLOOK_UNSUPPORTED' };

export async function outlookGuidance(db: Prisma.TransactionClient, ticketId: string): Promise<OutlookResult> {
  const ticket = await db.ticket.findUnique({ where: { id: ticketId }, select: { sbuId:true, title: true, description: true } });
  const topic = ticket && outlookTopic(ticket.title + ' ' + ticket.description);
  if (!topic) return { outcome: 'OUTLOOK_UNSUPPORTED' };

  const approved = outlookArticle(topic);
  const article = await db.knowledgeArticle.findUnique({ where: { id: approved.id } });
  if (!article?.isApproved || (article.sbuId != null && article.sbuId !== ticket?.sbuId) || article.slug !== approved.slug || article.category !== approved.category || article.content !== approved.content) {
    return { outcome: 'KNOWLEDGE_UNAVAILABLE' };
  }
  return {
    outcome: 'GUIDANCE_DELIVERED',
    source: { id: approved.id, slug: approved.slug, version: OUTLOOK_SOURCE_VERSION, updatedAt: article.updatedAt.toISOString() },
    guidance: approved.content,
  };
}
