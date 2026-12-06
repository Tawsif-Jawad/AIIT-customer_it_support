-- Help-guide governance: DRAFT -> APPROVED -> ARCHIVED and the authoring user.
-- Additive and backward compatible: existing rows keep their visibility (isApproved=true -> APPROVED, false -> DRAFT).
ALTER TABLE "KnowledgeArticle" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'APPROVED';
ALTER TABLE "KnowledgeArticle" ADD COLUMN "authorId" TEXT;
UPDATE "KnowledgeArticle" SET "status" = 'DRAFT' WHERE "isApproved" = false;
ALTER TABLE "KnowledgeArticle" ADD CONSTRAINT "KnowledgeArticle_status_check" CHECK ("status" IN ('DRAFT', 'APPROVED', 'ARCHIVED'));
