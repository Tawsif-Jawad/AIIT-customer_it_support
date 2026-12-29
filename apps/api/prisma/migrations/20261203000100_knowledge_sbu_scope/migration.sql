ALTER TABLE "KnowledgeArticle" ADD COLUMN "sbuId" TEXT;
ALTER TABLE "KnowledgeArticle" ADD CONSTRAINT "KnowledgeArticle_sbuId_fkey"
  FOREIGN KEY ("sbuId") REFERENCES "SBU"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "KnowledgeArticle_sbuId_isApproved_idx" ON "KnowledgeArticle"("sbuId","isApproved");
